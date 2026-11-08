import { needsTranslation } from './literals.js';
import { createRecall } from './recall.js';
import { COMMAND, compactStatus, DEFAULTS, displayLabel, FEATURES, featureState, FIELDS, LOCKED, modeValue, noticeTitle, THINKING_LEVELS, TOOL } from './features.js';
import { applySettings, COMMAND_SPEC, HELP, modelSetting, parseCommand, summary } from './settings.js';

// Tested on Claude Code 2.1.292 and later, in the terminal and as the desktop app
// draws; docs/testing.md records the versions of each release. Of the rows this
// mod appends, only a system notice is guaranteed absent from model context.
const SETTINGS_PANE = 'translation-settings';
// Pane presses step to the next value inside the serialized queue, so quick
// repeated presses advance from the committed value. A typed command cannot pass it.
const NEXT = Symbol('next');
const MODEL_CYCLE = ['follow', 'haiku', 'sonnet', 'opus'];
const following = (cycle, value) => cycle[(cycle.indexOf(value) + 1) % cycle.length];
let bridgePath; // The bridgePath option; otherwise the worker beside this module.
const memoryModes = new Map();
const modeUpdates = new Map();
const waitingUpdates = new Map();
const recallUpdates = new Map();
const pendingUpdates = new Map();
const paneMessages = new Map();
const active = new Map();
let visible = { ...DEFAULTS };
let visibleLocked = false;
let visibleSessionId;
const completedOutputs = new Map();
const ANSWERS = { plugin: 'translator', key: 'answers' };
const PROMPTS = { plugin: 'translator', key: 'prompts' };
// Once a transcript message holds more than one content block (a prompt with a
// pasted image, for one), Claude Code draws that message and every later one under
// a block id: the row's uuid cut to 24 characters, then the block's index in 12
// hex digits. A drawing is kept under the row's uuid and under that block id.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const blockId = (uuid, block) => `${uuid.slice(0, 24)}${block.toString(16).padStart(12, '0')}`;
const rowIds = (uuid, block = 0) => UUID.test(uuid)
  ? [...new Set([uuid, blockId(uuid, Number.isSafeInteger(block) && block >= 0 ? block : 0)])] : [uuid];
const setAnswer = ($, uuid, value, block) => Promise.all(rowIds(uuid, block).map((id) => $.state.set({ ...ANSWERS, id: `row:${id}` }, value)));
const setPrompt = ($, uuid, value, block) => Promise.all(rowIds(uuid, block).map((id) => $.state.set({ ...PROMPTS, id: `row:${id}` }, value)));
const TASKS = { plugin: 'translator', key: 'tasks' }; // tool/agent display records, never tool results
const taskUpdates = new Map();
const loopMember = (sessionId, agentId) => agentId ? `${member(sessionId)}:agent:${agentId}` : member(sessionId);
const loopKey = (sessionId, agentId) => `${sessionId}:${agentId ?? ''}`;
// Claude Code reloads this module whenever its files change (an update, a branch
// switch), mid-turn too: the old copy finishes the hooks it is running while the
// new one, with fresh variables, takes every later event. What both copies must
// agree on lives in $.state, keyed by session and, where needed, agent/turn:
const WAITING = { plugin: 'translator', key: 'waiting' }; // translated prompts not stored yet
const REPLY = { plugin: 'translator', key: 'reply' }; // this turn's last reply row
const HANDLED = { plugin: 'translator', key: 'handled' }; // the answer steps taken for translation
const PENDING = { plugin: 'translator', key: 'pending' }; // answers taken but not translated yet
const MEMORY = { plugin: 'translator', key: 'memory' }; // settings under TRANSLATOR_NO_PERSIST=1
const RECALL = { plugin: 'translator', key: 'recall' }; // original/translation pairs for the prompt history
const member = (sessionId) => `session:${sessionId}`;
// This copy of the module, as the answers it translates name it.
const COPY = Math.random().toString(36).slice(2);
// This copy's own list of translated prompts waiting for their stored row.
const waitingPrompts = new Map();
const recalls = new Map();
const recallFor = (sessionId) => {
  if (!recalls.has(sessionId)) recalls.set(sessionId, createRecall());
  return recalls.get(sessionId);
};
// Sessions a remote surface (the desktop app) has drawn rows of in this copy.
const remoteSessions = new Set();
const WAITING_LIMIT = 20;
// Prompts in the person's own words: the only ones translated, and the only rows drawn.
const PEOPLE = ['composer', 'sdk', 'bridge', 'scheduled-trigger'];
const isPerson = (origin) => PEOPLE.includes(origin?.kind) || (origin?.kind === 'plugin' && origin.asUser === true);
// A command, skill or template line runs as the engine's command, which never takes
// a rewrite of its line, so its arguments go out as typed. A line that only starts
// with a slash (a path, a typo) is the person's prompt.
async function isCommand($, e, text) {
  if (e.command) return true;
  const name = /^\/([^\s/]+)(?:\s|$)/u.exec(text)?.[1];
  if (!name) return false;
  try { return (await $.command.list()).some((command) => command.name === name); } catch { return true; }
}
const stepRows = new Map(); // one active provider step per session/agent loop
let historyRestored; // the history file's pass of this copy of the module

// Serialize work per key. A rejected operation cannot poison the queue or block
// another key.
function serialized(queues, key, run) {
  const pending = (queues.get(key) || Promise.resolve()).then(run);
  const settled = pending.catch(() => {});
  queues.set(key, settled);
  return pending.finally(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
}
async function rememberRecall($, sessionId, data) {
  const record = { original: data.original, translated: data.translated, submitted: data.submitted, requestId: data.requestId,
    model: data.model, thinkingLevel: data.thinkingLevel };
  recallFor(sessionId).remember(record);
  try {
    await serialized(recallUpdates, sessionId, async () => {
      const { value } = await $.state.get({ ...RECALL, id: member(sessionId) });
      const records = (Array.isArray(value) ? value : []).filter((entry) => entry.requestId !== record.requestId);
      await $.state.set({ ...RECALL, id: member(sessionId) }, [...records, record].slice(-250));
    });
  } catch { /* The prompt history keeps the typed text whether or not these pairs are kept. */ }
}
// The engine puts a stored row's English back in the box (Esc cancelling a sent
// prompt, a rewind, an entry not yet restored in the history file): checked once
// each time the box goes from empty to a draft, and replaced by the original when
// known. A read and a fill, no more, so the original lands before the next frame.
const drafts = new Map();
let ownFill;
async function restoreOriginal($, sessionId) {
  const recall = recallFor(sessionId);
  if (!recall.hasEnglish()) return;
  const { text } = await $.prompt.read();
  const record = recall.originalOf(text);
  if (!record) return;
  ownFill = record.original;
  try { await $.prompt.fill({ text: record.original, mode: 'replace' }); } finally { ownFill = undefined; }
}
// The entire read/modify/write/refresh of session settings, memory-only mode included.
const inSessionQueue = (sessionId, run) => serialized(modeUpdates, sessionId, run);
async function modesFor($, sessionId) {
  if (await $.env.get('TRANSLATOR_NO_PERSIST') !== '1') return (await $.store.get(`modes:${sessionId}`)) || {};
  // Memory only: $.state keeps the settings for this run of Claude Code, through reloads.
  if (!memoryModes.has(sessionId)) {
    const { value } = await $.state.get({ ...MEMORY, id: member(sessionId) });
    if (!memoryModes.has(sessionId)) memoryModes.set(sessionId, value && typeof value === 'object' ? value : {});
  }
  return memoryModes.get(sessionId);
}
async function sessionModel($) {
  try { return (await $.session.model()) || null; } catch { return null; }
}
async function abortable(promise, signal) {
  if (!signal) return promise;
  let abort;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      abort = () => reject(new Error('Translation cancelled'));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    })]);
  } finally { signal.removeEventListener('abort', abort); }
}
// The worker shipped beside this module, so a copy of the mod (a --plugin-dir
// checkout, a moved install) never runs another copy's worker.
async function workerFile($) {
  if (!bridgePath) {
    let root;
    try { root = $.plugin.root; } catch { /* A host without $.plugin: the installed link below. */ }
    bridgePath = typeof root === 'string' && root ? `${root.replace(/\/+$/, '')}/bridge.mjs`
      : `${await $.env.get('HOME')}/.agents/hooks/translator/claude-code/bridge.mjs`;
  }
  return bridgePath;
}
// Worker calls without a signal (config and rows) end after this long. A
// translation, finish included, passes its signal instead and has no fixed limit.
const WORKER_CALL_MS = 125000;
async function invoke($, payload, signal, timeoutMs = WORKER_CALL_MS) {
  if (signal?.aborted) throw new Error('Translation cancelled');
  const file = await workerFile($), input = JSON.stringify(payload);
  let stdout, exitCode;
  if (!signal) {
    const result = await $.process.run(['node', file], { stdin: input, timeoutMs });
    if (result.isStdoutTruncated) throw new Error('Translation worker output was truncated');
    ({ stdout, exitCode } = result);
  } else {
    // 2.1.292 supports stream.return(), not a process.run signal. Closing it
    // kills the fixed worker; SIGTERM aborts the bridge's optional Pi child.
    // No fixed time limit: a set timeoutMs bounds each model request, and
    // cancelling the translation closes the worker.
    const stream = $.process.spawn({ argv: ['node', file], input });
    stream.result.catch(() => {});
    const stop = new AbortController();
    const close = () => { void stream.return().catch(() => {}); };
    const abort = () => stop.abort();
    signal.addEventListener('abort', abort, { once: true });
    stop.signal.addEventListener('abort', close, { once: true });
    stdout = '';
    let ended = false;
    try {
      if (signal.aborted) stop.abort();
      while (true) {
        const chunk = await abortable(stream.next(), stop.signal);
        if (chunk.done) { exitCode = chunk.value.code; ended = true; break; }
        if (chunk.value.stream === 'stdout') stdout += chunk.value.text;
        // A long answer's parts come back several times over: the limit grows with it.
        if (stdout.length > 4 * 1024 * 1024 + 8 * input.length) throw new Error('Translation worker output exceeded its limit');
      }
    } finally {
      signal.removeEventListener('abort', abort);
      stop.signal.removeEventListener('abort', close);
      if (!ended) close();
    }
  }
  if (signal?.aborted) throw new Error('Translation cancelled');
  const result = JSON.parse(stdout);
  if (result.data?.sessionId && result.data.sessionId !== payload.sessionId) throw new Error('Session changed while translating');
  if (exitCode !== 0 && !['failed', 'cancelled'].includes(result.status)) throw new Error('Translation worker failed');
  return result;
}
// The native completions a worker asks for, four at a time: every part of a long
// answer at once. Each is one isolated $.model.complete: no tools, transcript,
// recursive Claude process, or main-model change. The worker judges each reply.
async function completeAll($, requests, signal, budgets, remaining) {
  const responses = [];
  let next = 0;
  const ask = async (request, budget, attempts = 1) => {
    try {
      const response = await abortable($.model.complete(request, { signal }), signal);
      // Only a configured request deadline can turn a host abort into a timeout.
      // The plugin's Cancel and an unloaded/aborted dispatch must never retry.
      return { ...response, ...(response?.reason === 'aborted' && request.timeoutMs > 0 && !signal?.aborted && { reason: 'timeout' }), attempts };
    } catch (error) {
      // Local cap validation makes no API request, but still consumes the bounded
      // plugin-call budget. A provider error resolves as api-error per the SDK;
      // other rejections are local configuration/allowlist/dispatch faults.
      const limit = Number(/can produce in one reply \((\d+)\)/.exec(error?.message ?? '')?.[1]);
      if (attempts < budget && limit > 0 && limit < request.maxTokens && !signal?.aborted) return ask({ ...request, maxTokens: limit }, budget, attempts + 1);
      return { isAnswered: false, reason: signal?.aborted ? 'aborted' : 'local-error', detail: String(error?.message ?? ''), attempts };
    }
  };
  const work = async () => {
    for (let index = next++; index < requests.length; index = next++) responses[index] = await ask(requests[index], Math.min(remaining, budgets?.[index] ?? remaining));
  };
  await Promise.all(Array.from({ length: Math.min(4, requests.length) }, work));
  return responses;
}
// A translation: one worker call, the completions it asks for, and one more round
// for replies cut short or refused for want of the model, on another family.
// There is no post-translation review call. `onAsk` runs before the first model call.
async function worker($, input, signal, onAsk) {
  // A prompt is translated for its session only; an answer whatever session is open.
  const moved = async () => input.operation !== 'output' && await $.session.id() !== input.sessionId;
  try {
    let result = await invoke($, { ...input, parts: true }, signal);
    for (let rounds = 0; result.status === 'prepared'; rounds++) {
      if (rounds === 2) throw new Error('Translation worker unexpectedly requested another completion');
      if (signal?.aborted || await moved()) return { status: 'cancelled' };
      onAsk?.();
      const responses = await completeAll($, Array.isArray(result.requests) ? result.requests : [result.request], signal, result.attemptsRemaining, 2 - rounds);
      // Never finish/cache a late successful response from a cancelled call.
      if (signal?.aborted || await moved()) return { status: 'cancelled' };
      result = await invoke($, { operation: 'finish', sessionId: input.sessionId, continuation: result.continuation, responses }, signal);
    }
    return result;
  } catch (error) {
    if (signal?.aborted) return { status: 'cancelled', error: 'Translation cancelled' };
    throw error;
  }
}
function redraw($) { $.ui.invalidate('ui.render'); }
// A session change stops prompt translations; an answer's goes on, so a /branch
// (or a later --resume) draws it.
function cancelOtherSessions(sessionId) {
  for (const [id, tasks] of active) if (id !== sessionId) for (const task of tasks) if (task.direction === 'input') task.stop.abort();
}
// A translation's own stop: Cancel, a session change, or (for a prompt) the
// dispatch it belongs to. It shows ('translating', Cancel) once a model call is
// to be made, or after a moment, so a switched-off direction or a cache hit
// flashes nothing.
function beginTranslation($, sessionId, direction, signal) {
  const stop = new AbortController();
  const task = { sessionId, direction, stop, shown: false };
  const abort = () => { stop.abort(); redraw($); };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) stop.abort();
  let timer;
  try { timer = $.clock.after(250, () => task.show()); } catch { /* Shown when the model is asked. */ }
  const hide = () => {
    timer?.cancel();
    const tasks = active.get(sessionId);
    if (task.shown && tasks?.delete(task)) {
      if (!tasks.size) active.delete(sessionId);
      redraw($);
    }
    task.shown = false;
  };
  return Object.assign(task, {
    show: () => {
      if (task.shown || stop.signal.aborted) return;
      task.shown = true;
      active.set(sessionId, (active.get(sessionId) || new Set()).add(task));
      redraw($);
    },
    commit: hide,
    finish: () => { signal?.removeEventListener('abort', abort); hide(); },
  });
}
async function isLive($, task) {
  if (task.direction === 'input' && await $.session.id() !== task.sessionId) task.stop.abort();
  return !task.stop.signal.aborted;
}
function hasActive(sessionId) {
  return [...(active.get(sessionId) || [])].some((task) => !task.stop.signal.aborted);
}
async function cancelTranslations($, sessionId) {
  if (await $.session.id() !== sessionId) return;
  for (const task of active.get(sessionId) || []) task.stop.abort();
  redraw($);
}

async function showRecord($, data, task) {
  if (await $.session.id() !== task.sessionId || !(await isLive($, task))) return;
  const output = data.direction === 'output';
  const text = [
    `[${noticeTitle(data.inputDisplay ? 'input' : data.direction, data)}]`,
    data.inputDisplay ? 'Original task:' : output ? 'Original answer:' : 'Original prompt:', data.original,
    data.error ? 'Translation error:' : output ? 'Chinese translation (not sent to model):' : 'English translation:',
    data.error || data.translated,
    ...(data.submitted && data.submitted !== data.translated ? ['Actual submitted prompt:', data.submitted] : []),
    `Local translation trace: ${data.traceFile || '(in memory)'} · ${data.requestId}`,
  ].join('\n\n');
  const kept = await $.session.append({ message: { type: 'system', content: [{ type: 'text', text }] } });
  if (kept.deny) throw new Error('Translation notice was refused');
}
function show($, sessionId, config, locked) {
  visible = config;
  visibleLocked = locked === true;
  visibleSessionId = sessionId;
  redraw($); // Both the open Pane and the unchanged three-button band.
}
async function refreshFor($, sessionId) {
  if (await $.session.id() !== sessionId) return;
  cancelOtherSessions(sessionId);
  const result = await worker($, { operation: 'config', sessionId, modes: await modesFor($, sessionId) });
  if (result.status !== 'config') throw new Error('Translation configuration unavailable');
  if (await $.session.id() !== sessionId) return;
  show($, sessionId, result.config, result.inputLocked);
  return result.config;
}
async function control($, command, arg, expectedSessionId) {
  const sessionId = expectedSessionId ?? await $.session.id();
  return inSessionQueue(sessionId, async () => {
    const changed = { text: 'Translation session changed; check status in the active session.' };
    if (await $.session.id() !== sessionId) return changed;
    const modes = { ...await modesFor($, sessionId) };
    const result = await worker($, { operation: 'config', sessionId, modes });
    if (result.status !== 'config') throw new Error('Translation configuration unavailable');
    if (await $.session.id() !== sessionId) return changed;
    const field = FIELDS[command];
    let key, config = result.config;
    try {
      if (field && arg !== 'status') {
        const value = modeValue(arg, result.config[field]);
        if (field === 'enabled' && value && result.inputLocked) throw new Error(LOCKED);
        modes[key = field] = value;
      } else if (command === 'model' && arg !== undefined) {
        modes[key = 'translatorModel'] = arg !== NEXT ? arg
          : following(result.config.claudeBackend === 'pi' ? ['follow'] : MODEL_CYCLE, modelSetting(result.config));
      } else if (command === 'thinking' && arg !== undefined) {
        modes[key = 'thinkingLevel'] = arg !== NEXT ? arg : following(THINKING_LEVELS, result.config.thinkingLevel);
      }
      // Only the change is checked: a saved value the configuration no longer takes is ignored.
      if (key) config = applySettings(result.config, { [key]: modes[key] }, { strict: true });
    } catch (error) { return { text: error.message }; }
    if (key) {
      if (result.persistent) await $.store.set(`modes:${sessionId}`, modes);
      else {
        await $.state.set({ ...MEMORY, id: member(sessionId) }, modes);
        memoryModes.set(sessionId, modes);
      }
    }
    paneMessages.delete(sessionId);
    if (await $.session.id() !== sessionId) return changed;
    show($, sessionId, config, result.inputLocked);
    return { text: summary(config, visibleLocked) };
  });
}
async function paneControl($, sessionId, command, arg) {
  try {
    const result = await control($, command, arg, sessionId);
    // A summary means the change was saved and the rows already show it; anything else is a refusal.
    if (await $.session.id() === sessionId && !result.text.startsWith(`${TOOL}:`)) paneMessages.set(sessionId, result.text);
  } catch { paneMessages.set(sessionId, 'Settings could not be updated. Reopen /translator to check the current values.'); }
  redraw($);
}
async function command($, args) {
  let parsed;
  try { parsed = parseCommand(args); } catch (error) { return { text: error.message }; }
  if (parsed.command === 'help') return { text: HELP };
  if (parsed.command !== 'menu') return control($, parsed.command, parsed.arg);
  const sessionId = await $.session.id();
  const config = await inSessionQueue(sessionId, () => refreshFor($, sessionId));
  if (!config || await $.session.id() !== sessionId) return { text: 'Session changed; reopen /translator.' };
  const opened = await $.ui.open({ id: SETTINGS_PANE, title: `${TOOL} settings`, focus: true, closeOnEscape: true, rows: 18, columns: 76 });
  return { text: opened.isPlaced ? `${TOOL} settings opened. Changes apply to this session only.`
    : `Settings pane unavailable (${opened.reason}). Use /translator help for direct controls.` };
}

async function outputWarning($, message) {
  try { await $.ui.toast(message); } catch { /* UI failures must not affect the original answer. */ }
}
// One translation per final answer step, also when a reload mid-turn leaves two
// copies of this module: the old one finishing the step, the new one at
// turn.complete. A step is its turn and index, so a turn continued by a Stop hook
// gets its next answer translated even when the text repeats; turn.complete's
// fallback (no step) takes a turn only when no step of it was taken.
async function claimAnswer($, sessionId, turnId, step, agentId) {
  const key = `${loopKey(sessionId, agentId)}:${turnId}`, steps = completedOutputs.get(key);
  if (step === undefined ? steps : steps?.includes(step)) return false;
  completedOutputs.set(key, [...(steps || []), step]);
  if (completedOutputs.size > 64) completedOutputs.delete(completedOutputs.keys().next().value);
  try {
    const ref = { ...HANDLED, id: `${loopMember(sessionId, agentId)}:turn:${turnId}` };
    for (let attempt = 0; attempt < 16; attempt++) {
      const { value, version } = await $.state.get(ref);
      const taken = value?.turnId === turnId ? (Array.isArray(value.steps) ? value.steps : []) : [];
      if (value?.turnId === turnId && (step === undefined || taken.includes(step))) return false;
      const written = await $.state.set(ref, { turnId, steps: [...taken, step] }, { ifVersion: version });
      if (written.isSet) break;
    }
  } catch { /* This copy's own record still applies. */ }
  return true;
}
// Save which row shows a prompt's translation with the session's journal; display
// only. An answer's row goes to the worker with its translation instead. Not
// awaited on the way to the model; a main-loop step's end awaits the writes, so a
// copy replaced by a reload once its hook returns has made them.
const links = new Set();
function linkRow($, sessionId, requestId, row) {
  const write = invoke($, { operation: 'link', sessionId, requestId, row }, undefined, 10000).catch(() => {});
  links.add(write);
  void write.finally(() => links.delete(write));
}
const promptRecord = ({ original, translated, submitted }) => ({ original, translated, ...(typeof submitted === 'string' && { submitted }) });
async function drawnElsewhere($, sessionId) {
  try { return (await $.session.surfaces()).some((surface) => surface !== 'terminal') || remoteSessions.has(sessionId); }
  catch { return remoteSessions.has(sessionId); } // A host without $.session.surfaces.
}
// Rows a remote surface (the desktop app) draws under ids of its own: an answer's
// text block as `<API message id>-t<n>`, a prompt folded into a running turn under
// the id it was sent with. The worker reads them from the transcript, which holds
// a row only once the engine saves it (a folded row when its step ends), so
// linked rows wait here (the last 500) until their ids are found: asked as a row
// is linked, at the end of each main-loop step, and as a remote surface draws
// (not more than every 30 s). A row still missing after 10 asks, such as a row of
// another session lent to a fork, is dropped. Until then a prompt folded into a
// turn is drawn by the text it shows.
const unmapped = new Map();
const mapping = new Map(); // sessionId -> { running, again, last }
function addUnmapped(sessionId, entries) {
  const list = (unmapped.get(sessionId) || []).filter((entry) => !entries.some((added) => added.row === entry.row));
  unmapped.set(sessionId, [...list, ...entries.map((entry) => ({ ...entry, misses: 0 }))].slice(-500));
}
async function mapRows($, sessionId, { tries = 1, throttled = false } = {}) {
  const state = mapping.get(sessionId) ?? {};
  mapping.set(sessionId, state);
  // An ask during another runs right after it; a draw's waits for the next.
  if (state.running) return void (!throttled && (state.again = Math.max(state.again ?? 0, tries)));
  if (!unmapped.get(sessionId)?.length) return;
  state.running = true;
  try {
    const now = await $.clock.now();
    if ((throttled && now - (state.last ?? -Infinity) < 30000) || !(await drawnElsewhere($, sessionId))) return;
    state.last = now;
    const entries = unmapped.get(sessionId);
    let missing;
    for (let attempt = 1; ; attempt++) {
      const result = await invoke($, { operation: 'ids', sessionId, rows: entries.map((entry) => entry.row) }, undefined, 10000);
      if (result.status !== 'ids' || await $.session.id() !== sessionId) return;
      for (const { row, ids, text } of result.rows) {
        const entry = entries.findLast((candidate) => candidate.row === row);
        for (const id of entry ? ids : []) {
          if (entry.direction === 'output') await $.state.set({ ...ANSWERS, id: `row:${id}` }, { translated: entry.translated, text });
          else await $.state.set({ ...PROMPTS, id: `row:${id}` }, promptRecord(entry));
        }
      }
      missing = new Set(result.missing);
      if (!missing.size || attempt >= tries) break;
      await $.clock.sleep(500);
    }
    unmapped.set(sessionId, (unmapped.get(sessionId) || []).filter((entry) => !entries.includes(entry) ||
      (missing.has(entry.row) && ++entry.misses < 10)));
  } finally {
    const again = state.again;
    Object.assign(state, { running: false, again: 0 });
    if (again) void mapRows($, sessionId, { tries: again }).catch(() => {});
  }
}
async function noteSurface($, e) {
  if (e.surface === 'terminal') return;
  const sessionId = await $.session.id();
  remoteSessions.add(sessionId);
  void adopt($, sessionId).catch(() => {});
  void mapRows($, sessionId, { throttled: true }).catch(() => {});
}

const isText = (block) => block?.type === 'text' && typeof block.text === 'string';
const textOf = (content) => (Array.isArray(content) ? content : []).filter(isText).map((block) => block.text).join('\n');
// The block a row's drawing goes under: an answer's last text block; the text
// block holding a prompt's English, else its first. A string content is block 0.
const answerBlock = (content) => Array.isArray(content) ? Math.max(0, content.findLastIndex(isText)) : 0;
function promptBlock(content, sent) {
  if (!Array.isArray(content)) return 0;
  const holding = typeof sent === 'string' && sent.trim() ? content.findIndex((block) => isText(block) && block.text.includes(sent.trim())) : -1;
  return Math.max(0, holding >= 0 ? holding : content.findIndex(isText));
}
// Context the Claude desktop app adds around a person's prompt, whole blocks at
// its very start or end; never their own words, so never translated or drawn.
const CONTEXT = 'system-reminder|widget_context_hint|session-mentions|terminal-selection|sync_sources|uploaded_files|cu_window_hints|preview-annotation-context|launch-selected-element';
const HEAD = new RegExp(`^\\s*<(${CONTEXT})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>[ \\t]*(?:\\n\\s*|$)`, 'u');
const TAIL = new RegExp(`(?:^|\\n)\\s*<(${CONTEXT})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>\\s*$`, 'u');
function personText(text) {
  let body = text;
  for (let match; (match = HEAD.exec(body));) body = body.slice(match[0].length);
  for (let match; (match = TAIL.exec(body));) body = body.slice(0, match.index);
  return body;
}
// A stored row holds a prompt when the prompt fills whole lines of its text: a
// prompt row is the prompt (context blocks follow on lines of their own), and a
// queued_command frames it with lines of the engine's own. Part of a longer
// prompt never matches. Returns where the prompt starts, or -1.
function promptAt(text, prompt) {
  const needle = prompt.trim();
  if (!needle) return -1;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const end = at + needle.length, lineEnd = text.indexOf('\n', end);
    if (/^[ \t]*$/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at)) &&
      /^[ \t]*$/.test(text.slice(end, lineEnd < 0 ? undefined : lineEnd))) return at;
  }
  return -1;
}
const holdsPrompt = (text, prompt) => promptAt(text, prompt) >= 0;
// Translated prompts waiting for their stored row, oldest first. A prompt typed
// while a turn runs is stored after prompt.submit has returned: folded into that
// turn, or as the next one. Each copy of this module changes its own list and
// mirrors it to $.state; a miss reads $.state again for entries another copy added.
async function waitingFor($, sessionId, reread = false) {
  if (reread || !waitingPrompts.has(sessionId)) {
    let saved;
    try { ({ value: saved } = await $.state.get({ ...WAITING, id: member(sessionId) })); } catch { /* Display only. */ }
    const own = waitingPrompts.get(sessionId) || [];
    const known = new Set(own.map((entry) => entry.requestId));
    const added = (Array.isArray(saved) ? saved : []).filter((entry) => typeof entry?.text === 'string' && typeof entry.original === 'string' && !known.has(entry.requestId));
    waitingPrompts.set(sessionId, [...own, ...added]);
  }
  return waitingPrompts.get(sessionId);
}
async function keepWaiting($, sessionId, entries) {
  waitingPrompts.set(sessionId, entries.slice(-WAITING_LIMIT));
  try { await $.state.set({ ...WAITING, id: member(sessionId) }, waitingPrompts.get(sessionId)); } catch { /* Display only. */ }
}
const changeWaiting = ($, sessionId, change) => serialized(waitingUpdates, sessionId, async () =>
  keepWaiting($, sessionId, change(await waitingFor($, sessionId))));
// The idle prompt whose own submission is storing its row right now, per session.
const submitting = new Map();
// The English of the person's prompts a stored row holds, in place of what they
// typed: the model and the transcript read English while Claude Code's own prompt
// history keeps the typed text. A block that is exactly a waiting original, or
// that holds originals on whole lines (a queued_command frames its prompt, a batch
// joins several), longest first. Failing that, while an idle prompt's own
// submission stores its row, that prompt wherever its row holds it (a hook below
// may have added to it), else the row's first text of the person's own.
// The text a waiting prompt's row holds: what was typed, or the English when that
// went down instead (a prompt with an image folded into a running turn).
const typed = (entry) => entry.stored ?? entry.original;
function toEnglish(content, entries, bound) {
  const taken = [];
  const blocks = content.map((block) => {
    if (!isText(block)) return block;
    const exact = entries.findLast((entry) => !taken.includes(entry) && typed(entry).trim() === block.text.trim());
    if (exact) { taken.push(exact); return { ...block, text: exact.text }; }
    let text = block.text;
    for (const entry of entries.toSorted((a, b) => typed(b).trim().length - typed(a).trim().length)) {
      const at = taken.includes(entry) ? -1 : promptAt(text, typed(entry));
      if (at < 0) continue;
      taken.push(entry);
      text = text.slice(0, at) + entry.text + text.slice(at + typed(entry).trim().length);
    }
    return text === block.text ? block : { ...block, text };
  });
  // In the order they were sent, as the engine joins them, for the drawn originals.
  if (taken.length) return { content: blocks, taken: entries.filter((entry) => taken.includes(entry)) };
  // An SDK message can spread the words over several text blocks, which the engine
  // joins with newlines into the prompt: they become one block of English.
  const joined = blocks.filter(isText).map((block) => block.text).join('\n');
  const spread = [...entries, ...(bound ? [bound] : [])].findLast((entry) => promptAt(joined, typed(entry)) >= 0);
  if (spread) {
    const at = promptAt(joined, typed(spread));
    return { content: [...blocks.filter((block) => !isText(block)),
      { type: 'text', text: joined.slice(0, at) + spread.text + joined.slice(at + typed(spread).trim().length) }], taken: [spread] };
  }
  if (!bound) return { content: blocks, taken };
  const needle = bound.original.trim();
  let index = blocks.findIndex((block) => isText(block) && block.text.includes(needle));
  // The English replaces the typed text, or all of the person's words when Chinese
  // prose would remain around it (a hook below rewrote the prompt itself).
  const whole = index < 0 || needsTranslation(personText(blocks[index].text).replace(needle, ''));
  if (index < 0) index = blocks.findIndex((block) => isText(block) && personText(block.text).trim());
  if (index < 0) return { content: blocks, taken };
  const { text } = blocks[index];
  blocks[index] = { ...blocks[index], text: whole ? text.replace(personText(text).trim(), () => bound.text) : text.replace(needle, () => bound.text) };
  return { content: blocks, taken: [bound] };
}
// Before a prompt row is stored, swap in the English; after, key its original to it.
const NOT_STORED = `${TOOL}: this prompt's row could not be stored in English; the model may read it as typed.`;
async function placePrompt($, e, next) {
  let row = e, taken = [], sessionId, missed = false;
  try {
    const content = e.message?.content;
    if (Array.isArray(content) && textOf(content).trim()) {
      sessionId = await $.session.id();
      const bound = submitting.get(sessionId);
      let swapped = toEnglish(content, await waitingFor($, sessionId));
      // A miss reads the entries another copy of this module added.
      if (!swapped.taken.length) swapped = toEnglish(content, await waitingFor($, sessionId, true), bound);
      ({ taken } = swapped);
      // The row an idle prompt's own submission stores is that prompt's.
      missed = bound !== undefined && !taken.length;
      if (taken.length) {
        row = { ...e, message: { ...e.message, content: swapped.content } };
        await changeWaiting($, sessionId, (entries) => entries.filter((entry) => !taken.includes(entry)));
      }
    }
  } catch { missed = sessionId !== undefined && submitting.has(sessionId); }
  if (missed) await outputWarning($, NOT_STORED);
  const stored = await next(row);
  // The engine keeps no rewrite of some rows: one that still shows an original gets
  // the warning, and no drawing that would say the model read English.
  if (taken.some((entry) => textOf(stored?.message?.content).includes(entry.original.trim()))) await outputWarning($, NOT_STORED);
  else if (taken.length) await placeOriginal($, row, stored, sessionId, taken).catch(() => {});
  return stored;
}
async function placeOriginal($, e, stored, sessionId, taken) {
  const uuid = stored?.uuid || e.uuid;
  if (!uuid) return;
  const join = (field) => taken.map((entry) => entry[field]).join('\n\n');
  const record = { original: join('original'), translated: join('translated'), submitted: join('text') };
  await setPrompt($, uuid, record, promptBlock(stored?.message?.content ?? e.message?.content, record.submitted));
  linkRow($, sessionId, taken[0].requestId, uuid);
  // Folded into a running turn, the prompt is drawn elsewhere under the id it was
  // sent with, which the worker reads once the engine has written this row; until
  // then it is drawn by the text it shows.
  if ((stored?.message?.type ?? e.message?.type) === 'attachment') {
    addUnmapped(sessionId, [{ row: uuid, direction: 'input', folded: true, ...record }]);
    void mapRows($, sessionId, { tries: 8 }).catch(() => {});
  }
}
// The settings and drawings of a session, loaded once per visit (the engine empties
// every plugin's $.state when a session ends) by whichever names the session first:
// session.start, classic.SessionStart once the id has switched (in-process /resume
// and /branch run it before), or a draw of a session not loaded yet. A fork also
// takes the settings and rows of the session it continues. Rows that failed to
// load are asked for again by a later draw, 30 seconds on.
const loaded = new Map(); // sessionId -> { fork, workspace, retryAt }
async function adopt($, sessionId, { fork = false, workspace } = {}) {
  const seen = loaded.get(sessionId), now = await $.clock.now();
  if (seen && !(fork && !seen.fork) && !(seen.retryAt <= now)) return;
  const state = { fork: fork || seen?.fork === true, workspace: workspace ?? seen?.workspace };
  loaded.set(sessionId, state);
  try {
    if (!seen) await inSessionQueue(sessionId, () => refreshFor($, sessionId));
  } finally {
    void restoreRows($, sessionId, state).catch(() => { state.retryAt = now + 30000; });
  }
}
// Draw a resumed or forked session's display rows again from the journals.
async function restoreRows($, sessionId, state) {
  const { value } = await $.state.get({ ...RECALL, id: member(sessionId) });
  for (const entry of Array.isArray(value) ? value : []) recallFor(sessionId).remember(entry);
  const result = await worker($, { operation: 'rows', sessionId, fork: state.fork, ...(state.workspace && { workspace: state.workspace }) });
  if (result.status !== 'rows') throw new Error('Display rows unavailable');
  // A fork whose transcript names no parent is tied to one by the rows it draws.
  if (result.orphan === true) lookups.set(sessionId, { workspace: state.workspace, asked: new Set(), fresh: [], asks: 0 });
  else lookups.delete(sessionId);
  await placeRows($, sessionId, result);
}
// A fork (--fork-session, the desktop app's Rewind) draws rows of the session it
// continues, which only their ids tie it to: the worker is asked which session
// linked rows drawn without a drawing, three times at most.
const lookups = new Map();
async function lookUp($, row) {
  if (!lookups.size) return;
  const sessionId = await $.session.id(), lookup = lookups.get(sessionId);
  if (!lookup || lookup.asked.has(row)) return;
  lookup.asked.add(row);
  lookup.fresh.push(row);
  if (lookup.running) return;
  lookup.running = true;
  try {
    while (lookup.fresh.length && lookups.get(sessionId) === lookup) {
      if (lookup.asks++ === 3) return void lookups.delete(sessionId);
      await $.clock.sleep(100); // The rows drawn together go in one ask.
      const result = await worker($, { operation: 'rows', sessionId, fork: true, workspace: lookup.workspace, seen: lookup.fresh.splice(0) });
      if (result.status === 'rows' && typeof result.parent === 'string') {
        lookups.delete(sessionId);
        await placeRows($, sessionId, result);
      }
    }
  } finally { lookup.running = false; }
}
async function placeRows($, sessionId, result) {
  if (await $.session.id() !== sessionId) return;
  for (const entry of Array.isArray(result.recall) ? result.recall : []) recallFor(sessionId).remember(entry, { replay: false });
  await Promise.all(result.rows.map(async (entry) => {
    if (entry.display) await placeTask($, sessionId, entry);
    if (!entry.row) return;
    // A journal names a row, not its block: answers and prompts lead their rows.
    if (entry.direction === 'output') return setAnswer($, entry.row, { translated: entry.translated });
    recallFor(sessionId).remember(entry);
    return setPrompt($, entry.row, promptRecord(entry));
  }));
  if (result.rows.length) {
    addUnmapped(sessionId, result.rows.filter((entry) => entry.row));
    void mapRows($, sessionId).catch(() => {});
  }
  if (typeof result.parent === 'string') await inherit($, sessionId, result.parent);
}
// A conversation that goes on under a new session id keeps its translation settings.
async function inherit($, sessionId, parent) {
  await inSessionQueue(sessionId, async () => {
    if (await $.env.get('TRANSLATOR_NO_PERSIST') === '1') {
      if (Object.keys(await modesFor($, sessionId)).length || !memoryModes.has(parent)) return;
      memoryModes.set(sessionId, { ...memoryModes.get(parent) });
      await $.state.set({ ...MEMORY, id: member(sessionId) }, memoryModes.get(sessionId));
    } else {
      if (await $.store.get(`modes:${sessionId}`)) return;
      const modes = await $.store.get(`modes:${parent}`);
      if (!modes) return;
      await $.store.set(`modes:${sessionId}`, modes);
    }
    await refreshFor($, sessionId);
  });
}

// Answers are translated after their turn, one at a time per session, so the
// person goes on at once, and an interrupt, a later turn or a session change never
// stops the translation of an answer already complete; Cancel does. Ordinary jobs
// start at turn.complete; selection steps use a host timer before then. A run that
// draws nowhere waits in its step so native notices are flushed before exit.
const outputQueues = new Map();
// A timer created inside turn.step still inherits that dispatch's abort while
// the step waits. Start this event-driven runner at session.start instead: its
// model/worker calls belong to that session dispatch, never the waiting step.
// No polling or model work runs while idle. Reload drops the old environment;
// PENDING and the answer lease let the next copy resume unfinished work.
let outputRunner, wakeOutput;
const queuedOutputs = [];
function startOutputRunner($) {
  if (outputRunner) return;
  $.clock.after(0, async () => {
    if (outputRunner) return;
    outputRunner = true;
    while (true) {
      if (!queuedOutputs.length) await new Promise((resolve) => { wakeOutput = resolve; });
      wakeOutput = undefined;
      for (const { job, resolve, reject } of queuedOutputs.splice(0)) runAnswer($, job).then(resolve, reject);
    }
  });
}
function queueOutput(job) {
  return new Promise((resolve, reject) => {
    queuedOutputs.push({ job, resolve, reject });
    wakeOutput?.();
  });
}
async function drawsLater($) {
  try { return (await $.session.surfaces()).length > 0; } catch { return false; }
}
// The row an answer is drawn under: the last reply row this step stored, else
// (another copy noted them across a reload) this turn's last stored reply row,
// and only when it ends the answer. Text alone never identifies a reply.
async function replyRow($, job) {
  if (job.rows.length) return job.rows.at(-1);
  const { value } = await $.state.get({ ...REPLY, id: loopMember(job.sessionId, job.agentId) });
  return value?.uuid && (!job.agentId || value.turnId === job.turnId) && value.text.trim() && job.answer.trimEnd().endsWith(value.text.trim()) ? value : undefined;
}
async function scheduleAnswer($, job, signal) {
  if (!(await claimAnswer($, job.sessionId, job.turnId, job.step, job.agentId))) return;
  // A bypass counts as taken: turn.complete may carry only an English last row
  // of a Chinese answer. Skip before model/mode reads or worker startup.
  if (!needsTranslation(job.answer, { output: true })) return;
  const reply = job.display?.kind === 'tool' || job.row ? undefined : await replyRow($, job);
  const { rows, ...work } = { ...job, ...(job.display?.kind === 'tool' ? { row: undefined }
    : reply && { row: reply.uuid, ...(Number.isSafeInteger(reply.block) && { block: reply.block }) }) };
  const wait = !(await drawsLater($)) && !job.selection && job.display?.kind !== 'tool';
  // A host/copy with no running session-start callback keeps its safe legacy path.
  if (wait && !outputRunner) return translateAnswer($, work, signal);
  await changePending($, job.sessionId, (jobs) => [...jobs, { ...work, owner: wait ? COPY : '' }]);
  if (wait) {
    try { await abortable(queueOutput(work), signal); } catch (error) { if (!signal?.aborted) throw error; }
    return;
  }
  // A selection waits inside this turn, so turn.complete may be hours away.
  // Return the step before the callback starts: waiting here would keep its
  // model/process calls inside the abortable provider-step dispatch.
  if (job.selection) $.clock.after(0, () => resumePending($, job.sessionId).catch(() =>
    outputWarning($, 'Output translation unavailable; original selection retained.')));
}
// The lease of an answer this copy is about to translate (the worker's holdLease):
// while another copy that is still alive translates it, this waits; `done` when
// that copy translated it. release() ends it, as this copy's unload would.
const leaseKey = (job) => `${job.agentId ? `agent:${job.agentId}:` : ''}${job.turnId}:${job.step ?? ''}`;
async function leaseAnswer($, job) {
  const stream = $.process.spawn({ argv: ['node', await workerFile($)], input: JSON.stringify({ operation: 'lease', sessionId: job.sessionId, lease: leaseKey(job) }) });
  stream.result.catch(() => {});
  const release = () => { void stream.return().catch(() => {}); };
  try {
    let out = '';
    for (let chunk; !out.includes('\n') && !(chunk = await stream.next()).done;) if (chunk.value.stream === 'stdout') out += chunk.value.text;
    return { done: JSON.parse(out.split('\n')[0] || '{}').status === 'done', release };
  } catch { release(); return { done: false, release }; }
}
// A reload's old copy, alive while it still runs a hook, may be translating the
// answer too: the lease makes one of them do it.
const runAnswer = ($, job) => serialized(outputQueues, job.sessionId, async () => {
  const lease = await leaseAnswer($, job);
  try { if (!lease.done) await translateAnswer($, { ...job, lease: leaseKey(job) }); } finally { lease.release(); }
})
  .catch(() => outputWarning($, 'Output translation/recording unavailable; original answer retained.'))
  .finally(() => changePending($, job.sessionId, (jobs) => jobs.filter((entry) => leaseKey(entry) !== leaseKey(job))).catch(() => {}));
const changePending = ($, sessionId, change) => serialized(pendingUpdates, sessionId, async () => {
  // Dispatch reads are snapshots. A plain read/modify/write can erase another
  // child or selection's pending job even inside this copy's serialized queue.
  // A missed conditional write refreshes the host snapshot for the next read.
  for (let attempt = 0; attempt < 16; attempt++) {
    const { value, version } = await $.state.get({ ...PENDING, id: member(sessionId) });
    const jobs = change(Array.isArray(value) ? value : []).slice(-128);
    const written = await $.state.set({ ...PENDING, id: member(sessionId) }, jobs, { ifVersion: version });
    if (written.isSet) return;
  }
  throw new Error('Pending translations changed too often');
});
// Answers taken but not translated: this turn's, and those of another copy of this
// module, whose work a reload ends. Started at turn.complete and session.start.
async function resumePending($, sessionId, wait = false) {
  let jobs = [];
  await changePending($, sessionId, (list) => {
    jobs = list.filter((job) => job.owner !== COPY);
    return list.map((job) => ({ ...job, owner: COPY }));
  });
  const running = jobs.map((job) => runAnswer($, job));
  if (wait) await Promise.all([...running, outputQueues.get(sessionId)]);
}
async function translateAnswer($, { sessionId, turnId, answer, row, block, model, lease, agentId, display }, signal) {
  if (signal?.aborted) return;
  const here = async () => await $.session.id() === sessionId;
  const task = beginTranslation($, sessionId, 'output', signal);
  try {
    const modes = await abortable(inSessionQueue(sessionId, () => modesFor($, sessionId)), task.stop.signal);
    if (!(await isLive($, task))) return;
    const result = await worker($, { operation: 'output', sessionId, turnId, text: answer, model: model || await sessionModel($), modes,
      ...(row && { row }), ...(lease && { lease }), ...(agentId && { agentId }), ...(display && { display }) }, task.stop.signal, task.show);
    if (!(await isLive($, task)) || result.status === 'cancelled') return;
    // The translation is complete. Host state/notice writes are asynchronous
    // and cannot be rolled back, so stop offering cancellation before them.
    task.commit();
    if (result.status === 'translated' && typeof result.data?.translated === 'string' && display) {
      await placeTask($, sessionId, { ...result.data, display, original: answer, turnId });
    }
    if (result.status === 'translated' && typeof result.data?.translated === 'string' && row) {
      try {
        await setAnswer($, row, { translated: result.data.translated }, block);
        if (!result.linked) linkRow($, sessionId, result.data.requestId, row); // A worker of an older copy.
        addUnmapped(sessionId, [{ row, direction: 'output', translated: result.data.translated }]);
        void mapRows($, sessionId, { tries: 8 }).catch(() => {});
      } catch { if (await here()) await outputWarning($, 'Chinese answer could not be drawn; it remains in the ctrl+o transcript.'); }
    }
    if (result.data) await showRecord($, result.data, task);
    if (result.status === 'failed' && await here()) await outputWarning($, `Output translation unavailable (${result.error || 'unknown error'}); original answer retained.`);
  } catch (error) {
    if (!task.stop.signal.aborted) throw error;
  } finally { task.finish(); }
}
// A final answer is a main-loop step ending the turn, or visible text beside only
// end-selection tools. An answer cut at the output cap goes on in the next step, which the engine
// asks for, so its text and rows carry over and are translated as one answer.
const CUT = ['max_tokens', 'model_context_window_exceeded'];
const carries = new Map(); // loop -> { turnId, answer, rows }
const SELECTION_TOOLS = ['AskUserQuestion', 'ExitPlanMode'];
async function noteStep($, e, result, sessionId, rows, signal) {
  const key = loopKey(sessionId, e.agentId);
  const carry = carries.get(key)?.turnId === e.turnId ? carries.get(key) : undefined;
  carries.delete(key);
  const selection = result.toolUses?.length > 0 && result.toolUses.every((tool) => SELECTION_TOOLS.includes(tool.name));
  if ((result.toolUses?.length && !selection) || !result.answer?.trim() || result.stopReason === 'refusal' || !result.stopReason) return;
  const answer = carry ? `${carry.answer}\n${result.answer}` : result.answer, all = [...(carry?.rows || []), ...rows];
  if (CUT.includes(result.stopReason)) return void carries.set(key, { turnId: e.turnId, answer, rows: all });
  await scheduleAnswer($, { sessionId, turnId: e.turnId, step: e.index, answer, rows: all, model: e.model, ...(selection && { selection: true }) }, signal);
}

// Display records for task inputs, selections and delivered child reports. They
// never replace a tool result, a notification, a child step or turn.complete.text.
const taskId = (display, direction) => `${display.kind}:${display.id}:${direction}`;
async function placeTask($, sessionId, data) {
  const { display, original, translated, turnId, inputDisplay, submitted } = data;
  const direction = inputDisplay ? 'input' : data.direction;
  if (!display || typeof original !== 'string' || typeof translated !== 'string') return;
  const id = `${member(sessionId)}:${taskId(display, direction)}`;
  await serialized(taskUpdates, id, async () => {
    for (let attempt = 0; attempt < 16; attempt++) {
      const { value, version } = await $.state.get({ ...TASKS, id });
      const kept = (Array.isArray(value) ? value : []).filter((entry) => entry.turnId !== turnId || entry.original !== original);
      const written = await $.state.set({ ...TASKS, id }, [...kept, { original, translated, turnId, ...(inputDisplay && { inputDisplay }), ...(typeof submitted === 'string' && { submitted }) }].slice(-16), { ifVersion: version });
      if (written.isSet) return;
    }
  });
}
async function taskDrawing($, e, drawn) {
  let display, direction = 'output', original;
  if (e.component === 'AskUserQuestion') display = { kind: 'tool', id: e.requestId };
  else if (e.component === 'ToolUse') { display = { kind: 'tool', id: e.props.tool_use_id ?? e.requestId }; direction = 'input'; }
  else if (e.component === 'ToolResult' && ['Agent', 'Task'].includes(e.props.tool) && !e.props.isErrored && !e.props.isInterrupted) {
    const output = e.props.output;
    if (typeof output?.agentId === 'string' && output.status === 'completed') {
      display = { kind: 'agent', id: output.agentId };
      original = textOf(output.content).trim();
    }
  } else if (e.component === 'UserMessage' && e.props.origin?.kind === 'task-notification' && e.props.task?.status === 'completed') {
    display = { kind: 'agent', id: e.props.task.id };
    original = e.props.text?.trim();
  }
  if (!display?.id) return drawn;
  const id = `${member(await $.session.id())}:${taskId(display, direction)}`;
  const { value } = await $.state.get({ ...TASKS, id });
  const entry = (Array.isArray(value) ? value : []).findLast((item) => original === undefined || holdsPrompt(original, item.original));
  const followUp = display.kind === 'agent' && direction === 'output'
    ? (await $.state.get({ ...TASKS, id: `${member(await $.session.id())}:${taskId(display, 'input')}` })).value?.at(-1) : undefined;
  if (!entry && !followUp) return drawn;
  const { Box, Text, Markdown } = $.ui.resolve(e);
  const additions = [];
  if (followUp) additions.push(Box({ flexDirection: 'column', children: [
    Text({ dimColor: true, children: `${TOOL} · Input · Latest child task · display only` }),
    Markdown({ text: followUp.inputDisplay ? followUp.translated : followUp.original }),
  ] }));
  if (entry) {
    const text = direction === 'input' && !entry.inputDisplay ? entry.original : entry.translated;
    additions.push(Box({ flexDirection: 'column', children: [Text({ dimColor: true,
      children: direction === 'input' ? `${TOOL} · Input · Chinese task · display only` : displayLabel(direction) }),
      // Older desktop engines reject unbounded Markdown around a question dialog.
      e.component === 'AskUserQuestion' ? Text({ children: text }) : Markdown({ text })] }));
  }
  const addition = Box({ flexDirection: 'column', children: additions });
  // AskUserQuestion requires the native reference exactly once, after our text.
  return Box({ flexDirection: 'column', children: e.component === 'AskUserQuestion' ? [addition, drawn] : [drawn, addition] });
}
// Foreground children can disappear from agent.list once completed. The public
// spawn result still identifies them and their parent; remember only that exact
// id, never infer ancestry from a name or from a translated report.
const childRef = (sessionId, id) => `${member(sessionId)}:child:${id}`;
async function rememberChild($, sessionId, id, parentId) {
  const value = { parentId: parentId ?? '' }, key = childRef(sessionId, id);
  await $.state.set({ ...MEMORY, id: key }, value);
  if (await $.env.get('TRANSLATOR_NO_PERSIST') !== '1') await $.store.set(key, value);
}
async function knownChild($, sessionId, id) {
  const key = childRef(sessionId, id), { value } = await $.state.get({ ...MEMORY, id: key });
  return value ?? (await $.env.get('TRANSLATOR_NO_PERSIST') !== '1' ? await $.store.get(key) : undefined);
}
const sendingTasks = new Set(); // resumes inside session.send must not translate twice
async function translateTask($, text, model, source, display, signal) {
  const input = needsTranslation(text), reverse = needsTranslation(text, { output: true, task: true });
  if (!input && !reverse) return text;
  const sessionId = await $.session.id(), task = beginTranslation($, sessionId, 'input', signal);
  try {
    const modes = await abortable(inSessionQueue(sessionId, () => modesFor($, sessionId)), task.stop.signal);
    const request = { sessionId, text, model: model || await sessionModel($), modes, source, ...(display && { display }) };
    let submitted = text, data;
    if (input) {
      const result = await worker($, { ...request, operation: 'input' }, task.stop.signal, task.show);
      if (!(await isLive($, task)) || result.status === 'cancelled') throw new Error('translation cancelled');
      if (result.status === 'skipped') return text; // Explicit Input off.
      if (result.status !== 'translated' || typeof result.text !== 'string' || !result.data) throw new Error(result.error || 'translation unavailable');
      submitted = result.text;
      data = result.data;
    }
    if (reverse) {
      try {
        const preview = await worker($, { ...request, operation: 'task-display', submitted }, task.stop.signal, task.show);
        if (preview.status === 'cancelled') task.stop.abort();
        if (!(await isLive($, task))) throw new Error('translation cancelled');
        if (preview.status === 'translated' && preview.data) data = preview.data;
        else if (preview.status !== 'skipped') throw new Error(preview.error || 'translation unavailable');
      } catch (error) {
        if (!(await isLive($, task))) throw error;
        // Display failure cannot replace a valid English instruction with Chinese
        // or prevent its delivery. The original and its failure journal remain.
        await outputWarning($, 'Chinese task preview unavailable; English task retained.');
      }
    }
    if (!(await isLive($, task))) throw new Error('translation cancelled');
    task.commit();
    if (data) {
      if (display) await placeTask($, sessionId, { ...data, display, direction: 'input', original: text, submitted });
      await showRecord($, data, task);
    }
    if (!(await isLive($, task))) throw new Error('translation cancelled');
    return submitted; // NEVER the reverse translation, even when it is cached/drawn.
  } finally { task.finish(); }
}
// A bounded, readable copy of the question and its choices, not a rewrite of
// labels (which are answer values) or the tool's structured arguments.
function questionText(questions) {
  return (Array.isArray(questions) ? questions : []).map((question) => [question.question,
    ...(Array.isArray(question.options) ? question.options : []).map((option) => [option.label, option.description].filter((s) => typeof s === 'string').join(': '))]
    .filter((s) => typeof s === 'string').join('\n')).join('\n\n');
}

export function register(on, options) {
  if (options?.bridgePath) bridgePath = options.bridgePath;
  on('session.start', async ($, e, next) => {
    // ../SKILL.md lists /translator before any hook runs, as the desktop app's menu
    // for a new session needs. Where Claude Code reads that file as the user's own
    // skill, the name is taken and this registration is refused; the command.run
    // hook below answers /translator either way. Any other failure is logged.
    try { await $.command.register({ ...COMMAND_SPEC, immediate: true }); } catch (error) {
      if (!/\brefused\b/.test(error?.message)) $.ui.log(`${TOOL}: /translator was not registered: ${error?.message ?? error}`, { to: 'debug' });
    }
    const sessionId = await $.session.id();
    startOutputRunner($);
    try { await adopt($, sessionId); } finally { void resumePending($, sessionId).catch(() => {}); }
    // Claude Code's prompt history file still holds the English that earlier
    // releases saved: each line whose original is known gets it (the worker's
    // restoreHistory), so Up shows it at every press.
    historyRestored ??= invoke($, { operation: 'history' }, undefined, 30000).catch(() => {});
    return next(e);
  });
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    const started = await next(e);
    // In-process /resume and /branch run this before the session id switches.
    void (async () => {
      for (let tries = 0; tries < 100 && await $.session.id() !== e.session_id; tries++) await $.clock.sleep(20);
      if (await $.session.id() !== e.session_id) return;
      await adopt($, e.session_id, { fork: e.source === 'fork', workspace: e.transcript_path?.split('/').at(-2) });
    })().catch(() => {});
    return started;
  });
  // A failure is answered here too: under SKILL.md, the engine's own run of
  // /translator would hand that file's fallback text to the model.
  on('command.run', { command: COMMAND }, ($, e) => command($, e.args))
    .catch(($, e, next) => ({ text: `${TOOL}: settings unavailable (${next.error.message || next.error.kind}).` }));
  on('prompt.edit', async ($, e, next) => {
    const result = await next(e);
    recallFor(await $.session.id()).edited(result.text);
    return result;
  });
  on('prompt.fill', async ($, e, next) => {
    // This mod's own fill of a put-back is no edit of the person's.
    if (ownFill !== undefined && e.text === ownFill && e.mode === 'replace') return next(e);
    const result = await next(e);
    if (result.isFilled) recallFor(await $.session.id()).edited(e.mode === 'replace' ? e.text : (await $.prompt.read()).text);
    return result;
  });
  on('session.end', async ($, e, next) => {
    recalls.clear();
    drafts.clear();
    loaded.clear();
    lookups.clear();
    await Promise.allSettled([...links]);
    return next(e);
  });

  on('prompt.submit', async ($, e, next) => {
    if (!isPerson(e.origin) || e.isMeta) return next(e);
    const body = personText(e.text);
    if (await isCommand($, e, body)) return next(e);
    const sessionId = await $.session.id();
    const replay = e.origin.kind === 'composer' ? recallFor(sessionId).takeReplay(body) : undefined;
    if (!needsTranslation(body)) return next(e);
    const task = beginTranslation($, sessionId, 'input', next.signal);
    // An interrupt (Stop, Send now) abandons a prompt typed while a turn runs: handed
    // down untranslated, it stays queued and the engine submits it again (2.1.295)
    // or keeps it (2.1.300). Cancel and a session change drop it.
    let passed = false, waiting;
    const cancelled = () => e.turnId && next.signal?.aborted && !passed ? next(e)
      : { drop: 'Prompt NOT sent: translation was cancelled or the session changed.' };
    try {
      const modes = await abortable(inSessionQueue(sessionId, () => modesFor($, sessionId)), task.stop.signal);
      const model = await sessionModel($);
      if (!(await isLive($, task))) return cancelled();
      const result = await worker($, {
        operation: 'input', sessionId, text: body, model, modes,
        source: e.origin.kind, imageCount: e.attachments?.length || 0, ...(replay && { replay }),
      }, task.stop.signal, task.show);
      if (!(await isLive($, task)) || result.status === 'cancelled') return cancelled();
      task.commit(); // No longer translating; native abort still guards submission below.
      if (result.data) await showRecord($, result.data, task);
      if (!(await isLive($, task))) return cancelled();
      if (result.status === 'skipped') return next(e);
      if (result.status !== 'translated' || typeof result.text !== 'string' || !result.data) {
        return { drop: `Prompt NOT sent: ${result.error || 'translation unavailable'}` };
      }
      // The typed text enters, so Claude Code's own prompt history keeps it; its
      // stored row (session.append below) holds the English the model reads. A
      // prompt typed while a turn runs is stored after next() has returned. One
      // with an image folded into a running turn becomes a row whose rewrite the
      // engine does not keep: its English goes down, and the history keeps that.
      const media = Boolean(e.turnId) && (e.attachments ?? []).some((item) => item.type !== 'document');
      const at = e.text.indexOf(body);
      const down = media ? { ...e, text: e.text.slice(0, at) + result.text + e.text.slice(at + body.length) } : e;
      waiting = { text: result.text, original: body, ...(media && { stored: result.text }), translated: result.data.translated, requestId: result.data.requestId };
      await changeWaiting($, sessionId, (entries) => [...entries, waiting]).catch(() => {});
      if (!e.turnId) submitting.set(sessionId, waiting);
      let entered;
      passed = true;
      try { entered = await next(down); } finally { if (submitting.get(sessionId) === waiting) submitting.delete(sessionId); }
      if (entered?.drop) {
        void changeWaiting($, sessionId, (entries) => entries.filter((entry) => entry.requestId !== waiting.requestId)).catch(() => {});
        return entered;
      }
      if (e.turnId && !media && typeof entered?.text === 'string' && entered.text !== e.text) {
        // A hook below rewrote a queued prompt: its row will hold that text.
        const rewritten = personText(entered.text), at = rewritten.indexOf(body.trim());
        const english = at < 0 ? waiting.text : rewritten.slice(0, at) + waiting.text + rewritten.slice(at + body.trim().length);
        void changeWaiting($, sessionId, (entries) => entries.map((entry) => entry.requestId === waiting.requestId
          ? { ...entry, original: rewritten, text: english } : entry)).catch(() => {});
      }
      await rememberRecall($, sessionId, result.data);
      return entered;
    } catch (error) {
      if (waiting) void changeWaiting($, sessionId, (entries) => entries.filter((entry) => entry.requestId !== waiting.requestId)).catch(() => {});
      if (task.stop.signal.aborted) return cancelled();
      throw error;
    } finally { task.finish(); }
  }).catch((_$, _e, next) => {
    if (next.called) throw new Error('Downstream prompt submission failed');
    return { drop: 'Prompt NOT sent: translation, local recording, or preview failed.' };
  });

  // Settings UserPromptSubmit hooks, beneath, read the prompt as the model will: in
  // English. Claude Code's prompt history still keeps what was typed.
  on('classic.UserPromptSubmit', async ($, e, next) => {
    if (typeof e.prompt !== 'string') return next(e);
    const sessionId = await $.session.id();
    const { content, taken } = toEnglish([{ type: 'text', text: e.prompt }], await waitingFor($, sessionId), submitting.get(sessionId));
    return next(taken.length ? { ...e, prompt: textOf(content) } : e);
  }).catch(($, e, next) => next(e));

  // Optional public events: an older host rejecting a registration must not
  // prevent the ordinary prompt/output hooks from loading. No private events.
  try {
    on('agent.spawn', async ($, e, next) => {
      const sessionId = await $.session.id();
      // A resumed spawn's prompt is non-rewritable. Its parent-to-child send
      // already prepared this exact text before entering the host's resume path.
      if ([...sendingTasks].some((send) => send.sessionId === sessionId && send.parentId === e.parentAgentId && send.text === e.prompt)) return next(e);
      if (e.workflow && needsTranslation(e.prompt)) {
        const config = await invoke($, { operation: 'config', modes: await modesFor($, await $.session.id()) });
        if (config.config?.enabled !== false) return { deny: 'Task NOT sent: this host cannot rewrite workflow agent prompts.' };
        return next(e);
      }
      const prompt = await translateTask($, e.prompt, e.model ?? e.parentModel, 'agent.spawn',
        e.tool_use_id ? { kind: 'tool', id: e.tool_use_id } : undefined, next.signal);
      const spawned = await next(prompt === e.prompt ? e : { ...e, prompt });
      if (spawned.agentId) {
        try { await rememberChild($, sessionId, spawned.agentId, e.parentAgentId); }
        catch { await outputWarning($, 'Child identity could not be recorded; later follow-up translation may be unavailable.'); }
      }
      return spawned;
    }).catch(($, e, next) => {
      if (next.called) throw new Error('Downstream task launch failed');
      return { deny: 'Task NOT sent: translation, recording, or preview failed.' };
    });
  } catch { /* The host does not offer agent.spawn; ordinary translation remains available. */ }
  try {
    on('session.send', async ($, e, next) => {
      if (!needsTranslation(e.text) && !needsTranslation(e.text, { output: true, task: true })) return next(e);
      // Only a parent's task sent to a known local child. Child reports to the
      // parent, peers and external sessions are not task input and stay intact.
      const agents = await $.agent.list();
      const targets = agents.filter((agent) => [agent.id, agent.name, agent.teammateId].includes(e.to));
      const sessionId = await $.session.id();
      const remembered = !targets.length && await knownChild($, sessionId, e.to);
      const target = targets.length === 1 ? targets[0] : remembered && { id: e.to, parentId: remembered.parentId || undefined };
      if (!target || target.parentId !== e.agentId) return next(e);
      const text = await translateTask($, e.text, undefined, 'session.send', { kind: 'agent', id: target.id }, next.signal);
      const sending = { sessionId, parentId: e.agentId, text };
      sendingTasks.add(sending);
      try { return await next(text === e.text ? e : { ...e, text }); }
      finally { sendingTasks.delete(sending); }
    }).catch(($, e, next) => {
      if (next.called) throw new Error('Downstream task delivery failed');
      return { isDelivered: false, reason: 'Task NOT sent: translation, recording, or preview failed.' };
    });
  } catch { /* No session.send on this host: no unsafe tool-result rewrite fallback. */ }
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    try {
      const text = questionText(e.questions), sessionId = await $.session.id();
      if (text.trim() && e.tool_use_id) {
        await scheduleAnswer($, { sessionId, turnId: `question:${e.tool_use_id}`, step: 'question', answer: text, rows: [],
          agentId: e.agentId, display: { kind: 'tool', id: e.tool_use_id } });
      }
    } catch { /* An optional drawing never blocks the question or changes its answer. */ }
    return next(e);
  }).catch(($, e, next) => {
    if (next.called) throw new Error('Downstream question failed');
    return next(e);
  });

  // A turn's reply rows start here: a row of an earlier turn never carries this
  // turn's answer. A subagent's run raises one too on newer engines.
  on('turn.start', async ($, e, next) => {
    const started = await next(e);
    if (e.agentId) return started;
    try {
      const sessionId = await $.session.id();
      await $.state.set({ ...REPLY, id: member(sessionId) }, { uuid: '', text: '' });
      void mapRows($, sessionId, { tries: 2 }).catch(() => {});
    } catch { /* Bookkeeping only. */ }
    return started;
  }).catch(($, e, next) => next(e));
  // Relay every main-provider chunk and the original result unchanged. Nothing
  // reads $.state before the step ends: a dispatch reads it as of its first read,
  // and the step's reply rows are stored while it streams.
  on('turn.step', async function* ($, e, next) {
    const sessionId = await $.session.id();
    const key = loopKey(sessionId, e.agentId), rows = { sessionId, turnId: e.turnId, rows: [] };
    stepRows.set(key, rows);
    try {
      const result = yield* next(e);
      try {
        // A question's tool dispatch waits for the user's choice and is aborted
        // with it. Start its display job from the completed provider step instead,
        // including textless question steps and child questions, never raw reports.
        const questions = result.toolUses?.filter((tool) => tool.name === 'AskUserQuestion') ?? [];
        for (const tool of questions) {
          const answer = questionText(tool.input?.questions);
          if (tool.id && answer.trim()) await scheduleAnswer($, { sessionId, turnId: `question:${tool.id}`, step: 'question',
            answer, rows: [], agentId: e.agentId, display: { kind: 'tool', id: tool.id } });
        }
        if (!e.agentId) await noteStep($, e, result, sessionId, rows.rows, next.signal);
        if (questions.length) $.clock.after(0, () => resumePending($, sessionId).catch(() => {}));
      } catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
      return result;
    } finally {
      if (stepRows.get(key) === rows) stepRows.delete(key);
      if (!e.agentId) {
        await Promise.allSettled([...links]);
        void mapRows($, sessionId).catch(() => {});
      }
    }
  });
  on('session.append', { door: 'response' }, async ($, e, next) => {
    const stored = await next(e);
    try {
      const text = textOf(stored.message.content);
      if (stored.uuid && text.trim()) {
        const sessionId = await $.session.id(), rows = stepRows.get(loopKey(sessionId, e.agentId));
        const block = answerBlock(stored.message.content);
        if (rows) rows.rows.push({ uuid: stored.uuid, text, block });
        await $.state.set({ ...REPLY, id: loopMember(sessionId, e.agentId) }, { uuid: stored.uuid, text, block, ...(rows && { turnId: rows.turnId }) });
      }
    } catch { /* Bookkeeping only; without an id the native notice remains. */ }
    return stored;
  }).catch(($, e, next) => next(e));
  // The person's prompt is stored: in English, keyed to its original. A prompt
  // typed while a turn runs is folded into it as a queued_command row (door
  // delivery on 2.1.294), matched by name whatever door it comes by.
  on('session.append', { door: 'prompt' }, placePrompt).catch(($, e, next) => next(e));
  on('session.append', { message: { name: 'queued_command' } }, placePrompt).catch(($, e, next) => next(e));
  on('turn.complete', async ($, e, next) => {
    let sessionId;
    try {
      sessionId = await $.session.id();
      const key = loopKey(sessionId, e.agentId);
      // Child turn.complete is the delivered report, including host safety
      // framing, rather than a raw pre-review provider step. Never rewrite it.
      const carry = carries.get(key)?.turnId === e.turnId ? carries.get(key) : undefined;
      carries.delete(key);
      if (e.agentId) {
        if (e.reason === 'answer' && !e.isAborted && e.answer) await scheduleAnswer($, {
          sessionId, agentId: e.agentId, turnId: e.turnId, answer: e.answer, rows: [], model: e.usage?.model,
          display: { kind: 'agent', id: e.agentId },
        }, next.signal);
      } else if (carry && ['answer', 'error'].includes(e.reason)) {
        await scheduleAnswer($, { sessionId, turnId: e.turnId, step: 'cut', answer: carry.answer, rows: carry.rows, model: e.usage?.model }, next.signal);
      } else if (e.reason === 'answer' && !e.isAborted && e.answer) {
        await scheduleAnswer($, { sessionId, turnId: e.turnId, answer: e.answer, rows: [], model: e.usage?.model }, next.signal);
      }
    } catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
    finally { if (sessionId) await resumePending($, sessionId, !e.isAborted && e.reason !== 'aborted' && !(await drawsLater($))).catch(() => {}); }
    return next(e);
  });

  on('ui.render', { component: ['ToolUse', 'ToolResult', 'AskUserQuestion'] }, async ($, e, next) => {
    const drawn = await next(e);
    try {
      await noteSurface($, e);
      // A plugin-created question can have no provider step. A real render is
      // another safe dispatch to start its queued display, without delaying UI.
      if (e.component === 'AskUserQuestion') void resumePending($, await $.session.id()).catch(() => {});
      return await taskDrawing($, e, drawn);
    } catch { return drawn; }
  });
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e);
    await noteSurface($, e);
    if (e.props.isSummary || typeof e.props.text !== 'string' || !e.props.text.trim() || !e.requestId) return drawn;
    const { value } = await $.state.get({ ...ANSWERS, id: `row:${e.requestId}` });
    if (typeof value?.translated !== 'string') {
      void lookUp($, e.requestId).catch(() => {});
      return drawn;
    }
    // Under a surface's own id (see mapRows), only the block showing exactly the
    // reply row's text draws the answer, never another block of the same message.
    if (typeof value.text === 'string' && value.text.trim() !== e.props.text.trim()) return drawn;
    const { Box, Text, Markdown } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [
      drawn,
      Box({ flexDirection: 'column', marginTop: 1, paddingLeft: 2, children: [
        Text({ dimColor: true, children: displayLabel('output') }),
        Markdown({ text: value.translated }),
      ] }),
    ] });
  });

  // The English row is what the model read; the Chinese original is drawn under
  // it for comparison, display only, like a translated answer. A surface that
  // draws a prompt from its own copy of what was sent (the desktop app) shows the
  // original in the row: the row gets the English, as the transcript holds it.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.props.origin?.kind === 'task-notification') {
      const drawn = await next(e);
      try { await noteSurface($, e); return await taskDrawing($, e, drawn); } catch { return drawn; }
    }
    if (!e.requestId) return next(e);
    await noteSurface($, e);
    let { value } = await $.state.get({ ...PROMPTS, id: `row:${e.requestId}` });
    if (typeof value?.original !== 'string' && isPerson(e.props.origin) && typeof e.props.text === 'string') {
      // No record under this id yet: a row showing exactly the English, or the
      // original, of a prompt still waiting for its row, or, on a remote surface,
      // of one folded into a running turn whose id there is not known yet.
      // Identical English from different originals is ambiguous and draws none, as in Pi.
      const sessionId = await $.session.id();
      const { value: waiting } = await $.state.get({ ...WAITING, id: member(sessionId) });
      const shown = e.props.text.trim();
      const folded = e.surface === 'terminal' ? [] : (unmapped.get(sessionId) || []).filter((entry) => entry.folded);
      const matches = [...(Array.isArray(waiting) ? waiting : []), ...folded]
        .filter((entry) => typeof entry?.original === 'string' && [entry.submitted ?? entry.text, entry.original].some((text) => text?.trim() === shown));
      value = matches.every((entry) => entry.original === matches[0].original) ? matches.at(-1) : undefined;
    }
    if (typeof value?.original !== 'string') {
      if (isPerson(e.props.origin)) void lookUp($, e.requestId).catch(() => {});
      return next(e);
    }
    const sent = value.submitted ?? value.text ?? value.translated;
    const at = typeof e.props.text === 'string' && typeof sent === 'string' && !holdsPrompt(e.props.text, sent)
      ? promptAt(e.props.text, value.original) : -1;
    const drawn = await next(at < 0 ? e : { ...e, props: { ...e.props,
      text: e.props.text.slice(0, at) + sent + e.props.text.slice(at + value.original.trim().length) } });
    const { Box, Text } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [
      drawn,
      Box({ flexDirection: 'column', paddingLeft: 2, children: [
        Text({ dimColor: true, children: displayLabel('input') }),
        Text({ children: value.original }),
      ] }),
    ] });
  });

  // Keyboard-first settings: every row is a plain hotkey Button the focused pane
  // arms (arrows also walk them, Enter presses), so no Tab ring is needed.
  on('ui.render', { component: 'Pane', requestId: SETTINGS_PANE }, async ($, e) => {
    const { Box, Text, Input, Button } = $.ui.resolve(e);
    const sessionId = await $.session.id();
    if (visibleSessionId !== sessionId) return Text({ dimColor: true, children: 'Session changed. Reopen /translator to load its settings.' });
    const config = visible;
    const pi = config.claudeBackend === 'pi';
    const model = modelSetting(config);
    const set = (name, value) => paneControl($, sessionId, name, value);
    const heading = (text, aside) => Box({ flexDirection: 'row', columnGap: 1, marginTop: 1, children: [
      Text({ bold: true, dimColor: true, children: text }),
      ...(aside ? [Text({ dimColor: true, children: `· ${aside}` })] : []),
    ] });
    // A fixed key column, then the value, then a dim hint cut at the pane's edge.
    const row = (button, value, hint, valueWidth = 10) => Box({ flexDirection: 'row', children: [
      Box({ width: 17, flexShrink: 0, children: Button({ ...button, plain: true }) }),
      Box({ key: `${button.key}-value`, ...(valueWidth ? { width: valueWidth } : { marginRight: 2 }), flexShrink: 0, children: value }),
      Text({ dimColor: true, wrap: 'truncate-end', children: hint }),
    ] });
    const state = (field) => {
      const value = featureState(config, field, visibleLocked);
      return Text({ bold: value === 'ON', color: value === 'ON' ? 'success' : value === 'LOCKED' ? 'warning' : 'inactive', children: value });
    };
    const modelHint = model !== 'follow' ? 'pinned for translations only'
      : pi ? 'Pi’s default, not the Claude session model' : 'follows the session, including /model';
    return Box({ flexDirection: 'column', paddingX: 1, children: [
      Box({ flexDirection: 'row', justifyContent: 'space-between', children: [
        Text({ bold: true, children: TOOL }),
        Text({ dimColor: true, children: 'this session · applies at once' }),
      ] }),
      heading('SWITCHES'),
      ...FEATURES.map(({ id, field, label, hint }, index) => row(
        { key: `settings-${id}`, hotkey: String(index + 1), label, onPress: () => set(id, 'toggle') },
        state(field), id === 'input' && visibleLocked ? LOCKED : hint)),
      heading('TRANSLATION MODEL', pi ? 'Pi backend' : 'Claude native'),
      row({ key: 'settings-model', hotkey: 'm', label: 'Model', onPress: () => set('model', NEXT) },
        Text({ bold: true, children: model }), modelHint, 0),
      row({ key: 'settings-thinking', hotkey: 't', label: 'Thinking', onPress: () => set('thinking', NEXT) },
        Text({ bold: true, children: config.thinkingLevel }), THINKING_LEVELS.join(' · '), 0),
      Box({ flexDirection: 'row', children: [
        Box({ width: 17, flexShrink: 0, children: Button({ key: 'settings-model-edit', hotkey: 'i', label: 'Model ID', plain: true,
          onPress: () => { $.ui.focus({ requestId: SETTINGS_PANE, key: 'settings-model-id' }).catch(() => {}); } }) }),
        Box({ flexGrow: 1, children: Input({ key: 'settings-model-id', value: model === 'follow' ? '' : model,
          placeholder: pi ? 'provider/model, then Enter' : 'sonnet or a full model ID, then Enter', submitLabel: 'Apply',
          onSubmit: (value) => set('model', value.trim()) }) }),
      ] }),
      ...(hasActive(sessionId) ? [Box({ marginTop: 1, children: row(
        { key: 'settings-cancel', hotkey: '4', label: 'Cancel', onPress: () => cancelTranslations($, sessionId) },
        Text({ color: 'warning', children: 'running' }), 'stops the pending translation') })] : []),
      ...(paneMessages.has(sessionId) ? [Box({ key: 'settings-message', marginTop: 1, children: Text({ color: 'warning', children: paneMessages.get(sessionId) }) })] : []),
      Box({ flexDirection: 'row', justifyContent: 'space-between', marginTop: 1, children: [
        Text({ dimColor: true, wrap: 'truncate-end', children: '1–3 toggle · m model · t thinking · i model ID · esc close' }),
        Button({ key: 'settings-close', label: 'Done', plain: true, role: 'dismiss', onPress: () => $.ui.close({ id: SETTINGS_PANE }) }),
      ] }),
    ] });
  });

  // The short status rides at the end of the dim hint line under the prompt.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const sessionId = await $.session.id();
    if (visibleSessionId !== sessionId) {
      void adopt($, sessionId).catch(() => {});
      return next(e);
    }
    if (e.surface === 'terminal') {
      const isDraft = e.props.isDraft === true;
      if (isDraft && !drafts.get(sessionId)) void restoreOriginal($, sessionId).catch(() => {});
      drafts.set(sessionId, isDraft);
    }
    const tasks = [...(active.get(sessionId) || [])];
    const translating = tasks.find((task) => task.direction === 'input')?.direction ?? tasks[0]?.direction;
    const status = compactStatus(visible, { inputLocked: visibleLocked, translating });
    return next({ ...e, props: { ...e.props, tail: `${e.props.tail ?? ''}  ${status}` } });
  });

  // The switches above the prompt. They carry no hotkeys: a digit typed into an
  // empty prompt box would press them. Ctrl+X, Tab reaches the row.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e);
    const { Box, Button } = $.ui.resolve(e);
    const sessionId = await $.session.id();
    const modes = visibleSessionId === sessionId ? visible : DEFAULTS;
    return Box({ flexDirection: 'column', children: [
      await next(e),
      Box({ flexDirection: 'row', columnGap: 1, children: [
        ...FEATURES.map(({ id, field, label }) => Button({ key: `translation-${id}`,
          label: `${label}: ${featureState(modes, field, visibleSessionId === sessionId && visibleLocked)}`, onPress: () => control($, id, 'toggle', sessionId) })),
        ...(hasActive(sessionId) ? [Button({ key: 'translation-cancel', label: 'Cancel translation', onPress: () => cancelTranslations($, sessionId) })] : []),
      ] }),
    ] });
  });
}
