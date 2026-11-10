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

// Texts of the guardrail and the private folder. They belong in orbit-collab-core/locales/sync.js; until they are there, the Simplified Chinese
// versions below are used (t() returns a key it does not know unchanged).
const TEXTS_ZH = Object.freeze({
  "These files are managed by the maintainers; your changes were saved to {folder}. To change them, contact {maintainers}.": "这些文件由维护者管理，你的修改已另存到 {folder}；如需修改请联系 {maintainers}",
  "New top-level files and folders are not synced ({paths}). Only the maintainers add them; contact {maintainers}.": "新的一级文件或文件夹不会同步（{paths}）。一级文件夹由维护者管理；如需添加请联系 {maintainers}",
  "{count} changes kept aside": "{count} 处修改已另存",
  "Kept aside (managed by the maintainers)": "已另存（由维护者管理）",
  "Saved in {folder}": "保存在 {folder}",
  "managed by the maintainers": "由维护者管理",
  "new top-level entry; only the maintainers add these": "新的一级文件或文件夹，只有维护者可以添加",
  "managed by the maintainers; could not be kept aside": "由维护者管理；无法另存，已留在原处",
  "managed by the maintainers; it keeps changing on this device, so it stays uncommitted": "由维护者管理；它在这台设备上反复被修改，因此不会提交",
  "managed by the maintainers; changed while it was kept aside": "由维护者管理；另存时又被修改，下次同步再处理",
  "managed by the maintainers; could not be restored (locked or read-only)": "由维护者管理；无法还原（文件被锁定或只读），不会提交",
  "could not be staged under the folder's spelling; tried again at the next sync": "无法按已有文件夹的大小写暂存，下次同步重试",
  "protection rules could not be read; held for safety": "无法读取保护规则，为安全起见暂不提交",
  "The protection rules ({path}) could not be read; changes to the agent folders wait until they can be read.": "无法读取保护规则（{path}）；对智能体文件夹的修改会等到能读取时再处理。",
  "folder name differs from an existing folder only in letter case": "文件夹名与已有文件夹只差大小写",
  // The private folder (privateFolder): ignored files moved there (private-sort.js).
  "Moved {count} files that Git ignores into {folder}; they keep their paths there.": "已把 {count} 个被 Git 忽略的文件移到 {folder}，路径保持不变",
  "Removed {count} folders that only system files kept.": "已删除 {count} 个只剩系统文件的旧文件夹",
  "{count} credential files (.env, keys) that Git ignores stay where they are; move them out of the vault.": "{count} 个被 Git 忽略的凭证文件（.env、密钥）留在原处，请把它们移出这个库",
});
// t() with the texts above as the fallback for keys the core catalogs do not have yet.
function protectText(t, language, key, values = {}) {
  if (language() === "en" || t(key) !== key || !Object.prototype.hasOwnProperty.call(TEXTS_ZH, key)) return t(key, values);
  return TEXTS_ZH[key].replace(/\{(\w+)\}/g, (match, name) => (Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match));
}
module.exports.TEXTS_ZH = TEXTS_ZH;
module.exports.protectText = protectText;
