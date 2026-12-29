import { legacyShape, type GlobRule, type vaultRules } from "../../contracts/split.ts";
import type { Of, Rec } from "../../kernel/index.ts";
import { conflictSides, lineToGlobRule } from "./rules.ts";

export function takeoverLegacyRules(text: string) {
  const patterns: GlobRule[] = [], skippedRegex: string[] = [];
  for (const line of conflictSides(text.split(/\r?\n/))) {
    const parsed = lineToGlobRule(line);
    if (parsed.ok) patterns.push(parsed.rule);
    else if (parsed.reason === "regex-unsupported") skippedRegex.push(line.trim());
  }
  return { patterns, skippedRegex };
}

type Legacy = Of<typeof legacyShape>;
type Line = Legacy["patterns"][number];
const key = (r: Line) => JSON.stringify([r.original ?? r.pattern, r.target, r.negated, r.foldersOnly]);

export function legacyUnion(row: Rec<typeof vaultRules>) {
  const current = row.legacy;
  if (!current) return;
  const others = row.$.open.flatMap(field => {
    if (field.is !== "other-value" || field.field !== "legacy") return [];
    const parsed = legacyShape.check(field.value);
    return parsed.ok ? parsed.value.patterns : [];
  });
  if (!others.length) return current;
  const taken = new Set(current.patterns.map(key));
  const moves = new Map(others.filter(r => r.original).map(r => [key(r), r]));
  const extra = others.filter(rule => {
    if (taken.has(key(rule))) return false;
    taken.add(key(rule));
    return true;
  });
  return { source: current.source, patterns: [...extra, ...current.patterns.map(r => r.original ? r : moves.get(key(r)) ?? r)] };
}

export function importDifference(current: Legacy | undefined, before: readonly GlobRule[], incoming: readonly GlobRule[]) {
  const old = current?.patterns ?? [];
  const ours = new Set([...before, ...incoming].map(key));
  const moved = new Map(old.filter(r => r.original).map(r => [r.original, r.pattern]));
  return [...old.filter(r => !ours.has(key(r))), ...incoming.map(rule => {
    const pattern = moved.get(rule.pattern);
    return pattern ? { ...rule, original: rule.pattern, pattern } : rule;
  })];
}
