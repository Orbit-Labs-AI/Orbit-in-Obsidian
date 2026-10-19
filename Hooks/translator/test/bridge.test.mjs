import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { runBridge } from "../claude-code/bridge.mjs";
import { CONTRACT, createHistory, readRecords } from "../shared/history.mjs";
import { DEFAULTS, LANGUAGE_INSTRUCTION, THINKING_LEVELS, validateConfig } from "../shared/core.mjs";
import { CHINESE_ARTIFACT_ANSWER, CHINESE_STORAGE_ANSWER } from "./fixtures/language-gates.mjs";

function setup(t, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "translation-native-worker-"));
  const values = { TRANSLATOR_CONFIG: join(dir, "config.json"), TRANSLATOR_DISABLE: "0", TRANSLATOR_NO_PERSIST: "0", TRANSLATOR_PI: "/no-pi-installed" };
  const old = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  writeFileSync(values.TRANSLATOR_CONFIG, JSON.stringify(config));
  t.after(() => { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } rmSync(dir, { recursive: true, force: true }); });
  return { dir, journal: join(dir, "claude-sessions/session-a.jsonl"), cache: join(dir, "history/input.jsonl") };
}
const input = { operation: "input", sessionId: "session-a", model: "claude-opus-5-5", text: "请检查 `tyop/中文.ts`，不要修改。", modes: { appendLanguageInstruction: true } };
const translated = (p) => p.request.prompt.replace("请检查", "Please check").replace("，不要修改。", "; do not modify.");
// The end sentinel of the first request a prepared step asks for.
const marker = (p) => p.continuation.endMarkers[p.continuation.pending[0]];
const finish = (p, text = translated(p), response = {}) => runBridge({ operation: "finish", sessionId: "session-a", continuation: JSON.parse(JSON.stringify(p.continuation)), response: { isAnswered: true, text: text + "\n" + marker(p), ...response } });

test('Claude worker applies only Claude host defaults below session overrides', async (t) => {
  setup(t, { enabled: false, outputEnabled: false, thinkingLevel: 'low', hosts: {
    pi: { enabled: false, thinkingLevel: 'max' }, claude: { enabled: true, outputEnabled: true, thinkingLevel: 'high' },
  } });
  const result = await runBridge({ operation: 'config', modes: { thinkingLevel: 'medium' } });
  assert.equal(result.config.enabled, true);
  assert.equal(result.config.outputEnabled, true);
  assert.equal(result.config.thinkingLevel, 'medium');
  assert.equal((await runBridge(input)).status, 'prepared');
});

for (const display of [{ kind: 'tool', id: 'toolu_question' }, { kind: 'agent', id: 'child-a' }]) test(`Claude display identities restore without forged transcript rows: ${display.kind}`, async (t) => {
  const f = setup(t, { outputEnabled: true });
  const p = await runBridge({ operation: 'output', sessionId: 'session-a', model: 'sonnet', text: 'The report is ready.',
    agentId: 'child-a', turnId: 'child-turn', display });
  const result = await finish(p, '报告已就绪。');
  assert.equal(result.status, 'translated');
  assert.deepEqual(result.data.display, display);
  const restored = await runBridge({ operation: 'rows', sessionId: 'session-a', parts: true });
  assert.deepEqual(restored.rows, [{ display, direction: 'output', original: 'The report is ready.', translated: '报告已就绪。', turnId: 'child-turn' }]);
  assert.ok(readRecords(f.journal).every((row) => !row.linkedRow));
  process.env.TRANSLATOR_NO_PERSIST = '1';
  assert.deepEqual((await runBridge({ operation: 'rows', sessionId: 'session-a' })).rows, []);
});

test('all task and selection identities survive one session restore, including input/output and later turns', async (t) => {
  setup(t, { outputEnabled: true });
  const expected = [];
  for (const [kind, id, direction, turnId] of [
    ['tool', 'toolu_question-a', 'output', 'question-a'], ['tool', 'toolu_question-b', 'output', 'question-b'],
    ['agent', 'child-a', 'output', 'turn-a'], ['agent', 'child-b', 'output', 'turn-b'],
    ['agent', 'child-a', 'output', 'turn-c'], ['tool', 'toolu_launch', 'input', 'spawn-a'],
  ]) {
    const display = { kind, id }, original = direction === 'input' ? '请检查。' : 'The report is ready.';
    const translated = direction === 'input' ? 'Please check.' : '报告已就绪。';
    const p = await runBridge({ operation: direction, sessionId: 'session-a', model: 'sonnet', text: original,
      turnId, display, source: direction === 'input' ? 'agent.spawn' : undefined });
    assert.equal((await finish(p, translated)).status, 'translated');
    expected.push({ display, direction, original, translated, turnId });
  }
  const restored = await runBridge({ operation: 'rows', sessionId: 'session-a', parts: true });
  assert.deepEqual(restored.rows, expected);
  assert.deepEqual(restored.recall, [], 'A task original is not composer history');
});

test('delegated input translations cannot rewrite human history or supply composer recall', async (t) => {
  const f = setup(t), old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(f.dir, 'claude');
  t.after(() => { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; });
  for (const source of ['agent.spawn', 'session.send', 'subagent']) {
    const p = await runBridge({ ...input, text: `请继续${source === 'subagent' ? '任务' : '检查'}。`, modes: {}, source });
    if (p.status === 'prepared') await finish(p, 'Please continue.');
  }
  const human = await finish(await runBridge({ ...input, source: 'composer' }));
  const at = Date.parse(human.data.completedAt);
  mkdirSync(join(f.dir, 'claude'));
  const path = join(f.dir, 'claude', 'history.jsonl');
  const taskLine = JSON.stringify({ display: 'Please continue.', sessionId: 'session-a', timestamp: at + 1 });
  writeFileSync(path, taskLine + '\n' + JSON.stringify({ display: human.text, sessionId: 'session-a', timestamp: at + 2 }) + '\n');
  assert.deepEqual(await runBridge({ operation: 'history' }), { status: 'history', restored: 1 });
  const lines = readFileSync(path, 'utf8').split('\n');
  assert.equal(lines[0], taskLine, 'Genuine typed English must remain byte-identical');
  assert.equal(JSON.parse(lines[1]).display, input.text, 'Actual human translation history still restores');
  const rows = await runBridge({ operation: 'rows', sessionId: 'session-a', parts: true });
  assert.deepEqual(rows.recall.map((r) => r.original), [input.text]);
});

test("native worker protects literals, records before completion, restores exactly, and shares versioned cache", async (t) => {
  const f = setup(t);
  const prepared = await runBridge(input);
  assert.equal(prepared.status, "prepared");
  assert.equal(prepared.request.model, "claude-opus-5-5", "The session's current model translates");
  assert.equal(prepared.request.effort, "medium");
  assert.equal(prepared.request.maxTokens, 32000);
  assert.equal(Object.hasOwn(prepared.request, "timeoutMs"), false, "No deadline unless timeoutMs is set");
  assert.equal(Object.hasOwn(prepared.continuation, "expiresAt"), false, "A set timeoutMs bounds each request, not the ticket");
  assert.equal(prepared.request.tools, undefined);
  assert.equal(prepared.request.messages, undefined);
  assert.ok(!prepared.request.prompt.includes("tyop/中文.ts"));
  assert.equal(readRecords(f.journal).at(-1).status, "started");
  assert.equal(readRecords(f.journal).at(-1).model, "claude-code/claude-opus-5-5");
  assert.equal(existsSync(f.cache), false);
  const result = await finish(prepared, translated(prepared), { usage: { input_tokens: 4, output_tokens: 9 } });
  assert.equal(result.text, "Please check `tyop/中文.ts`; do not modify.\n\n" + LANGUAGE_INSTRUCTION);
  assert.equal(result.data.translated, "Please check `tyop/中文.ts`; do not modify.");
  assert.equal(result.data.contract, CONTRACT);
  assert.equal(result.data.model, "claude-code/claude-opus-5-5");
  assert.equal(result.data.thinkingLevel, "medium");
  assert.equal(result.data.requestId, readRecords(f.journal)[0].requestId);
  assert.equal(result.usage.output_tokens, 9);
  const cached = await runBridge({ ...input, model: "claude-sonnet-5-5", modes: {} });
  assert.equal(cached.status, "translated");
  assert.equal(cached.reused, true);
  assert.equal(cached.usage, undefined);
  assert.equal(cached.text, result.data.translated);
  assert.equal(cached.data.model, "claude-code/claude-opus-5-5", "A reused translation keeps the translator that produced it");
  assert.equal(cached.data.thinkingLevel, "medium");
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated", "started", "translated"]);
});

for (const claudeBackend of ["native", "pi"]) test(`${claudeBackend} explicit history replay needs no model even with automatic cache off`, async (t) => {
  const f = setup(t, { cacheEnabled: false, claudeBackend });
  const replay = { original: input.text, translated: "Please check `tyop/中文.ts`; do not modify.", requestId: randomUUID(),
    contract: "older-rules", model: "saved/model", thinkingLevel: "low" };
  for (const memoryOnly of [false, true]) {
    process.env.TRANSLATOR_NO_PERSIST = memoryOnly ? "1" : "0";
    const result = await runBridge({ ...input, model: null, replay }, { complete: () => assert.fail("A recalled translation is replayed, not translated") });
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.reused, true);
    assert.equal(result.cachedFrom, replay.requestId);
    assert.equal(result.text, replay.translated + "\n\n" + LANGUAGE_INSTRUCTION);
    assert.equal(result.data.model, "saved/model");
    assert.equal(result.usage, undefined);
  }
  assert.equal(existsSync(f.cache), false);
  assert.deepEqual(readRecords(f.journal).map((row) => row.status), ["started", "translated"]);
});

test("recalled input respects input-off, cancellation and exact source/literal matching", async (t) => {
  setup(t, { cacheEnabled: false });
  const replay = { original: input.text, translated: "Please check `tyop/中文.ts`; do not modify.", requestId: randomUUID() };
  assert.equal((await runBridge({ ...input, replay, modes: { enabled: false } })).status, "skipped");
  const signal = AbortSignal.abort(new Error("cancelled"));
  assert.equal((await runBridge({ ...input, replay }, { signal })).status, "cancelled");
  for (const value of [{ ...replay, original: "a different original" }, { ...replay, translated: "Missing the literal" }, { ...replay, translated: "" }]) {
    assert.equal((await runBridge({ ...input, replay: value })).status, "prepared", "Invalid replay falls back to one fresh translation");
  }
});

test("native output is independent, display-only, and never populates input cache", async (t) => {
  const f = setup(t, { enabled: false, outputEnabled: true, claudeModel: "sonnet", thinkingLevel: "high" });
  const p = await runBridge({ operation: "output", sessionId: "session-a", model: "claude-opus-5-5", text: "Read `src.ts`." });
  assert.equal(p.request.model, "sonnet", "claudeModel pins the translator over the session model");
  assert.equal(p.request.effort, "high");
  assert.match(p.request.system, /response translator/);
  const result = await finish(p, p.request.prompt.replace("Read", "阅读"));
  assert.equal(result.status, "translated");
  assert.equal(result.data.submitted, undefined);
  assert.equal(result.data.direction, "output");
  assert.equal(existsSync(f.cache), false);
});

for (const claudeBackend of ["native", "pi"]) test(`${claudeBackend} entirely Chinese output bypasses completion, journals and cache`, async (t) => {
  const f = setup(t, { outputEnabled: true, claudeBackend });
  for (const text of ["已经是中文。", "已完成，PR #3 已合并。", "已读取 `src/组件.ts`.", "汉字扩展：\u{20000}", CHINESE_ARTIFACT_ANSWER, CHINESE_STORAGE_ANSWER]) {
    const result = await runBridge({ operation: "output", sessionId: "session-a", model: null, text });
    assert.deepEqual(result, { status: "skipped", text });
  }
  assert.deepEqual(readdirSync(f.dir), ["config.json"], "Bypasses write no sidecars or shared history");
});

// The destination, code and recognized bare Chinese filename are all masked up front.
const assertMasked = (prompt) => {
  assert.equal(prompt.includes("./资料/说明.md"), false);
  assert.equal(prompt.includes("echo 中文"), false);
  assert.equal(prompt.includes("报告.md"), false);
};
for (const claudeBackend of ["native", "pi"]) test(`${claudeBackend} English output preserves Chinese filenames, destinations and code`, async (t) => {
  const f = setup(t, { outputEnabled: true, claudeBackend });
  const text = 'Read 报告.md and [guide](./资料/说明.md "中文标题") and `echo 中文`.';
  const translate = (text) => text.replace("Read", "读取").replaceAll(" and ", " 和 ").replace("guide", "指南");
  const request = { operation: "output", sessionId: "session-a", model: "claude-opus-5-5", text };
  let result;
  if (claudeBackend === "native") {
    const prepared = await runBridge(request);
    assert.equal(prepared.status, "prepared");
    assertMasked(prepared.request.prompt);
    result = await finish(prepared, translate(prepared.request.prompt));
  } else {
    result = await runBridge(request, { complete: (context) => {
      const masked = context.messages[0].content[0].text;
      assertMasked(masked);
      return { stopReason: "stop", content: [{ type: "text", text: translate(masked) }] };
    } });
  }
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.text, translate(text));
  assert.equal(result.data.submitted, undefined);
  assert.equal(existsSync(f.cache), false);
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated"]);
});

test("native translation follows the session model and fails closed without one", async (t) => {
  const f = setup(t, { cacheEnabled: false });
  assert.equal((await runBridge({ ...input, model: "claude-sonnet-5-5" })).request.model, "claude-sonnet-5-5");
  assert.equal((await runBridge({ ...input, model: " claude-opus-5-5[1m] " })).request.model, "claude-opus-5-5[1m]");
  for (const model of [null, "", "  ", 42]) {
    const result = await runBridge({ ...input, model });
    assert.equal(result.status, "failed");
    assert.match(result.error, /session model is unavailable/);
    assert.equal(result.text, undefined, "No session model blocks the prompt");
    assert.equal(readRecords(f.journal).at(-1).status, "failed");
  }
  const { model: _, ...legacy } = input;
  const stale = await runBridge(legacy);
  assert.equal(stale.status, "failed");
  assert.match(stale.error, /restart Claude Code/, "A mod loaded before the update gets an actionable error");
  assert.equal(stale.text, undefined);
  assert.equal(existsSync(f.cache), false);
});

test("a pinned claudeModel translates even when the session model is unavailable", async (t) => {
  setup(t, { claudeModel: "claude-opus-5-5", thinkingLevel: "low" });
  const p = await runBridge({ ...input, model: undefined });
  assert.equal(p.request.model, "claude-opus-5-5");
  assert.equal(p.request.effort, "low");
  assert.equal((await finish(p)).data.thinkingLevel, "low");
});

// Every API response/transport failure and request deadline gets one fallback;
// local faults and explicit cancellation never do.
for (const [name, response, retried, error] of [
  ["API failure", { isAnswered: false, reason: "api-error", status: 401, error: "authentication_failed" }, true, "Claude translation api-error (401 authentication_failed) on sonnet after claude-opus-5-5"],
  ["local configuration failure", { isAnswered: false, reason: "local-error", detail: "model not allowed" }, false, "Claude translation local-error (model not allowed)"],
  ["unavailable model", { isAnswered: false, reason: "api-error", status: 529, error: "server_error" }, true, "Claude translation api-error (529 server_error) on sonnet after claude-opus-5-5"],
  ["rate limit", { isAnswered: false, reason: "api-error", status: 429, error: "rate_limit_error" }, true, "Claude translation api-error (429 rate_limit_error) on sonnet after claude-opus-5-5"],
  ["rejected request", { isAnswered: false, reason: "api-error", status: null, detail: "model not allowed\nsecond line" }, true, "Claude translation api-error (model not allowed) on sonnet after claude-opus-5-5"],
  ["deadline", { isAnswered: false, reason: "timeout" }, true, "Translation timed out"],
  ["cancellation", { isAnswered: false, reason: "aborted" }, false],
  ["empty reply", { isAnswered: false, reason: "empty-reply" }, true],
  ["missing response", { isAnswered: false }, false],
]) {
  test(`native ${name} blocks submission and caching`, async (t) => {
    const f = setup(t);
    const p = await runBridge(input);
    let result = await finish(p, "", response);
    if (retried) {
      assert.equal(result.status, "prepared", "Asked once more of another model family");
      assert.equal(result.request.model, "sonnet");
      result = await finish(result, "", response);
    }
    assert.equal(result.status, name === "cancellation" ? "cancelled" : "failed");
    if (error) assert.equal(result.error, error);
    assert.equal(result.text, undefined);
    assert.equal(existsSync(f.cache), false);
    assert.equal(readRecords(f.journal).at(-1).status, result.status);
  });
}

// A reply without its end sentinel was cut short (a model's safeguards can stop
// one partway, and model.complete hides why): it is asked once more of another
// model family, and that answer is final.
const cutShort = (p, usage = { input_tokens: 5, output_tokens: 3 }) => runBridge({ operation: "finish", sessionId: "session-a",
  continuation: JSON.parse(JSON.stringify(p.continuation)), response: { isAnswered: true, text: "Please che", usage } });

for (const operation of ["input", "output"]) test(`native ${operation} cut short asks a fallback model once, which translates`, async (t) => {
  const f = setup(t, { outputEnabled: true, timeoutMs: 20000 });
  const p = await runBridge({ ...input, operation, text: operation === "input" ? input.text : "Read 报告.md." });
  const retry = await cutShort(p);
  assert.equal(retry.status, "prepared", "A reply without its marker is asked again");
  assert.equal(retry.request.model, "sonnet", "Another model family answers it");
  assert.equal(retry.request.prompt, p.request.prompt, "The same masked source");
  assert.equal(retry.request.effort, p.request.effort);
  assert.equal(retry.request.timeoutMs, 20000, "The retry has its own deadline");
  assert.notEqual(marker(retry), marker(p), "A fresh end sentinel");
  assert.ok(retry.request.system.endsWith(`${marker(retry)} exactly once, as the final text.`));
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started"], "Nothing is recorded until the answer is final");
  const result = await finish(retry, operation === "input" ? translated(retry) : retry.request.prompt, { usage: { input_tokens: 7, output_tokens: 11 } });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.data.model, "claude-code/sonnet", "The record names the model that translated");
  assert.equal(result.data.fallbackFrom, "claude-code/claude-opus-5-5");
  assert.deepEqual(result.usage, { input_tokens: 12, output_tokens: 14 }, "Usage counts both replies");
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated"]);
  if (operation === "input") assert.equal(readRecords(f.cache).at(-1).model, "claude-code/sonnet");
});

test("a fallback cut short as well fails without a third request, naming both models", async (t) => {
  const f = setup(t);
  const retry = await cutShort(await runBridge(input));
  const result = await cutShort(retry);
  assert.equal(result.status, "failed");
  assert.equal(result.request, undefined, "One fallback at most");
  assert.equal(result.error, "Translation incomplete: the reply stopped before its completion marker (claude-opus-5-5, then sonnet)");
  assert.equal(result.text, undefined);
  assert.equal(existsSync(f.cache), false);
  assert.deepEqual(readRecords(f.journal).map((r) => [r.status, r.model, r.fallbackFrom]),
    [["started", "claude-code/claude-opus-5-5", undefined], ["failed", "claude-code/sonnet", "claude-code/claude-opus-5-5"]]);
});

for (const [model, fallback] of [["sonnet", "haiku"], ["claude-sonnet-5-5[1m]", "haiku"], ["haiku", "sonnet"], ["claude-haiku-5-5", "sonnet"], ["us.anthropic.claude-opus-5-5-v1:0", "sonnet"]]) {
  test(`a ${model} reply cut short falls back to ${fallback}`, async (t) => {
    setup(t);
    assert.equal((await cutShort(await runBridge({ ...input, model, modes: {} }))).request.model, fallback);
  });
}

for (const operation of ["input", "output"]) for (const [name, change] of [
  ["omitted literal", () => "Literal omitted."],
  ["duplicated literal", (p) => p.request.prompt + p.continuation.prepared.parts[0].literals.literals[0].token],
  ["corrupt literal", (p) => p.request.prompt.replace("__PT_", "__BROKEN_")],
  ["duplicate completion marker", (p) => p.request.prompt + marker(p)],
]) {
  test(`native ${operation} ${name} fails immediately after one completion`, async (t) => {
    const f = setup(t, { outputEnabled: true });
    const p = await runBridge({ ...input, operation, text: operation === "input" ? input.text : "Read 报告.md." });
    assert.equal(p.status, "prepared");
    const result = await finish(p, change(p));
    assert.equal(result.status, "failed");
    assert.equal(result.text, undefined);
    assert.equal(result.request, undefined, "A failed completion must not prepare a repair call");
    assert.equal(result.continuation, undefined);
    assert.equal(existsSync(f.cache), false);
    assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "failed"]);
  });
}

for (const operation of ['input', 'output']) for (const failure of ['empty', 'missing-marker', 'transport', 'timeout', 'http-400']) {
  test(`native ${operation}: ${failure} has exactly two attempts, success or failure`, async (t) => {
    setup(t, { outputEnabled: true, cacheEnabled: false });
    for (const recover of [true, false]) {
      let calls = 0;
      let prepared = await runBridge({ ...input, operation, text: operation === 'input' ? input.text : 'Read 报告.md.' });
      const fail = (p) => {
        const response = failure === 'empty' ? { isAnswered: true, text: '\n' + marker(p) }
          : failure === 'missing-marker' ? { isAnswered: true, text: 'Partial reply' }
          : { isAnswered: false, reason: failure === 'timeout' ? 'timeout' : 'api-error', status: failure === 'http-400' ? 400 : null };
        calls++;
        return runBridge({ operation: 'finish', sessionId: input.sessionId, continuation: prepared.continuation, response });
      };
      prepared = await fail(prepared);
      assert.equal(prepared.status, 'prepared');
      assert.deepEqual(prepared.attemptsRemaining, [1]);
      let result;
      if (recover) { calls++; result = await finish(prepared, prepared.request.prompt); }
      else result = await fail(prepared);
      assert.equal(calls, 2);
      assert.equal(result.status, recover ? 'translated' : 'failed');
      assert.equal(result.requests, undefined, 'No third request or repair');
      if (!recover) assert.equal(result.text, undefined);
    }
  });
}

test('native cap correction consumes the retry budget even when its next API response fails', async (t) => {
  setup(t);
  const prepared = await runBridge(input);
  const result = await finish(prepared, '', { isAnswered: false, reason: 'api-error', status: 500, attempts: 2 });
  assert.equal(result.status, 'failed');
  assert.equal(result.requests, undefined);
});

for (const operation of ["input", "output"]) test(`native ${operation} masks Chinese filenames, paths and identifiers and accepts one finished reply without a language recheck`, async (t) => {
  const f = setup(t, { outputEnabled: true, cacheEnabled: false });
  const literals = ["报告.md", "src/组件.ts", String.raw`C:\资料\报告.docx`, "用户表_v2", "LABEL=中文", "配置-e\u0301.json"];
  const source = `${operation === "input" ? "请检查" : "Read"} ${literals.join(" ")} 报告.md`;
  for (const lead of ["Still English", "残留中文 Please 检查"]) {
    const p = await runBridge({ ...input, operation, text: source, modes: {} });
    assert.equal(p.status, "prepared");
    for (const literal of literals) assert.equal(p.request.prompt.includes(literal), false, `${literal} never reaches the native completion`);
    const tokens = p.request.prompt.match(/__PT_[a-f0-9]{8}_\d+__/gu);
    assert.equal(tokens.length, literals.length + 1, "Repeated literal occurrences each have their own marker");
    const result = await finish(p, `${lead} ${tokens.join(" ")}`);
    assert.equal(result.status, "translated", result.error);
    assert.equal(result.text, `${lead} ${literals.join(" ")} 报告.md`);
    assert.equal(result.request, undefined, "One completion is final, even if its prose is in the wrong language");
    assert.equal(Object.hasOwn(result, "repaired"), false);
    assert.equal(Object.hasOwn(result.data, "repaired"), false);
  }
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated", "started", "translated"]);
});

test("native residual Chinese is accepted and cached without a second semantic check", async (t) => {
  const f = setup(t);
  const p = await runBridge(input);
  const text = translated(p).replace("Please check", "Please 检查");
  const result = await finish(p, text);
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.data.translated, "Please 检查 `tyop/中文.ts`; do not modify.");
  assert.equal(Object.hasOwn(result.data, "repaired"), false);
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated"]);
  assert.equal(readRecords(f.cache).at(-1).translated, result.data.translated);
  const cached = await runBridge(input);
  assert.equal(cached.status, "translated");
  assert.equal(cached.text, result.text);
  assert.equal(cached.reused, true);
  assert.equal(cached.request, undefined, "Cache reuse performs no model call or language review");
});

for (const claudeBackend of ["native", "pi"]) test(`${claudeBackend} literal-only input and output bypass completion and storage`, async (t) => {
  const f = setup(t, { outputEnabled: true, claudeBackend });
  let calls = 0;
  for (const operation of ["input", "output"]) for (const text of ["报告.md", "src/组件.ts", String.raw`C:\资料\报告.docx`, "用户表_v2 LABEL=中文", "`English 中文`", "./资料/说明.md 报告.md"]) {
    const result = await runBridge({ operation, sessionId: "session-a", model: null, text }, {
      complete: () => { calls++; assert.fail("Literal-only text must never call a model"); },
    });
    assert.deepEqual(result, { status: "skipped", text });
  }
  assert.equal(calls, 0);
  assert.deepEqual(readdirSync(f.dir), ["config.json"], "Literal-only bypasses write no journal or cache");
});

test("display links persist with the session journal and rebuild rows; memory mode keeps none", async (t) => {
  setup(t);
  const done = await finish(await runBridge(input));
  assert.equal(done.status, "translated");
  const link = (fields) => runBridge({ operation: "link", sessionId: "session-a", ...fields });
  assert.deepEqual(await link({ requestId: done.data.requestId, row: "row-1" }), { status: "linked", persisted: true });
  const rows = await runBridge({ operation: "rows", sessionId: "session-a" });
  assert.equal(rows.status, "rows");
  assert.deepEqual(rows.rows, [{ row: "row-1", requestId: done.data.requestId, direction: "input", original: input.text,
    translated: done.data.translated, submitted: done.text, model: done.data.model, thinkingLevel: done.data.thinkingLevel }]);
  // Another session's history, which earlier releases saved in English, maps to the originals too.
  assert.deepEqual((await runBridge({ operation: "rows", sessionId: "session-b" })).recall.map((r) => [r.original, r.translated]),
    [[input.text, done.data.translated]]);
  assert.notEqual(done.text, done.data.translated, "The submitted prompt carries the language instruction the row shows");
  for (const bad of [{ requestId: "not-a-request", row: "row-1" }, { requestId: done.data.requestId, row: "../escape" }, { requestId: done.data.requestId, row: "" }]) {
    await assert.rejects(link(bad), /Invalid display link/);
  }
  await assert.rejects(runBridge({ operation: "rows", sessionId: "../x" }), /Invalid session ID/);
  await link({ requestId: randomUUID(), row: "row-2" });
  assert.equal((await runBridge({ operation: "rows", sessionId: "session-a" })).rows.length, 1, "A link to an unfinished request draws nothing");
  // A mod of 0.6.15 sends every row it gets to 'ids', which takes 500.
  for (let i = 0; i < 620; i++) await link({ requestId: done.data.requestId, row: `many-${i}` });
  assert.equal((await runBridge({ operation: "rows", sessionId: "session-a" })).rows.length, 500);
  const all = await runBridge({ operation: "rows", sessionId: "session-a", parts: true });
  assert.equal(all.rows.length, 621);
  assert.equal(all.rows.at(-1).row, "many-619", "Newest last");
  process.env.TRANSLATOR_NO_PERSIST = "1";
  assert.deepEqual(await link({ requestId: done.data.requestId, row: "row-3" }), { status: "linked", persisted: false });
  assert.deepEqual(await runBridge({ operation: "rows", sessionId: "session-a" }), { status: "rows", rows: [] });
});

test("a continuation an earlier worker prepared finishes after an update, as one part", async (t) => {
  const f = setup(t);
  const p = await runBridge(input);
  const { endMarkers, pending, prepared, ...rest } = p.continuation, [part] = prepared.parts;
  // What 0.6.15 prepared: one request and its marker, the masked text in a model context.
  const v1 = { ...rest, version: 1, endMarker: endMarkers[0], expiresAt: null, prepared: { status: "prepared", original: prepared.original,
    output: prepared.output, literals: part.literals, context: { systemPrompt: prepared.systemPrompt,
      messages: [{ role: "user", content: [{ type: "text", text: part.prompt }], timestamp: 1 }] } } };
  const result = await runBridge({ operation: "finish", sessionId: "session-a", continuation: v1,
    response: { isAnswered: true, text: translated(p) + "\n" + endMarkers[0] } });
  assert.equal(result.status, "translated", result.error);
  assert.equal(result.data.translated, "Please check `tyop/中文.ts`; do not modify.");
  assert.deepEqual(readRecords(f.journal).map((r) => r.status), ["started", "translated"]);
  // Cut short, it is asked of another family the way the earlier mod asks: one request.
  const retry = await runBridge({ operation: "finish", sessionId: "session-a", continuation: v1, response: { isAnswered: true, text: "Please che" } });
  assert.equal(retry.status, "prepared");
  assert.equal(retry.request.model, "sonnet");
});

test("surface ids come from the session transcript: answer blocks by message id, mid-turn prompts by the id they were sent with", async (t) => {
  const f = setup(t);
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(f.dir, "claude");
  t.after(() => { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; });
  const ids = (sessionId, rows) => runBridge({ operation: "ids", sessionId, rows });
  assert.deepEqual(await ids("session-a", ["answer-row"]), { status: "ids", rows: [], missing: ["answer-row"] }, "No transcript yet: every row is missing");
  const workspace = join(f.dir, "claude", "projects", "-work-project");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(join(f.dir, "claude", "projects", "-other-project"));
  const thinking = { type: "assistant", uuid: "thinking-row", message: { id: "msg_a", role: "assistant", content: [{ type: "thinking", thinking: "Checking." }] } };
  const rows = [
    { type: "user", uuid: "prompt-row", message: { role: "user", content: "Please check." } },
    thinking, thinking, // A row written twice is counted once.
    { type: "assistant", uuid: "answer-row", message: { id: "msg_a", role: "assistant", content: [{ type: "text", text: "Done." }] } },
    { type: "attachment", uuid: "folded-row", attachment: { type: "queued_command", prompt: "The inserted prompt.", source_uuid: "8aa81242-047f-4006-a7d9-c6656d6ab24b" } },
    { type: "attachment", uuid: "other-attachment", attachment: { type: "nested_memory", source_uuid: "not-a-prompt" } },
    { type: "assistant", uuid: "first-text", message: { id: "msg_b", role: "assistant", content: [{ type: "text", text: "First." }] } },
    { type: "assistant", uuid: "tool-row", message: { id: "msg_b", role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: {} }] } },
    { type: "assistant", uuid: "second-text", message: { id: "msg_b", role: "assistant", content: [{ type: "text", text: "Second." }] } },
  ];
  // An assistant line without its message is skipped, not fatal.
  writeFileSync(join(workspace, "session-a.jsonl"), [...rows.slice(0, 3), { type: "assistant", uuid: "no-message" }, ...rows.slice(3)]
    .map((row) => JSON.stringify(row)).join("\n") + "\n{torn");
  // An older copy in another workspace is not the one read.
  writeFileSync(join(f.dir, "claude", "projects", "-other-project", "session-a.jsonl"), JSON.stringify(rows[0]) + "\n");
  utimesSync(join(f.dir, "claude", "projects", "-other-project", "session-a.jsonl"), new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.deepEqual(await ids("session-a", ["prompt-row", "answer-row", "folded-row", "other-attachment", "second-text", "not-stored-yet"]), {
    status: "ids", missing: ["not-stored-yet"], rows: [
      { row: "prompt-row", ids: [] },
      // Its message's first text block, and its second block counting the thinking.
      { row: "answer-row", ids: ["msg_a-t0", "msg_a-t1"], text: "Done." },
      { row: "folded-row", ids: ["8aa81242-047f-4006-a7d9-c6656d6ab24b"] },
      { row: "other-attachment", ids: [] },
      { row: "second-text", ids: ["msg_b-t1", "msg_b-t2"], text: "Second." },
    ],
  });
  assert.deepEqual((await ids("session-a", ["first-text"])).rows, [{ row: "first-text", ids: ["msg_b-t0"], text: "First." }], "One id when both counts agree");
  // A linked workspace is followed, and the copy written last wins.
  const elsewhere = join(f.dir, "linked-workspace");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "session-a.jsonl"), JSON.stringify({ ...rows[3], uuid: "linked-answer" }) + "\n");
  symlinkSync(elsewhere, join(f.dir, "claude", "projects", "-linked-project"), "dir");
  utimesSync(join(workspace, "session-a.jsonl"), new Date(2021, 0, 1), new Date(2021, 0, 1));
  assert.deepEqual(await ids("session-a", ["linked-answer", "answer-row"]), { status: "ids",
    rows: [{ row: "linked-answer", ids: ["msg_a-t0"], text: "Done." }], missing: ["answer-row"] });
  for (const bad of ["answer-row", ["../escape"], [""], Array(501).fill("row")]) {
    await assert.rejects(ids("session-a", bad), /Invalid display rows/);
  }
  await assert.rejects(ids("../x", []), /Invalid session ID/);
});

test("obsolete, cross-session, and malformed continuations are rejected", async (t) => {
  setup(t, { timeoutMs: 5000 });
  const p = await runBridge(input);
  assert.equal(p.request.timeoutMs, 5000, "A set timeoutMs bounds the native request");
  for (const change of [{ contract: "old" }, { version: 1 }, { endMarkers: [] }, { pending: undefined }, { prepared: { ...p.continuation.prepared, original: "other" } }]) {
    await assert.rejects(runBridge({ operation: "finish", sessionId: "session-a", continuation: { ...p.continuation, ...change }, response: { isAnswered: true, text: "x" } }), /obsolete/);
  }
  await assert.rejects(runBridge({ operation: "finish", sessionId: "session-b", continuation: p.continuation }), /Session changed/);
  await assert.rejects(runBridge({ operation: "finish" }), /continuation/);
});

// A long answer goes out in parts when the mod asks several at once (`parts`).
const LONG = Array.from({ length: 4 }, (_, i) => `Paragraph ${i + 1} explains \`code ${i}\` in detail.` + " The reason and the result.".repeat(30)).join("\n\n");
// `change` gives a part's reply, or undefined for a reply cut short before its end sentinel.
const allParts = (p, change = (text) => text.replace(/Paragraph/g, "段落")) => runBridge({ operation: "finish", sessionId: "session-a",
  continuation: p.continuation, responses: p.requests.map((request, i) => {
    const text = change(request.prompt, i);
    return { isAnswered: true, text: text === undefined ? "cut sho" : text + "\n" + p.continuation.endMarkers[p.continuation.pending[i]], usage: { output_tokens: 1 } };
  }) });
test("native long answers are asked in parts at once, restored and joined; one cut-short part is asked again", async (t) => {
  const f = setup(t, { outputEnabled: true });
  const legacy = await runBridge({ operation: "output", sessionId: "session-a", model: "claude-opus-5-5", text: LONG });
  assert.equal(legacy.requests.length, 1, "A mod that asks one request at a time gets the whole answer");
  const p = await runBridge({ operation: "output", sessionId: "session-a", model: "claude-opus-5-5", text: LONG, parts: true, row: "answer-row" });
  assert.equal(p.status, "prepared");
  assert.ok(p.requests.length > 1, "Several parts");
  assert.equal(new Set(p.continuation.endMarkers).size, p.requests.length, "Each part has its own end sentinel");
  const done = await allParts(p);
  assert.equal(done.status, "translated", done.error);
  assert.equal(done.text, LONG.replace(/Paragraph/g, "段落"));
  assert.equal(done.usage.output_tokens, p.requests.length);
  assert.equal(done.linked, true, "The answer's row is linked with its translation");
  const rows = await runBridge({ operation: "rows", sessionId: "session-a" });
  assert.deepEqual(rows.rows, [{ row: "answer-row", direction: "output", translated: done.text }]);
  // Part 2 is cut short: only it is asked again, of another family.
  const again = await runBridge({ operation: "output", sessionId: "session-a", model: "claude-opus-5-5", text: LONG, parts: true });
  const retry = await allParts(again, (text, i) => i === 1 ? undefined : text.replace(/Paragraph/g, "段落"));
  assert.equal(retry.status, "prepared");
  assert.deepEqual(retry.continuation.pending, [1]);
  assert.equal(retry.requests.length, 1);
  assert.equal(retry.request.model, "sonnet");
  const joined = await allParts(retry);
  assert.equal(joined.status, "translated", joined.error);
  assert.equal(joined.text, LONG.replace(/Paragraph/g, "段落"));
  assert.equal(joined.data.fallbackFrom, "claude-code/claude-opus-5-5");
  // A part that fails names itself.
  const broken = await runBridge({ operation: "output", sessionId: "session-a", model: "claude-opus-5-5", text: LONG, parts: true });
  const last = broken.requests.length - 1;
  const empty = await allParts(broken, (text, i) => i === last ? "" : text);
  assert.equal(empty.status, "prepared");
  assert.deepEqual(empty.continuation.pending, [last]);
  assert.equal(empty.requests.length, 1, 'Only the empty part is retried');
  const failed = await allParts(empty, () => "");
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, `Translator returned an empty response (part ${last + 1} of ${last + 1})`);
  assert.equal(existsSync(f.cache), false);
});

test("a fork is tied to the session it continues by its transcript or by a row it draws, never by time", async (t) => {
  const f = setup(t);
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(f.dir, "claude");
  t.after(() => { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; });
  const done = await finish(await runBridge(input));
  await runBridge({ operation: "link", sessionId: "session-a", requestId: done.data.requestId, row: "parent-row" });
  const workspace = join(f.dir, "claude", "projects", "-work");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, "session-a.jsonl"), JSON.stringify({ type: "user", uuid: "parent-row", sessionId: "session-a" }) + "\n");
  // A session written since, whose rows the fork does not show.
  writeFileSync(join(f.dir, "claude-sessions", "session-z.jsonl"), [{ requestId: "z", status: "translated", direction: "output", translated: "新的。" },
    { requestId: "z", linkedRow: "z-row" }].map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(join(workspace, "session-z.jsonl"), JSON.stringify({ type: "user", uuid: "z-row", sessionId: "session-z" }) + "\n");
  utimesSync(join(workspace, "session-z.jsonl"), new Date(Date.now() + 60000), new Date(Date.now() + 60000));
  // --fork-session: its transcript, written only at its first prompt, names nothing.
  const rows = (fields) => runBridge({ operation: "rows", sessionId: "fork-1", fork: true, workspace: "-work", parts: true, ...fields });
  const fork = await rows();
  assert.deepEqual([fork.rows, fork.parent, fork.orphan], [[], undefined, true], "No session stands in for the parent");
  const tied = await rows({ seen: ["unlinked-row", "parent-row"] });
  assert.deepEqual([tied.rows.map((row) => row.row), tied.parent, tied.orphan], [["parent-row"], "session-a", undefined]);
  assert.deepEqual([(await rows({ seen: ["unlinked-row"] })).parent, (await rows({ seen: ["../x", 4] })).orphan], [undefined, true]);
  assert.deepEqual((await runBridge({ operation: "rows", sessionId: "fork-1" })).rows, [], "Not a fork: only its own journal");
  // A copy of the transcript keeps its rows' session ids; a branch names forkedFrom.
  writeFileSync(join(workspace, "copy-1.jsonl"), JSON.stringify({ type: "user", uuid: "parent-row", sessionId: "session-a" }) + "\n");
  const copy = await runBridge({ operation: "rows", sessionId: "copy-1" });
  assert.equal(copy.parent, "session-a");
  assert.deepEqual(copy.rows.map((row) => row.row), ["parent-row"]);
  writeFileSync(join(workspace, "branch-1.jsonl"), JSON.stringify({ type: "user", uuid: "x", sessionId: "branch-1", forkedFrom: { sessionId: "session-a", messageUuid: "parent-row" } }) + "\n");
  assert.equal((await runBridge({ operation: "rows", sessionId: "branch-1" })).parent, "session-a");
  // A conversation moved to the background: the parent names it continued-in.
  writeFileSync(join(workspace, "session-b.jsonl"), JSON.stringify({ type: "continued-in", sessionId: "session-b", continuedInSessionId: "moved-1" }) + "\n");
  assert.equal((await runBridge({ operation: "rows", sessionId: "moved-1", fork: true, workspace: "-work" })).parent, "session-b");
  for (const workspace of ["..", "../x", "a/b"]) assert.deepEqual((await runBridge({ operation: "rows", sessionId: "fork-2", fork: true, workspace, seen: ["parent-row"] })).rows, []);
  // Memory-only mode keeps no journals, but a parent the transcript names still lends its settings.
  process.env.TRANSLATOR_NO_PERSIST = "1";
  assert.deepEqual(await runBridge({ operation: "rows", sessionId: "branch-1" }), { status: "rows", rows: [], parent: "session-a" });
  assert.deepEqual(await rows({ seen: ["parent-row"] }), { status: "rows", rows: [] });
});

test("native no-persistence mode leaves no history or sidecar, including after finish", async (t) => {
  const f = setup(t);
  process.env.TRANSLATOR_NO_PERSIST = "1";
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
  process.env.TRANSLATOR_DISABLE = "1";
  assert.equal((await runBridge({ ...input, modes: { enabled: true } })).status, "skipped");
  assert.equal((await runBridge({ operation: "config", modes: { enabled: true } })).config.enabled, false);
});

test("bridge validates operations/session IDs and config validates all new and existing fields", async (t) => {
  setup(t);
  for (const value of [null, {}, { ...input, operation: "bad" }, { ...input, text: null }, { ...input, sessionId: "../escape" }, { ...input, sessionId: "x".repeat(81) }]) await assert.rejects(runBridge(value));
  for (const value of [{ claudeBackend: "auto" }, { claudeModel: "" }, { claudeModel: " " }, { claudeModel: 1 }, { thinkingLevel: "off" }, { thinkingLevel: "minimal" }, { thinkingLevel: "Medium" }, { thinkingLevel: null }, { timeoutMs: 120001 }, { timeoutMs: 1.5 }, { cacheEnabled: 0 }, { outputEnabled: "true" }, { appendLanguageInstruction: null }, { provider: "", model: "x" }]) assert.throws(() => validateConfig(value));
  assert.equal(validateConfig({}).claudeModel, null, "Default: the session's own model");
  assert.equal(validateConfig({}).thinkingLevel, "medium");
  for (const thinkingLevel of THINKING_LEVELS) assert.equal(validateConfig({ thinkingLevel, claudeModel: null }).thinkingLevel, thinkingLevel);
});

for (const direction of ['input', 'output']) test(`native session model and thinking overrides drive actual ${direction} requests`, async (t) => {
  setup(t, { claudeModel: 'sonnet', thinkingLevel: 'low', cacheEnabled: false, outputEnabled: true });
  const request = { ...input, operation: direction, text: direction === 'input' ? input.text : 'Read `src.ts`.' };
  const defaults = await runBridge(request);
  assert.equal(defaults.request.model, 'sonnet');
  assert.equal(defaults.request.effort, 'low');
  for (const thinkingLevel of THINKING_LEVELS) {
    const prepared = await runBridge({ ...request, modes: { translatorModel: 'claude-opus-5-5[1m]', thinkingLevel } });
    assert.equal(prepared.request.model, 'claude-opus-5-5[1m]');
    assert.equal(prepared.request.effort, thinkingLevel);
    assert.equal(prepared.continuation.trace.model, 'claude-code/claude-opus-5-5[1m]');
    assert.equal(prepared.continuation.trace.thinkingLevel, thinkingLevel);
  }
  const following = await runBridge({ ...request, model: 'haiku', modes: { translatorModel: 'follow' } });
  assert.equal(following.request.model, 'haiku', 'Explicit follow overrides a configured translation pin');
  assert.equal(following.request.effort, 'low', 'No thinking override retains the configured default');
  assert.equal((await runBridge(request)).request.model, 'sonnet', 'An override never changes config.json');
});

for (const direction of ['input', 'output']) test(`Pi session overrides reach the actual ${direction} completion config; follow resets both provider and model`, async (t) => {
  setup(t, { claudeBackend: 'pi', provider: 'configured', model: 'base', outputEnabled: true, cacheEnabled: false });
  const configs = [];
  const complete = (context, { config }) => {
    configs.push(config);
    const source = context.messages[0].content[0].text;
    return { stopReason: 'stop', content: [{ type: 'text', text: direction === 'input'
      ? source.replace('请检查', 'Please check').replace('，不要修改。', '; do not modify.') : source.replace('Read', '读取') }] };
  };
  const request = { ...input, operation: direction, text: direction === 'input' ? input.text : 'Read `src.ts`.' };
  const pinned = await runBridge({ ...request, modes: { translatorModel: 'openrouter/anthropic/claude-sonnet-4.6', thinkingLevel: 'xhigh' } }, { complete });
  assert.equal(pinned.status, 'translated');
  assert.equal(configs[0].provider, 'openrouter');
  assert.equal(configs[0].model, 'anthropic/claude-sonnet-4.6');
  assert.equal(configs[0].thinkingLevel, 'xhigh');
  assert.equal(pinned.data.model, 'openrouter/anthropic/claude-sonnet-4.6');
  const following = await runBridge({ ...request, modes: { translatorModel: 'follow' } }, { complete });
  assert.equal(configs[1].provider, null);
  assert.equal(configs[1].model, null);
  assert.equal(configs[1].thinkingLevel, 'medium');
  assert.equal(following.data.model, 'Pi configured default', 'Follow is not the Claude session model');
});

test('malformed session overrides are ignored, never a reason to stop translating', async (t) => {
  const f = setup(t, { claudeBackend: 'pi' });
  for (const modes of [null, []]) await assert.rejects(runBridge({ ...input, modes }));
  // A saved value the configuration no longer takes (a native pin after a switch
  // to the Pi backend) is ignored like an unknown key; only a new change is refused.
  for (const modes of [{ enabled: 'on' }, { translatorModel: 'sonnet' }, { translatorModel: 'provider/' },
    { translatorModel: '/model' }, { translatorModel: 'provider//model' }, { translatorModel: 'provider/model extra' },
    { translatorModel: 'provider/model\n' }, { translatorModel: '' }, { thinkingLevel: 'off' }, { thinkingLevel: null }]) {
    const { config } = await runBridge({ operation: 'config', modes });
    assert.deepEqual([config.enabled, config.provider, config.model, config.thinkingLevel], [true, null, null, 'medium']);
  }
  // A key saved by an older or newer mod is ignored: it never reaches the main
  // model or any other setting, and it does not stop translation.
  const ignored = await runBridge({ operation: 'config', modes: { mainModel: 'sonnet', futureSwitch: true, outputEnabled: true } });
  assert.equal(ignored.status, 'config');
  assert.equal(ignored.config.outputEnabled, true);
  assert.equal(Object.hasOwn(ignored.config, 'mainModel') || Object.hasOwn(ignored.config, 'futureSwitch'), false);
  assert.deepEqual(readdirSync(f.dir), ['config.json']);
  process.env.TRANSLATOR_DISABLE = '1';
  const config = await runBridge({ operation: 'config', modes: { enabled: true, thinkingLevel: 'max', translatorModel: 'provider/model' } });
  assert.equal(config.inputLocked, true);
  assert.equal(config.config.enabled, false);
  assert.equal(config.config.thinkingLevel, 'max');
});

for (const operation of ['input', 'output']) test(`cancelling the Pi ${operation} backend ignores a late successful completion`, async (t) => {
  const f = setup(t, { claudeBackend: 'pi', outputEnabled: true });
  const controller = new AbortController();
  let release;
  const late = new Promise((resolve) => { release = resolve; });
  const run = runBridge({ ...input, operation, text: operation === 'input' ? input.text : 'Read `src.ts`.' }, {
    signal: controller.signal, complete: () => { controller.abort(); return late; },
  });
  assert.equal((await run).status, 'cancelled');
  release({ stopReason: 'stop', content: [{ type: 'text', text: 'Late reply' }] });
  assert.equal(existsSync(f.cache), false);
  assert.equal(readRecords(f.journal).at(-1).status, 'cancelled');
});

test("rows follow a conversation's lineage up to its root, nearest ancestor first, and survive unreadable files", async (t) => {
  const f = setup(t);
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(f.dir, "claude");
  t.after(() => { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; });
  const workspace = join(f.dir, "claude", "projects", "-work");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(join(f.dir, "claude-sessions"), { recursive: true });
  const journal = (id, rows) => writeFileSync(join(f.dir, "claude-sessions", `${id}.jsonl`), rows.flatMap(([row, translated]) =>
    [{ requestId: row, status: "translated", direction: "output", translated }, { requestId: row, linkedRow: row }]).map((r) => JSON.stringify(r)).join("\n") + "\n");
  const transcript = (id, rows) => writeFileSync(join(workspace, `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  journal("root", [["root-row", "根。"], ["shared-row", "旧的。"]]);
  journal("mid", [["shared-row", "新的。"]]);
  transcript("root", [{ type: "user", uuid: "root-row", sessionId: "root" }]);
  // A /branch of a /branch: each names only its own parent, on its own first row.
  transcript("mid", [{ type: "user", uuid: "m", sessionId: "mid", forkedFrom: { sessionId: "root", messageUuid: "root-row" } }]);
  transcript("leaf", [{ type: "user", uuid: "l", sessionId: "leaf", forkedFrom: { sessionId: "mid", messageUuid: "m" } }]);
  const leaf = await runBridge({ operation: "rows", sessionId: "leaf", parts: true });
  assert.equal(leaf.parent, "mid", "The nearest ancestor lends its settings");
  assert.deepEqual(leaf.rows.map((row) => [row.row, row.translated]), [["root-row", "根。"], ["shared-row", "新的。"]]);
  // A copy of a copy (the desktop app's Fork of a fork) names the copy it was made from.
  transcript("copy-2", [{ type: "user", uuid: "root-row", sessionId: "root" }, { type: "user", uuid: "c1", sessionId: "copy-1" },
    { type: "user", uuid: "c2", sessionId: "copy-2" }]);
  assert.equal((await runBridge({ operation: "rows", sessionId: "copy-2" })).parent, "copy-1");
  // An ancestor's journal that cannot be read lends nothing; the session's own rows still draw.
  rmSync(join(f.dir, "claude-sessions", "mid.jsonl"));
  mkdirSync(join(f.dir, "claude-sessions", "mid.jsonl"));
  journal("leaf", [["leaf-row", "叶。"]]);
  assert.deepEqual((await runBridge({ operation: "rows", sessionId: "leaf", parts: true })).rows.map((row) => row.row), ["root-row", "shared-row", "leaf-row"]);
  // A transcript that cannot be stat'ed leaves the other candidates of a fork.
  symlinkSync(join(f.dir, "nowhere"), join(workspace, "dangling.jsonl"));
  journal("root", [["root-row", "根。"]]);
  const fork = await runBridge({ operation: "rows", sessionId: "fork-1", fork: true, workspace: "-work", seen: ["root-row"], parts: true });
  assert.equal(fork.parent, "root");
});

test("recall carries only the pairs that map a stored English back to its original", async (t) => {
  setup(t);
  const done = await finish(await runBridge(input));
  const [pair] = (await runBridge({ operation: "rows", sessionId: "other" })).recall;
  assert.deepEqual(pair, { original: input.text, translated: done.data.translated, submitted: done.text });
});

// A worker process of the real bridge, and the first line it writes.
function bridgeProcess(input, env) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../claude-code/bridge.mjs", import.meta.url))], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "ignore"] });
  child.stdin.end(JSON.stringify(input));
  let out = "";
  child.line = new Promise((resolve) => child.stdout.on("data", (chunk) => { out += chunk; if (out.includes("\n")) resolve(JSON.parse(out.split("\n")[0])); }));
  child.ended = new Promise((resolve) => child.on("exit", resolve));
  return child;
}

test("an answer's lease: a second copy waits while the first lives, and skips the answer once it is translated", { timeout: 20000 }, async (t) => {
  setup(t, { outputEnabled: true });
  const temp = mkdtempSync(join(tmpdir(), "translator-lease-test-"));
  const old = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  t.after(() => { if (old === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = old; rmSync(temp, { recursive: true, force: true }); });
  const lease = { operation: "lease", sessionId: "session-a", lease: "turn-1:0" };
  const first = bridgeProcess(lease, { TMPDIR: temp });
  assert.deepEqual(await first.line, { status: "held" });
  const second = bridgeProcess(lease, { TMPDIR: temp });
  let waited = true;
  void second.line.then(() => { waited = false; });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(waited, true, "Waits while the first copy lives");
  first.kill("SIGTERM"); // That copy released it, or unloaded.
  assert.deepEqual(await second.line, { status: "held" });
  second.kill("SIGTERM");
  await second.ended;
  // The copy that held it translated the answer: a later copy is told so.
  const done = await runBridge({ operation: "output", sessionId: "session-a", turnId: "turn-1", lease: "turn-1:0", text: "Read the guide.", modes: {} },
    { complete: async () => ({ stopReason: "stop", content: [{ type: "text", text: "阅读指南。" }] }) });
  assert.equal(done.status, "translated");
  const third = bridgeProcess(lease, { TMPDIR: temp });
  assert.deepEqual(await third.line, { status: "done" });
  await third.ended;
});

test("Claude Code's history file gets the original for each line an earlier release saved in English", async (t) => {
  const f = setup(t);
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(f.dir, "claude");
  t.after(() => { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; });
  const done = await finish(await runBridge(input));
  const at = Date.parse(done.data.completedAt);
  mkdirSync(join(f.dir, "claude"), { recursive: true });
  const line = (display, sessionId, timestamp) => JSON.stringify({ display, pastedContents: {}, timestamp, project: "/work", sessionId });
  const lines = [line(done.text, "session-a", at + 1000), line(done.text, "session-b", at + 1000), line(done.text, "session-a", at + 7_200_000),
    "not json", line("Typed in English", "session-a", at + 2000)];
  const path = join(f.dir, "claude", "history.jsonl");
  writeFileSync(path, lines.join("\n") + "\n");
  mkdirSync(`${path}.lock`); // Claude Code is appending under its lock.
  const pass = runBridge({ operation: "history" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(readFileSync(path, "utf8"), lines.join("\n") + "\n", "Not replaced while Claude Code holds the lock");
  rmdirSync(`${path}.lock`);
  assert.deepEqual(await pass, { status: "history", restored: 1 });
  assert.equal(existsSync(`${path}.lock`), false, "Its own lock is released");
  assert.deepEqual(readdirSync(join(f.dir, "claude")), ["history.jsonl"], "No copy is left behind");
  const after = readFileSync(path, "utf8").split("\n");
  assert.equal(JSON.parse(after[0]).display, input.text, "Saved by the session that translated it, at that time");
  assert.deepEqual(after.slice(1), [...lines.slice(1), ""], "Every other line is kept byte for byte");
  assert.deepEqual(await runBridge({ operation: "history" }), { status: "history", restored: 0 }, "A line is read once");
  process.env.TRANSLATOR_NO_PERSIST = "1";
  assert.deepEqual(await runBridge({ operation: "history" }), { status: "history", restored: 0 });
});
