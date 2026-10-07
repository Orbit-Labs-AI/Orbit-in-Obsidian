import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createInputHandler, ENTRY_TYPE } from "../pi/input.mjs";

const dir = mkdtempSync(join(tmpdir(), "prompt-translate-pi-test-"));
process.env.AGENT_TRANSLATE_CONFIG = join(dir, "config.json");
delete process.env.AGENT_TRANSLATE_DISABLE;
after(() => rmSync(dir, { recursive: true, force: true }));

function harness({ failure = false, mode = "tui" } = {}) {
  const entries = [], notifications = [], statuses = [], calls = [];
  const ctx = {
    model: { provider: "test", id: "translator" },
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
  assert.equal(h.calls[0].options.reasoning, undefined);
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

test("steering and follow-up input are translated, not bypassed", async () => {
  for (const streamingBehavior of ["steer", "followUp"]) {
    const h = harness();
    const result = await h.handler({ text: "请检查", source: "interactive", streamingBehavior }, h.ctx);
    assert.equal(result.action, "transform");
  }
});

test("model override comes from the shared config without changing the main model", async () => {
  writeFileSync(process.env.AGENT_TRANSLATE_CONFIG, JSON.stringify({ provider: "other", model: "fast" }));
  try {
    const h = harness();
    await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
    assert.deepEqual(h.calls[0].model, { provider: "other", id: "fast" });
    assert.equal(h.ctx.model.id, "translator");
  } finally {
    rmSync(process.env.AGENT_TRANSLATE_CONFIG);
  }
});

test("explicit cancellation does not send the prompt", async () => {
  const h = harness();
  h.ctx.signal = AbortSignal.abort();
  const result = await h.handler({ text: "请检查", source: "interactive" }, h.ctx);
  assert.equal(result.action, "handled");
  assert.equal(h.calls.length, 0);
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
