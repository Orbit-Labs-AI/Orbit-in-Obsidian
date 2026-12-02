import { randomUUID } from "node:crypto";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import type { ContextUsage, SessionEntry } from "@earendil-works/pi-coding-agent";

export const ENTRY_TYPE = "orbit.pi-metrics.v2";
export const LEGACY_ENTRY_TYPE = "orbit.pi-metrics.v1";
export const RUN_ENTRY_TYPE = "orbit.pi-metrics.run.v2";
export const TRACE_ENTRY_TYPE = "orbit.pi-metrics.trace.v2";
export const REFRESH_MS = 250;
const WINDOW_MS = 2000;
export const SAMPLE_CHUNK_SIZE = 128;
const BUCKET_MS = 100;
export const THROUGHPUT_BASIS = "reported_output_tokens/observed_stream_elapsed_seconds";
const LEGACY_THROUGHPUT_BASIS = "reported_output_tokens/full_request_elapsed_seconds";
type ThroughputBasis = typeof THROUGHPUT_BASIS | typeof LEGACY_THROUGHPUT_BASIS;

export interface Totals { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }
export interface CostRates { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface CostTier extends CostRates { inputTokensAbove: number }
export interface CostSchedule extends CostRates { imageOutput?: number; tiers?: readonly CostTier[] }
export interface CostCatalogModel { provider: string; id: string; cost?: CostSchedule }
export type CostLookup = (provider?: string, model?: string, api?: string, responseModel?: string) => CostSchedule | undefined;
export type DeltaKind = "text_delta" | "thinking_delta" | "toolcall_delta";
export interface CharacterCounts { text: number; thinking: number; toolArguments: number }
export interface RateSample {
  elapsedMs: number;
  /** Estimated OBSERVED output only, not provider tokens or hidden reasoning. */
  tps: number | null;
  observedCharacters?: CharacterCounts; // Absent in v1 samples.
}

export interface Timing {
  startedAt: string | null;
  timingBasis: "context_with_system" | "unavailable";
  ttftMs: number | null;
  firstTextMs: number | null;
  responseMs: number | null;
  streamMs: number | null;
  observedCharacters: number;
  deltaCount: number;
  estimatedOutputTokens: number;
  liveTps: number | null;
  samples: RateSample[];
  sampleIntervalMs: number;
  requestContext: ContextUsage | null;
}
export interface Measurement extends Timing {
  observedRateBasis: "codepoints/4/request-clipped-rolling-window";
  observedWindowMs: number;
  observedBucketMs: number;
  endedAt: string | null;
  firstThinkingMs: number | null;
  firstToolCallMs: number | null;
  firstDeltaKind: DeltaKind | null;
  charactersByKind: CharacterCounts;
  sampleCount: number;
}
interface RecordBase extends Timing {
  messageEntryId: string;
  provider: string;
  api: string;
  model: string;
  responseModel?: string;
  stopReason: string;
  providerDurationMs: number | null;
  outputTps: number | null;
  usage: Usage;
  context: ContextUsage | null;
  sessionTotals: Totals;
}
export interface LegacyMetricRecord extends RecordBase { schemaVersion: 1; run?: undefined }
export type RateUnavailable = "incomplete-response" | "invalid-output-usage" | "missing-output-usage" | "unknown-stream-duration" | "unknown-request-duration";
export interface RequestRecord extends RecordBase, Measurement {
  schemaVersion: 2;
  requestId: string;
  runId: string | null;
  requestIndex: number;
  requestStartOffsetMs: number | null;
  throughputBasis: ThroughputBasis;
  rateUnavailable: RateUnavailable | null;
  /** Pi's normalized breakdown; zero may be an adapter default, not evidence of no thinking. */
  reasoningTokens: number | null;
  reasoningBreakdown: "positive" | "zero-or-unreported";
  hiddenReasoningTokens: null;
  hiddenReasoningMs: null;
  sampleChunks: number;
  samplesComplete: boolean;
  run: RunRecord | null;
}
export type MetricRecord = RequestRecord | LegacyMetricRecord;
export interface ToolTiming {
  requestId: string | null;
  toolCallId: string;
  toolName: string;
  parentToolCallId?: string;
  startOffsetMs: number | null;
  endOffsetMs: number | null;
  durationMs: number;
  finished: boolean;
  isError: boolean | null;
}
export interface RunRecord {
  schemaVersion: 2;
  runId: string;
  state: "running" | "settled" | "interrupted";
  timingBasis: "agent_start" | "unavailable";
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: number | null;
  ttftMs: number | null;
  firstTextMs: number | null;
  firstThinkingMs: number | null;
  firstToolCallMs: number | null;
  firstDeltaKind: DeltaKind | null;
  loops: number;
  /** Full ID/tool lists are emitted at settlement/interruption, not copied into every checkpoint. */
  listsComplete: boolean;
  requestCount: number;
  toolCount: number;
  requestIds: string[];
  messageEntryIds: string[];
  completedRequests: number;
  pendingRequests: number;
  eligibleRequests: number;
  reportedOutputTokens: number;
  knownReasoningTokens: number;
  positiveReasoningBreakdowns: number;
  reasoningUnknownOrZeroRequests: number;
  measuredRequestMs: number;
  coveredRequestMs: number;
  /** First-observed-token to completion time; absent in older full-request summaries. */
  coveredStreamMs?: number;
  coveredOutputTokens: number;
  effectiveTps: number | null;
  throughputBasis: ThroughputBasis;
  toolWallMs: number;
  tools: ToolTiming[];
  aborted: boolean;
  recordingComplete: boolean;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const number = (n: unknown) => finite(n) ? n : 0;
const optionalNumber = (n: unknown) => n === null || finite(n);
const emptyCounts = (): CharacterCounts => ({ text: 0, thinking: 0, toolArguments: 0 });
const total = <T>(items: readonly T[], value: (item: T) => number) => items.reduce((sum, item) => sum + value(item), 0);
/** Milliseconds from `start` to `time`, or null when either is unknown. */
const since = (start: number | null, time: number | null) => start === null || time === null ? null : time - start;
const codePoints = (text: string) => {
  let length = 0;
  for (const _character of text) length++;
  return length;
};

/** The mean of the known values, or null when none is known. */
export function mean(values: readonly (number | null)[]): number | null {
  const known = values.filter((n): n is number => n !== null);
  return known.length ? total(known, n => n) / known.length : null;
}

const CHARACTER_KEYS: Record<DeltaKind, keyof CharacterCounts> = { text_delta: "text", thinking_delta: "thinking", toolcall_delta: "toolArguments" };
export const isDeltaKind = (kind: string): kind is DeltaKind => Object.hasOwn(CHARACTER_KEYS, kind);

/** First arrival of any observed delta and of each kind, on the monotonic clock. */
class Arrivals {
  first: number | null = null;
  private firstKind: DeltaKind | null = null;
  private byKind: Partial<Record<DeltaKind, number>> = {};
  /** Notes an arrival; true when it is the first of its kind. */
  note(kind: DeltaKind, now: number): boolean {
    this.first ??= now;
    this.firstKind ??= kind;
    if (this.byKind[kind] !== undefined) return false;
    this.byKind[kind] = now;
    return true;
  }
  /** The arrivals as offsets from `start`. */
  timing(start: number | null) {
    const firstOf = (kind: DeltaKind) => since(start, this.byKind[kind] ?? null);
    return {
      ttftMs: since(start, this.first), firstTextMs: firstOf("text_delta"), firstThinkingMs: firstOf("thinking_delta"),
      firstToolCallMs: firstOf("toolcall_delta"), firstDeltaKind: this.firstKind,
    };
  }
}

export function snapshotContext(usage: ContextUsage | undefined): ContextUsage | null {
  if (!usage || !finite(usage.contextWindow) || usage.contextWindow === 0) return null;
  return { tokens: finite(usage.tokens) ? usage.tokens : null, contextWindow: usage.contextWindow, percent: finite(usage.percent) ? usage.percent : null };
}
/** Numerical allowlist; never retain text, arguments, credentials or raw provider events. */
export function snapshotUsage(usage: Usage): Usage {
  return {
    input: number(usage?.input), output: number(usage?.output), cacheRead: number(usage?.cacheRead), cacheWrite: number(usage?.cacheWrite),
    totalTokens: number(usage?.totalTokens),
    ...(finite(usage?.reasoning) ? { reasoning: usage.reasoning } : {}),
    ...(finite(usage?.cacheWrite1h) ? { cacheWrite1h: usage.cacheWrite1h } : {}),
    cost: { input: number(usage?.cost?.input), output: number(usage?.cost?.output), cacheRead: number(usage?.cost?.cacheRead),
      cacheWrite: number(usage?.cost?.cacheWrite), total: number(usage?.cost?.total) },
  };
}
const CANONICAL_COST_PROVIDERS = ["google", "anthropic", "openai", "google-vertex", "google-gemini-cli"];
const EFFORT_SUFFIX_RE = /-(?:low|medium|high|xhigh|max)$/;
const AGY_MODEL_ALIASES: Record<string, string> = {
  "gemini-pro-orchestrator-neon": "gemini-4-neon",
  "gemini-pro-orchestrator": "gemini-4-carbon",
  "gemini-pro-orchestrator-carbon": "gemini-4-carbon",
  "gemini-pro-orchestrator-argon": "gemini-4-argon",
  "gemini-pro-orchestrator-hydrogen": "gemini-4-hydrogen",
};

const slugifyModelId = (id: string) => id.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function hasPositiveRates(rates: CostRates | undefined): boolean {
  return rates !== undefined && (number(rates.input) > 0 || number(rates.output) > 0 || number(rates.cacheRead) > 0 || number(rates.cacheWrite) > 0);
}
function hasNonZeroCost(schedule: CostSchedule | undefined): schedule is CostSchedule {
  return schedule !== undefined && (hasPositiveRates(schedule) || (schedule.tiers?.some(hasPositiveRates) ?? false));
}

/** Matches Antigravity/agy bridge providers (both ACP and stream-json/-p engines). */
export function isAntigravityProvider(provider: string | undefined, api?: string): boolean {
  const p = provider?.trim().toLowerCase() ?? "";
  const a = api?.trim().toLowerCase() ?? "";
  return p === "antigravity" || p.startsWith("antigravity-") || p === "agy" || p.startsWith("agy-")
    || a === "agy-bridge" || a.startsWith("agy-") || a === "antigravity-acp" || a.startsWith("antigravity-");
}

/** Detects client-side ACP Gate-B synthetic usage estimates emitted on parked toolUse turns
 *  before the server sends its first exact PromptResponse.usage. Real server usage (both ACP
 *  PromptResponse and stream-json/-p step_update) always satisfies input + output + cache >= totalTokens. */
export function isSyntheticAgyUsage(message: { provider?: string; api?: string; stopReason?: string; usage?: Usage }): boolean {
  if (!isAntigravityProvider(message.provider, message.api) || message.stopReason !== "toolUse") return false;
  const u = message.usage;
  if (!u) return false;
  const input = number(u.input), output = number(u.output), cacheRead = number(u.cacheRead), cacheWrite = number(u.cacheWrite);
  const totalTokens = number(u.totalTokens);
  return input > 0 && cacheRead === 0 && cacheWrite === 0 && totalTokens > input + output;
}

function modelCandidates(model: string): string[] {
  const seen = new Set<string>();
  const add = (value: string) => {
    const clean = value.trim().toLowerCase();
    if (clean && !seen.has(clean)) seen.add(clean);
  };
  const raw = model.trim().toLowerCase();
  if (!raw) return [];
  const slash = raw.indexOf("/");
  const unprefixed = slash >= 0 ? raw.slice(slash + 1) : raw;
  for (const base of [raw, unprefixed]) {
    add(base);
    const stripped = base.replace(EFFORT_SUFFIX_RE, "");
    add(stripped);
    const alias = AGY_MODEL_ALIASES[base] ?? AGY_MODEL_ALIASES[stripped]
      ?? AGY_MODEL_ALIASES[slugifyModelId(base)] ?? AGY_MODEL_ALIASES[slugifyModelId(stripped)];
    if (alias) add(alias);
  }
  return [...seen];
}

/** Builds a pricing lookup from Pi's model registry so zero-priced Antigravity/agy models
 *  (ACP and -p/stream-json) resolve to their canonical upstream model rates without pricing
 *  intentionally free local models. */
export function createCostLookup(models: readonly CostCatalogModel[]): CostLookup {
  const exact = new Map<string, CostSchedule>();
  const byId = new Map<string, { priority: number; cost: CostSchedule }>();
  const bySlug = new Map<string, { priority: number; cost: CostSchedule }>();
  const setPreferred = (map: Map<string, { priority: number; cost: CostSchedule }>, key: string, priority: number, cost: CostSchedule) => {
    if (!key) return;
    const prev = map.get(key);
    if (!prev || priority < prev.priority) map.set(key, { priority, cost });
  };
  for (const model of models) {
    if (!hasNonZeroCost(model.cost)) continue;
    const prov = model.provider.trim().toLowerCase();
    const id = model.id.trim().toLowerCase();
    if (!prov || !id) continue;
    const exactKey = `${prov}\0${id}`;
    if (!exact.has(exactKey)) exact.set(exactKey, model.cost);
    const rank = CANONICAL_COST_PROVIDERS.indexOf(prov);
    const priority = rank >= 0 ? rank : CANONICAL_COST_PROVIDERS.length;
    setPreferred(byId, id, priority, model.cost);
    setPreferred(bySlug, slugifyModelId(id), priority, model.cost);
  }
  return (provider, model, api, responseModel) => {
    if (!isAntigravityProvider(provider, api)) return undefined;
    const prov = provider?.trim().toLowerCase() ?? "";
    const rawIds = [responseModel, model].filter((id): id is string => typeof id === "string" && id.trim().length > 0);
    if (!rawIds.length) return undefined;
    if (prov) {
      for (const raw of rawIds) {
        const direct = exact.get(`${prov}\0${raw.trim().toLowerCase()}`);
        if (direct) return direct;
      }
    }
    for (const raw of rawIds) {
      for (const candidate of modelCandidates(raw)) {
        const slug = slugifyModelId(candidate);
        const found = byId.get(candidate) ?? bySlug.get(slug)
          ?? byId.get(`${candidate}-preview`) ?? bySlug.get(`${slug}-preview`)
          ?? byId.get(`${candidate}-latest`) ?? bySlug.get(`${slug}-latest`);
        if (found) return found.cost;
      }
    }
    return undefined;
  };
}

/** Computes usage cost matching @earendil-works/pi-ai's calculateCost (including tiered rates). */
export function computeUsageCost(usage: Usage, schedule: CostSchedule): Usage["cost"] {
  const input = number(usage.input), output = number(usage.output), cacheRead = number(usage.cacheRead), cacheWrite = number(usage.cacheWrite);
  const inputTokens = input + cacheRead + cacheWrite;
  let rates: CostRates = schedule;
  let matchedThreshold = -1;
  for (const tier of schedule.tiers ?? []) {
    if (finite(tier.inputTokensAbove) && inputTokens > tier.inputTokensAbove && tier.inputTokensAbove > matchedThreshold) {
      rates = tier;
      matchedThreshold = tier.inputTokensAbove;
    }
  }
  const longWrite = Math.min(cacheWrite, number(usage.cacheWrite1h));
  const shortWrite = cacheWrite - longWrite;
  const imageRate = finite(schedule.imageOutput) ? schedule.imageOutput : undefined;
  const rawImageOutput = (usage as { imageOutput?: unknown }).imageOutput;
  let imageTokens = 0;
  if (imageRate !== undefined) {
    const reportedImageTokens = finite(rawImageOutput) ? rawImageOutput : output;
    imageTokens = Math.min(output, reportedImageTokens);
  }
  const inputCost = (number(rates.input) / 1_000_000) * input;
  const outputCost = (number(rates.output) * (output - imageTokens) + (imageRate ?? 0) * imageTokens) / 1_000_000;
  const cacheReadCost = (number(rates.cacheRead) / 1_000_000) * cacheRead;
  const cacheWriteCost = (number(rates.cacheWrite) * shortWrite + number(rates.input) * 2 * longWrite) / 1_000_000;
  const total = inputCost + outputCost + cacheReadCost + cacheWriteCost;
  return {
    input: finite(inputCost) ? inputCost : 0,
    output: finite(outputCost) ? outputCost : 0,
    cacheRead: finite(cacheReadCost) ? cacheReadCost : 0,
    cacheWrite: finite(cacheWriteCost) ? cacheWriteCost : 0,
    total: finite(total) ? total : 0,
  };
}

/** Snapshots usage and fills catalog cost when an Antigravity/agy provider reported zero cost. */
export function resolveUsage(
  usage: Usage,
  meta?: { provider?: string; model?: string; responseModel?: string; api?: string },
  costLookup?: CostLookup,
): Usage {
  const snap = snapshotUsage(usage);
  if (snap.cost.total > 0 || !costLookup || !meta) return snap;
  if (snap.input === 0 && snap.output === 0 && snap.cacheRead === 0 && snap.cacheWrite === 0) return snap;
  const schedule = costLookup(meta.provider, meta.model, meta.api, meta.responseModel);
  if (!schedule) return snap;
  return { ...snap, cost: computeUsageCost(snap, schedule) };
}

/** Latest real cache hit percentage (0..100) on the active branch, or null when unavailable.
 *  Skips zero-prompt turns (e.g. parked ACP toolUse occupancy frames) and synthetic ACP estimates. */
export function branchCacheHit(entries: readonly SessionEntry[]): number | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    if (isSyntheticAgyUsage(entry.message)) continue;
    const u = entry.message.usage;
    if (!u) continue;
    const prompt = number(u.input) + number(u.cacheRead) + number(u.cacheWrite);
    if (prompt > 0) return (number(u.cacheRead) / prompt) * 100;
  }
  return null;
}

/** Pi-native whole-session accounting, including abandoned branches and auxiliary usage. */
export function sessionTotals(entries: readonly SessionEntry[], costLookup?: CostLookup): Totals {
  const totals: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let activeProvider: string | undefined;
  let activeModel: string | undefined;
  for (const entry of entries) {
    if (entry.type === "model_change") {
      activeProvider = entry.provider;
      activeModel = entry.modelId;
      continue;
    }
    let usage: Usage | undefined;
    let meta: { provider?: string; model?: string; responseModel?: string; api?: string } | undefined;
    if (entry.type === "usage") {
      usage = entry.usage;
      meta = { provider: entry.provider, model: entry.model };
    } else if (entry.type === "compaction" || entry.type === "branch_summary") {
      usage = entry.usage;
      meta = { provider: activeProvider, model: activeModel };
    } else if (entry.type === "message" && entry.message.role === "assistant") {
      activeProvider = entry.message.provider;
      activeModel = entry.message.model;
      if (isSyntheticAgyUsage(entry.message)) continue;
      usage = entry.message.usage;
      meta = { provider: entry.message.provider, model: entry.message.model, responseModel: entry.message.responseModel, api: entry.message.api };
    } else if (entry.type === "message" && entry.message.role === "toolResult") {
      usage = entry.message.usage;
    }
    if (!usage) continue;
    const resolved = costLookup && meta ? resolveUsage(usage, meta, costLookup) : usage;
    for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) totals[key] += number(resolved[key]);
    totals.cost += number(resolved.cost?.total);
  }
  return totals;
}

/** One conversational request. All duration arithmetic uses the monotonic clock, without rounding. */
export class RequestMeter {
  private start: number | null;
  private startedAt: string | null;
  private arrivals = new Arrivals();
  private end: number | null = null;
  private endWall: string | null = null;
  private characters = emptyCounts();
  private deltas = 0;
  private buckets = new Map<number, number>();
  private samples: RateSample[] = [];
  private totalSamples = 0;
  private lastSample: number | null = null;
  private requestContext: ContextUsage | null;
  private now: () => number;
  private wallNow: () => number;

  constructor(context: ContextUsage | undefined, now: () => number = () => performance.now(), wallNow: () => number = Date.now, knownStart = true) {
    this.now = now;
    this.wallNow = wallNow;
    this.start = knownStart ? now() : null;
    this.startedAt = knownStart ? new Date(wallNow()).toISOString() : null;
    this.requestContext = snapshotContext(context);
  }
  /** Counts a streamed delta; true when it is the first of its kind. */
  observe(type: string, delta: string, now = this.now()): boolean {
    if (this.end !== null || !isDeltaKind(type) || !delta) return false;
    const firstOfKind = this.arrivals.note(type, now);
    const length = codePoints(delta);
    this.characters[CHARACTER_KEYS[type]] += length;
    this.deltas++;
    const bucket = Math.floor(now / BUCKET_MS);
    this.buckets.set(bucket, (this.buckets.get(bucket) ?? 0) + length);
    this.prune(now);
    return firstOfKind;
  }
  private prune(now: number): void {
    for (const bucket of this.buckets.keys()) if ((bucket + 1) * BUCKET_MS <= now - WINDOW_MS) this.buckets.delete(bucket);
  }
  rate(now = this.end ?? this.now()): number | null {
    this.prune(now);
    const first = this.arrivals.first;
    if (this.start === null || first === null || this.deltas < 2 || now - first < REFRESH_MS) return null;
    // Clip the observation window at request start, not the first arrival. Counting
    // the entire first chunk over only the time after it would inflate startup rates.
    return total([...this.buckets.values()], n => n) / 4 / (Math.min(WINDOW_MS, now - this.start) / 1000);
  }
  sample(force = false): void {
    if (this.start === null) return;
    const now = this.end ?? this.now(), elapsedMs = now - this.start;
    if (this.lastSample !== null && (elapsedMs <= this.lastSample || (!force && elapsedMs - this.lastSample < REFRESH_MS))) return;
    this.lastSample = elapsedMs;
    this.totalSamples++;
    this.samples.push({ elapsedMs, tps: this.rate(now), observedCharacters: { ...this.characters } });
  }
  pendingSamples(): RateSample[] { return this.samples.map(sample => ({ ...sample, ...(sample.observedCharacters ? { observedCharacters: { ...sample.observedCharacters } } : {}) })); }
  get pendingSampleCount(): number { return this.samples.length; }
  acknowledgeSamples(count: number): void { this.samples.splice(0, count); }
  finish(): void {
    if (this.end !== null) return;
    this.end = this.now();
    this.endWall = new Date(this.wallNow()).toISOString();
    this.sample(true);
  }
  view(includeSamples = false): Measurement {
    const now = this.end ?? this.now();
    const observed = this.characters.text + this.characters.thinking + this.characters.toolArguments;
    return {
      observedRateBasis: "codepoints/4/request-clipped-rolling-window", observedWindowMs: WINDOW_MS, observedBucketMs: BUCKET_MS,
      startedAt: this.startedAt, endedAt: this.endWall, timingBasis: this.start === null ? "unavailable" : "context_with_system",
      ...this.arrivals.timing(this.start), responseMs: since(this.start, now), streamMs: since(this.arrivals.first, now),
      observedCharacters: observed, charactersByKind: { ...this.characters }, deltaCount: this.deltas, estimatedOutputTokens: observed / 4,
      liveTps: this.rate(now), samples: includeSamples ? this.pendingSamples() : [], sampleCount: this.totalSamples,
      sampleIntervalMs: REFRESH_MS, requestContext: this.requestContext,
    };
  }
}

type RateRecord = Pick<RecordBase, "stopReason" | "usage" | "streamMs"> & { rateUnavailable?: RateUnavailable | null };
function rateUnavailable(record: RateRecord): RateUnavailable | null {
  if (!["stop", "length", "toolUse"].includes(record.stopReason)) return "incomplete-response";
  // Saved usage is sanitized; retain evidence that the original provider usage was invalid.
  if (record.rateUnavailable === "invalid-output-usage" || !finite(record.usage?.output)
    || (record.usage.reasoning !== undefined && (!finite(record.usage.reasoning) || record.usage.reasoning > record.usage.output))) return "invalid-output-usage";
  if (record.usage.output === 0) return "missing-output-usage"; // Pi also uses zero when usage was not reported.
  if (!finite(record.streamMs) || record.streamMs === 0) return "unknown-stream-duration";
  return null;
}
/** Decode-speed estimate from the first observed token to completion, excluding TTFT. */
export function effectiveRate(record: RateRecord): number | null {
  if (rateUnavailable(record) || record.streamMs === null) return null;
  const value = record.usage.output / (record.streamMs / 1000);
  return finite(value) ? value : null;
}
function throughputCoverage(records: readonly MetricRecord[]) {
  const eligible = records.filter(record => effectiveRate(record) !== null);
  const coveredOutputTokens = total(eligible, record => record.usage.output);
  const coveredRequestMs = total(eligible, record => record.responseMs ?? 0);
  const coveredStreamMs = total(eligible, record => record.streamMs ?? 0);
  return { eligibleRequests: eligible.length, coveredOutputTokens, coveredRequestMs, coveredStreamMs,
    effectiveTps: coveredStreamMs > 0 ? coveredOutputTokens / (coveredStreamMs / 1000) : null };
}
export function makeRecord(
  measurement: Measurement, message: AssistantMessage, messageEntryId: string, context: ContextUsage | undefined, totals: Totals,
  identity: { requestId: string; runId: string | null; requestIndex: number; requestStartOffsetMs: number | null } =
    { requestId: messageEntryId || randomUUID(), runId: null, requestIndex: 1, requestStartOffsetMs: null },
  costLookup?: CostLookup,
): RequestRecord {
  const usage = isSyntheticAgyUsage(message)
    ? snapshotUsage(message.usage)
    : resolveUsage(message.usage, { provider: message.provider, model: message.model, responseModel: message.responseModel, api: message.api }, costLookup);
  const raw = { stopReason: message.stopReason, usage: message.usage, streamMs: measurement.streamMs };
  return {
    ...measurement, ...identity, schemaVersion: 2, messageEntryId,
    provider: message.provider, api: message.api, model: message.model, stopReason: message.stopReason,
    ...(message.responseModel ? { responseModel: message.responseModel } : {}),
    providerDurationMs: finite(message.durationMs) ? message.durationMs : null,
    outputTps: effectiveRate(raw), throughputBasis: THROUGHPUT_BASIS, rateUnavailable: rateUnavailable(raw),
    reasoningTokens: finite(message.usage?.reasoning) ? message.usage.reasoning : null,
    reasoningBreakdown: (message.usage?.reasoning ?? 0) > 0 ? "positive" : "zero-or-unreported",
    hiddenReasoningTokens: null, hiddenReasoningMs: null,
    usage, context: snapshotContext(context), sessionTotals: { ...totals }, sampleChunks: 0, samplesComplete: true, run: null,
  };
}

/** Wall time covered by possibly overlapping [start, end] intervals. */
function coveredTime(intervals: [number, number][]): number {
  let covered = 0, end = -Infinity;
  for (const [start, stop] of intervals.sort((a, b) => a[0] - b[0])) {
    covered += Math.max(0, stop - Math.max(start, end));
    end = Math.max(end, stop);
  }
  return covered;
}
// Tool call IDs are scoped to their request.
const toolKey = (toolCallId: string, requestId?: string) => JSON.stringify([requestId ?? null, toolCallId]);

/** One activity through agent_settled, including tool rounds, automatic retries and continuations. */
export class RunMeter {
  readonly id = randomUUID();
  private start: number | null;
  private startedAt: string | null;
  private arrivals = new Arrivals();
  private requests: string[] = [];
  private records = new Map<string, RequestRecord>();
  private tools = new Map<string, { requestId?: string; toolCallId: string; start: number; end: number | null; toolName: string; parentToolCallId?: string; isError: boolean | null }>();
  private loops = 1;
  private now: () => number;
  private wallNow: () => number;
  recordingComplete = true;

  constructor(knownStart = true, now: () => number = () => performance.now(), wallNow: () => number = Date.now) {
    this.now = now;
    this.wallNow = wallNow;
    this.start = knownStart ? now() : null;
    this.startedAt = knownStart ? new Date(wallNow()).toISOString() : null;
  }
  nextLoop(): void { this.loops++; }
  // The clock is read only when the start is known.
  offset(): number | null { return this.start === null ? null : this.now() - this.start; }
  startRequest(id: string): number { this.requests.push(id); return this.requests.length; }
  observe(kind: DeltaKind, delta: string, now = this.now()): void {
    if (delta) this.arrivals.note(kind, now);
  }
  completeRequest(record: RequestRecord): void { this.records.set(record.requestId, record); }
  startTool(toolCallId: string, toolName: string, parentToolCallId?: string, requestId?: string): void {
    const key = toolKey(toolCallId, requestId);
    if (!this.tools.has(key)) this.tools.set(key, { requestId, toolCallId, start: this.now(), end: null, toolName, parentToolCallId, isError: null });
  }
  endTool(toolCallId: string, isError: boolean, requestId?: string): void {
    const tool = this.tools.get(toolKey(toolCallId, requestId));
    if (tool && tool.end === null) {
      tool.end = this.now();
      tool.isError = isError;
    }
  }
  toolTiming(toolCallId: string, requestId?: string, now = this.now()): ToolTiming | null {
    const tool = this.tools.get(toolKey(toolCallId, requestId));
    if (!tool) return null;
    return { requestId: tool.requestId ?? null, toolCallId, toolName: tool.toolName, ...(tool.parentToolCallId ? { parentToolCallId: tool.parentToolCallId } : {}),
      startOffsetMs: since(this.start, tool.start), endOffsetMs: since(this.start, tool.end), durationMs: (tool.end ?? now) - tool.start,
      finished: tool.end !== null, isError: tool.isError };
  }
  view(state: RunRecord["state"] = "running", aborted = false): RunRecord {
    const now = this.now(), running = state === "running", records = [...this.records.values()], tools = [...this.tools.values()];
    const coverage = throughputCoverage(records);
    return {
      schemaVersion: 2, runId: this.id, state, timingBasis: this.start === null ? "unavailable" : "agent_start",
      startedAt: this.startedAt, endedAt: running ? null : new Date(this.wallNow()).toISOString(), elapsedMs: since(this.start, now),
      ...this.arrivals.timing(this.start), loops: this.loops, listsComplete: !running, requestCount: this.requests.length, toolCount: this.tools.size,
      requestIds: running ? [] : [...this.requests],
      messageEntryIds: running ? [] : records.map(record => record.messageEntryId).filter(Boolean), completedRequests: records.length,
      pendingRequests: this.requests.length - records.length, ...coverage,
      reportedOutputTokens: total(records, record => record.usage.output),
      knownReasoningTokens: total(records, record => record.reasoningTokens ?? 0),
      positiveReasoningBreakdowns: records.filter(record => record.reasoningBreakdown === "positive").length,
      reasoningUnknownOrZeroRequests: records.filter(record => record.reasoningBreakdown !== "positive").length,
      measuredRequestMs: total(records, record => record.responseMs ?? 0),
      effectiveTps: state !== "interrupted" && coverage.eligibleRequests === this.requests.length ? coverage.effectiveTps : null,
      throughputBasis: THROUGHPUT_BASIS, toolWallMs: coveredTime(tools.map((tool): [number, number] => [tool.start, tool.end ?? now])),
      tools: running ? [] : tools.flatMap(tool => { const timing = this.toolTiming(tool.toolCallId, tool.requestId, now); if (!timing) return []; return [timing]; }),
      aborted, recordingComplete: this.recordingComplete && (running ||
        (records.length === this.requests.length && records.every(record => Boolean(record.messageEntryId) && record.samplesComplete)
          && tools.every(tool => tool.end !== null))),
    };
  }
}

export function isRunRecord(data: unknown): data is RunRecord {
  if (!data || typeof data !== "object") return false;
  const d = data as RunRecord;
  return d.schemaVersion === 2 && typeof d.runId === "string" && ["running", "settled", "interrupted"].includes(d.state)
    && [d.ttftMs, d.firstTextMs, d.firstThinkingMs, d.firstToolCallMs, d.elapsedMs, d.effectiveTps].every(optionalNumber)
    && [d.requestCount, d.toolCount, d.completedRequests, d.pendingRequests, d.eligibleRequests, d.reportedOutputTokens, d.coveredRequestMs, d.coveredOutputTokens,
      d.measuredRequestMs, d.knownReasoningTokens, d.positiveReasoningBreakdowns, d.reasoningUnknownOrZeroRequests, d.toolWallMs].every(finite)
    && Array.isArray(d.requestIds) && d.requestIds.every(id => typeof id === "string")
    && Array.isArray(d.messageEntryIds) && d.messageEntryIds.every(id => typeof id === "string")
    && typeof d.listsComplete === "boolean" && typeof d.recordingComplete === "boolean"
    && (d.throughputBasis === LEGACY_THROUGHPUT_BASIS || (d.throughputBasis === THROUGHPUT_BASIS && finite(d.coveredStreamMs)));
}
export function isMetricRecord(data: unknown): data is MetricRecord {
  if (!data || typeof data !== "object") return false;
  const d = data as MetricRecord;
  const common = typeof d.messageEntryId === "string" && [d.provider, d.api, d.model, d.stopReason].every(s => typeof s === "string")
    && (d.responseModel === undefined || typeof d.responseModel === "string")
    && [d.ttftMs, d.firstTextMs, d.responseMs, d.streamMs, d.outputTps, d.liveTps].every(optionalNumber)
    && [d.usage?.output, d.usage?.input, d.usage?.cacheRead, d.usage?.cacheWrite].every(finite);
  return common && (d.schemaVersion === 1 || (d.schemaVersion === 2 && typeof d.requestId === "string"
    && (d.runId === null || typeof d.runId === "string") && (d.run === null || isRunRecord(d.run))
    && [THROUGHPUT_BASIS, LEGACY_THROUGHPUT_BASIS].includes(d.throughputBasis)));
}

const assistantIds = (entries: readonly SessionEntry[]) =>
  new Set(entries.filter(e => e.type === "message" && e.message.role === "assistant").map(e => e.id));

/** The last saved request record of each assistant message on the branch, schema 1 included. */
export function branchRecords(entries: readonly SessionEntry[]): MetricRecord[] {
  const records = new Map<string, MetricRecord>();
  const messages = assistantIds(entries);
  for (const entry of entries) {
    if (entry.type === "custom" && [ENTRY_TYPE, LEGACY_ENTRY_TYPE].includes(entry.customType) && isMetricRecord(entry.data)
      && messages.has(entry.data.messageEntryId)) records.set(entry.data.messageEntryId, entry.data);
  }
  return [...records.values()];
}

/** The activity summary an entry carries: a run entry, or the run inside a record or trace. */
function carriedRun(entry: SessionEntry, messages: Set<string>): RunRecord | null {
  if (entry.type !== "custom") return null;
  let raw: unknown = null;
  if (entry.customType === RUN_ENTRY_TYPE) raw = entry.data;
  else if (entry.customType === ENTRY_TYPE) raw = isMetricRecord(entry.data) && messages.has(entry.data.messageEntryId) ? entry.data.run : null;
  else if (entry.customType === TRACE_ENTRY_TYPE && entry.data && typeof entry.data === "object") {
    const trace = entry.data as { kind?: string; run?: unknown; record?: unknown };
    if (trace.kind === "first_observation" || trace.kind === "request_interrupted") raw = trace.run;
    else if (trace.kind === "response_checkpoint" && isMetricRecord(trace.record)) raw = trace.record.run;
  }
  return isRunRecord(raw) ? raw : null;
}

/** The latest summary of each activity on the branch, with rates on the stream-time basis.
 * Pass the branch's records when they are already read, to avoid a second scan. */
export function branchRuns(entries: readonly SessionEntry[], records = branchRecords(entries)): RunRecord[] {
  const runs = new Map<string, RunRecord>();
  const messages = assistantIds(entries);
  for (const entry of entries) {
    const candidate = carriedRun(entry, messages);
    if (isRunRecord(candidate) && candidate.messageEntryIds.every(id => messages.has(id))) runs.set(candidate.runId, candidate);
  }
  return [...runs.values()].map(run => {
    if (run.throughputBasis === THROUGHPUT_BASIS) {
      // Older snapshots may have persisted provisional usage when tools were interrupted.
      return run.state === "interrupted" ? { ...run, effectiveTps: null } : run;
    }
    // Old activity summaries contain full request time, so rebuild from the linked
    // request stream spans. Never relabel an old rate or rewrite session history.
    const requests = records.filter(record => record.schemaVersion === 2 && record.runId === run.runId
      && (!run.listsComplete || run.messageEntryIds.includes(record.messageEntryId)));
    const coverage = throughputCoverage(requests);
    return { ...run, ...coverage, throughputBasis: THROUGHPUT_BASIS,
      effectiveTps: run.state !== "interrupted" && run.pendingRequests === 0 && requests.length === run.completedRequests
        && coverage.eligibleRequests === run.requestCount ? coverage.effectiveTps : null };
  });
}
/** Restore the last display estimate from authoritative branch records, not provisional checkpoints.
 * Replay completed activity prefixes so a later pending/failed request cannot erase an earlier estimate.
 * This is display-only: current activity coverage and stored measurements remain unchanged.
 */
export function lastEffectiveRate(records: readonly MetricRecord[]): number | null {
  let last: number | null = null;
  const runs = new Map<string, { requests: number; eligible: number; output: number; streamMs: number }>();
  for (const record of records) {
    const rate = effectiveRate(record);
    if (record.schemaVersion === 1 || record.runId === null) {
      last = rate ?? last;
      continue;
    }
    const coverage = runs.get(record.runId) ?? { requests: 0, eligible: 0, output: 0, streamMs: 0 };
    runs.set(record.runId, coverage);
    coverage.requests++;
    if (rate !== null && record.streamMs !== null) {
      coverage.eligible++;
      coverage.output += record.usage.output;
      coverage.streamMs += record.streamMs;
    }
    const expected = record.run?.requestCount ?? record.requestIndex;
    if (coverage.requests === expected && coverage.eligible === expected && record.run?.state !== "interrupted") {
      const estimate = coverage.output / (coverage.streamMs / 1000);
      if (finite(estimate)) last = estimate;
    }
  }
  return last;
}

export function summarize(records: readonly MetricRecord[]) {
  const coverage = throughputCoverage(records);
  return { requests: records.length, measuredRequests: coverage.eligibleRequests,
    meanTtftMs: mean(records.map(record => record.ttftMs)), outputTps: coverage.effectiveTps };
}
