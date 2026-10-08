import { needsTranslation } from './literals.js';

// Tested against the locally generated Claude Code 2.1.292 declarations.
// Do not replace notices with user rows, additionalContext, or prompt.submit:
// only a system notice is guaranteed absent from model context.
const FIELDS = { translate: 'enabled', 'translate-language': 'appendLanguageInstruction', 'translate-output': 'outputEnabled' };
const DEFAULTS = { enabled: true, appendLanguageInstruction: false, outputEnabled: false };
let bridgePath;
const memoryModes = new Map();
const modeUpdates = new Map();
let visible = { ...DEFAULTS };
let visibleSessionId;
const completedOutputs = new Map();
// Display-only Chinese answers belong to one stored reply row, never its text.
const ANSWERS = { plugin: 'local-translation', key: 'answers' };
let stepRows = []; // text rows the main loop stored during its current step

// $.store has no atomic update API (unlike the session-only $.state). Keep the
// entire read/modify/write and refresh in order, without blocking other sessions.
function inSessionQueue(sessionId, run) {
  const pending = (modeUpdates.get(sessionId) || Promise.resolve()).then(run);
  const settled = pending.catch(() => {}); // A failed update must not poison the queue.
  modeUpdates.set(sessionId, settled);
  return pending.finally(() => {
    if (modeUpdates.get(sessionId) === settled) modeUpdates.delete(sessionId);
  });
}

function summary(modes) {
  return `Translation: input ${modes.enabled ? 'ON' : 'OFF (original)'} · language instruction ${modes.appendLanguageInstruction ? 'ON' : 'OFF'} · output ${modes.outputEnabled ? 'ON' : 'OFF'}`;
}
async function modesFor($, sessionId) {
  return await $.env.get('AGENT_TRANSLATE_NO_PERSIST') === '1'
    ? memoryModes.get(sessionId) || {} : (await $.store.get(`modes:${sessionId}`)) || {};
}
// Read per request, so a mid-session /model switch also switches the translator.
// Always sent, null when unavailable: the worker fails closed unless claudeModel
// pins a model, and a missing field identifies a mod loaded before this change.
async function sessionModel($) {
  try { return (await $.session.model()) || null; } catch { return null; }
}
async function worker($, input, signal) {
  if (!bridgePath) bridgePath = `${await $.env.get('HOME')}/.agents/hooks/prompt-translate/claude-code/bridge.mjs`;
  const invoke = async (payload) => {
    const r = await $.process.run(['node', bridgePath], { stdin: JSON.stringify(payload), timeoutMs: 125000 });
    if (r.isStdoutTruncated) throw new Error('Translation worker output was truncated');
    const result = JSON.parse(r.stdout);
    if (r.exitCode !== 0 && !['failed', 'cancelled'].includes(result.status)) throw new Error('Translation worker failed');
    return result;
  };
  const result = await invoke(input);
  if (result.status !== 'prepared') return result;
  // Isolated completion: no tools, transcript, or recursive agent process.
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener('abort', abort, { once: true });
  let response;
  try {
    if (signal?.aborted || await $.session.id() !== input.sessionId) stop.abort();
    response = stop.signal.aborted ? { isAnswered: false, reason: 'aborted' }
      : await $.model.complete(result.request, { signal: stop.signal });
    if (signal?.aborted) response = { isAnswered: false, reason: 'aborted' };
  } catch {
    response = { isAnswered: false, reason: stop.signal.aborted ? 'aborted' : 'api-error' };
  } finally {
    signal?.removeEventListener('abort', abort);
  }
  return invoke({ operation: 'finish', sessionId: input.sessionId, continuation: result.continuation, response });
}
async function showRecord($, data) {
  if (data.sessionId && await $.session.id() !== data.sessionId) throw new Error('Session changed while translating');
  const output = data.direction === 'output';
  const text = [
    output ? '[Chinese output translation · display only]' : `[Prompt translation · ${data.reused ? 'reused from history · no model call' : 'automatic'}]`,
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
  const result = await worker($, { operation: 'config', sessionId, modes: await modesFor($, sessionId) });
  if (result.status !== 'config') throw new Error('Translation configuration unavailable');
  if (await $.session.id() !== sessionId) return;
  visible = result.config;
  visibleSessionId = sessionId;
  await $.ui.status(summary(result.config));
  $.ui.invalidate('ui.render');
  return result.config;
}
async function refresh($) {
  const sessionId = await $.session.id();
  return inSessionQueue(sessionId, () => refreshFor($, sessionId));
}
async function control($, command, arg) {
  const sessionId = await $.session.id();
  return inSessionQueue(sessionId, async () => {
    const changed = { text: 'Translation session changed; check status in the active session.' };
    if (await $.session.id() !== sessionId) return changed;
    const modes = { ...await modesFor($, sessionId) };
    const result = await worker($, { operation: 'config', sessionId, modes });
    if (result.status !== 'config') throw new Error('Translation configuration unavailable');
    if (await $.session.id() !== sessionId) return changed;
    const field = FIELDS[command];
    arg = (arg || 'toggle').trim().toLowerCase();
    if (field && arg !== 'status') {
      if (!['toggle', 'on', 'off'].includes(arg)) return { text: 'Use on, off, toggle, or status.' };
      modes[field] = arg === 'toggle' ? !result.config[field] : arg === 'on';
      if (result.persistent) await $.store.set(`modes:${sessionId}`, modes);
      else memoryModes.set(sessionId, modes);
    }
    const config = await refreshFor($, sessionId);
    return config ? { text: summary(config) } : changed; // no context field, no model turn
  });
}

async function outputWarning($, message) {
  try { await $.ui.toast(message); } catch { /* A missing UI must not affect the completed answer. */ }
}

// The notice is an `info` row, which the 2.1.292 terminal draws only in the
// ctrl+o transcript or under --verbose, so the answer's own row draws the
// translation too (the AssistantMessage hook). A reply of several text rows
// draws it under the last one.
async function showAnswer($, sessionId, rows, translated) {
  if (await $.session.id() !== sessionId) return;
  const last = rows.at(-1);
  // Without a stored message id, keep the native notice only. Identical text,
  // especially a last row like "Done.", cannot identify the answer it belongs to.
  if (last?.uuid) await $.state.set({ ...ANSWERS, id: `row:${last.uuid}` }, { translated });
}

async function translateAnswer($, answer, turnId, { rows = [], fallback = false } = {}) {
  const sessionId = await $.session.id();
  const key = `${sessionId}:${turnId}`;
  // Attempt once, even if the worker or notice fails; turn.complete must not
  // accidentally bill a second translation for the same finished answer. Its
  // answer is only a reply's last text row, while a step's joins them all, so
  // the fallback skips any turn a step already handled.
  if (fallback ? completedOutputs.has(key) : completedOutputs.get(key) === answer) return;
  completedOutputs.set(key, answer);
  if (completedOutputs.size > 64) completedOutputs.delete(completedOutputs.keys().next().value);
  // Mark even a bypass as handled: turn.complete may carry only an English last
  // row of an otherwise Chinese answer. Skip before model/mode reads or a worker.
  if (!needsTranslation(answer, { output: true })) return;
  const result = await worker($, { operation: 'output', sessionId, turnId, text: answer, model: await sessionModel($), modes: await modesFor($, sessionId) });
  if (result.status === 'translated' && typeof result.data?.translated === 'string') {
    try { await showAnswer($, sessionId, rows, result.data.translated); }
    catch { await outputWarning($, 'Chinese answer could not be drawn; it remains in the ctrl+o transcript.'); }
  }
  if (result.data) await showRecord($, result.data);
  if (['failed', 'cancelled'].includes(result.status)) await outputWarning($, 'Output translation unavailable; original answer retained.');
}

export function register(on, options) {
  if (options?.bridgePath) bridgePath = options.bridgePath;
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'translate', description: 'Toggle input translation (band key 1)', argumentHint: '[on|off|toggle|status]', immediate: true });
    await $.command.register({ name: 'translate-language', description: 'Toggle English reasoning / Chinese final instruction (band key 2)', argumentHint: '[on|off|toggle|status]', immediate: true });
    await $.command.register({ name: 'translate-output', description: 'Toggle display-only Chinese answer translation (band key 3)', argumentHint: '[on|off|toggle|status]', immediate: true });
    await $.command.register({ name: 'translation-status', description: 'Show all translation modes', immediate: true });
    await refresh($);
    return next(e);
  });
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    await refresh($);
    return next(e);
  });
  on('command.run', { command: 'translate' }, ($, e) => control($, 'translate', e.args));
  on('command.run', { command: 'translate-language' }, ($, e) => control($, 'translate-language', e.args));
  on('command.run', { command: 'translate-output' }, ($, e) => control($, 'translate-output', e.args));
  on('command.run', { command: 'translation-status' }, ($) => control($, 'translation-status', 'status'));

  on('prompt.submit', async ($, e, next) => {
    if (!['composer', 'sdk', 'bridge'].includes(e.origin.kind) || !needsTranslation(e.text)) return next(e);
    const sessionId = await $.session.id();
    const result = await worker($, {
      operation: 'input', sessionId, text: e.text, model: await sessionModel($), modes: await modesFor($, sessionId),
      source: e.origin.kind, imageCount: e.attachments?.length || 0,
    }, next.signal);
    if (next.signal.aborted || await $.session.id() !== sessionId) return { drop: 'Prompt NOT sent: translation was cancelled or the session changed.' };
    if (result.data) await showRecord($, result.data);
    if (result.status === 'skipped') return next(e);
    if (result.status !== 'translated' || typeof result.text !== 'string' || !result.data) {
      return { drop: `Prompt NOT sent: ${result.error || 'translation unavailable'}` };
    }
    // No editor/history mutation, re-submission, attachment conversion, or context addition.
    return next({ ...e, text: result.text });
  }).catch((_$, _e, next) => {
    // Claude normally skips a failing hook (fail-open). Catch before next to
    // prevent the original reaching the model, including engine timeouts.
    if (next.called) throw new Error('Downstream prompt submission failed');
    return { drop: 'Prompt NOT sent: translation, local recording, or preview failed.' };
  });

  // In 2.1.292 print mode, a notice appended ONLY in turn.complete is visible
  // in memory but misses the final native transcript flush. Append after the
  // provider's finished end_turn at turn.step, before that flush, instead.
  // Relay every chunk and the result unchanged; do not replace assistant text.
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) stepRows = [];
    const result = yield* next(e);
    if (!e.agentId && result.stopReason === 'end_turn' && !result.toolUses?.length && result.answer) {
      try { await translateAnswer($, result.answer, e.turnId, { rows: stepRows }); }
      catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
    }
    return result;
  });
  // Notes which stored row holds a reply's text, so its drawing can be found
  // by id. Relays the stored row unchanged; a row is never refused here.
  on('session.append', { door: 'response' }, async ($, e, next) => {
    const stored = await next(e);
    try {
      const text = stored.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (!e.agentId && stored.uuid && text.trim()) stepRows.push({ uuid: stored.uuid, text });
    } catch { /* Bookkeeping only; without an id the native notice still remains. */ }
    return stored;
  }).catch(($, e, next) => next(e));
  on('turn.complete', async ($, e, next) => {
    if (e.agentId || e.reason !== 'answer' || e.isAborted || !e.answer) return next(e);
    try { await translateAnswer($, e.answer, e.turnId, { fallback: true }); }
    catch { await outputWarning($, 'Output translation/recording unavailable; original answer retained.'); }
    return next(e); // fallback for a turn without a provider step; no context writes
  });

  // Display only: the stored reply, and what the model reads, stay English.
  // Reading the state subscribes the row, so showAnswer's write redraws it.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e);
    if (e.props.isSummary || !e.props.text.trim() || !e.requestId) return drawn;
    const { value } = await $.state.get({ ...ANSWERS, id: `row:${e.requestId}` });
    if (typeof value?.translated !== 'string') return drawn;
    const { Box, Text, Markdown } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [
      drawn,
      Box({ flexDirection: 'column', marginTop: 1, paddingLeft: 2, children: [
        Text({ dimColor: true, children: 'Chinese translation · display only' }),
        Markdown({ text: value.translated }),
      ] }),
    ] });
  });

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e);
    const { Box, Button } = $.ui.resolve(e);
    const modes = visibleSessionId === await $.session.id() ? visible : DEFAULTS;
    return Box({ flexDirection: 'column', children: [
      await next(e),
      Box({ flexDirection: 'row', columnGap: 1, children: [
        Button({ key: 'translation-input', hotkey: '1', label: `Input ${modes.enabled ? 'ON' : 'OFF'}`, onPress: () => control($, 'translate', 'toggle') }),
        Button({ key: 'translation-language', hotkey: '2', label: `EN→ZH instruction ${modes.appendLanguageInstruction ? 'ON' : 'OFF'}`, onPress: () => control($, 'translate-language', 'toggle') }),
        Button({ key: 'translation-output', hotkey: '3', label: `Chinese output ${modes.outputEnabled ? 'ON' : 'OFF'}`, onPress: () => control($, 'translate-output', 'toggle') }),
      ] }),
    ] });
  });
}
