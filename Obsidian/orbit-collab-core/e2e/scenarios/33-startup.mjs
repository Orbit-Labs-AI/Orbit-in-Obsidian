import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readDisk, pauseSync, resumeSync, syncNow, pollUntil, pluginRequest, clickPoint, sleep } from '../lib.mjs';
import { git as gitAt } from '../env.mjs';
import { startMockGitHub } from '../mock-github.mjs';
import { startupMetrics, devStartupDurations, interactionPaint, BUSY_MARKERS } from '../probe.mjs';

export const STARTUP_LAYOUTS = Object.freeze(['board', 'inbox', 'activity']);
export const RELOADS_PER_LAYOUT = 3;
export const LAUNCH_KINDS = Object.freeze(['cold', 'warm']);
export const IDLE_MILESTONE_WAIT_MS = 45000;
export const START_COLLECT_SLACK_MS = 15000;
export const LAYOUT_SAVE_WAIT_MS = 5000;
export const INTERACTION_CAP_MS = 10000;
export const INTERACTION_REPEAT = 3;
export const TAB_SWITCHES = 5;
export const TYPING_KEYS = 40;
export const TYPING_INTERVAL_MS = 60;
export const COMMENT_THREADS = 5;
export const PROJECTS_LATENCY_MS = 400;
export const STARTUP_PARTS = Object.freeze(['starts', 'launches', 'interactions', 'propagation', 'idle']);
export const RECEIVER_STATES = Object.freeze(['idle', 'using', 'background']);
export const PROPAGATION_KINDS = Object.freeze(['record', 'task', 'note', 'typing']);
export const PROPAGATION_TRIALS = 3;
export const PROPAGATION_POLL_MS = 500;
export const PROPAGATION_WATCH_MS = 100;
export const REMOTE_TIP_POLL_MS = 100;
export const RECEIVER_INPUT_GAP_MS = 125000;
export const USING_INPUT_EVERY_MS = 20000;
export const RECEIVER_STATE_WAIT_MS = 10000;
export const PHASE_SPREAD_MS = Object.freeze({ using: 10000, idle: 60000, background: 60000 });
export const TRIAL_CAP_MS = Object.freeze({ using: 30000, idle: 150000, background: 150000 });
export const PROPAGATION_EXPECT = Object.freeze({
  using: Object.freeze({ record: Object.freeze(['received', 'journal']), task: Object.freeze(['received', 'board']), note: Object.freeze(['received']), typing: Object.freeze(['received']) }),
  idle: Object.freeze({ record: Object.freeze(['received', 'journal']), task: Object.freeze(['received', 'board']), note: Object.freeze(['received']), typing: Object.freeze(['received']) }),
  background: Object.freeze({ record: Object.freeze(['received']), task: Object.freeze(['received']), note: Object.freeze(['received']), typing: Object.freeze(['received']) }),
});
export const PROPAGATION_OBSERVATIONS = Object.freeze(['pushed', 'received', 'journal', 'board', 'banner']);
export const QUIET_BEFORE_IDLE_MS = 30000;
export const IDLE_MINUTE_MS = 60000;
export const CALIBRATION_ITEMS = 60000;
export const SEED_NOTES = 120;
export const SEED_TASKS = 20;
export const SEED_MENTION_EVERY = 10;
export const VIEW_TYPES = Object.freeze({ board: 'orbit-board', inbox: 'orbit-notify-inbox', activity: 'orbit-notify-bulletin', projects: 'orbit-projects' });

const FOLDER = '产品与研发/性能测试';
const COMMENT_NOTE = `${FOLDER}/评论密集.md`, TYPING_NOTE = `${FOLDER}/打字测试.md`, EDIT_NOTE = `${FOLDER}/同步编辑.md`, RECORD_NOTE = `${FOLDER}/同步评论.md`;
const PROJECTS_TOKEN = 'e2e-perf-token', PROJECTS_FOLDER = '产品与研发/示例项目';
const root = type => `.workspace-leaf-content[data-type="${type}"]`;
const VIEWS = Object.freeze({
  board: { prefix: 'orbit-board:', command: 'orbit-board:open-board', type: VIEW_TYPES.board, ready: `${root(VIEW_TYPES.board)} :is(.orbit-board-row, .orbit-board-card, .orbit-board-empty, .orbit-ui-empty)` },
  inbox: { prefix: 'orbit-notify:', command: 'orbit-notify:open-inbox', type: VIEW_TYPES.inbox, ready: `${root(VIEW_TYPES.inbox)} :is(.orbit-notify-row, .orbit-notify-empty, .orbit-ui-empty)` },
  projects: { prefix: 'orbit-projects:', command: 'orbit-projects:open', type: VIEW_TYPES.projects,
    ready: `${root(VIEW_TYPES.projects)} :is(.orbit-projects-row, .orbit-projects-empty, .orbit-ui-empty, .orbit-ui-banner, [data-action="connect"])`,
    state: `${root(VIEW_TYPES.projects)} :is(.orbit-ui-skeleton, .orbit-ui-progress-line, [aria-busy="true"], .orbit-projects-row, .orbit-projects-empty, .orbit-ui-empty, .orbit-ui-banner, [data-action="connect"])` },
});

export function layoutMatches(layout, wanted) {
  const leaves = [], tabs = [];
  const walk = (node, area) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'leaf') leaves.push({ id: node.id, type: node.state?.type || null, area });
    if (node.type === 'tabs') tabs.push({ area, current: node.children?.[Number(node.currentTab) || 0]?.state?.type || null });
    for (const child of node.children || []) walk(child, area);
  };
  for (const area of ['main', 'left', 'right']) walk(layout?.[area], area);
  const active = leaves.find(leaf => leaf.id === layout?.active);
  if (wanted === 'board') return active?.type === VIEW_TYPES.board;
  if (wanted === 'activity') return active?.type === VIEW_TYPES.activity;
  if (wanted === 'inbox') return !layout?.right?.collapsed && tabs.some(tab => tab.area === 'right' && tab.current === VIEW_TYPES.inbox);
  return false;
}

export function interactionTimes(record) {
  if (!record || !Number.isFinite(record.inputAt)) return null;
  const since = at => (Number.isFinite(at) ? at - record.inputAt : null);
  const fromEvents = interactionPaint(record.events || [], record.inputAt);
  return { paint: fromEvents ?? since(record.frameAt), firstState: since(record.stateAt), content: record.timedOut ? null : since(record.readyAt), timedOut: Boolean(record.timedOut) };
}

export function keystrokeTimes(record) {
  const keydowns = (record?.events || []).filter(entry => entry.name === 'keydown');
  return (record?.keys || []).map(([at, frameAt]) => {
    const entry = keydowns.find(item => Math.abs(item.t - at) <= 2);
    return entry ? entry.ms : frameAt - at;
  });
}

function armInteraction(label, ready, state, capMs, busyMarkers) {
  const all = window.__orbitInteractions || (window.__orbitInteractions = {});
  const record = { inputAt: null, frameAt: null, stateAt: null, readyAt: null, timedOut: false };
  const visible = node => Boolean(node && node.getClientRects().length > 0);
  const settled = () => {
    const node = [...document.querySelectorAll(ready)].find(visible);
    if (!node) return false;
    const leaf = node.closest('.workspace-leaf-content') || document.body;
    return ![...leaf.querySelectorAll(busyMarkers)].some(visible);
  };
  const types = ['pointerdown', 'mousedown', 'keydown'];
  let resolveDone;
  const done = new Promise(resolve => { resolveDone = resolve; });
  const observer = new MutationObserver(() => requestAnimationFrame(check));
  const stop = () => { observer.disconnect(); clearTimeout(timer); for (const type of types) window.removeEventListener(type, onInput, true); resolveDone(); };
  function check() {
    if (record.inputAt === null || record.readyAt !== null) return;
    if (record.stateAt === null && [...document.querySelectorAll(state || ready)].some(visible)) record.stateAt = performance.now();
    if (settled()) { record.readyAt = performance.now(); stop(); }
  }
  function onInput(event) {
    if (record.inputAt !== null) return;
    record.inputAt = event.timeStamp;
    requestAnimationFrame(() => { record.frameAt = performance.now(); check(); });
  }
  for (const type of types) window.addEventListener(type, onInput, true);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  const timer = setTimeout(() => { record.timedOut = true; stop(); }, capMs);
  all[label] = { record, done };
  return true;
}

async function collectInteraction(label) {
  const entry = window.__orbitInteractions?.[label];
  if (!entry) return null;
  await entry.done;
  delete window.__orbitInteractions[label];
  const record = entry.record, events = (window.__orbitPerf?.events || []).filter(item => record.inputAt !== null && item.t >= record.inputAt - 2 && item.t <= record.inputAt + 100);
  return { ...record, events };
}

function ribbonPoint(prefix) {
  const items = window.app.workspace.leftRibbon?.items || [];
  const item = items.find(entry => String(entry.id || '').startsWith(prefix) && !entry.hidden);
  const button = item?.buttonEl;
  if (!button?.isConnected || !button.getClientRects().length) return null;
  const box = button.getBoundingClientRect();
  return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), id: item.id };
}

function elementPoint(selector, index) {
  const node = [...document.querySelectorAll(selector)].filter(item => item.getClientRects().length > 0)[index];
  if (!node) return null;
  node.scrollIntoView({ block: 'nearest' });
  const box = node.getBoundingClientRect();
  return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), id: node.dataset.tab || node.dataset.id || node.textContent.trim().slice(0, 20) };
}

async function arrangeLayout(layout, types) {
  const app = window.app, workspace = app.workspace, first = type => workspace.getLeavesOfType(type)[0] || null;
  const board = app.plugins.plugins['orbit-board'], notify = app.plugins.plugins['orbit-notify'];
  if (layout === 'board') {
    await board?.openBoard?.();
    const leaf = first(types.board);
    if (!leaf) return { error: 'Orbit Board did not open' };
    workspace.setActiveLeaf(leaf, { focus: true });
    workspace.rightSplit?.collapse?.();
  } else if (layout === 'inbox') {
    const note = app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path))[0];
    const leaf = workspace.getLeaf(false);
    if (note) await leaf.openFile(note);
    workspace.setActiveLeaf(leaf, { focus: true });
    await notify?.api?.open?.();
    const inbox = first(types.inbox);
    if (!inbox) return { error: 'the inbox did not open' };
    workspace.rightSplit?.expand?.();
    workspace.revealLeaf?.(inbox);
  } else if (layout === 'activity') {
    await notify?.openBulletin?.({ focus: true });
    const leaf = first(types.activity);
    if (!leaf) return { error: 'team activity did not open' };
    workspace.setActiveLeaf(leaf, { focus: true });
    workspace.rightSplit?.collapse?.();
  }
  workspace.requestSaveLayout?.();
  if (typeof workspace.saveLayout === 'function') await workspace.saveLayout();
  return { active: workspace.activeLeaf?.view?.getViewType?.() || null };
}

function startSettled(waitMs) {
  const probe = window.__orbitPerf, scheduler = window.app?.[Symbol.for('orbit.startup.v1')];
  if (!probe || !window.app?.workspace?.layoutReady) return null;
  const interactiveDecided = probe.interactive !== null || probe.workspaceAt === null;
  const idle = typeof scheduler?.reached === 'function' ? scheduler.reached('idle') : null;
  const since = performance.now() - (probe.layoutReadyAt ?? performance.getEntriesByName('orbit:layout')[0]?.startTime ?? 0);
  return interactiveDecided && (idle === true || since > waitMs) ? { idle, since } : null;
}

async function startReport() {
  const probe = window.__orbitPerf;
  const marks = performance.getEntriesByType('mark').filter(mark => mark.name.startsWith('orbit:')).map(mark => [mark.name, mark.startTime]);
  const markAt = name => marks.find(([label]) => label === name)?.[1] ?? null;
  let dev = null;
  if (typeof window.handleCli === 'function') {
    try { const answer = await window.handleCli(['dev:startup', 'format=json']); dev = typeof answer === 'string' ? JSON.parse(answer) : answer; } catch (error) { dev = { error: String(error?.message || error) }; }
  }
  let creation = null;
  try { creation = require('@electron/remote').process.getCreationTime(); } catch { creation = null; }
  const copy = probe ? JSON.parse(JSON.stringify({ ...probe, layoutReadyAt: probe.layoutReadyAt ?? markAt('orbit:layout') })) : null;
  const fence = /^\s*(```|~~~)\s*(mermaid|orbit-folders)\b/m;
  const diagram = window.app.workspace.getLeavesOfType('markdown').some(leaf => fence.test(String(leaf.view?.getViewData?.() ?? leaf.view?.data ?? '')));
  return { probe: copy, idleAt: markAt('orbit:idle'), marks, dev, origin: performance.timeOrigin, creation, pele: { diagram, loaded: typeof window.pele !== 'undefined' } };
}

async function seedNotes(folder, notes, mentionEvery) {
  const app = window.app, vault = app.vault, made = { notes: 0, errors: [] };
  if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
  for (let index = 1; index <= notes; index++) {
    const name = `${folder}/记录 ${String(index).padStart(3, '0')}.md`;
    if (vault.getAbstractFileByPath(name)) { made.notes += 1; continue; }
    const mention = index % mentionEvery === 0 ? `\n\n@bob 请看第 ${index} 份记录。` : '';
    const body = `---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n## 第 ${index} 份记录\n\n${'这是一段用于测量启动和同步的合成正文。'.repeat(8)}${mention}\n`;
    try { await vault.create(name, body); made.notes += 1; } catch (error) { made.errors.push(String(error?.message || error)); }
  }
  return made;
}

async function noteHash(path) {
  const raw = await window.app.vault.read(window.app.vault.getAbstractFileByPath(path));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function armTyping(marginSelector) {
  const state = window.__orbitTyping = { keys: [], marginMutations: 0, startedAt: performance.now(), margin: false };
  const onKey = event => { const at = event.timeStamp; requestAnimationFrame(() => state.keys.push([at, performance.now()])); };
  window.addEventListener('keydown', onKey, true);
  const margin = document.querySelector(marginSelector);
  const observer = margin ? new MutationObserver(() => { state.marginMutations += 1; }) : null;
  observer?.observe(margin, { childList: true, subtree: true, characterData: true });
  state.margin = Boolean(margin);
  state.stop = () => { window.removeEventListener('keydown', onKey, true); observer?.disconnect(); };
  return state.margin;
}

function collectTyping() {
  const state = window.__orbitTyping;
  if (!state) return null;
  state.stop();
  delete window.__orbitTyping;
  const probe = window.__orbitPerf || { events: [], long: [] };
  return { keys: state.keys, marginMutations: state.marginMutations, margin: state.margin, events: probe.events.filter(entry => entry.t >= state.startedAt),
    longTasks: probe.long.filter(([start]) => start >= state.startedAt).length };
}

export function startupParts(value) {
  if (value === undefined || value === null || !String(value).trim()) return new Set(STARTUP_PARTS);
  const names = String(value).split(',').map(name => name.trim()).filter(Boolean);
  const unknown = names.filter(name => !STARTUP_PARTS.includes(name));
  if (unknown.length) throw new Error(`ORBIT_E2E_STARTUP_PARTS names unknown parts: ${unknown.join(', ')} (the parts are ${STARTUP_PARTS.join(', ')})`);
  return new Set(names);
}

export function propagationTrials(value) {
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 ? count : PROPAGATION_TRIALS;
}

export function phaseOffset(state, trial, trials) {
  return Math.round(PHASE_SPREAD_MS[state] * (trial - 1) / trials);
}

export function trialComplete(state, kind, seen) {
  return PROPAGATION_EXPECT[state][kind].every(key => Number.isFinite(seen?.[`${key}At`]));
}

export function stateHeld(state, reading) {
  if (!reading || typeof reading.active !== 'boolean') return false;
  if (state === 'using') return reading.active === true && reading.visibility === 'visible' && reading.focus === true;
  if (state === 'idle') return reading.active === false && reading.visibility === 'visible' && reading.focus === true;
  return reading.active === false && (reading.focus === false || reading.visibility === 'hidden');
}

export function propagationSamples(state, kind, actedAt, seen) {
  if (!Number.isFinite(actedAt) || !seen) return [];
  return PROPAGATION_OBSERVATIONS.filter(key => Number.isFinite(seen[`${key}At`]))
    .map(key => [`sync.propagation.${state}.${kind}.${key}`, seen[`${key}At`] - actedAt]);
}

function receiverReading() {
  const engine = window.app?.plugins?.plugins?.['orbit-sync']?.engine;
  let active = null;
  try { active = typeof engine?.isActive === 'function' ? engine.isActive() : null; } catch { active = null; }
  return { active, visibility: document.visibilityState, focus: document.hasFocus() };
}

function lastReceiverInput() {
  const value = window.app?.plugins?.plugins?.['orbit-sync']?.lastInput;
  return Number.isFinite(value) ? value : null;
}

function showReceiver(visible) {
  try {
    const win = require('@electron/remote').getCurrentWindow();
    if (visible && !win.isVisible()) win.showInactive();
    if (!visible && win.isVisible()) win.hide();
    return { visible: win.isVisible() };
  } catch (error) { return { error: String(error?.message || error) }; }
}

function armWatch(label, marker, kind, types, pollMs) {
  const all = window.__orbitWatch || (window.__orbitWatch = {});
  const app = window.app, sync = () => app.plugins.plugins['orbit-sync'];
  const reading = () => {
    let active = null;
    try { const engine = sync()?.engine; active = typeof engine?.isActive === 'function' ? engine.isActive() : null; } catch { active = null; }
    return { active, visibility: document.visibilityState, focus: document.hasFocus() };
  };
  const status = () => { try { return sync()?.api?.status?.() || null; } catch { return null; } };
  const armed = status();
  const record = { armedAt: Date.now(), armReading: reading(), nextIn: Number.isFinite(armed?.next) ? armed.next - Date.now() : null, receivedAt: null, receivedPath: null, receiveReading: null,
    journalAt: null, boardAt: null, bannerAt: null, cycles: [] };
  const onFile = async file => {
    if (record.receivedAt !== null || !/\.(?:md|json)$/i.test(file?.path || '')) return;
    try {
      if (!(await app.vault.cachedRead(file)).includes(marker) || record.receivedAt !== null) return;
      record.receivedAt = Date.now(); record.receivedPath = file.path; record.receiveReading = reading();
    } catch { return; }
  };
  const refs = [app.vault.on('create', onFile), app.vault.on('modify', onFile)];
  const text = type => app.workspace.getLeavesOfType(type).map(leaf => leaf.view?.containerEl?.textContent || '').join('\n');
  const journal = () => { try { return (app.plugins.plugins['orbit-identity']?.api?.list?.('comment') || []).some(item => String(item?.values?.text || '').includes(marker)); } catch { return false; } };
  let lastCycle = JSON.stringify(armed?.lastCycle ? [armed.lastCycle.reason, armed.lastCycle.at] : [armed?.reason || null, armed?.at || null]);
  const timer = setInterval(() => {
    const now = Date.now();
    if (kind === 'record' && record.journalAt === null && journal()) record.journalAt = now;
    if (kind === 'task' && record.boardAt === null && text(types.board).includes(marker)) record.boardAt = now;
    if (record.bannerAt === null && (window.__e2eBanners || []).some(banner => `${banner.title} ${banner.body}`.includes(marker))) record.bannerAt = now;
    const current = status();
    const cycle = current?.lastCycle ? { reason: current.lastCycle.reason, at: current.lastCycle.at, ms: current.lastCycle.ms, git: current.lastCycle.git }
      : { reason: current?.reason || null, at: current?.at || null };
    const key = JSON.stringify([cycle.reason, cycle.at]);
    if (cycle.at && key !== lastCycle) { lastCycle = key; record.cycles.push({ ...cycle, seenAt: now }); }
  }, pollMs);
  all[label] = { record, stop: () => { clearInterval(timer); for (const ref of refs) app.vault.offref(ref); } };
  return true;
}

function readWatch(label, stop) {
  const entry = window.__orbitWatch?.[label];
  if (!entry) return null;
  if (stop) { entry.stop(); delete window.__orbitWatch[label]; }
  return JSON.parse(JSON.stringify(entry.record));
}

async function actRecord(path, marker) {
  const api = window.app.plugins.plugins['orbit-identity']?.api, file = window.app.vault.getAbstractFileByPath(path);
  if (!api || !file) return { error: 'Identity or the comment note is missing' };
  try {
    const raw = await window.app.vault.read(file);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const anchor = await api.request({ operation: 'comment.capture', path, expectedHash: hash });
    const at = Date.now();
    const added = await api.request({ operation: 'comment.add', topicKind: 'document', text: `同步测试 ${marker}`, anchor, expectedSourceHash: anchor.documentHash, expectedHeads: [] });
    return { at, id: added?.id || null };
  } catch (error) { return { error: String(error?.message || error) }; }
}

async function actTask(marker) {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  if (!api) return { error: 'Identity is missing' };
  const at = Date.now();
  try { await api.request({ operation: 'task.create', values: { title: marker, assignees: ['bob'] } }); return { at }; }
  catch (error) { return { error: String(error?.message || error) }; }
}

async function actNote(path, marker) {
  const vault = window.app.vault, file = vault.getAbstractFileByPath(path);
  if (!file) return { error: 'the note to edit is missing' };
  const at = Date.now();
  try { await vault.process(file, text => `${text.replace(/\n*$/, '')}\n\n${marker}\n`); return { at }; }
  catch (error) { return { error: String(error?.message || error) }; }
}

function typingCursor(path) {
  const editor = window.app.workspace.activeEditor?.editor;
  if (!editor || window.app.workspace.getActiveFile()?.path !== path) return null;
  const line = editor.lineCount() - 1;
  editor.focus(); editor.setCursor({ line, ch: editor.getLine(line).length });
  return Date.now();
}

async function idleSample() {
  const probe = window.__orbitPerf;
  return { processes: probe ? probe.processes.map(([at, kind, command]) => [at, kind, command]) : null, now: performance.now() };
}

const record = (perf, name, value, unit = 'ms', attrs = null) => { if (Number.isFinite(value)) perf.record(name, value, unit, attrs); };

export function verify(ctx, label, ok, evidence = '') {
  if (ctx.side !== 'before') return ctx.check(label, ok, evidence);
  if (!ok) ctx.note(`the earlier build: ${label} did not hold (${typeof evidence === 'string' ? evidence : JSON.stringify(evidence)})`);
  return Boolean(ok);
}

async function measureStart(ctx, host, prefix, extra = {}) {
  await host.waitFor(startSettled, [IDLE_MILESTONE_WAIT_MS], { timeout: IDLE_MILESTONE_WAIT_MS + START_COLLECT_SLACK_MS, interval: 250, label: 'interactive and idle after the start' }).catch(error => ctx.note(`${prefix}: ${error.message}`));
  const raw = await host.eval(startReport);
  const metrics = startupMetrics(raw), dev = devStartupDurations(raw.dev);
  if (!metrics) { ctx.note(`${prefix}: no probe data`); return null; }
  const perf = ctx.perf;
  record(perf, `${prefix}.layout-ready`, metrics.layoutReady);
  record(perf, `${prefix}.interactive`, metrics.interactive);
  record(perf, `${prefix}.first-contentful-paint`, metrics.firstContentfulPaint);
  record(perf, `${prefix}.orbit-long-frames`, metrics.orbitLongFrames, 'count');
  record(perf, `${prefix}.orbit-longest-frame`, metrics.orbitLongestFrame);
  record(perf, `${prefix}.blocking-time`, metrics.totalBlockingTime);
  record(perf, `${prefix}.post-processor-changes`, metrics.postProcessorChanges, 'count', { window: metrics.idleWindow });
  if (dev) {
    record(perf, `${prefix}.layout-load`, dev.layoutLoad);
    for (const [plugin, ms] of Object.entries(dev.plugins)) if (plugin.startsWith('orbit-')) record(perf, `${prefix}.plugin.${plugin}`, ms);
  } else {
    for (const [plugin, ms] of Object.entries(metrics.pluginLoads)) if (plugin.startsWith('orbit-')) record(perf, `${prefix}.plugin.${plugin}`, ms, 'ms', { source: 'probe' });
  }
  if (Number.isFinite(extra.launchedAt) && Number.isFinite(metrics.interactive)) {
    const from = Number.isFinite(raw.creation) ? raw.creation : extra.launchedAt;
    record(perf, `${prefix}.interactive-from-process`, raw.origin + metrics.interactive - from, 'ms', { from: Number.isFinite(raw.creation) ? 'process creation' : 'harness launch' });
  }
  return { metrics, dev: Boolean(dev), devError: raw.dev?.error || null, marks: raw.marks.length, late: metrics.late, pele: { start: prefix, ...raw.pele } };
}

async function layoutSaved(host, device, layout) {
  return pollUntil(async () => {
    const text = await readDisk(device, '.obsidian/workspace.json');
    try { return text && layoutMatches(JSON.parse(text), layout); } catch { return false; }
  }, { tries: Math.ceil(LAYOUT_SAVE_WAIT_MS / 250), waitMs: 250 });
}

async function interact(host, label, view, act) {
  await host.eval(armInteraction, label, view.ready, view.state || view.ready, INTERACTION_CAP_MS, BUSY_MARKERS);
  await act();
  return { times: interactionTimes(await host.eval(collectInteraction, label)) };
}

const detach = (host, type) => host.eval(type => { window.app.workspace.detachLeavesOfType(type); return true; }, type);

async function measureOpen(ctx, host, name, view) {
  const via = new Set();
  for (let run = 1; run <= INTERACTION_REPEAT; run++) {
    await detach(host, view.type);
    await sleep(300);
    const point = await host.eval(ribbonPoint, view.prefix);
    if (!point) {
      await host.eval(command => window.app.commands.executeCommandById(command), view.command);
      via.add(`command ${view.command}`);
      ctx.note(`${name} has no visible ribbon button in this build: opened by its command, not measured`);
      continue;
    }
    via.add(point.id);
    const { times } = await interact(host, `${name}-${run}`, view, () => clickPoint(host, point));
    if (!times) { ctx.note(`opening ${name} by ${point.id} produced no input event`); continue; }
    record(ctx.perf, `view.open.${name}.paint`, times.paint, 'ms', { via: point.id });
    record(ctx.perf, `view.open.${name}.first-state`, times.firstState, 'ms', { via: point.id });
    record(ctx.perf, `view.open.${name}.content`, times.content, 'ms', { via: point.id });
    if (times.timedOut) ctx.note(`opening ${name} did not show settled content within ${INTERACTION_CAP_MS} ms`);
  }
  return [...via];
}

async function measureClicks(ctx, host, metric, selector, readyOf, count) {
  let measured = 0;
  for (let index = 0; index < count; index++) {
    const point = await host.eval(elementPoint, selector, index);
    if (!point) break;
    const view = { ready: readyOf(point) };
    const { times } = await interact(host, `${metric}-${index}`, view, () => clickPoint(host, point));
    if (!times) continue;
    record(ctx.perf, `view.switch.${metric}.paint`, times.paint, 'ms', { target: point.id });
    record(ctx.perf, `view.switch.${metric}.content`, times.content, 'ms', { target: point.id });
    measured += 1;
    await sleep(200);
  }
  return measured;
}

async function connectProjects(host, mock) {
  return host.eval(async (base, token, folder) => {
    const plugin = window.app.plugins.plugins['orbit-projects'];
    if (!plugin) return { error: 'Orbit Projects is not loaded' };
    try {
      await plugin.updateSettings?.({ apiBase: base });
      await plugin.api?.request?.({ operation: 'projects.set', projects: { demo: { name: '示例项目', folder, repo: 'acme/widgets' } } });
      const connected = await plugin.connect?.({ source: 'token', token });
      return { connected: Boolean(plugin.api?.connected?.()), login: connected?.login || null };
    } catch (error) { return { error: String(error?.message || error) }; }
  }, mock.url, PROJECTS_TOKEN, PROJECTS_FOLDER);
}

async function calibrate(ctx, host) {
  const summary = await ctx.perf.sample('calibration.json-parse', () => host.eval(items => {
    const payload = JSON.stringify(Array.from({ length: items }, (_, index) => ({ index, text: 'orbit '.repeat(10) })));
    const startedAt = performance.now();
    JSON.parse(payload);
    return performance.now() - startedAt;
  }, CALIBRATION_ITEMS));
  ctx.check(`the ${ctx.side} side's calibration parsed about 4 MB of JSON in the page`, Number.isFinite(summary?.median) && summary.median > 0, summary);
}

async function seed(ctx, maint, bob) {
  const made = await maint.eval(seedNotes, FOLDER, SEED_NOTES, SEED_MENTION_EVERY);
  made.tasks = 0;
  for (let index = 1; index <= SEED_TASKS; index++) {
    const task = await pluginRequest(maint, 'orbit-identity', { operation: 'task.create', values: { title: `性能任务 ${String(index).padStart(2, '0')}`, assignees: [index % 2 ? 'bob' : 'maint'] } });
    if (!task.ok) { made.errors.push(task.error); break; }
    made.tasks += 1;
  }
  verify(ctx, `maint seeds ${SEED_NOTES} notes and ${SEED_TASKS} tasks for the measurements`, made.notes === SEED_NOTES && made.tasks === SEED_TASKS, made);
  await maint.eval(async (path, typing, threads) => {
    const vault = window.app.vault, body = Array.from({ length: threads }, (_, index) => `## 第 ${index + 1} 段\n\n这一段有一条评论，用来测量页边评论在打字时的开销。`).join('\n\n');
    for (const [file, text] of [[path, `---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n${body}\n`], [typing, '---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n## 打字\n\n']]) {
      if (!vault.getAbstractFileByPath(file)) await vault.create(file, text);
    }
    return true;
  }, COMMENT_NOTE, TYPING_NOTE, COMMENT_THREADS);
  await pluginRequest(maint, 'orbit-identity', { operation: 'workspace.scan' });
  let threads = 0;
  for (let index = 0; index < COMMENT_THREADS; index++) {
    const hash = await maint.eval(noteHash, COMMENT_NOTE);
    const anchor = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.capture', path: COMMENT_NOTE, expectedHash: hash });
    const added = anchor.ok ? await pluginRequest(maint, 'orbit-identity', { operation: 'comment.add', topicKind: 'document', text: `性能测试评论 ${index + 1}`, anchor: anchor.value, expectedSourceHash: anchor.value.documentHash, expectedHeads: [] }) : anchor;
    if (added.ok) threads += 1; else ctx.note(`comment ${index + 1}: ${added.error}`);
  }
  verify(ctx, `the typing note carries ${COMMENT_THREADS} comment threads`, threads === COMMENT_THREADS, threads);
  for (let round = 0; round < 2; round++) { await syncNow(maint); await syncNow(bob); }
}

async function warmStarts(ctx, maint) {
  const starts = [];
  for (const layout of STARTUP_LAYOUTS) {
    await ctx.step(`warm reloads with the ${layout} layout`, async () => {
      const arranged = await maint.eval(arrangeLayout, layout, VIEW_TYPES);
      const saved = await layoutSaved(maint, ctx.device('maint'), layout);
      verify(ctx, `the ${layout} layout is saved before the reloads`, Boolean(saved) && !arranged?.error, arranged);
      for (let run = 1; run <= RELOADS_PER_LAYOUT; run++) {
        await maint.reload();
        const recorder = await maint.verifyRecorder();
        const measured = await measureStart(ctx, maint, `startup.reload.${layout}`);
        if (measured) starts.push(measured.pele);
        if (run === 1) verify(ctx, `the ${layout} reload is measured with the recorder in place (dev:startup ${measured?.dev ? 'answered' : `did not answer: ${measured?.devError || 'no handleCli'}`})`, Boolean(measured) && !measured.late && recorder.stub, { marks: measured?.marks, recorder });
      }
    });
  }
  return starts;
}

async function launches(ctx, maint) {
  const starts = [];
  await maint.eval(arrangeLayout, 'board', VIEW_TYPES);
  await layoutSaved(maint, ctx.device('maint'), 'board');
  for (const kind of LAUNCH_KINDS) {
    await ctx.step(`a ${kind} launch`, async () => {
      const launch = await maint.relaunch({ cold: kind === 'cold' });
      const recorder = await maint.verifyRecorder({ banner: true });
      verify(ctx, `after the ${kind} launch the recorder ran before any plugin and caught the probe banner`, !launch.late && recorder.banner !== false, { late: launch.late, banner: recorder.banner });
      if (launch.late) { ctx.note(`the ${kind} launch was attached late and reloaded; it is not measured`); return; }
      const measured = await measureStart(ctx, maint, `startup.${kind}`, { launchedAt: launch.launchedAt });
      if (measured) starts.push(measured.pele);
    });
  }
  return starts;
}

async function interactions(ctx, maint) {
  await ctx.step('opening the Board, the inbox and the Projects panel by their ribbon buttons', async () => {
    const mock = await startMockGitHub({ token: PROJECTS_TOKEN, rules: [{ delayMs: PROJECTS_LATENCY_MS }] });
    ctx.defer(() => mock.close());
    mock.state.viewer = 'maint';
    const connected = await connectProjects(maint, mock);
    if (connected.error) ctx.note(`Orbit Projects is measured without a connection: ${connected.error}`);
    const opened = {};
    for (const [name, view] of Object.entries(VIEWS)) opened[name] = await measureOpen(ctx, maint, name, view);
    verify(ctx, 'the Board, the inbox and the Projects panel were opened by real clicks on their ribbon buttons', Object.values(opened).every(via => via.length && via.every(item => !item.startsWith('command '))), opened);
    ctx.note(`the GitHub stand-in answered ${mock.requests.length} requests, each after ${PROJECTS_LATENCY_MS} ms`);
  });
  await ctx.step('switching the Board\'s tabs, the inbox\'s tabs and a workspace tab', async () => {
    await maint.eval(async type => { await window.app.plugins.plugins['orbit-board']?.openBoard?.(); const leaf = window.app.workspace.getLeavesOfType(type)[0]; if (leaf) window.app.workspace.setActiveLeaf(leaf, { focus: true }); return true; }, VIEW_TYPES.board);
    const boardTabs = await measureClicks(ctx, maint, 'board-tab', `${root(VIEW_TYPES.board)} [data-tab]`,
      point => `${root(VIEW_TYPES.board)} [data-tab="${point.id}"]:is([aria-pressed="true"], [aria-checked="true"], [aria-selected="true"], .is-active)`, TAB_SWITCHES);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-notify']?.api?.open?.(); return true; });
    const inboxTabs = await measureClicks(ctx, maint, 'inbox-tab', `${root(VIEW_TYPES.inbox)} .orbit-ui-segmented button[data-tab]`,
      point => `${root(VIEW_TYPES.inbox)} [data-tab="${point.id}"]:is([aria-pressed="true"], [aria-checked="true"], [aria-selected="true"], .is-active)`, 2);
    await maint.eval(async path => { const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(window.app.vault.getAbstractFileByPath(path)); return true; }, TYPING_NOTE);
    let switches = 0;
    for (let run = 0; run < TAB_SWITCHES; run++) {
      const type = run % 2 ? 'markdown' : VIEW_TYPES.board;
      switches += await measureClicks(ctx, maint, 'workspace-tab', `.workspace-tab-header[data-type="${type}"]`,
        () => `.workspace-leaf.mod-active .workspace-leaf-content[data-type="${type}"]`, 1);
    }
    verify(ctx, 'the tab switches were measured by real clicks', boardTabs > 0 && inboxTabs > 0 && switches > 0, { boardTabs, inboxTabs, switches });
  });
  await ctx.step('opening the statistics dashboard', async () => {
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-notify']?.openBulletin?.({ focus: true }); return true; });
    await sleep(500);
    const activity = root(VIEW_TYPES.activity);
    const point = await maint.eval(elementPoint, `${activity} [data-action="view"] [data-id="stats"]`, 0);
    if (!point) { ctx.note('team activity shows no 统计 switch'); return; }
    const { times } = await interact(maint, 'dashboard', { ready: `${activity} [data-widget="score"] .orbit-ui-stat-value` }, () => clickPoint(maint, point));
    if (times) {
      record(ctx.perf, 'view.open.dashboard.paint', times.paint);
      record(ctx.perf, 'view.open.dashboard.content', times.content);
    }
    await maint.eval(type => { window.app.workspace.getLeavesOfType(type)[0]?.view?.setMode?.('feed'); return true; }, VIEW_TYPES.activity);
  });
  await ctx.step(`typing ${TYPING_KEYS} keys into a note with ${COMMENT_THREADS} comment threads`, async () => {
    const opened = await maint.eval(async path => {
      const file = window.app.vault.getAbstractFileByPath(path);
      if (!file) return { error: 'no comment note' };
      const leaf = window.app.workspace.getLeaf(false);
      await leaf.openFile(file, { active: true, state: { mode: 'source', source: false } });
      window.app.workspace.setActiveLeaf(leaf, { focus: true });
      await new Promise(resolve => setTimeout(resolve, 800));
      const margin = document.querySelector('.workspace-leaf.mod-active .orbit-comments-margin');
      if (margin?.classList.contains('is-folded')) window.app.commands.executeCommandById('orbit-comments:toggle-margin');
      await new Promise(resolve => setTimeout(resolve, 500));
      const editor = leaf.view.editor;
      const line = editor.lineCount() - 1;
      editor.focus(); editor.setCursor({ line, ch: editor.getLine(line).length });
      return { margin: Boolean(document.querySelector('.workspace-leaf.mod-active .orbit-comments-margin:not(.is-folded)')) };
    }, COMMENT_NOTE);
    const armed = await maint.eval(armTyping, '.workspace-leaf.mod-active .orbit-comments-margin');
    for (let index = 0; index < TYPING_KEYS; index++) {
      const key = String.fromCharCode(97 + (index % 26));
      await maint.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: `Key${key.toUpperCase()}`, text: key, unmodifiedText: key, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
      await maint.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
      await sleep(TYPING_INTERVAL_MS);
    }
    await sleep(500);
    const typed = await maint.eval(collectTyping);
    const times = keystrokeTimes(typed);
    for (const ms of times) record(ctx.perf, 'edit.typing.keydown', ms);
    record(ctx.perf, 'edit.typing.long-tasks', typed?.longTasks, 'count');
    record(ctx.perf, 'edit.typing.margin-renders', typed?.marginMutations, 'count');
    verify(ctx, `every keystroke of the burst was timed with the margin open`, times.length === TYPING_KEYS && opened?.margin && armed, { timed: times.length, opened, armed });
  });
}

const RECEIVER_TITLES = Object.freeze({ using: 'while bob uses Obsidian on bob1', idle: 'while bob1 shows Obsidian untouched', background: 'while bob1 is in the background' });

const ACTS = Object.freeze({
  record: (maint, marker) => maint.eval(actRecord, RECORD_NOTE, marker),
  task: (maint, marker) => maint.eval(actTask, marker),
  note: (maint, marker) => maint.eval(actNote, EDIT_NOTE, marker),
  typing: async (maint, marker) => {
    const at = await maint.eval(typingCursor, TYPING_NOTE);
    if (!Number.isFinite(at)) return { error: 'the typing note is not in front on maint' };
    await maint.cdp.send('Input.insertText', { text: `\n${marker}` });
    return { at };
  },
});

async function pressShift(host) {
  for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
}

function receiverHand(bob, state, inputs) {
  if (state !== 'using') return null;
  return async () => {
    if (Date.now() - inputs.lastAt < USING_INPUT_EVERY_MS) return;
    await pressShift(bob);
    inputs.lastAt = Date.now();
  };
}

async function waitUntil(at, hand) {
  while (Date.now() < at) {
    await hand?.();
    await sleep(Math.max(1, Math.min(PROPAGATION_POLL_MS, at - Date.now())));
  }
}

async function readReceiver(bob, state) {
  for (const end = Date.now() + RECEIVER_STATE_WAIT_MS; ;) {
    const reading = await bob.eval(receiverReading).catch(() => null);
    if (stateHeld(state, reading) || Date.now() >= end) return reading;
    await sleep(250);
  }
}

async function receiveAs(bob, state, inputs) {
  const visible = state !== 'background';
  if (!visible) await bob.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
  const shown = await bob.eval(showReceiver, visible).catch(error => ({ error: String(error?.message || error) }));
  if (visible) await bob.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  if (state === 'using') { await pressShift(bob); inputs.lastAt = Date.now(); }
  if (state === 'idle') {
    const last = await bob.eval(lastReceiverInput).catch(() => null);
    await waitUntil(Math.max(Number.isFinite(last) ? last : 0, inputs.lastAt) + RECEIVER_INPUT_GAP_MS, null);
  }
  return { shown, reading: await readReceiver(bob, state) };
}

async function restoreReceiver(bob) {
  await bob.eval(showReceiver, true).catch(() => null);
  await bob.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
}

function watchRemote(remote, home, marker) {
  const refFile = path.join(remote, 'refs', 'heads', 'collab');
  const tipOf = async () => {
    try { return (await readFile(refFile, 'utf8')).trim(); } catch {}
    try { return (await gitAt(remote, ['rev-parse', 'refs/heads/collab'], home)).trim(); } catch { return null; }
  };
  const holds = async sha => { try { await gitAt(remote, ['grep', '-q', '-F', '-e', marker, sha, '--'], home); return true; } catch { return false; } };
  let stopped = false, pushedAt = null, tip = null;
  const done = (async () => {
    let seen = await tipOf();
    while (!stopped && pushedAt === null) {
      await new Promise(resolve => setTimeout(resolve, REMOTE_TIP_POLL_MS));
      const now = await tipOf(), at = Date.now();
      if (!now || now === seen) continue;
      seen = now;
      if (await holds(now)) { pushedAt = at; tip = now; }
    }
  })();
  return { async stop() { stopped = true; await done.catch(() => {}); return { pushedAt, tip }; } };
}

async function propagationTrial(ctx, { maint, bob, state, kind, trial, offset, hand }) {
  const marker = `PERF${kind.toUpperCase()}${state.toUpperCase()}${trial}${Date.now().toString(36).toUpperCase()}`, label = `${state}-${kind}-${trial}`;
  await bob.eval(armWatch, label, marker, kind, VIEW_TYPES, PROPAGATION_WATCH_MS);
  const remote = watchRemote(ctx.env.remote, ctx.device('maint').home, marker);
  const acted = await ACTS[kind](maint, marker).catch(error => ({ error: String(error?.message || error) }));
  if (!Number.isFinite(acted?.at)) {
    await remote.stop();
    await bob.eval(readWatch, label, true);
    return { label, completed: false, error: acted?.error || 'the action did not start' };
  }
  let seen = null;
  for (const end = acted.at + TRIAL_CAP_MS[state]; !seen && Date.now() < end;) {
    await hand?.();
    const current = await bob.eval(readWatch, label, false);
    if (trialComplete(state, kind, current)) seen = current;
    else await sleep(PROPAGATION_POLL_MS);
  }
  const final = await bob.eval(readWatch, label, true);
  const pushed = await remote.stop();
  const observed = { ...final, pushedAt: pushed.pushedAt };
  const attrs = { trial, offset, armReading: final?.armReading || null, receiveReading: final?.receiveReading || null, nextIn: final?.nextIn ?? null, path: final?.receivedPath || null,
    tip: pushed.tip ? pushed.tip.slice(0, 12) : null, cycles: (final?.cycles || []).slice(-6) };
  if (seen) for (const [name, ms] of propagationSamples(state, kind, acted.at, observed)) record(ctx.perf, name, ms, 'ms', attrs);
  return { label, completed: Boolean(seen), receivedAt: final?.receivedAt ?? null, reading: final?.armReading || null, attrs, observed: Object.fromEntries(PROPAGATION_OBSERVATIONS.map(key => [key, Number.isFinite(observed[`${key}At`]) ? observed[`${key}At`] - acted.at : null])) };
}

async function propagation(ctx, maint, bob) {
  const trials = propagationTrials(process.env.ORBIT_E2E_PROPAGATION_TRIALS);
  const opened = await bob.eval(async type => {
    for (const button of document.querySelectorAll('.modal-container .modal-close-button')) button.click();
    const board = await window.app.plugins.plugins['orbit-board']?.openBoard?.();
    board?.selectTab?.('tasks', '@me');
    const leaf = window.app.workspace.getLeavesOfType(type)[0];
    if (leaf) window.app.workspace.setActiveLeaf(leaf, { focus: true });
    return Boolean(leaf);
  }, VIEW_TYPES.board);
  const prepared = await maint.eval(async (edit, comments, typing) => {
    const vault = window.app.vault, head = '---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n';
    if (!vault.getAbstractFileByPath(edit)) await vault.create(edit, `${head}## 同步编辑\n\n`);
    if (!vault.getAbstractFileByPath(comments)) await vault.create(comments, `${head}## 同步评论\n\n这一段接收同步测试的评论。\n`);
    let scanned = true;
    try { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); } catch (error) { scanned = String(error?.message || error); }
    const leaf = window.app.workspace.getLeaf(false);
    await leaf.openFile(vault.getAbstractFileByPath(typing));
    window.app.workspace.setActiveLeaf(leaf, { focus: true });
    return { scanned };
  }, EDIT_NOTE, RECORD_NOTE, TYPING_NOTE);
  if (prepared?.scanned !== true) ctx.note(`maint could not rescan the workspace before the propagation trials: ${JSON.stringify(prepared)}`);
  for (let round = 0; round < 2; round++) { await syncNow(maint); await syncNow(bob); }
  ctx.defer(() => restoreReceiver(bob));
  const inputs = { lastAt: 0 }, missed = [], strayed = [], held = {};
  let attempted = 0, completed = 0;
  for (const state of RECEIVER_STATES) {
    await ctx.step(`sync propagation without syncNow ${RECEIVER_TITLES[state]}`, async () => {
      const set = await receiveAs(bob, state, inputs);
      held[state] = set;
      if (!stateHeld(state, set.reading)) { ctx.note(`bob1 did not reach the state ${state}: ${JSON.stringify(set)}`); strayed.push({ state, trial: 0, reading: set.reading }); }
      const hand = receiverHand(bob, state, inputs);
      await syncNow(maint); await syncNow(bob);
      let anchorAt = Date.now();
      for (let trial = 1; trial <= trials; trial++) {
        for (const kind of PROPAGATION_KINDS) {
          const offset = phaseOffset(state, trial, trials);
          await waitUntil(anchorAt + offset, hand);
          attempted += 1;
          const outcome = await propagationTrial(ctx, { maint, bob, state, kind, trial, offset, hand });
          if (outcome.reading && !stateHeld(state, outcome.reading)) strayed.push({ label: outcome.label, reading: outcome.reading });
          if (outcome.completed) { completed += 1; ctx.note(`${outcome.label} after ${offset} ms: ${Object.entries(outcome.observed).filter(([, ms]) => ms !== null).map(([key, ms]) => `${key} ${ms} ms`).join(', ')}`); }
          else { missed.push({ label: outcome.label, error: outcome.error || null, observed: outcome.observed || null, cycles: outcome.attrs?.cycles || null }); ctx.note(`${outcome.label}: ${outcome.error || `not complete on bob1 within ${TRIAL_CAP_MS[state]} ms`} (${JSON.stringify(outcome.observed || null)})`); }
          anchorAt = Number.isFinite(outcome.receivedAt) ? outcome.receivedAt : Date.now();
        }
      }
    });
  }
  await restoreReceiver(bob);
  verify(ctx, 'bob1\'s Board was open for the propagation trials', opened, opened);
  verify(ctx, 'bob1 was in the named state at every propagation trial, as its Orbit Sync reads input, focus and visibility', strayed.length === 0, { strayed, held });
  verify(ctx, 'every propagation trial reached bob1 without syncNow, in the state it ran in', attempted > 0 && completed === attempted, { completed, attempted, missed });
}

async function idleMinute(ctx, hosts) {
  for (const host of [...hosts, ...hosts]) await syncNow(host);
  await sleep(QUIET_BEFORE_IDLE_MS);
  const start = await Promise.all(hosts.map(async host => ({ metrics: await host.metrics(), processes: await host.processStats(), probe: await host.eval(idleSample) })));
  await sleep(IDLE_MINUTE_MS);
  const end = await Promise.all(hosts.map(async host => ({ metrics: await host.metrics(), processes: await host.processStats(), probe: await host.eval(idleSample) })));
  const after = await Promise.all(hosts.map(host => host.metrics({ collectGarbage: true })));
  let complete = true;
  hosts.forEach((host, index) => {
    const before = start[index], later = end[index], prefix = `idle.${host.name}`;
    const delta = name => (Number.isFinite(later.metrics.performance[name]) && Number.isFinite(before.metrics.performance[name]) ? later.metrics.performance[name] - before.metrics.performance[name] : null);
    const busy = delta('TaskDuration'), script = delta('ScriptDuration');
    record(ctx.perf, `${prefix}.renderer-busy`, busy === null ? null : busy * 1000);
    record(ctx.perf, `${prefix}.script`, script === null ? null : script * 1000);
    record(ctx.perf, `${prefix}.layouts`, delta('LayoutCount'), 'count');
    record(ctx.perf, `${prefix}.style-recalcs`, delta('RecalcStyleCount'), 'count');
    const spawned = later.probe.processes ? later.probe.processes.filter(([at]) => at > before.probe.now) : null;
    record(ctx.perf, `${prefix}.git-processes`, spawned ? spawned.filter(([, , command]) => command === 'git').length : null, 'count');
    record(ctx.perf, `${prefix}.processes`, spawned ? spawned.length : null, 'count');
    record(ctx.perf, `${prefix}.cpu`, (later.processes.cpuSeconds - before.processes.cpuSeconds) * 1000);
    record(ctx.perf, `${prefix}.rss`, later.processes.rssBytes, 'bytes');
    record(ctx.perf, `${prefix}.heap-used`, after[index].heap?.usedSize, 'bytes');
    record(ctx.perf, `${prefix}.dom-nodes`, after[index].dom?.nodes, 'count');
    record(ctx.perf, `${prefix}.listeners`, after[index].dom?.jsEventListeners, 'count');
    if (busy === null || spawned === null) complete = false;
  });
  verify(ctx, 'the idle minute was measured on every device (renderer time and spawned processes)', complete);
}

export default {
  name: 'startup',
  title: 'Startup, interaction, propagation and idle costs, measured on this build or compared with --compare <ref>',
  fixture: 'teamhub',
  devices: ['maint', 'bob1'],
  perf: true,
  alone: true,
  timeout: 5400000,
  async run(ctx) {
    ctx.require(ctx.perf, 'this runner keeps no perf samples (run the scenario with a runner that has ctx.perf)');
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    const parts = startupParts(process.env.ORBIT_E2E_STARTUP_PARTS);
    if (parts.size < STARTUP_PARTS.length) ctx.note(`only the parts ${[...parts].join(', ')} run (ORBIT_E2E_STARTUP_PARTS)`);
    await ctx.step('calibration', () => calibrate(ctx, maint));
    await ctx.step('seed', () => seed(ctx, maint, bob));
    await pauseSync(bob);
    ctx.defer(() => resumeSync(bob));
    const starts = [...(parts.has('starts') ? await warmStarts(ctx, maint) : []), ...(parts.has('launches') ? await launches(ctx, maint) : [])];
    if (parts.has('starts') || parts.has('launches')) verify(ctx, 'no start loads the diagram renderer while no open note holds a diagram (window.pele stays undefined)', starts.length > 0 && starts.every(start => start.diagram || !start.loaded), starts);
    if (parts.has('interactions')) await interactions(ctx, maint);
    await resumeSync(bob);
    if (parts.has('propagation')) await propagation(ctx, maint, bob);
    if (parts.has('idle')) await ctx.step('an idle minute', () => idleMinute(ctx, [maint, bob]));
  },
};
