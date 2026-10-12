import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULTS, translateOutput } from "../shared/core.mjs";
import { createOutputHandler } from "../pi/output.mjs";
import { CHINESE_ARTIFACT_ANSWER, CHINESE_STORAGE_ANSWER } from "./fixtures/language-gates.mjs";

const answer = { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "SECRET 中文思考" }, { type: "text", text: "Public final answer." }] };
function harness(config = {}) {
  const calls = [], entries = [], notices = [], statuses = [];
  const ctx = {
    mode: "rpc", hasUI: true, model: { provider: "host", id: "main", reasoning: true },
    ui: { notify: (...args) => notices.push(args), setStatus: (...args) => statuses.push(args) },
    sessionManager: { getSessionId: () => "session", getSessionFile: () => undefined, getLeafId: () => "leaf", getBranch: () => entries },
    modelRegistry: {
      find: (provider, id) => ({ provider, id }),
      streamSimple: (model, context, options) => {
        calls.push({ model, context, options });
        return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: "公开回答译文。" }] }) };
      },
    },
  };
  const pi = { appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }) };
  const handle = createOutputHandler(pi, { getConfig: () => ({ ...DEFAULTS, outputEnabled: true, ...config }) });
  const event = { outcome: "completed", message: structuredClone(answer), messageEntryId: "message-1" };
  return { ctx, pi, handle, event, calls, entries, notices, statuses };
}

test("Pi output ignores unfinished/tool/non-assistant/empty answers and disabled output", async () => {
  const h = harness();
  for (const event of [
    { ...h.event, outcome: "aborted" }, { ...h.event, message: { ...answer, role: "user" } },
    ...["length", "error", "toolUse"].map((stopReason) => ({ ...h.event, message: { ...answer, stopReason } })),
    { ...h.event, message: { ...answer, content: [{ type: "text", text: "\n" }] } },
    { ...h.event, message: { ...answer, content: [...answer.content, { type: "toolCall" }] } },
  ]) await h.handle(event, h.ctx);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.entries, []);
  const off = harness({ outputEnabled: false });
  await off.handle(off.event, off.ctx);
  assert.deepEqual(off.calls, []);
});

test("entirely Chinese Pi output skips before config, history, model, trace and UI work", async () => {
  const h = harness();
  const never = () => assert.fail("A language bypass must not read config or session history");
  h.handle = createOutputHandler(h.pi, { getConfig: never });
  h.ctx.sessionManager.getBranch = never;
  for (const text of ["已经是中文。", "已完成，PR #3 已合并。", "已读取 `src/组件.ts`.", "汉字扩展：\u{20000}", CHINESE_ARTIFACT_ANSWER, CHINESE_STORAGE_ANSWER]) {
    const event = { ...h.event, message: { ...answer, content: [
      { type: "text", text }, { type: "text", text: "最后一行也是中文，见 `README.md`。" },
    ] } };
    const before = structuredClone(event);
    await h.handle(event, h.ctx);
    await h.handle(event, h.ctx);
    assert.deepEqual(event, before);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.entries, []);
  assert.deepEqual(h.notices, []);
  assert.deepEqual(h.statuses, []);
});

test("Pi literal-only output bypasses config, model, storage and UI in zero calls", async () => {
  const h = harness();
  const never = () => assert.fail("Literal-only output must not touch runtime state");
  h.handle = createOutputHandler(h.pi, { getConfig: never });
  h.ctx.sessionManager.getBranch = never;
  for (const text of ["报告.md", "src/组件.ts", "用户表_v2 LABEL=中文", String.raw`C:\资料\报告.docx`]) {
    const event = { ...h.event, message: { ...answer, content: [{ type: "text", text }] } };
    await h.handle(event, h.ctx);
    assert.equal(event.message.content[0].text, text);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.entries, []);
  assert.deepEqual(h.notices, []);
  assert.deepEqual(h.statuses, []);
});

test("Pi output with one English row is mixed, so it is translated without mutating the answer", async () => {
  const h = harness();
  h.event.message.content = [{ type: "text", text: "已经是中文。" }, { type: "text", text: "Final English row." }];
  const before = structuredClone(h.event);
  await h.handle(h.event, h.ctx);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.event, before, "The answer itself is never changed");
  assert.equal(h.entries.at(-1).data.translated, "公开回答译文。");
});

test("Pi English output with Chinese resources translates only prose without mutating the answer", async () => {
  const h = harness();
  const text = 'Read 报告.md and [guide](./资料/说明.md "中文标题") and `echo 中文`.';
  h.event.message.content = [{ type: "text", text }];
  const translated = (value) => value.replace("Read", "读取").replaceAll(" and ", " 和 ").replace("guide", "指南");
  h.ctx.modelRegistry.streamSimple = (_model, context) => {
    h.calls.push(context);
    const masked = context.messages[0].content[0].text;
    // The destination, code and recognized bare Chinese filename all stay local.
    assert.equal(masked.includes("./资料/说明.md"), false);
    assert.equal(masked.includes("echo 中文"), false);
    assert.equal(masked.includes("报告.md"), false);
    return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: translated(masked) }] }) };
  };
  await h.handle(h.event, h.ctx);
  assert.equal(h.calls.length, 1);
  assert.equal(h.event.message.content[0].text, text);
  assert.equal(h.entries[0].data.translated, translated(text));
});

test("Pi output override/usage/preview does not leak thinking or replace the answer", async () => {
  const h = harness({ provider: "translation", model: "fast" });
  await h.handle(h.event, h.ctx);
  assert.deepEqual(h.calls[0].model, { provider: "translation", id: "fast" });
  assert.equal(h.ctx.model.id, "main");
  assert.ok(!JSON.stringify(h.calls).includes("SECRET"));
  assert.deepEqual(h.event.message, answer);
  assert.equal(h.calls[0].options.cacheRetention, "none");
  assert.equal(h.calls[0].options.maxRetries, 0);
  assert.match(h.notices[0][0], /not sent to model/);
  assert.equal(h.entries[0].data.original, "Public final answer.");
  assert.equal(h.entries[0].data.translated, "公开回答译文。");
  assert.deepEqual(h.statuses.at(-1), ["output-translation", undefined]);
});

test("Pi output translates a long answer in parts, records it once and clears its status", async () => {
  const h = harness();
  const text = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} explains the reason and the result.`).join("\n\n");
  h.event.message.content = [{ type: "text", text }];
  h.ctx.modelRegistry.streamSimple = (model, context, options) => {
    h.calls.push({ model, context, options });
    const translated = context.messages[0].content[0].text.replaceAll("Paragraph", "段落");
    return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: translated }] }) };
  };
  await h.handle(h.event, h.ctx);
  assert.ok(h.calls.length > 1);
  assert.equal(new Set(h.calls.map((call) => call.options.sessionId)).size, h.calls.length, "Each part is an isolated request");
  assert.deepEqual(h.entries.map((entry) => entry.data.status), ["translated"]);
  assert.equal(h.entries[0].data.translated, text.replaceAll("Paragraph", "段落"));
  assert.equal(h.entries[0].data.model, "host/main");
  assert.deepEqual(h.event.message.content, [{ type: "text", text }]);
  assert.deepEqual(h.statuses.at(-1), ["output-translation", undefined]);
});

test("Pi output accepts finished English in one call and clears its status without a language recheck", async () => {
  const h = harness();
  let calls = 0;
  h.ctx.modelRegistry.streamSimple = () => {
    calls++;
    return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: "Still English." }] }) };
  };
  await h.handle(h.event, h.ctx);
  assert.equal(calls, 1);
  assert.equal(h.entries[0].data.status, "translated");
  assert.equal(h.entries[0].data.translated, "Still English.");
  assert.deepEqual(h.statuses.at(-1), ["output-translation", undefined]);
  await h.handle(h.event, h.ctx);
  assert.equal(calls, 1, "Delivery deduplication does not semantically reconsider the completed translation");
  await h.handle({ ...h.event, messageEntryId: "message-2" }, h.ctx);
  assert.equal(calls, 2, "A different message gets exactly one new call");
  assert.deepEqual(h.statuses.at(-1), ["output-translation", undefined]);
});

test("Pi output deduplicates per message on the active branch, not other messages or abandoned branches", async () => {
  const h = harness();
  await h.handle(h.event, h.ctx);
  assert.equal(h.calls[0].model.id, "main", "The session's current model translates output");
  assert.equal(h.calls[0].options.reasoning, "medium");
  assert.equal(h.entries[0].data.model, "host/main");
  assert.equal(h.entries[0].data.thinkingLevel, "medium");
  await h.handle(h.event, h.ctx);
  assert.equal(h.calls.length, 1);
  await h.handle({ ...h.event, messageEntryId: "message-2" }, h.ctx);
  assert.equal(h.calls.length, 2);
  h.ctx.sessionManager.getBranch = () => [];
  await h.handle(h.event, h.ctx);
  assert.equal(h.calls.length, 3);
});

for (const failure of ["provider", "model", "journal", "preview", "config", "session-change"]) {
  test(`Pi output ${failure} failure never changes the completed main answer`, async () => {
    const h = harness();
    if (failure === "provider") h.ctx.modelRegistry.streamSimple = () => { throw new Error("offline"); };
    if (failure === "model") h.ctx.model = undefined;
    if (failure === "journal") h.pi.appendEntry = () => { throw new Error("disk failure"); };
    if (failure === "preview") { h.ctx.ui.notify = () => { throw new Error("UI gone"); }; h.ctx.ui.setStatus = () => { throw new Error("UI gone"); }; }
    if (failure === "config") h.handle = createOutputHandler(h.pi, { getConfig: () => { throw new Error("bad config"); } });
    if (failure === "session-change") {
      const stream = h.ctx.modelRegistry.streamSimple;
      h.ctx.modelRegistry.streamSimple = (...args) => { h.ctx.sessionManager.getSessionId = () => "other"; return stream(...args); };
    }
    await assert.doesNotReject(h.handle(h.event, h.ctx));
    assert.deepEqual(h.event.message, answer);
    assert.ok(!h.entries.some((e) => e.data.status === "translated"));
  });
}

test("output timeout and active cancellation are bounded even for a provider ignoring its signal", async () => {
  let signal;
  const complete = (_ctx, opts) => { signal = opts.signal; return new Promise(() => {}); };
  const timed = await translateOutput("English", { config: { ...DEFAULTS, outputEnabled: true, timeoutMs: 10 }, complete });
  assert.equal(timed.status, "failed");
  assert.match(timed.error, /timed out/);
  assert.equal(signal.aborted, true);
  const controller = new AbortController();
  const pending = translateOutput("English", { config: { ...DEFAULTS, outputEnabled: true }, signal: controller.signal, complete });
  controller.abort();
  assert.equal((await pending).status, "cancelled");
});

test("Pi owned output cancellation discards a provider's late result and leaves later translations usable", async () => {
  const h = harness();
  const started = Promise.withResolvers(), response = Promise.withResolvers();
  let signal;
  h.ctx.modelRegistry.streamSimple = (_model, _context, options) => {
    signal = options.signal;
    started.resolve();
    return { result: () => response.promise };
  };
  const pending = h.handle(h.event, h.ctx);
  await started.promise;
  assert.match(h.statuses.at(-1)[1], /Ctrl\+Alt\+C/);
  assert.equal(h.handle.cancel(), 1);
  assert.equal(signal.aborted, true);
  await pending;
  assert.equal(h.entries.length, 1);
  assert.equal(h.entries[0].data.status, "cancelled");
  assert.deepEqual(h.event.message, answer);
  response.resolve({ stopReason: "stop", content: [{ type: "text", text: "迟到的译文。" }] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.entries.length, 1, "A signal-ignoring provider cannot save a late success");
  await h.handle({ ...h.event, messageEntryId: "next-answer" }, h.ctx);
  assert.equal(h.entries.at(-1).data.status, "translated");
  assert.equal(h.handle.cancel(), 0);
  assert.deepEqual(h.statuses.at(-1), ["output-translation", undefined]);
});

for (const boundary of ["getters", "identity", "id", "tree", "dispose"]) {
  test(`Pi output ${boundary} invalidation blocks every late write, notification and status clear`, async () => {
    const h = harness();
    const started = Promise.withResolvers(), response = Promise.withResolvers();
    let signal;
    h.ctx.modelRegistry.streamSimple = (_model, _context, options) => {
      signal = options.signal;
      started.resolve();
      return { result: () => response.promise };
    };
    const pending = h.handle(h.event, h.ctx);
    await started.promise;
    const statuses = h.statuses.length;
    if (boundary === "getters") {
      for (const key of ["sessionManager", "hasUI", "ui", "mode"]) {
        Object.defineProperty(h.ctx, key, { get() { throw new Error("Invalidated"); } });
      }
    } else if (boundary === "identity") h.ctx.sessionManager = { ...h.ctx.sessionManager };
    else if (boundary === "id") h.ctx.sessionManager.getSessionId = () => "replacement";
    else if (boundary === "tree") h.handle.invalidate();
    else { h.handle.dispose(); h.handle.dispose(); }
    if (["tree", "dispose"].includes(boundary)) assert.equal(signal.aborted, true);
    response.resolve({ stopReason: "stop", content: [{ type: "text", text: "迟到的译文。" }] });
    await assert.doesNotReject(pending);
    assert.deepEqual(h.entries, []);
    assert.deepEqual(h.notices, []);
    assert.equal(h.statuses.length, statuses);
    assert.deepEqual(h.event.message, answer);
  });
}
