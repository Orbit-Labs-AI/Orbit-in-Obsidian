'use strict';

const { AGENT, HUMAN, SECTIONS, LAYOUTS } = require('./constants');

const DEFAULTS = Object.freeze({
  property: 'workspace',
  language: 'zh',                            // English and host-language options remain available
  rules: Object.freeze(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']),
  labels: true,
  position: 'below',                         // the Agent section's place: below or above Files
  moves: 'vault',                            // where moving a folder or other file saves its rule line
  showHidden: true,                          // show every hidden file and folder that is not protected
  hiddenSection: AGENT,                      // where hidden items shown by default go when nothing places them
  hidden: Object.freeze([]),                 // exceptions for hidden items, as patterns: show, or ! to hide
  history: true,                             // record changes in the vault's history folder
  archive: 'Archive',                        // the archive folder: drops into it keep each item's folder path
  layout: 'panes',                           // 'panes': three panes with their own folder icons; 'lists': two lists
  switcher: '',                              // the panes' folders: `folder = icon` lines, a blank line between groups
  newestFirst: true,                        // names that begin with a date are listed newest first
  hiddenExtensions: Object.freeze([]),       // file extensions, without the dot, that no list shows
});
const POSITIONS = ['below', 'above'];
const MOVE_TARGETS = ['vault', 'device'];
const VAULT_EXAMPLES = [2, 6, 4, 1, 8, 9, 10];     // the patterns shown as examples for the vault's rules
const DEVICE_EXAMPLES = [0, 5, 3, 7];          // and for this device's
// The panes' examples: a vault with Chinese folder names and one with English names.
const SWITCHER_EXAMPLES = [
  ['日记 = notebook-pen\n项目 = folder-kanban\n\n读书 = book-open\n资料 = library\n灵感 = lightbulb', 'Folders with Chinese names · 中文名称的文件夹'],
  ['Journal = notebook-pen\nProjects = folder-kanban\n\nReading = book-open\nResources = library\nIdeas = lightbulb', 'Folders with English names · 英文名称的文件夹'],
];

function safeVaultPath(path) {
  return typeof path === 'string' && path.length > 0 && !/[\\\x00-\x1f]/.test(path)
    && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

function safePropertyKey(key) {
  return typeof key === 'string' && Boolean(key.trim())
    && !['__proto__', 'constructor', 'prototype'].includes(key.trim().toLowerCase());
}

// Whether a path has a file or folder on the way whose name starts with a dot: Obsidian
// leaves such paths out of the vault.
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

// Keeps known keys only, with values of the right type; any other key of a saved data.json is left out. Rule lines are
// trimmed and blank ones dropped.
function sanitizeSettings(saved) {
  const settings = { ...DEFAULTS, rules: [...DEFAULTS.rules], hidden: [...DEFAULTS.hidden], hiddenExtensions: [...DEFAULTS.hiddenExtensions] };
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
  else if (saved?.layout === 'switch') settings.layout = 'panes';   // 'switch' is read as the panes layout
  if (typeof saved?.newestFirst === 'boolean') settings.newestFirst = saved.newestFirst;
  if (Array.isArray(saved?.hiddenExtensions)) settings.hiddenExtensions = parseExtensions(saved.hiddenExtensions.filter((item) => typeof item === 'string').join(' '));
  if (typeof saved?.switcher === 'string') settings.switcher = saved.switcher.replace(/\r\n/g, '\n').replace(/\s+$/, '').slice(0, 4000);
  return settings;
}

module.exports = {
  DEFAULTS,
  POSITIONS,
  MOVE_TARGETS,
  VAULT_EXAMPLES,
  DEVICE_EXAMPLES,
  SWITCHER_EXAMPLES,
  safeVaultPath,
  safePropertyKey,
  isHiddenPath,
  parseExtensions,
  cleanLines,
  sameLines,
  sanitizeSettings,
};
