'use strict';

const LIVE = Symbol.for('orbit-diagrams.live');
const SVG_NS = 'http://www.w3.org/2000/svg';
const ID_TOKEN = '\0oid\0';
const LAZY_MARGIN = '300px 0px';
const FOLDER_MAP = 'orbit-folders';
const FRONT_MATTER = /^-{3}\s*[\n\r][\s\S]*?[\n\r]-{3}\s*[\n\r]+/;

const winOf = (el) => el?.ownerDocument?.defaultView || window;

function unquote(str) {
  const text = String(str ?? '').trim();
  return text.length > 1 && text[0] === '"' && text.endsWith('"') ? text.slice(1, -1) : text;
}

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

function lruGet(map, key) {
  const v = map.get(key);
  if (v !== undefined) { map.delete(key); map.set(key, v); }
  return v;
}

function lruSet(map, key, val, limit) {
  map.delete(key);
  map.set(key, val);
  if (map.size > limit) map.delete(map.keys().next().value);
}

function parseSvg(doc, html) {
  if (typeof DOMParser === 'undefined' || !doc?.importNode) return null;
  const n = new DOMParser().parseFromString(html, 'text/html').body?.firstElementChild;
  return n ? doc.importNode(n, true) : null;
}

function showErr(el, err) {
  const b = el.ownerDocument.createElement('div');
  b.className = 'pele pele-error';
  b.textContent = String(err?.message || err);
  el.replaceChildren(b);
}

function heatmapSource(text) {
  const head = FRONT_MATTER.exec(text);
  const body = head ? text.slice(head[0].length) : text;
  const first = body.split(/\r?\n/).find((l) => l.trim() && !/^\s*%%/.test(l));
  if (!first || !/^\s*heatmap\b/i.test(first)) return null;
  const title = head ? /^\s*title\s*:\s*(.+?)\s*$/m.exec(head[0])?.[1] : '';
  return { body, title: title ? unquote(title) : '' };
}

function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || Number(sink.version) < 1 || typeof sink.push !== 'function') return;
  const id = plugin.manifest?.id || 'orbit-diagrams';
  try {
    if (!plugin.diagnosticsAttached && !plugin.unloaded) { sink.attach?.(id); plugin.diagnosticsAttached = sink; }
    sink.push({ plugin: id, build: plugin.manifest?.version, level, event, ms, data });
  } catch {}
}

const warn = (p, ev, data) => diagnose(p, 'warn', `diagrams.${ev}`, undefined, data);
const perf = (p, ev, t0, data) => { const ms = performance.now() - t0; if (ms >= 100) diagnose(p, 'perf', `diagrams.${ev}`, ms, data); };

function releaseDiagnostics(plugin) {
  const sink = plugin.diagnosticsAttached;
  if (!sink) return;
  plugin.diagnosticsAttached = null;
  try { Promise.resolve(sink.detach?.(plugin.manifest?.id || 'orbit-diagrams')).catch(() => {}); } catch {}
}

module.exports = {
  LIVE, SVG_NS, ID_TOKEN, LAZY_MARGIN, FOLDER_MAP, FRONT_MATTER,
  winOf, unquote, hashKey, lruGet, lruSet, parseSvg, showErr, heatmapSource, diagnose, releaseDiagnostics, warn, perf,
};
