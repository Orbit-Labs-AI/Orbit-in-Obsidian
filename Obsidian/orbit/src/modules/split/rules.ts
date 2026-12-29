import type { AgentItemKind, FileSection, GlobRule } from "../../contracts/split.ts";
import { compileGlob, isRegexPattern, matchGlob, type CompiledGlob } from "./glob.ts";

export const KIND_LINE = /^(record|audit):\s*(.*)$/i;
export const CONFLICT_MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/;
export const DATED_NAME = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_.-])/;

export interface RuleTargetItem {
  readonly path: string;
  readonly name: string;
  readonly folder: boolean;
  readonly lowerPath?: string;
  readonly lowerName?: string;
  readonly legacySection?: FileSection | null;
}

export interface CompiledRule {
  readonly index: number;
  readonly text: string;
  readonly anchored: boolean;
  readonly foldersOnly: boolean;
  readonly glob: CompiledGlob;
  readonly section?: FileSection;
  readonly kind?: AgentItemKind | null;
}

type Exact = { file?: CompiledRule; dir: CompiledRule };
export interface CompiledRuleSet {
  readonly paths: Map<string, Exact>;
  readonly names: Map<string, Exact>;
  readonly patterns: CompiledRule[];
}

export function conflictSides(lines: readonly string[]): string[] {
  let inAncestor = false;
  return lines.filter(line => {
    const trimmed = line.trim();
    if (!CONFLICT_MARKER.test(trimmed)) return !inAncestor;
    inAncestor = trimmed.startsWith("|||||||");
    return false;
  });
}

export function globRuleToLine(rule: GlobRule): string {
  const neg = rule.negated ? "!" : "";
  const slash = rule.foldersOnly && !rule.pattern.endsWith("/") ? "/" : "";
  const body = `${neg}${rule.pattern}${slash}`;
  if (rule.target === "record") return `record: ${body}`;
  if (rule.target === "audit") return `audit: ${body}`;
  if (rule.target === "clear-kind") return `record: !${rule.pattern}${slash}`;
  if (rule.target === "human" && !rule.negated) return `!${rule.pattern}${slash}`;
  return body;
}

export function lineToGlobRule(rawLine: string): { readonly ok: true; readonly rule: GlobRule } | { readonly ok: false; readonly reason: "empty" | "regex-unsupported" } {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed[0] === "#" || CONFLICT_MARKER.test(trimmed)) return { ok: false, reason: "empty" };
  const kindMatch = KIND_LINE.exec(trimmed);
  const rawPat = kindMatch ? kindMatch[2]! : trimmed;
  let body = rawPat.trim();
  const negated = body[0] === "!";
  if (negated) body = body.slice(1).trim();
  if (!body) return { ok: false, reason: "empty" };
  if (isRegexPattern(body)) return { ok: false, reason: "regex-unsupported" };
  const foldersOnly = body.endsWith("/");
  const cleanPat = body.replace(/\/+$/, "");
  if (!cleanPat || isRegexPattern(cleanPat)) return { ok: false, reason: "regex-unsupported" };
  const anchored = cleanPat.includes("/");
  const normalizedPat = anchored ? cleanPat.replace(/^\/+/, "") : cleanPat;
  const target: GlobRule["target"] = kindMatch
    ? (negated ? "clear-kind" : (kindMatch[1]!.toLowerCase() as AgentItemKind))
    : (negated ? "human" : "agent");
  return {
    ok: true,
    rule: { pattern: anchored ? `/${normalizedPat}` : normalizedPat, target, negated, foldersOnly },
  };
}

export function validateGlobRules(rules: readonly GlobRule[]): { readonly ok: true } | { readonly ok: false; readonly pattern: string } {
  for (const rule of rules) {
    if (isRegexPattern(rule.pattern)) return { ok: false, pattern: rule.pattern };
  }
  return { ok: true };
}

export function compileRules(rules: readonly GlobRule[], kinds = false): CompiledRuleSet {
  const set: CompiledRuleSet = { paths: new Map(), names: new Map(), patterns: [] };
  rules.forEach((rule, index) => {
    const { pattern, target, foldersOnly } = rule;
    const isSection = target === "agent" || target === "human";
    if (kinds === isSection || isRegexPattern(pattern)) return;
    const anchored = pattern.includes("/");
    const glob = compileGlob(pattern.replace(/^\/+/, ""), anchored);
    const compiled: CompiledRule = {
      index, text: globRuleToLine(rule), anchored, foldersOnly, glob,
      ...(isSection ? { section: rule.negated ? "human" : target } : { kind: target === "clear-kind" || rule.negated ? null : target }),
    };
    const key = glob.literal ?? glob.exactName;
    if (key === null) set.patterns.push(compiled);
    else {
      const map = anchored ? set.paths : set.names;
      const file = foldersOnly ? map.get(key)?.file : compiled;
      map.set(key, file ? { file, dir: compiled } : { dir: compiled });
    }
  });
  set.patterns.reverse();
  return set;
}

export function parseRules(lines: readonly string[]): CompiledRuleSet {
  return compileRules(conflictSides(lines).flatMap(line => {
    const parsed = lineToGlobRule(line);
    return parsed.ok ? [parsed.rule] : [];
  }));
}

export function ruleMatch(set: CompiledRuleSet, item: RuleTargetItem): CompiledRule | undefined {
  const path = item.lowerPath ?? item.path.toLowerCase(), name = item.lowerName ?? item.name.toLowerCase();
  const key = item.folder ? "dir" : "file";
  const byPath = set.paths.get(path)?.[key], byName = set.names.get(name)?.[key];
  const best = byPath && (!byName || byPath.index > byName.index) ? byPath : byName;
  for (const rule of set.patterns) {
    if (best && rule.index < best.index) break;
    if (rule.foldersOnly && !item.folder) continue;
    const target = rule.anchored ? path : name;
    if (matchGlob(rule.glob, target, target)) return rule;
  }
  return best;
}

export function ruleSection(compiled: CompiledRuleSet, item: RuleTargetItem): FileSection | null {
  const match = ruleMatch(compiled, item);
  return match?.glob.literal ? match.section ?? null : item.legacySection ?? match?.section ?? null;
}

const DATE_CACHE = new Map<string, string | null>();

export function dateKey(name: string): string | null {
  const s = typeof name === "string" ? name : String(name ?? "");
  if (s.length < 7 || s.charCodeAt(0) < 48 || s.charCodeAt(0) > 57) return null;
  let cached = DATE_CACHE.get(s);
  if (cached !== undefined) return cached;
  const match = DATED_NAME.exec(s);
  cached = match ? `${match[1]}${match[2] ?? match[4] ?? match[6]}${match[3] ?? match[5] ?? "00"}` : null;
  if (DATE_CACHE.size >= 8_192) DATE_CACHE.clear();
  DATE_CACHE.set(s, cached);
  return cached;
}

export function newestFirst<T>(items: readonly T[], isFolder: (item: T) => boolean, nameOf: (item: T) => string): T[] {
  if (items.length < 2) return items.slice();
  const groups = [
    { slots: [] as number[], keys: [] as string[], ordered: true },
    { slots: [] as number[], keys: [] as string[], ordered: true },
  ];
  items.forEach((item, index) => {
    const key = dateKey(nameOf(item));
    if (key === null) return;
    const group = groups[isFolder(item) ? 0 : 1]!;
    if (group.ordered && group.keys.length && group.keys[group.keys.length - 1]! < key) group.ordered = false;
    group.slots.push(index);
    group.keys.push(key);
  });
  const result = items.slice();
  for (const { slots, keys, ordered } of groups) {
    if (ordered || slots.length < 2) continue;
    const sorted = slots
      .map((_, i) => i)
      .sort((a, b) => (keys[a] === keys[b] ? a - b : keys[a]! < keys[b]! ? 1 : -1))
      .map(i => result[slots[i]!]!);
    slots.forEach((slot, i) => { result[slot] = sorted[i]!; });
  }
  return result;
}
