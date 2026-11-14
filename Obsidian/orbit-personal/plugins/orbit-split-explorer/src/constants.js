'use strict';

const AGENT = 'agent';
const HUMAN = 'human';
const SECTIONS = [AGENT, HUMAN];
const BIT = { [AGENT]: 1, [HUMAN]: 2 };
const ICONS = { [AGENT]: 'bot', [HUMAN]: 'user' };
// Orbit's folder at the vault root, spelled exactly so: always listed in Agent. Its marker store.json, whose `store` is
// "orbit-personal", says that Orbit keeps its records there, and then the history goes there too.
const STORE_ROOT = 'Orbit';
const STORE_MARKER = `${STORE_ROOT}/store.json`;
const STORE_ID = 'orbit-personal';
const isStoreRoot = (path) => path === STORE_ROOT;

const CORE_VIEW = 'file-explorer';
const AGENT_VIEW = 'split-explorer-agent';
const MIDDLE_VIEW = 'split-explorer-middle';    // the middle pane of the Panes layout: a second Files view
const PANE_SIZES = Object.freeze({ upper: 35, middle: 40, agent: 25 }); // first heights of the three panes, in percent
const SORT_ORDERS = ['alphabetical', 'alphabeticalReverse', 'byModifiedTime', 'byModifiedTimeReverse', 'byCreatedTime', 'byCreatedTimeReverse'];
// A name that begins with a date: YYYY-MM-DD, YYYYMMDD or YYYY-MM, then the end, a space, a hyphen or an underscore.
const DATED_NAME = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_-])/;
const SET_UP_KEY = 'split-explorer-set-up';   // per device and vault: the Agent section was opened once
const DEVICE_KEY = 'split-explorer-device';   // per device and vault: this device's ID in the history
const VAULT_RULES_FILE = '.split-explorer';    // the vault's own Agent rules, at the vault root
const HISTORY_DIR = '.split-explorer-history'; // the change history: one file per device and month
const HISTORY_VERSION = 1;
const EXPLORER_METHODS = ['getSortedFolderItems', 'onFileOpen', 'revealActiveFile', 'revealInFolder', 'afterCreate'];
const ADAPTER_METHODS = ['reconcileDeletion', 'reconcileFileInternal', 'reconcileInternalFile', 'queue', 'getRealPath', 'getFullPath'];
const NEVER_SHOWN = new Set(['.git', '.ds_store', 'thumbs.db']); // names hidden at any depth, whatever the settings say
const TRASH_DIR = '.trash';                    // Obsidian's local trash: like the history, hidden at the vault root
const CONFLICT_MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/;
const PENDING_TIMEOUT = 10e3;                // how long a note's new section waits for its property to be read back
const REVIEW_MENU = 'split-explorer-review';   // the file menu of a row in a 待审阅 list
const MENU_SOURCES = new Set(['file-explorer-context-menu', 'more-options', 'tab-header', REVIEW_MENU]);
const UNDOABLE = new Set(['move', 'create', 'rules', 'share', 'resolve', 'restore', 'drop', 'fold']);
const FS_KINDS = new Set(['path', 'mkdir', 'rmdir']);  // history changes that move items or add and remove folders
const PATH_TIMEOUT = 10e3;                   // how long a move waits for the vault to report the new path
// In Orbit's folder, the history lives in Orbit/data/explorer/<YYYY-MM>/<device>.jsonl.
const HISTORY_PLACE = 'data/explorer';
const HISTORY_KEEP_MONTHS = 24;               // each device removes its own month files older than this at startup
const PLUGIN_ID = 'orbit-split-explorer';
const RECORD_PLUGIN = 'orbit-personal';      // Orbit Personal, the record service: the interface language and review steps
const RECENT_CHANGES = 5;                    // changes listed in the settings
const HISTORY_PAGE = 50;                     // changes listed at a time in the history window
const VAULT_RULES_HEADER = '# Orbit Split View: Agent rules for this vault, written as in .gitignore';
const KIND_LINE = /^(record|audit):\s*(.*)$/i; // a line that marks what its pattern matches as records or audits
const KINDS = Object.freeze(['record', 'audit']);
const KIND_ICONS = Object.freeze({ record: 'history', audit: 'scan-search' });
const REVIEW_ICON = 'inbox';                   // the switch that lists the pages waiting for review
const REVIEW_MS = 150;                         // review changes are drawn together, this long after the first one
const REVIEW_PAGE = 30;                        // rows a 待审阅 list draws at a time
// The steps a row of a 待审阅 list offers: the state each one sets and its icon.
const REVIEW_STEPS = Object.freeze([['approved', 'check'], ['changes-requested', 'pencil-line']]);
const FOLDED_ROW_HEIGHT = 36;                    // the folded Agent pane's height when its row cannot be measured yet
const AGENT_FOLD_KEY = 'split-explorer-agent-folded'; // per device and vault: the Agent pane is folded to its row
const AGENT_HEIGHT_KEY = 'split-explorer-agent-height'; // per device and vault: the Agent tab group's dimension before folding
const AGENT_DIMENSION = PANE_SIZES.agent;       // the dimension a folded Agent pane keeps when none was remembered
const REVEALS_KEY = 'split-explorer-reveals';  // per device and vault: folders that show their records or audits
const SCOPE_KEY = 'split-explorer-scopes';     // per device and vault: the folder each pane shows
const SPLIT_OFF_KEY = 'split-explorer-split-off'; // per device and vault: the split was turned off in Panes
const LAYOUTS = ['panes', 'lists'];
const UNIFIED_KEY = 'split-explorer-unified';   // per device and vault: the left sidebar shows one classic tree of every folder
// Front matter tags that name logs (kind 'record') and agent documents (kind 'audit'). Tags win; `record:` and `audit:` lines
// stay the fallback for untagged pages and whole folders. A child tag (orbit/log/weekly) counts as its parent.
const TAG_KINDS = Object.freeze([['orbit/log', 'record'], ['orbit/agent', 'audit']]);
const RELIST_MS = 120;                         // property and tag changes are listed again once they stop for this long
const HOVER_OPEN_MS = 700;                     // a closed folder under a drag opens after this long, as in Files
const SLOW_MS = 100;                           // operations at least this slow are reported to Orbit's diagnostics
const YIELD_MS = 12;                           // long loops give the window back after this long
const VAULT_EVENTS = new Set(['create', 'delete', 'rename', 'modify']);   // the vault events after which Files sorts again

module.exports = {
  AGENT,
  HUMAN,
  SECTIONS,
  BIT,
  ICONS,
  STORE_ROOT,
  STORE_MARKER,
  STORE_ID,
  isStoreRoot,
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
  EXPLORER_METHODS,
  ADAPTER_METHODS,
  NEVER_SHOWN,
  TRASH_DIR,
  CONFLICT_MARKER,
  PENDING_TIMEOUT,
  REVIEW_MENU,
  MENU_SOURCES,
  UNDOABLE,
  FS_KINDS,
  PATH_TIMEOUT,
  HISTORY_PLACE,
  HISTORY_KEEP_MONTHS,
  PLUGIN_ID,
  RECORD_PLUGIN,
  RECENT_CHANGES,
  HISTORY_PAGE,
  VAULT_RULES_HEADER,
  KIND_LINE,
  KINDS,
  KIND_ICONS,
  REVIEW_ICON,
  REVIEW_MS,
  REVIEW_PAGE,
  REVIEW_STEPS,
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
  VAULT_EVENTS,
};
