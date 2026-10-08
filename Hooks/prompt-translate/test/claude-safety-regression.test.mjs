import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

const TRANSLATED = "这个版本可以安全部署。\n完成。";
const defaults = { enabled: true, appendLanguageInstruction: false, outputEnabled: false };
let instance = 0;
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

// Exercise the actual hook, including the response door missing from Claude
// 2.1.292's native test kit. This is not a replacement for the real-host tests.
async function harness({ noPersist = false } = {}) {
  const { register } = await import(`../claude-code/hooks/register.js?safety=${++instance}`);
  const hooks = [];
  const h = { sessionId: "session-a", calls: [], store: new Map(), storeReads: [], storeWrites: [], states: new Map(), notices: [], statuses: [] };
  const on = (event, match, run) => {
    if (typeof match === "function") { run = match; match = {}; }
    const hook = { event, match, run };
    hooks.push(hook);
    return { catch: (handle) => { hook.handle = handle; } };
  };
  const handler = (event, input) => hooks.find((hook) => hook.event === event && Object.entries(hook.match).every(([key, value]) =>
    Array.isArray(value) ? value.includes(input[key]) : input[key] === value)).run;
  const stateKey = (ref) => JSON.stringify([h.sessionId, ref.plugin, ref.key, ref.id]);
  const $ = {
    env: { get: async (name) => name === "AGENT_TRANSLATE_NO_PERSIST" ? (noPersist ? "1" : "0") : "/fixture-home" },
    session: {
      id: async () => h.sessionId,
      model: async () => "offline-model",
      append: async ({ message }) => { h.notices.push(message); return { uuid: `notice-${h.notices.length}`, message }; },
    },
    store: {
      get: async (key) => { h.storeReads.push(key); return structuredClone(h.store.get(key)); },
      set: async (key, value) => { h.storeWrites.push(key); await h.beforeStore?.(key, value); h.store.set(key, structuredClone(value)); },
    },
    state: {
      get: async (ref) => ({ value: h.states.get(stateKey(ref)), version: 0 }),
      set: async (ref, value) => { h.states.set(stateKey(ref), value); return { isSet: true, version: 1 }; },
    },
    ui: {
      status: async (text) => { h.statuses.push({ sessionId: h.sessionId, text }); },
      invalidate: () => {}, toast: async () => {},
      resolve: () => Object.fromEntries(["Box", "Text", "Markdown", "Button"].map((type) => [type, (props) => ({ type, props })])),
    },
    process: { run: async (_argv, { stdin }) => {
      const req = JSON.parse(stdin);
      h.calls.push(req);
      await h.beforeWorker?.(req);
      const config = { ...defaults, ...req.modes };
      const result = req.operation === "config" ? { status: "config", persistent: !noPersist, config }
        : req.operation === "output" && config.outputEnabled ? { status: "translated", data: {
          direction: "output", sessionId: req.sessionId, original: req.text, translated: TRANSLATED, requestId: "fixture-trace",
        } } : { status: "skipped", text: req.text };
      return { stdout: JSON.stringify(result), exitCode: 0 };
    } },
  };
  register(on, { bridgePath: "/fixture-bridge.mjs" });
  h.command = (command, args = "") => handler("command.run", { command })($, { command, args });
  h.band = () => handler("ui.render", { component: "AbovePrompt" })($, { component: "AbovePrompt", props: {} }, async () => ({}));
  h.render = (uuid, text, props = {}) => handler("ui.render", { component: "AssistantMessage" })($, {
    component: "AssistantMessage", requestId: uuid, props: { text, isFirstOfReply: true, ...props },
  }, async () => ({ type: "original", props: { text } }));
  h.step = async (turnId, rows) => {
    const answer = rows.map((row) => row.text).join("\n");
    const e = { turnId, index: 0 };
    const stream = handler("turn.step", e)($, e, async function* () {
      for (const { uuid, text } of rows) {
        const event = { uuid, door: "response", message: { type: "assistant", content: [{ type: "text", text }] } };
        const stored = await handler("session.append", event)($, event, async () => ({ uuid, message: event.message }));
        assert.deepEqual(stored, { uuid, message: event.message }, "The original response is never rewritten");
      }
      return { answer, stopReason: "end_turn", toolUses: [] };
    });
    let step = await stream.next();
    while (!step.done) step = await stream.next();
    assert.equal(step.value.answer, answer);
    return answer;
  };
  h.complete = (turnId, answer) => {
    const e = { turnId, answer, reason: "answer", isAborted: false };
    return handler("turn.complete", e)($, e, async () => ({ text: answer }));
  };
  return h;
}

const markdown = (tree) => tree.type === "Markdown" ? [tree.props.text]
  : [tree.props.children || []].flat().flatMap((child) => typeof child === "object" ? markdown(child) : []);

test("Claude never draws one answer's whole translation under another answer with the same last row", async () => {
  const h = await harness();
  await h.step("unsafe-answer", [{ uuid: "a-first", text: "Do not deploy this version." }, { uuid: "a-last", text: "Done." }]);
  await h.command("translate-output", "on");
  const answer = await h.step("safe-answer", [{ uuid: "b-first", text: "This version is safe to deploy." }, { uuid: "b-last", text: "Done." }]);
  assert.deepEqual(markdown(await h.render("a-last", "Done.")), [], "Output-OFF answer A must not inherit answer B's translation");
  assert.deepEqual(markdown(await h.render("b-last", "Done.")), [TRANSLATED]);
  assert.deepEqual(markdown(await h.render("b-first", "This version is safe to deploy.")), []);
  assert.deepEqual(markdown(await h.render("unrelated", answer)), [], "Even identical whole text is not message identity");
  assert.deepEqual(markdown(await h.render("b-last", "Done.", { isSummary: true })), []);
  assert.equal(h.notices.length, 1, "The native display-only notice remains available");
  const before = h.calls.length;
  await h.complete("safe-answer", "Done.");
  assert.equal(h.calls.length, before, "turn.complete does not translate the last row a second time");
  const beforeStates = h.states.size;
  await h.complete("synthetic-without-a-provider-row", answer);
  assert.equal(h.states.size, beforeStates, "A fallback without message identity publishes no inline translation");
  assert.equal(h.notices.length, 2, "The identity-less fallback still gets its display-only notice");
  assert.deepEqual(markdown(await h.render("synthetic-row", answer)), []);
});

for (const noPersist of [false, true]) test(`Claude overlapping independent controls retain both updates (memory=${noPersist})`, async () => {
  const h = await harness({ noPersist });
  const firstRead = deferred(), releaseFirst = deferred(), releaseSecond = deferred();
  let emptyReads = 0;
  h.beforeWorker = async (req) => {
    if (req.operation !== "config" || Object.keys(req.modes).length) return;
    if (++emptyReads === 1) { firstRead.resolve(); await releaseFirst.promise; }
    else await releaseSecond.promise;
  };
  const first = h.command("translate", "off");
  await firstRead.promise; // First command has read the old modes, but cannot write yet.
  const second = h.command("translate-output", "on");
  await setImmediate(); // Drain runnable work; no elapsed-time race or sleeps.
  releaseFirst.resolve();
  await first;
  releaseSecond.resolve();
  await second;
  const status = await h.command("translation-status");
  assert.match(status.text, /input OFF/);
  assert.match(status.text, /output ON/);
  assert.equal(emptyReads, 1, "The second command reads only after the first update commits");
  assert.deepEqual([...h.store], noPersist ? [] : [["modes:session-a", { enabled: false, outputEnabled: true }]]);
  if (noPersist) assert.deepEqual([h.storeReads, h.storeWrites], [[], []], "Memory modes never touch the persistent store");
});

for (const noPersist of [false, true]) {
  test(`Claude concurrent toggles read the previously committed value (memory=${noPersist})`, async () => {
    const h = await harness({ noPersist });
    const started = deferred(), release = deferred();
    let calls = 0;
    h.beforeWorker = async () => { if (++calls === 1) { started.resolve(); await release.promise; } };
    const first = h.command("translate", "toggle");
    await started.promise;
    const second = h.command("translate", "toggle");
    await setImmediate();
    release.resolve();
    await Promise.all([first, second]);
    assert.match((await h.command("translation-status")).text, /input ON/);
    assert.equal(h.calls.filter((req) => req.modes.enabled === false).length, 2, "Refresh and next toggle both see the first toggle's OFF value");
  });

  for (const failure of noPersist ? ["config", "refresh"] : ["config", "store", "refresh"]) {
    test(`Claude queued controls recover after ${failure} failure (memory=${noPersist})`, async () => {
      const h = await harness({ noPersist });
      const started = deferred(), release = deferred();
      let calls = 0;
      h.beforeWorker = async () => {
        if (++calls === (failure === "refresh" ? 2 : 1)) {
          started.resolve();
          await release.promise;
          if (failure !== "store") throw new Error("Fixture failure");
        }
      };
      let writes = 0;
      h.beforeStore = async () => { if (failure === "store" && ++writes === 1) throw new Error("Fixture failure"); };
      const first = assert.rejects(h.command("translate", "off"), /Fixture failure/);
      await started.promise;
      const second = h.command("translate-output", "on");
      await setImmediate();
      release.resolve();
      await first;
      await second;
      const status = await h.command("translation-status");
      assert.match(status.text, failure === "refresh" ? /input OFF/ : /input ON/);
      assert.match(status.text, /output ON/);
      assert.ok(h.calls.every((req) => req.operation === "config"), "Recovery never starts a model turn");
    });
  }

  test(`Claude cancels stale queued controls without blocking another session (memory=${noPersist})`, { timeout: 5000 }, async () => {
    const h = await harness({ noPersist });
    const started = deferred(), release = deferred();
    let held = false;
    h.beforeWorker = async (req) => {
      if (req.sessionId === "session-a" && !held) { held = true; started.resolve(); await release.promise; }
    };
    const first = h.command("translate", "off");
    await started.promise;
    const queued = h.command("translate-output", "on");
    await setImmediate();
    h.sessionId = "session-b";
    const next = await h.command("translate-language", "on");
    assert.match(next.text, /input ON.*language instruction ON.*output OFF/);
    release.resolve();
    for (const result of await Promise.all([first, queued])) assert.match(result.text, /session changed/);
    assert.ok(h.statuses.every((status) => status.sessionId === "session-b" && status.text === next.text));
    h.sessionId = "session-a";
    assert.match((await h.command("translation-status")).text, /input ON.*language instruction OFF.*output OFF/);
    assert.equal(h.store.has("modes:session-a"), false);
    if (noPersist) assert.deepEqual([h.storeReads, h.storeWrites], [[], []]);
  });

  test(`Claude a late refresh never overwrites the active session's band (memory=${noPersist})`, { timeout: 5000 }, async () => {
    const h = await harness({ noPersist });
    const started = deferred(), release = deferred();
    let calls = 0;
    h.beforeWorker = async (req) => {
      if (req.sessionId === "session-a" && ++calls === 2) { started.resolve(); await release.promise; }
    };
    const first = h.command("translate", "off");
    await started.promise; // The OFF value is committed; its refresh is suspended.
    h.sessionId = "session-b";
    const next = await h.command("translate-output", "on");
    release.resolve();
    assert.match((await first).text, /session changed/);
    assert.deepEqual(h.statuses, [{ sessionId: "session-b", text: next.text }]);
    const labels = (await h.band()).props.children.at(-1).props.children.map((button) => button.props.label);
    assert.deepEqual(labels, ["Input ON", "EN→ZH instruction OFF", "Chinese output ON"]);
    h.sessionId = "session-a";
    assert.match((await h.command("translation-status")).text, /input OFF.*output OFF/, "The original session retains only its own update");
  });
}
