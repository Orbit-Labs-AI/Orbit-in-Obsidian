'use strict';

const AGENT = 'agent', HUMAN = 'human', CORE_VIEW = 'file-explorer';
const scheduleTimeout = (fn, ms) => (typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout)(fn, ms);
const cancelTimeout = (id) => { if (id != null) (typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout : clearTimeout)(id); };
const yieldToFrame = () => new Promise((r) => scheduleTimeout(r, 0));

async function runBounded(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const work = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
  return out;
}

function createDetachedDiv(opts = {}, host = null) {
  const doc = host?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (typeof doc?.createElement === 'function') {
    const el = doc.createElement('div');
    if (opts.cls) el.className = opts.cls;
    if (opts.text !== undefined) el.textContent = String(opts.text);
    for (const [k, v] of Object.entries(opts.attr ?? {})) el.setAttribute(k, String(v));
    return el;
  }
  if (typeof host?.createDiv === 'function') { const el = host.createDiv(opts); el?.remove?.(); return el; }
  return null;
}

module.exports = {
  AGENT, HUMAN, SECTIONS: [AGENT, HUMAN], BIT: { [AGENT]: 1, [HUMAN]: 2 },
  KINDS: ['record', 'audit'], KIND_TAGS: { record: 'orbit/log', audit: 'orbit/agent' },
  KIND_ICONS: { record: 'scroll-text', audit: 'bot-message-square' },
  CORE_VIEW, AGENT_VIEW: 'split-explorer-agent', MIDDLE_VIEW: 'split-explorer-middle',
  VAULT_RULES_FILE: '.split-explorer', HISTORY_DIR: '.split-explorer-history', TRASH_DIR: '.trash',
  GIT_PLUGIN: 'obsidian-git', GIT_ATTRIBUTES: '.gitattributes', UNION_LINE: '.split-explorer merge=union',
  DEVICE_KEY: 'split-explorer-device', SET_UP_KEY: 'split-explorer-set-up', SCOPE_KEY: 'split-explorer-scope',
  SPLIT_OFF_KEY: 'split-explorer-off', LEGACY_RECORDS_KEY: 'split-explorer-records', REVEALS_KEY: 'split-explorer-reveals',
  UNIFIED_KEY: 'split-explorer-unified', AGENT_FOLD_KEY: 'split-explorer-agent-folded', AGENT_HEIGHT_KEY: 'split-explorer-agent-height',
  FOLDED_ROW_HEIGHT: 36, HISTORY_VERSION: 1, HISTORY_PAGE: 50, HISTORY_SKELETON_ROWS: 5, RECENT_CHANGES: 5,
  HISTORY_KEEP_MONTHS: 3, PENDING_TIMEOUT: 10e3, HOVER_OPEN_MS: 600, RELIST_MS: 120, YIELD_MS: 12,
  BULK_CONCURRENCY: 8, PATH_SUGGESTION_LIMIT: 30, PLUGIN_ID: 'orbit-split-explorer',
  ICONS: { [AGENT]: 'bot', [HUMAN]: 'user' },
  CORE_MENU_SOURCES: Object.freeze(['file-explorer-context-menu', 'more-options', 'tab-header', 'link-context-menu']),
  EXPLORER_METHODS: ['getSortedFolderItems', 'onFileOpen', 'revealActiveFile', 'revealInFolder', 'afterCreate'],
  ADAPTER_METHODS: ['reconcileDeletion', 'reconcileFileInternal', 'reconcileInternalFile', 'queue', 'getRealPath', 'getFullPath'],
  UNDOABLE: new Set(['move', 'drop', 'create', 'fold', 'rules', 'share', 'resolve', 'restore']),
  SORT_ORDERS: ['alphabetical', 'alphabeticalReverse', 'byModifiedTime', 'byModifiedTimeReverse', 'byCreatedTime', 'byCreatedTimeReverse'],
  VAULT_EVENTS: new Set(['create', 'delete', 'rename', 'modify']),
  DATED_NAME: /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_-])/,
  NEVER_SHOWN: new Set(['.git', '.ds_store', 'thumbs.db']),
  CONFLICT_MARKER: /^(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/,
  VAULT_RULES_HEADER: '# Orbit Split View: Agent rules for this vault, written as in .gitignore',
  KIND_LINE: /^(record|audit):\s*(.*)$/i,
  LAYOUTS: Object.freeze(['panes', 'lists']),
  TAG_KINDS: Object.freeze([['orbit/log', 'record'], ['orbit/agent', 'audit']]),
  TYPE_KINDS: Object.freeze([['Log', 'record'], ['Changelog', 'record'], ['Research', 'audit'], ['Summary', 'audit'], ...['Guide', 'Plan', 'Design', 'Meeting', 'Report', 'Content', 'Board', 'Note', 'State'].map((t) => [t, 'none'])]),
  DEFAULT_TYPES: Object.freeze({ record: 'Log', audit: 'Research' }),
  PULL_SUPPRESS_MS: 2500,
  scheduleTimeout, cancelTimeout, yieldToFrame, runBounded, createDetachedDiv,
};
