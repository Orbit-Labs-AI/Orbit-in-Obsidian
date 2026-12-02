import assert from "node:assert/strict";
import test from "node:test";
import {
  branchCacheHit, branchRecords, branchRuns, computeUsageCost, createCostLookup, effectiveRate, ENTRY_TYPE, isAntigravityProvider, isMetricRecord,
  isRunRecord, isSyntheticAgyUsage, lastEffectiveRate, LEGACY_ENTRY_TYPE, makeRecord, RequestMeter, resolveUsage, RUN_ENTRY_TYPE, RunMeter,
  SAMPLE_CHUNK_SIZE, sessionTotals, snapshotContext, snapshotUsage, summarize, THROUGHPUT_BASIS, TRACE_ENTRY_TYPE,
} from "../metrics.ts";

const usage = (output = 100, reasoning = 40) => ({
  input: 200, output, cacheRead: 300, cacheWrite: 20, ...(reasoning === null ? {} : { reasoning }), cacheWrite1h: 10,
  totalTokens: 520 + output, cost: { input: .01, output: .02, cacheRead: .001, cacheWrite: .002, total: .033 },
});
const message = (stopReason = "stop") => ({
  role: "assistant", provider: "fixture", model: "model", api: "openai-completions",
  content: [{ type: "text", text: "Do not copy private text" }], usage: usage(), stopReason, timestamp: 1, durationMs: 1500,
});
function meterFixture(knownStart = true) {
  let now = 0;
  const meter = new RequestMeter({ tokens: 500, contextWindow: 2000, percent: 25 }, () => now, () => 100000, knownStart);
  return { meter, at: n => { now = n; } };
}
function completed() {
  const f = meterFixture();
  f.at(800); f.meter.observe("thinking_delta", "abcd");
  f.at(1000); f.meter.observe("text_delta", "moretext");
  f.at(1800); f.meter.finish();
  return f.meter.view(true);
}
function record(id = "a", output = 100, responseMs = 1800, ttftMs = 800) {
  return makeRecord({ ...completed(), responseMs, ttftMs, streamMs: responseMs === null ? null : responseMs - ttftMs }, { ...message(), usage: usage(output) }, id,
    { tokens: 750, contextWindow: 2000, percent: 37.5 }, sessionTotals([]));
}

test("effective TPS excludes the entire initial wait, even when reported output includes hidden reasoning", () => {
  const f = meterFixture();
  f.at(20000); f.meter.observe("text_delta", "a".repeat(400));
  f.at(22000); f.meter.observe("text_delta", "b".repeat(400));
  f.at(25000); f.meter.finish();
  const r = makeRecord(f.meter.view(), { ...message(), usage: usage(1200, 1000) }, "hidden", undefined, sessionTotals([]));
  assert.equal(r.ttftMs, 20000);
  assert.equal(r.streamMs, 5000);
  assert.equal(r.responseMs, 25000);
  assert.equal(r.outputTps, 240); // 1,200 / 5, not 1,200 / 25; reasoning is not added twice.
  assert.equal(r.throughputBasis, "reported_output_tokens/observed_stream_elapsed_seconds");
  assert.equal(r.reasoningTokens, 1000);
  assert.equal(r.hiddenReasoningTokens, null, "cannot distinguish hidden tokens from summaries by character counts");
  assert.equal(r.hiddenReasoningMs, null, "prefill and hidden reasoning cannot be separated from silence");
  assert.equal(r.firstThinkingMs, null);
  assert.equal(r.estimatedOutputTokens, 200, "observed estimate does not invent hidden output");
});

test("observed TTFT includes thinking/tool arguments; first text is separate and tools cannot change frozen request timing", () => {
  const f = meterFixture();
  f.at(600); f.meter.observe("text_start", "ignored");
  f.at(700); f.meter.observe("text_delta", "");
  assert.equal(f.meter.view().ttftMs, null);
  f.at(800); f.meter.observe("thinking_delta", "abcd");
  f.at(1000); f.meter.observe("toolcall_delta", '{"x":1}');
  f.at(1200); f.meter.observe("text_delta", "done");
  f.at(1800); f.meter.finish();
  f.at(180000);
  const m = f.meter.view();
  assert.equal(m.ttftMs, 800); assert.equal(m.firstThinkingMs, 800);
  assert.equal(m.firstToolCallMs, 1000); assert.equal(m.firstTextMs, 1200);
  assert.equal(m.firstDeltaKind, "thinking_delta");
  assert.equal(m.responseMs, 1800); assert.equal(m.streamMs, 1000);
  assert.deepEqual(m.charactersByKind, { thinking: 4, text: 4, toolArguments: 7 });
  f.meter.observe("text_delta", "late delta");
  assert.equal(f.meter.view().deltaCount, 3);
});

test("changing only TTFT cannot change effective TPS", () => {
  const rates = [0, 20000, 300000].map(wait => {
    const f = meterFixture();
    f.at(wait); f.meter.observe("text_delta", "first");
    f.at(wait + 5000); f.meter.observe("text_delta", "last"); f.meter.finish();
    return makeRecord(f.meter.view(), message(), "id", undefined, sessionTotals([])).outputTps;
  });
  assert.deepEqual(rates, [20, 20, 20]);
});

test("buffered responses require a positive first-token-to-completion duration; usage alone is insufficient", () => {
  const f = meterFixture();
  f.at(100); f.meter.observe("text_delta", "all output buffered");
  f.at(200); f.meter.finish();
  assert.equal(makeRecord(f.meter.view(), message(), "buffered", undefined, sessionTotals([])).outputTps, 1000);
  assert.equal(f.meter.rate(), null, "EFF does not require a rolling OBS estimate");
  const empty = meterFixture(); empty.at(1000); empty.meter.finish();
  const r = makeRecord(empty.meter.view(), message(), "usage-only", undefined, sessionTotals([]));
  assert.equal(r.outputTps, null, "do not fall back to full request time when no first token was observed");
  assert.equal(r.rateUnavailable, "unknown-stream-duration");
  assert.equal(r.ttftMs, null); assert.equal(r.streamMs, null); assert.equal(r.firstTextMs, null);
  const instant = meterFixture(); instant.at(1000); instant.meter.observe("text_delta", "buffered"); instant.meter.finish();
  assert.equal(makeRecord(instant.meter.view(), message(), "instant", undefined, sessionTotals([])).outputTps, null);
});

test("failed, invalid, missing and unknown-duration usage is explicitly ineligible", () => {
  for (const stop of ["error", "aborted", "deferred"]) {
    const r = makeRecord(completed(), message(stop), "id", undefined, sessionTotals([]));
    assert.equal(r.outputTps, null); assert.equal(r.rateUnavailable, "incomplete-response");
  }
  for (const output of [0, -1, Infinity, NaN]) {
    const r = makeRecord(completed(), { ...message(), usage: usage(output, 0) }, "id", undefined, sessionTotals([]));
    assert.equal(r.outputTps, null); assert.ok(r.rateUnavailable);
  }
  assert.equal(makeRecord(completed(), { ...message(), usage: usage(10, 40) }, "bad-split", undefined, sessionTotals([])).outputTps, null);
  for (const streamMs of [null, 0, -1, Infinity, NaN]) {
    const r = makeRecord({ ...completed(), streamMs }, message(), "id", undefined, sessionTotals([]));
    assert.equal(r.outputTps, null); assert.equal(r.rateUnavailable, "unknown-stream-duration");
  }
  const invalid = makeRecord(completed(), { ...message(), usage: usage(100, -1) }, "bad-usage", undefined, sessionTotals([]));
  assert.equal(effectiveRate(invalid), null, "sanitized usage must not make an invalid record eligible on reload");
  assert.equal(summarize([invalid]).measuredRequests, 0);
});

test("reasoning totals are not added twice; zero/absent breakdown never proves no hidden thinking", () => {
  const r = record();
  assert.equal(r.outputTps, 100);
  assert.equal(r.reasoningTokens, 40); assert.equal(r.reasoningBreakdown, "positive");
  assert.equal(r.providerDurationMs, 1500, "separate opaque provider duration is not the divisor");
  for (const reasoning of [null, 0]) {
    const x = makeRecord(completed(), { ...message(), usage: usage(100, reasoning) }, "id", undefined, sessionTotals([]));
    assert.equal(x.reasoningTokens, reasoning);
    assert.equal(x.reasoningBreakdown, "zero-or-unreported");
    assert.equal(x.outputTps, 100);
  }
  assert.ok(!JSON.stringify(r).includes("private text"));
});

test("live estimate counts observed Unicode codepoints, never stream events as actual tokens", () => {
  const f = meterFixture();
  f.at(1000); f.meter.observe("thinking_delta", "😀你好a");
  assert.equal(f.meter.rate(), null);
  f.at(1500); f.meter.observe("text_delta", "abcdefgh");
  assert.equal(f.meter.rate(), 2, "12 codepoints / 4 / 1.5 seconds observed since request start");
  assert.equal(f.meter.view().estimatedOutputTokens, 3);
  f.at(3600); assert.equal(f.meter.rate(), 0);
});

test("all periodic observations, including silent thinking waits, survive chunking without downsampling", () => {
  const f = meterFixture(), saved = [];
  f.meter.sample(true);
  for (let i = 1; i <= 6000; i++) {
    f.at(i * 250);
    if (i > 10) f.meter.observe("thinking_delta", "abcd");
    f.meter.sample();
    if (f.meter.pendingSampleCount >= SAMPLE_CHUNK_SIZE) {
      const chunk = f.meter.pendingSamples(); saved.push(...chunk); f.meter.acknowledgeSamples(chunk.length);
    }
    assert.ok(f.meter.pendingSampleCount < SAMPLE_CHUNK_SIZE);
  }
  f.meter.finish(); saved.push(...f.meter.pendingSamples());
  assert.equal(saved.length, 6001); assert.equal(f.meter.view().sampleCount, 6001);
  assert.ok(saved.every((sample, index) => sample.elapsedMs === index * 250));
  assert.ok(saved.slice(0, 11).every(sample => sample.tps === null && sample.observedCharacters.thinking === 0));
  assert.equal(saved.at(-1).observedCharacters.thinking, 5990 * 4);
  assert.equal(f.meter.view().sampleIntervalMs, 250);
  assert.equal(f.meter.view().samples.length, 0, "rendering does not clone the sample buffer");
});

test("monotonic clocks preserve full precision; unknown start stays unknown and finish is idempotent", () => {
  let now = 0, wall = 100000;
  const m = new RequestMeter(undefined, () => now, () => wall);
  now = 0.012345; m.observe("thinking_delta", "x");
  now = 10.987654; wall = 1000; m.finish();
  assert.equal(m.view().ttftMs, 0.012345); assert.equal(m.view().responseMs, 10.987654);
  const first = m.view(true); now = 99; m.finish(); assert.deepEqual(m.view(true), first);
  const f = meterFixture(false); f.at(100); f.meter.observe("text_delta", "test"); f.at(500); f.meter.finish();
  assert.equal(f.meter.view().ttftMs, null); assert.equal(f.meter.view().responseMs, null);
});

test("activity TTFT remains fixed across tools and continuation loops; parallel/nested tool wall time is a union", () => {
  let now = 0;
  const run = new RunMeter(true, () => now, () => 100000);
  run.startRequest("a");
  now = 1000; run.observe("thinking_delta", "first");
  now = 2000; const a = record("a", 100, 2000, 1000); a.requestId = "a"; run.completeRequest(a);
  run.startTool("one", "read");
  now = 3000; run.startTool("two", "bash");
  now = 4000; run.startTool("two/1", "read", "two");
  now = 4500; run.endTool("two/1", false);
  now = 5000; run.endTool("two", false);
  now = 7000; run.endTool("one", false);
  now = 10000; run.nextLoop(); run.startRequest("b");
  assert.equal(run.view().ttftMs, 1000);
  assert.equal(run.view().effectiveTps, null, "do not mix completed usage with an unreported in-flight request");
  now = 11000; run.observe("thinking_delta", "second");
  now = 12000; run.observe("text_delta", "answer");
  now = 13000; const b = record("b", 50, 3000, 1000); b.requestId = "b"; run.completeRequest(b);
  const final = run.view("settled");
  assert.equal(final.ttftMs, 1000); assert.equal(final.firstTextMs, 12000);
  assert.equal(final.measuredRequestMs, 5000); assert.equal(final.elapsedMs, 13000);
  assert.equal(final.toolWallMs, 5000); assert.equal(final.tools.length, 3);
  assert.equal(final.effectiveTps, 50); assert.equal(final.reportedOutputTokens, 150);
  assert.equal(final.coveredStreamMs, 3000); assert.equal(final.coveredRequestMs, 5000);
  assert.equal(final.loops, 2); assert.equal(final.pendingRequests, 0);
  assert.equal(final.knownReasoningTokens, 80);
  assert.ok(isRunRecord(final));
});

test("tool IDs are scoped to requests, and running checkpoints do not repeatedly copy full lists", () => {
  let now = 0; const run = new RunMeter(true, () => now, () => 0);
  run.startRequest("a"); run.startTool("call_1", "read", undefined, "a");
  now = 100; run.endTool("call_1", false, "a");
  now = 200; run.startRequest("b"); run.startTool("call_1", "read", undefined, "b");
  now = 400; run.endTool("call_1", false, "b");
  const progress = run.view();
  assert.equal(progress.toolCount, 2); assert.equal(progress.requestCount, 2);
  assert.equal(progress.listsComplete, false); assert.deepEqual(progress.tools, []); assert.deepEqual(progress.requestIds, []);
  const final = run.view("settled");
  assert.equal(final.toolWallMs, 300); assert.equal(final.tools.length, 2);
  assert.deepEqual(final.tools.map(t => t.requestId), ["a", "b"]);
  assert.equal(final.listsComplete, true);
});

test("incomplete coverage is explicit rather than silently dropping failed request time/tokens", () => {
  const run = new RunMeter(false, () => 100, () => 0);
  run.startRequest("a"); const a = record("a"); a.requestId = "a"; run.completeRequest(a);
  run.startRequest("b"); const b = record("b"); b.requestId = "b"; b.stopReason = "aborted"; b.rateUnavailable = "incomplete-response"; b.outputTps = null;
  run.completeRequest(b);
  const view = run.view("settled", true);
  assert.equal(view.ttftMs, null); assert.equal(view.elapsedMs, null);
  assert.equal(view.effectiveTps, null); assert.equal(view.eligibleRequests, 1);
  assert.equal(view.coveredOutputTokens, 100); assert.equal(view.reportedOutputTokens, 200);
  assert.equal(view.aborted, true);
});

test("interrupted activities never retain a provisional effective rate, including previously saved summaries", () => {
  const run = new RunMeter(true, () => 1000, () => 0);
  const provisional = record(); provisional.messageEntryId = ""; provisional.runId = run.id;
  run.startRequest(provisional.requestId); run.completeRequest(provisional);
  run.startTool("unfinished-tool", "read");
  assert.equal(run.view().effectiveTps, 100, "running progress may expose a so-far rate");
  const interrupted = run.view("interrupted");
  assert.equal(interrupted.recordingComplete, false);
  assert.equal(interrupted.effectiveTps, null);
  const oldSaved = { ...interrupted, effectiveTps: 100 };
  const entries = [{ type: "custom", customType: RUN_ENTRY_TYPE, data: oldSaved }];
  const before = JSON.stringify(entries);
  assert.equal(branchRuns(entries).at(-1).effectiveTps, null, "previously saved interrupted rates are also suppressed");
  assert.equal(JSON.stringify(entries), before, "restoration must not rewrite saved measurements");
});

test("context and usage snapshots preserve unknown values and discard arbitrary fields", () => {
  assert.deepEqual(snapshotContext({ tokens: null, contextWindow: 1000, percent: null }), { tokens: null, contextWindow: 1000, percent: null });
  assert.equal(snapshotContext(undefined), null); assert.equal(snapshotContext({ contextWindow: 0 }), null);
  const source = { ...usage(), secret: "no", cost: { ...usage().cost, secret: "no" } };
  assert.ok(!JSON.stringify(snapshotUsage(source)).includes("secret"));
  const billed = { ...usage(), cost: { ...usage().cost, totalFromProvider: true } };
  assert.deepEqual(snapshotUsage(billed), usage(), "Pi 1.5's boolean cost.totalFromProvider is not a number and is not retained");
  assert.equal(snapshotUsage({ output: Infinity, input: -1 }).output, 0);
});

test("session totals include native usage once, never metrics or trace entries", () => {
  const entries = [
    { type: "message", message: message() }, { type: "message", message: { role: "toolResult", usage: usage() } },
    { type: "usage", kind: "cache_warm", usage: usage() }, { type: "compaction", usage: usage() }, { type: "branch_summary", usage: usage() },
    { type: "custom", customType: ENTRY_TYPE, data: record() }, { type: "message", message: { role: "user", content: "hi" } },
  ];
  const totals = sessionTotals(entries);
  assert.equal(totals.input, 1000); assert.equal(totals.output, 500); assert.equal(totals.cacheRead, 1500); assert.equal(totals.cacheWrite, 100);
  assert.ok(Math.abs(totals.cost - .165) < 1e-10);
});

test("branch restoration deduplicates assistant IDs, rejects malformed data and ignores abandoned requests/runs", () => {
  const a = { type: "message", id: "a", message: message() }, b = { type: "message", id: "b", message: message() };
  const custom = data => ({ type: "custom", customType: ENTRY_TYPE, data });
  assert.deepEqual(branchRecords([a, custom(record("a")), custom(record("a")), custom(record("b"))]), [record("a")]);
  assert.equal(branchRecords([a, b, custom(record("a")), custom(record("b"))]).length, 2);
  for (const bad of [null, {}, { ...record(), schemaVersion: 3 }, { ...record(), ttftMs: NaN }, { ...record(), usage: {} }, { ...record(), run: {} }]) {
    assert.equal(isMetricRecord(bad), false); assert.equal(branchRecords([a, custom(bad)]).length, 0);
  }
  const run = new RunMeter(true, () => 0, () => 0); run.startRequest("a"); run.completeRequest(record("a"));
  const state = run.view("settled"), entry = { type: "custom", customType: RUN_ENTRY_TYPE, data: state };
  assert.deepEqual(branchRuns([a, entry]), [state]); assert.deepEqual(branchRuns([b, entry]), []);
});

test("v1 history is preserved, but rates are recomputed with stream duration and no fabricated activity", () => {
  const legacy = { ...record(), schemaVersion: 1, outputTps: 999, run: undefined };
  const before = JSON.stringify(legacy);
  const entries = [{ type: "message", id: "a", message: message() }, { type: "custom", customType: LEGACY_ENTRY_TYPE, data: legacy }];
  const records = branchRecords(entries);
  assert.equal(records.length, 1); assert.equal(effectiveRate(records[0]), 100);
  assert.equal(summarize(records).outputTps, 100);
  assert.deepEqual(branchRuns(entries), []); assert.equal(JSON.stringify(legacy), before);
});

test("v2 full-request history is recomputed for requests and activities without rewriting stored entries", () => {
  const run = new RunMeter(true, () => 0, () => 0);
  const a = record("a", 100, 21000, 20000), b = record("b", 200, 63000, 60000);
  const oldBasis = "reported_output_tokens/full_request_elapsed_seconds";
  for (const r of [a, b]) {
    r.runId = run.id; run.startRequest(r.requestId); run.completeRequest(r);
    r.throughputBasis = oldBasis; r.outputTps = r.usage.output / (r.responseMs / 1000);
  }
  const saved = { ...run.view("settled"), throughputBasis: oldBasis, effectiveTps: 300 / 84 };
  delete saved.coveredStreamMs;
  a.run = saved;
  const entries = [a, b].flatMap(r => [
    { type: "message", id: r.messageEntryId, message: message() },
    { type: "custom", customType: ENTRY_TYPE, data: r },
  ]);
  // All historical activity sources, including provisional trace checkpoints, use the new definition.
  for (const entry of [
    { type: "custom", customType: RUN_ENTRY_TYPE, data: saved },
    { type: "custom", customType: ENTRY_TYPE, data: a },
    { type: "custom", customType: TRACE_ENTRY_TYPE, data: { kind: "response_checkpoint", record: a } },
  ]) {
    const branch = [...entries, entry], before = JSON.stringify(branch);
    assert.ok(isMetricRecord(a)); assert.ok(isRunRecord(saved));
    const restored = branchRuns(branch).at(-1);
    assert.equal(restored.effectiveTps, 75);
    assert.equal(restored.coveredStreamMs, 4000); assert.equal(restored.coveredRequestMs, 84000);
    assert.equal(restored.throughputBasis, THROUGHPUT_BASIS);
    assert.equal(summarize(branchRecords(branch)).outputTps, 75);
    assert.equal(JSON.stringify(branch), before, "reading history must not mutate saved records");
  }
  const missing = [...entries.filter(e => e.data !== b), { type: "custom", customType: RUN_ENTRY_TYPE, data: saved }];
  assert.equal(branchRuns(missing).at(-1).effectiveTps, null, "do not reuse the old rate when request timing is missing");
  const usageOnly = { ...b, streamMs: null, ttftMs: null };
  const incomplete = [...entries.filter(e => e.data !== b), { type: "custom", customType: ENTRY_TYPE, data: usageOnly },
    { type: "custom", customType: RUN_ENTRY_TYPE, data: saved }];
  assert.equal(branchRuns(incomplete).at(-1).effectiveTps, null);
  assert.equal(summarize(branchRecords(incomplete)).measuredRequests, 1);
});

test("retained display rate replays eligible activity prefixes without reusing historical cached rates", () => {
  const run = new RunMeter(true, () => 0, () => 0);
  const a = record("a", 100, 21000, 20000), b = record("b", 200, 63000, 60000), failed = { ...record("c"), stopReason: "error" };
  for (const r of [a, b, failed]) {
    r.runId = run.id; r.requestIndex = run.startRequest(r.requestId); run.completeRequest(r); r.run = run.view();
    // Exercise old formula records with deliberately wrong cached request/activity rates.
    r.throughputBasis = r.run.throughputBasis = "reported_output_tokens/full_request_elapsed_seconds";
    r.outputTps = r.run.effectiveTps = 999;
  }
  const before = JSON.stringify([a, b, failed]);
  assert.equal(lastEffectiveRate([]), null);
  assert.equal(lastEffectiveRate([a]), 100);
  assert.equal(lastEffectiveRate([a, b]), 75, "weighted activity aggregate, not the latest request's rate");
  assert.equal(lastEffectiveRate([a, b, failed]), 75, "a failed request cannot replace the display estimate");
  assert.equal(lastEffectiveRate([b, failed]), null, "missing earlier request records cannot form an activity estimate");
  assert.equal(lastEffectiveRate([a, { ...b, streamMs: null }]), 100);
  const next = record("next", 40, 3000, 1000); next.runId = "new-run";
  assert.equal(lastEffectiveRate([a, b, failed, next]), 20, "a new activity can replace the old rate");
  assert.equal(JSON.stringify([a, b, failed]), before);
});

test("retained legacy/ungrouped rates require eligible stream timing and skip unavailable estimates", () => {
  const legacy = { ...record(), schemaVersion: 1, outputTps: 999, run: undefined };
  assert.equal(lastEffectiveRate([legacy]), 100);
  assert.equal(lastEffectiveRate([{ ...legacy, streamMs: null }]), null);
  assert.equal(lastEffectiveRate([legacy, { ...record("failed"), stopReason: "aborted" }]), 100);
  assert.equal(lastEffectiveRate([legacy, record("next", 200, 5000, 1000)]), 50);
});

test("summary uses aggregate output/stream duration with explicit coverage, not an unweighted mean of request TPS", () => {
  const a = record("a", 100, 1000), b = record("b", 200, 3000);
  const failed = { ...record("c"), ttftMs: null, outputTps: null, rateUnavailable: "incomplete-response", stopReason: "error" };
  assert.deepEqual(summarize([a, b, failed]), { requests: 3, measuredRequests: 2, meanTtftMs: 800, outputTps: 125 });
  assert.deepEqual(summarize([]), { requests: 0, measuredRequests: 0, meanTtftMs: null, outputTps: null });
});

test("Antigravity/agy ACP and -p models resolve catalog pricing without pricing free local models", () => {
  const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const lookup = createCostLookup([
    { provider: "antigravity", id: "gemini-4-neon", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    { provider: "google", id: "gemini-4-neon", cost: { input: 3, output: 15, cacheRead: .15, cacheWrite: 0 } },
    { provider: "google", id: "gemini-4-carbon", cost: { input: 2, output: 10, cacheRead: .1, cacheWrite: 0 } },
    { provider: "google", id: "gemini-4-hydrogen", cost: { input: 1.5, output: 7.5, cacheRead: .075, cacheWrite: 0 } },
    { provider: "google", id: "gemini-3.8-flash", cost: { input: .75, output: 3.75, cacheRead: .075, cacheWrite: 0 } },
    { provider: "google", id: "gemini-3.1-pro-preview", cost: { input: 2, output: 12, cacheRead: .2, cacheWrite: 0, tiers: [{ inputTokensAbove: 200000, input: 4, output: 18, cacheRead: .4, cacheWrite: 0 }] } },
    { provider: "anthropic", id: "claude-opus-5-5", cost: { input: 4, output: 20, cacheRead: .2, cacheWrite: 5 } },
    { provider: "anthropic", id: "claude-sonnet-5-5", cost: { input: 2, output: 10, cacheRead: .1, cacheWrite: 2.5 } },
    { provider: "fhgs", id: "qwen3.8-27b", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
  ]);
  assert.equal(isAntigravityProvider("antigravity", "agy-bridge"), true);
  assert.equal(isAntigravityProvider("antigravity-acp", "antigravity-acp"), true);
  assert.equal(isAntigravityProvider("fhgs", "openai-completions"), false);

  // Effort suffixes, dot/dash slugs, preview fallback, orchestrator aliases and Claude models.
  assert.equal(lookup("antigravity", "gemini-4-neon", "agy-bridge")?.input, 3);
  assert.equal(lookup("antigravity", "gemini-4-neon-xhigh", "agy-bridge")?.output, 15);
  assert.equal(lookup("antigravity", "gemini-pro-orchestrator-neon", "agy-bridge")?.input, 3);
  assert.equal(lookup("antigravity", "gemini-pro-orchestrator", "agy-bridge")?.input, 2);
  assert.equal(lookup("antigravity", "gemini-3-8-flash", "agy-bridge")?.input, .75);
  assert.equal(lookup("antigravity", "gemini-3-1-pro", "agy-bridge")?.tiers?.[0].input, 4);
  assert.equal(lookup("antigravity", "claude-opus-5-5-high", "agy-bridge")?.cacheWrite, 5);
  assert.equal(lookup("antigravity-acp", "gemini-4-carbon", "antigravity-acp")?.input, 2);
  assert.equal(lookup("fhgs", "gemini-4-neon", "openai-completions"), undefined, "non-antigravity providers are never repriced");

  // Tiered pricing matches pi-ai calculateCost.
  const tiered = computeUsageCost({ input: 100000, output: 10000, cacheRead: 150000, cacheWrite: 0, totalTokens: 260000, cost: zeroCost }, lookup("antigravity", "gemini-3-1-pro", "agy-bridge"));
  assert.ok(Math.abs(tiered.total - (.4 + .18 + .06)) < 1e-10);

  // Already-billed usage stays untouched.
  const billed = resolveUsage({ input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0, totalTokens: 2000, cost: { input: .001, output: .002, cacheRead: 0, cacheWrite: 0, total: .003 } },
    { provider: "antigravity", model: "gemini-4-neon", api: "agy-bridge" }, lookup);
  assert.equal(billed.cost.total, .003);
});

test("ACP synthetic toolUse estimates are excluded from billing/totals/cache HIT while parked turns retain last real HIT", () => {
  const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const lookup = createCostLookup([{ provider: "google", id: "gemini-4-neon", cost: { input: 3, output: 15, cacheRead: .15, cacheWrite: 0 } }]);
  const syntheticTool = { role: "assistant", provider: "antigravity", api: "agy-bridge", model: "gemini-4-neon", stopReason: "toolUse", content: [], timestamp: 1,
    usage: { input: 2896, output: 454, cacheRead: 0, cacheWrite: 0, totalTokens: 69891, cost: { ...zeroCost } } };
  const realStop1 = { role: "assistant", provider: "antigravity", api: "agy-bridge", model: "gemini-4-neon", stopReason: "stop", content: [], timestamp: 2,
    usage: { input: 10000, output: 2000, cacheRead: 90000, cacheWrite: 0, totalTokens: 102000, cost: { ...zeroCost } } };
  const parkedZeroTool = { role: "assistant", provider: "antigravity", api: "agy-bridge", model: "gemini-4-neon", stopReason: "toolUse", content: [], timestamp: 3,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 120000, cost: { ...zeroCost } } };

  assert.equal(isSyntheticAgyUsage(syntheticTool), true);
  assert.equal(isSyntheticAgyUsage(realStop1), false);
  assert.equal(isSyntheticAgyUsage(parkedZeroTool), false);

  // Before first real PromptResponse: no fake tokens/cost and HIT is unavailable (not fake 0%).
  const beforeReal = [{ type: "message", id: "s1", message: syntheticTool }];
  assert.deepEqual(sessionTotals(beforeReal, lookup), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
  assert.equal(branchCacheHit(beforeReal), null);

  // After real stop + subsequent parked zero-usage toolUse: exact cost and retained 90% HIT.
  const entries = [
    { type: "message", id: "s1", message: syntheticTool },
    { type: "message", id: "r1", message: realStop1 },
    { type: "message", id: "p1", message: parkedZeroTool },
  ];
  const totals = sessionTotals(entries, lookup);
  assert.equal(totals.input, 10000); assert.equal(totals.output, 2000); assert.equal(totals.cacheRead, 90000);
  const expectedCost = (3 * 10000 + 15 * 2000 + .15 * 90000) / 1_000_000;
  assert.ok(Math.abs(totals.cost - expectedCost) < 1e-10);
  assert.equal(branchCacheHit(entries), 90);
});

test("agy -p (stream-json) per-step toolUse and cached stop turns bill accurately and compute cache HIT", () => {
  const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const lookup = createCostLookup([{ provider: "google", id: "gemini-4-hydrogen", cost: { input: 1.5, output: 7.5, cacheRead: .075, cacheWrite: 0 } }]);
  // Live agy -p stream-json shape: total_tokens === input_tokens + output_tokens (excludes cache_read_tokens).
  const coldTool = { role: "assistant", provider: "antigravity", api: "agy-bridge", model: "gemini-4-hydrogen", stopReason: "toolUse", content: [], timestamp: 1,
    usage: { input: 11670, output: 277, cacheRead: 0, cacheWrite: 0, totalTokens: 11947, cost: { ...zeroCost } } };
  const cachedStop = { role: "assistant", provider: "antigravity", api: "agy-bridge", model: "gemini-4-hydrogen", stopReason: "stop", content: [], timestamp: 2,
    usage: { input: 2550, output: 182, cacheRead: 9621, cacheWrite: 0, totalTokens: 2732, cost: { ...zeroCost } } };

  assert.equal(isSyntheticAgyUsage(coldTool), false, "real stream-json cold toolUse has totalTokens === input + output");
  assert.equal(isSyntheticAgyUsage(cachedStop), false);

  const step1 = [{ type: "message", id: "m1", message: coldTool }];
  assert.equal(branchCacheHit(step1), 0);
  const both = [...step1, { type: "message", id: "m2", message: cachedStop }];
  const totals = sessionTotals(both, lookup);
  assert.equal(totals.input, 14220); assert.equal(totals.output, 459); assert.equal(totals.cacheRead, 9621);
  const expectedCost = (1.5 * 14220 + 7.5 * 459 + .075 * 9621) / 1_000_000;
  assert.ok(Math.abs(totals.cost - expectedCost) < 1e-10);
  assert.ok(Math.abs(branchCacheHit(both) - (9621 / (2550 + 9621) * 100)) < 1e-10);
});
