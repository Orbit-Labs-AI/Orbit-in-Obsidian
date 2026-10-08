import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULTS, translateOutput } from "../shared/core.mjs";
import { createOutputHandler } from "../pi/output.mjs";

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

test("Pi output containing Han prose skips before config, history, model, trace and UI work", async () => {
  const h = harness();
  const never = () => assert.fail("A language bypass must not read config or session history");
  h.handle = createOutputHandler(h.pi, { getConfig: never });
  h.ctx.sessionManager.getBranch = never;
  for (const text of ["已经是中文。", "已完成 API checks。", "已读取 `src/组件.ts`.", "Han extension: \u{20000}"]) {
    const event = { ...h.event, message: { ...answer, content: [
      { type: "text", text }, { type: "text", text: "Final English row." },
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

test("Pi English output with Chinese resources translates only prose without mutating the answer", async () => {
  const h = harness();
  const text = 'Read 报告.md and [guide](./资料/说明.md "中文标题") and `echo 中文`.';
  h.event.message.content = [{ type: "text", text }];
  const translated = (value) => value.replace("Read", "读取").replaceAll(" and ", " 和 ").replace("guide", "指南");
  h.ctx.modelRegistry.streamSimple = (_model, context) => {
    h.calls.push(context);
    const masked = context.messages[0].content[0].text;
    assert.doesNotMatch(masked, /\p{Script=Han}/u);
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
