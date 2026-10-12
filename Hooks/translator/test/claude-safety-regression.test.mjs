import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { applySettings, DEFAULTS } from "../claude-code/hooks/settings.js";

const TRANSLATED = "这个版本可以安全部署。\n完成。";
// What the transcript draws. The mod also keeps per-session bookkeeping in $.state.
const DISPLAY = ["answers", "prompts"];
let instance = 0;
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

// Exercise the actual hook, including the response door missing from Claude
// 2.1.292's native test kit. This is not a replacement for the real-host tests.
async function harness({ noPersist = false, native = false, backend = 'native', locked = false } = {}) {
  const { register } = await import(`../claude-code/hooks/register.js?safety=${++instance}`);
  let hooks = [];
  const h = { sessionId: "session-a", calls: [], completions: [], entered: [], registered: [], opened: [], invalidations: 0, spawnClosed: 0,
    store: new Map(), storeReads: [], storeWrites: [], states: new Map(), notices: [], statuses: [] };
  const on = (event, match, run) => {
    if (typeof match === "function") { run = match; match = {}; }
    const hook = { event, match, run };
    hooks.push(hook);
    return { catch: (handle) => { hook.handle = handle; } };
  };
  const matches = (match, input) => Object.entries(match).every(([key, value]) => Array.isArray(value) ? value.includes(input?.[key])
    : value && typeof value === "object" ? matches(value, input?.[key]) : input?.[key] === value);
  const handler = (event, input) => hooks.find((hook) => hook.event === event && matches(hook.match, input)).run;
  const stateKey = (ref) => JSON.stringify([h.sessionId, ref.plugin, ref.key, ref.id]);
  const $ = {
    env: { get: async (name) => name === "TRANSLATOR_NO_PERSIST" ? (noPersist ? "1" : "0") : "/fixture-home" },
    session: {
      id: async () => h.sessionId,
      model: async () => "offline-model",
      append: async ({ message }) => { await h.beforeNotice?.(); h.notices.push(message); return { uuid: `notice-${h.notices.length}`, message }; },
    },
    store: {
      get: async (key) => { h.storeReads.push(key); return structuredClone(h.store.get(key)); },
      set: async (key, value) => { h.storeWrites.push(key); await h.beforeStore?.(key, value); h.store.set(key, structuredClone(value)); },
    },
    state: {
      get: async (ref) => ({ value: h.states.get(stateKey(ref)), version: 0 }),
      set: async (ref, value) => {
        if (DISPLAY.includes(ref.key)) await h.beforeState?.();
        h.states.set(stateKey(ref), value);
        return { isSet: true, version: 1 };
      },
    },
    command: { register: async (spec) => { h.registered.push(spec); } },
    clock: { after: (ms, run) => { const timer = setTimeout(run, ms); timer.unref(); return { cancel: () => clearTimeout(timer) }; } },
    model: { complete: async (request, options) => { h.completions.push({ request, signal: options.signal }); return await h.completeModel?.(request, options) || { isAnswered: false, reason: 'api-error' }; } },
    ui: {
      status: async (text) => { h.statuses.push({ sessionId: h.sessionId, text }); },
      invalidate: () => { h.invalidations++; }, toast: async () => {},
      open: async (pane) => { h.opened.push(pane); return { isPlaced: true }; }, close: async () => {},
      resolve: () => Object.fromEntries(["Box", "Text", "Markdown", "Button", "Select", "Input"].map((type) => [type, (props) => ({ type, props })])),
    },
    process: { run: async (_argv, { stdin }) => {
      const req = JSON.parse(stdin);
      h.calls.push(req);
      await h.beforeWorker?.(req);
      const config = applySettings({ ...DEFAULTS, claudeBackend: backend }, req.modes);
      if (locked) config.enabled = false;
      const result = h.workerResult?.(req, config) || (req.operation === "config" ? { status: "config", persistent: !noPersist, inputLocked: locked, config }
        : native && ['input', 'output'].includes(req.operation) ? { status: 'prepared', request: { model: config.claudeModel || req.model, effort: config.thinkingLevel }, continuation: req }
        : req.operation === 'finish' ? { status: 'translated', text: 'Please check.', data: { ...req.continuation, translated: TRANSLATED, direction: req.continuation.operation, requestId: 'fixture-trace' } }
        : req.operation === "output" && config.outputEnabled ? { status: "translated", data: {
          direction: "output", sessionId: req.sessionId, original: req.text, translated: TRANSLATED, requestId: "fixture-trace",
        } } : { status: "skipped", text: req.text });
      return { stdout: JSON.stringify(result), exitCode: 0 };
    } },
  };
  $.process.spawn = (request) => {
    let yielded = false, ended = false, processResult;
    const result = deferred();
    return {
      result: result.promise,
      next: async () => {
        if (!yielded && !ended) {
          yielded = true;
          processResult = await $.process.run(request.argv, { stdin: request.input });
          return { done: false, value: { stream: 'stdout', text: processResult.stdout } };
        }
        ended = true;
        result.resolve();
        return { done: true, value: { code: processResult?.exitCode || 0, signal: null } };
      },
      return: async () => { ended = true; h.spawnClosed++; result.resolve(); return { done: true, value: { code: null, signal: 'SIGTERM' } }; },
    };
  };
  register(on, { bridgePath: "/fixture-bridge.mjs" });
  h.drawn = () => [...h.states.keys()].filter((key) => DISPLAY.includes(JSON.parse(key)[2])).length;
  // Claude Code reloads the module when its files change: a fresh copy with empty
  // variables takes every later event, sharing the host and its $.state, while
  // the old copy finishes what it was running.
  h.reload = async () => {
    hooks = [];
    const { register: fresh } = await import(`../claude-code/hooks/register.js?safety=${++instance}`);
    fresh(on, { bridgePath: "/fixture-bridge.mjs" });
    await h.start();
  };
  h.turnStart = (turnId) => handler('turn.start', {})($, { turnId, text: '' }, async () => ({ turnId }));
  // Typed while a turn runs: next() returns once the prompt is queued, before any row is stored.
  h.queue = async (text = '请检查') => {
    const submit = hooks.find((hook) => hook.event === 'prompt.submit');
    const next = Object.assign(async (e) => { next.called = true; h.entered.push(e); return h.dropNext ? { drop: 'Dropped below' } : { text: e.text }; }, { called: false });
    return submit.run($, { text, origin: { kind: 'composer' }, turnId: 'running-turn' }, next);
  };
  // The engine stores a row: the prompt as its own turn, or folded into a running turn.
  h.append = (event) => handler('session.append', event)($, event, async () => ({ uuid: event.uuid, message: event.message }));
  h.storedPrompt = (uuid, text) => h.append({ door: 'prompt', uuid, origin: { kind: 'composer' },
    message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } });
  h.folded = (uuid, text) => h.append({ door: 'delivery', uuid, origin: { kind: 'composer' },
    message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text',
      text: `<system-reminder>\nThe user sent a new message while you were working:\n${text}\n\nThis is how Claude Code surfaces messages the user sends mid-turn.\n</system-reminder>` }] } });
  h.command = (subcommand = '', arg = '') => handler('command.run', { command: 'translator' })($, { command: 'translator', args: `${subcommand} ${arg}`.trim() });
  h.start = () => handler('session.start', {})($, {}, async () => ({}));
  h.resume = () => handler('classic.SessionStart', { source: 'resume' })($, { source: 'resume' }, async () => ({}));
  h.abort = (turnId) => handler('turn.abort', {})($, { turnId }, async () => ({}));
  h.prompt = async (signal) => {
    const hook = hooks.find((hook) => hook.event === 'prompt.submit');
    const next = Object.assign(async (e) => { next.called = true; h.entered.push(e); return { text: e.text }; }, { signal, called: false });
    const e = { text: '请检查', origin: { kind: 'composer' } };
    try { return await hook.run($, e, next); } catch { return hook.handle($, e, next); }
  };
  h.band = () => handler("ui.render", { component: "AbovePrompt" })($, { component: "AbovePrompt", props: {} }, async () => ({}));
  h.pane = () => handler('ui.render', { component: 'Pane', requestId: 'translation-settings' })($, { component: 'Pane', requestId: 'translation-settings', props: {} });
  h.renderPrompt = (uuid, text, origin = { kind: 'composer' }) => handler('ui.render', { component: 'UserMessage' })($, {
    component: 'UserMessage', requestId: uuid, props: { text, origin, isExpanded: false },
  }, async () => ({ type: 'original', props: { text } }));
  // The engine stores the submitted prompt as a row while the dispatch runs.
  h.submitStored = async (uuid, text = '请检查') => {
    const submit = hooks.find((hook) => hook.event === 'prompt.submit');
    const append = handler('session.append', { door: 'prompt' });
    const next = Object.assign(async (e) => {
      next.called = true;
      h.entered.push(e);
      const message = { type: 'user', role: 'user', content: [{ type: 'text', text: e.text }] };
      await append($, { door: 'prompt', uuid, message, origin: { kind: 'composer' } }, async () => ({ uuid, message }));
      return { text: e.text };
    }, { called: false });
    return submit.run($, { text, origin: { kind: 'composer' } }, next);
  };
  h.hint = async () => (await handler('ui.render', { component: 'PromptHint' })($, { component: 'PromptHint', props: { hint: '? for shortcuts', isDraft: false, isWorking: false } }, async (e) => e)).props.tail;
  h.render = (uuid, text, props = {}) => handler("ui.render", { component: "AssistantMessage" })($, {
    component: "AssistantMessage", requestId: uuid, props: { text, isFirstOfReply: true, ...props },
  }, async () => ({ type: "original", props: { text } }));
  h.step = async (turnId, rows, signal, { beforeRows } = {}) => {
    const answer = rows.map((row) => row.text).join("\n");
    const e = { turnId, index: 0 };
    const stream = handler("turn.step", e)($, e, Object.assign(async function* () {
      await beforeRows?.();
      for (const { uuid, text } of rows) {
        const event = { uuid, door: "response", message: { type: "assistant", content: [{ type: "text", text }] } };
        const stored = await handler("session.append", event)($, event, async () => ({ uuid, message: event.message }));
        assert.deepEqual(stored, { uuid, message: event.message }, "The original response is never rewritten");
      }
      return { answer, stopReason: "end_turn", toolUses: [] };
    }, { signal }));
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
  await h.command("output", "on");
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
  const beforeStates = h.drawn();
  await h.complete("synthetic-without-a-provider-row", answer);
  assert.equal(h.drawn(), beforeStates, "A fallback without message identity publishes no inline translation");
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
  const first = h.command("input", "off");
  await firstRead.promise; // First command has read the old modes, but cannot write yet.
  const second = h.command("output", "on");
  await setImmediate(); // Drain runnable work; no elapsed-time race or sleeps.
  releaseFirst.resolve();
  await first;
  releaseSecond.resolve();
  await second;
  const status = await h.command("status");
  assert.match(status.text, /Input OFF/);
  assert.match(status.text, /Output ON/);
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
    const first = h.command("input", "toggle");
    await started.promise;
    const second = h.command("input", "toggle");
    await setImmediate();
    release.resolve();
    await Promise.all([first, second]);
    assert.match((await h.command("status")).text, /Input ON/);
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
      const first = assert.rejects(h.command("input", "off"), /Fixture failure/);
      await started.promise;
      const second = h.command("output", "on");
      await setImmediate();
      release.resolve();
      await first;
      await second;
      const status = await h.command("status");
      assert.match(status.text, failure === "refresh" ? /Input OFF/ : /Input ON/);
      assert.match(status.text, /Output ON/);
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
    const first = h.command("input", "off");
    await started.promise;
    const queued = h.command("output", "on");
    await setImmediate();
    h.sessionId = "session-b";
    const next = await h.command("instruction", "on");
    assert.match(next.text, /Input ON.*Instruction ON.*Output OFF/);
    release.resolve();
    for (const result of await Promise.all([first, queued])) assert.match(result.text, /session changed/);
    assert.deepEqual(h.statuses, [], "No status line is pinned; the prompt hint carries it");
    assert.equal(await h.hint(), "  Translator · Input + Instruction");
    h.sessionId = "session-a";
    assert.match((await h.command("status")).text, /Input ON.*Instruction OFF.*Output OFF/);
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
    const first = h.command("input", "off");
    await started.promise; // The OFF value is committed; its refresh is suspended.
    h.sessionId = "session-b";
    const next = await h.command("output", "on");
    release.resolve();
    assert.match((await first).text, /session changed/);
    assert.deepEqual(h.statuses, [], "No status line is pinned; the prompt hint carries it");
    assert.equal(await h.hint(), "  Translator · Input + Output");
    const labels = (await h.band()).props.children.at(-1).props.children.map((button) => button.props.label);
    assert.deepEqual(labels, ["Input: ON", "Instruction: OFF", "Output: ON"]);
    h.sessionId = "session-a";
    assert.match((await h.command("status")).text, /Input OFF.*Output OFF/, "The original session retains only its own update");
  });
}

const elements = (tree) => [tree, ...[tree.props?.children || []].flat().flatMap((child) => typeof child === 'object' ? elements(child) : [])];
const element = (tree, key) => elements(tree).find((node) => node.props?.key === key)?.props;
const textOf = (node) => typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : node?.props ? textOf(node.props.children) : '';
const shown = (tree, key) => textOf(elements(tree).find((node) => node.props?.key === `${key}-value`));

for (const noPersist of [false, true]) test(`Claude menu, commands, and buttons share one serialized settings store (memory=${noPersist})`, async () => {
  const h = await harness({ noPersist });
  await h.start();
  assert.deepEqual(h.registered.map((command) => command.name), ['translator']);
  assert.match((await h.command()).text, /settings opened/);
  assert.equal(h.opened[0].id, 'translation-settings');
  assert.equal(h.opened[0].closeOnEscape, true);
  const pane = await h.pane();
  const band = await h.band();
  const invalidations = h.invalidations;
  await Promise.all([
    element(pane, 'settings-input').onPress(),
    h.command('model', 'claude-sonnet-4-6[1m]'),
    element(pane, 'settings-thinking').onPress(),
    element(pane, 'settings-thinking').onPress(),
    element(band, 'translation-instruction').onPress(),
    h.command('output', 'on'),
  ]);
  assert.match((await h.command('status')).text, /Input OFF.*Instruction ON.*Output ON.*claude-sonnet-4-6\[1m\].*Thinking xhigh/);
  assert.equal(shown(await h.pane(), 'settings-thinking'), 'xhigh');
  assert.equal(shown(await h.pane(), 'settings-model'), 'claude-sonnet-4-6[1m]');
  assert.deepEqual(elements(await h.pane()).filter((node) => node.type === 'Select'), [], 'The pane has no dropdowns');
  assert.deepEqual(elements(await h.band()).filter((node) => node.type === 'Button').map((node) => [node.props.label, node.props.hotkey]),
    [['Input: OFF', '1'], ['Instruction: ON', '2'], ['Output: ON', '3']]);
  assert.ok(h.invalidations > invalidations, 'All mounted render sites are invalidated after each update');
  assert.ok(h.calls.every((call) => ['config', 'rows'].includes(call.operation)), 'Only settings reads and the display restore; never a translation');
  if (noPersist) assert.deepEqual([h.storeReads, h.storeWrites], [[], []]);
  else assert.deepEqual(h.store.get('modes:session-a'), { enabled: false, translatorModel: 'claude-sonnet-4-6[1m]', thinkingLevel: 'xhigh', appendLanguageInstruction: true, outputEnabled: true });

  h.sessionId = 'session-b';
  await h.resume();
  await element(pane, 'settings-input').onPress();
  await element(band, 'translation-instruction').onPress();
  assert.match((await h.command('status')).text, /Input ON.*Instruction OFF.*Output OFF.*follow.*Thinking medium/);
  assert.equal(h.store.has('modes:session-b'), false, 'Stale pane and band callbacks never update the new session');
});

for (const backend of ['native', 'pi']) test(`Claude ${backend} settings reject malformed updates without changing any stored field`, async () => {
  const h = await harness({ backend });
  await h.command('output', 'on');
  const previous = structuredClone([...h.store]);
  for (const args of ['cancel', 'translate off', 'status extra', 'help extra', 'input banana', 'output on extra', 'model a b',
    'model provider/', 'model /model', 'model --model', 'thinking off', 'thinking high extra', 'thinking HIGH',
    ...(backend === 'pi' ? ['model sonnet', 'model provider//model'] : [])]) {
    await h.command(args);
    assert.deepEqual([...h.store], previous, args);
  }
  for (const args of ['status', 'help', 'model', 'thinking', 'input status', 'instruction status', 'output status']) {
    await h.command(args);
    assert.deepEqual([...h.store], previous, args);
  }
  await h.command('model', backend === 'pi' ? 'provider/nested/model' : 'haiku');
  await h.command('thinking', 'max');
  assert.equal(h.store.get('modes:session-a').thinkingLevel, 'max');
  await h.command('model', 'follow');
  const pane = await h.pane();
  assert.equal(shown(pane, 'settings-model'), 'follow');
  assert.match((await h.command('status')).text, backend === 'pi' ? /follow \(Pi configured default\)/ : /follow \(current session\)/);
  if (backend === 'pi') assert.ok(JSON.stringify(pane).includes('not the Claude session model'));
  const saved = structuredClone([...h.store]);
  await element(pane, 'settings-model-id').onSubmit(' ');
  await element(pane, 'settings-model-id').onSubmit('bad model extra');
  assert.deepEqual([...h.store], saved, 'The Pane validates before writing, too');
  assert.equal(h.completions.length, 0);
});

test('Claude input env lock cannot be bypassed from commands, Pane, or band', async () => {
  const h = await harness({ locked: true });
  await h.command();
  assert.match((await h.command('input', 'on')).text, /locked OFF/);
  await element(await h.pane(), 'settings-input').onPress();
  await element(await h.band(), 'translation-input').onPress();
  assert.deepEqual([...h.store], []);
  assert.equal(shown(await h.pane(), 'settings-input'), 'LOCKED');
  assert.match((await h.command('status')).text, /TRANSLATOR_DISABLE/);
});

for (const direction of ['input', 'output']) for (const phase of ['worker', 'model', 'finish']) {
  test(`Claude Cancel button cuts ${direction} during ${phase} and rejects even a late successful result`, { timeout: 5000 }, async () => {
    const h = await harness({ native: true });
    const started = deferred(), release = deferred();
    h.completeModel = async () => {
      if (phase === 'model') { started.resolve(); await release.promise; }
      return { isAnswered: true, text: 'Late success' };
    };
    h.beforeWorker = async (req) => {
      if ((phase === 'worker' && req.operation === direction) || (phase === 'finish' && req.operation === 'finish')) {
        started.resolve(); await release.promise;
      }
    };
    const running = direction === 'input' ? h.prompt() : h.step('cancelled-turn', [{ uuid: 'cancelled-row', text: 'Original answer.' }]);
    await started.promise;
    const band = await h.band();
    assert.equal(element(band, 'translation-cancel').hotkey, '4');
    assert.deepEqual(elements(band).filter((node) => node.type === 'Button').slice(0, 3).map((node) => node.props.hotkey), ['1', '2', '3']);
    await element(band, 'translation-cancel').onPress();
    const result = await running;
    if (direction === 'input') assert.match(result.drop, /NOT sent.*cancelled/);
    else assert.equal(result, 'Original answer.');
    if (phase === 'model') assert.equal(h.completions[0].signal.aborted, true);
    else assert.ok(h.spawnClosed > 0, 'The active bridge stream is closed');
    release.resolve();
    await setImmediate();
    assert.deepEqual(h.entered, []);
    assert.deepEqual(h.notices, []);
    assert.equal(h.drawn(), 0);
    assert.equal(element(await h.band(), 'translation-cancel'), undefined);
    if (direction === 'output') {
      const calls = h.calls.length;
      await h.complete('cancelled-turn', 'Original answer.');
      assert.equal(h.calls.length, calls, 'Cancelled output is not retried through turn.complete');
    }
  });
}

for (const phase of ['state', 'notice']) test(`Claude stops advertising cancellation once a completed translation begins ${phase} publication`, { timeout: 5000 }, async () => {
  const h = await harness({ native: true });
  const translating = deferred(), releaseTranslation = deferred(), publishing = deferred(), releasePublication = deferred();
  h.completeModel = async () => {
    translating.resolve(); await releaseTranslation.promise;
    return { isAnswered: true, text: 'Complete translation' };
  };
  h[phase === 'state' ? 'beforeState' : 'beforeNotice'] = async () => {
    publishing.resolve(); await releasePublication.promise;
  };
  const running = h.step('committed-turn', [{ uuid: 'committed-row', text: 'Original answer.' }]);
  try {
    await translating.promise;
    const staleCancel = element(await h.band(), 'translation-cancel');
    assert.ok(staleCancel, 'The actual translation is cancellable');
    releaseTranslation.resolve();
    await publishing.promise;
    assert.equal(element(await h.band(), 'translation-cancel'), undefined,
      'An asynchronous, irreversible host write is not advertised as cancellable');
    await staleCancel.onPress();
    releasePublication.resolve();
    assert.equal(await running, 'Original answer.');
    assert.equal(h.drawn(), 1);
    assert.equal(h.notices.length, 1);
    assert.deepEqual(markdown(await h.render('committed-row', 'Original answer.')), [TRANSLATED]);
  } finally {
    releaseTranslation.resolve(); releasePublication.resolve();
    await running;
  }
});

for (const source of ['signal', 'turn.abort', 'session']) test(`Claude ${source} cancellation reaches both input and output controllers`, { timeout: 5000 }, async () => {
  const h = await harness({ native: true });
  const first = deferred(), second = deferred(), release = deferred();
  let calls = 0;
  h.completeModel = async () => {
    (++calls === 1 ? first : second).resolve();
    await release.promise;
    return { isAnswered: true, text: 'Late success' };
  };
  const stop = new AbortController();
  const input = h.prompt(stop.signal);
  await first.promise;
  const output = h.step('active-turn', [{ uuid: 'row', text: 'Original answer.' }], stop.signal);
  await second.promise;
  if (source === 'signal') stop.abort();
  else if (source === 'turn.abort') await h.abort('active-turn');
  else { h.sessionId = 'session-b'; await h.resume(); }
  assert.match((await input).drop, /NOT sent.*cancelled/);
  assert.equal(await output, 'Original answer.');
  assert.ok(h.completions.every((call) => call.signal.aborted));
  release.resolve();
  await setImmediate();
  assert.deepEqual(h.entered, []);
  assert.deepEqual(h.notices, []);
  assert.equal(h.drawn(), 0);
  assert.equal(element(await h.band(), 'translation-cancel'), undefined);
});

for (const direction of ['input', 'output']) test(`Claude rejects cross-session ${direction} worker results before submission or drawing`, async () => {
  const h = await harness();
  h.workerResult = () => ({ status: 'translated', text: 'Please check.', data: {
    sessionId: 'different-session', direction, original: 'Source', translated: TRANSLATED, requestId: 'wrong-session',
  } });
  if (direction === 'input') assert.match((await h.prompt()).drop, /Prompt NOT sent/);
  else assert.equal(await h.step('turn', [{ uuid: 'row', text: 'Original answer.' }]), 'Original answer.');
  assert.deepEqual(h.entered, []);
  assert.deepEqual(h.notices, []);
  assert.equal(h.drawn(), 0);
});

test('Claude draws the original Chinese under the English prompt row, display only, and links it for resume', async () => {
  const h = await harness();
  const requestId = randomUUID();
  h.workerResult = (req) => req.operation === 'input' ? { status: 'translated', text: 'Please check.',
    data: { direction: 'input', sessionId: req.sessionId, original: '请检查', translated: 'Please check.', requestId } } : undefined;
  await h.submitStored('prompt-row-1');
  assert.deepEqual(h.entered.map((e) => e.text), ['Please check.'], 'The model receives only the English');
  const drawn = JSON.stringify(await h.renderPrompt('prompt-row-1', 'Please check.'));
  assert.ok(drawn.includes('请检查') && drawn.includes('Translator · Input · original · display only'), drawn);
  assert.equal((await h.renderPrompt('another-row', 'Please check.')).type, 'original', 'Only the stored row gets the drawing');
  await setImmediate();
  assert.ok(h.calls.some((c) => c.operation === 'link' && c.row === 'prompt-row-1' && c.requestId === requestId), 'The row is linked in the session journal');
});

test('Claude rebuilds prompt and answer displays from the session journal on resume', async () => {
  const h = await harness();
  h.workerResult = (req) => req.operation === 'rows' ? { status: 'rows', rows: [
    { row: 'u-1', direction: 'input', original: '请检查', translated: 'Please check.' },
    { row: 'a-1', direction: 'output', original: 'Done.', translated: '完成。' },
  ] } : undefined;
  await h.resume();
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.ok(JSON.stringify(await h.renderPrompt('u-1', 'Please check.')).includes('请检查'));
  assert.ok(JSON.stringify(await h.render('a-1', 'Done.')).includes('完成。'));
});

// A prompt typed while a turn runs is translated at once, but next() returns when
// it is queued: the engine stores it later, folded into the running turn as a
// queued_command row (Ctrl+X Ctrl+S, or Enter at a tool boundary), or as the
// next turn's own prompt row.
const inputResult = (requestId, original = '请检查', translated = 'Please check.') => (req) => req.operation === 'input'
  ? { status: 'translated', text: translated, data: { direction: 'input', sessionId: req.sessionId, original, translated, requestId } } : undefined;
const settle = async () => { for (let i = 0; i < 5; i++) await setImmediate(); };
const shows = async (h, uuid, text, origin) => JSON.stringify(await h.renderPrompt(uuid, text, origin));
const outputCalls = (h) => h.calls.filter((c) => c.operation === 'output').length;

test('Claude draws the original under a prompt folded into the running turn, and links that row', async () => {
  const h = await harness();
  const requestId = randomUUID();
  h.workerResult = inputResult(requestId);
  assert.deepEqual(await h.queue(), { text: 'Please check.' });
  assert.equal(h.drawn(), 0, 'Nothing is stored while the prompt waits in the queue');
  await h.folded('folded-row', 'Please check.');
  const drawn = await shows(h, 'folded-row', 'Please check.');
  assert.ok(drawn.includes('请检查') && drawn.includes('Translator · Input · original · display only'), drawn);
  await settle();
  assert.ok(h.calls.some((c) => c.operation === 'link' && c.row === 'folded-row' && c.requestId === requestId), 'Linked for resume');
  assert.equal((await h.renderPrompt('later-row', 'Please check.')).type, 'original', 'A translation is placed under one row only');

});

test('Claude draws the original under a prompt queued behind a turn and stored as the next prompt', async () => {
  const h = await harness();
  const requestId = randomUUID();
  h.workerResult = inputResult(requestId, '排队的提示', 'The queued prompt.');
  await h.queue('排队的提示');
  await h.storedPrompt('next-turn-row', 'The queued prompt.');
  assert.ok((await shows(h, 'next-turn-row', 'The queued prompt.')).includes('排队的提示'));
  await settle();
  assert.ok(h.calls.some((c) => c.operation === 'link' && c.row === 'next-turn-row' && c.requestId === requestId));
});

test('Claude matches a waiting translation only on whole lines of a stored row', async () => {
  const h = await harness();
  h.workerResult = inputResult(randomUUID());
  await h.queue();
  await h.storedPrompt('longer-row', 'Please check. Then summarize the logs.');
  await h.folded('quoted-row', 'Never "Please check." again');
  assert.equal(h.drawn(), 0, 'Part of another prompt is not this prompt');
  await h.storedPrompt('exact-row', '  Please check.  \n\nA context block the engine added.');
  assert.ok((await shows(h, 'exact-row', 'Please check.')).includes('请检查'));
});

test("Claude still draws a waiting original under the person's row that shows exactly its English", async () => {
  const h = await harness();
  h.workerResult = inputResult(randomUUID());
  await h.queue();
  // A stored row in a shape this version does not recognize: the drawing falls
  // back to the row that shows exactly the translation, a prompt the person sent.
  assert.ok((await shows(h, 'unrecognized-row', 'Please check.')).includes('请检查'));
  assert.equal((await h.renderPrompt('notification-row', 'Please check.', { kind: 'task-notification' })).type, 'original');
  assert.equal((await h.renderPrompt('other-row', 'Please check again.')).type, 'original');
});

test('Claude failure originals remain immediate without a delivered user row', async () => {
  const h = await harness();
  h.workerResult = (req) => req.operation === 'input' ? { status: 'failed', error: 'Fixture failure', data: {
    direction: 'input', original: '请检查', error: 'Prompt NOT sent: Fixture failure', requestId: randomUUID(),
  } } : undefined;
  assert.match((await h.queue()).drop, /Prompt NOT sent/);
  assert.equal(h.entered.length, 0);
  assert.equal(h.notices.length, 1);
  assert.match(JSON.stringify(h.notices[0]), /请检查.*Prompt NOT sent/);
});

test('Claude forgets a translated prompt that was never stored', async () => {
  const h = await harness();
  h.workerResult = inputResult(randomUUID());
  h.dropNext = true;
  assert.ok((await h.queue()).drop, 'A plugin below dropped the prompt');
  await settle();
  await h.storedPrompt('english-row', 'Please check.');
  assert.equal(h.drawn(), 0);
  assert.equal((await h.renderPrompt('english-row', 'Please check.')).type, 'original');
});

test("Claude keeps a mid-turn prompt's original through a reload of the module", async () => {
  const h = await harness();
  const requestId = randomUUID();
  h.workerResult = inputResult(requestId);
  await h.queue();
  await h.reload(); // The translator was updated while the prompt waited in the queue.
  await h.folded('row-after-reload', 'Please check.');
  assert.ok((await shows(h, 'row-after-reload', 'Please check.')).includes('请检查'));
  await settle();
  assert.ok(h.calls.some((c) => c.operation === 'link' && c.row === 'row-after-reload' && c.requestId === requestId));
});

test('Claude translates and draws an answer once when the module reloads mid-turn', async () => {
  const h = await harness();
  await h.command('output', 'on');
  await h.turnStart('reload-turn');
  // The old copy runs the provider step; the files change while it streams, so
  // the new copy stores the reply rows and receives turn.complete.
  await h.step('reload-turn', [{ uuid: 'reply-row', text: 'Original answer.' }], undefined, { beforeRows: () => h.reload() });
  await h.complete('reload-turn', 'Original answer.');
  assert.equal(outputCalls(h), 1, 'One translation, not one per copy');
  assert.deepEqual(markdown(await h.render('reply-row', 'Original answer.')), [TRANSLATED]);
  await settle();
  assert.ok(h.calls.some((c) => c.operation === 'link' && c.row === 'reply-row'), 'Linked for resume');
});

test('Claude draws an answer whose provider step ran in a copy replaced before it translated', async () => {
  const h = await harness();
  await h.command('output', 'on');
  await h.turnStart('replaced-turn');
  await h.reload();
  await h.append({ door: 'response', uuid: 'replaced-row', message: { type: 'assistant', content: [{ type: 'text', text: 'Original answer.' }] } });
  await h.complete('replaced-turn', 'Original answer.');
  assert.equal(outputCalls(h), 1);
  assert.deepEqual(markdown(await h.render('replaced-row', 'Original answer.')), [TRANSLATED]);
});

test("Claude never places an answer under a reply row of an earlier turn", async () => {
  const h = await harness();
  await h.command('output', 'on');
  await h.append({ door: 'response', uuid: 'earlier-row', message: { type: 'assistant', content: [{ type: 'text', text: 'Original answer.' }] } });
  await h.turnStart('synthetic-turn');
  await h.complete('synthetic-turn', 'Original answer.');
  assert.equal(outputCalls(h), 1, 'The answer is translated for its notice');
  assert.equal(h.drawn(), 0, "but drawn under no row: the earlier turn's row is not this answer's");
});

test('Claude keeps memory-only session settings through a reload of the module', async () => {
  const h = await harness({ noPersist: true });
  await h.command('output', 'on');
  await h.reload();
  assert.match((await h.command('status')).text, /Output ON/);
  assert.deepEqual([h.storeReads, h.storeWrites], [[], []], 'Memory-only settings never touch the persistent store');
});
