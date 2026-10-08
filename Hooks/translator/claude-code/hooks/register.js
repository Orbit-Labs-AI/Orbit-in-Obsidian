import { needsTranslation } from './literals.js';
import { compactStatus, DEFAULTS, displayLabel, FEATURES, featureState, FIELDS, LOCKED, modeValue, noticeTitle, THINKING_LEVELS, TOOL } from './features.js';
import { applySettings, HELP, modelSetting, parseCommand, summary } from './settings.js';

// Tested on Claude Code 2.1.292 and 2.1.294. Of the rows this mod appends, only
// a system notice is guaranteed absent from model context.
const SETTINGS_PANE = 'translation-settings';
// Pane presses step to the next value inside the serialized queue, so quick
// repeated presses advance from the committed value. A typed command cannot pass it.
const NEXT = Symbol('next');
const MODEL_CYCLE = ['follow', 'haiku', 'sonnet', 'opus'];
const following = (cycle, value) => cycle[(cycle.indexOf(value) + 1) % cycle.length];
let bridgePath; // The bridgePath option; otherwise the worker beside this module.
const memoryModes = new Map();
const modeUpdates = new Map();
const paneMessages = new Map();
const active = new Map();
let visible = { ...DEFAULTS };
let visibleLocked = false;
let visibleSessionId;
const completedOutputs = new Map();
const ANSWERS = { plugin: 'translator', key: 'answers' };
const PROMPTS = { plugin: 'translator', key: 'prompts' };
// The translated prompt each session is about to store, for its display row.
const pendingPrompts = new Map();
let stepRows; // main-loop rows for the current provider step, bound to its session

// Serialize the entire read/modify/write/refresh, including memory-only mode.
// A rejected operation cannot poison the queue or block another session.
function inSessionQueue(sessionId, run) {
  const pending = (modeUpdates.get(sessionId) || Promise.resolve()).then(run);
  const settled = pending.catch(() => {});
  modeUpdates.set(sessionId, settled);
  return pending.finally(() => {
    if (modeUpdates.get(sessionId) === settled) modeUpdates.delete(sessionId);
  });
}
async function modesFor($, sessionId) {
  return await $.env.get('TRANSLATOR_NO_PERSIST') === '1'
    ? memoryModes.get(sessionId) || {} : (await $.store.get(`modes:${sessionId}`)) || {};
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
async function invoke($, payload, signal) {
  if (signal?.aborted) throw new Error('Translation cancelled');
  const file = await workerFile($);
  let stdout, exitCode;
  if (!signal) {
    const result = await $.process.run(['node', file], { stdin: JSON.stringify(payload), timeoutMs: 125000 });
    if (result.isStdoutTruncated) throw new Error('Translation worker output was truncated');
    ({ stdout, exitCode } = result);
  } else {
    // 2.1.292 supports stream.return(), not a process.run signal. Closing it
    // kills the fixed worker; SIGTERM aborts the bridge's optional Pi child.
    const stream = $.process.spawn({ argv: ['node', file], input: JSON.stringify(payload) });
    stream.result.catch(() => {});
    const stop = new AbortController();
    const close = () => { void stream.return().catch(() => {}); };
    const abort = () => stop.abort();
    signal.addEventListener('abort', abort, { once: true });
    stop.signal.addEventListener('abort', close, { once: true });
    const timer = $.clock.after(125000, () => stop.abort());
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
      timer.cancel();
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
    // The worker answers a draft that fails its checks with one repair request.
    for (let round = 0; result.status === 'prepared'; round++) {
      if (round === 2) throw new Error('Translation worker asked for too many model calls');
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
  return kept.uuid;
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
      else memoryModes.set(sessionId, modes);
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
  const last = rows.at(-1);
  // Text cannot identify a reply: especially a common final row like "Done.".
  if (!last?.uuid) return;
  await $.state.set({ ...ANSWERS, id: `row:${last.uuid}` }, { translated: data.translated });
  linkRow($, task.sessionId, data.requestId, last.uuid);
}
// Save which row shows a translation with the session's journal; display only.
function linkRow($, sessionId, requestId, row) {
  void worker($, { operation: 'link', sessionId, requestId, row }).catch(() => {});
}
// Draw a resumed session's display rows again from its journal.
async function restoreRows($) {
  const sessionId = await $.session.id();
  const result = await worker($, { operation: 'rows', sessionId });
  if (result.status !== 'rows' || await $.session.id() !== sessionId) return;
  for (const { row, direction, original, translated } of result.rows) {
    if (direction === 'output') await $.state.set({ ...ANSWERS, id: `row:${row}` }, { translated });
    else await $.state.set({ ...PROMPTS, id: `row:${row}` }, { original, translated });
  }
}
async function translateAnswer($, answer, turnId, { sessionId, signal, rows = [], fallback = false } = {}) {
  sessionId ??= await $.session.id();
  if (await $.session.id() !== sessionId || signal?.aborted) return;
  const key = `${sessionId}:${turnId}`;
  if (fallback ? completedOutputs.has(key) : completedOutputs.get(key) === answer) return;
  completedOutputs.set(key, answer);
  if (completedOutputs.size > 64) completedOutputs.delete(completedOutputs.keys().next().value);
  // A bypass counts as handled: turn.complete may contain only an English last
  // row of a Chinese answer. Skip before model/mode reads or worker startup.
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
    await $.ui.status(undefined); // Clear a line pinned by an older version; the prompt hint shows the status.
    await $.command.register({ name: 'translator', description: `${TOOL} settings: Input, Instruction, Output, model and thinking`, argumentHint: '[status|help|input|instruction|output|model|thinking]', immediate: true });
    await refresh($);
    void restoreRows($).catch(() => {});
    return next(e);
  });
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    await refresh($);
    void restoreRows($).catch(() => {});
    return next(e);
  });
  on('command.run', { command: 'translator' }, ($, e) => command($, e.args));
  on('turn.abort', async ($, e, next) => {
    await cancelTranslations($, await $.session.id(), e.turnId);
    return next(e); // Observe native aborts; never take over an existing keybinding.
  });

  on('prompt.submit', async ($, e, next) => {
    if (!['composer', 'sdk', 'bridge'].includes(e.origin.kind) || !needsTranslation(e.text)) return next(e);
    const sessionId = await $.session.id();
    const task = beginTranslation($, sessionId, 'input', undefined, next.signal);
    const cancelled = { drop: 'Prompt NOT sent: translation was cancelled or the session changed.' };
    try {
      const modes = await abortable(inSessionQueue(sessionId, () => modesFor($, sessionId)), task.stop.signal);
      const model = await sessionModel($);
      if (!(await isLive($, task))) return cancelled;
      const result = await worker($, {
        operation: 'input', sessionId, text: e.text, model, modes,
        source: e.origin.kind, imageCount: e.attachments?.length || 0,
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
      // stored prompt row gets the original drawn under it (session.append below).
      pendingPrompts.set(sessionId, { text: result.text, data: result.data });
      try { return await next({ ...e, text: result.text }); }
      finally { pendingPrompts.delete(sessionId); }
    } catch (error) {
      if (task.stop.signal.aborted) return cancelled;
      throw error;
    } finally { task.finish(); }
  }).catch((_$, _e, next) => {
    if (next.called) throw new Error('Downstream prompt submission failed');
    return { drop: 'Prompt NOT sent: translation, local recording, or preview failed.' };
  });

  // Append notices before the native transcript's final flush, while relaying
  // every main-provider chunk and the original result unchanged.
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
    } finally { if (stepRows === rows) stepRows = undefined; }
  });
  on('session.append', { door: 'response' }, async ($, e, next) => {
    const stored = await next(e);
    try {
      const text = stored.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (!e.agentId && stored.uuid && text.trim() && stepRows?.sessionId === await $.session.id()) stepRows.rows.push({ uuid: stored.uuid, text });
    } catch { /* Bookkeeping only; without an id the native notice remains. */ }
    return stored;
  }).catch(($, e, next) => next(e));
  // The person's translated prompt is stored: key its original to that row.
  on('session.append', { door: 'prompt' }, async ($, e, next) => {
    const stored = await next(e);
    try {
      const sessionId = await $.session.id();
      const pending = pendingPrompts.get(sessionId);
      const uuid = e.uuid || stored?.uuid;
      const text = (stored?.message?.content || e.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (pending && uuid && !e.agentId && text.includes(pending.text)) {
        pendingPrompts.delete(sessionId);
        await $.state.set({ ...PROMPTS, id: `row:${uuid}` }, { original: pending.data.original, translated: pending.data.translated });
        linkRow($, sessionId, pending.data.requestId, uuid);
      }
    } catch { /* Display bookkeeping only; the prompt itself is stored as sent. */ }
    return stored;
  }).catch(($, e, next) => next(e));
  on('turn.complete', async ($, e, next) => {
    if (e.agentId || e.reason !== 'answer' || e.isAborted || !e.answer) return next(e);
    try { await translateAnswer($, e.answer, e.turnId, { signal: next.signal, fallback: true }); }
    catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
    return next(e);
  });

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e);
    if (e.props.isSummary || !e.props.text.trim() || !e.requestId) return drawn;
    const { value } = await $.state.get({ ...ANSWERS, id: `row:${e.requestId}` });
    if (typeof value?.translated !== 'string') return drawn;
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
  // it for comparison, display only, like a translated answer.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const drawn = await next(e);
    if (!e.requestId) return drawn;
    const { value } = await $.state.get({ ...PROMPTS, id: `row:${e.requestId}` });
    if (typeof value?.original !== 'string') return drawn;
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
