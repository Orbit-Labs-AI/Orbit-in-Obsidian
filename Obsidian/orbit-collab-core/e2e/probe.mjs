export const LONG_TASK_MS = 50;
export const ORBIT_LONG_TASK_WINDOW_MS = 5000;
export const INTERACTIVE_QUIET_MS = 500;
export const INTERACTIVE_CAP_MS = 30000;
export const HOOK_RETRY_MS = 5;
export const HOOK_RETRY_LIMIT = 2000;
export const EVENT_DURATION_THRESHOLD_MS = 16;
export const INPUT_MATCH_WINDOW_MS = 50;
export const ORBIT_SCRIPT = /\/_plugin\/[^/]+\/orbit-|\/plugins\/orbit-|plugin:orbit-/;
export const BUSY_MARKERS = '[aria-busy="true"], .orbit-ui-skeleton, .orbit-ui-load-error';
const INPUT_EVENTS = Object.freeze(['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'keydown', 'keypress', 'keyup', 'input', 'beforeinput']);

export function installOrbitProbe(options) {
  if (window.__orbitPerf) return;
  const now = () => performance.now();
  const probe = window.__orbitPerf = {
    version: 1, origin: performance.timeOrigin, installedAt: now(), long: [], loaf: [], events: [], paints: [], plugins: {}, processes: [],
    postProcessorChanges: [], appAt: null, workspaceAt: null, layoutReadyAt: null, interactiveAt: null, interactive: null, observed: {},
  };
  const watch = (type, push, extra = {}) => {
    try { new PerformanceObserver(list => { for (const entry of list.getEntries()) push(entry); }).observe({ type, buffered: true, ...extra }); return true; } catch { return false; }
  };
  probe.observed.longtask = watch('longtask', entry => probe.long.push([entry.startTime, entry.duration]));
  probe.observed.loaf = watch('long-animation-frame', entry => probe.loaf.push({ t: entry.startTime, ms: entry.duration, blocking: entry.blockingDuration,
    scripts: (entry.scripts || []).map(script => [script.sourceURL, script.sourceFunctionName, script.duration]) }));
  probe.observed.event = watch('event', entry => probe.events.push({ name: entry.name, t: entry.startTime, ms: entry.duration, delay: entry.processingStart - entry.startTime }), { durationThreshold: options.eventThresholdMs });
  probe.observed.paint = watch('paint', entry => probe.paints.push([entry.name, entry.startTime]));
  try {
    const children = require('child_process');
    for (const name of ['spawn', 'execFile', 'exec', 'fork']) {
      const original = children[name];
      if (typeof original !== 'function' || original.orbitProbe) continue;
      const counted = function (...args) {
        probe.processes.push([now(), name, String(args[0] || '').split(/[\\/]/).pop().split(/\s+/)[0].slice(0, 40), Array.isArray(args[1]) ? String(args[1][0] || '').slice(0, 40) : '']);
        return original.apply(this, args);
      };
      counted.orbitProbe = true;
      children[name] = counted;
    }
  } catch { probe.observed.processes = false; }
  const busy = root => [...root.querySelectorAll(options.busyMarkers)].some(node => node.getClientRects().length > 0)
    || [...root.querySelectorAll('.orbit-ui-spinner')].some(node => node.getClientRects().length > 0 && !node.closest('[aria-busy="true"]'));
  const ready = app => {
    const plugins = app.plugins;
    const enabled = [...(plugins?.enabledPlugins || [])].filter(id => id.startsWith('orbit-'));
    if (enabled.some(id => !plugins.plugins?.[id]?._loaded)) return false;
    let settled = true;
    app.workspace.iterateAllLeaves?.(leaf => {
      const type = leaf.view?.getViewType?.() || '';
      const root = leaf.view?.containerEl;
      if (!settled || !type.startsWith('orbit-') || leaf.isDeferred || !root || !root.getClientRects().length) return;
      if (busy(root)) settled = false;
    });
    return settled;
  };
  const watchInteractive = app => {
    const startedAt = now();
    let candidate = null;
    const tick = () => {
      if (now() - startedAt > options.interactiveCapMs) { probe.interactive = { at: null, reason: 'cap' }; return; }
      let isReady = false;
      try { isReady = ready(app); } catch { isReady = false; }
      if (!isReady) candidate = null;
      else if (candidate === null || probe.long.some(([start]) => start >= candidate)) candidate = now();
      else if (now() - candidate >= options.quietMs) { probe.interactiveAt = candidate; probe.interactive = { at: candidate }; return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const hooked = { workspace: false, plugins: false };
  const hook = app => {
    if (!hooked.plugins && typeof app?.plugins?.loadPlugin === 'function') {
      const load = app.plugins.loadPlugin;
      app.plugins.loadPlugin = async function (id, ...rest) {
        const startedAt = now();
        try { return await load.call(this, id, ...rest); } finally { probe.plugins[id] = [startedAt, now() - startedAt]; }
      };
      hooked.plugins = true;
    }
    if (!hooked.workspace && typeof app?.workspace?.on === 'function' && typeof app.workspace.onLayoutReady === 'function') {
      probe.workspaceAt = now();
      try { app.workspace.on('post-processor-change', () => probe.postProcessorChanges.push(now())); } catch { probe.observed.postProcessor = false; }
      app.workspace.onLayoutReady(() => { probe.layoutReadyAt = now(); watchInteractive(app); });
      hooked.workspace = true;
    }
    return hooked.workspace && hooked.plugins;
  };
  const adopt = app => {
    if (probe.appAt === null) probe.appAt = now();
    let tries = 0;
    const retry = () => { if (!hook(app) && ++tries < options.hookRetryLimit) setTimeout(retry, options.hookRetryMs); };
    retry();
  };
  if (window.app) { probe.late = true; adopt(window.app); return; }
  let current;
  try {
    Object.defineProperty(window, 'app', { configurable: true, enumerable: true, get: () => current, set: value => { current = value; adopt(value); } });
  } catch { probe.observed.app = false; }
}

export const PROBE_OPTIONS = Object.freeze({
  eventThresholdMs: EVENT_DURATION_THRESHOLD_MS, interactiveCapMs: INTERACTIVE_CAP_MS, quietMs: INTERACTIVE_QUIET_MS,
  hookRetryMs: HOOK_RETRY_MS, hookRetryLimit: HOOK_RETRY_LIMIT, busyMarkers: BUSY_MARKERS,
});
export const PROBE_SCRIPT = `(${installOrbitProbe.toString()})(${JSON.stringify(PROBE_OPTIONS)});`;

export const isOrbitScript = url => ORBIT_SCRIPT.test(String(url || ''));

export function pluginOfScript(url) {
  const match = /\/_plugin\/[^/]+\/([^/?#]+)|\/plugins\/([^/?#]+)|plugin:([^/?#\s]+)/.exec(String(url || ''));
  return match ? match[1] || match[2] || match[3] : null;
}

export function orbitLongFrames(loaf = [], { untilMs = ORBIT_LONG_TASK_WINDOW_MS, thresholdMs = LONG_TASK_MS } = {}) {
  let count = 0, maxMs = 0;
  for (const frame of loaf) {
    if (frame.t > untilMs) continue;
    const orbitMs = (frame.scripts || []).filter(([url]) => isOrbitScript(url)).reduce((sum, [, , ms]) => sum + (Number(ms) || 0), 0);
    maxMs = Math.max(maxMs, orbitMs);
    if (orbitMs > thresholdMs) count += 1;
  }
  return { count, maxMs };
}

export function pluginScriptTime(loaf = []) {
  const totals = {};
  for (const frame of loaf) for (const [url, , ms] of frame.scripts || []) {
    const plugin = pluginOfScript(url);
    if (plugin) totals[plugin] = (totals[plugin] || 0) + (Number(ms) || 0);
  }
  return totals;
}

export function totalBlockingTime(long = [], { fromMs = 0, untilMs = Infinity, thresholdMs = LONG_TASK_MS } = {}) {
  return long.filter(([start]) => start >= fromMs && start <= untilMs).reduce((sum, [, duration]) => sum + Math.max(0, duration - thresholdMs), 0);
}

export function countBetween(times = [], fromMs = -Infinity, untilMs = Infinity) {
  return times.filter(time => time >= fromMs && time <= untilMs).length;
}

export function interactionPaint(events = [], inputAt, { names = INPUT_EVENTS, windowMs = INPUT_MATCH_WINDOW_MS } = {}) {
  if (!Number.isFinite(inputAt)) return null;
  const matching = events.filter(entry => names.includes(entry.name) && entry.t >= inputAt - 2 && entry.t <= inputAt + windowMs);
  return matching.length ? Math.max(...matching.map(entry => entry.ms)) : null;
}

export function devStartupDurations(report) {
  if (!report || typeof report !== 'object' || report.error) return null;
  const durations = report.durations || {};
  const plugins = Object.fromEntries(Object.entries(durations).filter(([key]) => key.startsWith('communityPlugins.')).map(([key, ms]) => [key.slice('communityPlugins.'.length), ms]));
  return { total: Number.isFinite(report.total) ? report.total : null, layoutLoad: Number.isFinite(durations['workspace.layout.load']) ? durations['workspace.layout.load'] : null, plugins };
}

export function startupMetrics(raw, { orbitWindowMs = ORBIT_LONG_TASK_WINDOW_MS, idleFallbackMs = INTERACTIVE_CAP_MS } = {}) {
  if (!raw?.probe) return null;
  const { probe } = raw;
  const idleAt = Number.isFinite(raw.idleAt) ? raw.idleAt : null;
  const layoutReadyAt = Number.isFinite(probe.layoutReadyAt) ? probe.layoutReadyAt : null;
  const frames = orbitLongFrames(probe.loaf, { untilMs: orbitWindowMs });
  return {
    layoutReady: layoutReadyAt,
    interactive: Number.isFinite(probe.interactiveAt) ? probe.interactiveAt : null,
    firstContentfulPaint: (probe.paints || []).find(([name]) => name === 'first-contentful-paint')?.[1] ?? null,
    orbitLongFrames: probe.observed?.loaf ? frames.count : null,
    orbitLongestFrame: probe.observed?.loaf ? frames.maxMs : null,
    totalBlockingTime: probe.observed?.longtask ? totalBlockingTime(probe.long, { untilMs: orbitWindowMs }) : null,
    postProcessorChanges: layoutReadyAt === null ? null : countBetween(probe.postProcessorChanges, layoutReadyAt, idleAt ?? layoutReadyAt + idleFallbackMs),
    idleAt,
    idleWindow: idleAt === null ? 'fallback' : 'milestone',
    pluginLoads: Object.fromEntries(Object.entries(probe.plugins || {}).map(([id, [, ms]]) => [id, ms])),
    pluginScripts: pluginScriptTime(probe.loaf),
    late: Boolean(probe.late),
  };
}
