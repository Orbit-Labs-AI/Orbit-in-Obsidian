import type { Usage } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Totals } from "./metrics.ts";

/** Translator owns these non-context receipts. Metrics only reads them, never legacy outcome aggregates. */
export const TRANSLATOR_USAGE_ENTRY = "orbit.translator.usage.v1";
export interface TranslatorReceipt {
  version: 1;
  requestId: string;
  provider: string;
  model: string;
  usage: Usage | null;
  status: string;
  direction: "input" | "output" | "subagent";
  nativeAccounting: false;
}
interface ReportedUsage {
  attempts: number;
  reported: number;
  unreported: number;
  totals: Totals | null;
}
export interface TranslatorGroup extends ReportedUsage {
  provider: string;
  model: string;
  direction: TranslatorReceipt["direction"];
  status: string;
}
export interface TranslatorSummary extends ReportedUsage {
  groups: TranslatorGroup[];
  invalid: number;
  duplicates: number;
  conflicts: number;
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const integer = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n);
// Bounded labels, not terminal commands. No coercion of arbitrary objects to display strings.
const label = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0 && s.length <= 256 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);
const keys = ["version", "requestId", "provider", "model", "usage", "status", "direction", "nativeAccounting"] as const;
const tokenKeys = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
const costKeys = ["input", "output", "cacheRead", "cacheWrite", "total"] as const;
const optionalKeys = ["reasoning", "cacheWrite1h"] as const;

function parseUsage(value: unknown): Usage | null {
  if (!object(value) || !object(value.cost) || !tokenKeys.every(k => Object.hasOwn(value, k) && integer(value[k]))
      || Object.keys(value).some(k => ![...tokenKeys, ...optionalKeys, "cost"].includes(k))
      || !optionalKeys.every(k => !Object.hasOwn(value, k) || integer(value[k]))
      || Object.keys(value.cost).length !== costKeys.length
      || !costKeys.every(k => Object.hasOwn(value.cost as object, k) && finite((value.cost as Record<string, unknown>)[k]))) return null;
  // SAFETY: all required token, optional, and cost keys and numeric domains were verified by the allowlist guard above.
  const u = value as unknown as Usage;
  if ((u.reasoning !== undefined && u.reasoning > u.output) || (u.cacheWrite1h !== undefined && u.cacheWrite1h > u.cacheWrite)) return null;
  return { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, totalTokens: u.totalTokens,
    ...(u.reasoning !== undefined ? { reasoning: u.reasoning } : {}), ...(u.cacheWrite1h !== undefined ? { cacheWrite1h: u.cacheWrite1h } : {}),
    cost: { input: u.cost.input, output: u.cost.output, cacheRead: u.cost.cacheRead, cacheWrite: u.cost.cacheWrite, total: u.cost.total } };
}

/** Strict v1 allowlist, including the explicit non-native accounting marker. Missing usage is not zero. */
export function parseTranslatorReceipt(value: unknown): TranslatorReceipt | null {
  if (!object(value) || Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))
      || value.version !== 1 || value.nativeAccounting !== false || ![value.requestId, value.provider, value.model, value.status].every(label)
      || !["input", "output", "subagent"].includes(value.direction as string)) return null;
  const usage = value.usage === null ? null : parseUsage(value.usage);
  if (value.usage !== null && usage === null) return null;
  // SAFETY: exact allowlist key set, version, direction, non-native flag, labels, and usage were verified above.
  const d = value as unknown as TranslatorReceipt;
  return { version: 1, requestId: d.requestId, provider: d.provider, model: d.model, usage, status: d.status, direction: d.direction, nativeAccounting: false };
}

function aggregate(receipts: readonly TranslatorReceipt[]): ReportedUsage {
  const totals: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let reported = 0;
  for (const { usage } of receipts) {
    if (usage === null) continue;
    reported++;
    for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) totals[key] += usage[key];
    totals.cost += usage.cost.total;
  }
  const safe = [totals.input, totals.output, totals.cacheRead, totals.cacheWrite].every(integer) && finite(totals.cost);
  return { attempts: receipts.length, reported, unreported: receipts.length - reported, totals: reported && safe ? totals : null };
}

/** Whole-session, read-only deduplication. Conflicting IDs are excluded rather than choosing an arbitrary amount. */
export function translatorUsage(entries: readonly SessionEntry[]): TranslatorSummary {
  const unique = new Map<string, TranslatorReceipt>(), conflicting = new Set<string>(), seen = new Set<string>();
  let invalid = 0, duplicates = 0;
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== TRANSLATOR_USAGE_ENTRY) continue;
    const receipt = parseTranslatorReceipt(entry.data);
    if (!receipt) { invalid++; continue; }
    const fingerprint = JSON.stringify(receipt);
    if (seen.has(fingerprint)) { duplicates++; continue; }
    seen.add(fingerprint);
    if (!unique.has(receipt.requestId)) unique.set(receipt.requestId, receipt);
    else conflicting.add(receipt.requestId);
  }
  const receipts = [...unique.values()].filter(r => !conflicting.has(r.requestId));
  const groups = new Map<string, TranslatorReceipt[]>();
  for (const r of receipts) {
    const key = JSON.stringify([r.provider, r.model, r.direction, r.status]);
    const group = groups.get(key) ?? [];
    group.push(r);
    groups.set(key, group);
  }
  return { ...aggregate(receipts), invalid, duplicates, conflicts: conflicting.size,
    groups: [...groups.values()].map(group => ({ provider: group[0].provider, model: group[0].model, direction: group[0].direction,
      status: group[0].status, ...aggregate(group) })) };
}
