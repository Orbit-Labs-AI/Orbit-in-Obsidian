'use strict';

const { AGENT, HUMAN } = require('./constants');

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CORE_DEFAULTS = Object.freeze({
  property: 'workspace', language: 'zh', rules: Object.freeze(['AGENTS.md']), labels: true, position: 'below',
  moves: 'vault', showHidden: true, hiddenSection: AGENT, hidden: Object.freeze([]), history: true,
  archive: 'Archive', layout: 'panes', switcher: '', newestFirst: true, hiddenExtensions: Object.freeze([]),
});
const CORE_SWITCHER_EXAMPLES = Object.freeze([]);
const VAULT_EXAMPLES = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
const DEVICE_EXAMPLES = Object.freeze([0, 2, 6, 8, 10]);

const cleanLines = (ls) => (Array.isArray(ls) ? ls.filter((l) => typeof l === 'string').map((l) => l.trim()).filter(Boolean) : []);
const sameLines = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
const isHiddenPath = (p) => /(?:^|\/)\./.test(p);
const safeVaultPath = (p) => typeof p === 'string' && Boolean(p) && !/[\\\x00-\x1f]/.test(p) && p.split('/').every((x) => x && x !== '.' && x !== '..');
const safePropertyKey = (v) => { const n = typeof v === 'string' ? v.trim() : ''; return Boolean(n) && !RESERVED_KEYS.has(n.toLowerCase()); };
const cleanPropertyName = (v, fb = CORE_DEFAULTS.property) => (safePropertyKey(v) ? v.trim() : fb);
const parseExtensions = (v) => [...new Set(
  (Array.isArray(v) ? v : typeof v === 'string' ? [v] : [])
    .filter((s) => typeof s === 'string')
    .flatMap((s) => s.split(/[\s,;]+/))
    .map((s) => s.trim().replace(/^\.+/, '').toLowerCase())
    .filter((s) => /^[a-z0-9][a-z0-9._+-]*$/.test(s)),
)];
const cleanSwitcher = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).join('\n').replace(/^\n+|\n+$/g, '') : '');
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const errorInfo = (e) => ({ name: String(e?.name ?? 'Error').slice(0, 60), message: String(e?.message ?? e ?? '').slice(0, 300) });
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function setDomFlag(el, key, cls, val, attr = null) {
  if (!el || el[key] === val) return;
  el[key] = val;
  el.toggleClass?.(cls, val);
  if (attr) el.setAttribute?.(attr, String(val));
}

function setDomTip(el, tip, setTooltip, placement) {
  if (!el || el.dataset?.tip === tip) return false;
  if (el.dataset) el.dataset.tip = tip;
  el.setAttribute?.('aria-label', tip);
  setTooltip?.(el, tip, placement ? { placement } : undefined);
  return true;
}

function addMenuItem(menu, title, icon, onClick, { sec, own, checked } = {}) {
  return menu.addItem((i) => {
    if (own) i.splitExplorerOwn = true;
    if (sec) i.setSection?.(sec);
    i.setTitle(title);
    if (icon) i.setIcon?.(icon);
    if (checked !== undefined) i.setChecked?.(checked);
    return i.onClick(onClick);
  });
}

function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

function sanitizeCoreSettings(saved, defaults = CORE_DEFAULTS, extend = null) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const arch = typeof s.archive === 'string' ? s.archive.trim().replace(/^\/+|\/+$/g, '') : null;
  const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : defaults[k]);
  const oneOf = (k, opts) => (opts.includes(s[k]) ? s[k] : defaults[k]);
  const out = {
    ...defaults,
    property: cleanPropertyName(s.property, defaults.property),
    language: oneOf('language', ['zh', 'en', 'auto']),
    rules: Array.isArray(s.rules) ? cleanLines(s.rules) : [...defaults.rules],
    labels: bool('labels'),
    position: oneOf('position', ['above', 'below']),
    moves: oneOf('moves', ['device', 'vault']),
    showHidden: bool('showHidden'),
    hiddenSection: oneOf('hiddenSection', [AGENT, HUMAN]),
    hidden: Array.isArray(s.hidden) ? cleanLines(s.hidden) : [...defaults.hidden],
    history: bool('history'),
    archive: arch === '' || (arch && safeVaultPath(arch)) ? arch : defaults.archive,
    layout: s.layout === 'lists' ? 'lists' : s.layout === 'panes' || s.layout === 'switch' ? 'panes' : defaults.layout,
    switcher: typeof s.switcher === 'string' ? cleanSwitcher(s.switcher) : defaults.switcher,
    newestFirst: bool('newestFirst'),
    hiddenExtensions: Array.isArray(s.hiddenExtensions) ? parseExtensions(s.hiddenExtensions) : [...defaults.hiddenExtensions],
  };
  if (typeof extend === 'function') extend(out, s);
  return out;
}

module.exports = {
  CORE_DEFAULTS, CORE_SWITCHER_EXAMPLES, DEVICE_EXAMPLES, RESERVED_KEYS, VAULT_EXAMPLES,
  addMenuItem, cleanLines, cleanPropertyName, cleanSwitcher, errorInfo, isHiddenPath, localDate, nowMs,
  parseExtensions, safePropertyKey, safeVaultPath, sameLines, sameValue, sanitizeCoreSettings, setDomFlag, setDomTip,
};
