import assert from "node:assert/strict";
import test from "node:test";
import { AGENT_EVENT, AgentLedger, agentRate, branchDelegations, DELEGATION_ENTRY, parseAgentObservation, subagentUsage, summarizeAgents } from "../agents.ts";
import { createAgentMetricsBridge } from "../agent-bridge.ts";
import { sessionTotals } from "../metrics.ts";
import { observation, subagentDetails } from "./agent-fixture.mjs";

const custom = data => ({ type: "custom", customType: AGENT_EVENT, data });
const running = overrides => observation({ sequence: 0, state: "running", elapsedMs: 0, ttftMs: null, responseMs: null,
  outputTokens: null, reasoningTokens: null, stopReason: null, ...overrides });

test("agent contract accepts only scalar measurements/identifiers and rejects impossible timing or usage", () => {
  assert.deepEqual(parseAgentObservation(observation()), observation());
  const missing = observation(); delete missing.elapsedMs;
  for (const invalid of [missing, null, [], "text", observation({ extra: "PRIVATE" }), observation({ elapsedMs: NaN }),
    observation({ responseMs: Infinity }), observation({ responseMs: -1 }), observation({ ttftMs: 25001 }),
    observation({ responseMs: 30001 }), observation({ outputTokens: "200" }), observation({ reasoningTokens: 201 }),
    observation({ outputTokens: null }), observation({ outputTokens: .2 }), observation({ sequence: -1 }),
    observation({ sequence: Number.MAX_SAFE_INTEGER + 1 }), observation({ model: "secret\ntext" }), observation({ agentId: "x\x1b[2J" }),
    observation({ anchorId: "" }), observation({ source: "x".repeat(257) }), observation({ stopReason: "anything" }),
    observation({ state: "running" }), observation({ timingBasis: "unavailable" }), running({ ttftMs: 1 }),
    observation({ timingBasis: "tool_duration" })]) assert.equal(parseAgentObservation(invalid), null, JSON.stringify(invalid));
  const raw = observation(); const copy = parseAgentObservation(raw); raw.outputTokens = 500;
  assert.equal(copy.outputTokens, 200);
  assert.equal(agentRate(copy), 40, "output includes reasoning; do not add the 150-token subset");
  assert.equal(agentRate(observation({ elapsedMs: 900000 })), 40, "parent/tool time is not a denominator");
  assert.equal(agentRate(observation({ ttftMs: 0, responseMs: 5000 })), 40);
  for (const d of [running(), observation({ ttftMs: null }), observation({ ttftMs: 25000 }),
    observation({ state: "interrupted" }), observation({ stopReason: "aborted" }), observation({ stopReason: "error" }),
    observation({ stopReason: "deferred" }), observation({ outputTokens: 0, reasoningTokens: 0 }),
    observation({ timingBasis: "unavailable", ttftMs: null, responseMs: null, elapsedMs: null })]) assert.equal(agentRate(d), null);
});

test("parallel agents and sequential requests have independent clocks, identities and weighted coverage", () => {
  const records = [observation(), observation({ requestId: "request-2", ttftMs: 1000, responseMs: 2000, outputTokens: 100, reasoningTokens: 10 }),
    running({ requestId: "pending" }), observation({ agentId: "worker-2", ttftMs: 100, responseMs: 10100, outputTokens: 100, reasoningTokens: 0 })];
  const summary = summarizeAgents(records);
  assert.equal(summary.length, 2);
  assert.equal(summary[0].tps, 300 / 6);
  assert.equal(summary[0].covered, 2); assert.equal(summary[0].requests, 3); assert.equal(summary[0].active, 1);
  assert.equal(summary[1].tps, 10, "parallel rates are not summed");
  assert.deepEqual(sessionTotals(records.map(custom)), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
});

test("ledger deduplicates replay/transports, rejects conflicts and wrong ownership, and restores only its branch", () => {
  const ledger = new AgentLedger(), entries = [], ids = new Set(["anchor", "other"]);
  const save = d => { entries.push(custom(d)); return true; };
  const send = d => ledger.ingest(d, "synthetic-session", ids, save);
  assert.equal(send(running()), "saved");
  assert.equal(send(running()), "ignored");
  assert.equal(send(running({ sequence: 1, elapsedMs: 20000, ttftMs: 20000 })), "saved");
  assert.equal(send(observation({ ttftMs: 19999 })), "rejected", "first observation is immutable");
  assert.equal(send(observation({ sessionId: "other-session" })), "rejected");
  assert.equal(send(observation({ anchorId: "absent" })), "rejected");
  assert.equal(send(observation({ anchorId: "other" })), "rejected");
  assert.equal(send(observation({ toolCallId: "other-tool" })), "rejected");
  assert.equal(send(observation()), "saved");
  assert.equal(send(observation()), "ignored");
  assert.equal(send(running()), "ignored", "late stale updates do not resurrect completed requests");
  assert.equal(send(observation({ outputTokens: 300 })), "rejected", "conflicting same-sequence values are not a correction protocol");
  assert.equal(send(observation({ sequence: 3 })), "rejected", "completion is immutable");
  assert.equal(entries.length, 3);
  const before = JSON.stringify(entries);
  ledger.restore(entries, entries);
  assert.equal(ledger.view().length, 1); assert.equal(agentRate(ledger.view()[0]), 40);
  assert.equal(send(observation()), "ignored");
  assert.equal(send(observation({ requestId: "late-next-request" })), "rejected", "a pre-restore child cannot attach new requests to a shared ancestor");
  ledger.restore(entries, []);
  assert.equal(ledger.view().length, 0); assert.equal(send(observation()), "ignored", "do not copy replayed history to a new branch");
  assert.equal(JSON.stringify(entries), before);
  assert.equal(send(observation({ agentId: "worker-2" })), "saved", "same provider request id on a different child is distinct");
  const pending = running({ agentId: "worker-2", requestId: "left-pending" }); assert.equal(send(pending), "saved");
  ledger.restore(entries, entries);
  assert.equal(ledger.view().at(-1).state, "interrupted");
  assert.equal(entries.at(-1).data.state, "running", "display interruption does not rewrite stored history");
  assert.equal(send(observation({ agentId: "worker-2", requestId: "left-pending" })), "rejected", "late callbacks cannot advance a pending request after navigation/reload");
  ledger.restore([], []); assert.equal(ledger.view().length, 0);
});

test("save failures do not poison dedup; an abandoned branch cannot advance its pending record elsewhere", () => {
  const ledger = new AgentLedger(), ids = new Set(["anchor"]);
  assert.equal(ledger.ingest(observation(), "synthetic-session", ids, () => false), "save-failed");
  assert.equal(ledger.view().length, 0);
  assert.equal(ledger.ingest(observation(), "synthetic-session", ids, () => true), "saved");
  ledger.restore([custom(running())], []);
  assert.equal(ledger.ingest(observation(), "synthetic-session", ids, () => { assert.fail("must not persist"); }), "rejected");
});

test("shipped subagent details retain numeric usage by result slot, not fabricated timing or duplicated totals", () => {
  for (const mode of ["single", "parallel", "chain"]) {
    const details = subagentDetails(mode);
    if (mode !== "single") details.results.push({ ...details.results[0], step: 2 });
    const d = subagentUsage(details, "call-1", "result-1");
    assert.equal(d.results.length, details.results.length);
    assert.equal(d.results[0].output, 200);
    assert.doesNotMatch(JSON.stringify(d), /PRIVATE|private-fixture|messages|stderr|contextTokens|ttft|duration|responseMs/);
    const entries = [{ type: "message", id: "result-1", message: { role: "toolResult", usage: { output: 200, input: 30, cost: { total: .2 } } } },
      { type: "custom", customType: DELEGATION_ENTRY, data: d }];
    assert.deepEqual(branchDelegations([...entries, entries[1]]), [d]);
    assert.deepEqual(branchDelegations([entries[1]]), []);
    assert.equal(sessionTotals(entries).output, 200, "native nested accounting is never incremented again");
    assert.equal(sessionTotals(entries).cost, .2);
  }
  const bad = subagentDetails(); bad.results[0].usage.output = Infinity;
  assert.equal(subagentUsage(bad, "tool", "entry").results[0].output, null);
  assert.equal(subagentUsage({ results: [] }, "tool", "entry"), null);
  assert.equal(subagentUsage({ ...subagentDetails(), mode: { toString: () => "single" } }, "tool", "entry"), null);
  const sparse = subagentDetails("parallel"); sparse.results.unshift({ agent: "invalid agent", usage: {} });
  const record = subagentUsage(sparse, "tool", "entry");
  assert.equal(record.results[0].slot, 2, "invalid slots must not renumber valid siblings");
  assert.equal(branchDelegations([{ type: "message", id: "entry", message: { role: "toolResult" } },
    { type: "custom", customType: DELEGATION_ENTRY, data: record }])[0].results[0].slot, 2);
});

test("SDK bridge freezes each child response before tools, waits for final usage, and sends no content", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const handlers = new Map(), sent = [];
  const extension = createAgentMetricsBridge({ source: "sdk", agentId: "child", sessionId: "parent", anchorId: "anchor", toolCallId: "tool", emit: d => sent.push(d) });
  extension({ on(name, handler) { handlers.set(name, handler); } });
  const ctx = { model: { provider: "fixture", id: "alias" } };
  const emit = (type, data = {}) => handlers.get(type)?.(data, ctx);
  emit("context_with_system");
  now = 20000;
  emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "" } });
  assert.equal(sent.length, 1);
  emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "PRIVATE REASONING" } });
  now = 25000;
  const message = { role: "assistant", provider: "fixture", model: "alias", responseModel: "actual", stopReason: "toolUse", usage: { output: 40, reasoning: 10 } };
  emit("message_end", { message });
  assert.equal(sent.length, 2, "do not publish provisional message_end usage");
  now = 95000;
  emit("turn_end", { message: { ...message, usage: { output: 200, reasoning: 150 } } });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].responseMs, 25000); assert.equal(sent[2].elapsedMs, 95000); assert.equal(sent[2].model, "actual");
  assert.equal(agentRate(sent[2]), 40); assert.equal(sent[2].ttftMs, 20000);
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE|content|delta/);
  emit("turn_end", { message }); assert.equal(sent.length, 3);
  emit("context_with_system");
  assert.notEqual(sent.at(-1).requestId, sent[0].requestId);
  now += 20; emit("session_shutdown");
  assert.equal(sent.at(-1).state, "interrupted"); assert.equal(sent.at(-1).ttftMs, null);
  assert.ok(sent.every(parseAgentObservation));
  const count = sent.length; emit("session_shutdown"); assert.equal(sent.length, count);
});

test("SDK bridge preserves setup failures with unknown timing and refuses invalid reasoning arithmetic", () => {
  const handlers = new Map(), sent = [];
  createAgentMetricsBridge({ source: "sdk", agentId: "child", sessionId: "parent", anchorId: "anchor", toolCallId: null, emit: d => sent.push(d) })({ on: (n, h) => handlers.set(n, h) });
  const message = { role: "assistant", provider: "fixture", model: "model", stopReason: "error", usage: { output: 5, reasoning: 10 } };
  handlers.get("message_end")({ message }, {});
  handlers.get("turn_end")({ message });
  const d = sent.at(-1);
  assert.equal(d.timingBasis, "unavailable"); assert.equal(d.ttftMs, null); assert.equal(d.outputTokens, null);
  assert.equal(d.state, "complete"); assert.equal(agentRate(d), null);
});
