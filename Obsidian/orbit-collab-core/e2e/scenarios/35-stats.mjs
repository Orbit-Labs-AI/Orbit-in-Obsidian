import { waitSynced, sleep } from '../lib.mjs';
import { spinnerCensus, styleFingerprint, fingerprintChanges } from '../probes.mjs';

export const STATS_VIEW = '.workspace-leaf-content[data-type="orbit-notify-bulletin"]';
export const DASHBOARD_WAIT_MS = 90000;
export const SETTLED_POLL_MS = 250;
export const SETTLED_QUIET_MS = 1200;
export const LOAD_DEADLINE_MS = 15000;
export const DEADLINE_MARGIN_MS = 6000;
export const QUICK_CLICK_GAP_MS = 25;
export const RESIZE_SETTLE_MS = 800;
export const WIDE_WINDOW_PX = 1300;
export const NARROW_WINDOW_PX = 820;
export const WINDOW_HEIGHT_PX = 900;
export const NOTE_WORDS = 1500;
const STYLE_TARGETS = ['[data-action="stats-range"]', '[data-action="refresh"]', '[data-action="scope"]', '.orbit-ui-widget', '.orbit-ui-widget-title'];
const ERROR_PATTERN = /orbit-notify|stats|orbit-ui|widget|ui-charts|ui-widgets/i;
const FOLDER = '产品与研发/统计面板';

export function dashboard(view) {
  const root = document.querySelector(view);
  const leaf = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view;
  if (!root || !leaf) return { open: false };
  const shown = node => node.getClientRects().length > 0;
  const range = root.querySelector('[data-action="stats-range"]');
  const chosen = range ? [...range.querySelectorAll('[data-id]')].find(node => node.getAttribute('aria-checked') === 'true' || node.getAttribute('aria-pressed') === 'true' || node.classList.contains('is-active'))?.dataset.id || null : null;
  const refresh = root.querySelector('[data-action="refresh"]');
  return {
    open: true, mode: leaf.mode || null,
    tiles: [...root.querySelectorAll('.orbit-ui-widget[data-widget], .orbit-ui-widget')].filter(shown).length,
    charts: [...root.querySelectorAll('.orbit-ui-widget .orbit-ui-chart')].filter(shown).length,
    drawn: [...root.querySelectorAll('.orbit-ui-widget .orbit-ui-chart')].filter(chart => shown(chart) && chart.querySelector('svg, .orbit-ui-cloud-word')).length,
    busyBoard: leaf.board?.busy === true,
    busyMarks: root.querySelectorAll('[aria-busy="true"]').length,
    progress: [...root.querySelectorAll('.orbit-ui-progress-line')].filter(node => !node.hidden).length,
    skeletons: [...root.querySelectorAll('.orbit-ui-skeleton, .orbit-notify-stats-skeleton')].filter(shown).length,
    phase: root.querySelector('.orbit-notify-stats')?.dataset.loadPhase || null,
    pendingTiles: root.querySelectorAll('.orbit-ui-widget[data-state="pending"]').length,
    loadingText: [...root.querySelectorAll('.orbit-notify-stats-loading')].filter(shown).length,
    retry: [...root.querySelectorAll('[data-action="retry"]')].filter(shown).length,
    errors: [...root.querySelectorAll('.orbit-ui-load-error, .orbit-ui-error-state, .orbit-notify-stats-error')].filter(shown).length,
    refreshBusy: refresh?.getAttribute('aria-busy') === 'true',
    range: chosen, boardRange: leaf.board?.range ?? null,
    columns: root.querySelector('.orbit-ui-widget-grid')?.style.getPropertyValue('--orbit-ui-widget-cols') || null,
    width: Math.round(root.getBoundingClientRect().width),
  };
}

export function heatmapLevels(view) {
  const cells = [...(document.querySelector(view)?.querySelectorAll('.orbit-ui-heat-cell[data-day]') || [])];
  return Object.fromEntries(cells.map(cell => [cell.dataset.day, cell.dataset.level ?? cell.getAttribute('data-level') ?? '']));
}

async function settled(host, label, timeoutMs = DASHBOARD_WAIT_MS) {
  const started = Date.now();
  let quietSince = 0, last = null;
  while (Date.now() - started < timeoutMs) {
    last = await host.eval(dashboard, STATS_VIEW).catch(error => ({ open: false, error: error.message }));
    const calm = last.open && last.mode === 'stats' && last.tiles > 0 && !last.busyBoard && last.busyMarks === 0 && last.progress === 0 && last.skeletons === 0 && last.loadingText === 0
      && !['loading', 'refreshing'].includes(last.phase) && last.pendingTiles === 0;
    if (calm) { quietSince ||= Date.now(); if (Date.now() - quietSince >= SETTLED_QUIET_MS) return { ok: true, label, ms: Date.now() - started, state: last }; }
    else quietSince = 0;
    await sleep(SETTLED_POLL_MS);
  }
  return { ok: false, label, ms: Date.now() - started, state: last };
}

async function census(host) {
  return host.eval(spinnerCensus, STATS_VIEW);
}

async function reload(host, id, { off = true, on = true } = {}) {
  return host.eval(async (id, off, on) => {
    const plugins = window.app.plugins;
    if (off && plugins.plugins[id]) await plugins.disablePlugin(id);
    if (on) await plugins.enablePlugin(id);
    return { loaded: Boolean(plugins.plugins[id]?._loaded ?? plugins.plugins[id]), order: [...document.head.querySelectorAll('style')].map(node => node.getAttribute('data-orbit-kit') ? `kit:${node.getAttribute('data-orbit-kit')}` : node.id || node.className || 'style').slice(-6) };
  }, id, off, on);
}

async function windowWidth(host, width) {
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: WINDOW_HEIGHT_PX, deviceScaleFactor: 1, mobile: false });
  await sleep(RESIZE_SETTLE_MS);
}

export default {
  name: 'stats', fixture: 'teamhub', devices: ['maint'], timeout: 900000,
  title: 'Statistics dashboard: no tile spinner after Orbit Sync, Projects or Identity reloads, one end state after quick range clicks, a load that never answers ends with Retry, and the heatmap keeps its data through a resize',
  async run(ctx) {
    const host = ctx.hosts.maint;
    await waitSynced(host);
    const restore = { plugins: new Set(), wasOpen: await host.eval(() => window.app.workspace.getLeavesOfType('orbit-notify-bulletin').length > 0) };
    ctx.defer(async () => {
      await host.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; if (plugin && window.__e2eStatsData) { plugin.statsData = window.__e2eStatsData; delete window.__e2eStatsData; } return true; });
      for (const id of restore.plugins) await reload(host, id, { off: false, on: true });
      await host.eval(wasOpen => {
        const leaf = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0];
        leaf?.view?.board?.setEditing?.(false); leaf?.view?.setMode?.('feed');
        if (!wasOpen) leaf?.detach();
        return true;
      }, restore.wasOpen);
    });
    await windowWidth(host, WIDE_WINDOW_PX);
    const opened = await host.eval(async view => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      if (typeof plugin?.openBulletin !== 'function') return { ok: false, reason: 'Orbit Notify has no openBulletin' };
      window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.();
      await plugin.openBulletin({ focus: true });
      const leaf = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view;
      if (!leaf) return { ok: false, reason: 'team activity did not open' };
      if (leaf.mode !== 'stats') {
        const button = document.querySelector(`${view} [data-action="view"] [data-id="stats"]`);
        if (button) button.click(); else leaf.setMode?.('stats');
      }
      return { ok: leaf.mode === 'stats', mode: leaf.mode, switched: Boolean(document.querySelector(`${view} [data-action="view"]`)) };
    }, STATS_VIEW);
    ctx.require(opened.ok, `the statistics dashboard did not open: ${opened.reason || JSON.stringify(opened)}`);
    const first = await settled(host, 'first load');
    ctx.check('the dashboard draws its tiles and ends its first load', first.ok && first.state.tiles >= 6 && first.state.drawn === first.state.charts, { ms: first.ms, state: first.state });
    const before = await census(host);
    ctx.check('after the first load no spinner turns on the dashboard outside a busy control or tile', before && before.stray.length === 0, before);
    const styles = await host.eval(styleFingerprint, STATS_VIEW, STYLE_TARGETS);
    await ctx.shot(host, 'first-load');

    const rounds = [];
    for (const [id, step] of [['orbit-sync', 'Orbit Sync reloaded (as after an update)'], ['orbit-projects', 'Orbit Projects turned off'], ['orbit-identity', 'Orbit Identity reloaded']]) {
      restore.plugins.add(id);
      const reloaded = await reload(host, id, { on: id !== 'orbit-projects' });
      if (id !== 'orbit-projects' && reloaded.loaded) restore.plugins.delete(id);
      if (id === 'orbit-identity') await host.waitFor(() => Boolean(window.app.plugins.plugins['orbit-identity']?.api?.getActor?.()), [], { timeout: 60000, label: 'Identity actor after its reload' }).catch(() => null);
      if (id === 'orbit-sync') await waitSynced(host, 90000).catch(() => null);
      const calm = await settled(host, step);
      const spinners = await census(host);
      const changes = fingerprintChanges(styles, await host.eval(styleFingerprint, STATS_VIEW, STYLE_TARGETS));
      rounds.push({ step, reloaded, calm: { ok: calm.ok, ms: calm.ms }, spinners, changes });
      await ctx.shot(host, `after-${id}`);
    }
    for (const round of rounds) {
      ctx.check(`${round.step}: the dashboard settles and no tile spinner or other spinner turns outside a busy control or tile`, round.spinners && round.spinners.stray.length === 0 && round.calm.ok, round);
    }
    ctx.check('the dashboard\'s controls and tiles compute the same styles whatever order the plugin stylesheets were loaded in', rounds.every(round => round.changes.length === 0), rounds.map(round => ({ step: round.step, changes: round.changes.slice(0, 4) })));
    await reload(host, 'orbit-projects', { off: false, on: true });
    restore.plugins.delete('orbit-projects');
    await settled(host, 'Orbit Projects back');

    const clicked = await host.eval(async (view, gap) => {
      const order = ['7', '90', '365', '30'], done = [];
      for (const id of order) {
        const option = document.querySelector(`${view} [data-action="stats-range"] [data-id="${id}"]`);
        if (!option) return { ok: false, missing: id };
        option.click(); done.push(id);
        await new Promise(resolve => setTimeout(resolve, gap));
      }
      return { ok: true, done };
    }, STATS_VIEW, QUICK_CLICK_GAP_MS);
    const quick = await settled(host, 'four ranges clicked within 100 ms');
    const quickSpinners = await census(host);
    ctx.check('four range clicks within 100 ms end in one state, the last range, with no spinner left', clicked.ok && quick.ok && quick.state.range === '30' && (quick.state.boardRange === null || quick.state.boardRange === 30) && quickSpinners?.stray.length === 0,
      { clicked, ms: quick.ms, state: quick.state, spinners: quickSpinners });

    await host.eval(async (folder, words) => {
      const vault = window.app.vault;
      if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
      const text = Array.from({ length: words }, (_, index) => `词${index}`).join(' ');
      for (let index = 1; index <= 3; index++) {
        const rel = `${folder}/统计样本 ${index}.md`, file = vault.getAbstractFileByPath(rel);
        if (file) await vault.modify(file, `---\norigin: human\n---\n\n${text}\n`); else await vault.create(rel, `---\norigin: human\n---\n\n${text}\n`);
      }
      return true;
    }, FOLDER, NOTE_WORDS);
    const beforeRefresh = await host.eval(heatmapLevels, STATS_VIEW);
    await host.eval(view => { document.querySelector(`${view} [data-action="refresh"]`)?.click(); return true; }, STATS_VIEW);
    const refreshed = await settled(host, 'refresh after new writing');
    const afterRefresh = await host.eval(heatmapLevels, STATS_VIEW);
    await windowWidth(host, NARROW_WINDOW_PX);
    const narrow = await settled(host, 'narrow window');
    const afterResize = await host.eval(heatmapLevels, STATS_VIEW);
    await windowWidth(host, WIDE_WINDOW_PX);
    const reverted = Object.entries(afterRefresh).filter(([day, level]) => day in afterResize && afterResize[day] !== level).map(([day, level]) => ({ day, refreshed: level, resized: afterResize[day], before: beforeRefresh[day] ?? null }));
    const changedByRefresh = Object.entries(afterRefresh).filter(([day, level]) => beforeRefresh[day] !== undefined && beforeRefresh[day] !== level).length;
    ctx.check('after a refresh and a resize every heatmap day keeps the level of the latest data, and the charts draw again',
      refreshed.ok && narrow.ok && Object.keys(afterResize).length > 0 && reverted.length === 0 && narrow.state.drawn === narrow.state.charts,
      { cells: Object.keys(afterResize).length, changedByRefresh, reverted: reverted.slice(0, 6), columns: [refreshed.state?.columns, narrow.state?.columns], drawn: narrow.state && [narrow.state.drawn, narrow.state.charts] });

    const stalled = await host.eval(view => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      if (typeof plugin?.statsData !== 'function') return { ok: false, reason: 'no statsData' };
      window.__e2eStatsData = plugin.statsData;
      plugin.statsData = () => new Promise(() => {});
      const refresh = document.querySelector(`${view} [data-action="refresh"]`);
      if (!refresh) return { ok: false, reason: 'no refresh control' };
      refresh.click();
      return { ok: true };
    }, STATS_VIEW);
    ctx.require(stalled.ok, `the stalled load could not be started: ${stalled.reason}`);
    const stallStarted = Date.now();
    let ended = null;
    while (Date.now() - stallStarted < LOAD_DEADLINE_MS + DEADLINE_MARGIN_MS) {
      const state = await host.eval(dashboard, STATS_VIEW);
      if (!state.refreshBusy && !state.busyBoard && state.retry > 0) { ended = { ms: Date.now() - stallStarted, state }; break; }
      await sleep(SETTLED_POLL_MS * 2);
    }
    const stalledState = ended?.state || await host.eval(dashboard, STATS_VIEW);
    const stalledSpinners = await census(host);
    await ctx.shot(host, 'stalled-load');
    ctx.check('a statistics load that never answers ends within its deadline: the Refresh stops turning and Retry is offered beside the kept tiles',
      Boolean(ended) && ended.state.tiles > 0 && stalledSpinners?.stray.length === 0, ended || { waitedMs: Date.now() - stallStarted, state: stalledState, spinners: stalledSpinners });
    await host.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; if (window.__e2eStatsData) { plugin.statsData = window.__e2eStatsData; delete window.__e2eStatsData; } return true; });
    if (ended) {
      await host.eval(view => { [...document.querySelectorAll(`${view} [data-action="retry"]`)].find(node => node.getClientRects().length)?.click(); return true; }, STATS_VIEW);
      const retried = await settled(host, 'Retry after the deadline');
      ctx.check('Retry after the deadline loads the dashboard again', retried.ok && retried.state.retry === 0, { ms: retried.ms, state: retried.state });
    }

    const errors = ctx.consoleErrors(host, ERROR_PATTERN);
    ctx.check('no console error from the dashboard during this scenario', errors.length === 0, errors.slice(0, 3));
  },
};
