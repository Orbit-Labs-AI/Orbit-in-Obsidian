import type { AgentItemKind, FileSection, FolderEntry, GlobRule } from "../../contracts/split.ts";
import { compileGlob, isRegexPattern, matchGlob, type CompiledGlob } from "./glob.ts";

export const KIND_LINE = /^(record|audit):\s*(.*)$/i;
export const CONFLICT_MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/;
export const DATED_NAME = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_.-])/;
export const VAULT_RULES_HEADER = "# Orbit Split View: Agent rules for this vault, written as in .gitignore";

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
  readonly source: "vault" | "device" | null;
  readonly line: number | null;
  readonly negated: boolean;
  readonly anchored: boolean;
  readonly foldersOnly: boolean;
  readonly literal: string | null;
  readonly glob: CompiledGlob;
  readonly section?: FileSection;
  readonly kind?: AgentItemKind | null;
  readonly prefix?: AgentItemKind;
}

export interface CompiledRuleSet {
  readonly rules: readonly CompiledRule[];
  readonly pathMap: ReadonlyMap<string, { file: CompiledRule | null; dir: CompiledRule | null }>;
  readonly nameMap: ReadonlyMap<string, { file: CompiledRule | null; dir: CompiledRule | null }>;
  readonly other: readonly CompiledRule[];
}

export type RuleInputLine = string | { readonly text: string; readonly source?: "vault" | "device" | null; readonly line?: number | null };

const DATE_CACHE = new Map<string, string | null>();

export function splitLines(text: string): string[] {
  const lines = String(text ?? "").split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function cleanLines(lines: readonly unknown[]): string[] {
  return lines.filter((l): l is string => typeof l === "string").map(l => l.trim()).filter(Boolean);
}

export function conflictSides<T extends RuleInputLine>(lines: readonly T[]): T[] {
  let inAncestor = false;
  return lines.filter(entry => {
    const raw = typeof entry === "string" ? entry : entry.text;
    const trimmed = String(raw ?? "").trim();
    if (!CONFLICT_MARKER.test(trimmed)) return !inAncestor;
    inAncestor = trimmed.startsWith("|||||||");
    return false;
  });
}

export function parsePatternSpec(rawPattern: string): {
  readonly pattern: string;
  readonly negated: boolean;
  readonly anchored: boolean;
  readonly foldersOnly: boolean;
  readonly glob: CompiledGlob;
} | null {
  let s = rawPattern.trim();
  const negated = s[0] === "!";
  if (negated) s = s.slice(1).trim();
  if (!s || isRegexPattern(s)) return null;
  const foldersOnly = s.endsWith("/");
  s = s.replace(/\/+$/, "");
  const anchored = s.includes("/");
  s = s.replace(/^\/+/, "");
  if (!s || isRegexPattern(s)) return null;
  const glob = compileGlob(s, anchored);
  return { pattern: s, negated, anchored, foldersOnly, glob };
}

export function compileRuleList(rules: readonly CompiledRule[]): CompiledRuleSet {
  const pathMap = new Map<string, { file: CompiledRule | null; dir: CompiledRule | null }>();
  const nameMap = new Map<string, { file: CompiledRule | null; dir: CompiledRule | null }>();
  const other: CompiledRule[] = [];

  const put = (map: Map<string, { file: CompiledRule | null; dir: CompiledRule | null }>, key: string, rule: CompiledRule) => {
    let entry = map.get(key);
    if (!entry) {
      entry = { file: null, dir: null };
      map.set(key, entry);
    }
    entry.dir = rule;
    if (!rule.foldersOnly) entry.file = rule;
  };

  for (const rule of rules) {
    if (rule.glob.literal !== null) put(pathMap, rule.glob.literal, rule);
    else if (rule.glob.exactName !== null) put(nameMap, rule.glob.exactName, rule);
    else other.push(rule);
  }
  other.reverse();
  return { rules, pathMap, nameMap, other };
}

function parseRuleListInternal(lines: readonly RuleInputLine[], isKind: boolean): CompiledRuleSet {
  const out: CompiledRule[] = [];
  for (const entry of conflictSides(lines)) {
    const text = String(typeof entry === "string" ? entry : entry.text ?? "").trim();
    if (!text || text[0] === "#" || CONFLICT_MARKER.test(text)) continue;
    const match = KIND_LINE.exec(text);
    if (isKind ? !match : Boolean(match)) continue;
    const rawPat = isKind ? match![2]! : text;
    const parsed = parsePatternSpec(rawPat);
    if (!parsed) continue;
    const source = typeof entry === "string" ? null : entry.source ?? null;
    const line = typeof entry === "string" ? null : entry.line ?? null;
    const prefix = isKind ? (match![1]!.toLowerCase() as AgentItemKind) : undefined;
    out.push({
      index: out.length,
      text,
      source,
      line,
      negated: parsed.negated,
      anchored: parsed.anchored,
      foldersOnly: parsed.foldersOnly,
      literal: parsed.glob.literal,
      glob: parsed.glob,
      ...(isKind ? { kind: parsed.negated ? null : prefix!, prefix: prefix! } : { section: parsed.negated ? "human" : "agent" }),
    });
  }
  return compileRuleList(out);
}

export const parseRules = (lines: readonly RuleInputLine[]): CompiledRuleSet => parseRuleListInternal(lines, false);
export const parseKindRules = (lines: readonly RuleInputLine[]): CompiledRuleSet => parseRuleListInternal(lines, true);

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

export function lineToGlobRule(rawLine: string): { readonly ok: true; readonly rule: GlobRule; readonly isLiteral: boolean; readonly literalPath: string | null } | { readonly ok: false; readonly reason: "empty" | "regex-unsupported" } {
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
  const isLiteral = anchored && !/[*?]/.test(normalizedPat);
  const target: GlobRule["target"] = kindMatch
    ? (negated ? "clear-kind" : (kindMatch[1]!.toLowerCase() as AgentItemKind))
    : (negated ? "human" : "agent");
  return {
    ok: true,
    rule: { pattern: anchored ? `/${normalizedPat}` : normalizedPat, target, negated, foldersOnly },
    isLiteral,
    literalPath: isLiteral ? normalizedPat : null,
  };
}

export function validateGlobRules(rules: readonly GlobRule[]): { readonly ok: true } | { readonly ok: false; readonly pattern: string } {
  for (const rule of rules) {
    if (isRegexPattern(rule.pattern)) return { ok: false, pattern: rule.pattern };
  }
  return { ok: true };
}

function matchSingleRule(rule: CompiledRule, item: RuleTargetItem, low: { p?: string; n?: string }): boolean {
  if (rule.foldersOnly && !item.folder) return false;
  if (rule.anchored) {
    const lp = (low.p ??= item.lowerPath ?? item.path.toLowerCase());
    return matchGlob(rule.glob, item.path, lp);
  }
  const ln = (low.n ??= item.lowerName ?? item.name.toLowerCase());
  return matchGlob(rule.glob, item.name, ln);
}

export function ruleMatch(compiled: CompiledRuleSet, item: RuleTargetItem, skipPath: string | null = null): CompiledRule | null {
  if (!compiled.rules.length) return null;
  const low: { p?: string; n?: string } = {};
  if (item.lowerPath !== undefined) low.p = item.lowerPath;
  if (item.lowerName !== undefined) low.n = item.lowerName;
  if (skipPath === null) {
    let best: CompiledRule | null = null;
    let bestIndex = -1;
    const pick = (entry: { file: CompiledRule | null; dir: CompiledRule | null } | undefined) => {
      const hit = entry ? (item.folder ? entry.dir : entry.file) : null;
      if (hit && hit.index > bestIndex) {
        best = hit;
        bestIndex = hit.index;
      }
    };
    if (compiled.pathMap.size) pick(compiled.pathMap.get((low.p ??= item.lowerPath ?? item.path.toLowerCase())));
    if (compiled.nameMap.size) pick(compiled.nameMap.get((low.n ??= item.lowerName ?? item.name.toLowerCase())));
    for (const rule of compiled.other) {
      if (rule.index <= bestIndex) break;
      if (matchSingleRule(rule, item, low)) return rule;
    }
    return best;
  }
  const skip = skipPath.toLowerCase();
  for (let i = compiled.rules.length - 1; i >= 0; i -= 1) {
    const rule = compiled.rules[i]!;
    if (rule.literal !== skip && matchSingleRule(rule, item, low)) return rule;
  }
  return null;
}

export function ruleSection(compiled: CompiledRuleSet, item: RuleTargetItem, skipPath: string | null = null): FileSection | null {
  const match = ruleMatch(compiled, item, skipPath);
  return match?.literal ? (match.section ?? null) : (item.legacySection ?? match?.section ?? null);
}

export function ruleKind(compiled: CompiledRuleSet, item: RuleTargetItem): AgentItemKind | null | undefined {
  return ruleMatch(compiled, item)?.kind;
}

export function isLiteralLineFor(line: string, path: string): boolean {
  const first = parseRules([line]).rules[0];
  return first?.literal === path.toLowerCase();
}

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

export function parseSwitcherGroups(text: string): FolderEntry[][] {
  const groups: FolderEntry[][] = [];
  let current: FolderEntry[] = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (current.length) {
        groups.push(current);
        current = [];
      }
      continue;
    }
    if (line[0] === "#") continue;
    const eq = line.lastIndexOf("=");
    const folder = (eq < 0 ? line : line.slice(0, eq)).trim().replace(/^\/+|\/+$/g, "");
    const rawIcon = eq < 0 ? "" : line.slice(eq + 1).trim().replace(/^lucide-/i, "").toLowerCase();
    if (folder) current.push({ path: folder, icon: /^[a-z0-9-]+$/.test(rawIcon) ? rawIcon : "folder" });
  }
  if (current.length) groups.push(current);
  return groups;
}

export function renameInGlobRules(rules: readonly GlobRule[], oldPath: string, newPath: string): readonly GlobRule[] | null {
  const from = oldPath.toLowerCase();
  let changed = false;
  const next = rules.map(rule => {
    if (/[*?]/.test(rule.pattern)) return rule;
    const leadingSlash = rule.pattern.startsWith("/");
    const clean = rule.pattern.replace(/^\/+|\/+$/g, "");
    if (!leadingSlash && !clean.includes("/")) return rule;
    const low = clean.toLowerCase();
    const rest = low === from ? "" : low.startsWith(`${from}/`) ? clean.slice(from.length) : null;
    if (rest === null) return rule;
    changed = true;
    return { ...rule, pattern: `${leadingSlash ? "/" : ""}${newPath}${rest}` };
  });
  return changed ? next : null;
}

export function renamePathPrefix(path: string, oldPath: string, newPath: string): string | null {
  const low = path.toLowerCase();
  const from = oldPath.toLowerCase();
  if (low === from) return newPath;
  if (low.startsWith(`${from}/`) ) return `${newPath}${path.slice(oldPath.length)}`;
  return null;
}
