'use strict';

const LIVE = Symbol.for('orbit-diagrams.live');
const SVG_NS = 'http://www.w3.org/2000/svg';
const ID_TOKEN = '\0oid\0';
const LAZY_MARGIN = '300px 0px';
const FOLDER_MAP = 'orbit-folders';
const WIDTH_DRIVEN = new Set(['gantt', 'xychart', 'sankey', 'packet', 'heatmap']);
const BODY_CLASSES = [
  'orbit-diagrams',
  'orbit-diagrams-theme',
  'orbit-diagrams-fit',
  'orbit-diagrams-pele',
  'orbit-diagrams-full',
];

function hashKey(input) {
  const str = String(input ?? '');
  let a = 2166136261;
  let b = 2654435769;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b ^ (code + i), 2246822519);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${str.length}`;
}

const winOf = (el) => el?.ownerDocument?.defaultView || window;

function lruGet(map, key) {
  const value = map.get(key);
  if (value !== undefined) {
    map.delete(key);
    map.set(key, value);
  }
  return value;
}

function lruSet(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

function byteLruPut(cache, key, entry, len) {
  if (!len || len > 4e5) return;
  const old = cache.map.get(key);
  if (old) cache.bytes -= old.len;
  cache.map.delete(key);
  cache.map.set(key, { ...entry, len });
  cache.bytes += len;
  for (const [entryKey, entryVal] of cache.map) {
    if (cache.bytes <= 4e6) break;
    cache.map.delete(entryKey);
    cache.bytes -= entryVal.len;
  }
}

function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || Number(sink.version) < 1 || typeof sink.push !== 'function') return;
  const id = plugin.manifest?.id || 'orbit-diagrams';
  try {
    if (!plugin.diagnosticsAttached && !plugin.unloaded) {
      sink.attach?.(id);
      plugin.diagnosticsAttached = sink;
    }
    sink.push({ plugin: id, build: plugin.manifest?.version, level, event, ms, data });
  } catch {}
}

const warn = (plugin, event, data) => diagnose(plugin, 'warn', `diagrams.${event}`, undefined, data);

function perf(plugin, event, t0, data) {
  const ms = performance.now() - t0;
  if (ms >= 100) diagnose(plugin, 'perf', `diagrams.${event}`, ms, data);
}

function releaseDiagnostics(plugin) {
  const sink = plugin.diagnosticsAttached;
  if (!sink) return;
  plugin.diagnosticsAttached = null;
  try {
    Promise.resolve(sink.detach?.(plugin.manifest?.id || 'orbit-diagrams')).catch(() => {});
  } catch {}
}

module.exports = {
  LIVE,
  SVG_NS,
  ID_TOKEN,
  LAZY_MARGIN,
  FOLDER_MAP,
  WIDTH_DRIVEN,
  BODY_CLASSES,
  hashKey,
  winOf,
  lruGet,
  lruSet,
  byteLruPut,
  diagnose,
  warn,
  perf,
  releaseDiagnostics,
};
