"use strict";

const { protectedFor, protectionPatterns } = require("../../orbit-core/collab/access");

const KEPT_DIR = "orbit-sync/kept";
const HOOK_MARK = "# orbit-sync managed pre-commit hook", COMMIT_TOKEN_REL = "orbit-sync/commit-token";
const lower = v => String(v).toLowerCase(), topOf = p => String(p).split("/")[0];
const keptFolder = now => `${KEPT_DIR}/${new Date(now).toISOString().replace(/:/g, "-")}`;
const shellQuote = v => `'${String(v).replace(/'/g, "'\\''")}'`;

function rulesFor(parsed, login) {
  if (!parsed) return null;
  const who = typeof login === "string" && /^[a-z0-9-]{1,39}$/i.test(login) ? login : "";
  return { paths: parsed.paths, allow: parsed.allow, topLevel: parsed.topLevel, gitHook: parsed.gitHook, login: who };
}

function isProtected(path, rules) {
  return Boolean(rules && typeof path === "string" && path && protectedFor(rules, rules.login, path));
}

function hookFolding({ paths, allow }) {
  const names = [...paths, ...allow].join("/"), letters = new Set([...names].filter(c => c.codePointAt(0) > 127));
  const from = new Map(), parents = new Set();
  const aliases = ";`KΩÅẞİ";
  for (const c of [...letters, ...aliases]) {
    for (const candidate of [c, c.toUpperCase()]) {
      if ([...candidate].length !== 1 || candidate === "Σ") continue;
      const to = lower(candidate.normalize("NFC"));
      if (!names.includes(to)) continue;
      for (const form of [candidate, candidate.normalize("NFD")]) {
        const key = form.replace(/[A-Z]/g, lower);
        if (key !== to) from.set(key, to);
      }
    }
  }
  for (const name of paths) {
    let parent = "";
    for (const part of name.split("/")) {
      if (/[^\x00-\x7f]/.test(part)) parents.add(parent);
      parent += `${part}/`;
    }
  }
  const substitutions = [...from].sort(([a], [b]) => b.length - a.length).map(([a, b]) =>
    `s|${a.replace(/[\\.\[\]*^$|]/g, "\\$&")}|${b.replace(/[\\&|]/g, "\\$&")}|g`);
  const fold = `tr 'A-Z' 'a-z'${substitutions.length ? ` | sed ${shellQuote(substitutions.join(";"))}` : ""}`;
  const unknown = parents.size ? [
    `      for parent in ${[...parents].map(shellQuote).join(" ")}; do`,
    `        case "$lower" in "$parent"*) tail=\${lower#"$parent"} ;; *) continue ;; esac`,
    `        part=$(printf '%s\\n' "\${tail%%/*}" | sed ${shellQuote([...letters].map(c => `s|${c}||g`).join(";"))}) || exit 1`,
    `        case "$part" in *[!" "-~]*) bad="$bad$nl  $path (cannot verify this spelling)"; break ;; esac`,
    `      done`,
  ].join("\n") : "      :";
  return { fold, unknown };
}

function hookScript(rules, maintainers, members = []) {
  const patterns = protectionPatterns(rules, rules.login), { fold, unknown } = hookFolding(patterns);
  const cases = (items, act) => items.map(p => `    ${shellQuote(p)}${p.endsWith("/") ? "*" : ""}) ${act} ;;\n`).join("");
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
    shellQuote(`want="$1"; shift; for entry in "$@"; do [ "$(printf '%s\\n' "$entry" | ${fold})" = "$want" ] && { printf "yes"; exit 0; }; done`), `_ "$top"`,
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
    `export LC_ALL=C`, `nl='`, `'`, `bad=""`, `while [ "$#" -ge 2 ]; do`,
    `  status=$(printf '%s' "$1" | cut -c1)`, `  path=$2`, `  shift 2`,
    `  lower=$(printf '%s\\n' "$path" | ${fold}) || exit 1`,
    `  case "$lower" in`,
    `${cases(patterns.allow, ":")}${cases(patterns.paths, 'bad="$bad$nl  $path"; continue')}    *)`,
    unknown, `      ;;`, `  esac`, `${topCheck}done`,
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

module.exports = { KEPT_DIR, HOOK_MARK, COMMIT_TOKEN_REL, rulesFor, isProtected, topOf, keptFolder, hookScript };
