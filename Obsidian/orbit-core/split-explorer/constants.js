'use strict';

const AGENT = 'agent';
const HUMAN = 'human';
const SECTIONS = Object.freeze([AGENT, HUMAN]);
const BIT = Object.freeze({ [AGENT]: 1, [HUMAN]: 2 });
const ICONS = Object.freeze({ [AGENT]: 'bot', [HUMAN]: 'user' });

const CORE_VIEW = 'file-explorer';
const AGENT_VIEW = 'split-explorer-agent';
const MIDDLE_VIEW = 'split-explorer-middle';
const PANE_SIZES = Object.freeze({ upper: 35, middle: 40, agent: 25 });
const SORT_ORDERS = Object.freeze([
  'alphabetical',
  'alphabeticalReverse',
  'byModifiedTime',
  'byModifiedTimeReverse',
  'byCreatedTime',
  'byCreatedTimeReverse',
]);

// A name that begins with a date: YYYY-MM-DD, YYYYMMDD or YYYY-MM, then the end, a space, a hyphen or an underscore.
const DATED_NAME = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_-])/;
const SET_UP_KEY = 'split-explorer-set-up';
const DEVICE_KEY = 'split-explorer-device';
const VAULT_RULES_FILE = '.split-explorer';
const HISTORY_DIR = '.split-explorer-history';
const HISTORY_VERSION = 1;
const GIT_ATTRIBUTES = '.gitattributes';
const UNION_LINE = `${VAULT_RULES_FILE} merge=union`;
const GIT_PLUGIN = 'obsidian-git';
const EXPLORER_METHODS = Object.freeze(['getSortedFolderItems', 'onFileOpen', 'revealActiveFile', 'revealInFolder', 'afterCreate']);
const ADAPTER_METHODS = Object.freeze(['reconcileDeletion', 'reconcileFileInternal', 'reconcileInternalFile', 'queue', 'getRealPath', 'getFullPath']);
const NEVER_SHOWN = new Set(['.git', '.ds_store', 'thumbs.db']);
const TRASH_DIR = '.trash';
const CONFLICT_MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/;
const PENDING_TIMEOUT = 10e3;
const CORE_MENU_SOURCES = Object.freeze(['file-explorer-context-menu', 'file-explorer', 'more-options', 'tab-header']);
const UNDOABLE = new Set(['move', 'create', 'rules', 'share', 'resolve', 'restore', 'drop', 'fold']);
const FS_KINDS = new Set(['path', 'mkdir', 'rmdir']);
const PATH_TIMEOUT = 10e3;
const HISTORY_KEEP_MONTHS = 3;
const PLUGIN_ID = 'orbit-split-explorer';
const RECENT_CHANGES = 5;
const HISTORY_PAGE = 50;
const VAULT_RULES_HEADER = '# Orbit Split View: Agent rules for this vault, written as in .gitignore';
const KIND_LINE = /^(record|audit):\s*(.*)$/i;
const KINDS = Object.freeze(['record', 'audit']);
const KIND_ICONS = Object.freeze({ record: 'history', audit: 'scan-search' });
const LEGACY_RECORDS_KEY = 'split-explorer-records';
const FOLDED_ROW_HEIGHT = 36;
const AGENT_FOLD_KEY = 'split-explorer-agent-folded';
const AGENT_HEIGHT_KEY = 'split-explorer-agent-height';
const AGENT_DIMENSION = PANE_SIZES.agent;
const REVEALS_KEY = 'split-explorer-reveals';
const SCOPE_KEY = 'split-explorer-scopes';
const SPLIT_OFF_KEY = 'split-explorer-split-off';
const LAYOUTS = Object.freeze(['panes', 'lists']);
const UNIFIED_KEY = 'split-explorer-unified';
const TAG_KINDS = Object.freeze([['orbit/log', 'record'], ['orbit/agent', 'audit']]);
const RELIST_MS = 120;
const HOVER_OPEN_MS = 700;
const SLOW_MS = 100;
const YIELD_MS = 12;
const BULK_CONCURRENCY = 8;
const PULL_SUPPRESS_MS = 2500;
const VAULT_EVENTS = new Set(['create', 'delete', 'rename', 'modify']);

// Yields back to the browser macrotask queue so long traversals do not freeze the UI thread.
function yieldToFrame() {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') window.setTimeout(resolve, 0);
    else setTimeout(resolve, 0);
  });
}

// Creates a detached DOM element using Obsidian's global createDiv when present, or falls back to a container helper.
function createDetachedDiv(opts, parent = null) {
  if (typeof createDiv === 'function') return createDiv(opts);
  if (parent && typeof parent.createDiv === 'function') {
    const el = parent.createDiv(opts);
    el.remove?.();
    return el;
  }
  return null;
}

function scheduleTimeout(fn, delay) {
  return typeof window !== 'undefined' && typeof window.setTimeout === 'function'
    ? window.setTimeout(fn, delay)
    : setTimeout(fn, delay);
}

function cancelTimeout(timer) {
  if (timer == null) return;
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') window.clearTimeout(timer);
  else clearTimeout(timer);
}

// Runs `worker(item, index)` over `items` with at most `limit` concurrent operations.
async function runBounded(items, limit, worker) {
  const list = Array.from(items ?? []);
  if (list.length === 0) return [];
  const cap = Math.max(1, Math.min(limit || BULK_CONCURRENCY, list.length));
  const results = new Array(list.length);
  let next = 0;
  const run = async () => {
    while (next < list.length) {
      const index = next++;
      results[index] = await worker(list[index], index);
    }
  };
  await Promise.all(Array.from({ length: cap }, run));
  return results;
}

module.exports = {
  AGENT,
  HUMAN,
  SECTIONS,
  BIT,
  ICONS,
  CORE_VIEW,
  AGENT_VIEW,
  MIDDLE_VIEW,
  PANE_SIZES,
  SORT_ORDERS,
  DATED_NAME,
  SET_UP_KEY,
  DEVICE_KEY,
  VAULT_RULES_FILE,
  HISTORY_DIR,
  HISTORY_VERSION,
  GIT_ATTRIBUTES,
  UNION_LINE,
  GIT_PLUGIN,
  EXPLORER_METHODS,
  ADAPTER_METHODS,
  NEVER_SHOWN,
  TRASH_DIR,
  CONFLICT_MARKER,
  PENDING_TIMEOUT,
  CORE_MENU_SOURCES,
  UNDOABLE,
  FS_KINDS,
  PATH_TIMEOUT,
  HISTORY_KEEP_MONTHS,
  PLUGIN_ID,
  RECENT_CHANGES,
  HISTORY_PAGE,
  VAULT_RULES_HEADER,
  KIND_LINE,
  KINDS,
  KIND_ICONS,
  LEGACY_RECORDS_KEY,
  FOLDED_ROW_HEIGHT,
  AGENT_FOLD_KEY,
  AGENT_HEIGHT_KEY,
  AGENT_DIMENSION,
  REVEALS_KEY,
  SCOPE_KEY,
  SPLIT_OFF_KEY,
  LAYOUTS,
  UNIFIED_KEY,
  TAG_KINDS,
  RELIST_MS,
  HOVER_OPEN_MS,
  SLOW_MS,
  YIELD_MS,
  BULK_CONCURRENCY,
  PULL_SUPPRESS_MS,
  VAULT_EVENTS,
  yieldToFrame,
  createDetachedDiv,
  runBounded,
  scheduleTimeout,
  cancelTimeout,
};
