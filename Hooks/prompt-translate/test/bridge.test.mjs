import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runBridge } from "../claude-code/bridge.mjs";
import { CONTRACT, createHistory, readRecords } from "../shared/history.mjs";
import { DEFAULTS, LANGUAGE_INSTRUCTION, validateConfig } from "../shared/core.mjs";

function setup(t, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "translation-native-worker-"));
  const values = { AGENT_TRANSLATE_CONFIG: join(dir, "config.json"), AGENT_TRANSLATE_DISABLE: "0", AGENT_TRANSLATE_NO_PERSIST: "0", AGENT_TRANSLATE_PI: "/no-pi-installed" };
  const old = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  writeFileSync(values.AGENT_TRANSLATE_CONFIG, JSON.stringify(config));
  t.after(() => { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } rmSync(dir, { recursive: true, force: true }); });
  return { dir, journal: join(dir, "claude-sessions/session-a.jsonl"), cache: join(dir, "history/input.jsonl") };
}
const input = { operation: "input", sessionId: "session-a", text: "请检查 `tyop/中文.ts`，不要修改。", modes: { appendLanguageInstruction: true } };
const translated = (p) => p.request.prompt.replace("请检查", "Please check").replace("，不要修改。", "; do not modify.");
const finish = (p, text = translated(p), response = {}) => runBridge({ operation: "finish", sessionId: "session-a", continuation: JSON.parse(JSON.stringify(p.continuation)), response: { isAnswered: true, text: text + "\n" + p.continuation.endMarker, ...response } });

test("native worker protects literals, records before completion, restores exactly, and shares versioned cache", async (t) => {
  const f = setup(t);
  const prepared = await runBridge(input);
  assert.equal(prepared.status, "prepared");
  assert.equal(prepared.request.model, "haiku");
  assert.equal(prepared.request.effort, "low");
  assert.equal(prepared.request.timeoutMs, DEFAULTS.timeoutMs);
  assert.equal(prepared.request.tools, undefined);
  assert.equal(prepared.request.messages, undefined);
  assert.ok(!prepared.request.prompt.includes("tyop/中文.ts"));
  assert.equal(readRecords(f.journal).at(-1).status, "started");
  assert.equal(existsSync(f.cache), false);
  const result = await finish(prepared, translated(prepared), { usage: { input_tokens: 4, output_tokens: 9 } });
  assert.equal(result.text, "Please check `tyop/中文.ts`; do not modify.\n\n" + LANGUAGE_INSTRUCTION);
  assert.equal(result.data.translated, "Please check `tyop/中文.ts`; do not modify.");
  assert.equal(result.data.contract, CONTRACT);
  assert.equal(result.data.model, "claude-code/haiku");
  assert.equal(result.data.requestId, readRecords(f.journal)[0].requestId);
  assert.equal(result.usage.output_tokens, 9);
  const cached = await runBridge({ ...input, modes: {} });
  assert.equal(cached.status, "translated");
  assert.equal(cached.reused, true);
  assert.equal(cached.usage, undefined);
  assert.equal(cached.text, result.data.translated);
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated", "started", "translated"]);
});

test("native output is independent, display-only, and never populates input cache", async (t) => {
  const f = setup(t, { enabled: false, outputEnabled: true, claudeModel: "sonnet" });
  const p = await runBridge({ operation: "output", sessionId: "session-a", text: "Read `src.ts`." });
  assert.equal(p.request.model, "sonnet");
  assert.match(p.request.system, /response translator/);
  const result = await finish(p, p.request.prompt.replace("Read", "阅读"));
  assert.equal(result.status, "translated");
  assert.equal(result.data.submitted, undefined);
  assert.equal(result.data.direction, "output");
  assert.equal(existsSync(f.cache), false);
});

for (const [name, response] of [
  ["API failure", { isAnswered: false, reason: "api-error" }],
  ["cancellation", { isAnswered: false, reason: "aborted" }],
  ["empty reply", { isAnswered: false, reason: "empty-reply" }],
  ["missing response", {}],
  ["truncation without sentinel", { isAnswered: true, text: "Incomplete translation" }],
]) {
  test(`native ${name} blocks submission and caching`, async (t) => {
    const f = setup(t);
    const p = await runBridge(input);
    const result = await finish(p, "", response);
    assert.equal(result.status, name === "cancellation" ? "cancelled" : "failed");
    assert.equal(result.text, undefined);
    assert.equal(existsSync(f.cache), false);
    assert.equal(readRecords(f.journal).at(-1).status, result.status);
  });
}

for (const change of [
  (p) => "尚未翻译\n" + p.continuation.endMarker,
  (p) => "Literal omitted.\n" + p.continuation.endMarker,
  (p) => translated(p) + p.continuation.endMarker + p.continuation.endMarker,
  (p) => p.continuation.endMarker,
]) {
  test("native invalid text/literals/completion markers fail closed", async (t) => {
    setup(t);
    const p = await runBridge(input);
    const result = await finish(p, "", { text: change(p) });
    assert.equal(result.status, "failed");
    assert.equal(result.text, undefined);
  });
}

test("obsolete, expired, cross-session, and malformed continuations are rejected", async (t) => {
  setup(t);
  const p = await runBridge(input);
  p.continuation.expiresAt = Date.now() - 1;
  assert.match((await finish(p)).error, /timed out/);
  p.continuation.contract = "old";
  await assert.rejects(finish(p), /obsolete/);
  const valid = await runBridge(input);
  await assert.rejects(runBridge({ operation: "finish", sessionId: "session-b", continuation: valid.continuation }), /Session changed/);
  await assert.rejects(runBridge({ operation: "finish" }), /continuation/);
});

test("native no-persistence mode leaves no history or sidecar, including after finish", async (t) => {
  const f = setup(t);
  process.env.AGENT_TRANSLATE_NO_PERSIST = "1";
  const p = await runBridge(input);
  assert.equal(p.continuation.trace.traceFile, undefined);
  assert.equal((await finish(p)).status, "translated");
  assert.deepEqual(readdirSync(f.dir), ["config.json"]);
  assert.equal((await runBridge(input)).status, "prepared", "No cross-worker disk cache in no-persist mode");
});

test("bypasses never prepare a completion or write a journal", async (t) => {
  const f = setup(t);
  for (const req of [
    { ...input, text: "English tyop" }, { ...input, text: "Read `中文`" },
    { ...input, modes: { enabled: false } },
    { operation: "output", sessionId: "session-a", text: "English", modes: {} },
    { operation: "output", sessionId: "session-a", text: "已经是中文", modes: { outputEnabled: true } },
  ]) assert.equal((await runBridge(req)).status, "skipped");
  assert.deepEqual(readdirSync(f.dir), ["config.json"]);
});

test("global disable takes precedence over native session overrides; cache-off forces a fresh completion", async (t) => {
  const f = setup(t, { cacheEnabled: false });
  createHistory(f.cache).put({ status: "translated", original: input.text, translated: "Cached", contract: CONTRACT });
  assert.equal((await runBridge(input)).status, "prepared");
  process.env.AGENT_TRANSLATE_DISABLE = "1";
  assert.equal((await runBridge({ ...input, modes: { enabled: true } })).status, "skipped");
  assert.equal((await runBridge({ operation: "config", modes: { enabled: true } })).config.enabled, false);
});

test("bridge validates operations/session IDs and config validates all new and existing fields", async (t) => {
  setup(t);
  for (const value of [null, {}, { ...input, operation: "bad" }, { ...input, text: null }, { ...input, sessionId: "../escape" }, { ...input, sessionId: "x".repeat(81) }]) await assert.rejects(runBridge(value));
  for (const value of [{ claudeBackend: "auto" }, { claudeModel: "" }, { claudeModel: null }, { timeoutMs: 120001 }, { timeoutMs: 1.5 }, { cacheEnabled: 0 }, { outputEnabled: "true" }, { appendLanguageInstruction: null }, { provider: "", model: "x" }]) assert.throws(() => validateConfig(value));
});
