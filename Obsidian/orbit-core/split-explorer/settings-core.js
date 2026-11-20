'use strict';

const { AGENT, HUMAN, SECTIONS, LAYOUTS } = require('./constants');

const CORE_DEFAULTS = Object.freeze({
  property: 'workspace',
  language: 'zh',
  rules: Object.freeze(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']),
  labels: true,
  position: 'below',
  moves: 'vault',
  showHidden: true,
  hiddenSection: AGENT,
  hidden: Object.freeze([]),
  history: true,
  archive: 'Archive',
  layout: 'panes',
  switcher: '',
  newestFirst: true,
  hiddenExtensions: Object.freeze([]),
});

const POSITIONS = Object.freeze(['below', 'above']);
const MOVE_TARGETS = Object.freeze(['vault', 'device']);
const VAULT_EXAMPLES = Object.freeze([2, 6, 4, 1, 8, 9, 10]);
const DEVICE_EXAMPLES = Object.freeze([0, 5, 3, 7]);
const CORE_SWITCHER_EXAMPLES = Object.freeze([
  ['Notes = book-open\nProjects = folder-kanban\n\nReference = library', 'Workspace panes · 工作区面板'],
]);

function safeVaultPath(path) {
  return typeof path === 'string' && path.length > 0 && !/[\\\x00-\x1f]/.test(path)
    && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

function safePropertyKey(key) {
  return typeof key === 'string' && Boolean(key.trim())
    && !['__proto__', 'constructor', 'prototype'].includes(key.trim().toLowerCase());
}

function isHiddenPath(path) {
  return String(path).split('/').some((name) => name.startsWith('.'));
}

// File extensions from text such as "json, .canvas yaml": lower case, without the dot, each once.
function parseExtensions(text) {
  const seen = new Set();
  for (const part of String(text ?? '').split(/[\s,;]+/)) {
    const extension = part.trim().replace(/^\.+/, '').toLowerCase();
    if (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(extension)) seen.add(extension);
  }
  return [...seen];
}

function cleanLines(lines) {
  return lines.map((line) => line.trim()).filter(Boolean);
}

function sameLines(a, b) {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

function sameValue(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// Today's date in the local time zone, as 2026-10-23.
function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// An error's name and message for diagnostics, never its full stack or file contents.
function errorInfo(error) {
  return { name: String(error?.name ?? 'Error').slice(0, 60), message: String(error?.message ?? error ?? '').slice(0, 300) };
}

// Keeps known keys only, with values of the right type. Rule lines are trimmed and blank ones dropped.
function sanitizeCoreSettings(saved, extraDefaults = null, extraSanitizer = null) {
  const base = extraDefaults ? { ...CORE_DEFAULTS, ...extraDefaults } : CORE_DEFAULTS;
  const settings = {
    ...base,
    rules: [...CORE_DEFAULTS.rules],
    hidden: [...CORE_DEFAULTS.hidden],
    hiddenExtensions: [...CORE_DEFAULTS.hiddenExtensions],
  };
  if (safePropertyKey(saved?.property)) settings.property = saved.property.trim();
  if (['zh', 'en', 'auto'].includes(saved?.language)) settings.language = saved.language;
  if (Array.isArray(saved?.rules)) settings.rules = cleanLines(saved.rules.filter((line) => typeof line === 'string'));
  if (typeof saved?.labels === 'boolean') settings.labels = saved.labels;
  if (POSITIONS.includes(saved?.position)) settings.position = saved.position;
  if (MOVE_TARGETS.includes(saved?.moves)) settings.moves = saved.moves;
  if (typeof saved?.showHidden === 'boolean') settings.showHidden = saved.showHidden;
  if (SECTIONS.includes(saved?.hiddenSection)) settings.hiddenSection = saved.hiddenSection;
  if (Array.isArray(saved?.hidden)) settings.hidden = cleanLines(saved.hidden.filter((line) => typeof line === 'string'));
  if (typeof saved?.history === 'boolean') settings.history = saved.history;
  if (typeof saved?.archive === 'string') {
    const archive = saved.archive.trim().replace(/^\/+|\/+$/g, '');
    if (!archive || (safeVaultPath(archive) && !isHiddenPath(archive))) settings.archive = archive;
  }
  if (LAYOUTS.includes(saved?.layout)) settings.layout = saved.layout;
  else if (saved?.layout === 'switch') settings.layout = 'panes';
  if (typeof saved?.newestFirst === 'boolean') settings.newestFirst = saved.newestFirst;
  if (Array.isArray(saved?.hiddenExtensions)) {
    settings.hiddenExtensions = parseExtensions(saved.hiddenExtensions.filter((item) => typeof item === 'string').join(' '));
  }
  if (typeof saved?.switcher === 'string') {
    settings.switcher = saved.switcher.replace(/\r\n/g, '\n').replace(/\s+$/, '').slice(0, 4000);
  }
  if (typeof extraSanitizer === 'function') extraSanitizer(settings, saved);
  return settings;
}

module.exports = {
  CORE_DEFAULTS,
  POSITIONS,
  MOVE_TARGETS,
  VAULT_EXAMPLES,
  DEVICE_EXAMPLES,
  CORE_SWITCHER_EXAMPLES,
  safeVaultPath,
  safePropertyKey,
  isHiddenPath,
  parseExtensions,
  cleanLines,
  sameLines,
  sameValue,
  localDate,
  errorInfo,
  sanitizeCoreSettings,
};
