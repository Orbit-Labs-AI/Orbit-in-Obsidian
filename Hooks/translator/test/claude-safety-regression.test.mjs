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
// `surfaces`: what draws the session; with one, an answer is translated after its turn.
async function harness({ noPersist = false, native = false, backend = 'native', locked = false, surfaces, unsupported = [] } = {}) {
  const { register } = await import(`../claude-code/hooks/register.js?safety=${++instance}`);
  let hooks = [];
  const h = { sessionId: "session-a", calls: [], completions: [], entered: [], rows: [], registered: [], opened: [], toasts: [], invalidations: 0, spawnClosed: 0,
    store: new Map(), storeReads: [], storeWrites: [], states: new Map(), notices: [], statuses: [] };
  const on = (event, match, run) => {
    if (unsupported.includes(event)) throw new Error(`Unsupported event: ${event}`);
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
      ...(surfaces && { surfaces: async () => surfaces }),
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
        if (ref.key === 'memory') await h.beforeStore?.(ref, value);
        h.states.set(stateKey(ref), value);
        return { isSet: true, version: 1 };
      },
    },
    agent: { list: async () => h.agents ?? [] },
    command: { register: async (spec) => { h.registered.push(spec); }, list: async () => { if (!h.commands) throw new Error('no list'); return h.commands; } },
    clock: { after: (ms, run) => { const timer = setTimeout(run, ms); if (ms > 0) timer.unref(); return { cancel: () => clearTimeout(timer) }; },
      now: async () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    model: { complete: async (request, options) => { h.completions.push({ request, signal: options.signal }); return await h.completeModel?.(request, options) || { isAnswered: false, reason: 'api-error' }; } },
    ui: {
      status: async (text) => { h.statuses.push({ sessionId: h.sessionId, text }); },
      invalidate: () => { h.invalidations++; }, toast: async (text) => { h.toasts.push(text); },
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
  h.$ = $;
  h.handler = handler;
  h.recover = (event, e, next) => hooks.find((hook) => hook.event === event && matches(hook.match, e)).handle($, e, next);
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
  // `h.rows` holds each row as stored: what the model reads.
  h.append = (event) => handler('session.append', event)($, event, async (row) => { h.rows.push(row); return { uuid: event.uuid, message: row.message }; });
  h.read = () => h.rows.at(-1).message.content.map((block) => block.text).join('\n');
  h.storedPrompt = (uuid, text) => h.append({ door: 'prompt', uuid, origin: { kind: 'composer' },
    message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } });
  h.folded = (uuid, text) => h.append({ door: 'delivery', uuid, origin: { kind: 'composer' },
    message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text',
      text: `<system-reminder>\nThe user sent a new message while you were working:\n${text}\n\nThis is how Claude Code surfaces messages the user sends mid-turn.\n</system-reminder>` }] } });
  h.command = (subcommand = '', arg = '') => handler('command.run', { command: 'translator' })($, { command: 'translator', args: `${subcommand} ${arg}`.trim() });
  h.start = () => handler('session.start', {})($, {}, async () => ({}));
  h.resume = () => handler('classic.SessionStart', { source: 'resume' })($, { source: 'resume', session_id: h.sessionId,
    transcript_path: `/fixture/projects/-work/${h.sessionId}.jsonl` }, async () => ({}));
  h.hasHook = (event) => hooks.some((hook) => hook.event === event);
  h.classic = (e) => handler('classic.SessionStart', { source: e.source })($, e, async () => ({}));
  // Any prompt event: by default the person's, typed while Claude is idle, never stored.
  h.submit = (e) => {
    const submit = hooks.find((hook) => hook.event === 'prompt.submit');
    const next = Object.assign(async (input) => { next.called = true; h.entered.push(input); return { text: input.text }; }, { called: false });
    return submit.run($, { origin: { kind: 'composer' }, ...e }, next);
  };
  h.prompt = async (signal) => {
    const hook = hooks.find((hook) => hook.event === 'prompt.submit');
    const next = Object.assign(async (e) => { next.called = true; h.entered.push(e); return { text: e.text }; }, { signal, called: false });
    const e = { text: '请检查', origin: { kind: 'composer' } };
    try { return await hook.run($, e, next); } catch { return hook.handle($, e, next); }
  };
  h.band = () => handler("ui.render", { component: "AbovePrompt" })($, { component: "AbovePrompt", props: {} }, async () => ({}));
  h.pane = () => handler('ui.render', { component: 'Pane', requestId: 'translation-settings' })($, { component: 'Pane', requestId: 'translation-settings', props: {} });
  h.renderPrompt = (uuid, text, origin = { kind: 'composer' }, surface = 'terminal') => handler('ui.render', { component: 'UserMessage' })($, {
    component: 'UserMessage', surface, requestId: uuid, props: { text, origin, isExpanded: false },
  }, async () => ({ type: 'original', props: { text } }));
  // The engine stores the submitted prompt as a row while the dispatch runs; `below`
  // is what hooks below this one make of its text.
  h.submitStored = async (uuid, text = '请检查', below = (entered) => entered) => {
    const submit = hooks.find((hook) => hook.event === 'prompt.submit');
    const append = handler('session.append', { door: 'prompt' });
    const next = Object.assign(async (e) => {
      next.called = true;
      h.entered.push(e);
      const message = { type: 'user', role: 'user', content: [{ type: 'text', text: below(e.text) }] };
      await append($, { door: 'prompt', uuid, message, origin: { kind: 'composer' } }, async (row) => { h.rows.push(row); return { uuid, message: row.message }; });
      return { text: e.text };
    }, { called: false });
    return submit.run($, { text, origin: { kind: 'composer' } }, next);
  };
  h.hint = async () => (await handler('ui.render', { component: 'PromptHint' })($, { component: 'PromptHint', surface: 'terminal', props: { hint: '? for shortcuts', isDraft: false, isWorking: false } }, async (e) => e)).props.tail;
  h.render = (uuid, text, props = {}) => handler("ui.render", { component: "AssistantMessage" })($, {
    component: "AssistantMessage", surface: "terminal", requestId: uuid, props: { text, isFirstOfReply: true, ...props },
  }, async () => ({ type: "original", props: { text } }));
  h.step = async (turnId, rows, signal, { beforeRows, stopReason = "end_turn", index = 0, agentId, toolUses = [] } = {}) => {
    const answer = rows.map((row) => row.text).join("\n");
    const e = { turnId, index, agentId };
    // The host passes turn.step its next step as an async generator; this stub only awaits and returns.
    // oxlint-disable-next-line require-yield
    const stream = handler("turn.step", e)($, e, Object.assign(async function* () {
      await beforeRows?.();
      for (const { uuid, text } of rows) {
        const event = { uuid, door: "response", agentId, message: { type: "assistant", content: [{ type: "text", text }] } };
        const stored = await handler("session.append", event)($, event, async () => ({ uuid, message: event.message }));
        assert.deepEqual(stored, { uuid, message: event.message }, "The original response is never rewritten");
      }
      return { answer, stopReason, toolUses };
    }, { signal }));
    let step = await stream.next();
    while (!step.done) step = await stream.next();
    assert.equal(step.value.answer, answer);
    return answer;
  };
  h.complete = (turnId, answer, extra = {}) => {
    const e = { turnId, answer, reason: "answer", isAborted: false, ...extra };
    return handler("turn.complete", e)($, e, async () => ({ text: answer }));
  };
  return h;
}

const markdown = (tree) => tree.type === "Markdown" ? [tree.props.text]
  : [tree.props?.children || []].flat().flatMap((child) => child && typeof child === "object" ? markdown(child) : []);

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
    assert.equal(h.calls.filter((req) => req.modes.enabled === false).length, 1, "The next toggle sees the first toggle's OFF value");
  });

  // A toggle reads the configuration once and shows the result of its own change.
  for (const failure of noPersist ? ["config"] : ["config", "store"]) {
    test(`Claude queued controls recover after ${failure} failure (memory=${noPersist})`, async () => {
      const h = await harness({ noPersist });
      const started = deferred(), release = deferred();
      let calls = 0;
      h.beforeWorker = async () => {
        if (++calls === 1) {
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
      assert.match(status.text, /Input ON/);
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

  test(`Claude a late update never overwrites the active session's band (memory=${noPersist})`, { timeout: 5000 }, async () => {
    const h = await harness({ noPersist });
    const started = deferred(), release = deferred();
    let held = false;
    h.beforeStore = async () => { if (!held) { held = true; started.resolve(); await release.promise; } };
    const first = h.command("input", "off");
    await started.promise; // The OFF value is being saved when the session switches.
    h.sessionId = "session-b";
    await h.command("output", "on");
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
  // No hotkeys: a digit typed into an empty prompt box would press them.
  assert.deepEqual(elements(await h.band()).filter((node) => node.type === 'Button').map((node) => [node.props.label, node.props.hotkey]),
    [['Input: OFF', undefined], ['Instruction: ON', undefined], ['Output: ON', undefined]]);
  assert.ok(h.invalidations > invalidations, 'All mounted render sites are invalidated after each update');
  assert.ok(h.calls.every((call) => ['config', 'rows', 'history'].includes(call.operation)), 'Only settings reads, the display restore and the history pass; never a translation');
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
    let band = await h.band();
    // The worker's first step shows Cancel after a moment; a model call shows it at once.
    for (let tries = 0; tries < 50 && !element(band, 'translation-cancel'); tries++) { await new Promise((resolve) => setTimeout(resolve, 20)); band = await h.band(); }
    assert.equal(element(band, 'translation-cancel').hotkey, undefined);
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

// An interrupt stops both where the turn waits for the answer (no surface draws);
// a session change stops the prompt's translation, never the answer's.
for (const source of ['signal', 'session']) test(`Claude ${source} cancellation reaches the input controller, and the output one only for an interrupt`, { timeout: 5000 }, async () => {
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
  else { h.sessionId = 'session-b'; await h.resume(); }
  assert.match((await input).drop, /NOT sent.*cancelled/);
  if (source === 'session') release.resolve();
  assert.equal(await output, 'Original answer.');
  assert.deepEqual(h.completions.map((call) => call.signal.aborted), [true, source === 'signal']);
  release.resolve();
  await setImmediate();
  assert.deepEqual(h.entered, []);
  assert.deepEqual(h.notices, [], 'No notice lands in another session');
  assert.equal(h.drawn(), source === 'signal' ? 0 : 1, "A session change keeps the answer's Chinese");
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
  assert.deepEqual(h.entered.map((e) => e.text), ['请检查'], "The typed text enters, so Claude Code's own prompt history keeps it");
  assert.equal(h.read(), 'Please check.', 'The stored row, all the model reads, is the English');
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
  await settle();
  assert.ok(JSON.stringify(await h.renderPrompt('u-1', 'Please check.')).includes('请检查'));
  assert.ok(JSON.stringify(await h.render('a-1', 'Done.')).includes('完成。'));
});

// A prompt typed while a turn runs is translated at once, but next() returns when
// it is queued: the engine stores it later, folded into the running turn as a
// queued_command row (Ctrl+X Ctrl+S, or Enter at a tool boundary), or as the
// next turn's own prompt row.
const inputResult = (requestId, original = '请检查', translated = 'Please check.') => (req) => req.operation === 'input'
  ? { status: 'translated', text: translated, data: { direction: 'input', sessionId: req.sessionId, original, translated, requestId } } : undefined;
const settle = async () => { for (let i = 0; i < 40; i++) await setImmediate(); };
const shows = async (h, uuid, text, origin) => JSON.stringify(await h.renderPrompt(uuid, text, origin));
const outputCalls = (h) => h.calls.filter((c) => c.operation === 'output').length;

test('Claude draws the original under a prompt folded into the running turn, and links that row', async () => {
  const h = await harness();
  const requestId = randomUUID();
  h.workerResult = inputResult(requestId);
  assert.deepEqual(await h.queue(), { text: '请检查' }, 'The queue holds the typed text');
  assert.equal(h.drawn(), 0, 'Nothing is stored while the prompt waits in the queue');
  await h.folded('folded-row', '请检查');
  assert.ok(h.read().includes('\nPlease check.\n') && !h.read().includes('请检查'), 'The folded row the model reads holds the English');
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
  await h.storedPrompt('next-turn-row', '排队的提示');
  assert.equal(h.read(), 'The queued prompt.');
  assert.ok((await shows(h, 'next-turn-row', 'The queued prompt.')).includes('排队的提示'));
  await settle();
  assert.ok(h.calls.some((c) => c.operation === 'link' && c.row === 'next-turn-row' && c.requestId === requestId));
});

test('Claude matches a waiting translation only on whole lines of a stored row', async () => {
  const h = await harness();
  h.workerResult = inputResult(randomUUID());
  await h.queue();
  await h.storedPrompt('longer-row', '请检查 Then summarize the logs.');
  await h.folded('quoted-row', 'Never "请检查" again');
  assert.equal(h.drawn(), 0, 'Part of another prompt is not this prompt');
  assert.ok(h.rows.every((row) => !row.message.content[0].text.includes('Please check.')), 'and is never rewritten');
  await h.storedPrompt('exact-row', '  请检查  \n\nA context block the engine added.');
  assert.equal(h.read(), '  Please check.  \n\nA context block the engine added.');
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
  await h.storedPrompt('later-row', '请检查');
  assert.equal(h.read(), '请检查', 'A prompt dropped below leaves nothing to rewrite a later row with');
  assert.equal(h.drawn(), 0);
  assert.equal((await h.renderPrompt('later-row', '请检查')).type, 'original');
});

test("Claude keeps a mid-turn prompt's original through a reload of the module", async () => {
  const h = await harness();
  const requestId = randomUUID();
  h.workerResult = inputResult(requestId);
  await h.queue();
  await h.reload(); // The translator was updated while the prompt waited in the queue.
  await h.folded('row-after-reload', '请检查');
  assert.ok(h.read().includes('\nPlease check.\n'), 'The new copy rewrites the row');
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

test('Claude has no turn.abort hook: an abort of any turn never cancels a translation', async () => {
  const h = await harness();
  assert.equal(h.hasHook('turn.abort'), false);
});

test('Claude translates an answer after its turn where a surface draws it: the turn ends at once, an interrupt leaves it, and it is drawn when done', { timeout: 5000 }, async () => {
  const h = await harness({ surfaces: ['terminal'] });
  await h.command('output', 'on');
  const translating = deferred(), release = deferred();
  h.beforeWorker = async (req) => { if (req.operation === 'output') { translating.resolve(); await release.promise; } };
  const stop = new AbortController();
  const answer = await h.step('detached-turn', [{ uuid: 'detached-row', text: 'Original answer.' }], stop.signal);
  assert.equal(answer, 'Original answer.', 'The step returns its result unchanged');
  assert.equal(outputCalls(h), 0, 'It starts once the turn completes, whose dispatch an interrupt does not end');
  await h.complete('detached-turn', 'Original answer.');
  await translating.promise;
  stop.abort(); // The person interrupts, or a later turn starts.
  assert.equal(h.drawn(), 0, 'Not drawn yet');
  release.resolve();
  await settle();
  assert.deepEqual(markdown(await h.render('detached-row', 'Original answer.')), [TRANSLATED]);
  assert.equal(h.notices.length, 1);
  assert.deepEqual(h.states.get(JSON.stringify(['session-a', 'translator', 'pending', 'session:session-a'])), [], 'Nothing left pending');
});

test('Claude Cancel still stops an answer translated after its turn', { timeout: 5000 }, async () => {
  const h = await harness({ surfaces: ['terminal'], native: true });
  const asked = deferred(), release = deferred();
  h.completeModel = async () => { asked.resolve(); await release.promise; return { isAnswered: true, text: 'Late success' }; };
  await h.step('cancel-turn', [{ uuid: 'cancel-row', text: 'Original answer.' }]);
  await h.complete('cancel-turn', 'Original answer.');
  await asked.promise;
  await element(await h.band(), 'translation-cancel').onPress();
  release.resolve();
  await settle();
  assert.equal(h.drawn(), 0);
  assert.deepEqual(h.notices, []);
  assert.equal(element(await h.band(), 'translation-cancel'), undefined);
});

test('Claude resumes an answer whose translation a reload ended', { timeout: 5000 }, async () => {
  const h = await harness({ surfaces: ['terminal'] });
  await h.command('output', 'on');
  const never = deferred();
  h.beforeWorker = async (req) => { if (req.operation === 'output' && !h.reloaded) await never.promise; };
  await h.step('reload-turn', [{ uuid: 'pending-row', text: 'Original answer.' }]);
  await h.complete('reload-turn', 'Original answer.');
  await settle();
  h.reloaded = true; // The old copy's work ended with it; the new copy runs session.start.
  await h.reload();
  await settle();
  assert.deepEqual(markdown(await h.render('pending-row', 'Original answer.')), [TRANSLATED]);
  assert.equal(h.calls.filter((c) => c.operation === 'output' && c.row === 'pending-row').length, 2, 'Asked again by the new copy');
});

test('Claude in-process /resume loads the session it switches to, once its id is current', { timeout: 5000 }, async () => {
  const h = await harness();
  h.workerResult = (req) => req.operation === 'rows' ? { status: 'rows', rows: req.sessionId === 'session-b'
    ? [{ row: 'b-1', direction: 'output', translated: '完成。' }] : [] } : undefined;
  await h.start();
  // classic.SessionStart runs while $.session.id() still names the old session.
  const e = { source: 'resume', session_id: 'session-b', transcript_path: '/fixture/projects/-work/session-b.jsonl' };
  await h.classic(e);
  setTimeout(() => { h.sessionId = 'session-b'; }, 50);
  await new Promise((resolve) => setTimeout(resolve, 250));
  await settle();
  assert.ok(h.calls.some((c) => c.operation === 'rows' && c.sessionId === 'session-b'), 'The switched-to session is restored');
  assert.ok(JSON.stringify(await h.render('b-1', 'Done.')).includes('完成。'));
  assert.equal(await h.hint(), '  Translator · Input', "The band and hint show the new session's settings");
});

// A hook of the harness's current copy, and its $, for events the helpers do not raise.
const handler = (h, event, match = {}) => h.handler(event, match);
const $ = (h) => h.$;
const translations = { '请检查': 'Please check.', '请检查日志': 'Please check the logs.', '/tmp/日志.txt 里有错误': 'There is an error in /tmp/日志.txt' };
const translateAll = (req) => req.operation === 'input' ? { status: 'translated', text: translations[req.text] ?? 'Translated.',
  data: { direction: 'input', sessionId: req.sessionId, original: req.text, translated: translations[req.text] ?? 'Translated.', requestId: randomUUID() } } : undefined;
const HAN = /[一-鿿]/u;

test('Claude stores a row the engine joined from two queued prompts in English, and draws both originals in the order sent', async () => {
  const h = await harness();
  h.workerResult = translateAll;
  await h.queue('请检查');
  await h.queue('请检查日志');
  await h.folded('joined-row', '请检查\n请检查日志');
  assert.ok(h.read().includes('\nPlease check.\nPlease check the logs.\n') && !HAN.test(h.read()), h.read());
  const drawn = await shows(h, 'joined-row', 'Please check.\nPlease check the logs.');
  assert.ok(drawn.includes('请检查\\n\\n请检查日志'), drawn);
});

test("Claude stores an idle prompt's row in English even when a hook below changed its text", async () => {
  for (const [below, stored] of [[(text) => `Re: ${text} (urgent)`, 'Re: Please check. (urgent)'],
    [(text) => `${text}\n\nSent from my phone`, 'Please check.\n\nSent from my phone'],
    [(text) => `${text} /tmp/日志.txt`, 'Please check. /tmp/日志.txt'],
    // Chinese prose would remain around the swapped text: all of it gives way.
    [() => '请检查一下', 'Please check.']]) {
    const h = await harness();
    h.workerResult = translateAll;
    await h.submitStored('changed-row', '请检查', below);
    assert.deepEqual(h.entered.map((e) => e.text), ['请检查']);
    assert.equal(h.read(), stored);
    assert.ok((await shows(h, 'changed-row', h.read())).includes('请检查'));
    assert.deepEqual(h.toasts, []);
  }
});

test('Claude warns when the stored row of an idle prompt took no English, and only then', async () => {
  const h = await harness();
  h.workerResult = translateAll;
  await h.submitStored('context-row', '请检查', () => '<system-reminder>Only context.</system-reminder>');
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0], /could not be stored in English; the model may read it as typed/);
  // A copy that did not store the row (a reload during the translation) never warns.
  assert.deepEqual(await h.submit({ text: '请检查' }), { text: '请检查' });
  assert.equal(h.toasts.length, 1);
});

test("Claude translates only the person's words of a prompt the desktop app wrapped in context blocks", async () => {
  const h = await harness();
  h.workerResult = translateAll;
  const head = '<system-reminder>\nToday is 2026-10-15. 中文提醒\n</system-reminder>\n', tail = '\n<widget_context_hint>宽度 400</widget_context_hint>';
  await h.submitStored('wrapped-row', `${head}请检查${tail}`);
  assert.deepEqual(h.calls.filter((c) => c.operation === 'input').map((c) => c.text), ['请检查']);
  assert.equal(h.read(), `${head}Please check.${tail}`, 'Context blocks stay as the app wrote them');
});

test('Claude passes command lines, meta prompts and prompts not of the person through as typed', async () => {
  const h = await harness();
  h.workerResult = translateAll;
  for (const e of [{ text: '/review 请检查' }, { text: '/translator 中文' }, { text: '请检查', isMeta: true }, { text: '请检查', command: 'review' },
    { text: '请检查', origin: { kind: 'task-notification' } }, { text: '请检查', origin: { kind: 'plugin', asUser: false } }]) {
    assert.deepEqual(await h.submit(e), { text: e.text }, JSON.stringify(e));
  }
  assert.equal(h.calls.filter((c) => c.operation === 'input').length, 0);
  // A path is not a command; a plugin's prompt sent as the person's own is the person's.
  for (const e of [{ text: '/tmp/日志.txt 里有错误' }, { text: '请检查', origin: { kind: 'plugin', asUser: true } }]) await h.submit(e);
  assert.deepEqual(h.calls.filter((c) => c.operation === 'input').map((c) => c.text), ['/tmp/日志.txt 里有错误', '请检查']);
});

test('Claude translates an answer cut at the output cap with its continuation, once, under its last row', async () => {
  const h = await harness();
  await h.command('output', 'on');
  await h.turnStart('cut-turn');
  await h.step('cut-turn', [{ uuid: 'part-1', text: 'First half' }], undefined, { stopReason: 'max_tokens' });
  assert.equal(outputCalls(h), 0, 'A cut answer waits for its continuation');
  await h.step('cut-turn', [{ uuid: 'part-2', text: 'second half.' }], undefined, { index: 1 });
  await h.complete('cut-turn', 'second half.');
  assert.deepEqual(h.calls.filter((c) => c.operation === 'output').map((c) => [c.text, c.row]), [['First half\nsecond half.', 'part-2']]);
  // A turn that ends on the cut shows what came.
  await h.turnStart('cut-only');
  await h.step('cut-only', [{ uuid: 'only-row', text: 'Cut answer' }], undefined, { stopReason: 'model_context_window_exceeded' });
  await h.complete('cut-only', 'Cut answer');
  assert.deepEqual(h.calls.filter((c) => c.operation === 'output').at(-1).row, 'only-row');
  assert.equal(outputCalls(h), 2);
});

test('Claude skips a refused step and translates each answer of a turn a Stop hook continues', async () => {
  const h = await harness();
  await h.command('output', 'on');
  await h.turnStart('stop-turn');
  await h.step('stop-turn', [{ uuid: 'refused-row', text: 'I cannot continue.' }], undefined, { stopReason: 'refusal' });
  assert.equal(outputCalls(h), 0);
  await h.step('stop-turn', [{ uuid: 'answer-1', text: 'Done.' }], undefined, { index: 1 });
  await h.step('stop-turn', [{ uuid: 'answer-2', text: 'Done.' }], undefined, { index: 2 }); // A Stop hook continued the turn.
  await h.complete('stop-turn', 'Done.');
  assert.deepEqual(h.calls.filter((c) => c.operation === 'output').map((c) => c.row), ['answer-1', 'answer-2'], 'turn.complete adds nothing');
});

test('Claude ties a fork that names no parent to the session whose rows it draws, and takes its settings', { timeout: 5000 }, async () => {
  const h = await harness();
  h.store.set('modes:session-old', { outputEnabled: true });
  h.workerResult = (req) => req.operation !== 'rows' ? undefined : req.seen?.includes('parent-row')
    ? { status: 'rows', parent: 'session-old', rows: [{ row: 'parent-row', direction: 'input', original: '请检查', translated: 'Please check.' },
      { row: 'parent-answer', direction: 'output', translated: '完成。' }] }
    : { status: 'rows', rows: [], orphan: true };
  await h.classic({ source: 'fork', session_id: h.sessionId, transcript_path: `/fixture/projects/-work/${h.sessionId}.jsonl` });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await settle();
  // The rows drawn together without a drawing are asked about in one call.
  await h.renderPrompt('unrelated-row', 'Hello.');
  await h.renderPrompt('parent-row', 'Please check.');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await settle();
  const asks = () => h.calls.filter((c) => c.operation === 'rows' && c.seen);
  assert.deepEqual(asks().map((c) => [c.seen, c.workspace, c.fork]), [[['unrelated-row', 'parent-row'], '-work', true]]);
  assert.ok((await shows(h, 'parent-row', 'Please check.')).includes('请检查'));
  assert.deepEqual(markdown(await h.render('parent-answer', 'Done.')), ['完成。']);
  assert.match((await h.command('status')).text, /Output ON/, 'The fork takes the settings of the session it continues');
  await h.renderPrompt('later-row', 'More.');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(asks().length, 1, 'Once tied, no more asks');

  // An ordinary session never asks.
  const plain = await harness();
  await plain.start();
  await plain.renderPrompt('some-row', 'Hello.');
  await plain.render('some-answer', 'Hi.');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(plain.calls.filter((c) => c.seen).length, 0);
});

test('Claude sends the English down for a prompt with an image typed while a turn runs, and still draws its original', async () => {
  const h = await harness();
  h.workerResult = translateAll;
  const submit = (attachments) => new Promise((resolve) => {
    const next = Object.assign(async (input) => { next.called = true; h.entered.push(input); return { text: input.text }; }, { called: false });
    resolve(handler(h, 'prompt.submit')($(h), { text: '请检查', origin: { kind: 'composer' }, turnId: 'running', attachments }, next));
  });
  await submit([{ type: 'image', mediaType: 'image/png' }]);
  assert.equal(h.entered.at(-1).text, 'Please check.', 'The engine keeps no rewrite of a folded row that carries media');
  await h.folded('image-row', 'Please check.');
  assert.ok((await shows(h, 'image-row', 'Please check.')).includes('请检查'));
  await submit([{ type: 'document', mediaType: 'application/pdf' }]);
  assert.equal(h.entered.at(-1).text, '请检查', 'A document keeps the typed text: its folded row takes the rewrite');
});

test("Claude warns, and draws nothing, when the engine kept no rewrite of a prompt's row", async () => {
  const h = await harness();
  h.workerResult = translateAll;
  await h.queue();
  const event = { door: 'delivery', uuid: 'kept-row', origin: { kind: 'composer' },
    message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: '请检查' }] } };
  await handler(h, 'session.append', event)($(h), event, async () => ({ uuid: 'kept-row', message: event.message }));
  assert.match(h.toasts.at(-1), /could not be stored in English/);
  assert.equal(h.drawn(), 0);
});

test('Claude loads a session again on every visit: the engine empties $.state when a session ends', { timeout: 5000 }, async () => {
  const h = await harness();
  h.workerResult = (req) => req.operation === 'rows' ? { status: 'rows', rows: [{ row: 'a-1', direction: 'output', translated: '完成。' }] } : undefined;
  await h.start();
  await settle();
  const rowsAsks = () => h.calls.filter((c) => c.operation === 'rows').length;
  assert.equal(rowsAsks(), 1);
  await handler(h, 'session.end', {})($(h), {}, async () => ({}));
  h.states.clear(); // What the engine does at a session end.
  await h.resume();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await settle();
  assert.equal(rowsAsks(), 2, '/clear then /resume back, or /branch then /resume back, restores it again');
  assert.deepEqual(markdown(await h.render('a-1', 'Done.')), ['完成。']);
});

test('Claude passes only lines the engine runs as commands through untranslated', async () => {
  const h = await harness();
  h.workerResult = translateAll;
  h.commands = [{ name: 'review' }, { name: 'skill:fix' }];
  for (const text of ['/review 请检查', '/skill:fix 请修复']) assert.deepEqual(await h.submit({ text }), { text });
  assert.equal(h.calls.filter((c) => c.operation === 'input').length, 0);
  for (const text of ['/tmp 下面有什么文件？', '/看看这个目录', '/revew 请检查一下']) await h.submit({ text });
  assert.deepEqual(h.calls.filter((c) => c.operation === 'input').map((c) => c.text), ['/tmp 下面有什么文件？', '/看看这个目录', '/revew 请检查一下']);
});

test('Claude hands a queued prompt an interrupt abandoned mid-translation back down instead of dropping it', { timeout: 5000 }, async () => {
  const h = await harness();
  const started = deferred();
  h.beforeWorker = async (req) => { if (req.operation === 'input') { started.resolve(); await new Promise(() => {}); } };
  const stop = new AbortController();
  const next = Object.assign(async (input) => { next.called = true; h.entered.push(input); return { text: input.text }; }, { signal: stop.signal, called: false });
  const pending = handler(h, 'prompt.submit')($(h), { text: '请检查', origin: { kind: 'composer' }, turnId: 'running' }, next);
  await started.promise;
  stop.abort(); // Stop, or Send now
  assert.deepEqual(await pending, { text: '请检查' }, 'The engine keeps it queued and submits it again');
  // Cancel drops it as before.
  const own = await harness();
  const asked = deferred();
  own.beforeWorker = async (req) => { if (req.operation === 'input') { asked.resolve(); await new Promise(() => {}); } };
  const dropped = own.queue();
  await asked.promise;
  await new Promise((resolve) => setTimeout(resolve, 300)); // The button shows after a moment.
  await element(await own.band(), 'translation-cancel').onPress();
  assert.match((await dropped).drop, /NOT sent/);
});

test("Claude's settings UserPromptSubmit hooks read the English the model reads; the typed text enters", async () => {
  const h = await harness();
  h.workerResult = translateAll;
  let seen;
  const next = Object.assign(async (input) => {
    next.called = true;
    h.entered.push(input);
    await handler(h, 'classic.UserPromptSubmit', {})($(h), { hook_event_name: 'UserPromptSubmit', prompt: input.text }, async (e) => { seen = e.prompt; return {}; });
    return { text: input.text };
  }, { called: false });
  await handler(h, 'prompt.submit')($(h), { text: '请检查', origin: { kind: 'composer' } }, next);
  assert.deepEqual([h.entered[0].text, seen], ['请检查', 'Please check.']);
});

test("Claude stores an SDK prompt whose words span several text blocks as one block of English", async () => {
  const h = await harness();
  h.workerResult = (req) => req.operation === 'input' ? { status: 'translated', text: 'Please check the queued prompt.',
    data: { direction: 'input', sessionId: req.sessionId, original: req.text, translated: 'Please check the queued prompt.', requestId: randomUUID() } } : undefined;
  const append = handler(h, 'session.append', { door: 'prompt' });
  const next = Object.assign(async (input) => {
    next.called = true;
    const message = { type: 'user', role: 'user', content: [{ type: 'text', text: '请检查' }, { type: 'image' }, { type: 'text', text: '排队的提示' }] };
    await append($(h), { door: 'prompt', uuid: 'spread-row', message, origin: { kind: 'sdk' } }, async (row) => { h.rows.push(row); return { uuid: 'spread-row', message: row.message }; });
    return { text: input.text };
  }, { called: false });
  await handler(h, 'prompt.submit')($(h), { text: '请检查\n排队的提示', origin: { kind: 'sdk' } }, next);
  assert.deepEqual(h.rows.at(-1).message.content, [{ type: 'image' }, { type: 'text', text: 'Please check the queued prompt.' }]);
});

test('Claude in memory-only mode gives a branch the settings set earlier in the same process', { timeout: 5000 }, async () => {
  const h = await harness({ noPersist: true });
  await h.command('output', 'on');
  h.workerResult = (req) => req.operation === 'rows' && req.sessionId === 'session-b' ? { status: 'rows', rows: [], parent: 'session-a' } : undefined;
  h.sessionId = 'session-b';
  await h.classic({ source: 'resume', session_id: 'session-b', transcript_path: '/fixture/projects/-work/session-b.jsonl' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await settle();
  assert.match((await h.command('status')).text, /Output ON/);
  assert.deepEqual([h.storeReads, h.storeWrites], [[], []]);
});

test('Claude skips an answer another copy of the mod translated, and holds its lease while it translates one', { timeout: 5000 }, async () => {
  const h = await harness({ surfaces: ['terminal'] });
  await h.command('output', 'on');
  h.workerResult = (req) => req.operation === 'lease' ? { status: 'done' } : undefined;
  await h.step('lease-turn', [{ uuid: 'lease-row', text: 'Original answer.' }]);
  await h.complete('lease-turn', 'Original answer.');
  await settle();
  assert.equal(outputCalls(h), 0, 'A reload\'s old copy, still alive, translated it');
  h.workerResult = (req) => req.operation === 'lease' ? { status: 'held' } : undefined;
  const closed = h.spawnClosed;
  await h.step('next-turn', [{ uuid: 'next-row', text: 'Another answer.' }]);
  await h.complete('next-turn', 'Another answer.');
  await settle();
  assert.deepEqual(h.calls.filter((c) => c.operation === 'output').map((c) => [c.row, c.lease]), [['next-row', 'next-turn:0']]);
  assert.ok(h.spawnClosed > closed, 'The lease is released once the answer is done');
});

for (const name of ['AskUserQuestion', 'ExitPlanMode']) test(`Claude translates the visible answer before ${name} settles, without touching the tool`, async () => {
  const h = await harness({ surfaces: ['desktop'] });
  await h.command('output', 'on');
  const toolUses = [{ id: `toolu_${name}`, name, input: { opaque: 'keep exactly' } }];
  const before = structuredClone(toolUses);
  await h.step('selection-turn', [{ uuid: 'selection-row', text: 'Choose how to continue.' }], undefined, { stopReason: 'tool_use', toolUses });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await settle();
  assert.equal(outputCalls(h), 1, 'Does not wait for the selection to end the turn');
  assert.deepEqual(toolUses, before);
  assert.deepEqual(markdown(await h.render('selection-row', 'Choose how to continue.')), [TRANSLATED]);
  await h.complete('selection-turn', 'Choose how to continue.');
  await settle();
  assert.equal(outputCalls(h), 1, 'The fallback cannot translate the same answer again');
});

test('Claude leaves operational tool chatter and mixed selection/work steps untranslated', async () => {
  const h = await harness();
  await h.command('output', 'on');
  for (const names of [['Read'], ['AskUserQuestion', 'Bash']]) {
    await h.step(names.join('-'), [{ uuid: names.join('-'), text: 'Reading before deciding.' }], undefined,
      { stopReason: 'tool_use', toolUses: names.map((name) => ({ name, id: name, input: {} })) });
  }
  assert.equal(outputCalls(h), 0);
});

test('Claude draws translated choices above exactly one untouched question and never rewrites the selection', async () => {
  const h = await harness();
  await h.command('output', 'on');
  const e = { tool: 'AskUserQuestion', tool_use_id: 'toolu_question', questions: [{ question: 'Which option?', header: 'Choice', multiSelect: false,
    options: [{ label: 'Review', description: 'Read the patch.' }, { label: 'Stop', description: 'Keep it unchanged.' }] }] };
  const result = { result: { answers: { 'Which option?': 'Review' } } }, original = structuredClone(e);
  assert.equal(await h.handler('tool.call', e)(h.$, e, async (down) => { assert.deepEqual(down, original); return result; }), result);
  const render = { component: 'AskUserQuestion', surface: 'terminal', requestId: e.tool_use_id, props: { tool: e.tool, questions: e.questions } };
  const engine = { type: 'engine', ref: 123 };
  await h.handler('ui.render', render)(h.$, render, async () => engine);
  await settle();
  const tree = await h.handler('ui.render', render)(h.$, render, async (down) => { assert.deepEqual(down, render); return engine; });
  assert.ok(JSON.stringify(tree).includes(JSON.stringify(TRANSLATED)));
  assert.deepEqual(markdown(tree), [], 'Question annotations use bounded Text on older desktop engines');
  assert.equal(tree.props.children.at(-1), engine);
  assert.equal(JSON.stringify(tree).match(/"ref":123/g)?.length, 1);
  assert.deepEqual(e, original);
  assert.equal(h.calls.find((call) => call.operation === 'output').row, undefined, 'No invented assistant UUID');
});

const spawnTask = (h, e, signal) => {
  const hook = h.handler('agent.spawn', e), next = Object.assign(async (down) => { next.called = true; h.entered.push(down); return { agentId: 'child-a', model: 'child-model' }; }, { signal, called: false });
  return hook(h.$, e, next).catch(() => h.recover('agent.spawn', e, next));
};
const translatedTask = (req) => req.operation === 'input' ? { status: 'translated', text: 'Please check `报告.md`.', data: {
  direction: 'input', original: req.text, translated: 'Please check `报告.md`.', requestId: 'task-input', sessionId: req.sessionId,
} } : undefined;

for (const extra of [{}, { background: true }, { isTeammate: true }, { parentAgentId: 'parent-child' }]) test(`Claude translates task input, not routing or permissions: ${JSON.stringify(extra)}`, async () => {
  const h = await harness();
  h.workerResult = translatedTask;
  const event = { tool_use_id: 'toolu_agent', prompt: '请检查 `报告.md`。', description: '检查报告', subagentType: 'Explore', parentModel: 'parent-model',
    model: 'child-model', background: false, fork: false, permissionMode: 'plan', name: 'scout', cwd: '/fixture', ...extra };
  const before = structuredClone(event);
  await spawnTask(h, event);
  assert.deepEqual(h.entered, [{ ...before, prompt: 'Please check `报告.md`.' }]);
  assert.deepEqual(event, before);
  assert.equal(h.calls.filter((call) => call.operation === 'input').length, 1);
  assert.equal(h.calls.find((call) => call.operation === 'input').model, 'child-model');
  assert.ok(h.notices.every((notice) => notice.type === 'system'));
});

for (const text of ['Inspect the report.', '请检查。\nDo not edit files.']) test(`Claude task preview is Chinese, submitted instruction stays English, and human history stays original: ${text}`, async () => {
  const h = await harness();
  const submitted = text.startsWith('请') ? 'Please inspect.\nDo not edit files.' : text;
  const chinese = text.startsWith('请') ? '请检查。\n不要修改文件。' : '检查报告。';
  h.workerResult = (req, config) => (!config.enabled && ['input', 'task-display'].includes(req.operation)) || (req.operation === 'input' && !/[\p{Script=Han}]/u.test(req.text)) ? { status: 'skipped', text: req.text }
    : req.operation === 'input' ? { status: 'translated', text: submitted,
    data: { direction: 'input', original: req.text, translated: submitted, submitted, requestId: 'input', sessionId: req.sessionId } }
    : req.operation === 'task-display' ? config.enabled ? { status: 'translated', text: chinese,
      data: { direction: 'output', inputDisplay: true, original: req.text, translated: chinese, submitted: req.submitted, requestId: 'preview', sessionId: req.sessionId } }
      : { status: 'skipped', text: req.text } : undefined;
  const event = { tool_use_id: 'english-agent', prompt: text, parentModel: 'fixture' };
  await spawnTask(h, event);
  assert.equal(h.entered.at(-1).prompt, submitted);
  assert.equal(h.calls.filter((call) => call.operation === 'task-display').length, 1);
  assert.equal(h.calls.find((call) => call.operation === 'task-display').submitted, submitted);
  const draw = { component: 'ToolUse', surface: 'desktop', requestId: 'english-agent', props: { tool: 'Agent', tool_use_id: 'english-agent' } };
  const native = { type: 'engine', ref: 42 };
  const rendered = await h.handler('ui.render', draw)(h.$, draw, async () => native);
  assert.deepEqual(markdown(rendered), [chinese]);
  assert.equal(JSON.stringify(rendered).match(/"ref":42/g)?.length, 1);
  assert.equal(event.prompt, text);
  assert.ok(h.notices.some((row) => JSON.stringify(row).includes(JSON.stringify(text).slice(1, -1))));
  const original = 'My exact English prompt.  \nKeep these bytes.';
  await h.submitStored('human-english', original);
  assert.equal((await h.renderPrompt('human-english', original)).props.text, original);
  assert.equal(h.read(), original);
  await h.command('input', 'off');
  const count = h.calls.filter((call) => call.operation === 'task-display').length;
  await spawnTask(h, { ...event, tool_use_id: 'disabled' });
  assert.equal(h.entered.at(-1).prompt, text);
  assert.equal(h.calls.filter((call) => call.operation === 'task-display').length, count + (text.startsWith('请') ? 0 : 1));
});

for (const noPersist of [false, true]) test(`Claude remembers completed foreground children across reload and prepares a resumed send only once (memory=${noPersist})`, async () => {
  const h = await harness({ noPersist });
  h.workerResult = translatedTask;
  await spawnTask(h, { prompt: '请检查 `报告.md`。', parentModel: 'fixture', tool_use_id: 'initial' });
  await h.reload();
  h.agents = []; // The real host omits completed foreground agents from list().
  h.calls.length = 0;
  const e = { to: 'child-a', text: '请检查 `报告.md`。', origin: { kind: 'model' } };
  await h.handler('session.send', e)(h.$, e, async (down) => {
    assert.equal(down.text, 'Please check `报告.md`.');
    // The engine raises spawn again, but ignores prompt rewrites on this path.
    await spawnTask(h, { prompt: down.text, parentModel: 'fixture', tool_use_id: 'resume' });
    return { isDelivered: true };
  });
  assert.equal(h.calls.filter((r) => r.operation === 'input').length, 1);
  assert.equal(h.calls.filter((r) => r.operation === 'task-display').length, 0);
  assert.equal(h.storeWrites.some((key) => key.includes(':child:')), !noPersist);
  const calls = h.calls.length;
  const peer = { ...e, agentId: 'other-child' };
  await h.handler('session.send', peer)(h.$, peer, async (down) => { assert.deepEqual(down, peer); return { isDelivered: true }; });
  assert.equal(h.calls.length, calls, 'Remembered identities do not translate peer messages');
});

test('Claude previews identifiable English parent-to-child follow-ups, not peers or returned reports', async () => {
  const h = await harness();
  h.agents = [{ id: 'child-a', name: 'scout' }, { id: 'nested-a', name: 'nested', parentId: 'child-a' }];
  h.workerResult = (req) => req.operation === 'task-display' ? { status: 'translated', text: '继续检查。', data: {
    direction: 'output', inputDisplay: true, original: req.text, translated: '继续检查。', submitted: req.submitted, requestId: 'follow-up', sessionId: req.sessionId,
  } } : undefined;
  for (const [to, agentId] of [['scout', undefined], ['nested', 'child-a'], ['scout', 'nested-a'], ['external-session', undefined]]) {
    const event = { to, agentId, text: 'Continue inspecting.', origin: { kind: 'model' } };
    await h.handler('session.send', event)(h.$, event, async (down) => { assert.deepEqual(down, event); return { isDelivered: true }; });
  }
  assert.equal(h.calls.filter((call) => call.operation === 'task-display').length, 2);
  const draw = { component: 'ToolResult', requestId: 'result', props: { tool: 'Agent', output: { agentId: 'child-a', status: 'completed', content: [{ type: 'text', text: 'Done.' }] } } };
  assert.deepEqual(markdown(await h.handler('ui.render', draw)(h.$, draw, async () => ({ type: 'engine' }))), ['继续检查。']);
});

for (const cancel of [false, true, 'worker']) test(`Claude English task preview failure cannot change the submitted instruction; cancellation blocks (cancel=${cancel})`, async () => {
  const h = await harness(), reached = deferred(), release = deferred(), stop = new AbortController();
  h.workerResult = (req) => req.operation === 'task-display' ? { status: cancel === 'worker' ? 'cancelled' : 'failed', error: 'fixture display offline' } : undefined;
  h.beforeWorker = async (req) => { if (req.operation === 'task-display') { reached.resolve(); await release.promise; } };
  const event = { tool_use_id: 'failure', prompt: 'Inspect the report.' }, pending = spawnTask(h, event, stop.signal);
  await reached.promise;
  if (cancel === true) stop.abort();
  release.resolve();
  const result = await pending;
  if (cancel) { assert.match(result.deny, /NOT sent/); assert.deepEqual(h.entered, []); }
  else { assert.deepEqual(h.entered, [event]); assert.ok(h.toasts.some((text) => /English task retained/.test(text))); }
});

test('Claude refuses an unrewritable workflow task only when Input needs its translation', async () => {
  const h = await harness(), e = { prompt: '请检查', workflow: 'fixture-workflow', parentModel: 'fixture' };
  assert.match((await spawnTask(h, e)).deny, /cannot rewrite workflow/);
  assert.deepEqual(h.entered, []);
  await h.command('input', 'off');
  assert.equal((await spawnTask(h, e)).agentId, 'child-a');
  assert.deepEqual(h.entered, [e]);
  assert.equal(h.calls.filter((call) => call.operation === 'input').length, 0);
});

test('Claude never retries downstream task or selection side effects after an error', async () => {
  const h = await harness();
  for (const [event, e] of [['agent.spawn', { prompt: 'An English task' }], ['session.send', { text: 'An English follow-up', to: 'child-a' }],
    ['tool.call', { tool: 'AskUserQuestion', tool_use_id: 'question', questions: [] }]]) {
    let calls = 0;
    const next = Object.assign(async () => { next.called = true; calls++; throw new Error('Downstream failed'); }, { called: false });
    await assert.rejects(async () => {
      try { return await h.handler(event, e)(h.$, e, next); }
      catch { return h.recover(event, e, next); }
    }, /Downstream/);
    assert.equal(calls, 1);
  }
});

test('Claude translates only parent-to-child follow-ups; child reports, peer messages and unknown recipients stay byte-identical', async () => {
  const h = await harness();
  h.workerResult = translatedTask;
  h.agents = [{ id: 'child-a', name: 'scout' }, { id: 'nested-a', name: 'nested', parentId: 'child-a' }];
  for (const [to, agentId, translated] of [['scout', undefined, true], ['child-a', undefined, true], ['nested', 'child-a', true],
    ['main', 'child-a', false], ['scout', 'nested-a', false], ['external-session', undefined, false], ['nested', undefined, false]]) {
    const event = { to, agentId, text: '请检查 `报告.md`。', origin: { kind: 'model' } }, answer = { isDelivered: true };
    const result = await h.handler('session.send', event)(h.$, event, async (down) => {
      assert.deepEqual(down, { ...event, text: translated ? 'Please check `报告.md`.' : event.text }); return answer;
    });
    assert.equal(result, answer);
  }
  assert.equal(h.calls.filter((call) => call.operation === 'input').length, 3);
});

test('Claude task input fails closed on translation failure, cancellation and a session change', async () => {
  for (const failure of ['failed', 'cancelled', 'changed']) {
    const h = await harness(), release = deferred(), reached = deferred(), stop = new AbortController();
    h.workerResult = (req) => req.operation === 'input' ? { status: 'failed', error: 'fixture offline' } : undefined;
    h.beforeWorker = async (req) => { if (req.operation === 'input' && failure !== 'failed') { reached.resolve(); await release.promise; } };
    const run = spawnTask(h, { prompt: '请检查', tool_use_id: 'blocked', parentModel: 'model' }, stop.signal);
    if (failure !== 'failed') { await reached.promise; if (failure === 'cancelled') stop.abort(); else h.sessionId = 'session-b'; release.resolve(); }
    assert.ok((await run).deny);
    assert.deepEqual(h.entered, []);
  }
});

test('Claude parallel child reports are display-only, isolated by agent/turn, and survive reload without translating raw steps', async () => {
  const h = await harness({ surfaces: ['terminal'] });
  await h.command('output', 'on');
  for (const agentId of ['child-a', 'child-b']) {
    await h.step('same-turn-id', [{ uuid: `${agentId}-row`, text: 'Done.' }], undefined, { agentId });
  }
  assert.equal(outputCalls(h), 0, 'Use the final delivered child report, not pre-review provider text');
  const oldComplete = h.handler('turn.complete', {});
  await h.reload();
  const original = { reason: 'answer', isAborted: false, answer: 'Done.', turnId: 'same-turn-id', agentId: 'child-a' };
  const returned = { text: 'Unchanged parent-visible child result' };
  assert.equal(await oldComplete(h.$, original, async (down) => { assert.deepEqual(down, original); return returned; }), returned);
  await settle(); // The real worker's cross-copy lease is covered separately.
  await h.complete('same-turn-id', 'Done.', { agentId: 'child-b' });
  await settle();
  assert.deepEqual(h.calls.filter((call) => call.operation === 'output').map((call) => [call.agentId, call.row]),
    [['child-a', 'child-a-row'], ['child-b', 'child-b-row']]);
  await h.complete('same-turn-id', 'Done.', { agentId: 'child-a' });
  await settle();
  assert.equal(outputCalls(h), 2);
  assert.deepEqual(markdown(await h.render('child-a-row', 'Done.')), [TRANSLATED]);
  assert.deepEqual(markdown(await h.render('child-b-row', 'Done.')), [TRANSLATED]);
  const event = { component: 'ToolResult', surface: 'terminal', requestId: 'toolu_agent', props: { tool: 'Agent', output: {
    status: 'completed', agentId: 'child-a', content: [{ type: 'text', text: 'Done.' }], usage: { output_tokens: 5 }, metadata: 'untouched' } } };
  const before = structuredClone(event), engine = { type: 'engine', ref: 1 };
  const draw = await h.handler('ui.render', event)(h.$, event, async (down) => { assert.deepEqual(down, before); return engine; });
  assert.deepEqual(markdown(draw), [TRANSLATED]);
  assert.deepEqual(event, before);
  await h.complete('resumed-turn', 'Done.', { agentId: 'child-a' });
  await settle();
  assert.equal(h.calls.filter((call) => call.operation === 'output').at(-1).row, undefined, 'A previous child turn is not a row identity');
});

test('Claude retries stale conditional writes for parallel selection and child state', async () => {
  const h = await harness({ surfaces: ['terminal'] }), missed = new Set(), retried = new Set();
  const set = h.$.state.set;
  h.$.state.set = async (ref, value, options) => {
    if (['pending', 'handled', 'tasks'].includes(ref.key)) {
      assert.equal(options?.ifVersion, 0, 'Display work must not overwrite a stale dispatch snapshot');
      if (!missed.has(ref.key)) { missed.add(ref.key); return { isSet: false, version: 1 }; }
      retried.add(ref.key);
    }
    return set(ref, value);
  };
  await h.command('output', 'on');
  await Promise.all([
    h.complete('parallel-child', 'A finished child report.', { agentId: 'child-a' }),
    h.step('selection', [{ uuid: 'question-answer', text: 'Choose the next action.' }], undefined,
      { toolUses: [{ name: 'ExitPlanMode', input: {} }], stopReason: 'tool_use' }),
  ]);
  await settle();
  assert.equal(outputCalls(h), 2);
  assert.deepEqual([...retried].sort(), ['handled', 'pending', 'tasks']);
  assert.deepEqual(markdown(await h.render('question-answer', 'Choose the next action.')), [TRANSLATED]);
});

test('Claude aborted child reports never translate and optional event rejection cannot disable ordinary hooks', async () => {
  const h = await harness({ unsupported: ['agent.spawn', 'session.send'] });
  await h.command('output', 'on');
  await h.complete('aborted-child', 'Partial report.', { agentId: 'child-a', isAborted: true, reason: 'aborted' });
  assert.equal(outputCalls(h), 0);
  await h.step('main', [{ uuid: 'main-row', text: 'The main answer remains available.' }]);
  assert.equal(outputCalls(h), 1);
  assert.ok(h.hasHook('prompt.submit'));
});
