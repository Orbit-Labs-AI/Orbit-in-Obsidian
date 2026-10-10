import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { formatRate, formatTime, renderFooter } from "./footer.ts";
import {
  branchRecords, branchRuns, ENTRY_TYPE, RUN_ENTRY_TYPE, TRACE_ENTRY_TYPE, isDeltaKind, lastEffectiveRate, makeRecord, REFRESH_MS,
  RequestMeter, RunMeter, SAMPLE_CHUNK_SIZE, sessionTotals, snapshotContext, summarize,
  type Measurement, type MetricRecord, type RequestRecord, type RunRecord,
} from "./metrics.ts";

/** Observe only. Records are numerical session metadata, never model-visible messages. */
export default function metricsExtension(pi: ExtensionAPI): void {
  let context: ExtensionContext;
  let meter: RequestMeter | undefined;
  let run: RunMeter | undefined;
  let latestRun: RunRecord | undefined;
  let completed: Measurement | undefined;
  let identity: { requestId: string; runId: string; requestIndex: number; requestStartOffsetMs: number | null } | undefined;
  let sampleChunks = 0, samplesSaved = 0, samplingComplete = true;
  let latest: MetricRecord | undefined;
  let retainedEffectiveTps: number | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let detachAbort: (() => void) | undefined;
  let redraw: (() => void) | undefined;
  let footerEnabled = true, recordingError = false;
  let saved = new Set<string>();
  let stats: { key: string; totals: ReturnType<typeof sessionTotals>; context: ReturnType<typeof snapshotContext> } | undefined;

  pi.registerFlag("metrics-no-footer", { description: "Record Pi Metrics without replacing the footer", type: "boolean", default: false });
  function stopTimer(): void {
    if (timer) clearInterval(timer);
    timer = undefined; detachAbort?.(); detachAbort = undefined;
  }
  function persist(type: string, data: unknown, ctx: ExtensionContext, throwOnError = true): boolean {
    try { pi.appendEntry(type, data); return true; }
    catch {
      if (!recordingError && ctx.hasUI) ctx.ui.notify("Pi Metrics could not save measurements.", "warning");
      recordingError = true;
      if (run) run.recordingComplete = false;
      redraw?.();
      // Never throw out of a timer callback. Handler failures reach Pi's error reporter.
      if (throwOnError) throw new Error("Pi Metrics could not save measurements.");
      return false;
    }
  }
  function getStats(ctx: ExtensionContext) {
    const key = `${ctx.sessionManager.getSessionId()}/${ctx.sessionManager.getLeafId()}/${ctx.model?.provider}/${ctx.model?.id}`;
    if (!stats || stats.key !== key) stats = { key, totals: sessionTotals(ctx.sessionManager.getEntries()), context: snapshotContext(ctx.getContextUsage()) };
    return stats;
  }
  function installFooter(ctx: ExtensionContext): void {
    if (ctx.mode !== "tui" || !footerEnabled) return;
    ctx.ui.setFooter((tui, _theme, footerData) => {
      const request = () => tui.requestRender(); redraw = request;
      const unsubscribe = footerData.onBranchChange(request);
      return {
        invalidate() { stats = undefined; },
        dispose() { unsubscribe(); if (redraw === request) redraw = undefined; },
        render(width) {
          const current = getStats(context);
          return renderFooter({
            cwd: context.cwd, branch: footerData.getGitBranch(), name: context.sessionManager.getSessionName(),
            model: context.model ? `${context.model.provider}/${context.model.id}` : "no model", thinking: context.thinkingLevel,
            active: meter?.view(), latest, run: run?.view() ?? latestRun, retainedEffectiveTps, context: current.context, totals: current.totals,
            statuses: footerData.getExtensionStatuses(), recordingError,
          }, context.ui.theme, width);
        },
      };
    });
  }
  function restore(ctx: ExtensionContext): void {
    stopTimer(); context = ctx; meter = undefined; run = undefined; completed = undefined; identity = undefined; stats = undefined; recordingError = false;
    const branch = ctx.sessionManager.getBranch(), records = branchRecords(branch);
    latest = records.at(-1);
    retainedEffectiveTps = lastEffectiveRate(records);
    latestRun = branchRuns(branch).at(-1);
    // A saved running checkpoint is history, not a clock that keeps ticking after resume.
    if (latestRun?.state === "running") latestRun = { ...latestRun, state: "interrupted", effectiveTps: null, recordingComplete: false };
    saved = new Set(records.map(record => record.messageEntryId)); redraw?.();
  }
  function ensureRun(ctx: ExtensionContext, knownStart = false): RunMeter {
    if (!run) {
      run = new RunMeter(knownStart); latestRun = undefined;
      persist(RUN_ENTRY_TYPE, run.view(), ctx);
    }
    return run;
  }
  function flushSamples(ctx: ExtensionContext, force = false, throwOnError = true): void {
    if (!meter || !identity || (!force && meter.pendingSampleCount < SAMPLE_CHUNK_SIZE) || !meter.pendingSampleCount) return;
    const samples = meter.pendingSamples();
    const success = persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "samples", runId: identity.runId, requestId: identity.requestId,
      chunkIndex: sampleChunks, firstSampleIndex: samplesSaved, samples }, ctx, throwOnError);
    if (success) { meter.acknowledgeSamples(samples.length); samplesSaved += samples.length; sampleChunks++; }
    else {
      samplingComplete = false; stopTimer(); // Bound unsaved memory if the session store fails.
    }
  }
  function checkpointInterrupted(ctx: ExtensionContext, reason: "shutdown" | "superseded-context"): void {
    if (!meter || !identity) return;
    meter.finish(); flushSamples(ctx, true, false);
    if (run) run.recordingComplete = false;
    persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "request_interrupted", ...identity, reason,
      measurement: meter.view(true), run: run?.view("interrupted") ?? null }, ctx);
    meter = undefined;
  }
  function attachRecordDetails(record: RequestRecord): void {
    record.sampleChunks = sampleChunks;
    record.samplesComplete = samplingComplete && samplesSaved + record.samples.length === record.sampleCount;
    run?.completeRequest(record);
    record.run = run?.view() ?? null;
    // Retain only authoritative estimates. The running activity itself displays
    // provisional usage during tools, but a later transformer may invalidate it.
    // Never put this display fallback into a measurement or current coverage.
    if (record.messageEntryId) retainedEffectiveTps = record.run?.effectiveTps ?? retainedEffectiveTps;
  }

  pi.on("session_start", (_event, ctx) => { restore(ctx); footerEnabled = !pi.getFlag("metrics-no-footer"); installFooter(ctx); });
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    stopTimer();
    try {
      checkpointInterrupted(ctx, "shutdown");
      if (run) {
        if (completed) run.recordingComplete = false;
        persist(RUN_ENTRY_TYPE, run.view("interrupted"), ctx);
      }
    } finally { meter = undefined; run = undefined; completed = undefined; redraw = undefined; }
  });
  pi.on("agent_start", (_event, ctx) => {
    context = ctx;
    if (run) run.nextLoop(); // Retry/compaction/continuation loops are still the same activity.
    else ensureRun(ctx, true);
    redraw?.();
  });
  pi.on("context_with_system", (_event, ctx) => {
    context = ctx; stopTimer();
    checkpointInterrupted(ctx, "superseded-context");
    const currentRun = ensureRun(ctx);
    if (completed) currentRun.recordingComplete = false; // A previous request missed its durable boundary.
    const requestId = randomUUID();
    identity = { requestId, runId: currentRun.id, requestIndex: currentRun.startRequest(requestId), requestStartOffsetMs: currentRun.offset() };
    meter = new RequestMeter(ctx.getContextUsage()); completed = undefined; sampleChunks = 0; samplesSaved = 0; samplingComplete = true; stats = undefined;
    meter.sample(true);
    if (!ctx.signal?.aborted) {
      timer = setInterval(() => { meter?.sample(); flushSamples(ctx, false, false); redraw?.(); }, REFRESH_MS);
      timer.unref();
      const signal = ctx.signal;
      if (signal) {
        const onAbort = () => { stopTimer(); redraw?.(); };
        signal.addEventListener("abort", onAbort, { once: true });
        detachAbort = () => signal.removeEventListener("abort", onAbort);
      }
    }
    const initial = meter.view();
    persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "request_start", ...identity,
      startedAt: initial.startedAt, requestContext: initial.requestContext,
      observation: { basis: initial.observedRateBasis, intervalMs: initial.sampleIntervalMs, windowMs: initial.observedWindowMs, bucketMs: initial.observedBucketMs },
      provider: ctx.model?.provider ?? null, model: ctx.model?.id ?? null, thinkingLevel: ctx.thinkingLevel }, ctx);
    redraw?.();
  });
  pi.on("message_update", (event, ctx) => {
    const delta = event.assistantMessageEvent;
    if (meter && isDeltaKind(delta.type) && "delta" in delta) {
      const observedAt = performance.now();
      const firstOfKind = meter.observe(delta.type, delta.delta, observedAt);
      run?.observe(delta.type, delta.delta, observedAt);
      if (firstOfKind) persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "first_observation", ...identity,
        measurement: meter.view(), run: run?.view() ?? null }, ctx);
    }
  });
  pi.on("message_end", (event, ctx) => {
    if (event.message.role !== "assistant") return;
    context = ctx; stopTimer();
    const currentRun = ensureRun(ctx);
    if (!meter) {
      const requestId = randomUUID();
      identity = { requestId, runId: currentRun.id, requestIndex: currentRun.startRequest(requestId), requestStartOffsetMs: null };
      meter = new RequestMeter(undefined, undefined, undefined, false);
      sampleChunks = 0; samplesSaved = 0; samplingComplete = true;
    }
    meter.finish();
    // Persist the final sample batch now, before possibly long-running tools. A failed
    // batch remains in the request's inline samples instead of being silently dropped.
    flushSamples(ctx, true, false);
    completed = meter.view(true);
    latest = makeRecord(completed, event.message, "", undefined, getStats(ctx).totals, identity);
    attachRecordDetails(latest);
    meter = undefined;
    // Provisional: later message_end transformers may still change the reported usage.
    persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "response_checkpoint", record: latest }, ctx);
    redraw?.();
  });
  pi.on("tool_execution_start", (event, ctx) => {
    if (!run) return; // Idle command tools must not create a clock for the next agent activity.
    context = ctx; run.startTool(event.toolCallId, event.toolName, event.parentToolCallId, identity?.requestId);
    persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "tool_start", runId: run.id, tool: run.toolTiming(event.toolCallId, identity?.requestId) }, ctx);
  });
  pi.on("tool_execution_end", (event, ctx) => {
    if (!run) return;
    context = ctx; run.endTool(event.toolCallId, event.isError, identity?.requestId);
    const tool = run.toolTiming(event.toolCallId, identity?.requestId);
    if (!tool) run.recordingComplete = false;
    // Record each tool once per boundary, without duplicating an ever-growing list.
    // No arguments/results are copied. Parallel/nested wall time is unioned later.
    persist(TRACE_ENTRY_TYPE, { schemaVersion: 2, kind: "tool_end", runId: run.id, toolCallId: event.toolCallId, tool }, ctx);
  });
  pi.on("turn_end", (event, ctx) => {
    if (event.message.role !== "assistant" || !completed || saved.has(event.messageEntryId)) return;
    context = ctx; stats = undefined;
    latest = makeRecord(completed, event.message, event.messageEntryId, ctx.getContextUsage(), getStats(ctx).totals, identity);
    attachRecordDetails(latest);
    persist(ENTRY_TYPE, latest, ctx);
    saved.add(event.messageEntryId); completed = undefined; stats = undefined; redraw?.();
  });
  pi.on("agent_end", (_event, ctx) => {
    stopTimer();
    if (run) persist(RUN_ENTRY_TYPE, run.view(), ctx); // Not final: Pi can still retry or continue.
    redraw?.();
  });
  pi.on("agent_settled", (event, ctx) => {
    stopTimer();
    // Pi 1.1 can emit this notification after direct SDK disposal invalidated the
    // runtime. Do not try to append to or notify that disposed context. Earlier
    // trace entries remain partial; unrelated getter/storage errors still surface.
    try { void ctx.mode; }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("This extension ctx is stale after session replacement or reload.")) throw error;
      run = undefined; meter = undefined; completed = undefined; identity = undefined; redraw = undefined;
      return;
    }
    context = ctx;
    if (run) {
      if (meter || completed) run.recordingComplete = false;
      latestRun = run.view("settled", event.aborted);
      persist(RUN_ENTRY_TYPE, latestRun, ctx);
    }
    run = undefined; meter = undefined; completed = undefined; identity = undefined; redraw?.();
  });
  const refresh = (_event: unknown, ctx: ExtensionContext) => { context = ctx; stats = undefined; redraw?.(); };
  pi.on("model_select", refresh); pi.on("thinking_level_select", refresh); pi.on("session_compact", refresh); pi.on("session_info_changed", refresh);

  pi.registerCommand("metrics", {
    description: "Show branch performance summary, or /metrics footer on|off",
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
      if (action) { if (ctx.hasUI) ctx.ui.notify("Usage: /metrics [footer on|off]", "warning"); return; }
      const branch = ctx.sessionManager.getBranch(), summary = summarize(branchRecords(branch));
      const runs = branchRuns(branch), latencies = runs.flatMap(r => r.ttftMs === null ? [] : [r.ttftMs]);
      const meanRunTtft = latencies.length ? latencies.reduce((sum, n) => sum + n, 0) / latencies.length : null;
      if (ctx.hasUI) ctx.ui.notify(
        `Pi Metrics · active branch: ${summary.requests} recorded requests · ${runs.length} activities\n`
        + `Mean activity TTFT(obs) ${formatTime(meanRunTtft)} · mean request TTFT(obs) ${formatTime(summary.meanTtftMs)}\n`
        + `Effective TPS ${formatRate(summary.outputTps)} · usage/duration coverage ${summary.measuredRequests}/${summary.requests} requests\n`
        + "Effective TPS estimates decode speed: reported output / first-observed-token-to-completion time; TTFT and tool time are excluded.\n"
        + "Output includes reported reasoning; hidden reasoning and buffering can skew this estimate. Not exact server decode speed.\n"
        + "OBS TPS ≈ streamed characters / 4, rolling 2s; unstreamed thinking cannot be estimated live.\n"
        + "Per-request, activity, tool timing and all sampled observations are session metadata. Missing reasoning breakdown is not zero.\n"
        + "Historical rates are recomputed from observed stream time where available; schema 1 activity TTFT is unavailable. Session token/cost totals include all branches.", "info",
      );
    },
  });
}
