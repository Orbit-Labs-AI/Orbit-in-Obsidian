import assert from "node:assert/strict";
import test from "node:test";
import {
  branchRecords, branchRuns, effectiveRate, ENTRY_TYPE, LEGACY_ENTRY_TYPE, RUN_ENTRY_TYPE, isMetricRecord, isRunRecord,
  makeRecord, SAMPLE_CHUNK_SIZE, RequestMeter, RunMeter, sessionTotals, snapshotContext, snapshotUsage, summarize,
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
function record(id = "a", output = 100, responseMs = 1800) {
  return makeRecord({ ...completed(), responseMs }, { ...message(), usage: usage(output) }, id,
    { tokens: 750, contextWindow: 2000, percent: 37.5 }, sessionTotals([]));
}

// Request throughput is NOT N/(end-first visible delta), which drops hidden-thinking time.
test("hidden thinking is included in the full-request TPS denominator, not just its numerator", () => {
  const f = meterFixture();
  f.at(20000); f.meter.observe("text_delta", "a".repeat(400));
  f.at(22000); f.meter.observe("text_delta", "b".repeat(400));
  f.at(25000); f.meter.finish();
  const r = makeRecord(f.meter.view(), { ...message(), usage: usage(1200, 1000) }, "hidden", undefined, sessionTotals([]));
  assert.equal(r.ttftMs, 20000);
  assert.equal(r.streamMs, 5000);
  assert.equal(r.responseMs, 25000);
  assert.equal(r.outputTps, 48); // NOT 240 (old denominator), and NOT 88 (double-counted reasoning).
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

test("effective throughput supports buffered/short responses without fabricating first-token timing", () => {
  const f = meterFixture();
  f.at(100); f.meter.observe("text_delta", "all output buffered");
  f.at(200); f.meter.finish();
  assert.equal(makeRecord(f.meter.view(), message(), "buffered", undefined, sessionTotals([])).outputTps, 500);
  const empty = meterFixture(); empty.at(1000); empty.meter.finish();
  const r = makeRecord(empty.meter.view(), message(), "usage-only", undefined, sessionTotals([]));
  assert.equal(r.outputTps, 100, "provider-reported output is usable even without exposed deltas");
  assert.equal(r.ttftMs, null); assert.equal(r.streamMs, null); assert.equal(r.firstTextMs, null);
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
  for (const responseMs of [null, 0]) assert.equal(record("id", 100, responseMs).outputTps, null);
});

test("reasoning totals are not added twice; zero/absent breakdown never proves no hidden thinking", () => {
  const r = record();
  assert.equal(r.outputTps, 100 / 1.8);
  assert.equal(r.reasoningTokens, 40); assert.equal(r.reasoningBreakdown, "positive");
  assert.equal(r.providerDurationMs, 1500, "separate opaque provider duration is not the divisor");
  for (const reasoning of [null, 0]) {
    const x = makeRecord(completed(), { ...message(), usage: usage(100, reasoning) }, "id", undefined, sessionTotals([]));
    assert.equal(x.reasoningTokens, reasoning);
    assert.equal(x.reasoningBreakdown, "zero-or-unreported");
    assert.equal(x.outputTps, 100 / 1.8);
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
  now = 2000; const a = record("a", 100, 2000); a.requestId = "a"; run.completeRequest(a);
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
  now = 13000; const b = record("b", 50, 3000); b.requestId = "b"; run.completeRequest(b);
  const final = run.view("settled");
  assert.equal(final.ttftMs, 1000); assert.equal(final.firstTextMs, 12000);
  assert.equal(final.measuredRequestMs, 5000); assert.equal(final.elapsedMs, 13000);
  assert.equal(final.toolWallMs, 5000); assert.equal(final.tools.length, 3);
  assert.equal(final.effectiveTps, 30); assert.equal(final.reportedOutputTokens, 150);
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

test("context and usage snapshots preserve unknown values and discard arbitrary fields", () => {
  assert.deepEqual(snapshotContext({ tokens: null, contextWindow: 1000, percent: null }), { tokens: null, contextWindow: 1000, percent: null });
  assert.equal(snapshotContext(undefined), null); assert.equal(snapshotContext({ contextWindow: 0 }), null);
  const source = { ...usage(), secret: "no", cost: { ...usage().cost, secret: "no" } };
  assert.ok(!JSON.stringify(snapshotUsage(source)).includes("secret"));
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

test("v1 history is preserved, but rates are recomputed with request duration and no fabricated activity", () => {
  const legacy = { ...record(), schemaVersion: 1, outputTps: 100, run: undefined };
  const before = JSON.stringify(legacy);
  const entries = [{ type: "message", id: "a", message: message() }, { type: "custom", customType: LEGACY_ENTRY_TYPE, data: legacy }];
  const records = branchRecords(entries);
  assert.equal(records.length, 1); assert.equal(effectiveRate(records[0]), 100 / 1.8);
  assert.deepEqual(branchRuns(entries), []); assert.equal(JSON.stringify(legacy), before);
});

test("summary uses aggregate output/duration with explicit coverage, not an unweighted mean of request TPS", () => {
  const a = record("a", 100, 1000), b = record("b", 200, 3000);
  const failed = { ...record("c"), ttftMs: null, outputTps: null, rateUnavailable: "incomplete-response", stopReason: "error" };
  assert.deepEqual(summarize([a, b, failed]), { requests: 3, measuredRequests: 2, meanTtftMs: 800, outputTps: 75 });
  assert.deepEqual(summarize([]), { requests: 0, measuredRequests: 0, meanTtftMs: null, outputTps: null });
});
