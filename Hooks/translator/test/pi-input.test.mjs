import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createInputHandler, ENTRY_TYPE, QUEUE_KEY } from "../pi/input.mjs";
import { translationModel, translationReasoning } from "../pi/model.mjs";
import { ENGLISH_ARTIFACT_PROMPT } from "./fixtures/language-gates.mjs";

const dir = mkdtempSync(join(tmpdir(), "translator-pi-test-"));
process.env.TRANSLATOR_CONFIG = join(dir, "config.json");
delete process.env.TRANSLATOR_DISABLE;
after(() => rmSync(dir, { recursive: true, force: true }));

function harness({ failure = false, mode = "tui" } = {}) {
  const entries = [], notifications = [], statuses = [], calls = [], branch = [], timeline = [];
  const h = { queued: true };
  const ctx = {
    model: { provider: "test", id: "translator", reasoning: true },
    mode, hasUI: true,
    sessionManager: {
      getSessionFile: () => undefined,
      getSessionId: () => "unit-test-session",
      getLeafId: () => branch.at(-1)?.id ?? null,
      getBranch: () => branch,
    },
    hasPendingMessages: () => h.queued,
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
  const pi = { appendEntry: (...args) => {
    entries.push(args);
    branch.push({ type: "custom", id: `card-${entries.length}`, customType: args[0], data: args[1] });
    timeline.push("card");
  } };
  Object.assign(h, { ctx, pi, handler: createInputHandler(pi), entries, notifications, statuses, calls, branch, timeline });
  h.deliver = (result, { message = { role: "user", content: [{ type: "text", text: result.text }, ...(result.images || [])], timestamp: Date.now() }, flush = true } = {}) => {
    h.handler.messageStart({ message }, ctx);
    timeline.push("user"); // Pi draws the user row after the extension's start hook.
    h.handler.messageEnd({ message }, ctx);
    branch.push({ type: "message", id: `user-${branch.length}`, message }); // Then persists after message_end.
    if (flush) h.handler.flush(ctx);
    return message;
  };
  return h;
}

test("Pi literal-only Han bypasses before config, history, trace and model work", async () => {
  const never = () => assert.fail("A literal-only input must not read config or write a trace");
  const handle = createInputHandler({ appendEntry: never }, { getConfig: never });
  for (const text of ["Read 报告.md", "Read src/组件.ts", "Read [guide](./资料/说明.md)", '`echo 中文`', '```js\nconst label = "中文";\n```', ENGLISH_ARTIFACT_PROMPT,
    "报告.md", "src/组件.ts", String.raw`C:\资料\报告.docx`, "用户表_v2 LABEL=中文"]) {
    assert.deepEqual(await handle({ text, source: "interactive" }, {}), { action: "continue" }, text);
  }
});

test("Pi replaces the prompt, preserves images, and appends its card only after the delivered user row", async () => {
  const h = harness();
  const images = [{ type: "image", data: "test", mimeType: "image/png" }];
  const result = await h.handler({ text: "请检查", source: "interactive", images }, h.ctx);
  assert.deepEqual(result, { action: "transform", text: "Please check.", images });
  assert.equal(h.entries.length, 0);
  assert.equal(h.notifications.length, 0);
  h.deliver(result);
  assert.deepEqual(h.timeline, ["user", "card"]);
  assert.equal(h.entries.length, 1);
  assert.equal(h.entries[0][1].userMessageId, h.branch[0].id);
  assert.ok(h.entries[0][1].deliveredAt);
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

test("Pi input masks bare filenames and paths in one call without rechecking residual Chinese", async () => {
  const h = harness();
  const literals = ["报告.md", "src/组件.ts", String.raw`C:\资料\说明.md`, "用户表_v2", "LABEL=中文"];
  const text = `请检查 ${literals.join(" ")} 报告.md`;
  h.ctx.modelRegistry.streamSimple = (_model, context) => {
    h.calls.push(context);
    const masked = context.messages[0].content[0].text;
    for (const literal of literals) assert.equal(masked.includes(literal), false);
    return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: masked.replace("请检查", "Please 检查") }] }) };
  };
  const result = await h.handler({ text, source: "interactive" }, h.ctx);
  assert.equal(result.action, "transform");
  assert.equal(result.text, text.replace("请检查", "Please 检查"));
  h.deliver(result);
  assert.equal(h.entries[0][1].translated, result.text);
  assert.equal(h.calls.length, 1, "The finished reply is not sent for repair");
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
  const result = await h.handler({ text: "请检查", source: "rpc" }, h.ctx);
  assert.equal(h.notifications.length, 0, "No success notification at translation completion");
  h.deliver(result);
  assert.match(h.notifications[0][0], /Original prompt:\n请检查/);
  assert.match(h.notifications[0][0], /English translation:\nPlease check/);
});

test("steering and follow-up input are translated, not bypassed, and keep their card", async () => {
  for (const streamingBehavior of ["steer", "followUp"]) {
    const h = harness();
    const result = await h.handler({ text: "请检查", source: "interactive", streamingBehavior }, h.ctx);
    assert.equal(result.action, "transform");
    assert.equal(h.entries.length, 0, "No original while translated input waits in either queue");
    h.handler.messageStart({ message: { role: "toolResult", content: [] } }, h.ctx);
    assert.equal(h.entries.length, 0, "Tool chatter cannot publish queued originals");
    h.deliver(result);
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
    h.deliver(await h.handler({ text: "请检查", source: "interactive" }, h.ctx));
    h.ctx.model = { provider: "openai", id: "gpt-6-astra", reasoning: true, thinkingLevelMap: { xhigh: "xhigh", max: "max" } };
    h.deliver(await h.handler({ text: "请检查", source: "interactive" }, h.ctx));
    h.ctx.model = { provider: "local", id: "plain" };
    h.deliver(await h.handler({ text: "请检查", source: "interactive" }, h.ctx));
    assert.deepEqual(h.calls.map((c) => [`${c.model.provider}/${c.model.id}`, c.options.reasoning]),
      [["test/translator", "high"], ["openai/gpt-6-astra", "high"], ["local/plain", undefined]]);
    assert.deepEqual(h.entries.map(([, data]) => data.thinkingLevel), ["high", "high", "off"]);
  } finally {
    rmSync(process.env.TRANSLATOR_CONFIG);
  }
});

test("after a refusal Pi asks the newest model of another family from the same provider", () => {
  const ctx = (id, available) => ({ model: { provider: "p", id }, modelRegistry: { getAvailable: () => available.map((m) => ({ provider: "p", id: m })) } });
  const pick = (id, available) => translationModel(ctx(id, available), {}, true).id;
  assert.equal(pick("claude-opus-5-5", ["claude-sonnet-4-20250514", "claude-sonnet-4-5-20250929", "claude-3-7-sonnet-20250219"]), "claude-sonnet-4-5-20250929");
  assert.equal(pick("claude-opus-5-5", ["claude-sonnet-4-5-20250929", "claude-sonnet-4-6"]), "claude-sonnet-4-6");
  assert.equal(pick("claude-sonnet-4-6", ["claude-3-5-haiku-20241022", "claude-haiku-4-5-20251001", "claude-sonnet-5-5"]), "claude-haiku-4-5-20251001");
  assert.throws(() => pick("claude-opus-5-5", ["claude-opus-4-1"]), /no sonnet model of p is available/);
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

test("display persistence failure after delivery cannot undo submission or claim the prompt was not sent", async () => {
  const h = harness();
  h.handler = createInputHandler({ appendEntry: () => { throw new Error("Session closed"); } });
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "transform");
  h.deliver(result);
  assert.match(h.notifications.at(-1)[0], /Prompt sent; original display unavailable/);
  assert.equal(h.entries.length, 0);
});

test("trace storage failure blocks before making a translation or main request", async () => {
  const h = harness();
  const path = join(dir, "trace-storage-test");
  writeFileSync(path, "Not a directory");
  h.ctx.sessionManager.getSessionFile = () => join(path, "session.jsonl");
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "handled");
  assert.equal(h.calls.length, 0);
  assert.match(h.notifications[0][0], /^Prompt NOT sent: translation failed \(ENOTDIR: not a directory/, "The failure names its cause");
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
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.deepEqual(result, { action: "transform", text: "Please check.", images: undefined });
  assert.equal(h.entries.length, 0);
  h.deliver(result);
  assert.equal(h.entries.length, 1);
});

test("delivery is staged at message_end and published before the next row, never inside either user hook", async () => {
  const h = harness();
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  const message = { role: "user", content: result.text, timestamp: Date.now() };
  h.handler.messageStart({ message }, h.ctx);
  assert.equal(h.entries.length, 0);
  h.timeline.push("user");
  h.handler.messageEnd({ message }, h.ctx);
  assert.equal(h.entries.length, 0, "The host has not persisted message_end yet");
  h.branch.push({ type: "message", id: "actual-user", message });
  h.handler.messageStart({ message: { role: "assistant" } }, h.ctx);
  h.timeline.push("assistant");
  assert.deepEqual(h.timeline, ["user", "card", "assistant"]);
  assert.equal(h.entries[0][1].userMessageId, "actual-user");
  h.handler.messageEnd({ message }, h.ctx);
  h.handler.flush(h.ctx);
  assert.equal(h.entries.length, 1, "A repeated end event cannot publish twice");
});

test("identical retransmitted prompts get one card per delivered occurrence, including cache hits and duplicate events", async () => {
  const h = harness();
  const first = await h.handler({ text: "请检查", source: "interactive", streamingBehavior: "steer" }, h.ctx);
  const second = await h.handler({ text: "请检查", source: "interactive", streamingBehavior: "steer" }, h.ctx);
  assert.equal(h.entries.length, 0);
  assert.equal(h.calls.length, 1, "Cache is ready before either queued prompt is delivered");
  const message = h.deliver(first);
  h.handler.messageStart({ message }, h.ctx);
  h.handler.messageEnd({ message }, h.ctx);
  h.handler.flush(h.ctx);
  assert.equal(h.entries.length, 1);
  h.deliver(second);
  assert.equal(h.entries.length, 2);
  assert.notEqual(h.entries[0][1].requestId, h.entries[1][1].requestId);
  assert.notEqual(h.entries[0][1].userMessageId, h.entries[1][1].userMessageId);
  assert.equal(h.entries[1][1].reused, true);
});

test("different originals with indistinguishable queued translations are omitted rather than guessed", async () => {
  const h = harness();
  const first = await h.handler({ text: "请检查甲", source: "interactive", streamingBehavior: "followUp" }, h.ctx);
  const second = await h.handler({ text: "请检查乙", source: "interactive", streamingBehavior: "steer" }, h.ctx);
  h.deliver(second); // Steering may overtake a follow-up; FIFO text matching is unsafe.
  h.deliver(first);
  assert.equal(h.entries.length, 0);
  assert.equal(h.notifications.length, 0);
});

// Pi re-encodes every delivered image, so only the text and the number of images
// tell two prompts apart.
test("prompts told apart only by image bytes are omitted; changed text or image count never steals a card", async () => {
  const h = harness();
  const image = (data) => [{ type: "image", mimeType: "image/png", data }];
  const first = await h.handler({ text: "请检查甲", source: "interactive", images: image("A") }, h.ctx);
  const second = await h.handler({ text: "请检查乙", source: "interactive", images: image("B") }, h.ctx);
  h.deliver({ ...first, text: `${first.text} Extra` });
  h.deliver({ ...first, images: [] });
  assert.equal(h.entries.length, 0);
  h.deliver(second);
  h.deliver(first);
  assert.equal(h.entries.length, 0, "Different originals with the same English and image count are omitted rather than guessed");
});

test("a row whose images Pi re-encoded, noted or omitted still gets its original", async () => {
  const h = harness();
  const images = [{ type: "image", mimeType: "image/png", data: "A" }, { type: "image", mimeType: "image/bmp", data: "B" }];
  const result = await h.handler({ text: "请检查", source: "interactive", images }, h.ctx);
  const notes = "[Image: original 4000x3000, displayed at 2000x1500. Multiply coordinates by 2.00 to map to original image.]\n" +
    "[Image omitted: could not be converted to a supported inline image format.]";
  h.deliver(result, { message: { role: "user", timestamp: Date.now(), content: [
    { type: "text", text: `${result.text}\n\n${notes}` }, { type: "image", mimeType: "image/jpeg", data: "resized" }] } });
  assert.deepEqual(h.entries.map(([, data]) => data.original), ["请检查"]);
  assert.equal(h.entries[0][1].imageCount, 2);
});

test("lines that only resemble Pi's image notes never stand in for a missing image or other text", async () => {
  const h = harness();
  const result = await h.handler({ text: "请检查", source: "interactive", images: [{ type: "image", mimeType: "image/png", data: "A" }] }, h.ctx);
  const row = (text, images = []) => ({ message: { role: "user", timestamp: Date.now(), content: [{ type: "text", text }, ...images] } });
  h.deliver(result, row(`${result.text}\n\n[Image: original 10x10, displayed at 5x5. Multiply coordinates by 2.00 to map to original image.]`));
  h.deliver(result, row(`${result.text}\n\nAnd more.\n[Image omitted: could not be converted to a supported inline image format.]`));
  h.deliver(result, row(`${result.text}\n\n[Image omitted: could not be converted to a supported inline image format.]`, result.images));
  assert.equal(h.entries.length, 0);
  h.deliver(result);
  assert.equal(h.entries.length, 1);
});

for (const order of ["before", "after"]) test(`extension bypass ${order} a matching translation cannot inherit its original`, async () => {
  const h = harness();
  const bypass = () => h.handler({ text: "Please check.", source: "extension" }, h.ctx);
  if (order === "before") await bypass();
  const result = await h.handler({ text: "请检查", source: "interactive", streamingBehavior: "steer" }, h.ctx);
  if (order === "after") await bypass();
  h.deliver(result);
  h.deliver(result);
  assert.equal(h.entries.length, 0);
});

test("input disabled cannot attach an earlier original to a bypassed Chinese echo", async () => {
  const h = harness();
  h.ctx.modelRegistry.streamSimple = () => ({ result: async () => ({ stopReason: "stop", content: [{ type: "text", text: "请检查" }] }) });
  const result = await h.handler({ text: "请检查一下", source: "interactive" }, h.ctx);
  writeFileSync(process.env.TRANSLATOR_CONFIG, JSON.stringify({ enabled: false }));
  try {
    assert.deepEqual(await h.handler({ text: "请检查", source: "interactive" }, h.ctx), { action: "continue" });
    h.deliver(result);
    assert.equal(h.entries.length, 0);
  } finally { rmSync(process.env.TRANSLATOR_CONFIG); }
});

for (const boundary of ["invalidate", "dispose", "session", "branch", "settled", "cleared queue"]) {
  test(`${boundary} discards completed but undelivered input displays`, async () => {
    const h = harness();
    const result = await h.handler({ text: "请检查", source: "interactive", streamingBehavior: "steer" }, h.ctx);
    if (["invalidate", "dispose"].includes(boundary)) h.handler[boundary]();
    if (boundary === "session") h.ctx.sessionManager = { ...h.ctx.sessionManager };
    if (boundary === "branch") {
      h.deliver(result, { flush: false });
      h.branch.length = 0;
      h.handler.flush(h.ctx);
    } else {
      if (boundary === "settled") { h.queued = false; h.handler.settled({}, h.ctx); }
      if (boundary === "cleared queue") {
        h.queued = false;
        await h.handler({ text: "Please check.", source: "interactive" }, h.ctx);
      }
      h.deliver(result);
    }
    assert.equal(h.entries.length, 0);
    assert.equal(h.notifications.length, 0);
  });
}

test("a delayed flush never publishes an original out of transcript sequence", async () => {
  const h = harness();
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  h.deliver(result, { flush: false });
  h.branch.push({ type: "message", id: "later", message: { role: "assistant", content: [] } });
  h.handler.flush(h.ctx);
  assert.equal(h.entries.length, 0);
});

test("skill and template lines Pi expands, and runs another Pi started, go out as typed; other slash and '!' lines translate", async () => {
  const h = harness();
  h.pi.getCommands = () => [{ source: "skill", name: "skill:review" }, { source: "prompt", name: "模板" }, { source: "extension", name: "translator" }];
  for (const text of ["/skill:review 请检查", "/模板 中文参数"]) {
    assert.deepEqual(await h.handler({ text, source: "interactive" }, h.ctx), { action: "continue" }, text);
  }
  h.handler.nested = () => true;
  assert.deepEqual(await h.handler({ text: "请检查", source: "interactive" }, h.ctx), { action: "continue" });
  assert.equal(h.calls.length, 0);
  // Pi sends these to the model: a path, a typo, an unknown skill, a '!' line sent with Alt+Enter.
  h.handler.nested = undefined;
  for (const text of ["/tmp 下面有什么文件？", "/skill:fxier 请修复", "/translator 中文", "!请检查第三个问题"]) {
    const before = h.calls.length;
    await h.handler({ text, source: "interactive", streamingBehavior: "followUp" }, h.ctx);
    assert.equal(h.calls.length, before + 1, `${text} is translated`);
  }
});

test("Esc or Alt+Up puts a translated queued prompt back in the editor as its original, and the queue line clears", async () => {
  const h = harness();
  const widgets = [];
  let editor = "";
  Object.assign(h.ctx.ui, { setWidget: (...args) => widgets.push(args), getEditorText: () => editor, setEditorText: (text) => { editor = text; } });
  await h.handler({ text: "请检查", source: "interactive", streamingBehavior: "steer" }, h.ctx);
  h.queued = false; // Pi emptied its queue into the editor, as the English it held.
  editor = "Please check.\n\n请再看一下";
  h.handler.afterKey(h.ctx);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(editor, "请检查\n\n请再看一下");
  assert.deepEqual(widgets.at(-1).slice(0, 2), [QUEUE_KEY, undefined]);
});

test("a prompt translated for Pi's queue shows its original above the editor until it is delivered", async () => {
  const h = harness();
  const widgets = [];
  h.ctx.ui.setWidget = (...args) => widgets.push(args);
  const result = await h.handler({ text: "请检查\n第二行", source: "interactive", streamingBehavior: "steer" }, h.ctx);
  assert.equal(widgets.length, 1);
  assert.equal(widgets[0][0], QUEUE_KEY);
  assert.deepEqual(widgets[0][1], ["Translator · Input · original · display only: 请检查"]);
  assert.deepEqual(widgets[0][2], { placement: "aboveEditor" });
  h.deliver(result);
  assert.deepEqual(widgets.at(-1).slice(0, 2), [QUEUE_KEY, undefined], "Delivered: its card follows the row instead");
  // An idle prompt never waits in a queue.
  const idle = harness();
  idle.ctx.ui.setWidget = (...args) => widgets.push(args);
  const before = widgets.length;
  await idle.handler({ text: "请检查", source: "interactive" }, idle.ctx);
  assert.equal(widgets.length, before);
});

test("a run that stops while a queued prompt is translated gives the prompt back to the TUI editor", async () => {
  const h = harness();
  const controller = new AbortController(), started = Promise.withResolvers();
  let editor = "draft typed meanwhile";
  Object.assign(h.ctx.ui, { getEditorText: () => editor, setEditorText: (text) => { editor = text; } });
  h.ctx.signal = controller.signal;
  h.ctx.modelRegistry.streamSimple = (_model, _context, options) => {
    started.resolve();
    return { result: () => new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason))) };
  };
  const pending = h.handler({ text: "请检查", source: "interactive", streamingBehavior: "followUp" }, h.ctx);
  await started.promise;
  controller.abort();
  assert.deepEqual(await pending, { action: "handled" });
  assert.equal(editor, "draft typed meanwhile\n\n请检查");
  assert.match(h.notifications.at(-1)[0], /the run stopped while it was being translated; it is back in the editor/);
  // Ctrl+Alt+C cancels without giving anything back: the person chose to drop it.
  const own = harness();
  let edited = false;
  Object.assign(own.ctx.ui, { getEditorText: () => "", setEditorText: () => { edited = true; } });
  own.ctx.signal = new AbortController().signal;
  const ownStarted = Promise.withResolvers();
  own.ctx.modelRegistry.streamSimple = (_model, _context, options) => {
    ownStarted.resolve();
    return { result: () => new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason))) };
  };
  const cancelled = own.handler({ text: "请检查", source: "interactive" }, own.ctx);
  await ownStarted.promise;
  own.handler.cancel();
  assert.deepEqual(await cancelled, { action: "handled" });
  assert.equal(edited, false);
});
