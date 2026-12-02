import type { SessionEntry } from "@earendil-works/pi-coding-agent";

/** Same contract on the extension bus and in non-context custom entries. */
export const AGENT_EVENT = "orbit.pi-metrics.agent.v1";
export const DELEGATION_ENTRY = "orbit.pi-metrics.delegation.v1";
export interface AgentTarget { sessionId: string; anchorId: string; toolCallId: string | null }
export interface AgentObservation extends AgentTarget {
  version: 1;
  source: string;
  agentId: string;
  requestId: string;
  sequence: number;
  state: "running" | "complete" | "interrupted";
  provider: string | null;
  model: string | null;
  timingBasis: "context_with_system" | "external_request_start" | "unavailable";
  elapsedMs: number | null;
  ttftMs: number | null;
  responseMs: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  stopReason: "stop" | "length" | "toolUse" | "error" | "aborted" | "deferred" | null;
}
interface DelegationUsage {
  slot: number;
  agent: string;
  model: string | null;
  exitCode: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  cost: number | null;
  turns: number | null;
}
export interface DelegationRecord {
  version: 1;
  toolResultEntryId: string;
  toolCallId: string;
  mode: "single" | "parallel" | "chain";
  results: DelegationUsage[];
}
export interface AgentView { requests: AgentObservation[]; delegations: DelegationRecord[]; rejected: number }

// Strict wire guards shared with translator.ts: no coercion, non-negative and within the safe-integer range.
export const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
export const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
export const integer = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n);
const nullable = (n: unknown) => n === null || finite(n);
const tokens = (n: unknown): number | null => integer(n) ? n : null;
// Identifiers, not arbitrary display strings. Never persist prompt/result/error text.
const identifier = (s: unknown): s is string => typeof s === "string" && /^[\p{L}\p{N}][\p{L}\p{N}._:/@+-]{0,255}$/u.test(s);
const optionalId = (s: unknown) => s === null || identifier(s);
const keys = ["version", "source", "agentId", "requestId", "sessionId", "anchorId", "toolCallId", "sequence", "state", "provider", "model",
  "timingBasis", "elapsedMs", "ttftMs", "responseMs", "outputTokens", "reasoningTokens", "stopReason"] as const;

/** Strict wire validation: reject extra fields, coercion, inconsistent timing and token arithmetic. */
export function parseAgentObservation(value: unknown): AgentObservation | null {
  if (!object(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) return null;
  // SAFETY: exact allowlist key set was just verified above; every field type and invariant is checked immediately below before returning.
  const d = value as unknown as AgentObservation;
  if (d.version !== 1 || ![d.source, d.agentId, d.requestId, d.sessionId, d.anchorId].every(identifier)
      || ![d.toolCallId, d.provider, d.model].every(optionalId) || !integer(d.sequence)
      || !["running", "complete", "interrupted"].includes(d.state)
      || !["context_with_system", "external_request_start", "unavailable"].includes(d.timingBasis)
      || ![d.elapsedMs, d.ttftMs, d.responseMs].every(nullable)
      || ![d.outputTokens, d.reasoningTokens].every(n => n === null || integer(n))
      || (d.stopReason !== null && !["stop", "length", "toolUse", "error", "aborted", "deferred"].includes(d.stopReason))) return null;
  if (d.timingBasis === "unavailable" ? [d.elapsedMs, d.ttftMs, d.responseMs].some(n => n !== null) : d.elapsedMs === null) return null;
  if ((d.ttftMs !== null && (d.elapsedMs === null || d.ttftMs > d.elapsedMs))
      || (d.responseMs !== null && (d.elapsedMs === null || d.responseMs > d.elapsedMs || (d.ttftMs !== null && d.responseMs < d.ttftMs)))
      || (d.reasoningTokens !== null && (d.outputTokens === null || d.reasoningTokens > d.outputTokens))) return null;
  if (d.state === "running" && [d.responseMs, d.outputTokens, d.reasoningTokens, d.stopReason].some(n => n !== null)) return null;
  if (d.state === "complete" && (d.stopReason === null || (d.timingBasis !== "unavailable" && d.responseMs === null))) return null;
  // SAFETY: every allowlisted key in `keys` passed runtime validation on `d` above; rebuilding with those exact keys yields a valid scalar AgentObservation copy.
  return Object.fromEntries(keys.map(key => [key, d[key]])) as unknown as AgentObservation;
}
const agentOwner = (d: AgentObservation): string => JSON.stringify([d.source, d.agentId]);
const agentKey = (d: AgentObservation): string => JSON.stringify([d.source, d.agentId, d.requestId]);
export function agentRate(d: AgentObservation): number | null {
  if (d.state !== "complete" || !["stop", "length", "toolUse"].includes(d.stopReason ?? "") || !integer(d.outputTokens) || d.outputTokens === 0
      || !finite(d.ttftMs) || !finite(d.responseMs) || d.responseMs <= d.ttftMs
      || (d.reasoningTokens !== null && (!integer(d.reasoningTokens) || d.reasoningTokens > d.outputTokens))) return null;
  const rate = d.outputTokens / ((d.responseMs - d.ttftMs) / 1000);
  return Number.isFinite(rate) ? rate : null;
}

/** Global deduplication, branch-local display. Persist BEFORE advancing either map. */
export class AgentLedger {
  private all = new Map<string, AgentObservation>();
  private branch = new Map<string, AgentObservation>();
  private live = new Set<string>();
  private knownAgents = new Set<string>();
  private liveAgents = new Set<string>();
  rejected = 0;
  restore(entries: readonly SessionEntry[], branch: readonly SessionEntry[]): void {
    const read = (items: readonly SessionEntry[]) => {
      const result = new Map<string, AgentObservation>();
      for (const e of items) {
        const d = e.type === "custom" && e.customType === AGENT_EVENT ? parseAgentObservation(e.data) : null;
        if (!d) continue;
        const old = result.get(agentKey(d));
        if (!old || (old.state === "running" && d.sequence > old.sequence && this.consistent(old, d))) result.set(agentKey(d), d);
      }
      return result;
    };
    this.all = read(entries);
    this.branch = read(branch);
    this.live.clear();
    this.liveAgents.clear();
    this.knownAgents = new Set([...this.all.values()].map(agentOwner));
    this.rejected = 0;
  }
  private consistent(old: AgentObservation, d: AgentObservation): boolean {
    return old.sessionId === d.sessionId && old.anchorId === d.anchorId && old.toolCallId === d.toolCallId && old.timingBasis === d.timingBasis
      && (old.ttftMs === null || d.ttftMs === old.ttftMs)
      && (old.elapsedMs === null || (d.elapsedMs !== null && d.elapsedMs >= old.elapsedMs));
  }
  ingest(value: unknown, sessionId: string, branchIds: ReadonlySet<string>, save: (d: AgentObservation) => boolean): "saved" | "ignored" | "rejected" | "save-failed" {
    const d = parseAgentObservation(value);
    const reject = () => { this.rejected++; return "rejected" as const; };
    if (!d || d.sessionId !== sessionId || !branchIds.has(d.anchorId)) return reject();
    const key = agentKey(d), old = this.all.get(key);
    if (old) {
      if (JSON.stringify(old) === JSON.stringify(d)) return "ignored";
      if (d.sequence < old.sequence) return "ignored";
      if (!this.consistent(old, d)) return reject();
      if (d.sequence === old.sequence || old.state !== "running" || !this.branch.has(key) || !this.live.has(key)) return reject();
    }
    // A child invocation belongs to the runtime/branch in which it was first observed.
    // After restore, even a new request ID from that old child must not attach to a shared ancestor.
    const owner = agentOwner(d);
    if (!old && this.knownAgents.has(owner) && !this.liveAgents.has(owner)) return reject();
    if (!save(d)) return "save-failed";
    this.knownAgents.add(owner);
    this.liveAgents.add(owner);
    this.all.set(key, d);
    this.branch.set(key, d);
    this.live.add(key);
    return "saved";
  }
  view(): AgentObservation[] {
    return [...this.branch].map(([key, d]) => d.state === "running" && !this.live.has(key) ? { ...d, state: "interrupted" } : d);
  }
}

/** The Pi 1.3 subagent example supplies aggregate usage, NOT request/delta clocks.
 * Read only its final allowlisted details; never inspect messages, tasks or stderr.
 */
export function subagentUsage(details: unknown, toolCallId: string, toolResultEntryId: string, stored = false): DelegationRecord | null {
  if (!object(details) || typeof details.mode !== "string" || !["single", "parallel", "chain"].includes(details.mode) || !Array.isArray(details.results)
      || !identifier(toolCallId) || !identifier(toolResultEntryId)) return null;
  const results: DelegationUsage[] = [];
  for (const [index, r] of details.results.entries()) {
    if (!object(r) || !identifier(r.agent) || !Number.isSafeInteger(r.exitCode)) continue;
    const usage = stored ? r : r.usage, slot = stored ? tokens(r.slot) : index + 1;
    if (!object(usage) || !slot) continue;
    results.push({ slot, agent: r.agent, model: identifier(r.model) ? r.model : null, exitCode: r.exitCode as number,
      input: tokens(usage.input), output: tokens(usage.output), cacheRead: tokens(usage.cacheRead), cacheWrite: tokens(usage.cacheWrite),
      cost: finite(usage.cost) ? usage.cost : null, turns: tokens(usage.turns) });
  }
  return results.length ? { version: 1, toolCallId, toolResultEntryId, mode: details.mode as DelegationRecord["mode"], results } : null;
}
export function branchDelegations(entries: readonly SessionEntry[]): DelegationRecord[] {
  const ids = new Set(entries.filter(e => e.type === "message" && e.message.role === "toolResult").map(e => e.id));
  const result = new Map<string, DelegationRecord>();
  for (const e of entries) {
    if (e.type !== "custom" || e.customType !== DELEGATION_ENTRY || !object(e.data) || e.data.version !== 1
        || !identifier(e.data.toolResultEntryId) || !ids.has(e.data.toolResultEntryId) || !identifier(e.data.toolCallId) || !Array.isArray(e.data.results)) continue;
    const d = subagentUsage(e.data, e.data.toolCallId, e.data.toolResultEntryId, true);
    if (d) result.set(d.toolResultEntryId, d);
  }
  return [...result.values()];
}

/** Stream-duration weighted coverage, never a sum of parallel child rates or parent usage. */
export function summarizeAgents(requests: readonly AgentObservation[]) {
  const groups = new Map<string, { source: string; agentId: string; requests: number; active: number; covered: number; output: number; streamMs: number; ttftMs: number | null }>();
  for (const d of requests) {
    const key = JSON.stringify([d.source, d.agentId]);
    const group = groups.get(key) ?? { source: d.source, agentId: d.agentId, requests: 0, active: 0, covered: 0, output: 0, streamMs: 0, ttftMs: null };
    group.requests++;
    if (d.state === "running") group.active++;
    group.ttftMs = d.ttftMs; // Latest request, not an invented activity-level TTFT.
    if (agentRate(d) !== null && d.outputTokens !== null && d.responseMs !== null && d.ttftMs !== null) { group.covered++; group.output += d.outputTokens; group.streamMs += d.responseMs - d.ttftMs; }
    groups.set(key, group);
  }
  return [...groups.values()].map(g => ({ ...g, tps: g.streamMs > 0 && Number.isFinite(g.output / (g.streamMs / 1000)) ? g.output / (g.streamMs / 1000) : null }));
}
