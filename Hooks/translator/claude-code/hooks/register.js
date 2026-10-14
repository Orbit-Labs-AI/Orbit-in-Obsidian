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
const paneMessages = new Map();
const active = new Map();
let visible = { ...DEFAULTS };
let visibleLocked = false;
let visibleSessionId;
const completedOutputs = new Map();
const ANSWERS = { plugin: 'translator', key: 'answers' };
const PROMPTS = { plugin: 'translator', key: 'prompts' };
// Claude Code reloads this module whenever its files change (an update, a branch
// switch), mid-turn too: the old copy finishes the hooks it is running while the
// new one, with fresh variables, takes every later event. What both copies must
// agree on lives in the session's $.state, one member per session:
const WAITING = { plugin: 'translator', key: 'waiting' }; // translated prompts not stored yet
const REPLY = { plugin: 'translator', key: 'reply' }; // this turn's last reply row
const HANDLED = { plugin: 'translator', key: 'handled' }; // the last answer taken for translation
const MEMORY = { plugin: 'translator', key: 'memory' }; // settings under TRANSLATOR_NO_PERSIST=1
const RECALL = { plugin: 'translator', key: 'recall' }; // original/translation pairs for editable history
const FOLDED = { plugin: 'translator', key: 'folded' }; // folded prompts a remote surface's id is not known for yet
const member = (sessionId) => `session:${sessionId}`;
// This copy's own list of translated prompts waiting for their stored row.
const waitingPrompts = new Map();
const recalls = new Map();
let recallTimer;
const recallFor = (sessionId) => {
  if (!recalls.has(sessionId)) recalls.set(sessionId, createRecall());
  return recalls.get(sessionId);
};
async function refreshRecall($, sessionId) {
  const recall = recallFor(sessionId);
  if (recall.busy || !recall.hasRecords()) return;
  recall.busy = true;
  try {
    const draft = await $.prompt.read();
    const candidate = recall.candidate(draft.text);
    if (!candidate || await $.session.id() !== sessionId) return;
    recall.pending = candidate;
    const result = await $.prompt.fill({ text: candidate.original, mode: 'replace' });
    if (result.isFilled && result.text === candidate.original && await $.session.id() === sessionId) recall.recalled(candidate);
  } finally { recall.pending = undefined; recall.busy = false; }
}
// Sessions a remote surface (the desktop app) has drawn rows of in this copy.
const remoteSessions = new Set();
const WAITING_LIMIT = 20;
// Prompts the person typed: the only ones translated, and the only rows drawn.
const PEOPLE = ['composer', 'sdk', 'bridge'];
let stepRows; // main-loop rows for the current provider step, bound to its session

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
  } catch { /* Composer history remains usable when optional recall state cannot be kept. */ }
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
  const file = await workerFile($);
  let stdout, exitCode;
  if (!signal) {
    const result = await $.process.run(['node', file], { stdin: JSON.stringify(payload), timeoutMs });
    if (result.isStdoutTruncated) throw new Error('Translation worker output was truncated');
    ({ stdout, exitCode } = result);
  } else {
    // 2.1.292 supports stream.return(), not a process.run signal. Closing it
    // kills the fixed worker; SIGTERM aborts the bridge's optional Pi child.
    // No fixed time limit: a set timeoutMs bounds each model request, and
    // cancelling the translation closes the worker.
    const stream = $.process.spawn({ argv: ['node', file], input: JSON.stringify(payload) });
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
        if (stdout.length > 4 * 1024 * 1024) throw new Error('Translation worker output exceeded its limit');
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
async function worker($, input, signal) {
  try {
    let result = await invoke($, input, signal);
    // One native completion, and a second on another model only when the worker
    // asks again for a reply that came back cut short. There is no
    // post-translation review call.
    for (let completions = 0; result.status === 'prepared'; completions++) {
      if (completions === 2) throw new Error('Translation worker unexpectedly requested another completion');
      if (signal?.aborted || await $.session.id() !== input.sessionId) return { status: 'cancelled' };
      let response;
      try {
        // No tools, transcript, recursive Claude process, or main-model changes.
        response = await abortable($.model.complete(result.request, { signal }), signal);
      } catch {
        response = { isAnswered: false, reason: signal?.aborted ? 'aborted' : 'api-error' };
      }
      // Never finish/cache a late successful response from a cancelled call.
      if (signal?.aborted || await $.session.id() !== input.sessionId) return { status: 'cancelled' };
      result = await invoke($, { operation: 'finish', sessionId: input.sessionId, continuation: result.continuation, response }, signal);
    }
    return result;
  } catch (error) {
    if (signal?.aborted) return { status: 'cancelled', error: 'Translation cancelled' };
    throw error;
  }
}
function redraw($) { $.ui.invalidate('ui.render'); }
function cancelOtherSessions($, sessionId) {
  for (const [id, tasks] of active) if (id !== sessionId) for (const task of tasks) task.stop.abort();
  redraw($);
}
function beginTranslation($, sessionId, direction, turnId, signal) {
  const stop = new AbortController();
  const task = { sessionId, direction, turnId, stop };
  const tasks = active.get(sessionId) || new Set();
  tasks.add(task);
  active.set(sessionId, tasks);
  const abort = () => { stop.abort(); redraw($); };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  redraw($);
  const commit = () => {
    tasks.delete(task);
    if (!tasks.size && active.get(sessionId) === tasks) active.delete(sessionId);
    redraw($);
  };
  return { ...task, commit, finish: () => {
    signal?.removeEventListener('abort', abort);
    commit();
  } };
}
async function isLive($, task) {
  if (await $.session.id() !== task.sessionId) task.stop.abort();
  return !task.stop.signal.aborted;
}
function hasActive(sessionId) {
  return [...(active.get(sessionId) || [])].some((task) => !task.stop.signal.aborted);
}
async function cancelTranslations($, sessionId, turnId) {
  if (await $.session.id() !== sessionId) return;
  for (const task of active.get(sessionId) || []) {
    if (!turnId || task.turnId === turnId || task.direction === 'input') task.stop.abort();
  }
  redraw($);
}

async function showRecord($, data, task) {
  if (!(await isLive($, task))) return;
  const output = data.direction === 'output';
  const text = [
    `[${noticeTitle(data.direction, data)}]`,
    output ? 'Original answer:' : 'Original prompt:', data.original,
    data.error ? 'Translation error:' : output ? 'Chinese translation (not sent to model):' : 'English translation:',
    data.error || data.translated,
    ...(data.submitted && data.submitted !== data.translated ? ['Actual submitted prompt:', data.submitted] : []),
    `Local translation trace: ${data.traceFile || '(in memory)'} · ${data.requestId}`,
  ].join('\n\n');
  const kept = await $.session.append({ message: { type: 'system', content: [{ type: 'text', text }] } });
  if (kept.deny) throw new Error('Translation notice was refused');
}
async function refreshFor($, sessionId) {
  if (await $.session.id() !== sessionId) return;
  cancelOtherSessions($, sessionId);
  const result = await worker($, { operation: 'config', sessionId, modes: await modesFor($, sessionId) });
  if (result.status !== 'config') throw new Error('Translation configuration unavailable');
  if (await $.session.id() !== sessionId) return;
  visible = result.config;
  visibleLocked = result.inputLocked === true;
  visibleSessionId = sessionId;
  redraw($); // Both the open Pane and the unchanged three-button band.
  return result.config;
}
async function refresh($) {
  const sessionId = await $.session.id();
  return inSessionQueue(sessionId, () => refreshFor($, sessionId));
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
    let update = false;
    try {
      if (field && arg !== 'status') {
        const value = modeValue(arg, result.config[field]);
        if (field === 'enabled' && value && result.inputLocked) throw new Error(LOCKED);
        modes[field] = value;
        update = true;
      } else if (command === 'model' && arg !== undefined) {
        modes.translatorModel = arg !== NEXT ? arg
          : following(result.config.claudeBackend === 'pi' ? ['follow'] : MODEL_CYCLE, modelSetting(result.config));
        update = true;
      } else if (command === 'thinking' && arg !== undefined) {
        modes.thinkingLevel = arg !== NEXT ? arg : following(THINKING_LEVELS, result.config.thinkingLevel);
        update = true;
      }
      applySettings(result.config, modes); // Validate before either store is touched.
    } catch (error) { return { text: error.message }; }
    if (update) {
      if (result.persistent) await $.store.set(`modes:${sessionId}`, modes);
      else {
        await $.state.set({ ...MEMORY, id: member(sessionId) }, modes);
        memoryModes.set(sessionId, modes);
      }
    }
    paneMessages.delete(sessionId);
    const config = await refreshFor($, sessionId);
    return config ? { text: summary(config, visibleLocked) } : changed;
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
async function showAnswer($, task, rows, data) {
  if (!(await isLive($, task))) return;
  // Text cannot identify a reply: especially a common final row like "Done.".
  // Without rows noted by this copy (another copy noted them across a reload),
  // use this turn's last stored reply row, and only when it ends the answer.
  let last = rows.at(-1);
  if (!last) {
    const { value } = await $.state.get({ ...REPLY, id: member(task.sessionId) });
    if (value?.uuid && value.text.trim() && data.original.trimEnd().endsWith(value.text.trim())) last = value;
  }
  if (!last?.uuid) return;
  await $.state.set({ ...ANSWERS, id: `row:${last.uuid}` }, { translated: data.translated });
  await linkRow($, task.sessionId, data.requestId, last.uuid);
  if (await drawnElsewhere($, task.sessionId)) {
    void shareRows($, task.sessionId, [{ row: last.uuid, direction: 'output', translated: data.translated }], 8).catch(() => {});
  }
}
// One translation per answer, also when a reload mid-turn leaves two copies of
// this module: the old one finishing the step, the new one at turn.complete.
// A step answer counts by its text: a repeated step with a new answer is new.
async function claimAnswer($, sessionId, turnId, answer, fallback) {
  const key = `${sessionId}:${turnId}`;
  if (fallback ? completedOutputs.has(key) : completedOutputs.get(key) === answer) return false;
  completedOutputs.set(key, answer);
  if (completedOutputs.size > 64) completedOutputs.delete(completedOutputs.keys().next().value);
  try {
    const ref = { ...HANDLED, id: member(sessionId) };
    const { value } = await $.state.get(ref);
    if (value?.turnId === turnId && (fallback || value.answer === answer)) return false;
    await $.state.set(ref, { turnId, answer });
  } catch { /* This copy's own record still applies. */ }
  return true;
}
// Save which row shows a translation with the session's journal; display only.
// Awaited: a copy of this module replaced by a reload stops once its hook
// returns, and an unawaited write would be lost with it.
async function linkRow($, sessionId, requestId, row) {
  try { await invoke($, { operation: 'link', sessionId, requestId, row }, undefined, 10000); } catch { /* Display only. */ }
}
// A remote surface draws some rows under ids of its own: the desktop app draws a
// text block of a reply as `<API message id>-t<n>`, and a prompt typed mid-turn
// under the id it sent the prompt with. The worker reads them from the session's
// transcript, and each one gets its row's display record; an answer's keeps the
// row's text, since a block of the same message may answer to one of them. A row
// the transcript does not hold yet is asked for again, up to `tries` asks in all.
// `onShared` hears each row whose ids were saved. False when the worker could not answer.
async function shareRows($, sessionId, entries, tries = 1, onShared) {
  for (let attempt = 1; entries.length; attempt++) {
    const result = await invoke($, { operation: 'ids', sessionId, rows: entries.map((entry) => entry.row) }, undefined, 10000);
    if (await $.session.id() !== sessionId) return true;
    if (result.status !== 'ids') return false;
    for (const { row, ids, text } of result.rows) {
      const entry = entries.findLast((candidate) => candidate.row === row);
      for (const id of entry ? ids : []) {
        if (entry.direction === 'output') await $.state.set({ ...ANSWERS, id: `row:${id}` }, { translated: entry.translated, text });
        else await $.state.set({ ...PROMPTS, id: `row:${id}` }, promptRecord(entry));
      }
      if (entry && ids.length) await onShared?.(row);
    }
    const missing = new Set(result.missing);
    entries = entries.filter((entry) => missing.has(entry.row));
    if (!entries.length || attempt >= tries) break;
    await $.clock.sleep(500);
  }
  return true;
}
const promptRecord = ({ original, translated, submitted }) => ({ original, translated, ...(typeof submitted === 'string' && { submitted }) });
async function drawnElsewhere($, sessionId) {
  try { return (await $.session.surfaces()).some((surface) => surface !== 'terminal'); }
  catch { return remoteSessions.has(sessionId); } // A host without $.session.surfaces.
}
// Once per session in this copy, the rows linked so far get a remote surface's
// ids: as they are restored with one attached, or when one first draws a row. A
// pass that fails is tried again by a later draw, 30 seconds on.
const sharedSessions = new Map(); // session -> true, or when to try again
async function shareJournal($, sessionId, rows) {
  const state = sharedSessions.get(sessionId);
  if (state === true || (state !== undefined && await $.clock.now() < state)) return;
  sharedSessions.set(sessionId, true);
  let shared = false;
  try {
    if (!rows) {
      const result = await worker($, { operation: 'rows', sessionId });
      if (result.status === 'rows') rows = result.rows;
    }
    shared = !!rows && (!rows.length || await shareRows($, sessionId, rows));
  } finally {
    if (!shared) sharedSessions.set(sessionId, await $.clock.now() + 30000);
  }
}
async function noteSurface($, e) {
  if (e.surface === 'terminal') return;
  const sessionId = await $.session.id();
  remoteSessions.add(sessionId);
  void shareJournal($, sessionId).catch(() => {});
}

const textOf = (content) => (Array.isArray(content) ? content : [])
  .filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n');
// A stored row holds a translated prompt when the English fills whole lines of
// its text: a prompt row is the prompt (context blocks follow on lines of their
// own), and a queued_command frames it with lines of the engine's own. Part of
// a longer prompt never matches. Returns where the prompt starts, or -1.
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
    const added = (Array.isArray(saved) ? saved : []).filter((entry) => typeof entry?.text === 'string' && !known.has(entry.requestId));
    waitingPrompts.set(sessionId, [...own, ...added]);
  }
  return waitingPrompts.get(sessionId);
}
async function keepWaiting($, sessionId, entries) {
  waitingPrompts.set(sessionId, entries.slice(-WAITING_LIMIT));
  try { await $.state.set({ ...WAITING, id: member(sessionId) }, waitingPrompts.get(sessionId)); } catch { /* Display only. */ }
}
const addWaiting = ($, sessionId, entry) => serialized(waitingUpdates, sessionId, async () =>
  keepWaiting($, sessionId, [...await waitingFor($, sessionId), entry]));
const dropWaiting = ($, sessionId, requestId) => serialized(waitingUpdates, sessionId, async () =>
  keepWaiting($, sessionId, (await waitingFor($, sessionId)).filter((entry) => entry.requestId !== requestId)));
const takeWaiting = ($, sessionId, text) => serialized(waitingUpdates, sessionId, async () => {
  let entries = await waitingFor($, sessionId);
  let found = entries.find((entry) => holdsPrompt(text, entry.text));
  if (!found) {
    entries = await waitingFor($, sessionId, true);
    found = entries.find((entry) => holdsPrompt(text, entry.text));
  }
  if (found) await keepWaiting($, sessionId, entries.filter((entry) => entry !== found));
  return found;
});
// Prompts folded into a running turn whose id on a remote surface is not known
// yet. The worker reads that id from the transcript, and the engine writes a
// folded row there only when it next flushes, which a long step can put off for
// minutes; until then such a row is drawn by the English it shows (UserMessage).
// Like waiting prompts, each copy of this module mirrors its list to $.state.
const foldedPrompts = new Map();
const foldedUpdates = new Map();
async function foldedFor($, sessionId) {
  if (!foldedPrompts.has(sessionId)) {
    let saved;
    try { ({ value: saved } = await $.state.get({ ...FOLDED, id: member(sessionId) })); } catch { /* Display only. */ }
    foldedPrompts.set(sessionId, Array.isArray(saved) ? saved.filter((entry) => typeof entry?.row === 'string') : []);
  }
  return foldedPrompts.get(sessionId);
}
const changeFolded = ($, sessionId, change) => serialized(foldedUpdates, sessionId, async () => {
  foldedPrompts.set(sessionId, change(await foldedFor($, sessionId)).slice(-WAITING_LIMIT));
  try { await $.state.set({ ...FOLDED, id: member(sessionId) }, foldedPrompts.get(sessionId)); } catch { /* Display only. */ }
});
const unfold = ($, sessionId) => (row) => changeFolded($, sessionId, (entries) => entries.filter((entry) => entry.row !== row));
// When a step ends the engine has written its rows: ask again for folded rows' ids.
const mapping = new Set();
async function mapFolded($, sessionId) {
  if (mapping.has(sessionId)) return;
  mapping.add(sessionId);
  try {
    const entries = await foldedFor($, sessionId);
    if (entries.length) await shareRows($, sessionId, entries.map((entry) => ({ direction: 'input', ...entry })), 2, unfold($, sessionId));
  } finally { mapping.delete(sessionId); }
}
// Draw the original under the stored row that holds its translation.
async function placePrompt($, e, next) {
  const stored = await next(e);
  try { await placeOriginal($, e, stored); } catch { /* Display bookkeeping only; the prompt itself is stored as sent. */ }
  return stored;
}
async function placeOriginal($, e, stored) {
  const uuid = stored?.uuid || e.uuid;
  const text = textOf(stored?.message?.content ?? e.message?.content);
  if (e.agentId || !uuid || !text.trim()) return;
  const sessionId = await $.session.id();
  const entry = await takeWaiting($, sessionId, text);
  if (!entry) return;
  const record = { original: entry.original, translated: entry.translated, submitted: entry.text };
  await $.state.set({ ...PROMPTS, id: `row:${uuid}` }, record);
  await linkRow($, sessionId, entry.requestId, uuid);
  // Folded into a running turn, the prompt is drawn elsewhere under the id it was
  // sent with, which the worker reads once the engine has written this row; until
  // then it is drawn by its English.
  if ((stored?.message?.type ?? e.message?.type) === 'attachment' && await drawnElsewhere($, sessionId)) {
    await changeFolded($, sessionId, (entries) => [...entries.filter((entry) => entry.row !== uuid), { row: uuid, ...record }]);
    void shareRows($, sessionId, [{ row: uuid, direction: 'input', ...record }], 8, unfold($, sessionId)).catch(() => {});
  }
}
// Draw a resumed session's display rows again from its journal.
async function restoreRows($) {
  const sessionId = await $.session.id();
  const { value } = await $.state.get({ ...RECALL, id: member(sessionId) });
  for (const entry of Array.isArray(value) ? value : []) recallFor(sessionId).remember(entry);
  const result = await worker($, { operation: 'rows', sessionId });
  if (result.status !== 'rows' || await $.session.id() !== sessionId) return;
  for (const entry of result.recall || []) recallFor(sessionId).remember(entry);
  for (const entry of result.rows) {
    if (entry.direction !== 'output') recallFor(sessionId).remember(entry);
    if (entry.direction === 'output') await $.state.set({ ...ANSWERS, id: `row:${entry.row}` }, { translated: entry.translated });
    else await $.state.set({ ...PROMPTS, id: `row:${entry.row}` }, promptRecord(entry));
  }
  if (await drawnElsewhere($, sessionId)) await shareJournal($, sessionId, result.rows);
  redraw($);
}
async function translateAnswer($, answer, turnId, { sessionId, signal, rows = [], fallback = false } = {}) {
  sessionId ??= await $.session.id();
  if (await $.session.id() !== sessionId || signal?.aborted) return;
  // A bypass counts as handled: turn.complete may contain only an English last
  // row of a Chinese answer. Skip before model/mode reads or worker startup.
  if (!(await claimAnswer($, sessionId, turnId, answer, fallback))) return;
  if (!needsTranslation(answer, { output: true })) return;
  const task = beginTranslation($, sessionId, 'output', turnId, signal);
  try {
    const modes = await abortable(inSessionQueue(sessionId, () => modesFor($, sessionId)), task.stop.signal);
    const model = await sessionModel($);
    if (!(await isLive($, task))) return;
    const result = await worker($, { operation: 'output', sessionId, turnId, text: answer, model, modes }, task.stop.signal);
    if (!(await isLive($, task)) || result.status === 'cancelled') return;
    // The translation is complete. Host state/notice writes are asynchronous
    // and cannot be rolled back, so stop offering cancellation before them.
    task.commit();
    if (result.status === 'translated' && typeof result.data?.translated === 'string') {
      try { await showAnswer($, task, rows, result.data); }
      catch { await outputWarning($, 'Chinese answer could not be drawn; it remains in the ctrl+o transcript.'); }
    }
    if (result.data) await showRecord($, result.data, task);
    if (result.status === 'failed') await outputWarning($, 'Output translation unavailable; original answer retained.');
  } catch (error) {
    if (!task.stop.signal.aborted) throw error;
  } finally { task.finish(); }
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
    await refresh($);
    void restoreRows($).catch(() => {});
    return next(e);
  });
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    await refresh($);
    void restoreRows($).catch(() => {});
    return next(e);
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
    const recall = recallFor(await $.session.id());
    const pending = recall.pending;
    if (pending && e.text === pending.original && e.mode === 'replace') {
      const draft = await $.prompt.read();
      if (!recall.current(pending, draft.text)) return { isFilled: false };
    }
    const result = await next(e);
    if (result.isFilled) recall.edited(e.mode === 'replace' ? e.text : (await $.prompt.read()).text);
    return result;
  });
  on('session.end', async ($, e, next) => {
    recallTimer?.cancel();
    recallTimer = undefined;
    recalls.clear();
    return next(e);
  });
  on('turn.abort', async ($, e, next) => {
    await cancelTranslations($, await $.session.id(), e.turnId);
    return next(e); // Observe native aborts; never take over an existing keybinding.
  });

  on('prompt.submit', async ($, e, next) => {
    if (!PEOPLE.includes(e.origin.kind) || !needsTranslation(e.text)) return next(e);
    const sessionId = await $.session.id();
    const task = beginTranslation($, sessionId, 'input', undefined, next.signal);
    const cancelled = { drop: 'Prompt NOT sent: translation was cancelled or the session changed.' };
    let waiting;
    try {
      const modes = await abortable(inSessionQueue(sessionId, () => modesFor($, sessionId)), task.stop.signal);
      const model = await sessionModel($);
      if (!(await isLive($, task))) return cancelled;
      const result = await worker($, {
        operation: 'input', sessionId, text: e.text, model, modes,
        source: e.origin.kind, imageCount: e.attachments?.length || 0,
        ...(e.origin.kind === 'composer' && { replay: recallFor(sessionId).takeReplay(e.text) }),
      }, task.stop.signal);
      if (!(await isLive($, task)) || result.status === 'cancelled') return cancelled;
      task.commit(); // No longer translating; native abort still guards submission below.
      if (result.data) await showRecord($, result.data, task);
      if (!(await isLive($, task))) return cancelled;
      if (result.status === 'skipped') return next(e);
      if (result.status !== 'translated' || typeof result.text !== 'string' || !result.data) {
        return { drop: `Prompt NOT sent: ${result.error || 'translation unavailable'}` };
      }
      // No editor/history mutation, re-submission, or context addition. The
      // stored row gets the original drawn under it (session.append below); a
      // prompt typed while a turn runs is stored after next() has returned.
      waiting = { text: result.text, original: result.data.original, translated: result.data.translated, requestId: result.data.requestId };
      await addWaiting($, sessionId, waiting).catch(() => {});
      const entered = await next({ ...e, text: result.text });
      if (entered?.drop) void dropWaiting($, sessionId, waiting.requestId).catch(() => {});
      else await rememberRecall($, sessionId, result.data);
      return entered;
    } catch (error) {
      if (waiting) void dropWaiting($, sessionId, waiting.requestId).catch(() => {});
      if (task.stop.signal.aborted) return cancelled;
      throw error;
    } finally { task.finish(); }
  }).catch((_$, _e, next) => {
    if (next.called) throw new Error('Downstream prompt submission failed');
    return { drop: 'Prompt NOT sent: translation, local recording, or preview failed.' };
  });

  // A turn's reply rows start here: a row of an earlier turn never carries this
  // turn's answer.
  on('turn.start', async ($, e, next) => {
    const started = await next(e);
    try { await $.state.set({ ...REPLY, id: member(await $.session.id()) }, { uuid: '', text: '' }); }
    catch { /* Bookkeeping only. */ }
    return started;
  }).catch(($, e, next) => next(e));
  // Append notices before the native transcript's final flush, while relaying
  // every main-provider chunk and the original result unchanged. Nothing reads
  // $.state before the step ends: a dispatch reads it as of its first read, and
  // the step's reply rows are stored while it streams.
  on('turn.step', async function* ($, e, next) {
    const sessionId = await $.session.id();
    const rows = { sessionId, rows: [] };
    if (!e.agentId) stepRows = rows;
    try {
      const result = yield* next(e);
      if (!e.agentId && result.stopReason === 'end_turn' && !result.toolUses?.length && result.answer) {
        try { await translateAnswer($, result.answer, e.turnId, { sessionId, signal: next.signal, rows: rows.rows }); }
        catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
      }
      return result;
    } finally {
      if (stepRows === rows) stepRows = undefined;
      if (!e.agentId) void mapFolded($, sessionId).catch(() => {});
    }
  });
  on('session.append', { door: 'response' }, async ($, e, next) => {
    const stored = await next(e);
    try {
      const text = textOf(stored.message.content);
      if (!e.agentId && stored.uuid && text.trim()) {
        const sessionId = await $.session.id();
        if (stepRows?.sessionId === sessionId) stepRows.rows.push({ uuid: stored.uuid, text });
        await $.state.set({ ...REPLY, id: member(sessionId) }, { uuid: stored.uuid, text });
      }
    } catch { /* Bookkeeping only; without an id the native notice remains. */ }
    return stored;
  }).catch(($, e, next) => next(e));
  // The person's translated prompt is stored: key its original to that row. A
  // prompt typed while a turn runs is folded into it as a queued_command row
  // (door delivery on 2.1.294), matched by name whatever door it comes by.
  on('session.append', { door: 'prompt' }, placePrompt).catch(($, e, next) => next(e));
  on('session.append', { message: { name: 'queued_command' } }, placePrompt).catch(($, e, next) => next(e));
  on('turn.complete', async ($, e, next) => {
    if (e.agentId || e.reason !== 'answer' || e.isAborted || !e.answer) return next(e);
    try { await translateAnswer($, e.answer, e.turnId, { signal: next.signal, fallback: true }); }
    catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
    return next(e);
  });

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e);
    await noteSurface($, e);
    if (e.props.isSummary || !e.props.text.trim() || !e.requestId) return drawn;
    const { value } = await $.state.get({ ...ANSWERS, id: `row:${e.requestId}` });
    if (typeof value?.translated !== 'string') return drawn;
    // Under a surface's own id (see shareRows), only the block showing exactly the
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
    if (!e.requestId) return next(e);
    await noteSurface($, e);
    let { value } = await $.state.get({ ...PROMPTS, id: `row:${e.requestId}` });
    if (typeof value?.original !== 'string' && PEOPLE.includes(e.props.origin?.kind) && typeof e.props.text === 'string') {
      // No record under this id yet: a row showing exactly the English, or the
      // original, of a prompt still waiting for its row (a safety net for a row
      // stored in a shape not recognized above), or of one folded into a running
      // turn whose id here is not known yet. Identical English from different
      // originals is ambiguous and draws none, as in Pi.
      const id = member(await $.session.id());
      const [{ value: waiting }, { value: folded }] = await Promise.all([$.state.get({ ...WAITING, id }), $.state.get({ ...FOLDED, id })]);
      const shown = e.props.text.trim();
      const matches = [waiting, folded].flatMap((list) => Array.isArray(list) ? list : [])
        .filter((entry) => typeof entry?.original === 'string' && [entry.submitted ?? entry.text, entry.original].some((text) => text?.trim() === shown));
      value = matches.every((entry) => entry.original === matches[0].original) ? matches.at(-1) : undefined;
    }
    if (typeof value?.original !== 'string') return next(e);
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
    if (visibleSessionId !== sessionId) return next(e);
    if (e.surface === 'terminal') {
      if (!e.props.isDraft) {
        recallTimer?.cancel();
        recallTimer = undefined;
      } else if (!recallTimer && recallFor(sessionId).hasRecords()) {
        // Up/Down do not raise prompt.edit in Claude 2.1.296. Poll only while
        // the terminal has a draft and known originals, never in headless mode.
        recallTimer = $.clock.every(150, () => refreshRecall($, sessionId).catch(() => {}));
      }
    }
    const tasks = [...(active.get(sessionId) || [])];
    const translating = tasks.find((task) => task.direction === 'input')?.direction ?? tasks[0]?.direction;
    const status = compactStatus(visible, { inputLocked: visibleLocked, translating });
    return next({ ...e, props: { ...e.props, tail: `${e.props.tail ?? ''}  ${status}` } });
  });

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e);
    const { Box, Button } = $.ui.resolve(e);
    const sessionId = await $.session.id();
    const modes = visibleSessionId === sessionId ? visible : DEFAULTS;
    return Box({ flexDirection: 'column', children: [
      await next(e),
      Box({ flexDirection: 'row', columnGap: 1, children: [
        ...FEATURES.map(({ id, field, label }, index) => Button({ key: `translation-${id}`, hotkey: String(index + 1),
          label: `${label}: ${featureState(modes, field, visibleSessionId === sessionId && visibleLocked)}`, onPress: () => control($, id, 'toggle', sessionId) })),
        ...(hasActive(sessionId) ? [Button({ key: 'translation-cancel', hotkey: '4', label: 'Cancel translation', onPress: () => cancelTranslations($, sessionId) })] : []),
      ] }),
    ] });
  });
}
