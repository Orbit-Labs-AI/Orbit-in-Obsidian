import { digest } from "../../kernel/index.ts";
import { validProtectionEntry, type ProtectedRules } from "../../contracts/guard-team.ts";

const quote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";
const normalized = (text: string) => text.normalize("NFC").toLowerCase();

function folding(names: string[]) {
  const sed = new Map<string, string>();
  for (const letter of new Set([...names.join(""), ..."KΩÅẞİ"])) {
    if (letter.codePointAt(0)! < 128) continue;
    for (const spelling of [letter, letter.toUpperCase()]) {
      if ([...spelling].length !== 1) continue;
      const to = normalized(spelling);
      for (const form of [spelling, spelling.normalize("NFD")]) {
        const from = form.replace(/[A-Z]/g, normalized);
        if (from !== to) sed.set(from, to);
      }
    }
  }
  const rules = [...sed].sort(([a], [b]) => b.length - a.length)
    .map(([from, to]) => "s|" + from.replace(/[\\.\[\]*^$|]/g, "\\$&") + "|" + to.replace(/[\\&|]/g, "\\$&") + "|g");
  return "tr 'A-Z' 'a-z'" + (rules.length ? " | sed " + quote(rules.join(";")) : "");
}

export function preCommitHook(rules: Pick<ProtectedRules, "paths" | "allow" | "topLevel">, who: { person: string; login: string }) {
  const paths = [...rules.paths].map(normalized);
  const allow = [...rules.allow].filter(p => (!p.includes("{login}") || !!who.login) && (!p.includes("{person}") || !!who.person))
    .map(p => normalized(p.replaceAll("{login}", () => who.login).replaceAll("{person}", () => who.person)));
  if (![...paths, ...allow].every(validProtectionEntry)) throw new Error("Invalid protection rule");
  const patterns = (list: string[], run: string) => list.map(p => "    " + quote(p) + (p.endsWith("/") ? "*" : "") + ") " + run + " ;;").join("\n");
  const inspect = [
    "set -eu",
    'while [ "$#" -ge 2 ]; do',
    '  status=$1; path=$2; shift 2',
    '  lower=$(printf "%s\\n" "$path" | ' + folding([...paths, ...allow]) + ')',
    '  case "$lower" in',
    '    .gitattributes|*/.gitattributes) exit 1 ;;',
    patterns(allow, "continue"),
    patterns(paths, "exit 1"),
    '  esac',
    ...(rules.topLevel ? [
      '  if [ "$status" = A ]; then',
      '    top=$(printf "%s" "$path" | cut -d/ -f1)',
      '    [ -n "$(git ls-tree --name-only HEAD -- ":(literal)$top")" ] || exit 1',
      '  fi',
    ] : []),
    'done',
    '[ "$#" -eq 0 ]',
  ].join("\n");
  const body = [
    "set -eu", "export LC_ALL=C",
    "git diff --cached --no-ext-diff --no-renames --quiet && exit 0 || [ \"$?\" -eq 1 ] || exit 1",
    "ctrl=$(git diff --cached --no-ext-diff --name-only --no-renames -z | tr -dc '\\001-\\037\\177')",
    'if [ -n "$ctrl" ]; then echo "A file name contains control characters. 文件名含控制字符。" >&2; exit 1; fi',
    "git diff --cached --no-ext-diff --name-status --no-renames -z | xargs -0 -n 128 sh -c " + quote(inspect) + " _ || {",
    '  echo "Ask a maintainer to change protected files. 请联系维护者修改受保护文件。" >&2',
    "  exit 1", "}", "",
  ].join("\n");
  return "#!/bin/sh\n# Orbit managed pre-commit v2 " + digest(body) + "\n" + body;
}
