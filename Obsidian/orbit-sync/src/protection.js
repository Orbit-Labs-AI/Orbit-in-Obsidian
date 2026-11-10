"use strict";

// Protected paths on members' devices (Orbit Collab 0.1.0). The team file <tools>/obsidian/protection.json names the files
// and folders that only the maintainers change (the agent rules, guides, memory, templates, tools) and whether members may
// add top-level entries. On a member's device Orbit Sync never commits a change there: the member's version is kept
// aside outside the vault (.git/orbit-sync/kept/<UTC time>/<path>, never deleted automatically) and the team's version
// comes back from HEAD. Pulls and merges of the maintainers' changes are never held back. Old builds never read the file.
//
//   {"schema":1,"paths":["AGENTS.md","Guides/","Tools/"],"allow":["Memory/Members/{login}.md","Memory/Members/{login}/"],
//    "topLevel":true,"gitHook":false,"privateFolder":"私有"}
//
// `privateFolder` (optional, every device and role) names the vault's private top-level folder: Orbit Sync moves the
// files that Git ignores into it (private-sort.js). Older builds ignore the key.
//
// Pure rules here (no Obsidian imports, no Git): the engine applies them (engine.js protect), ConfigSync reads the file.

const SCHEMA = 1, MAX_ENTRIES = 200, MAX_LENGTH = 200;
// The kept versions, inside the Git folder so they never sync and never show in the vault.
const KEPT_DIR = "orbit-sync/kept";
const lower = value => String(value).toLowerCase();

function validEntry(value) {
  if (typeof value !== "string" || !value || value.length > MAX_LENGTH || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return false;
  const parts = value.replace(/\/$/, "").split("/");
  return parts.every(part => part && part !== "." && part !== "..");
}

// protection.json text → { schema, paths, allow, topLevel, gitHook, privateFolder }, or { error, detail } when it cannot be
// used. A newer schema is reported as such: this build is too old to read it, and nothing is protected. `privateFolder` is
// one visible folder name at the vault root ("" without one).
function parseProtection(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (error) { return { error: "invalid", detail: error.message }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "invalid", detail: "not an object" };
  if (raw.schema !== SCHEMA) return Number.isInteger(raw.schema) && raw.schema > SCHEMA ? { error: "newer", schema: raw.schema } : { error: "invalid", detail: "schema" };
  const list = key => raw[key] === undefined ? [] : Array.isArray(raw[key]) && raw[key].length <= MAX_ENTRIES && raw[key].every(validEntry) ? [...raw[key]] : null;
  const paths = list("paths"), allow = list("allow");
  if (!paths) return { error: "invalid", detail: "paths" };
  if (!allow) return { error: "invalid", detail: "allow" };
  if (raw.topLevel !== undefined && typeof raw.topLevel !== "boolean") return { error: "invalid", detail: "topLevel" };
  if (raw.gitHook !== undefined && typeof raw.gitHook !== "boolean") return { error: "invalid", detail: "gitHook" };
  // A bad privateFolder only turns the private sort off (privateFolderInvalid); it never costs the protection rules. One
  // trailing "/" is accepted, as folder entries elsewhere in the file end with one.
  let privateFolder = "", privateFolderInvalid = false;
  if (raw.privateFolder !== undefined && raw.privateFolder !== "") {
    const value = typeof raw.privateFolder === "string" ? raw.privateFolder.replace(/\/$/, "") : null;
    if (value && validEntry(value) && !value.includes("/") && !value.startsWith(".") && value === value.trim()) privateFolder = value;
    else privateFolderInvalid = true;
  }
  return { schema: SCHEMA, paths, allow, topLevel: raw.topLevel === true, gitHook: raw.gitHook === true, privateFolder, privateFolderInvalid };
}

// One entry as a matcher: a folder ("Guides/") matches everything below it, a file matches itself. Comparisons ignore case
// (the first segment must; the rest does too, which only ever protects more).
const matcher = entry => ({ text: lower(entry), folder: entry.endsWith("/") });
const matches = (path, item) => { const value = lower(path); return item.folder ? value.startsWith(item.text) : value === item.text; };

// The rules for one device: `{login}` in allow entries becomes the device's verified login; without a login those entries
// allow nothing.
function rulesFor(parsed, login) {
  if (!parsed || parsed.error) return null;
  const who = typeof login === "string" && /^[a-z0-9-]{1,39}$/i.test(login) ? login : "";
  const allow = parsed.allow.filter(entry => who || !entry.includes("{login}")).map(entry => matcher(entry.replace(/\{login\}/g, who)));
  return { paths: parsed.paths.map(matcher), allow, topLevel: parsed.topLevel, gitHook: parsed.gitHook, login: who };
}
// Whether a change to `path` is the maintainers' alone under these rules.
function isProtected(path, rules) {
  if (!rules || typeof path !== "string" || !path) return false;
  return rules.paths.some(item => matches(path, item)) && !rules.allow.some(item => matches(path, item));
}
const topOf = path => String(path).split("/")[0];

// The folder for one refusal batch: .git/orbit-sync/kept/<UTC time>, with a time that every file system accepts.
function keptFolder(now) { return `${KEPT_DIR}/${new Date(now).toISOString().replace(/:/g, "-")}`; }

// ---- The optional managed pre-commit hook (gitHook: true) ----

const HOOK_MARK = "# orbit-sync managed pre-commit hook";
const shellQuote = value => `'${String(value).replace(/'/g, "'\\''")}'`;
// A POSIX sh hook (Git for Windows runs hooks with its own sh) that refuses a commit touching protected paths, or adding a
// top-level entry, unless the committer is a maintainer (GitHub noreply login). Orbit Sync's own commits carry
// ORBIT_SYNC_COMMIT=1 and are let through: they never contain such changes. Patterns are lowercased ASCII; a path with a
// newline in its name is not checked.
function hookScript(rules, maintainers) {
  // A case pattern: the literal text in single quotes (no glob characters count there), then `*` for a folder.
  const pattern = item => `${shellQuote(item.text)}${item.folder ? "*" : ""}`;
  const cases = (items, action) => items.length ? `  case "$lower" in\n${items.map(item => `    ${pattern(item)}) ${action} ;;`).join("\n")}\n  esac\n` : "";
  const allow = cases(rules.allow, "continue");
  const deny = cases(rules.paths, 'bad="$bad$nl  $path"; continue');
  const list = maintainers.map(login => lower(login)).filter(login => /^[a-z0-9-]{1,39}$/.test(login));
  return `#!/bin/sh
${HOOK_MARK} (protection.json). Orbit Sync rewrites this file; turn gitHook off in protection.json to remove it.
[ -n "$ORBIT_SYNC_COMMIT" ] && exit 0
# Merges, cherry-picks and reverts carry other people's changes: never refused here.
gitdir=$(git rev-parse --git-dir 2>/dev/null)
for state in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD; do [ -n "$gitdir" ] && [ -e "$gitdir/$state" ] && exit 0; done
email=$(git var GIT_COMMITTER_IDENT 2>/dev/null | sed -n 's/.*<\\(.*\\)>.*/\\1/p' | tr '[:upper:]' '[:lower:]')
login=$(printf '%s' "$email" | sed -n 's/^\\([0-9]*+\\)\\{0,1\\}\\([^@]*\\)@users\\.noreply\\.github\\.com$/\\2/p')
for maintainer in ${list.join(" ") || "''"}; do [ -n "$login" ] && [ "$login" = "$maintainer" ] && exit 0; done
bad=""
nl='
'
tops=$(git ls-tree --name-only -z HEAD 2>/dev/null | tr '\\000' '\\n' | tr '[:upper:]' '[:lower:]')
# NUL-separated pairs (status, path), so no name is quoted; no globbing of names with * or ?.
set -f
IFS='
'
next=""
for field in $(git diff --cached --name-status --no-renames -z | tr '\\000' '\\n'); do
  if [ -z "$next" ]; then next=$(printf '%s' "$field" | cut -c1); continue; fi
  status=$next; next=""; path=$field
  lower=$(printf '%s' "$path" | tr '[:upper:]' '[:lower:]')
${allow}${deny}${rules.topLevel ? `  if [ "$status" = "A" ]; then
    top=$(printf '%s' "$lower" | cut -d/ -f1)
    printf '%s\\n' "$tops" | grep -Fqx -- "$top" || bad="$bad$nl  $path (new top-level entry)"
  fi
` : ""}done
[ -z "$bad" ] && exit 0
echo "These files are managed by the maintainers (${list.map(login => `@${login}`).join(", ")}); this commit was refused:$bad" >&2
echo "Ask a maintainer to make this change." >&2
exit 1
`;
}

// The paths held when protection.json cannot be read and no rules were read yet: the agent files and folders, first
// segments without regard to case (matching ignores case throughout).
const FALLBACK = Object.freeze({ schema: SCHEMA, paths: ["AGENTS.md", "README.md", ".agents/", ".github/", ".gitignore", ".gitattributes", ".ignore", ".split-explorer", "guides/", "memory/", "templates/", "tools/"],
  allow: ["memory/members/{login}.md", "memory/members/{login}/"], topLevel: false, gitHook: false });

module.exports = { FALLBACK, SCHEMA, KEPT_DIR, HOOK_MARK, parseProtection, rulesFor, isProtected, topOf, keptFolder, hookScript, validEntry };
