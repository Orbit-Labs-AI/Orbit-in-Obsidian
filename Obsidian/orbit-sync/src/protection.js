"use strict";

const { protectedFor } = require("../../orbit-core/collab/access");
const { AGENT_FOLDERS } = require("../../orbit-collab-core/vault-paths");
const { isObj } = require("./git");

const SCHEMA = 1, MAX_ENTRIES = 200, MAX_LENGTH = 200, KEPT_DIR = "orbit-sync/kept";
const HOOK_MARK = "# orbit-sync managed pre-commit hook", COMMIT_TOKEN_REL = "orbit-sync/commit-token";
const lower = v => String(v).toLowerCase(), topOf = p => String(p).split("/")[0];
const keptFolder = now => `${KEPT_DIR}/${new Date(now).toISOString().replace(/:/g, "-")}`;
const shellQuote = v => `'${String(v).replace(/'/g, "'\\''")}'`;
const fail = detail => ({ error: "invalid", detail });

function validEntry(v) {
  if (typeof v !== "string" || !v || v.length > MAX_LENGTH || v.startsWith("/") || v.includes("\\") || /[\u0000-\u001f]/.test(v)) return false;
  return v.replace(/\/$/, "").split("/").every(p => p && p !== "." && p !== "..");
}

function parseProtection(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return fail(e.message); }
  if (!isObj(raw)) return fail("not an object");
  if (raw.schema !== SCHEMA) return Number.isInteger(raw.schema) && raw.schema > SCHEMA ? { error: "newer", schema: raw.schema } : fail("schema");
  const list = k => (raw[k] === undefined ? [] : Array.isArray(raw[k]) && raw[k].length <= MAX_ENTRIES && raw[k].every(validEntry) ? [...raw[k]] : null);
  const paths = list("paths"), allow = list("allow");
  if (!paths || !allow) return fail(paths ? "allow" : "paths");
  for (const k of ["topLevel", "gitHook"]) if (raw[k] !== undefined && typeof raw[k] !== "boolean") return fail(k);
  let privateFolder = "", privateFolderInvalid = false;
  if (raw.privateFolder !== undefined && raw.privateFolder !== "") {
    const v = typeof raw.privateFolder === "string" ? raw.privateFolder.replace(/\/$/, "") : null;
    if (v && validEntry(v) && !v.includes("/") && !v.startsWith(".") && v === v.trim()) privateFolder = v;
    else privateFolderInvalid = true;
  }
  return { schema: SCHEMA, paths, allow, topLevel: raw.topLevel === true, gitHook: raw.gitHook === true, privateFolder, privateFolderInvalid };
}

const matcher = e => ({ text: lower(e), folder: e.endsWith("/") });
const matches = (p, m) => (m.folder ? lower(p).startsWith(m.text) : lower(p) === m.text);

function rulesFor(parsed, login) {
  if (!parsed || parsed.error) return null;
  const who = typeof login === "string" && /^[a-z0-9-]{1,39}$/i.test(login) ? login : "";
  const allow = parsed.allow.filter(e => who || !e.includes("{login}")).map(e => matcher(e.replace(/\{login\}/g, who)));
  return { paths: parsed.paths.map(matcher), allow, topLevel: parsed.topLevel, gitHook: parsed.gitHook, login: who, source: { paths: parsed.paths, allow: parsed.allow } };
}

function isProtected(path, rules) {
  if (!rules || typeof path !== "string" || !path) return false;
  return rules.source ? protectedFor(rules.source, rules.login, path) : rules.paths.some(m => matches(path, m)) && !rules.allow.some(m => matches(path, m));
}

function hookScript(rules, maintainers, members = []) {
  const cases = (items, act) => (items.length ? `  case "$lower" in\n${items.map(m => `    ${shellQuote(m.text)}${m.folder ? "*" : ""}) ${act} ;;`).join("\n")}\n  esac\n` : "");
  const list = [...new Set(maintainers.map(lower).filter(x => /^[a-z0-9-]{1,39}$/.test(x)))], mSet = new Set(list);
  const emails = new Set(list.map(x => `${x}@users.noreply.github.com`)), locals = new Set(list);
  const addEmail = v => { const c = lower(String(v || "").trim()); if (c.includes("@") && !/[\s"'\\]/.test(c)) emails.add(c); };
  for (const m of members || []) {
    if (!mSet.has(lower(m?.id || ""))) continue;
    if (m.label) locals.add(lower(m.label).trim());
    addEmail(m.email);
    if (Array.isArray(m.emails)) m.emails.forEach(addEmail);
  }
  const topFinder = [
    `git ls-tree --name-only -z HEAD 2>/dev/null | xargs -0 -n 200 sh -c`,
    `'want="$1"; shift; for entry in "$@"; do`,
    `[ "$(printf "%s" "$entry" | tr "[:upper:]" "[:lower:]")" = "$want" ] && { printf "yes"; exit 0; }; done' _ "$top"`,
  ].join(" ");
  const topCheck = rules.topLevel ? [
    `  if [ "$status" = "A" ]; then`,
    `    top=$(printf '%s' "$lower" | cut -d/ -f1)`,
    `    found=$(${topFinder})`,
    `    [ "$found" = "yes" ] || bad="$bad$nl  $path (new top-level entry)"`,
    `  fi`, "",
  ].join("\n") : "";
  const refused = `These files are managed by the maintainers (${list.map(x => `@${x}`).join(", ")}); this commit was refused:`;
  const inner = [
    `nl='`, `'`, `bad=""`, `while [ "$#" -ge 2 ]; do`,
    `  status=$(printf '%s' "$1" | cut -c1)`, `  path=$2`, `  shift 2`,
    `  lower=$(printf '%s' "$path" | tr '[:upper:]' '[:lower:]')`,
    `${cases(rules.allow, "continue")}${cases(rules.paths, 'bad="$bad$nl  $path"; continue')}${topCheck}done`,
    `if [ -n "$bad" ]; then`,
    `  printf '%s\\n' ${shellQuote(refused)}"$bad" >&2`,
    `  echo "Ask a maintainer to make this change." >&2`,
    `  exit 1`, `fi`, "",
  ].join("\n");
  const qList = items => [...items].map(shellQuote).join(" ") || "''";
  return `#!/bin/sh
${HOOK_MARK} (protection.json). Orbit Sync rewrites this file; turn gitHook off in protection.json to remove it.
gitdir=$(git rev-parse --git-dir 2>/dev/null)
tokenfile="$gitdir/${COMMIT_TOKEN_REL}"
if [ -n "$ORBIT_SYNC_COMMIT_TOKEN" ] && [ -n "$gitdir" ] && [ -s "$tokenfile" ]; then
  expected=$(cat "$tokenfile" 2>/dev/null)
  if [ -n "$expected" ] && [ "$ORBIT_SYNC_COMMIT_TOKEN" = "$expected" ]; then rm -f "$tokenfile"; exit 0; fi
fi
for state in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD; do [ -n "$gitdir" ] && [ -e "$gitdir/$state" ] && exit 0; done
email=$(git config --get user.email 2>/dev/null | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
if [ -n "$email" ]; then
  login=$(printf '%s' "$email" | sed -n 's/^\\([0-9]*+\\)\\{0,1\\}\\([^@]*\\)@users\\.noreply\\.github\\.com$/\\2/p')
  for maintainer in ${qList(list)}; do [ -n "$login" ] && [ "$login" = "$maintainer" ] && exit 0; done
  for allowed_email in ${qList(emails)}; do [ -n "$allowed_email" ] && [ "$email" = "$allowed_email" ] && exit 0; done
  local_part=$(printf '%s' "$email" | cut -d@ -f1)
  for allowed_local in ${qList(locals)}; do [ -n "$allowed_local" ] && [ "$local_part" = "$allowed_local" ] && exit 0; done
fi
ctrl=$(git diff --cached --name-only -z | LC_ALL=C tr -dc '\\001-\\037\\177' | wc -c | tr -d ' ')
if [ "$ctrl" -gt 0 ]; then echo "Commit refused: staged file name contains control characters or newlines." >&2; exit 1; fi
git diff --cached --name-status --no-renames -z | xargs -0 -n 200 sh -c ${shellQuote(inner)} _
`;
}

const agentDir = key => `${lower(AGENT_FOLDERS[key][0])}/`;
const FALLBACK = Object.freeze({
  schema: SCHEMA,
  paths: ["AGENTS.md", "README.md", ".agents/", ".github/", ".gitignore", ".gitattributes", ".ignore", ".split-explorer", ...["guides", "memory", "templates", "tools"].map(agentDir)],
  allow: [`${agentDir("memory")}members/{login}.md`, `${agentDir("memory")}members/{login}/`],
  topLevel: false, gitHook: false,
});

module.exports = { FALLBACK, SCHEMA, KEPT_DIR, HOOK_MARK, COMMIT_TOKEN_REL, parseProtection, rulesFor, isProtected, topOf, keptFolder, hookScript, validEntry };
