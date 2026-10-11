import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createInputHandler, ENTRY_TYPE } from "../pi/input.mjs";
import { translationReasoning } from "../pi/model.mjs";
import { ENGLISH_ARTIFACT_PROMPT } from "./fixtures/language-gates.mjs";

const dir = mkdtempSync(join(tmpdir(), "translator-pi-test-"));
process.env.TRANSLATOR_CONFIG = join(dir, "config.json");
delete process.env.TRANSLATOR_DISABLE;
after(() => rmSync(dir, { recursive: true, force: true }));

function harness({ failure = false, mode = "tui" } = {}) {
  const entries = [], notifications = [], statuses = [], calls = [];
  const ctx = {
    model: { provider: "test", id: "translator", reasoning: true },
    mode, hasUI: true,
    sessionManager: {
      getSessionFile: () => undefined,
      getSessionId: () => "unit-test-session",
      getLeafId: () => null,
    },
    ui: {
      notify: (...args) => notifications.push(args),
      setStatus: (...args) => statuses.push(args),
    },
    modelRegistry: {
      find: (provider, id) => ({ provider, id }),
      streamSimple: (model, context, options) => {
        calls.push({ model, context, options });
        return { result: async () => {
          if (failure) throw new Error("test failure");
          return { stopReason: "stop", content: [{ type: "text", text: "Please check." }] };
        } };
      },
    },
  };
  const handler = createInputHandler({ appendEntry: (...args) => entries.push(args) });
  return { ctx, handler, entries, notifications, statuses, calls };
}

test("Pi literal-only Han bypasses before config, history, trace and model work", async () => {
  const never = () => assert.fail("A literal-only input must not read config or write a trace");
  const handle = createInputHandler({ appendEntry: never }, { getConfig: never });
  for (const text of ["Read 报告.md", "Read src/组件.ts", "Read [guide](./资料/说明.md)", '`echo 中文`', '```js\nconst label = "中文";\n```', ENGLISH_ARTIFACT_PROMPT]) {
    assert.deepEqual(await handle({ text, source: "interactive" }, {}), { action: "continue" });
  }
});

test("Pi replaces the prompt, preserves images, and appends a display-only card", async () => {
  const h = harness();
  const images = [{ type: "image", data: "test", mimeType: "image/png" }];
  const result = await h.handler({ text: "请检查", source: "interactive", images }, h.ctx);
  assert.deepEqual(result, { action: "transform", text: "Please check.", images });
  assert.equal(h.entries.length, 1);
  assert.equal(h.entries[0][0], ENTRY_TYPE);
  assert.equal(h.entries[0][1].original, "请检查");
  assert.equal(h.entries[0][1].translated, "Please check.");
  assert.equal(h.entries[0][1].status, "translated");
  assert.equal(h.entries[0][1].imageCount, 1);
  assert.ok(h.entries[0][1].requestId);
  assert.ok(h.entries[0][1].receivedAt);
  assert.ok(h.entries[0][1].completedAt);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].context.tools, undefined);
  assert.equal(h.calls[0].options.reasoning, "medium", "Translation thinks at medium, not the session level");
  assert.match(h.statuses[0][1], /Ctrl\+Alt\+C/);
  assert.doesNotMatch(h.statuses[0][1], /translate-cancel/);
  assert.equal(h.entries[0][1].model, "test/translator");
  assert.equal(h.entries[0][1].thinkingLevel, "medium");
  assert.deepEqual(h.statuses.at(-1), [ENTRY_TYPE, undefined]);
});

test("no model call or UI card for English, commands, or extension messages", async () => {
  const h = harness();
  for (const event of [{ text: "English", source: "interactive" }, { text: "/review code", source: "interactive" }, { text: "中文", source: "extension" }]) {
    assert.deepEqual(await h.handler(event, h.ctx), { action: "continue" });
  }
  assert.equal(h.calls.length, 0);
  assert.equal(h.entries.length, 0);
  assert.equal(h.statuses.length, 0);
});

test("provider failures warn and BLOCK the prompt; original is only UI metadata", async () => {
  const h = harness({ failure: true });
  assert.deepEqual(await h.handler({ text: "请检查", source: "interactive" }, h.ctx), { action: "handled" });
  assert.equal(h.entries.length, 1);
  assert.equal(h.entries[0][1].original, "请检查");
  assert.equal(h.entries[0][1].translated, undefined);
  assert.match(h.notifications[0][0], /NOT sent/);
  assert.equal(h.notifications[0][1], "warning");
  assert.deepEqual(h.statuses.at(-1), [ENTRY_TYPE, undefined]);
});

test("RPC users see both the original and translation without expanding anything", async () => {
  const h = harness({ mode: "rpc" });
  await h.handler({ text: "请检查", source: "rpc" }, h.ctx);
  assert.match(h.notifications[0][0], /Original prompt:\n请检查/);
  assert.match(h.notifications[0][0], /English translation:\nPlease check/);
});

test("steering and follow-up input are translated, not bypassed, and keep their card", async () => {
  for (const streamingBehavior of ["steer", "followUp"]) {
    const h = harness();
    const result = await h.handler({ text: "请检查", source: "interactive", streamingBehavior }, h.ctx);
    assert.equal(result.action, "transform");
    // A prompt typed while the agent works gets its card at once; its English follows on delivery.
    assert.equal(h.entries.length, 1);
    assert.equal(h.entries[0][0], ENTRY_TYPE);
    assert.equal(h.entries[0][1].original, "请检查");
    assert.equal(h.entries[0][1].translated, "Please check.");
    assert.equal(h.entries[0][1].streamingBehavior, streamingBehavior);
  }
});

test("model override comes from the shared config without changing the main model", async () => {
  writeFileSync(process.env.TRANSLATOR_CONFIG, JSON.stringify({ provider: "other", model: "fast" }));
  try {
    const h = harness();
    await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
    assert.deepEqual(h.calls[0].model, { provider: "other", id: "fast" });
    assert.equal(h.ctx.model.id, "translator");
  } finally {
    rmSync(process.env.TRANSLATOR_CONFIG);
  }
});

test("translation follows the current session model, including after a model switch", async () => {
  writeFileSync(process.env.TRANSLATOR_CONFIG, JSON.stringify({ cacheEnabled: false, thinkingLevel: "high" }));
  try {
    const h = harness();
    await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
    h.ctx.model = { provider: "openai", id: "gpt-6-astra", reasoning: true, thinkingLevelMap: { xhigh: "xhigh", max: "max" } };
    await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
    h.ctx.model = { provider: "local", id: "plain" };
    await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
    assert.deepEqual(h.calls.map((c) => [`${c.model.provider}/${c.model.id}`, c.options.reasoning]),
      [["test/translator", "high"], ["openai/gpt-6-astra", "high"], ["local/plain", undefined]]);
    assert.deepEqual(h.entries.map(([, data]) => data.thinkingLevel), ["high", "high", "off"]);
  } finally {
    rmSync(process.env.TRANSLATOR_CONFIG);
  }
});

test("thinking level is clamped to the model's supported levels like Pi's own", () => {
  const model = (thinkingLevelMap) => ({ reasoning: true, thinkingLevelMap });
  assert.equal(translationReasoning({ reasoning: false }, "medium"), undefined);
  assert.equal(translationReasoning(model(undefined), "medium"), "medium");
  assert.equal(translationReasoning(model(undefined), "max"), "high", "max/xhigh need an explicit mapping");
  assert.equal(translationReasoning(model({ max: "max" }), "max"), "max");
  assert.equal(translationReasoning(model({ xhigh: "xhigh" }), "max"), "xhigh");
  assert.equal(translationReasoning(model({ medium: null }), "medium"), "high", "Nearest supported level above first");
  assert.equal(translationReasoning(model({ medium: null, high: null }), "medium"), "low", "Then the nearest below");
  assert.equal(translationReasoning(model({ minimal: null, low: null, medium: null, high: null }), "low"), undefined, "Only off left: no reasoning option");
});

test("an already-aborted host turn signal blocks input (not proof of SDK abort during preprocessing)", async () => {
  const h = harness();
  h.ctx.signal = AbortSignal.abort();
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "handled");
  assert.equal(h.calls.length, 0);
});

test("invalidated context getters, including hasUI in finally, cannot escape the handler", async () => {
  const h = harness();
  const started = Promise.withResolvers(), response = Promise.withResolvers();
  h.ctx.modelRegistry.streamSimple = () => {
    started.resolve();
    return { result: () => response.promise };
  };
  const pending = h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  await started.promise;
  for (const key of ["sessionManager", "hasUI", "ui", "mode"]) {
    Object.defineProperty(h.ctx, key, { get() { throw new Error("Context invalidated"); } });
  }
  response.resolve({ stopReason: "stop", content: [{ type: "text", text: "Please check." }] });
  assert.deepEqual(await pending, { action: "handled" });
  assert.deepEqual(h.entries, [], "No late save or fallback failure entry through an invalidated runtime");
});

test("changing session identity or ID blocks late translation metadata", async () => {
  for (const change of ["identity", "id"]) {
    const h = harness();
    const started = Promise.withResolvers(), response = Promise.withResolvers();
    h.ctx.modelRegistry.streamSimple = () => {
      started.resolve();
      return { result: () => response.promise };
    };
    const pending = h.handler({ text: "请检查", source: "interactive" }, h.ctx);
    await started.promise;
    if (change === "identity") h.ctx.sessionManager = { ...h.ctx.sessionManager };
    else h.ctx.sessionManager.getSessionId = () => "replacement-session";
    response.resolve({ stopReason: "stop", content: [{ type: "text", text: "Please check." }] });
    assert.deepEqual(await pending, { action: "handled" });
    assert.deepEqual(h.entries, []);
  }
});

test("owned cancellation blocks even a translator ignoring AbortSignal, without cancelling the next input", async () => {
  const h = harness();
  const started = Promise.withResolvers(), response = Promise.withResolvers();
  let signal;
  h.ctx.modelRegistry.streamSimple = (_model, _context, options) => {
    signal = options.signal;
    started.resolve();
    return { result: () => response.promise };
  };
  const pending = h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  await started.promise;
  assert.equal(h.handler.cancel(), 1);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await pending, { action: "handled" });
  assert.equal(h.entries.at(-1)[1].status, "cancelled");
  response.resolve({ stopReason: "stop", content: [{ type: "text", text: "Please check." }] });
  assert.deepEqual(await h.handler({ text: "English", source: "interactive" }, h.ctx), { action: "continue" });
  assert.equal(h.entries.length, 1, "Late provider success must not be saved");
  assert.equal(h.handler.cancel(), 0);
});

test("UI and runtime exceptions cannot trigger Pi's default fail-open behavior", async () => {
  const h = harness();
  h.ctx.ui.setStatus = () => { throw new Error("UI failure"); };
  h.ctx.ui.notify = () => { throw new Error("UI failure"); };
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "handled");
});

test("preview persistence failure blocks rather than leaking the original", async () => {
  const h = harness();
  const handler = createInputHandler({ appendEntry: () => { throw new Error("Session closed"); } });
  const result = await handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "handled");
});

test("trace storage failure blocks before making a translation or main request", async () => {
  const h = harness();
  const path = join(dir, "trace-storage-test");
  writeFileSync(path, "Not a directory");
  h.ctx.sessionManager.getSessionFile = () => join(path, "session.jsonl");
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "handled");
  assert.equal(h.calls.length, 0);
  assert.match(h.notifications[0][0], /trace or preview failed/);
});

test("tree navigation invalidates pending input without late entries and leaves the handler reusable", async () => {
  const h = harness();
  const started = Promise.withResolvers(), response = Promise.withResolvers();
  let signal;
  h.ctx.modelRegistry.streamSimple = (_model, _context, options) => {
    signal = options.signal;
    started.resolve();
    return { result: () => response.promise };
  };
  const pending = h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  await started.promise;
  h.handler.invalidate();
  assert.equal(signal.aborted, true);
  assert.deepEqual(await pending, { action: "handled" });
  response.resolve({ stopReason: "stop", content: [{ type: "text", text: "Please check." }] });
  assert.deepEqual(h.entries, []);
  assert.deepEqual(await h.handler({ text: "请检查", source: "interactive" }, h.ctx),
    { action: "transform", text: "Please check.", images: undefined });
  assert.equal(h.entries.length, 1);
});
