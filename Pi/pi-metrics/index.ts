import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { agentDetails, footerDetails, formatCacheHit, formatRate, formatTime, layoutFooter, NATIVE_ACCOUNTING_NOTE, translatorDetails, type FooterState } from "./footer.ts";
import { AGENT_EVENT, AgentLedger, branchDelegations, DELEGATION_ENTRY, subagentUsage, type AgentView } from "./agents.ts";
import { translatorUsage } from "./translator.ts";
import {
  branchCacheHit, branchRecords, branchRuns, createCostLookup, ENTRY_TYPE, isDeltaKind, isSyntheticAgyUsage, lastEffectiveRate, makeRecord, mean, REFRESH_MS,
  RequestMeter, RUN_ENTRY_TYPE, RunMeter, SAMPLE_CHUNK_SIZE, sessionTotals, snapshotContext, summarize, TRACE_ENTRY_TYPE,
  type CostLookup, type Measurement, type MetricRecord, type RequestRecord, type RunRecord,
} from "./metrics.ts";

interface RequestIdentity { requestId: string; runId: string; requestIndex: number; requestStartOffsetMs: number | null }
const SAVE_FAILED = "Pi Metrics could not save measurements.";
// Trace kinds Pi Metrics writes, besides request and activity records.
type TraceKind = "samples" | "request_start" | "first_observation" | "response_checkpoint" | "request_interrupted" | "provider_http_error" | "tool_start" | "tool_end";

function costLookupFor(ctx: ExtensionContext): CostLookup | undefined {
  try {
    const models = ctx.modelRegistry?.getAll();
    return models?.length ? createCostLookup(models) : undefined;
  } catch {
    return undefined;
  }
}

function formatSummaryCost(cost: number): string {
  return `${Number.isFinite(cost) ? Number(cost.toFixed(6)) : 0}`;
}

/** The `/metrics` summary of the active branch. */
function branchSummary(ctx: ExtensionContext, agents: AgentView): string {
  const branch = ctx.sessionManager.getBranch(), records = branchRecords(branch);
  const summary = summarize(records), runs = branchRuns(branch, records);
  const entries = ctx.sessionManager.getEntries(), totals = sessionTotals(entries, costLookupFor(ctx));
  const hit = branchCacheHit(branch);
  const errors = new Map<number, number>();
  for (const entry of branch) {
    if (entry.type !== "custom" || entry.customType !== TRACE_ENTRY_TYPE) continue;
    const data = entry.data as { kind?: string; status?: number } | undefined;
    if (data?.kind !== "provider_http_error" || typeof data.status !== "number") continue;
    errors.set(data.status, (errors.get(data.status) ?? 0) + 1);
  }
  return [
    `Pi Metrics · active branch: ${summary.requests} recorded requests · ${runs.length} activities`,
    `Mean activity TTFT(obs) ${formatTime(mean(runs.map(run => run.ttftMs)))} · mean request TTFT(obs) ${formatTime(summary.meanTtftMs)}`,
    `Effective TPS ${formatRate(summary.outputTps)} · usage/duration coverage ${summary.measuredRequests}/${summary.requests} requests`,
    "Effective TPS estimates decode speed: reported output / first-observed-token-to-completion time; TTFT and tool time are excluded.",
    "Output includes reported reasoning; hidden reasoning and buffering can skew this estimate. Not exact server decode speed.",
    "OBS TPS ≈ streamed characters / 4, rolling 2s; unstreamed thinking cannot be estimated live.",
    "Per-request, activity, tool timing and all sampled observations are session metadata. Missing reasoning breakdown is not zero.",
    "Historical rates are recomputed from observed stream time where available; schema 1 activity TTFT is unavailable. Session token/cost totals include all branches.",
    ...(errors.size ? ["Observed provider HTTP errors (attempts, not failed turns): " +
      [...errors].sort(([a], [b]) => a - b).map(([status, count]) => `${status} × ${count}`).join(", ")] : []),
    "", "Native usage · whole session (all branches)",
    `IN ${totals.input} · OUT ${totals.output} · CACHE R ${totals.cacheRead} W ${totals.cacheWrite} · COST $${formatSummaryCost(totals.cost)} · HIT ${formatCacheHit(hit)}`,
    NATIVE_ACCOUNTING_NOTE,
    "", ...translatorDetails(translatorUsage(entries)),
    "", ...agentDetails(agents),
  ].join("\n");
}

/** Observe only. Records are numerical session metadata, never model-visible messages. */
export default function metricsExtension(pi: ExtensionAPI): void {
  let context: ExtensionContext;
  // The current activity (agent_start through agent_settled) and its request.
  let run: RunMeter | undefined;
  let meter: RequestMeter | undefined;
  let identity: RequestIdentity | undefined;
  // The request's sample batches saved so far.
  let samples = { chunks: 0, saved: 0, complete: true };
  // A finished response still waiting for its durable turn_end record.
  let completed: Measurement | undefined;
  // What the footer shows between activities.
  let latest: MetricRecord | undefined;
  let latestRun: RunRecord | undefined;
  let retainedEffectiveTps: number | null = null;
  let saved = new Set<string>();
  const agents = new AgentLedger();
  let delegations: AgentView["delegations"] = [];
  let savedDelegations = new Set<string>();
  let detachAgentBus: (() => void) | undefined;
  const agentView = (): AgentView => ({ requests: agents.view(), delegations, rejected: agents.rejected });
  let timer: ReturnType<typeof setInterval> | undefined;
  let detachAbort: (() => void) | undefined;
  let redraw: (() => void) | undefined;
  let footerEnabled = true, footerCollapsed = false, recordingError = false;
  let footerSnapshot: (() => FooterState) | undefined;
  let stats: { key: string; costLookup: CostLookup | undefined; totals: ReturnType<typeof sessionTotals>; context: ReturnType<typeof snapshotContext>; cacheHit: number | null } | undefined;

  pi.registerFlag("metrics-no-footer", { description: "Record Pi Metrics without replacing the footer", type: "boolean", default: false });

  function stopTimer(): void {
    if (timer) clearInterval(timer);
    timer = undefined;
    detachAbort?.();
    detachAbort = undefined;
  }
  /** Saves an entry. A failure is reported once, marks the activity incomplete and returns false. */
  function save(type: string, data: unknown, ctx: ExtensionContext): boolean {
    try {
      pi.appendEntry(type, data);
      return true;
    } catch {
      if (!recordingError && ctx.hasUI) ctx.ui.notify(SAVE_FAILED, "warning");
      recordingError = true;
      if (run) run.recordingComplete = false;
      redraw?.();
      return false;
    }
  }
  // Event handlers throw on a failed save, so it also reaches Pi's error reporter.
  // Sample batches use save() directly: they are flushed from a timer callback too.
  function persist(type: string, data: unknown, ctx: ExtensionContext): void {
    if (!save(type, data, ctx)) throw new Error(SAVE_FAILED);
  }
  const trace = (kind: TraceKind, data: Record<string, unknown>, ctx: ExtensionContext) => persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind, ...data }, ctx);
  function getStats(ctx: ExtensionContext) {
    const entries = ctx.sessionManager.getEntries();
    const key = `${ctx.sessionManager.getSessionId()}/${ctx.sessionManager.getLeafId()}/${entries.length}/${ctx.model?.provider}/${ctx.model?.id}`;
    if (stats?.key !== key) {
      const costLookup = costLookupFor(ctx);
      stats = {
        key, costLookup,
        totals: sessionTotals(entries, costLookup),
        context: snapshotContext(ctx.getContextUsage()),
        cacheHit: branchCacheHit(ctx.sessionManager.getBranch()),
      };
    }
    return stats;
  }
  function displayState(ctx: ExtensionContext): FooterState {
    const current = getStats(ctx);
    let cacheHit = current.cacheHit;
    if (latest && !latest.messageEntryId && !isSyntheticAgyUsage(latest)) {
      const prompt = latest.usage.input + latest.usage.cacheRead + latest.usage.cacheWrite;
      if (prompt > 0) cacheHit = (latest.usage.cacheRead / prompt) * 100;
    }
    return {
      cwd: ctx.cwd, branch: null, name: ctx.sessionManager.getSessionName(),
      model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "no model", thinking: ctx.thinkingLevel,
      active: meter?.view(), latest, run: run?.view() ?? latestRun, retainedEffectiveTps,
      context: current.context, totals: current.totals, cacheHit, statuses: new Map(), recordingError, collapsed: footerCollapsed, agents: agentView(),
    };
  }
  function toggleFooter(): void {
    // Never reclaim or enable a footer owned by another extension from a shortcut.
    if (!footerEnabled || !redraw) return;
    footerCollapsed = !footerCollapsed;
    redraw();
  }
  pi.registerShortcut("alt+m", { description: "Collapse/expand the Metrics footer", handler: async (_ctx) => toggleFooter() });

  function installFooter(ctx: ExtensionContext): void {
    if (ctx.mode !== "tui" || !footerEnabled) return;
    ctx.ui.setFooter((tui, _theme, footerData) => {
      const request = () => tui.requestRender();
      redraw = request;
      const snapshot = () => ({ ...displayState(context), branch: footerData.getGitBranch(), statuses: footerData.getExtensionStatuses() });
      footerSnapshot = snapshot;
      let button = { start: 0, end: 0 };
      let renderedWidth = 0;
      const unsubscribe = footerData.onBranchChange(request);
      return {
        invalidate() { stats = undefined; button = { start: 0, end: 0 }; },
        dispose() {
          unsubscribe();
          button = { start: 0, end: 0 };
          if (redraw === request) redraw = undefined;
          if (footerSnapshot === snapshot) footerSnapshot = undefined;
        },
        render(width) {
          const layout = layoutFooter(snapshot(), context.ui.theme, width);
          button = layout.toggle;
          renderedWidth = width;
          return layout.lines;
        },
        handleMouse(event) {
          if (tui.mode !== "fullscreen" || redraw !== request || event.width !== renderedWidth || event.y !== 0 ||
              event.x < button.start || event.x >= button.end || event.button !== "left" || event.ctrl || event.alt || event.shift) return;
          // Claim press so the host does not begin transcript selection. Activate only
          // on click (release inside), not twice across a press/release sequence.
          if (event.type === "press") return { handled: true, render: false };
          if (event.type === "click") {
            toggleFooter();
            return { handled: true, render: true };
          }
        },
      };
    });
  }
  /** Rebuilds the display state from the active branch, after a start, resume or navigation. */
  function restore(ctx: ExtensionContext): void {
    stopTimer();
    context = ctx;
    endActivity();
    stats = undefined;
    recordingError = false;
    const branch = ctx.sessionManager.getBranch(), records = branchRecords(branch);
    latest = records.at(-1);
    retainedEffectiveTps = lastEffectiveRate(records);
    latestRun = branchRuns(branch, records).at(-1);
    // A saved running checkpoint is history, not a clock that keeps ticking after resume.
    if (latestRun?.state === "running") latestRun = { ...latestRun, state: "interrupted", effectiveTps: null, recordingComplete: false };
    saved = new Set(records.map(record => record.messageEntryId));
    const entries = ctx.sessionManager.getEntries();
    agents.restore(entries, branch);
    delegations = branchDelegations(branch);
    savedDelegations = new Set(branchDelegations(entries).map(d => d.toolResultEntryId));
    redraw?.();
  }
  function endActivity(): void {
    run = undefined;
    meter = undefined;
    completed = undefined;
    identity = undefined;
  }
  function ensureRun(ctx: ExtensionContext, knownStart = false): RunMeter {
    if (!run) {
      run = new RunMeter(knownStart);
      latestRun = undefined;
      persist(RUN_ENTRY_TYPE, run.view(), ctx);
    }
    return run;
  }
  /** Starts measuring a request; its start is unknown when no context_with_system preceded the response. */
  function startRequest(currentRun: RunMeter, ctx: ExtensionContext, knownStart: boolean): RequestMeter {
    const requestId = randomUUID();
    identity = { requestId, runId: currentRun.id, requestIndex: currentRun.startRequest(requestId),
      requestStartOffsetMs: knownStart ? currentRun.offset() : null };
    meter = knownStart ? new RequestMeter(ctx.getContextUsage()) : new RequestMeter(undefined, undefined, undefined, false);
    samples = { chunks: 0, saved: 0, complete: true };
    return meter;
  }
  function startSampling(ctx: ExtensionContext): void {
    const signal = ctx.signal;
    if (signal?.aborted) return;
    timer = setInterval(() => {
      meter?.sample();
      flushSamples(ctx);
      redraw?.();
    }, REFRESH_MS);
    timer.unref();
    if (signal) {
      const onAbort = () => {
        stopTimer();
        redraw?.();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      detachAbort = () => signal.removeEventListener("abort", onAbort);
    }
  }
  /** Saves pending samples in batches of SAMPLE_CHUNK_SIZE, or all of them when forced. */
  function flushSamples(ctx: ExtensionContext, force = false): void {
    if (!meter || !identity || (!force && meter.pendingSampleCount < SAMPLE_CHUNK_SIZE) || !meter.pendingSampleCount) return;
    const pending = meter.pendingSamples();
    const success = save(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "samples", runId: identity.runId, requestId: identity.requestId,
      chunkIndex: samples.chunks, firstSampleIndex: samples.saved, samples: pending }, ctx);
    if (success) {
      meter.acknowledgeSamples(pending.length);
      samples.saved += pending.length;
      samples.chunks++;
    } else {
      samples.complete = false;
      stopTimer(); // Bound unsaved memory if the session store fails.
    }
  }
  function checkpointInterrupted(ctx: ExtensionContext, reason: "shutdown" | "superseded-context"): void {
    if (!meter || !identity) return;
    meter.finish();
    flushSamples(ctx, true);
    if (run) run.recordingComplete = false;
    trace("request_interrupted", { ...identity, reason, measurement: meter.view(true), run: run?.view("interrupted") ?? null }, ctx);
    meter = undefined;
  }
  function attachRecordDetails(record: RequestRecord): void {
    record.sampleChunks = samples.chunks;
    record.samplesComplete = samples.complete && samples.saved + record.samples.length === record.sampleCount;
    run?.completeRequest(record);
    record.run = run?.view() ?? null;
    // Retain only authoritative estimates. The running activity itself displays
    // provisional usage during tools, but a later transformer may invalidate it.
    // Never put this display fallback into a measurement or current coverage.
    if (record.messageEntryId) retainedEffectiveTps = record.run?.effectiveTps ?? retainedEffectiveTps;
  }

  function ingestAgent(value: unknown, ctx: ExtensionContext): void {
    agents.ingest(value, ctx.sessionManager.getSessionId(), new Set(ctx.sessionManager.getBranch().map(e => e.id)),
      data => save(AGENT_EVENT, data, ctx));
    redraw?.();
  }
  /** Explicit opt-in details field, not heuristic extraction of arbitrary tool text. */
  function ingestToolMetrics(result: unknown, toolCallId: string, ctx: ExtensionContext): void {
    const observations = (result as { details?: { piMetrics?: unknown } } | null)?.details?.piMetrics;
    if (!Array.isArray(observations)) return;
    for (const data of observations) {
      if (data?.toolCallId === toolCallId) ingestAgent(data, ctx);
      else agents.rejected++;
    }
    redraw?.();
  }

  pi.on("session_start", (_event, ctx) => {
    restore(ctx);
    detachAgentBus?.();
    detachAgentBus = pi.events.on(AGENT_EVENT, data => ingestAgent(data, context));
    footerEnabled = !pi.getFlag("metrics-no-footer");
    footerCollapsed = false;
    installFooter(ctx);
  });
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    detachAgentBus?.();
    detachAgentBus = undefined;
    stopTimer();
    try {
      checkpointInterrupted(ctx, "shutdown");
      if (run) {
        if (completed) run.recordingComplete = false;
        persist(RUN_ENTRY_TYPE, run.view("interrupted"), ctx);
      }
    } finally {
      meter = undefined;
      run = undefined;
      completed = undefined;
      redraw = undefined;
      footerSnapshot = undefined;
    }
  });
  pi.on("agent_start", (_event, ctx) => {
    context = ctx;
    if (run) run.nextLoop(); // Retry/compaction/continuation loops are still the same activity.
    else ensureRun(ctx, true);
    redraw?.();
  });
  pi.on("context_with_system", (_event, ctx) => {
    context = ctx;
    stopTimer();
    checkpointInterrupted(ctx, "superseded-context");
    const currentRun = ensureRun(ctx);
    if (completed) currentRun.recordingComplete = false; // A previous request missed its durable boundary.
    const request = startRequest(currentRun, ctx, true);
    completed = undefined;
    stats = undefined;
    request.sample(true);
    startSampling(ctx);
    const initial = request.view();
    trace("request_start", { ...identity, startedAt: initial.startedAt, requestContext: initial.requestContext,
      observation: { basis: initial.observedRateBasis, intervalMs: initial.sampleIntervalMs, windowMs: initial.observedWindowMs, bucketMs: initial.observedBucketMs },
      provider: ctx.model?.provider ?? null, model: ctx.model?.id ?? null, thinkingLevel: ctx.thinkingLevel }, ctx);
    redraw?.();
  });
  // May include a retried or auxiliary request: the host supplies no request ID.
  // Do not attach these to a conversational request, change its clock, or copy headers.
  pi.on("after_provider_response", ({ status }, ctx) => {
    if (Number.isInteger(status) && status >= 400 && status < 600) trace("provider_http_error", { status }, ctx);
  });
  pi.on("message_update", (event, ctx) => {
    const delta = event.assistantMessageEvent;
    if (!meter || !isDeltaKind(delta.type) || !("delta" in delta)) return;
    const observedAt = performance.now();
    const firstOfKind = meter.observe(delta.type, delta.delta, observedAt);
    run?.observe(delta.type, delta.delta, observedAt);
    if (firstOfKind) trace("first_observation", { ...identity, measurement: meter.view(), run: run?.view() ?? null }, ctx);
  });
  pi.on("message_end", (event, ctx) => {
    if (event.message.role !== "assistant") return;
    context = ctx;
    stopTimer();
    const currentRun = ensureRun(ctx);
    const request = meter ?? startRequest(currentRun, ctx, false);
    request.finish();
    // Persist the final sample batch now, before possibly long-running tools. A failed
    // batch remains in the request's inline samples instead of being silently dropped.
    flushSamples(ctx, true);
    completed = request.view(true);
    const current = getStats(ctx);
    latest = makeRecord(completed, event.message, "", undefined, current.totals, identity, current.costLookup);
    attachRecordDetails(latest);
    meter = undefined;
    // Provisional: later message_end transformers may still change the reported usage.
    trace("response_checkpoint", { record: latest }, ctx);
    redraw?.();
  });
  pi.on("tool_execution_start", (event, ctx) => {
    if (!run) return; // Idle command tools must not create a clock for the next agent activity.
    context = ctx;
    run.startTool(event.toolCallId, event.toolName, event.parentToolCallId, identity?.requestId);
    trace("tool_start", { runId: run.id, tool: run.toolTiming(event.toolCallId, identity?.requestId) }, ctx);
  });
  pi.on("tool_execution_update", (event, ctx) => ingestToolMetrics(event.partialResult, event.toolCallId, ctx));
  pi.on("tool_execution_end", (event, ctx) => {
    ingestToolMetrics(event.result, event.toolCallId, ctx);
    if (!run) return;
    context = ctx;
    run.endTool(event.toolCallId, event.isError, identity?.requestId);
    const tool = run.toolTiming(event.toolCallId, identity?.requestId);
    if (!tool) run.recordingComplete = false;
    // Record each tool once per boundary, without duplicating an ever-growing list.
    // No arguments/results are copied. Parallel/nested wall time is unioned later.
    trace("tool_end", { runId: run.id, toolCallId: event.toolCallId, tool }, ctx);
  });
  pi.on("turn_end", (event, ctx) => {
    for (const [index, result] of (event.toolResults ?? []).entries()) {
      ingestToolMetrics(result, result.toolCallId, ctx);
      const id = event.toolResultEntryIds?.[index];
      if (result.toolName !== "subagent" || !id || savedDelegations.has(id)) continue;
      const data = subagentUsage(result.details, result.toolCallId, id);
      if (data && save(DELEGATION_ENTRY, data, ctx)) {
        savedDelegations.add(id);
        delegations.push(data);
        redraw?.();
      }
    }
    if (event.message.role !== "assistant" || !completed || saved.has(event.messageEntryId)) return;
    context = ctx;
    stats = undefined;
    const current = getStats(ctx);
    latest = makeRecord(completed, event.message, event.messageEntryId, ctx.getContextUsage(), current.totals, identity, current.costLookup);
    attachRecordDetails(latest);
    persist(ENTRY_TYPE, latest, ctx);
    saved.add(event.messageEntryId);
    completed = undefined;
    stats = undefined;
    redraw?.();
  });
  pi.on("agent_end", (_event, ctx) => {
    stopTimer();
    if (run) persist(RUN_ENTRY_TYPE, run.view(), ctx); // Not final: Pi can still retry or continue.
    redraw?.();
  });
  pi.on("agent_settled", (event, ctx) => {
    stopTimer();
    // Pi 1.1 and later can emit this notification after direct SDK disposal invalidated the
    // runtime. Do not try to append to or notify that disposed context. Earlier
    // trace entries remain partial; unrelated getter/storage errors still surface.
    try {
      void ctx.mode;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("This extension ctx is stale after session replacement or reload.")) throw error;
      endActivity();
      redraw = undefined;
      return;
    }
    context = ctx;
    if (run) {
      if (meter || completed) run.recordingComplete = false;
      latestRun = run.view("settled", event.aborted);
      persist(RUN_ENTRY_TYPE, latestRun, ctx);
    }
    endActivity();
    redraw?.();
  });
  const refresh = (_event: unknown, ctx: ExtensionContext) => {
    context = ctx;
    stats = undefined;
    redraw?.();
  };
  pi.on("model_select", refresh);
  pi.on("thinking_level_select", refresh);
  pi.on("session_compact", refresh);
  pi.on("session_info_changed", refresh);

  pi.registerCommand("metrics", {
    description: "Branch summary, details, or footer on|off|collapse|expand|toggle",
    handler: async (args, ctx) => {
      context = ctx;
      const action = args.trim();
      if (action === "footer on" || action === "footer off") {
        const enabled = action === "footer on";
        if (ctx.mode === "tui") {
          footerEnabled = enabled;
          if (enabled && !redraw) installFooter(ctx);
          else if (!enabled && redraw) ctx.ui.setFooter(undefined);
        }
        return;
      }
      if (!ctx.hasUI) return;
      if (["footer collapse", "footer expand", "footer toggle"].includes(action)) {
        if (ctx.mode !== "tui") return;
        if (!footerEnabled || !redraw) {
          ctx.ui.notify("Metrics does not own the footer. Use /metrics footer on to enable it first.", "info");
          return;
        }
        if (action === "footer toggle" || footerCollapsed !== (action === "footer collapse")) toggleFooter();
      } else if (action === "details") {
        stats = undefined; // Always inspect current stored totals, including entries added by other extensions.
        const details = footerDetails(footerSnapshot?.() ?? displayState(ctx), ctx.ui.theme, translatorUsage(ctx.sessionManager.getEntries()))
          + (footerSnapshot ? "" : "\nFooter is disabled or replaced; Git branch and extension statuses are unavailable.");
        if (ctx.mode === "tui") await ctx.ui.editor("Pi Metrics · details · edits are discarded, nothing is sent", details);
        else ctx.ui.notify(details, "info");
      } else if (action) ctx.ui.notify("Usage: /metrics [details|footer on|off|collapse|expand|toggle]", "warning");
      else ctx.ui.notify(branchSummary(ctx, agentView()), "info");
    },
  });
}
