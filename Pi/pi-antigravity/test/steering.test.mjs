import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createExtensionLoader, hostSkip } from "./host.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function makeModel() {
  return {
    id: "gemini-4-neon",
    name: "Gemini 4 Neon",
    api: "agy-bridge",
    provider: "antigravity",
    baseUrl: "agy-bridge://antigravity",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_000_000,
    maxTokens: 65536,
  };
}

class MockDriver {
  runs = [];
  #active = null;
  #convId = "conv-test-1";
  #onRun;

  constructor(onRun) {
    this.#onRun = onRun;
  }

  get activeHandle() {
    return this.#active && !this.#active.closed ? this.#makeHandle(this.#active) : null;
  }

  reentry() {
    return this.activeHandle;
  }

  kickIdle() {
    /* noop for mock */
  }

  snapshot() {
    return {
      state: this.#active && !this.#active.closed ? "running" : "idle",
      conversationId: this.#convId,
      stats: { spawns: 1, turns: this.runs.length, reused: 0, recycles: 0, recycleReasons: {} },
      lifecycle: [],
      engine: "acp",
    };
  }

  pushExternal(activity) {
    if (!this.#active || this.#active.closed) return;
    this.#emit(this.#active, activity);
  }

  #emit(turn, activity) {
    const waiter = turn.wake.shift();
    if (waiter) waiter(activity);
    else turn.buffer.push(activity);
  }

  #finish(turn, outcome) {
    if (turn.closed) return;
    turn.closed = true;
    while (turn.wake.length > 0) {
      const waiter = turn.wake.shift();
      waiter?.(null);
    }
    turn.resolve(outcome);
  }

  #makeHandle(turn) {
    return {
      next: () => {
        if (turn.buffer.length > 0) return Promise.resolve(turn.buffer.shift());
        if (turn.closed) return Promise.resolve(null);
        return new Promise((resolve) => turn.wake.push(resolve));
      },
      outcome: turn.outcome,
      pushExternal: (activity) => this.pushExternal(activity),
    };
  }

  async run(request) {
    this.runs.push(request);
    let resolve;
    const outcome = new Promise((res) => {
      resolve = res;
    });
    const turn = { buffer: [], wake: [], closed: false, resolve, outcome };
    this.#active = turn;
    const api = {
      emit: (activity) => this.#emit(turn, activity),
      finish: (text = "Final answer", status = "OK") =>
        this.#finish(turn, {
          conversationId: request.conversationId ?? this.#convId,
          status,
          response: text,
          finished: true,
          aborted: false,
        }),
    };
    Promise.resolve().then(() => this.#onRun(request, api, this.runs.length));
    return this.#makeHandle(turn);
  }
}

async function drainStream(stream) {
  let finalMsg = null;
  for await (const ev of stream) {
    if (ev.type === "done") finalMsg = ev.message;
    if (ev.type === "error") finalMsg = ev.error;
  }
  return finalMsg;
}

function makeTempStore(t, SessionStore) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-agy-steer-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new SessionStore(path.join(dir, "sessions.json"));
}

const entries = [{ id: "gemini-4-neon", full: "gemini-4-neon", efforts: ["low", "medium", "high", "xhigh"] }];
const model = makeModel();

test("sync tool-result mid-turn steering injects immediately without splitting the answer", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips, createStreamSimple, MID_TURN_STEER_HEADER, clearSteerCursor } = await jiti.import(
    path.join(root, "src/provider.ts"),
  );
  const { SessionStore } = await jiti.import(path.join(root, "src/sessions.ts"));
  clearSteerCursor();

  const toolResponses = [];
  let roundTrips;
  const driver = new MockDriver(async (_req, api, runNum) => {
    assert.equal(runNum, 1, "driver.run must only be called once");
    toolResponses.push(await roundTrips.onToolCall("call-1", "codemode", {}, new AbortController().signal));
    toolResponses.push(await roundTrips.onToolCall("call-2", "codemode", {}, new AbortController().signal));
    api.emit({ type: "text", delta: "Unified complete answer." });
    api.finish("Unified complete answer.");
  });

  roundTrips = new ToolRoundTrips(driver);
  const streamSimple = createStreamSimple({
    entries,
    store: makeTempStore(t, SessionStore),
    driver,
    roundTrips,
    engine: "acp",
  });

  const sid = "steer-sync-1";
  const messages = [{ role: "user", content: [{ type: "text", text: "Explain Haar measure" }], timestamp: 1 }];
  const m1 = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(m1.stopReason, "toolUse");
  messages.push(m1);
  messages.push({
    role: "toolResult",
    toolCallId: "call-1",
    toolName: "codemode",
    content: [{ type: "text", text: "tavily result" }],
    isError: false,
    timestamp: 2,
  });
  messages.push({ role: "user", content: [{ type: "text", text: "Prefer Exa search" }], timestamp: 3 });

  const m2 = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(m2.stopReason, "toolUse");
  const r1Text = toolResponses[0].content.find((c) => c.type === "text").text;
  assert.ok(r1Text.includes("tavily result"));
  assert.ok(r1Text.includes(MID_TURN_STEER_HEADER));
  assert.ok(r1Text.includes("Prefer Exa search"));
  assert.ok(r1Text.indexOf("tavily result") < r1Text.indexOf("Prefer Exa search"));

  messages.push(m2);
  messages.push({
    role: "toolResult",
    toolCallId: "call-2",
    toolName: "codemode",
    content: [{ type: "text", text: "exa result" }],
    isError: false,
    timestamp: 4,
  });
  const m3 = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(m3.stopReason, "stop");
  assert.equal(driver.runs.length, 1);
  assert.equal(toolResponses[1].content.find((c) => c.type === "text").text, "exa result");
});

test("consecutive mid-turn steers across a park chain deliver each steer once", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips, createStreamSimple, clearSteerCursor } = await jiti.import(
    path.join(root, "src/provider.ts"),
  );
  const { SessionStore } = await jiti.import(path.join(root, "src/sessions.ts"));
  clearSteerCursor();

  const toolResponses = [];
  let roundTrips;
  const driver = new MockDriver(async (_req, api) => {
    toolResponses.push(await roundTrips.onToolCall("c1", "codemode", {}, new AbortController().signal));
    toolResponses.push(await roundTrips.onToolCall("c2", "codemode", {}, new AbortController().signal));
    api.emit({ type: "text", delta: "Done both" });
    api.finish("Done both");
  });

  roundTrips = new ToolRoundTrips(driver);
  const streamSimple = createStreamSimple({
    entries,
    store: makeTempStore(t, SessionStore),
    driver,
    roundTrips,
    engine: "acp",
  });
  const sid = "steer-chain-2";
  const messages = [{ role: "user", content: [{ type: "text", text: "Start" }], timestamp: 1 }];
  messages.push(await drainStream(streamSimple(model, { messages }, { sessionId: sid })));
  messages.push({ role: "toolResult", toolCallId: "c1", toolName: "codemode", content: [{ type: "text", text: "o1" }], isError: false, timestamp: 2 });
  messages.push({ role: "user", content: [{ type: "text", text: "STEER_ONE" }], timestamp: 3 });

  messages.push(await drainStream(streamSimple(model, { messages }, { sessionId: sid })));
  messages.push({ role: "toolResult", toolCallId: "c2", toolName: "codemode", content: [{ type: "text", text: "o2" }], isError: false, timestamp: 4 });
  messages.push({ role: "user", content: [{ type: "text", text: "STEER_TWO" }], timestamp: 5 });

  const finalMsg = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(finalMsg.stopReason, "stop");
  assert.equal(driver.runs.length, 1);
  const t1 = toolResponses[0].content.find((c) => c.type === "text").text;
  const t2 = toolResponses[1].content.find((c) => c.type === "text").text;
  assert.ok(t1.includes("STEER_ONE") && !t1.includes("STEER_TWO"));
  assert.ok(t2.includes("STEER_TWO") && !t2.includes("STEER_ONE"));
});

test("parallel tool resolution attaches steered text and images only to the final tool result", { skip: hostSkip }, async () => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips } = await jiti.import(path.join(root, "src/provider.ts"));

  const fakeDriver = {
    activeHandle: { next: async () => null, outcome: Promise.resolve({}), pushExternal() {} },
    kickIdle() {},
  };
  const rt = new ToolRoundTrips(fakeDriver);
  const pA = rt.onToolCall("par-A", "read", {}, new AbortController().signal);
  const pB = rt.onToolCall("par-B", "read", {}, new AbortController().signal);
  let deliveredCount = 0;
  rt.resolve("par-A", "alpha", false, []);
  rt.resolve("par-B", "beta", false, [], {
    messages: [{ index: 5, text: "STEER_LAST_ONLY", images: [{ data: "QUJD", mimeType: "image/png" }] }],
    onDelivered: () => {
      deliveredCount += 1;
    },
  });
  const [rA, rB] = await Promise.all([pA, pB]);
  assert.equal(deliveredCount, 1);
  assert.equal(rA.content.find((c) => c.type === "text").text, "alpha");
  assert.equal(rB.content.filter((c) => c.type === "image").length, 1);
  assert.equal(rB.content.find((c) => c.type === "image").data, "QUJD");
  assert.ok(rB.content.find((c) => c.type === "text").text.includes("STEER_LAST_ONLY"));
});

test("escalated tool wakes answerPoll with mid-turn steer and triggers zero post-turn reruns", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips, answerPoll, createStreamSimple, clearSteerCursor } = await jiti.import(
    path.join(root, "src/provider.ts"),
  );
  const { SessionStore } = await jiti.import(path.join(root, "src/sessions.ts"));
  clearSteerCursor();

  let pollResult = null;
  let roundTrips;
  const driver = new MockDriver(async (_req, api, runNum) => {
    assert.equal(runNum, 1);
    const ack = await roundTrips.onToolCall("esc-1", "bash", {}, new AbortController().signal);
    assert.equal(ack.escalated, true);
    pollResult = await answerPoll(roundTrips, "esc-1", new AbortController().signal);
    api.emit({ type: "text", delta: "Done after poll" });
    api.finish("Done after poll");
  });

  roundTrips = new ToolRoundTrips(driver, undefined, { escalateAfterMs: 20 });
  const streamSimple = createStreamSimple({
    entries,
    store: makeTempStore(t, SessionStore),
    driver,
    roundTrips,
    engine: "acp",
  });
  const sid = "steer-esc-1";
  const messages = [{ role: "user", content: [{ type: "text", text: "Run build" }], timestamp: 1 }];
  messages.push(await drainStream(streamSimple(model, { messages }, { sessionId: sid })));
  await new Promise((r) => setTimeout(r, 60));
  messages.push({ role: "toolResult", toolCallId: "esc-1", toolName: "bash", content: [{ type: "text", text: "build ok" }], isError: false, timestamp: 2 });
  messages.push({ role: "user", content: [{ type: "text", text: "ESCALATED_STEER" }], timestamp: 3 });

  const m2 = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(m2.stopReason, "stop");
  assert.equal(driver.runs.length, 1);
  const pollText = pollResult.content.find((c) => c.type === "text").text;
  assert.ok(pollText.includes("build ok"));
  assert.ok(pollText.includes("ESCALATED_STEER"));
});

test("unpolled escalated tool and approval-only parks fall back losslessly", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips, createStreamSimple, clearSteerCursor } = await jiti.import(
    path.join(root, "src/provider.ts"),
  );
  const { SessionStore } = await jiti.import(path.join(root, "src/sessions.ts"));
  clearSteerCursor();

  let roundTrips;
  const driver = new MockDriver(async (_req, api, runNum) => {
    if (runNum === 1) {
      let resolveApproval;
      const decisionP = new Promise((res) => {
        resolveApproval = res;
      });
      roundTrips.approvalPark = {
        has: () => true,
        resolve: (_ticket, decision) => {
          resolveApproval(decision);
          return true;
        },
      };
      roundTrips.onApproval("ticket-1", { toolCall: { name: "run_command", args: { CommandLine: "echo hi" } } });
      await decisionP;
      api.emit({ type: "text", delta: "Ran command" });
      api.finish("Ran command");
    } else {
      api.emit({ type: "text", delta: "Handled fallback steer" });
      api.finish("Handled fallback steer");
    }
  });

  roundTrips = new ToolRoundTrips(driver);
  const streamSimple = createStreamSimple({
    entries,
    store: makeTempStore(t, SessionStore),
    driver,
    roundTrips,
    engine: "acp",
  });
  const sid = "steer-approval-fallback";
  const messages = [{ role: "user", content: [{ type: "text", text: "Run echo" }], timestamp: 1 }];
  messages.push(await drainStream(streamSimple(model, { messages }, { sessionId: sid })));
  messages.push({ role: "toolResult", toolCallId: "ticket-1", toolName: "bash", content: [{ type: "text", text: "approved" }], isError: false, timestamp: 2 });
  messages.push({ role: "user", content: [{ type: "text", text: "APPROVAL_FALLBACK_STEER" }], timestamp: 3 });

  const m2 = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(m2.stopReason, "stop");
  assert.equal(driver.runs.length, 2);
  assert.ok(driver.runs[1].prompt.includes("APPROVAL_FALLBACK_STEER"));
});

test("dead-turn continuation with late result and steer ships once without double delivery", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips, createStreamSimple, clearSteerCursor } = await jiti.import(
    path.join(root, "src/provider.ts"),
  );
  const { SessionStore } = await jiti.import(path.join(root, "src/sessions.ts"));
  clearSteerCursor();

  let roundTrips;
  const driver = new MockDriver(async (_req, api, runNum) => {
    if (runNum === 1) {
      const ack = await roundTrips.onToolCall("esc-dead", "bash", {}, new AbortController().signal);
      assert.equal(ack.escalated, true);
      api.emit({ type: "text", delta: "Ended early" });
      api.finish("Ended early");
      roundTrips.stampConversation("conv-test-1");
    } else {
      assert.equal(runNum, 2);
      api.emit({ type: "text", delta: "Combined recovery" });
      api.finish("Combined recovery");
    }
  });

  roundTrips = new ToolRoundTrips(driver, undefined, { escalateAfterMs: 20 });
  const streamSimple = createStreamSimple({
    entries,
    store: makeTempStore(t, SessionStore),
    driver,
    roundTrips,
    engine: "acp",
  });
  const sid = "steer-dead-dedup";
  const messages = [{ role: "user", content: [{ type: "text", text: "Start slow" }], timestamp: 1 }];
  messages.push(await drainStream(streamSimple(model, { messages }, { sessionId: sid })));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(driver.activeHandle, null);

  messages.push({ role: "toolResult", toolCallId: "esc-dead", toolName: "bash", content: [{ type: "text", text: "dead output" }], isError: false, timestamp: 2 });
  messages.push({ role: "user", content: [{ type: "text", text: "DEAD_TURN_STEER" }], timestamp: 3 });

  const m2 = await drainStream(streamSimple(model, { messages }, { sessionId: sid }));
  assert.equal(m2.stopReason, "stop");
  assert.equal(driver.runs.length, 2);
  assert.ok(driver.runs[1].prompt.includes("dead output"));
  assert.ok(driver.runs[1].prompt.includes("DEAD_TURN_STEER"));
});

test("stale steerCursor after transcript shrink is cleared so mid-turn steers still deliver", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { ToolRoundTrips, createStreamSimple, clearSteerCursor } = await jiti.import(
    path.join(root, "src/provider.ts"),
  );
  const { SessionStore } = await jiti.import(path.join(root, "src/sessions.ts"));
  clearSteerCursor();

  let roundTrips;
  let captured = null;
  const driver = new MockDriver(async (_req, api, runNum) => {
    if (runNum === 1) {
      api.emit({ type: "text", delta: "ok" });
      api.finish("ok");
    } else {
      captured = await roundTrips.onToolCall("shrink-1", "codemode", {}, new AbortController().signal);
      api.emit({ type: "text", delta: "post-shrink ok" });
      api.finish("post-shrink ok");
    }
  });

  roundTrips = new ToolRoundTrips(driver);
  const streamSimple = createStreamSimple({
    entries,
    store: makeTempStore(t, SessionStore),
    driver,
    roundTrips,
    engine: "acp",
  });
  const sid = "steer-stale-cursor";
  const bigMsgs = Array.from({ length: 16 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: [{ type: "text", text: `msg ${i}` }],
    timestamp: i + 1,
    ...(i % 2 === 1
      ? {
          provider: "antigravity",
          api: "agy-bridge",
          model: "gemini-4-neon",
          stopReason: "stop",
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
        }
      : {}),
  }));
  bigMsgs.push({ role: "user", content: [{ type: "text", text: "big turn" }], timestamp: 17 });
  await drainStream(streamSimple(model, { messages: bigMsgs }, { sessionId: sid }));

  const smallMsgs = [{ role: "user", content: [{ type: "text", text: "short" }], timestamp: 30 }];
  const m1 = await drainStream(streamSimple(model, { messages: smallMsgs }, { sessionId: sid }));
  assert.equal(m1.stopReason, "toolUse");
  smallMsgs.push(m1);
  smallMsgs.push({ role: "toolResult", toolCallId: "shrink-1", toolName: "codemode", content: [{ type: "text", text: "small out" }], isError: false, timestamp: 31 });
  smallMsgs.push({ role: "user", content: [{ type: "text", text: "POST_SHRINK_STEER" }], timestamp: 32 });

  const m2 = await drainStream(streamSimple(model, { messages: smallMsgs }, { sessionId: sid }));
  assert.equal(m2.stopReason, "stop");
  assert.ok(captured.content.find((c) => c.type === "text").text.includes("POST_SHRINK_STEER"));
});
