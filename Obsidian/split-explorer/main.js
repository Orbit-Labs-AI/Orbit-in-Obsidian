'use strict';

/*
 * Orbit Split View (Orbit Labs, plugin id orbit-split-explorer) — shows the file explorer as two
 * sections, Agent and Human, and switches between top-level folders.
 *
 * By default (the layout "Panes") the left sidebar stacks three file explorers: Files (the upper pane) and a
 * second Files view (the middle pane), each with its own top-level Human folders as icons in one row above its
 * list, and a third for the Agent section. A folder chosen in a pane is listed as that pane's root. The older
 * layout "Two lists" keeps Files for Human and one more view for Agent. Either way the vault's real folders are
 * shown: each section lists only the files that belong to it, with the folders needed to reach them, so no
 * "Agent" or "Human" folders are ever created.
 *
 * A note belongs to the section its property names (`workspace: agent` or `human` by
 * default). Other files and folders follow Agent rules, patterns in the style of
 * .gitignore: first the vault's own rules in `.split-explorer` at the vault root, which
 * travel with the vault, then this device's rules in the plugin settings. Anything without
 * a property or rule of its own follows its folder. Everything else is Human. Dragging
 * items from one list to the other changes their section; dragging within a list still
 * moves files between folders. Moving a folder or another file that is not a note writes a
 * rule line, to `.split-explorer` by default so that Git shares it.
 *
 * Logs (iteration records, change logs, agent completion logs; kind `record`) and agent documents
 * (agent research, audits and analyses; kind `audit`) keep their section and their folder, but the
 * lists leave them out: a note's front matter tag `orbit/log` or `orbit/agent` names them first, and
 * rule lines `record: <pattern>` and `audit: <pattern>` name untagged pages and whole folders. Two
 * buttons in each pane's row (Logs, Agent docs) show them in place, per pane and per folder. A third,
 * 待审阅 (To review), lists in place of the pane's tree only the pages that wait for the member's
 * review, as Orbit Identity's review service and Orbit Board's Reviews tab decide it.
 *
 * A switch in the left sidebar's top tab row turns the three panes into one classic tree of every
 * top-level folder (the unified view, per device, by CSS classes only), where items move freely
 * across top-level folders. Only the team's maintainers (<Tools>/obsidian/sync.json) create, rename,
 * move or delete top-level folders, or put items at the vault root, through the lists.
 *
 * Every change made through the plugin is recorded in the history, one JSON Lines file per
 * random device ID and month to reduce Git conflicts: in the Orbit collaboration store
 * (`<store>/log/explorer/`) when the vault has one in layout 2, else in `.split-explorer-history/`.
 * Each device keeps its own files for three months. Any device can undo a supported recorded
 * change, go back to before it, or restore a split that was saved.
 *
 * Obsidian has no public API for filtering the file explorer. The plugin wraps five
 * methods of the core explorer view (getSortedFolderItems, onFileOpen, revealActiveFile,
 * revealInFolder, afterCreate), checked against Obsidian 1.14.4, and stays off when they
 * are missing; a sixth, createAbstractFile, is wrapped when present so that a pane's
 * New note and New folder create in the folder chosen there, and each list's tree.setFocusedItem
 * (the keyboard's choice) and tree.setSearchFilter, so that its filter box also finds records and
 * audits. The file manager's getNewFileParent, createNewFile and createNewFolder are wrapped so
 * that Obsidian's own commands and other plugins create in the focused pane. In the Two lists
 * layout, closing the Agent section turns the split off: Files then lists everything again. A
 * folder chosen in a pane becomes the list's root because getSortedFolderItems returns its
 * items for the vault root (Obsidian 1.15.0 re-parents them there) and nothing for the folder.
 * Obsidian also leaves files and folders whose names start with a dot out of the vault. The plugin wraps the file system adapter's reconcileDeletion so that
 * they are indexed like any other file: all of them by default, listed in the Agent
 * section unless a property or rule places them, or only those the settings choose.
 * `.git`, Obsidian's configuration folder and trash, the history, `.DS_Store` and
 * `Thumbs.db` never are.
 *
 * Plain CommonJS with no build step: this file is the source.
 */

const {
  AbstractInputSuggest, FileSystemAdapter, FuzzySuggestModal, ItemView, Keymap, Menu, Modal, Notice, Plugin, PluginSettingTab,
  Setting, SettingGroup, TFile, TFolder, debounce, moment, normalizePath, setIcon, setTooltip,
} = require('obsidian');

const AGENT = 'agent';
const HUMAN = 'human';
const SECTIONS = [AGENT, HUMAN];
const BIT = { [AGENT]: 1, [HUMAN]: 2 };
const ICONS = { [AGENT]: 'bot', [HUMAN]: 'user' };
// The Orbit collaboration store's roots (before and after Orbit Collab 0.0.6 moved it, and as Collaboration after TeamHub's
// 2026-11-09 restructure): always listed in Agent. Compared without regard to case, so either spelling on disk counts.
const STORE_ROOTS = Object.freeze(['agent/collaboration', 'collaboration']);
const isStoreRoot = (path) => STORE_ROOTS.includes(String(path).toLowerCase());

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
const GIT_ATTRIBUTES = '.gitattributes';
const UNION_LINE = `${VAULT_RULES_FILE} merge=union`;
const GIT_PLUGIN = 'obsidian-git';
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
// With the suite's store in layout 2, the history lives in <store>/log/explorer/<YYYY-MM>/<device>.jsonl.
const HISTORY_PLACE = 'log/explorer';
const HISTORY_KEEP_MONTHS = 3;               // each device removes its own month files older than this at startup
const HISTORY_MOVED_KEY = 'split-explorer-history-moved'; // per device and vault: the old place got this device's `moved` entry
const HISTORY_MOVE_BUILD = '0.0.9+2026.11.11-dev.5';     // the first suite build that reads the history in the store
const PLUGIN_ID = 'orbit-split-explorer';
const IDENTITY_PLUGIN = 'orbit-identity';    // Orbit Identity: the suite's language and the member's GitHub login
const SYNC_PLUGIN = 'orbit-sync';            // Orbit Sync: applies the team's plugin settings on every device
const DEVICE_KEYS = ['author', 'history'];   // settings that stay on each device when the team shares the rest
const RECENT_CHANGES = 5;                    // changes listed in the settings
const HISTORY_PAGE = 50;                     // changes listed at a time in the history window
const VAULT_RULES_HEADER = '# Orbit Split View: Agent rules for this vault, written as in .gitignore';
const KIND_LINE = /^(record|audit):\s*(.*)$/i; // a line that marks what its pattern matches as records or audits
const KINDS = Object.freeze(['record', 'audit']);
const KIND_ICONS = Object.freeze({ record: 'history', audit: 'scan-search' });
const REVIEW_ICON = 'inbox';                   // the switch that lists the pages waiting for the member's review
const REVIEW_MS = 150;                         // review changes are looked at together, this long after the first one
const REVIEW_PAGE = 30;                        // rows a 待审阅 list draws at a time
const ACCESS_NOTICE_MS = 5e3;                  // the same "only a reminder" notice is not repeated within this time
const PROJECTS_PLUGIN = 'orbit-projects';      // Orbit Projects: a folder bound to a project opens its workspace
const LEGACY_RECORDS_KEY = 'split-explorer-records'; // the folders that listed their records in 0.1.0 development builds
const FOLDED_ROW_HEIGHT = 36;                    // the folded Agent pane's height when its row cannot be measured yet
const AGENT_FOLD_KEY = 'split-explorer-agent-folded'; // per device and vault: the Agent pane is folded to its row
const AGENT_HEIGHT_KEY = 'split-explorer-agent-height'; // per device and vault: the Agent tab group's dimension before folding
const AGENT_DIMENSION = PANE_SIZES.agent;       // the dimension a folded Agent pane keeps when none was remembered
const REVEALS_KEY = 'split-explorer-reveals';  // per device and vault: folders that show their records or audits
const SCOPE_KEY = 'split-explorer-scopes';     // per device and vault: the folder each pane shows
const SPLIT_OFF_KEY = 'split-explorer-split-off'; // per device and vault: the split was turned off in Panes
const LAYOUTS = ['panes', 'lists'];
const MEMBER_MARKER = 'orbit-member-folder.json'; // Orbit Collab's member-folder binding: { schema, login, token, kind }
const UNIFIED_KEY = 'split-explorer-unified';   // per device and vault: the left sidebar shows one classic tree of every folder
// Front matter tags that name logs (kind 'record') and agent documents (kind 'audit'). Tags win; `record:` and `audit:` lines
// stay the fallback for untagged pages and whole folders. A child tag (orbit/log/weekly) counts as its parent.
const TAG_KINDS = Object.freeze([['orbit/log', 'record'], ['orbit/agent', 'audit']]);
const RELIST_MS = 120;                         // property and tag changes are listed again once they stop for this long
const HOVER_OPEN_MS = 700;                     // a closed folder under a drag opens after this long, as in Files
const TOOLS_FOLDER = 'tools';                  // <Tools>/obsidian/sync.json names the maintainers; either spelling on disk
const TEAM_CONFIG = Object.freeze(['obsidian', 'sync.json']);
const PROTECTION_FILE = 'protection.json';      // <Tools>/obsidian/protection.json: the paths only maintainers change
const DEFAULT_MAINTAINERS = Object.freeze(['yhyfhgs']);   // Orbit Sync's default when sync.json names none
const SLOW_MS = 100;                           // operations at least this slow are reported to the suite's diagnostics
const YIELD_MS = 12;                           // long loops give the window back after this long
const VAULT_EVENTS = new Set(['create', 'delete', 'rename', 'modify']);   // the vault events after which Files sorts again

/* ---------- Settings ---------- */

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
  author: '',                                // the name shown next to this device's changes
  archive: 'Archive',                        // the archive folder: drops into it keep each item's folder path
  layout: 'panes',                           // 'panes': three panes with their own folder icons; 'lists': two lists
  switcher: '',                              // the panes' folders: `folder = icon` lines, a blank line between groups
  memberRoot: '团队',                         // the folder whose view opens the member's own folders
  newestFirst: true,                         // names that begin with a date are listed newest first
  hiddenExtensions: Object.freeze([]),       // file extensions, without the dot, that no list shows
});
const POSITIONS = ['below', 'above'];
const MOVE_TARGETS = ['vault', 'device'];
const VAULT_EXAMPLES = [2, 6, 4, 1, 8, 9, 10];     // the patterns shown as examples for the vault's rules
const DEVICE_EXAMPLES = [0, 5, 3, 7];          // and for this device's
// The panes' examples: the Orbit Labs vault today and as planned.
const SWITCHER_EXAMPLES = [
  ['团队 = users\n知识库 = library\n指南 = compass\n\n项目 = folder-kanban', 'Orbit Labs today · 今天的 Orbit Labs'],
  ['公司 = building-2\n团队 = users\n知识与指南 = library\n\n产品与研发 = code\n市场与增长 = trending-up\n商务与销售 = handshake\n品牌与设计 = palette\n其他职能 = briefcase', 'Orbit Labs as planned · 规划中的 Orbit Labs'],
];

// Keeps known keys only, with values of the right type. Rule lines are trimmed and blank ones dropped.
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
  if (typeof saved?.author === 'string') settings.author = saved.author.trim().slice(0, 100);
  if (typeof saved?.archive === 'string') {
    const archive = saved.archive.trim().replace(/^\/+|\/+$/g, '');
    if (!archive || (safeVaultPath(archive) && !isHiddenPath(archive))) settings.archive = archive;
  }
  if (LAYOUTS.includes(saved?.layout)) settings.layout = saved.layout;
  else if (saved?.layout === 'switch') settings.layout = 'panes';   // the single list of the first 0.1.0 builds
  if (typeof saved?.newestFirst === 'boolean') settings.newestFirst = saved.newestFirst;
  if (Array.isArray(saved?.hiddenExtensions)) settings.hiddenExtensions = parseExtensions(saved.hiddenExtensions.filter((item) => typeof item === 'string').join(' '));
  if (typeof saved?.switcher === 'string') settings.switcher = saved.switcher.replace(/\r\n/g, '\n').replace(/\s+$/, '').slice(0, 4000);
  if (typeof saved?.memberRoot === 'string') {
    const root = saved.memberRoot.trim().replace(/^\/+|\/+$/g, '');
    if (!root || (safeVaultPath(root) && !root.includes('/'))) settings.memberRoot = root;
  }
  return settings;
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

/* ---------- Strings ---------- */

const STRINGS = {
  en: {
    language: 'Language', languageDesc: 'Interface language. Restart to update command names.',
    languageChoice: { zh: 'Simplified Chinese', en: 'English', auto: 'Follow Obsidian' },
    section: { [AGENT]: 'Agent', [HUMAN]: 'Human' },
    moveTo: { [AGENT]: 'Move to Agent section', [HUMAN]: 'Move to Human section' },
    moveManyTo: {
      [AGENT]: (n) => `Move ${n} ${n === 1 ? 'item' : 'items'} to Agent section`,
      [HUMAN]: (n) => `Move ${n} ${n === 1 ? 'item' : 'items'} to Human section`,
    },
    moveActive: { [AGENT]: 'Move current file to Agent section', [HUMAN]: 'Move current file to Human section' },
    showAgent: 'Show Agent section',
    undoLast: 'Undo the last section change',
    showHistory: 'Show the history of section changes',
    saveSplit: 'Save the current split',
    modeCommand: { record: 'Show logs', audit: 'Show agent docs' },
    modeButton: { record: 'Logs', audit: 'Agent docs' },
    showHere: { record: 'Show the logs here', audit: 'Show the agent docs here' },
    hideHere: { record: 'Fold the logs here away', audit: 'Fold the agent docs here away' },
    markMenu: { record: 'Set as log', audit: 'Set as agent doc' },
    markManyMenu: {
      record: (n) => `Set ${n} ${n === 1 ? 'item' : 'items'} as logs`,
      audit: (n) => `Set ${n} ${n === 1 ? 'item' : 'items'} as agent docs`,
    },
    unmarkMenu: { record: 'No longer a log', audit: 'No longer an agent doc' },
    unmarkManyMenu: {
      record: (n) => `${n} ${n === 1 ? 'item is' : 'items are'} no longer logs`,
      audit: (n) => `${n} ${n === 1 ? 'item is' : 'items are'} no longer agent docs`,
    },
    dropInto: (folder) => `Move into ${folder}`,
    viewSwitch: { unified: 'Unified view', split: 'Split view' },
    viewSwitchCommand: 'Switch between the split view and the unified view',
    moveToMenu: 'Move to…',
    moveManyToMenu: (n) => `Move ${n} ${n === 1 ? 'item' : 'items'} to…`,
    moveToCommand: 'Move the current file to…',
    movePlaceholder: 'Choose the folder to move into…',
    moveRootName: 'Vault root',
    topOnly: (who) => `Top-level folders are managed by the maintainers; please contact ${who}`,
    protectedOnly: (who) => `This place is managed by the maintainers; please contact ${who}`,
    dropSelf: 'A folder cannot move into itself or into a folder inside it',
    dropHere: 'Already here',
    dropOnFolder: 'Drop onto a folder',
    paneMiddle: 'Folders',
    agentFold: { fold: 'Fold the Agent pane', unfold: 'Unfold the Agent pane' },
    actionNew: 'New note (right-click: new folder)',
    actionNewNote: 'New note',
    actionNewFolder: 'New folder',
    actionMore: 'More',
    newNoteHere: 'New note here',
    newFolderHere: 'New folder here',
    createPlaceholder: 'Choose the folder to create in…',
    reviewButton: (n) => (n ? `To review: ${n} ${n === 1 ? 'page waits' : 'pages wait'} for you` : 'To review: no page waits for you'),
    reviewCommand: 'Show the pages waiting for my review',
    reviewList: 'Pages waiting for your review',
    reviewEmpty: 'No page waits for your review.',
    reviewBack: 'Back to the files',
    reviewChanges: 'Changes requested',
    reviewRound: (n) => `Round ${n}`,
    accessOnly: (who) => `${who} ${who.includes(',') ? 'are' : 'is'} in charge here; please contact ${who}`,
    accessNotice: (who) => `${who} ${who.includes(',') ? 'are' : 'is'} in charge here. The team's permissions only remind for now.`,
    ownersTip: (who, duty) => `Owners: ${who}${duty ? ` · ${duty}` : ''}`,
    ownersFrom: (who, folder) => `${who} (inherited from ${folder})`,
    ownersSeparator: '; ',
    accessMenu: 'Owners and permissions…',
    projectMenu: 'Open the project workspace',
    sortOrder: {
      alphabetical: 'File name (A to Z)', alphabeticalReverse: 'File name (Z to A)',
      byModifiedTime: 'Modified time (new to old)', byModifiedTimeReverse: 'Modified time (old to new)',
      byCreatedTime: 'Created time (new to old)', byCreatedTimeReverse: 'Created time (old to new)',
    },
    collapseAll: 'Collapse all',
    expandAll: 'Expand all',
    autoReveal: 'Auto-reveal current file',
    emptySwitch: (property) => `Nothing here yet. Right-click files or folders and choose “Move to Agent section”, drop them here, or give a note the property ${property}: agent.`,
    empty: (property) => `Nothing here yet. Drop files or folders from the Human list on the Agent label, right-click one and choose “Move to Agent section”, or give a note the property ${property}: agent. Dropping them on a folder in this list moves them into that folder; dropping them on the empty area only changes their section.`,
    archiveMenu: 'Archive (keep the folder path)',
    archiveSuffix: 'archived',
    vaultRoot: 'the vault root',
    dropped: (n, folder) => `Moved ${n} ${n === 1 ? 'item' : 'items'} into ${folder}.`,
    archivedDone: (n) => `Archived ${n} ${n === 1 ? 'item' : 'items'}, each under its original folder path in the archive.`,
    notMoved: (list) => `Not moved, because an item with that name is already there or the target is inside it: ${list}`,
    keptFolders: (list) => `These folders stay, because they still hold files that Obsidian does not list: ${list}`,
    moveFailed: (path) => `Orbit Split View couldn't move ${path}. The moves before it are in the history and can be undone.`,
    sectionFailed: "Orbit Split View couldn't change the section of the dropped items. Nothing was moved on disk.",
    sectionOnly: (n, section) => `Moved ${n} ${n === 1 ? 'item' : 'items'} to the ${section} section; ${n === 1 ? 'it stays' : 'they stay'} where ${n === 1 ? 'it is' : 'they are'} on disk.`,
    undoRefused: (list) => `Nothing was undone: ${list} changed since (moved, renamed, deleted or replaced), so moving the items back could overwrite or lose something.`,
    writeFailed: (path) => `Orbit Split View couldn't update the properties of ${path}. Check that its front matter is valid YAML.`,
    unsupported: 'Orbit Split View could not find the file explorer methods it needs in this version of Obsidian, so it stays off and Files is unchanged.',
    coreDisabled: 'Turn on the core Files plugin to use the Agent section.',
    vaultWriteFailed: "Orbit Split View couldn't save .split-explorer at the vault root.",
    historyWriteFailed: "Orbit Split View couldn't save its change history. The change may have applied without an undo record; check disk permissions and save a restore point after fixing them.",
    settingsWriteFailed: "Orbit Split View couldn't save this device’s settings. Check disk permissions and try again.",
    historyBlocked: 'This history is unreadable, contains an incomplete or unsupported record, or uses a different note property. Nothing was restored.',
    stalePlan: 'The split changed after the preview. Nothing from this preview was applied; open Restore again to review the current changes.',
    staleDraft: 'This list changed while you were editing. Copy your draft if needed, then discard it to reload the current list before saving.',
    draftHelp: 'Edits apply only when you press Save. Discard draft reloads the current values; Git pulls never overwrite your draft.',
    discard: 'Discard draft',
    conflictNotice: '.split-explorer has a Git merge conflict. Until it is resolved, Orbit Split View uses the lines from both sides; see Settings → Orbit Split View.',
    nothingToUndo: 'This device has no section change left to undo.',
    undid: (summary) => `Undid: ${summary}`,
    alreadyThere: 'Nothing to change: the split is already like that.',
    restored: 'Restored the split. The restore is in the history, so it can be undone too.',
    skipped: (list) => `Left as they are, because they were renamed, deleted or changed since: ${list}`,
    savedSplit: 'Saved the current split in the history.',
    historyOff: 'The change history is off. Turn it on in Settings → Orbit Split View.',
    intro: 'Orbit Split View splits Files into Human and Agent, without moving anything on disk, and switches between top-level folders. A note’s property or an Agent rule decides where an item is listed.',
    statusOn: (place) => `The split is on: the Agent section is ${place} Files.`,
    statusSwitch: 'The split is on: three panes, upper and middle for the top-level Human folders and lower for Agent.',
    statusOff: 'The split is off: Files lists every file.',
    statAgent: 'files in Agent',
    statHuman: 'files in Human',
    statRecords: 'logs',
    statAudits: 'agent docs',
    statHidden: 'hidden items shown',
    place: { below: 'below', above: 'above' },
    groupCore: 'Core features',
    split: 'Split the file explorer',
    splitDesc: 'On: Files shows Human and Agent apart; off: Files lists every file again, as it does without the plugin.',
    layout: 'Layout',
    layoutDesc: 'Panes: three panes in the sidebar, upper and middle with their own top-level folder icons and lower for Agent, each with one row of icons and actions. Two lists: Human in Files and Agent in a list of its own.',
    layoutChoice: { panes: 'Panes', lists: 'Two lists' },
    groupSwitch: 'Panes',
    switcher: 'Folders of the panes',
    switcherDesc: 'One top-level folder per line, as folder = icon, with a Lucide icon name; a blank line starts the next group. The first group is the upper pane’s, the others the middle pane’s. Folders that do not exist are skipped; top-level Human folders not named here follow in the middle pane with the icon folder. Empty: every top-level Human folder in the upper pane. Click an icon to list that folder in its pane, click it again for all of the pane’s folders.',
    switcherExamples: [
      ['团队 = users', 'The folder 团队 with the Lucide icon users'],
      ['(blank line)', 'Ends the upper pane’s group; what follows is in the middle pane'],
      ['知识库', 'Without an icon: the icon folder'],
    ],
    hiddenExtensions: 'Hidden file types',
    hiddenExtensionsDesc: 'File extensions, without the dot and separated by spaces or commas, that no list shows, such as json. Search, the quick switcher and links still find these files. Empty: every file type Obsidian lists is shown.',
    newestFirst: 'Newest first',
    newestFirstDesc: 'On: among folders, and among files, names that begin with a date (2026-11-07, 20261107 or 2026-11, then a space or hyphen and more) are listed newest first; other names keep Obsidian’s order. Off: Obsidian’s order.',
    memberRoot: 'Member root',
    memberRootDesc: 'Choosing this top-level folder in its pane opens your own folders, as Orbit Identity knows you (folders bound to your GitHub login by Orbit Collab, or named “alias (@login)”), and closes the other members’. Empty: nothing opens.',
    showHidden: 'Show hidden items',
    showHiddenDesc: 'On: every folder and file whose name starts with a dot, such as .claude, is listed in the section chosen here; off: only the hidden items you choose under Hidden items are.',
    hiddenSectionChoice: { [AGENT]: 'In Agent', [HUMAN]: 'In Human' },
    position: 'Agent section position',
    positionDesc: 'Two lists only. Puts the Agent section below or above Files; an open Agent section moves at once.',
    positionChoice: { below: 'Below Files', above: 'Above Files' },
    labels: 'Section labels',
    labelsDesc: 'Two lists only. On: “Human” and “Agent” labels sit above the two lists, and items dropped on a label move to that section without moving on disk; off: the lists have no labels.',
    groupClassify: 'Classification',
    classifyIntro: 'Where an item is listed, in this order: a note’s property; the Agent rules, where the last matching line wins and a line starting with ! sends a match to Human; for a hidden item shown by default, the section chosen under Show hidden items; then its folder. Everything else is Human. Logs, such as iteration records and change logs, and agent docs, such as agent research, audits and analyses, keep their section and folder: a note’s front matter tag orbit/log or orbit/agent names them first, and lines record: <pattern> and audit: <pattern> name untagged pages and whole folders. The lists leave them out, the Logs and Agent docs buttons above the list show them in place, and a folder’s menu shows just its own. When both kinds of line match an item, the later line wins.',
    defaultIs: 'Default: ',
    defaultEmpty: 'empty',
    defaultNoFile: 'empty, and no .split-explorer file',
    examples: 'Examples',
    property: 'Property',
    propertyDesc: (property) => `A note with ${property}: agent is listed in Agent, ${property}: human in Human. Moving a note sets this property, or removes it when the note’s folder already puts it there. Changing the property name does not migrate existing notes; use the same name on each device.`,
    propertyExamples: (property) => [
      [`${property}: agent`, 'Listed in Agent, wherever its folder is'],
      [`${property}: human`, 'Listed in Human, even inside a folder that is in Agent'],
      [`${property.charAt(0).toUpperCase()}${property.slice(1)}: Agent`, 'The same as agent: names and values ignore case'],
    ],
    patterns: [
      ['AGENTS.md', 'Every item with this name, at any depth: a pattern without a slash matches names'],
      ['*.prompt.md', 'Every name ending in .prompt.md'],
      ['/00-System', 'This folder at the vault root and everything in it: a slash matches the path from the root'],
      ['Projects/*/Specs', 'Specs one folder below Projects; * stays within one folder'],
      ['Projects/**/Specs', 'Specs at any depth below Projects; ** crosses folders'],
      ['Logs/', 'Only folders named Logs: a trailing slash limits a pattern to folders'],
      ['!/00-System/Templates', 'Sends that folder back to Human'],
      ['# note', 'A comment'],
      ['record: Changelog/', 'Every folder named Changelog holds logs: they keep their section and folder and are listed in the Logs view'],
      ['record: !/Changelog/Overview.md', 'Keeps this note an ordinary item, listed with the others'],
      ['audit: AI Audits/', 'Every folder named AI Audits holds agent docs, listed in the Agent docs view'],
    ],
    moves: 'Save moves in',
    movesDesc: 'Moving a folder or a file that is not a note adds or removes a rule line. In this vault, the line goes into .split-explorer at the vault root, which Git shares with everyone who has the vault. On this device only, it stays in this device’s rules.',
    movesChoice: { vault: 'This vault (.split-explorer)', device: 'This device only' },
    movesExamples: [
      ['/Projects/Specs', 'Moving the folder Projects/Specs to Agent writes this line: in .split-explorer for This vault, in this device’s rules for This device only'],
      ['!/Projects/Specs/Drafts', 'Moving its subfolder Drafts back to Human writes this line in the same place'],
      ['/board.canvas', 'A file that is not a note works the same way; moving it back removes the line'],
    ],
    archive: 'Archive folder',
    archiveDesc: 'Items dropped into this folder or a folder inside it, or archived from their menu, keep their folder path: Projects/App/Notes.md goes to Archive/Projects/App/Notes.md, into folders that are already there or created as needed. A name that is taken gets the date added. Items already in the archive move where they are dropped. Empty: archiving is off.',
    archiveExamples: [
      ['Archive', 'Projects/App goes to Archive/Projects/App; an existing Archive/Projects/App takes its contents'],
      ['Archive', 'Notes.md next to an archived Notes.md becomes Notes (archived 2026-10-23).md'],
    ],
    team: 'Team',
    teamTip: 'The team shares this setting: every member gets the same value.',
    teamIntro: (maintainers) => `Team settings · managed by ${maintainers}. Settings marked Team are the same for every member and can only be changed by them; Orbit Sync applies them on this device. Your name in the history and Keep a change history stay on this device.`,
    teamMaintainer: 'Team settings: the settings marked Team are the same for every member, and as a maintainer your changes reach everyone through Orbit Sync. Your name in the history and Keep a change history stay on this device.',
    languageSuite: (name) => `Follows Orbit Identity: ${name}. Change it in Orbit Identity’s settings.`,
    authorIdentity: (login) => `Changes made here are recorded as ${login}, the GitHub account that Orbit Identity knows on this device. The name below is used only when Orbit Identity is not running.`,
    vaultRules: 'Agent rules for this vault',
    vaultRulesDesc: 'Saved in .split-explorer at the vault root, so they travel with the vault to everyone who has it, for example through Git. Obsidian hides that file, but any editor or agent can open it. Lines starting with record: or audit: name logs and agent docs that have no orbit/log or orbit/agent tag. While this box is empty, no file is created.',
    vaultNone: 'There is no .split-explorer file yet.',
    vaultCount: (n) => `.split-explorer holds ${n} ${n === 1 ? 'rule' : 'rules'}.`,
    conflict: '.split-explorer has a Git merge conflict. Until it is resolved, the lines from both sides apply.',
    resolve: 'Keep both sides',
    rules: 'Agent rules on this device',
    rulesDesc: 'The same patterns, kept in this device’s plugin settings. They apply after this vault’s rules, so a line here wins. Moves are saved here when Save moves in is set to This device only.',
    shareName: 'Share this device’s rules',
    share: 'Move to this vault’s rules',
    shareDesc: (n) => `${n} ${n === 1 ? 'line applies' : 'lines apply'} only on this device. Move them to .split-explorer, and everyone who has the vault sees the same split.`,
    check: 'Check an item',
    checkDesc: 'Type the path of a file or folder to see its section and what decides it.',
    checkPlaceholder: 'Projects/Specs',
    explain: {
      missing: 'There is no file or folder at this path.',
      protected: 'Never shown: Orbit Split View keeps Git data, Obsidian’s settings and trash, its history, .DS_Store and Thumbs.db out of the vault.',
      hiddenOff: 'Hidden: Show hidden items is off on this device, and nothing under Hidden items shows this item.',
      hiddenLine: (line) => `Hidden on this device by the line ${line} under Hidden items.`,
      pending: (section) => `${section}: it is being moved there.`,
      property: (section, property, value) => `${section}: its property ${property}: ${value}.`,
      rule: (section, rule, where, line) => `${section}: the rule ${rule} in ${where}, line ${line}.`,
      folder: (section, folder, rule, where, line) => `${section}, like its folder ${folder}: the rule ${rule} in ${where}, line ${line}.`,
      hidden: (section) => `${section}: hidden items shown by default go to ${section} when no property or rule places them.`,
      hiddenFolder: (section, folder) => `${section}, like its hidden folder ${folder}: hidden items shown by default go to ${section} when no property or rule places them.`,
      listed: (section, item) => `${section}: a line under Hidden items lists ${item}, so it follows its folder instead of the default section of hidden items, and no property or rule places it.`,
      default: 'Human: no property or rule places it or a folder above it.',
      store: (section) => `${section}: the Orbit collaboration suite keeps its shared records in this folder, so it is always listed in ${section}, whatever the rules say.`,
      storeFolder: (section, folder) => `${section}, like its folder ${folder}: the Orbit collaboration suite keeps its shared records there, and that folder is always listed in ${section}.`,
      kind: (kind, rule, where, line) => `It is ${kind === 'audit' ? 'an agent doc' : 'a log'}, listed only in that view: the line ${rule} in ${where}, line ${line}.`,
      kindFolder: (kind, folder, rule, where, line) => `It is ${kind === 'audit' ? 'an agent doc' : 'a log'}, like its folder ${folder}: the line ${rule} in ${where}, line ${line}.`,
      kindTag: (kind, tag) => `It is ${kind === 'audit' ? 'an agent doc' : 'a log'}, listed only in that view: its front matter has the tag ${tag}.`,
      ordinary: (rule, where, line) => `It is an ordinary item: the line ${rule} in ${where}, line ${line}.`,
      ordinaryFolder: (folder, rule, where, line) => `It is an ordinary item, like its folder ${folder}: the line ${rule} in ${where}, line ${line}.`,
      kindOnly: 'It holds only logs or agent docs, so it is listed only in their views.',
    },
    where: { vault: 'this vault’s rules', device: 'this device’s rules' },
    groupHidden: 'Hidden items',
    hiddenIntro: 'Exceptions for this device, on top of Show hidden items. Show in Agent or Show in Human keeps a folder listed in that section even with the switch off, Hidden leaves it out, and Default follows the switch.',
    hiddenProtected: (config) => `Always hidden: .git, ${config}, .trash, .split-explorer-history, .DS_Store and Thumbs.db. They hold Git data, settings, deleted files, this history and system files that other plugins must not index or change.`,
    hiddenNone: 'There are no hidden folders at the vault root.',
    hiddenChoice: { hidden: 'Hidden', [AGENT]: 'Show in Agent', [HUMAN]: 'Show in Human' },
    hiddenDefaultChoice: { [AGENT]: 'Default (Agent)', [HUMAN]: 'Default (Human)', hidden: 'Default (hidden)' },
    hiddenGit: 'Git’s own data. Never shown.',
    hiddenConfig: 'Obsidian’s settings folder. Never shown.',
    hiddenHistory: 'Orbit Split View’s change history. Never shown.',
    hiddenTrash: 'Obsidian’s trash for deleted files. Never shown.',
    hiddenList: 'Hidden item patterns',
    hiddenListDesc: 'One name or path per line, written like the Agent rules. A line starting with ! hides what it matches inside hidden items, with everything in it. A line without ! shows matches even with Show hidden items off; an item listed this way is placed by its rules and folder, as in earlier versions, not by the default section. The choices above add lines here.',
    hiddenListExamples: [
      ['!.venv', 'Hides every folder named .venv, at any depth'],
      ['!node_modules', 'Hides dependency folders inside hidden folders, such as .pi/node_modules'],
      ['/.github', 'Shows .github even when Show hidden items is off'],
      ['!/Projects/App/.vscode', 'Hides only this one folder'],
    ],
    hiddenNote: 'Notes in shown folders appear in search, the graph and links like any other note. JSON, YAML and other files that Obsidian cannot open are listed only when Files and links → Detect all file extensions is on.',
    hiddenUnsupported: 'This version of Obsidian does not let Orbit Split View show hidden items.',
    groupHistory: 'History',
    history: 'Keep a change history',
    historyDesc: 'On: every move, rules edit, undo and restore is saved in the history, so any device can undo it; off: nothing new is recorded, and undo and restore are unavailable.',
    historyIntro: 'Changes are recorded one file per device and month: in the Orbit collaboration store (log/explorer) when the vault has one, else in .split-explorer-history at the vault root. Git shares them like any other file, so every device can undo a change or restore an earlier split. Each device removes its own files older than three months; saved splits with a name are kept.',
    author: 'Your name in the history',
    authorDesc: (id) => `Shown next to the changes made on this device, for example your GitHub account. Without a name, the history shows this device’s ID, ${id}.`,
    historyOpen: 'Show the history',
    historyOpenDesc: 'Every recorded change, from every device that shares this vault.',
    recent: 'Recent changes',
    recentNone: 'No changes have been recorded yet.',
    saveSplitDesc: 'Saves both rule lists and the property of every note that has one. Notes without it, and notes created later, are left untouched when restoring.',
    save: 'Save',
    show: 'Show',
    groupGit: 'Git',
    gitOn: 'The Git plugin is on. Include .split-explorer, .split-explorer-history/ and the classified notes in Git; ignored files are not synced. Orbit Split View notifies its edit timer but never enables automatic sync or commits, pulls or pushes itself. Check the Git plugin’s sync settings and changed-file list.',
    gitOff: 'The Git plugin is installed but turned off. The files are saved in the vault anyway, for the Git plugin or any other Git tool to commit.',
    gitMissing: 'The Git plugin is not installed. The files are saved in the vault anyway, for any Git tool to commit.',
    union: 'Merge .split-explorer line by line',
    unionDesc: 'When two devices change .split-explorer between syncs, Git reports a merge conflict. With the line .split-explorer merge=union in .gitattributes, Git keeps the lines from both sides instead.',
    unionAdd: 'Add to .gitattributes',
    unionDone: 'The line is in .gitattributes.',
    unionFailed: "Orbit Split View couldn't update .gitattributes.",
    modalTitle: 'History of section changes',
    modalDesc: 'Undo reverts one change. Restore brings back the split as it was before a change, or a split that was saved.',
    historyOffNote: 'The history is off: new changes are not recorded. Enable it to undo or restore, so those changes can be undone too.',
    more: 'Show more',
    undo: 'Undo',
    redo: 'Redo',
    restore: 'Restore…',
    undoTip: 'Revert this change; items changed since are left as they are.',
    redoTip: 'Apply the undone change again.',
    restoreTip: 'Bring back the split as it was before this change, undoing it and every later change.',
    restoreSnapshotTip: 'Bring back this saved split.',
    undone: 'undone',
    thisDevice: 'this device',
    device: (id) => `device ${id}`,
    cancel: 'Cancel',
    confirmTitle: 'Restore the split?',
    confirmBefore: (time) => `This brings back the split as it was before the change of ${time}, undoing it and every later change.`,
    confirmSnapshot: (time, name) => (name ? `This brings back the split “${name}”, saved on ${time}.` : `This brings back the split saved on ${time}.`),
    confirmChanges: 'It changes:',
    confirmVault: 'this vault’s rules (.split-explorer)',
    confirmDevice: 'this device’s rules',
    confirmNotes: (n) => `the property of ${n} ${n === 1 ? 'note' : 'notes'}`,
    confirmPaths: (n) => `the place of ${n} moved ${n === 1 ? 'item' : 'items'} or created folders`,
    confirmSkipped: (n) => `${n} ${n === 1 ? 'item was' : 'items were'} renamed or deleted since and ${n === 1 ? 'stays' : 'stay'} as ${n === 1 ? 'it is' : 'they are'}.`,
    confirmUndo: 'The restore is recorded in the history, so it can be undone.',
    snapshotTitle: 'Save the current split',
    snapshotName: 'Name (optional)',
    snapshotPlaceholder: 'Before reorganizing',
    entry: {
      move: (section, list) => `Moved to ${section}: ${list}`,
      drop: (folder, list) => `Moved into ${folder}: ${list}`,
      archive: (list) => `Archived: ${list}`,
      create: (section, list) => `Created in ${section}: ${list}`,
      fold: (list) => `Set as logs: ${list}`,
      unfold: (list) => `No longer logs: ${list}`,
      audit: (list) => `Set as agent docs: ${list}`,
      unaudit: (list) => `No longer agent docs: ${list}`,
      vaultRules: (added, removed) => `Edited this vault’s rules (+${added} −${removed})`,
      deviceRules: (own, added, removed) => `Edited ${own ? 'this' : 'that'} device’s rules (+${added} −${removed})`,
      share: 'Moved this device’s rules to this vault’s rules',
      resolve: 'Resolved a Git merge conflict in .split-explorer',
      undo: (summary) => (summary ? `Undid: ${summary}` : 'Undid a change'),
      redo: (summary) => (summary ? `Redid: ${summary}` : 'Redid a change'),
      restoreBefore: (time) => (time ? `Restored the split from before ${time}` : 'Restored an earlier split'),
      restoreSnapshot: (name) => (name ? `Restored the saved split “${name}”` : 'Restored a saved split'),
      snapshot: (name) => (name ? `Saved the split “${name}”` : 'Saved the split'),
      first: 'The split before the first recorded change',
      rename: (from, to) => `Renamed ${from} to ${to}`,
      unknown: 'A change from a newer version of Orbit Split View',
    },
    list: (shown, more) => (more ? `${shown.join(', ')} and ${more} more` : shown.join(', ')),
  },
  zh: {
    language: '语言', languageDesc: '界面语言；命令名称将在重启后更新。',
    languageChoice: { zh: '简体中文', en: 'English', auto: '跟随 Obsidian' },
    section: { [AGENT]: '智能体', [HUMAN]: '人工' },
    moveTo: { [AGENT]: '移到智能体区', [HUMAN]: '移到人工区' },
    moveManyTo: { [AGENT]: (n) => `把 ${n} 项移到智能体区`, [HUMAN]: (n) => `把 ${n} 项移到人工区` },
    moveActive: { [AGENT]: '把当前文件移到智能体区', [HUMAN]: '把当前文件移到人工区' },
    showAgent: '显示智能体区',
    undoLast: '撤销最近一次分区更改',
    showHistory: '查看分区更改历史',
    saveSplit: '保存当前分区',
    modeCommand: { record: '显示日志', audit: '显示 Agent 文档' },
    modeButton: { record: '日志', audit: 'Agent 文档' },
    showHere: { record: '显示此处的日志', audit: '显示此处的 Agent 文档' },
    hideHere: { record: '收起此处的日志', audit: '收起此处的 Agent 文档' },
    markMenu: { record: '设为日志', audit: '设为 Agent 文档' },
    markManyMenu: { record: (n) => `把 ${n} 项设为日志`, audit: (n) => `把 ${n} 项设为 Agent 文档` },
    unmarkMenu: { record: '不再设为日志', audit: '不再设为 Agent 文档' },
    unmarkManyMenu: { record: (n) => `${n} 项不再设为日志`, audit: (n) => `${n} 项不再设为 Agent 文档` },
    dropInto: (folder) => `移到 ${folder}`,
    viewSwitch: { unified: '切换为统一视图', split: '切换为分栏视图' },
    viewSwitchCommand: '在分栏视图与统一视图之间切换',
    moveToMenu: '移动到…',
    moveManyToMenu: (n) => `把 ${n} 项移动到…`,
    moveToCommand: '把当前文件移动到…',
    movePlaceholder: '选择要移入的文件夹…',
    moveRootName: '仓库根目录',
    topOnly: (who) => `一级文件夹由维护者管理，请联系 ${who}`,
    protectedOnly: (who) => `这里由维护者管理，请联系 ${who}`,
    dropSelf: '文件夹不能移入自身或其中的文件夹',
    dropHere: '已在此处',
    dropOnFolder: '请拖到一个文件夹上',
    paneMiddle: '文件夹',
    agentFold: { fold: '收起智能体', unfold: '展开智能体' },
    actionNew: '新建笔记（右键：新建文件夹）',
    actionNewNote: '新建笔记',
    actionNewFolder: '新建文件夹',
    actionMore: '更多',
    newNoteHere: '在此新建笔记',
    newFolderHere: '在此新建文件夹',
    createPlaceholder: '选择要在其中新建的文件夹…',
    reviewButton: (n) => (n ? `待审阅：${n} 个页面等你审阅` : '待审阅：没有等你审阅的页面'),
    reviewCommand: '显示待我审阅的页面',
    reviewList: '等你审阅的页面',
    reviewEmpty: '没有等你审阅的页面。',
    reviewBack: '返回文件列表',
    reviewChanges: '需修改',
    reviewRound: (n) => `第 ${n} 轮`,
    accessOnly: (who) => `这里由 ${who} 负责，请联系 ${who}`,
    accessNotice: (who) => `这里由 ${who} 负责（当前仅提示）。`,
    ownersTip: (who, duty) => `负责人：${who}${duty ? ` · ${duty}` : ''}`,
    ownersFrom: (who, folder) => `${who}（继承自 ${folder}）`,
    ownersSeparator: '；',
    accessMenu: '负责人与权限…',
    projectMenu: '打开项目工作区',
    sortOrder: {
      alphabetical: '文件名（A 到 Z）', alphabeticalReverse: '文件名（Z 到 A）',
      byModifiedTime: '修改时间（从新到旧）', byModifiedTimeReverse: '修改时间（从旧到新）',
      byCreatedTime: '创建时间（从新到旧）', byCreatedTimeReverse: '创建时间（从旧到新）',
    },
    collapseAll: '全部折叠',
    expandAll: '全部展开',
    autoReveal: '自动定位当前文件',
    emptySwitch: (property) => `这里还没有内容。右键文件或文件夹选择“移到智能体区”，或把它们拖到这里，也可以给笔记加上属性 ${property}: agent。`,
    empty: (property) => `这里还没有内容。把人工列表中的文件或文件夹拖到“智能体”标签上，或者右键选择“移到智能体区”，也可以给笔记加上属性 ${property}: agent。拖到这个列表中的文件夹上时，项目会移进该文件夹；拖到空白处时只改变分区，不移动位置。`,
    archiveMenu: '归档（保留原目录结构）',
    archiveSuffix: '归档',
    vaultRoot: '仓库根目录',
    dropped: (n, folder) => `已把 ${n} 项移到 ${folder}。`,
    archivedDone: (n) => `已归档 ${n} 项，各自保留原来的目录结构。`,
    notMoved: (list) => `以下项目没有移动，因为目标位置已有同名项目，或目标位于它的内部：${list}`,
    keptFolders: (list) => `以下文件夹保留，因为其中还有 Obsidian 不显示的文件：${list}`,
    moveFailed: (path) => `Orbit Split View 无法移动 ${path}。在它之前完成的移动已记入历史，可以撤销。`,
    sectionFailed: 'Orbit Split View 无法改变拖入项目所在的区，磁盘上没有移动任何内容。',
    sectionOnly: (n, section) => `已把 ${n} 项移到${section}区，磁盘上的位置不变。`,
    undoRefused: (list) => `未撤销任何内容：${list} 此后被移动、重命名、删除或替换过，把项目移回原处可能覆盖或丢失内容。`,
    writeFailed: (path) => `Orbit Split View 无法更新 ${path} 的属性，请检查它的文档属性是否为有效的 YAML。`,
    unsupported: 'Orbit Split View 在当前版本的 Obsidian 中找不到所需的文件列表方法，因此保持关闭，文件列表不受影响。',
    coreDisabled: '请先启用核心插件“文件列表”，才能使用智能体区。',
    vaultWriteFailed: 'Orbit Split View 无法保存仓库根目录的 .split-explorer。',
    historyWriteFailed: 'Orbit Split View 无法保存更改历史。更改可能已生效，但没有撤销记录；请检查磁盘权限，修复后保存恢复点。',
    settingsWriteFailed: 'Orbit Split View 无法保存本设备的设置。请检查磁盘权限后重试。',
    historyBlocked: '历史无法读取、包含不完整或不支持的记录，或使用不同的笔记属性。本次未恢复任何内容。',
    stalePlan: '预览后分区已发生变化。本次预览未应用任何更改；请重新打开“恢复”查看最新变化。',
    staleDraft: '编辑期间列表已变化。如需保留草稿，请先复制，再放弃草稿以载入最新列表后重新保存。',
    draftHelp: '编辑内容仅在按下“保存”后生效。“放弃草稿”载入当前值；Git 拉取不会覆盖草稿。',
    discard: '放弃草稿',
    conflictNotice: '.split-explorer 存在 Git 合并冲突。解决之前，Orbit Split View 同时使用冲突两侧的行；详见“设置 → Orbit Split View”。',
    nothingToUndo: '本设备没有可以撤销的分区更改。',
    undid: (summary) => `已撤销：${summary}`,
    alreadyThere: '无需更改：分区已经是这样。',
    restored: '已恢复分区。这次恢复也记入了历史，同样可以撤销。',
    skipped: (list) => `以下项目自那以后被重命名、删除或修改过，保持不变：${list}`,
    savedSplit: '已把当前分区保存到历史中。',
    historyOff: '更改历史已关闭，请在“设置 → Orbit Split View”中开启。',
    intro: 'Orbit Split View 把文件列表分成人工和智能体两个区，不移动磁盘上的任何文件，并可在一级文件夹之间切换；笔记的属性或智能体规则决定每一项列在哪个区。',
    statusOn: (place) => `分区已开启：智能体区位于文件列表${place}。`,
    statusSwitch: '分区已开启：三个窗格，上栏和中栏放人工区的一级文件夹，下栏是智能体区。',
    statusOff: '分区已关闭：文件列表显示全部文件。',
    statAgent: '智能体区的文件',
    statHuman: '人工区的文件',
    statRecords: '日志',
    statAudits: 'Agent 文档',
    statHidden: '已显示的隐藏项',
    place: { below: '下方', above: '上方' },
    groupCore: '核心功能',
    split: '拆分文件列表',
    splitDesc: '开启：文件列表把人工和智能体分开显示；关闭：文件列表重新显示全部文件，与未使用插件时相同。',
    layout: '布局',
    layoutDesc: '三栏：侧栏中的三个窗格，上栏和中栏各有自己的一级文件夹图标，下栏是智能体区，每栏只有一行图标和操作按钮。两个列表：文件列表显示人工区，智能体区单独成为一个列表。',
    layoutChoice: { panes: '三栏', lists: '两个列表' },
    groupSwitch: '三栏',
    switcher: '各栏的文件夹',
    switcherDesc: '每行一个一级文件夹，写作 文件夹 = 图标，图标为 Lucide 图标名；空行开始下一组。第一组属于上栏，其余各组属于中栏。不存在的文件夹会被跳过；这里没有列出的人工区一级文件夹放在中栏，图标为 folder。留空：所有人工区一级文件夹都在上栏。点击图标在该栏中只列出这个文件夹，再次点击列出该栏的全部文件夹。',
    switcherExamples: [
      ['团队 = users', '文件夹 团队，使用 Lucide 图标 users'],
      ['（空行）', '结束上栏的一组；之后的文件夹属于中栏'],
      ['知识库', '不写图标：使用图标 folder'],
    ],
    hiddenExtensions: '隐藏的文件类型',
    hiddenExtensionsDesc: '不在任何列表中显示的文件扩展名，不带点，用空格或逗号分隔，例如 json。搜索、快速切换和链接仍能找到这些文件。留空：显示 Obsidian 列出的所有文件类型。',
    newestFirst: '新的在前',
    newestFirstDesc: '开启：在文件夹之间、以及文件之间，名称以日期开头的项目（2026-11-07、20261107 或 2026-11，后接空格或连字符和其他文字）按从新到旧排列；其他名称保持 Obsidian 的顺序。关闭：使用 Obsidian 的顺序。',
    memberRoot: '成员根目录',
    memberRootDesc: '在所在的栏中选择这个一级文件夹时，展开 Orbit Identity 识别的你自己的文件夹（Orbit Collab 绑定到你的 GitHub 账号的文件夹，或名为“别名 (@账号)”的文件夹），并收起其他成员的文件夹。留空：不展开任何文件夹。',
    showHidden: '显示隐藏项',
    showHiddenDesc: '开启：名称以点开头的文件夹和文件（例如 .claude）全部列在这里选择的分区；关闭：只显示你在“隐藏项”中选择显示的项目。',
    hiddenSectionChoice: { [AGENT]: '放在智能体区', [HUMAN]: '放在人工区' },
    position: '智能体区的位置',
    positionDesc: '仅用于两个列表。把智能体区放在文件列表下方或上方；修改后，已打开的智能体区会立即移动。',
    positionChoice: { below: '文件列表下方', above: '文件列表上方' },
    labels: '分区标签',
    labelsDesc: '仅用于两个列表。开启：两个列表上方显示“人工”和“智能体”标签，拖到标签上的项目只改到该区，不在磁盘上移动；关闭：列表上方不显示标签。',
    groupClassify: '分区规则',
    classifyIntro: '一项列在哪个区，依次由以下几点决定：笔记的属性；智能体规则，多行匹配时以最后一行为准，以 ! 开头的行把匹配项送回人工区；对默认显示的隐藏项，看“显示隐藏项”中选择的分区；最后跟随所在文件夹。其余都在人工区。迭代记录、更新日志等日志，以及 Agent 生成的调研、审计、分析等 Agent 文档，仍属于原来的区和文件夹：笔记属性中的标签 orbit/log 或 orbit/agent 优先标出它们，没有标签的页面和整个文件夹由 record: <模式> 和 audit: <模式> 这样的行标出。列表不显示它们；列表上方的“日志”和“Agent 文档”按钮把它们显示在原处，文件夹的右键菜单只显示该文件夹中的。两种行都匹配同一项时，以后面的一行为准。',
    defaultIs: '默认值：',
    defaultEmpty: '空',
    defaultNoFile: '空，不创建 .split-explorer 文件',
    examples: '示例',
    property: '属性',
    propertyDesc: (property) => `属性为 ${property}: agent 的笔记列在智能体区，${property}: human 的列在人工区。移动笔记时会写入这个属性；如果笔记所在的文件夹本来就属于目标区，则删除该属性。更改属性名不会迁移已有笔记；各设备应使用相同名称。`,
    propertyExamples: (property) => [
      [`${property}: agent`, '列在智能体区，不论它在哪个文件夹'],
      [`${property}: human`, '列在人工区，即使所在文件夹属于智能体区'],
      [`${property.charAt(0).toUpperCase()}${property.slice(1)}: Agent`, '与 agent 相同：属性名和值都不区分大小写'],
    ],
    patterns: [
      ['AGENTS.md', '任意层级中名为 AGENTS.md 的项：不含斜杠的模式按名称匹配'],
      ['*.prompt.md', '名称以 .prompt.md 结尾的项'],
      ['/00-System', '仓库根目录下的这个文件夹及其全部内容：含斜杠的模式从根目录匹配路径'],
      ['Projects/*/Specs', 'Projects 下一层任意文件夹中的 Specs；* 不跨文件夹'],
      ['Projects/**/Specs', 'Projects 下任意层级的 Specs；** 可跨文件夹'],
      ['Logs/', '只匹配名为 Logs 的文件夹：末尾的斜杠表示只匹配文件夹'],
      ['!/00-System/Templates', '把这个文件夹送回人工区'],
      ['# 说明', '注释'],
      ['record: 迭代记录/', '所有名为 迭代记录 的文件夹中都是日志：它们仍在原来的区和文件夹中，在“日志”视图中列出'],
      ['record: !/迭代记录/总览.md', '让这篇笔记作为普通项目，与其他项目一起列出'],
      ['audit: AI 审计/', '所有名为 AI 审计 的文件夹中都是 Agent 文档，在“Agent 文档”视图中列出'],
    ],
    moves: '移动后保存到',
    movesDesc: '移动文件夹或非笔记文件时，会添加或删除一行规则。选“本仓库”时，这一行写入仓库根目录的 .split-explorer，通过 Git 与所有拥有该仓库的人共享；选“仅本设备”时，它留在本设备的规则中。',
    movesChoice: { vault: '本仓库（.split-explorer）', device: '仅本设备' },
    movesExamples: [
      ['/Projects/Specs', '把文件夹 Projects/Specs 移到智能体区时写入这一行：选“本仓库”写入 .split-explorer，选“仅本设备”写入本设备的规则'],
      ['!/Projects/Specs/Drafts', '把其中的子文件夹 Drafts 移回人工区时，在同一处写入这一行'],
      ['/board.canvas', '非笔记文件同样如此；移回原来的区时删除这一行'],
    ],
    archive: '归档文件夹',
    archiveDesc: '拖进这个文件夹或其中的文件夹、或从右键菜单归档的项目，会保留原来的目录结构：Projects/App/Notes.md 移到 Archive/Projects/App/Notes.md，已有的文件夹直接沿用，缺少的才新建。名称已被占用时加上日期。已在归档中的项目拖到哪里就移到哪里。留空则关闭归档。',
    archiveExamples: [
      ['Archive', 'Projects/App 移到 Archive/Projects/App；已有的 Archive/Projects/App 会接收它的内容'],
      ['Archive', '已归档过 Notes.md 时，新的 Notes.md 变为 Notes (归档 2026-10-23).md'],
    ],
    team: '团队',
    teamTip: '这是团队共享的设置：每位成员的值都相同。',
    teamIntro: (maintainers) => `团队设置 · 由 ${maintainers} 统一管理。标有“团队”的设置对每位成员都相同，只能由维护者修改，Orbit Sync 会把它们应用到本设备。“你在历史中的名字”和“记录更改历史”只属于本设备。`,
    teamMaintainer: '团队设置：标有“团队”的设置对每位成员都相同。你是维护者，你的修改会通过 Orbit Sync 同步给所有人。“你在历史中的名字”和“记录更改历史”只属于本设备。',
    languageSuite: (name) => `跟随 Orbit Identity：${name}。请在 Orbit Identity 的设置中修改。`,
    authorIdentity: (login) => `本设备的更改记为 ${login}，即 Orbit Identity 在本设备上识别的 GitHub 账号。只有 Orbit Identity 未运行时才使用下面的名字。`,
    vaultRules: '本仓库的智能体规则',
    vaultRulesDesc: '保存在仓库根目录的 .split-explorer 中，随仓库一起到达每个拥有它的人，例如通过 Git。Obsidian 会隐藏这个文件，但任何编辑器或智能体都能打开它。以 record: 或 audit: 开头的行标出没有 orbit/log 或 orbit/agent 标签的日志和 Agent 文档。此框为空时不会创建该文件。',
    vaultNone: '还没有 .split-explorer 文件。',
    vaultCount: (n) => `.split-explorer 中有 ${n} 条规则。`,
    conflict: '.split-explorer 存在 Git 合并冲突。解决之前，冲突两侧的行都会生效。',
    resolve: '保留两侧',
    rules: '本设备的智能体规则',
    rulesDesc: '写法相同，保存在本设备的插件设置中，在本仓库的规则之后生效，所以这里的行优先。“移动后保存到”选“仅本设备”时，移动会写在这里。',
    shareName: '共享本设备的规则',
    share: '移入本仓库的规则',
    shareDesc: (n) => `有 ${n} 行规则只在本设备生效。把它们移入 .split-explorer 后，所有拥有该仓库的人都会看到相同的分区。`,
    check: '检查某一项',
    checkDesc: '输入文件或文件夹的路径，查看它在哪个区、由什么决定。',
    checkPlaceholder: 'Projects/Specs',
    explain: {
      missing: '这个路径下没有文件或文件夹。',
      protected: '始终隐藏：Orbit Split View 不会把 Git 数据、Obsidian 的设置和回收站、它自己的更改历史、.DS_Store 和 Thumbs.db 收入仓库。',
      hiddenOff: '隐藏：本设备关闭了“显示隐藏项”，“隐藏项”中也没有选择显示它。',
      hiddenLine: (line) => `隐藏：本设备“隐藏项”中的 ${line} 这一行隐藏了它。`,
      pending: (section) => `${section}：正在移到这里。`,
      property: (section, property, value) => `${section}：它的属性 ${property}: ${value}。`,
      rule: (section, rule, where, line) => `${section}：${where}第 ${line} 行的规则 ${rule}。`,
      folder: (section, folder, rule, where, line) => `${section}，跟随所在文件夹 ${folder}：${where}第 ${line} 行的规则 ${rule}。`,
      hidden: (section) => `${section}：没有属性或规则指定时，默认显示的隐藏项列在${section}区。`,
      hiddenFolder: (section, folder) => `${section}，跟随所在的隐藏文件夹 ${folder}：没有属性或规则指定时，默认显示的隐藏项列在${section}区。`,
      listed: (section, item) => `${section}：“隐藏项”中的一行列出了 ${item}，所以它跟随所在文件夹，而不使用隐藏项的默认分区；也没有属性或规则指定它。`,
      default: '人工：没有属性或规则指定它或它上层的文件夹。',
      store: (section) => `${section}：Orbit 协作套件在这个文件夹中保存共享记录，所以无论规则如何，它总是列在${section}区。`,
      storeFolder: (section, folder) => `${section}，跟随所在文件夹 ${folder}：Orbit 协作套件在那里保存共享记录，该文件夹总是列在${section}区。`,
      kind: (kind, rule, where, line) => `它是${kind === 'audit' ? ' Agent 文档' : '日志'}，只在对应视图中列出：${where}第 ${line} 行的 ${rule}。`,
      kindFolder: (kind, folder, rule, where, line) => `它是${kind === 'audit' ? ' Agent 文档' : '日志'}，跟随所在文件夹 ${folder}：${where}第 ${line} 行的 ${rule}。`,
      kindTag: (kind, tag) => `它是${kind === 'audit' ? ' Agent 文档' : '日志'}，只在对应视图中列出：笔记属性中有标签 ${tag}。`,
      ordinary: (rule, where, line) => `它是普通项目：${where}第 ${line} 行的 ${rule}。`,
      ordinaryFolder: (folder, rule, where, line) => `它是普通项目，跟随所在文件夹 ${folder}：${where}第 ${line} 行的 ${rule}。`,
      kindOnly: '它只包含日志或 Agent 文档，所以只在对应视图中列出。',
    },
    where: { vault: '本仓库规则', device: '本设备规则' },
    groupHidden: '隐藏项',
    hiddenIntro: '在“显示隐藏项”之外为本设备设置例外。选择“显示在智能体区”或“显示在人工区”后，即使关闭开关，该文件夹也列在对应的区；选择“隐藏”则不显示；“默认”跟随开关。',
    hiddenProtected: (config) => `始终隐藏：.git、${config}、.trash、.split-explorer-history、.DS_Store 和 Thumbs.db。它们存放 Git 数据、设置、已删除的文件、更改历史和系统文件，不应被其他插件收录或修改。`,
    hiddenNone: '仓库根目录下没有隐藏文件夹。',
    hiddenChoice: { hidden: '隐藏', [AGENT]: '显示在智能体区', [HUMAN]: '显示在人工区' },
    hiddenDefaultChoice: { [AGENT]: '默认（智能体区）', [HUMAN]: '默认（人工区）', hidden: '默认（隐藏）' },
    hiddenGit: 'Git 自身的数据，始终隐藏。',
    hiddenConfig: 'Obsidian 的设置文件夹，始终隐藏。',
    hiddenHistory: 'Orbit Split View 的更改历史，始终隐藏。',
    hiddenTrash: 'Obsidian 存放已删除文件的回收站，始终隐藏。',
    hiddenList: '隐藏项模式',
    hiddenListDesc: '每行一个名称或路径，写法同智能体规则。以 ! 开头的行让隐藏项中与它匹配的项目连同其中的全部内容不再显示；不带 ! 的行即使在关闭“显示隐藏项”时也会显示匹配项，这样列出的项目像以前一样由规则和所在文件夹决定分区，不使用默认分区。上方的选择也会在这里添加对应的行。',
    hiddenListExamples: [
      ['!.venv', '隐藏任意层级中所有名为 .venv 的文件夹'],
      ['!node_modules', '排除隐藏文件夹里的依赖文件夹，例如 .pi/node_modules'],
      ['/.github', '即使关闭“显示隐藏项”，也显示 .github'],
      ['!/Projects/App/.vscode', '只隐藏这一个文件夹'],
    ],
    hiddenNote: '已显示文件夹中的笔记会像其他笔记一样出现在搜索、关系图谱和链接中。JSON、YAML 等 Obsidian 无法打开的文件，只有开启“文件与链接 → 检测所有类型文件”后才会列出。',
    hiddenUnsupported: '当前版本的 Obsidian 不允许 Orbit Split View 显示隐藏项。',
    groupHistory: '历史',
    history: '记录更改历史',
    historyDesc: '开启：每次移动、规则编辑、撤销和恢复都保存在历史中，任何设备都能撤销；关闭：不再记录新的更改，也无法撤销或恢复。',
    historyIntro: '更改按设备和月份各记一个文件：仓库有 Orbit 协作存储时记在其中的 log/explorer，否则记在仓库根目录的 .split-explorer-history。Git 会像对待其他文件一样同步它们，因此每台设备都能撤销更改或恢复以前的分区。每台设备会删除自己三个月前的文件，有名称的已保存分区会保留。',
    author: '你在历史中的名字',
    authorDesc: (id) => `显示在本设备所做的更改旁，例如你的 GitHub 账号。不填写时，历史中显示本设备的 ID：${id}。`,
    historyOpen: '查看历史',
    historyOpenDesc: '共享此仓库的所有设备记录下的每次更改。',
    recent: '最近的更改',
    recentNone: '还没有记录任何更改。',
    saveSplitDesc: '保存两个规则列表和每篇有该属性的笔记的属性。恢复时不会改动没有该属性的笔记或之后新建的笔记。',
    save: '保存',
    show: '显示',
    groupGit: 'Git',
    gitOn: 'Git 插件已启用。请将 .split-explorer、.split-explorer-history/ 和已分类的笔记纳入 Git；被忽略的文件不会同步。Orbit Split View 只通知编辑计时器，不会启用自动同步，也不会自行提交、拉取或推送。请检查 Git 插件的同步设置和更改文件列表。',
    gitOff: 'Git 插件已安装但未启用。这些文件仍保存在仓库中，可以由 Git 插件或其他 Git 工具提交。',
    gitMissing: '未安装 Git 插件。这些文件仍保存在仓库中，可以用任何 Git 工具提交。',
    union: '按行合并 .split-explorer',
    unionDesc: '两台设备在两次同步之间都修改了 .split-explorer 时，Git 会报告合并冲突。在 .gitattributes 中加入 .split-explorer merge=union 这一行后，Git 会改为保留两侧的行。',
    unionAdd: '添加到 .gitattributes',
    unionDone: '这一行已在 .gitattributes 中。',
    unionFailed: 'Orbit Split View 无法更新 .gitattributes。',
    modalTitle: '分区更改历史',
    modalDesc: '“撤销”只撤回一次更改；“恢复”把分区还原到某次更改之前，或还原为一次保存的分区。',
    historyOffNote: '更改历史已关闭：新的更改不会被记录。请开启后再撤销或恢复，以便这些操作本身也可以撤销。',
    more: '显示更多',
    undo: '撤销',
    redo: '重做',
    restore: '恢复…',
    undoTip: '撤回这次更改；之后被修改过的项目保持不变。',
    redoTip: '重新应用被撤销的更改。',
    restoreTip: '把分区还原到这次更改之前：撤销它以及之后的所有更改。',
    restoreSnapshotTip: '还原这次保存的分区。',
    undone: '已撤销',
    thisDevice: '本设备',
    device: (id) => `设备 ${id}`,
    cancel: '取消',
    confirmTitle: '恢复分区？',
    confirmBefore: (time) => `这会把分区还原到 ${time} 那次更改之前，撤销它以及之后的所有更改。`,
    confirmSnapshot: (time, name) => (name ? `这会还原 ${time} 保存的分区“${name}”。` : `这会还原 ${time} 保存的分区。`),
    confirmChanges: '将会更改：',
    confirmVault: '本仓库的规则（.split-explorer）',
    confirmDevice: '本设备的规则',
    confirmNotes: (n) => `${n} 篇笔记的属性`,
    confirmPaths: (n) => `${n} 个已移动项目或新建文件夹的位置`,
    confirmSkipped: (n) => `${n} 个项目自那以后被重命名或删除，保持不变。`,
    confirmUndo: '这次恢复会记入历史，之后可以撤销。',
    snapshotTitle: '保存当前分区',
    snapshotName: '名称（可选）',
    snapshotPlaceholder: '整理之前',
    entry: {
      move: (section, list) => `移到 ${section} 区：${list}`,
      drop: (folder, list) => `移到 ${folder}：${list}`,
      archive: (list) => `归档：${list}`,
      create: (section, list) => `在 ${section} 区新建：${list}`,
      fold: (list) => `设为日志：${list}`,
      unfold: (list) => `不再设为日志：${list}`,
      audit: (list) => `设为 Agent 文档：${list}`,
      unaudit: (list) => `不再设为 Agent 文档：${list}`,
      vaultRules: (added, removed) => `编辑了本仓库的规则（+${added} −${removed}）`,
      deviceRules: (own, added, removed) => `编辑了${own ? '本' : '该'}设备的规则（+${added} −${removed}）`,
      share: '把本设备的规则移入了本仓库的规则',
      resolve: '解决了 .split-explorer 中的 Git 合并冲突',
      undo: (summary) => (summary ? `撤销：${summary}` : '撤销了一次更改'),
      redo: (summary) => (summary ? `重做：${summary}` : '重做了一次更改'),
      restoreBefore: (time) => (time ? `把分区恢复到 ${time} 之前` : '恢复了以前的分区'),
      restoreSnapshot: (name) => (name ? `恢复了保存的分区“${name}”` : '恢复了一次保存的分区'),
      snapshot: (name) => (name ? `保存了分区“${name}”` : '保存了分区'),
      first: '第一次记录更改之前的分区',
      rename: (from, to) => `把 ${from} 重命名为 ${to}`,
      unknown: '来自更新版本 Orbit Split View 的更改',
    },
    list: (shown, more) => (more ? `${shown.join('、')} 等 ${shown.length + more} 项` : shown.join('、')),
  },
};

let T = STRINGS.en;

function setLanguage(locale) {
  T = /^zh/i.test(locale || '') ? STRINGS.zh : STRINGS.en;
}

setLanguage(moment?.locale());

/* ---------- Rules ---------- */

// Turns a glob into an anchored, case-insensitive regular expression: `*` and `?` stay
// within one path segment, `**` crosses segments and `**/` also matches no folder at all.
function globToRegExp(glob) {
  let source = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      if (glob[index + 2] === '/') {
        source += '(?:.*/)?';
        index += 2;
      } else {
        source += '.*';
        index += 1;
      }
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 'iu');
}

// One pattern: { negated, anchored, foldersOnly, literal, regex }, or null when nothing is left of it.
function parsePattern(pattern) {
  let text = pattern.trim();
  const negated = text.startsWith('!');
  if (negated) text = text.slice(1).trim();
  const foldersOnly = text.endsWith('/');
  text = text.replace(/\/+$/, '');
  const anchored = text.includes('/');
  text = text.replace(/^\/+/, '');
  if (!text) return null;
  return { negated, anchored, foldersOnly, literal: anchored && !/[*?]/.test(text) ? text.toLowerCase() : null, regex: globToRegExp(text) };
}

// Parses rule lines. A pattern without a slash matches an item's name at any depth; one
// with a slash (leading, or in the middle) matches the whole path from the vault root; a
// trailing slash limits it to folders. `!` sends matches to Human; `#` starts a comment.
// Lines starting with `record:` or `audit:` mark records and audits and never change a section.
// Git's conflict markers are skipped, so the lines from both sides of a conflict apply.
// A line may be a { text, source, line } record, which the parsed rule keeps, so that the
// settings can say which line placed an item.
function parseRules(lines) {
  const rules = [];
  for (const entry of conflictSides(lines)) {
    const original = typeof entry === 'string' ? entry : String(entry?.text ?? '');
    const text = original.trim();
    if (!text || text.startsWith('#') || CONFLICT_MARKER.test(text) || KIND_LINE.test(text)) continue;
    const pattern = parsePattern(text);
    if (!pattern) continue;
    rules.push({
      section: pattern.negated ? HUMAN : AGENT,
      anchored: pattern.anchored,
      foldersOnly: pattern.foldersOnly,
      literal: pattern.literal,
      regex: pattern.regex,
      text,
      source: typeof entry === 'string' ? null : entry?.source ?? null,
      line: typeof entry === 'string' ? null : entry?.line ?? null,
    });
  }
  return rules;
}

// Parses the record and audit lines among rule lines, in their order: `record: <pattern>` marks what the pattern
// matches as a record, `audit: <pattern>` as an AI audit or research item, and `record: !<pattern>` or
// `audit: !<pattern>` as an ordinary item. The pattern is written like an Agent rule; the last line that matches an
// item decides, whichever kind it names, and an item no line matches takes its folder's kind. Builds before
// records and audits read these lines as patterns that match nothing.
function parseKindRules(lines) {
  const rules = [];
  for (const entry of conflictSides(lines)) {
    const original = typeof entry === 'string' ? entry : String(entry?.text ?? '');
    const text = original.trim();
    const match = KIND_LINE.exec(text);
    const pattern = match ? parsePattern(match[2]) : null;
    if (!pattern) continue;
    rules.push({
      kind: pattern.negated ? null : match[1].toLowerCase(),
      prefix: match[1].toLowerCase(),
      anchored: pattern.anchored,
      foldersOnly: pattern.foldersOnly,
      literal: pattern.literal,
      regex: pattern.regex,
      text,
      source: typeof entry === 'string' ? null : entry?.source ?? null,
      line: typeof entry === 'string' ? null : entry?.line ?? null,
    });
  }
  return rules;
}

// The last rule that matches an item at its own level, or null, as in .gitignore.
// `skipPath` ignores literal rules that name exactly that path.
function ruleMatch(rules, item, skipPath = null) {
  const skip = skipPath?.toLowerCase();
  let match = null;
  for (const rule of rules) {
    if (rule.foldersOnly && !item.folder) continue;
    if (skip !== undefined && rule.literal === skip) continue;
    if (rule.regex.test(rule.anchored ? item.path : item.name)) match = rule;
  }
  return match;
}

// The section the rules give an item at its own level, or null.
function ruleSection(rules, item, skipPath = null) {
  return ruleMatch(rules, item, skipPath)?.section ?? null;
}

function isLiteralLineFor(line, path) {
  const [rule] = parseRules([line]);
  return rule?.literal === path.toLowerCase();
}

function lineFor(path, section) {
  return `${section === HUMAN ? '!' : ''}/${path}`;
}

// The device's rule lines after moving an item to `target`: earlier lines naming exactly
// this path are dropped, and a line is added only if the vault's rules (`baseLines`), the
// other device rules and the item's folder would not already put it there.
function linesForMove(lines, item, target, parentSection, baseLines = []) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, item.path));
  const natural = ruleSection(parseRules([...baseLines, ...kept]), item) ?? parentSection;
  return natural === target ? kept : [...kept, lineFor(item.path, target)];
}

// The vault's rule text and this device's lines after moving an item to `target`, when moves
// are saved in the vault. Lines naming exactly this path go from both, and the vault gets a
// line when the other rules and the item's folder would not already put it there; only a
// pattern of this device that still overrides it also gets a device line. A new file starts
// with a comment that says what it is.
function vaultRulesForMove(text, deviceLines, item, target, parentSection) {
  const lines = splitText(text);
  const kept = lines.filter((line) => !isLiteralLineFor(line, item.path));
  const device = deviceLines.filter((line) => !isLiteralLineFor(line, item.path));
  const section = () => ruleSection(parseRules([...kept, ...device]), item) ?? parentSection;
  if (section() !== target) {
    if (cleanLines(kept).length === 0 && kept.length === lines.length) kept.unshift(VAULT_RULES_HEADER);
    kept.push(lineFor(item.path, target));
  }
  if (section() !== target) device.push(lineFor(item.path, target));
  return { text: sameLines(kept, lines) ? text : joinText(kept, text), device };
}

function isLiteralKindLineFor(line, path) {
  const [rule] = parseKindRules([line]);
  return rule?.literal === path.toLowerCase();
}

// The line that marks a path as `kind` (`set` true) or as an ordinary item again.
function kindLineFor(path, kind, set) {
  return `${kind}: ${set ? '' : '!'}/${path}`;
}

// The kind the kind lines give an item at its own level: 'record', 'audit' or null for an ordinary item, or undefined
// when no line matches it.
function ruleKind(rules, item) {
  const rule = ruleMatch(rules, item);
  return rule ? rule.kind : undefined;
}

// The vault's rule text and this device's lines after marking an item as `kind` (`set` true) or as an ordinary item
// again, with the new line in this vault's rules or this device's (`target`). Record and audit lines naming exactly
// this path go from both, and a line is added only when the other lines and the item's folder (`parentKind`) would
// not already give it that; a device pattern that still overrides it gets a device line.
function kindRulesFor(text, deviceLines, item, kind, set, parentKind, target = 'vault') {
  const want = set ? kind : null;
  const lines = splitText(text);
  const kept = lines.filter((line) => !isLiteralKindLineFor(line, item.path));
  const device = deviceLines.filter((line) => !isLiteralKindLineFor(line, item.path));
  const state = () => {
    const own = ruleKind(parseKindRules([...kept, ...device]), item);
    return own === undefined ? parentKind : own;
  };
  if (state() !== want) {
    if (target === 'vault') {
      if (cleanLines(kept).length === 0 && kept.length === lines.length) kept.unshift(VAULT_RULES_HEADER);
      kept.push(kindLineFor(item.path, kind, set));
    } else device.push(kindLineFor(item.path, kind, set));
  }
  if (state() !== want) device.push(kindLineFor(item.path, kind, set));
  return { text: sameLines(kept, lines) ? text : joinText(kept, text), device };
}

// The sort key of a name that begins with a date ('YYYYMMDD', '00' for a month alone), or null.
function dateKey(name) {
  const match = DATED_NAME.exec(String(name ?? ''));
  if (!match) return null;
  const [, year, m1, d1, m2, d2, m3] = match;
  return `${year}${m1 ?? m2 ?? m3}${d1 ?? d2 ?? '00'}`;
}

// Explorer items with the dated names among the folders, and among the files, put newest first in the places that
// dated names held; folders stay before files and every other item keeps its place. Equal dates keep their order.
function newestFirst(items, isFolder, nameOf) {
  const result = [...items];
  for (const folders of [true, false]) {
    const slots = [];
    result.forEach((item, index) => {
      if (isFolder(item) === folders && dateKey(nameOf(item)) !== null) slots.push(index);
    });
    if (slots.length < 2) continue;
    const dated = slots.map((index, order) => ({ item: result[index], key: dateKey(nameOf(result[index])), order }))
      .sort((a, b) => (a.key === b.key ? a.order - b.order : a.key < b.key ? 1 : -1));
    slots.forEach((index, at) => { result[index] = dated[at].item; });
  }
  return result;
}

// The panes' folders from their setting: one `folder = icon` per line (the icon is a Lucide name and may be left
// out), a blank line between groups, `#` for comments. Returns the groups as [[{ folder, icon }]].
function parseSwitcher(text) {
  const groups = [];
  let group = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (group.length) groups.push(group);
      group = [];
      continue;
    }
    if (line.startsWith('#')) continue;
    const at = line.lastIndexOf('=');
    const folder = (at < 0 ? line : line.slice(0, at)).trim().replace(/^\/+|\/+$/g, '');
    const icon = at < 0 ? '' : line.slice(at + 1).trim().replace(/^lucide-/i, '').toLowerCase();
    if (folder) group.push({ folder, icon: /^[a-z0-9-]+$/.test(icon) ? icon : 'folder' });
  }
  if (group.length) groups.push(group);
  return groups;
}

// The rule lines with literal paths at or under `oldPath` moved to `newPath`, or null
// when no line names that path. Name patterns and wildcards are left alone; record and audit
// lines follow like the others.
function renameInRules(lines, oldPath, newPath) {
  const from = oldPath.toLowerCase();
  let changed = false;
  const next = lines.map((line) => {
    if (line.trimStart().startsWith('#')) return line;
    const match = /^(\s*(?:(?:record|audit):\s*)?!?\s*)(\/?)([^*?]*?)(\/*)(\s*)$/i.exec(line);
    if (!match) return line;
    const [, bang, lead, body, trail, space] = match;
    if (!lead && !body.includes('/')) return line;
    const lower = body.toLowerCase();
    let rest;
    if (lower === from) rest = '';
    else if (lower.startsWith(`${from}/`)) rest = body.slice(from.length);
    else return line;
    changed = true;
    return `${bang}${lead}${newPath}${rest}${trail}${space}`;
  });
  return changed ? next : null;
}

// The same for the text of a rules file: blank lines, comments and line endings are kept.
function renameInRuleText(text, oldPath, newPath) {
  const next = renameInRules(text.split(/\r?\n/), oldPath, newPath);
  return next ? next.join(text.includes('\r\n') ? '\r\n' : '\n') : null;
}

// The lines of a text, without the empty string after a final line break.
function splitText(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Lines joined with the line endings of `like`, ending with a line break.
function joinText(lines, like) {
  const eol = String(like ?? '').includes('\r\n') ? '\r\n' : '\n';
  return lines.length ? `${lines.join(eol)}${eol}` : '';
}

// The rule lines a rules file holds, without blank lines or conflict markers.
function ruleLinesOf(text) {
  return cleanLines(conflictSides(splitText(text)));
}

// Every rule line with where it comes from, the vault's first: line numbers count in the
// vault's file as written, and in this device's list.
function sourcedLines(vaultText, deviceLines) {
  return [
    ...splitText(vaultText).map((text, index) => ({ text, source: 'vault', line: index + 1 })),
    ...deviceLines.map((text, index) => ({ text, source: 'device', line: index + 1 })),
  ];
}

function hasConflict(text) {
  return splitText(text).some((line) => CONFLICT_MARKER.test(line.trim()));
}

// Keep the two merge sides, but not the ancestor block in diff3/zdiff3 conflicts.
// Preserve sourced records so line numbers still refer to the original file.
function conflictSides(lines) {
  let ancestor = false;
  return lines.filter((line) => {
    const text = String(typeof line === 'string' ? line : line?.text ?? '').trim();
    if (CONFLICT_MARKER.test(text)) {
      ancestor = text.startsWith('|||||||');
      return false;
    }
    return !ancestor;
  });
}

function withoutConflict(text) {
  return joinText(conflictSides(splitText(text)), text);
}

// Device lines appended to the vault's rules. They come after the vault's own lines, as
// they did, so the split stays the same; a line the vault already has is not repeated
// unless leaving it out would change where some item goes.
function shareLines(text, deviceLines, items = []) {
  const lines = splitText(text);
  const present = new Set(lines.map((line) => line.trim()));
  const all = joinText([...lines, ...deviceLines], text);
  const fewer = joinText([...lines, ...deviceLines.filter((line) => !present.has(line.trim()))], text);
  const before = parseRules([...lines, ...deviceLines]);
  const after = parseRules(splitText(fewer));
  return items.every((item) => ruleSection(before, item) === ruleSection(after, item)) ? fewer : all;
}

/* ---------- Hidden files and folders ---------- */

// Whether a path has a file or folder on the way whose name starts with a dot: Obsidian
// leaves such paths out of the vault.
function isHiddenPath(path) {
  return String(path).split('/').some((name) => name.startsWith('.'));
}

// The folder a path is in, or '' at the vault root.
function parentOf(path) {
  const slash = String(path).lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

// The show list's patterns: a match shows a hidden item and a `!` line hides it again. A
// trailing slash makes no difference, since a path's last name may be a file or a folder.
function parseShowList(lines) {
  return parseRules(lines.map((line) => String(line).trim().replace(/\/+$/, '')));
}

// Whether a path is one Orbit Split View never shows, whatever the settings say: .git,
// .DS_Store and Thumbs.db at any depth, the configuration folder, and the history and
// Obsidian's trash at the vault root. Case does not matter, so .GIT cannot get past it.
function protectedPath(path, configDir) {
  const names = String(path).split('/');
  if (names.some((name) => NEVER_SHOWN.has(name.toLowerCase()))) return true;
  const lower = String(path).toLowerCase();
  const config = configDir?.toLowerCase().replace(/\/+$/, '');
  if (config && (lower === config || lower.startsWith(`${config}/`))) return true;
  const root = names[0].toLowerCase();
  return root === HISTORY_DIR || root === TRASH_DIR;
}

// Whether a hidden path may enter the vault, and why. Protected and unsafe paths never do.
// Otherwise each name from the first one that starts with a dot is checked against the show
// list: a `!` line hides a match and everything in it, a line shows it, and a name with a
// dot that no line names follows `all`, whether Show hidden items is on.
function hiddenVisibility(path, rules, configDir, all = false) {
  if (!safeVaultPath(path)) return { shown: false, by: 'unsafe' };
  if (protectedPath(path, configDir)) return { shown: false, by: 'protected' };
  const names = path.split('/');
  const first = names.findIndex((name) => name.startsWith('.'));
  if (first < 0) return { shown: true, by: 'shown' };   // not hidden: Obsidian lists it anyway
  for (let index = first; index < names.length; index++) {
    const item = { path: names.slice(0, index + 1).join('/'), name: names[index], folder: true };
    const rule = ruleMatch(rules, item);
    if (rule?.section === HUMAN) return { shown: false, by: 'line', rule };
    if (!rule && !all && names[index].startsWith('.')) return { shown: false, by: 'off' };
  }
  return { shown: true, by: 'shown' };
}

function hiddenShown(path, rules, configDir, all = false) {
  return hiddenVisibility(path, rules, configDir, all).shown;
}

// The show list after a choice for the item at `path`: lines naming exactly that path go.
// Then `show` true or false adds a line when the remaining lines would not already show or
// hide it, so the choice holds whether Show hidden items is on or off; null leaves the item
// to that switch.
function linesForShow(lines, path, show) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, path));
  if (show === null) return kept;
  const item = { path, name: path.split('/').pop(), folder: true };
  const want = show ? AGENT : HUMAN;
  return ruleSection(parseShowList(kept), item) === want ? kept : [...kept, `${show ? '' : '!'}/${path}`];
}

// Obsidian's adapter treats a hidden path as deleted, so it never enters the vault. For the
// paths `shows` accepts, this reconciles them like any other file or folder instead; a
// path that is gone from disk still goes through the original deletion.
function revealHidden(original, shows) {
  return async function (realPath, path, ...rest) {
    if (typeof path === 'string' && isHiddenPath(path) && shows(path)) {
      try {
        const result = await this.reconcileFileInternal(realPath, path);
        // A hide/unload may happen while indexing is waiting on disk. Remove its result
        // as well, rather than leaving a newly indexed hidden folder behind.
        if (shows(path)) return result;
      } catch (error) {
        if (error?.code !== 'ENOENT') console.error('Orbit Split View: could not read', path, error);
      }
    }
    return original.call(this, realPath, path, ...rest);
  };
}

/* ---------- Moving on disk ---------- */

// Moves are planned as a list of steps that run in order: { kind: 'path', from, to, folder } moves a file or
// folder, { kind: 'mkdir', path } creates a folder and { kind: 'rmdir', path } removes a folder if it is empty
// by then. Plans are checked step by step against what the vault would hold after the steps before, and
// nothing ever moves onto an existing item. Paths compare without regard to case, as on macOS and Windows.

// Whether `path` is `folder` or inside it; every path is inside the vault root ('').
function inside(path, folder) {
  if (folder === '') return true;
  const lower = String(path).toLowerCase(), base = String(folder).toLowerCase();
  return lower === base || lower.startsWith(`${base}/`);
}

function joinPath(folder, name) {
  return folder ? `${folder}/${name}` : name;
}

// Where an item at `path` after the steps comes from before them: { path }, { created } for a folder the
// steps made, or { gone } when the steps moved or removed what was there and nothing took its place.
function traceOps(ops, path) {
  let current = path;
  for (let index = ops.length - 1; index >= 0; index--) {
    const op = ops[index];
    if (op.kind === 'path') {
      if (inside(current, op.to)) current = op.from + current.slice(op.to.length);
      else if (inside(current, op.from)) return { gone: true };
    } else if (op.kind === 'mkdir') {
      if (current.toLowerCase() === op.path.toLowerCase()) return { created: true };
      if (inside(current, op.path)) return { gone: true };   // a new folder holds only what later steps move there
    } else if (op.kind === 'rmdir' && inside(current, op.path)) return { gone: true };
  }
  return { path: current };
}

// What is at `path` after the steps: 'file', 'folder' or null. `kind` tells what is there now.
function kindAfter(ops, path, kind) {
  if (path === '') return 'folder';
  const traced = traceOps(ops, path);
  if (traced.gone) return null;
  if (traced.created) return 'folder';
  return kind(traced.path) ?? null;
}

// Why a step cannot follow `ops`, or null when it can. 'present' marks a folder to create that is already
// there, which is no reason to stop.
function checkOp(ops, op, kind) {
  const at = (path) => kindAfter(ops, path, kind);
  if (op.kind === 'path') {
    if (!safeVaultPath(op.from) || !safeVaultPath(op.to)) return 'unsafe';
    if (at(op.from) !== (op.folder ? 'folder' : 'file')) return 'missing';
    if (op.folder && inside(op.to, op.from)) return 'inside';
    if (at(op.to) !== null) return 'exists';
    return at(parentOf(op.to)) === 'folder' ? null : 'missing';
  }
  if (op.kind === 'mkdir') {
    if (!safeVaultPath(op.path)) return 'unsafe';
    const there = at(op.path);
    if (there === 'folder') return 'present';
    if (there) return 'exists';
    return at(parentOf(op.path)) === 'folder' ? null : 'missing';
  }
  if (op.kind === 'rmdir') return safeVaultPath(op.path) && at(op.path) === 'folder' ? null : 'missing';
  return 'unsafe';
}

// The first step of a plan that cannot run against the vault as it is now, or null. A folder to create
// that is already there, or one to remove that is gone, is no reason to stop.
function invalidOp(ops, kind) {
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    const reason = checkOp(ops.slice(0, index), op, kind);
    if (reason && reason !== 'present' && !(op.kind === 'rmdir' && reason === 'missing')) return { op, reason };
  }
  return null;
}

// The selected items without those inside another selected folder, each once.
function outermost(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return !items.some((other) => other.folder && other.path.toLowerCase() !== key && inside(item.path, other.path));
  });
}

// Whether `path` is protected by a team's protection.json ({ paths, allow }): it matches an entry of `paths` and no
// entry of `allow`, where {login} stands for the member's login (entries with {login} never allow while it is unknown).
// An entry ending in '/' is a folder and everything in it; any other entry is that exact path. The whole path is
// compared without regard to case.
function inProtection(path, protection, login = null) {
  if (!protection || typeof path !== 'string') return false;
  const lower = path.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!lower) return false;
  const hit = (entry) => {
    const rule = entry.replace(/^\/+/, '').toLowerCase();
    if (!rule || rule === '/') return false;
    if (rule.endsWith('/')) return lower === rule.slice(0, -1) || lower.startsWith(rule);
    return lower === rule;
  };
  if (!protection.paths.some(hit)) return false;
  const allow = protection.allow
    .filter((entry) => login || !entry.includes('{login}'))
    .map((entry) => (login ? entry.split('{login}').join(login) : entry));
  return !allow.some(hit);
}

// A protection.json value as { paths, allow }, or null when it is missing or not schema 1.
function parseProtection(data) {
  if (!data || typeof data !== 'object' || data.schema !== 1 || !Array.isArray(data.paths)) return null;
  const strings = (list) => (Array.isArray(list) ? list.filter((entry) => typeof entry === 'string' && entry.trim()).map((entry) => entry.trim()) : []);
  return { paths: strings(data.paths), allow: strings(data.allow) };
}

// Vault items (files and folders) without those inside another of them, each once.
function outermostItems(items) {
  const unique = [...new Set(items)];
  return unique.filter((item) => !unique.some((other) => other !== item && other instanceof TFolder && inside(item.path, other.path)));
}

// An error's name and message for the diagnostics, never its text beyond that.
function errorInfo(error) {
  return { name: String(error?.name ?? 'Error').slice(0, 60), message: String(error?.message ?? error ?? '').slice(0, 300) };
}

// The folder picker of "Move to…", built on Obsidian's fuzzy picker once it is needed (it does not exist outside
// Obsidian). Options: { folders, text(folder), placeholder, choose(folder) }.
let FolderPicker = null;
function folderPicker() {
  if (FolderPicker || typeof FuzzySuggestModal !== 'function') return FolderPicker;
  FolderPicker = class extends FuzzySuggestModal {
    constructor(app, options) {
      super(app);
      this.options = options;
      this.limit = 400;
      this.setPlaceholder?.(options.placeholder);
    }

    getItems() { return this.options.folders; }

    getItemText(folder) { return this.options.text(folder); }

    onChooseItem(folder) { this.options.choose(folder); }
  };
  return FolderPicker;
}

// Plans a drop of `items` ({ path, name, folder }) into the folder `target` ('' for the vault root).
// With `archive` set (the archive folder's path), items from outside it go to `<archive>/<their path>`
// instead: missing folders are created, a folder that is already archived takes the item's contents one
// by one and the emptied folder is removed, and a taken name gets ` (<label> <date>)` before the extension,
// then a number. Other items move into `target`, as Obsidian moves them: a taken file name gets a number
// (`Note 1.md`), while a folder whose name is taken stays where it is, so no second folder of that name
// appears. Returns the steps, the items that stay where they are and why, and where each moved or kept item
// ends up (`placed`), including the contents of merged folders.
function planDrop(items, target, { archive = null, kind, children = () => [], date = '', label = 'archived', realPath = () => null } = {}) {
  const ops = [], skipped = [], placed = [];
  const at = (path) => kindAfter(ops, path, kind);
  // A path spelled as the folders on its way already are, since the vault's index is case-sensitive while
  // macOS and Windows are not: folders the steps create keep their planned spelling, missing ones the item's.
  const spell = (path) => {
    let out = '';
    for (const name of path.split('/')) {
      const candidate = joinPath(out, name), lower = candidate.toLowerCase();
      const made = ops.find((op) => op.kind === 'mkdir' && op.path.toLowerCase() === lower)?.path;
      const real = at(candidate) ? realPath(candidate) : null;
      out = made ?? (real && real.toLowerCase() === lower ? joinPath(out, real.slice(real.length - name.length)) : candidate);
    }
    return out;
  };
  const push = (op) => {
    const reason = checkOp(ops, op, kind);
    if (!reason) ops.push(op);
    return reason === 'present' ? null : reason;
  };
  const ensureFolder = (path) => {
    if (at(path) === 'folder') return true;
    if (at(path) || !ensureFolder(parentOf(path))) return false;
    return push({ kind: 'mkdir', path }) === null;
  };
  const available = (path, folder, suffix) => {
    const parent = parentOf(path), name = parent ? path.slice(parent.length + 1) : path;
    const dot = folder ? -1 : name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 1; n < 1000; n++) {
      const candidate = joinPath(parent, `${base}${suffix(n)}${ext}`);
      if (at(candidate) === null) return candidate;
    }
    return null;
  };
  const move = (item, to) => {
    const reason = to === null ? 'exists' : !ensureFolder(parentOf(to)) ? 'missing'
      : push({ kind: 'path', from: item.path, to, folder: item.folder });
    if (reason) skipped.push({ path: item.path, reason });
    else placed.push({ path: item.path, to, folder: item.folder });
  };
  const toArchive = (item) => {
    if (inside(archive, item.path)) { skipped.push({ path: item.path, reason: 'inside' }); return; }
    const to = spell(`${archive}/${item.path}`);
    const there = at(to);
    if (item.folder && there === 'folder') {
      for (const child of children(item.path)) toArchive(child);
      ops.push({ kind: 'rmdir', path: item.path, into: to });   // its rule lines follow to the archived folder
      return;
    }
    move(item, there ? available(to, item.folder, (n) => ` (${label} ${date})${n > 1 ? ` ${n}` : ''}`) : to);
  };
  const toFolder = (item) => {
    // A folder dropped on itself (it is listed in both lists) stays: only its section can change.
    if (item.folder && target.toLowerCase() === item.path.toLowerCase()) {
      placed.push({ path: item.path, to: item.path, folder: true });
      return;
    }
    if (item.folder && inside(target, item.path)) { skipped.push({ path: item.path, reason: 'inside' }); return; }
    if (parentOf(item.path).toLowerCase() === target.toLowerCase()) {
      placed.push({ path: item.path, to: item.path, folder: item.folder });
      return;
    }
    const to = joinPath(target, item.name);
    if (at(to) === null) move(item, to);
    else if (item.folder) skipped.push({ path: item.path, reason: 'exists' });
    else move(item, available(to, false, (n) => ` ${n}`));
  };
  for (const item of outermost(items)) {
    if (archive && !inside(item.path, archive)) toArchive(item);
    else toFolder(item);
  }
  return { ops, skipped, placed };
}

// The moves among `entries` (newest first) that carry older paths forward, oldest first: recorded renames
// and the items that drops and undos moved.
function movesOf(entries) {
  const moves = [];
  for (const entry of entries) {
    if (entry.type === 'rename') moves.unshift(entry);
    else if (Array.isArray(entry.changes)) moves.unshift(...entry.changes.filter((change) => change?.kind === 'path'));
  }
  return moves;
}

// The vault path a relative link `href` names from the folder `dir`, or null when it climbs above the vault root.
function resolveLink(dir, href) {
  const parts = dir ? dir.split('/') : [];
  for (const name of href.split('/')) {
    if (name === '..') { if (!parts.length) return null; parts.pop(); }
    else if (name && name !== '.') parts.push(name);
  }
  return parts.length ? parts.join('/') : null;
}

// The relative link from the folder `dir` to the vault path `path`, as Obsidian writes relative links.
function relativeLink(dir, path) {
  const from = dir ? dir.split('/') : [], to = path.split('/');
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...Array(from.length - same).fill('..'), ...to.slice(same)].join('/');
}

// A note's text after it moved from `from` to `to`: each Markdown link or embed whose target resolved strictly relative
// to the old folder, and no longer does from the new one, points at where that target is now. Obsidian rewrites links
// to moved files, but not always a moved note's own links that it can still resolve by file name alone (GitHub and
// strict checkers cannot). `exists(path)` says whether something is at a vault path now; `moved(path)` carries an old
// path through the moves of the same change. Links that are fine, broken before, external, anchors, wikilinks and
// links in code or front matter stay as written; the link keeps its <…> or %20 style.
function relinkMoved(text, from, to, { exists, moved = (path) => path }) {
  const oldDir = parentOf(from), newDir = parentOf(to);
  if (oldDir === newDir || typeof text !== 'string') return text;
  const fix = (raw) => {
    const angle = raw.startsWith('<') && raw.endsWith('>');
    const href = angle ? raw.slice(1, -1) : raw;
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('/')) return raw;
    const hash = href.indexOf('#');
    const part = hash < 0 ? href : href.slice(0, hash), subpath = hash < 0 ? '' : href.slice(hash);
    let path = part;
    try { path = decodeURIComponent(part); } catch { /* keep it as written */ }
    if (!path) return raw;
    const now = resolveLink(newDir, path);
    if (now && exists(now)) return raw;
    const before = resolveLink(oldDir, path);
    const target = before && moved(before);
    if (!target || !exists(target)) return raw;
    const link = relativeLink(newDir, target);
    if (angle) return `<${link}${subpath}>`;
    const encoded = /%(?!20)[0-9a-f]{2}/i.test(part) ? encodeURI(link) : link.replace(/ /g, '%20');
    return /[()<>\s]/.test(encoded) ? `<${link}${subpath}>` : `${encoded}${subpath}`;
  };
  const lines = text.split('\n');
  // Orbit's member task and board files are generated; Board repairs their links itself.
  if (lines[0] === '---') {
    const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end > 0 && lines.slice(1, end).some((line) => /^orbit_kind:\s*["']?personal-(tasks|board)["']?\s*$/.test(line))) return text;
  }
  const links = (part) => part.replace(/(`+)[^`]*?\1|(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\s]+)/g,
    (match, code, head, raw) => (code ? match : `${head}${fix(raw)}`));
  // Only prose is rewritten: never front matter, fenced or indented code, $$ math or HTML comments (which hold
  // Orbit's hashed comment regions and task JSON).
  let fence = null, front = lines[0] === '---', math = false, comment = false, indented = false, blank = true;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (front) { if (index > 0 && /^(---|\.\.\.)\s*$/.test(line)) front = false; continue; }
    const wasBlank = blank;
    blank = !line.trim();
    if (!comment) {
      const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
      if (fence) { if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null; continue; }
      if (marker) { fence = marker; continue; }
      if (math) { if (line.includes('$$')) math = false; continue; }
      if (/^\s*\$\$/.test(line)) { if ((line.match(/\$\$/g) ?? []).length % 2 === 1) math = true; continue; }
      indented = /^( {4}|\t)/.test(line) && (indented || wasBlank) ? true : blank ? indented : false;
      if (indented && !blank) continue;
    }
    let out = '', rest = line;
    while (rest) {
      if (comment) {
        const close = rest.indexOf('-->');
        if (close < 0) { out += rest; rest = ''; break; }
        out += rest.slice(0, close + 3); rest = rest.slice(close + 3); comment = false;
      } else {
        const open = rest.indexOf('<!--');
        if (open < 0) { out += links(rest); rest = ''; break; }
        out += links(rest.slice(0, open)) + '<!--'; rest = rest.slice(open + 4); comment = true;
      }
    }
    lines[index] = out;
  }
  return lines.join('\n');
}

// Today's date in the local time zone, as 2026-10-23.
function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// What Orbit Sync's team settings mean for this plugin, from `api.teamSettings(id)` ({ managed, editable,
// maintainers, local }): { shared: [keys], editable, maintainers }, or null when the team shares none.
function teamSharing(info) {
  if (!info || typeof info !== 'object' || !info.managed) return null;
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : null);
  const local = list(info.local) ?? DEVICE_KEYS;
  const shared = Object.keys(DEFAULTS).filter((key) => !local.includes(key));
  return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) ?? [] } : null;
}

/* ---------- History ---------- */

// The history is a set of JSON Lines files, one per device and month. Each line is one
// entry: { v, id, time, device, author?, type, ... }. Changes carry what they changed:
// { kind: 'vault', before, after } for the text of .split-explorer, { kind: 'device', before,
// after } for that device's rule lines, and { kind: 'property', path, before, after } for a
// note's property, where a value is { key, value } or null when the note had none. Renames
// are recorded so that older paths can be followed to the present.

// The file an entry goes to: <store>/log/explorer/<YYYY-MM>/<device>.jsonl with the suite's store in layout 2 (`store`
// is its root), else .split-explorer-history/<YYYY-MM>-<device>.jsonl.
function historyFile(entry, store = null) {
  const month = entry.time.slice(0, 7);
  return store ? `${store}/${HISTORY_PLACE}/${month}/${entry.device}.jsonl` : `${HISTORY_DIR}/${month}-${entry.device}.jsonl`;
}

// The month and device a history file is for, in either place, or null for another file.
function historyFileInfo(path) {
  const match = /(?:^|\/)(?:(\d{4}-\d{2})-([0-9a-f]{6,16})|(\d{4}-\d{2})\/([0-9a-f]{6,16}))\.jsonl$/.exec(String(path));
  return match ? { month: match[1] ?? match[3], device: match[2] ?? match[4] } : null;
}

// The first month (UTC, as entries are timed) that pruning keeps: HISTORY_KEEP_MONTHS before the month of `date`.
function keptSince(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - HISTORY_KEEP_MONTHS, 1)).toISOString().slice(0, 7);
}

// The vault paths that entries name, in lower case: items moved or created, changed properties and folders, renames and
// the notes a snapshot recorded a property for (its nulls name nothing). A rename is recorded only when one of them, or
// something inside a renamed folder, is named, because only then does a kept entry need to follow it.
function namedPaths(entries, names = new Set()) {
  const add = (path) => { if (typeof path === 'string' && path) names.add(path.toLowerCase()); };
  for (const entry of entries) {
    add(entry?.from);
    add(entry?.to);
    for (const item of Array.isArray(entry?.items) ? entry.items : []) { add(item?.path); add(item?.to); }
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      add(change?.path); add(change?.from); add(change?.to); add(change?.into);
    }
    const properties = entry?.state?.properties;
    if (properties && typeof properties === 'object') {
      for (const [path, value] of Object.entries(properties)) if (value !== null) add(path);
    }
  }
  return names;
}

// Whether `names` holds `path` or a path inside it.
function namesPath(names, path) {
  const lower = String(path).toLowerCase();
  if (names.has(lower)) return true;
  for (const name of names) if (name.startsWith(`${lower}/`)) return true;
  return false;
}

// A suite build such as 0.0.9+2026.11.11-dev.5 as numbers in the order they compare: the version, the date, a release
// above its development builds, then the development number. Null for anything else.
function buildKey(build) {
  const match = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?$/.exec(String(build ?? '').trim());
  if (!match) return null;
  const release = match[7] === undefined;
  return [...match.slice(1, 7).map(Number), release ? 1 : 0, release ? 0 : Number(match[7])];
}

// Whether a build is `minimum` or later; a build that cannot be read is not.
function buildAtLeast(build, minimum) {
  const a = buildKey(build), b = buildKey(minimum);
  if (!a || !b) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return true;
}

function safeVaultPath(path) {
  return typeof path === 'string' && path.length > 0 && !/[\\\x00-\x1f]/.test(path)
    && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

function safePropertyKey(key) {
  return typeof key === 'string' && Boolean(key.trim())
    && !['__proto__', 'constructor', 'prototype'].includes(key.trim().toLowerCase());
}

function isEntry(entry) {
  return Boolean(entry) && typeof entry === 'object' && Number.isInteger(entry.v) && entry.v >= 1
    && typeof entry.id === 'string' && Boolean(entry.id) && typeof entry.time === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.time)
    && Number.isFinite(Date.parse(entry.time)) && typeof entry.type === 'string'
    && typeof entry.device === 'string' && /^[0-9a-f]{6,16}$/.test(entry.device);
}

const stringLines = (value) => Array.isArray(value) && value.every((line) => typeof line === 'string');
const ruleText = (value) => value === null || typeof value === 'string';
const propertyRecord = (value) => value === null || (value && !Array.isArray(value)
  && safePropertyKey(value.key) && Object.hasOwn(value, 'value'));

// Synced JSON is untrusted data. An incomplete record is display-only, never an empty
// snapshot or an instruction to overwrite a note. Unknown versions form a restore barrier.
function actionableEntry(entry) {
  if (!isEntry(entry) || entry.v !== HISTORY_VERSION) return false;
  if (entry.type === 'rename') return safeVaultPath(entry.from) && safeVaultPath(entry.to);
  if (entry.type === 'snapshot') {
    const state = entry.state;
    return Boolean(state && ruleText(state.vault) && stringLines(state.device)
      && state.properties && typeof state.properties === 'object' && !Array.isArray(state.properties)
      && (state.property === undefined || safePropertyKey(state.property))
      && Object.entries(state.properties).every(([path, value]) => safeVaultPath(path) && propertyRecord(value)));
  }
  if (!UNDOABLE.has(entry.type) && entry.type !== 'undo') return false;
  if (entry.type === 'undo' && (typeof entry.undoes !== 'string' || entry.undoes === entry.id)) return false;
  return Array.isArray(entry.changes) && entry.changes.length > 0 && entry.changes.every((change) => {
    if (!change || typeof change !== 'object') return false;
    if (change.kind === 'vault') return ruleText(change.before) && ruleText(change.after);
    if (change.kind === 'device') return stringLines(change.before) && stringLines(change.after);
    if (change.kind === 'path') return safeVaultPath(change.from) && safeVaultPath(change.to) && typeof change.folder === 'boolean';
    if (change.kind === 'mkdir' || change.kind === 'rmdir') return safeVaultPath(change.path);
    return change.kind === 'property' && safeVaultPath(change.path)
      && propertyRecord(change.before) && propertyRecord(change.after);
  });
}

// The entries a history file holds; lines that cannot be read are skipped.
function parseHistory(text) {
  const entries = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (isEntry(entry)) entries.push(entry);
    } catch {
      // A line cut short or edited by hand: leave it out.
    }
  }
  return entries;
}

// Entries newest first, each once.
function sortEntries(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return [...byId.values()].sort((a, b) => compareEntries(b, a));
}

function compareEntries(a, b) {
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.device === b.device) {
    const sequence = (entry) => entry.sequence ?? Number.parseInt(entry.id.split('-').pop(), 36);
    const difference = sequence(a) - sequence(b);
    if (Number.isFinite(difference) && difference) return difference;
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

function isNewer(entry, than) {
  return compareEntries(entry, than) > 0;
}

// The ids of entries that an undo, not itself undone, has reverted.
function undoneIds(entries) {
  const undone = new Set();
  for (const entry of entries) {                 // newest first
    if (entry.type === 'undo' && entry.undoes && !undone.has(entry.id)) undone.add(entry.undoes);
  }
  return undone;
}

function renamedPath(path, from, to) {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return path;
}

// Carries paths, rule texts and rule lines through renames, given oldest first.
function laterNames(renames) {
  return {
    path: (path) => renames.reduce((current, { from, to }) => renamedPath(current, from, to), path),
    text: (text) => renames.reduce((current, { from, to }) => renameInRuleText(current, from, to) ?? current, text ?? ''),
    lines: (lines) => renames.reduce((current, { from, to }) => renameInRules(current, from, to) ?? current, lines ?? []),
  };
}

// The lines in `a` that no line in `b` accounts for, counting repeats.
function extraLines(a, b) {
  const counts = new Map();
  for (const line of b) counts.set(line, (counts.get(line) ?? 0) + 1);
  const extra = [];
  for (const line of a) {
    const count = counts.get(line) ?? 0;
    if (count > 0) counts.set(line, count - 1);
    else extra.push(line);
  }
  return extra;
}

// Reverse an ordered edit at its unchanged surrounding lines. Order is semantic (last
// rule wins), so never append removed rules at an arbitrary position. Ambiguous or
// overlapping later edits return null and are left for an explicit restore.
function revertLines(current, before, after) {
  if (sameLines(current, after)) return [...before];
  if (sameLines(current, before)) return [...current];
  let start = 0, end = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (end < before.length - start && end < after.length - start
    && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const removed = after.slice(start, after.length - end);
  const inserted = before.slice(start, before.length - end);
  if (!removed.length && !inserted.length) return [...current];
  const left = start ? after[start - 1] : null;
  const right = end ? after[after.length - end] : null;
  if (!removed.length && left === null && right === null) return null;
  const matches = [];
  for (let index = 0; index <= current.length - removed.length; index++) {
    if (left !== null && current[index - 1] !== left) continue;
    if (right !== null && current[index + removed.length] !== right) continue;
    if (removed.every((line, offset) => current[index + offset] === line)) matches.push(index);
  }
  if (matches.length !== 1) return null;
  const result = [...current];
  result.splice(matches[0], removed.length, ...inserted);
  return result;
}

function revertText(current, before, after) {
  const now = current ?? '';
  if (now === (after ?? '')) return before ?? '';
  const lines = revertLines(splitText(now), splitText(before), splitText(after));
  return lines === null ? null : joinText(lines, now);
}

function sameValue(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function compatibleProperty(change, key) {
  return !key || [change.before, change.after].every((value) => value === null
    || value.key.toLowerCase() === key.toLowerCase());
}

// The changes that turn the current state into `next`.
function diffState(current, next) {
  const changes = [];
  if ((next.vault ?? '') !== (current.vault ?? '')) changes.push({ kind: 'vault', before: current.vault ?? null, after: next.vault ?? '' });
  if (!sameLines(next.device, current.device)) changes.push({ kind: 'device', before: [...current.device], after: [...next.device] });
  for (const [path, value] of next.properties) {
    const now = current.property(path);
    if (now !== undefined && !sameValue(now, value)) changes.push({ kind: 'property', path, before: now, after: value });
  }
  return changes;
}

// Plans undoing the entries whose ids are in `targets`. `entries` holds every entry from
// the oldest target to now, newest first: the targets are undone in that order, and the
// renames among them, and the moves of entries that stay in effect, carry older paths forward.
// `current` describes the vault now: { vault, device, property(path), kind(path) }, where
// property returns undefined for a missing note and kind 'file', 'folder' or null.
// Another device's rules are left to that device. A note whose property changed since is
// skipped, unless `force` is set. Items that a drop moved go back, and folders it created are
// removed if empty; when an item cannot go back safely (it is gone, or something else is where it
// was), nothing is planned and `refused` lists why, with or without `force`. Each entry's changes
// are undone last first, so that paths are read where they were at that point of the change.
function planRevert(entries, targets, current, { device = null, force = false } = {}) {
  if (entries.some((entry) => !actionableEntry(entry))) {
    return { changes: [], skipped: [], blocked: true };
  }
  const renames = [];
  let vault = current.vault ?? '';
  let lines = [...current.device];
  const properties = new Map();
  const skipped = new Map();
  const ops = [], refused = [];
  const kind = typeof current.kind === 'function' ? current.kind : () => null;
  const real = (path) => traceOps(ops, path).path ?? null;   // where a planned path is now
  for (const entry of entries) {
    if (entry.type === 'rename') {
      if (typeof entry.from === 'string' && typeof entry.to === 'string') renames.unshift(entry);
      continue;
    }
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    if (!targets.has(entry.id)) {
      renames.unshift(...changes.filter((change) => change?.kind === 'path'));
      continue;
    }
    const later = laterNames(renames);
    const notes = [];   // skips and property results, applied in the entry's own order below
    for (const change of [...changes].reverse()) {
      if (change.kind === 'vault') {
        const next = force ? later.text(change.before) : revertText(vault, later.text(change.before), later.text(change.after));
        if (next === null) notes.unshift({ path: VAULT_RULES_FILE, skip: 'changed' });
        else vault = next;
      } else if (change.kind === 'device') {
        if (entry.device === device) {
          const next = force ? later.lines(change.before) : revertLines(lines, later.lines(change.before), later.lines(change.after));
          if (next === null) notes.unshift({ path: 'device rules', skip: 'changed' });
          else lines = next;
        }
      } else if (change.kind === 'property' && typeof change.path === 'string') {
        const planned = later.path(change.path);
        const path = real(planned);
        const now = path === null ? undefined : properties.has(path) ? properties.get(path) : current.property(path);
        if (now === undefined) notes.unshift({ path: path ?? planned, skip: 'missing' });
        else if (!compatibleProperty(change, current.key) || (!force && !sameValue(now, change.after))) notes.unshift({ path, skip: 'changed' });
        else notes.unshift({ path, value: change.before ?? null });
      } else if (change.kind === 'path') {
        const op = { kind: 'path', from: later.path(change.to), to: later.path(change.from), folder: change.folder };
        const reason = checkOp(ops, op, kind);
        if (reason) refused.push({ path: op.from, reason });
        else ops.push(op);
      } else if (change.kind === 'mkdir') {
        const path = later.path(change.path);
        if (kindAfter(ops, path, kind) === 'folder') ops.push({ kind: 'rmdir', path });
      } else if (change.kind === 'rmdir') {
        const op = { kind: 'mkdir', path: later.path(change.path) };
        const reason = checkOp(ops, op, kind);
        if (reason && reason !== 'present') refused.push({ path: op.path, reason });
        else if (!reason) ops.push(op);
      }
    }
    for (const note of notes) {
      if (note.skip) skipped.set(note.path, note.skip);
      else if (note.path) {
        properties.set(note.path, note.value);
        skipped.delete(note.path);
      }
    }
  }
  if (refused.length) return { changes: [], skipped: [...skipped].map(([path, reason]) => ({ path, reason })), refused };
  return {
    changes: diffState(current, { vault, device: lines, properties }),
    skipped: [...skipped].map(([path, reason]) => ({ path, reason })),
    ...(ops.length ? { ops } : {}),
  };
}

// Plans going back to a saved split: this vault's rules as they were, this device's rules
// when this device saved it, and each note's property as it was; notes that had none lose
// theirs. `renames` are the renames since, oldest first; `current.notes()` lists the notes
// that have the property now.
function planSnapshot(snapshot, renames, current, { device = null } = {}) {
  const move = (entry) => (entry?.kind === 'path' ? safeVaultPath(entry.from) && safeVaultPath(entry.to) : actionableEntry(entry));
  if (!actionableEntry(snapshot) || renames.some((entry) => !move(entry))) {
    return { changes: [], skipped: [], blocked: true };
  }
  const later = laterNames(renames);
  const state = snapshot.state;
  if (current.key && state.property && current.key.toLowerCase() !== state.property.toLowerCase()) {
    return { changes: [], skipped: [], blocked: true };
  }
  const properties = new Map();
  // Explicit nulls distinguish observed notes without a property from notes this device
  // never indexed. Older sparse snapshots restore only their explicitly recorded paths.
  const wanted = new Map(Object.entries(state.properties).map(([path, value]) => [later.path(path), value]));
  const skipped = [];
  for (const [path, value] of wanted) {
    if (current.property(path) === undefined) skipped.push({ path, reason: 'missing' });
    else if (!compatibleProperty({ before: value, after: null }, current.key)) skipped.push({ path, reason: 'changed' });
    else properties.set(path, value);
  }
  const lines = snapshot.device === device && Array.isArray(state.device) ? later.lines(state.device) : [...current.device];
  return { changes: diffState(current, { vault: later.text(state.vault), device: lines, properties }), skipped };
}

// How many lines a rules change added and removed, blank lines aside.
function lineCounts(change) {
  const lines = (value) => (Array.isArray(value) ? value : splitText(value)).filter((line) => typeof line === 'string' && line.trim());
  if (!change) return [0, 0];
  const before = lines(change.before), after = lines(change.after);
  return [extraLines(after, before).length, extraLines(before, after).length];
}

function formatList(paths, limit = 3) {
  const shown = paths.slice(0, limit);
  return T.list(shown, paths.length - shown.length);
}

// A date and time in the local time zone, as 2026-10-18 14:03.
function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// A one-line description of an entry, in the reader's language.
function describeEntry(entry, byId = new Map(), device = null, seen = new Set()) {
  const text = T.entry;
  if (seen.has(entry.id)) return text.unknown;
  seen.add(entry.id);
  const items = () => formatList((Array.isArray(entry.items) ? entry.items : []).filter((item) => typeof item?.path === 'string').map((item) => item.path));
  if (entry.v > HISTORY_VERSION) return text.unknown;
  switch (entry.type) {
    case 'move': return text.move(T.section[entry.section] ?? entry.section, items());
    case 'create': return text.create(T.section[entry.section] ?? entry.section, items());
    case 'fold': {
      if (entry.as === 'audit') return entry.record === false ? text.unaudit(items()) : text.audit(items());
      return entry.record === false ? text.unfold(items()) : text.fold(items());
    }
    case 'drop': return entry.archive ? text.archive(items()) : text.drop(entry.target || T.vaultRoot, items());
    case 'rules': {
      const change = (Array.isArray(entry.changes) ? entry.changes : []).find((item) => item && (item.kind === 'vault' || item.kind === 'device'));
      const [added, removed] = lineCounts(change);
      return change?.kind === 'device' ? text.deviceRules(entry.device === device, added, removed) : text.vaultRules(added, removed);
    }
    case 'share': return text.share;
    case 'resolve': return text.resolve;
    case 'undo': {
      // Undoing an undo applies the change again.
      const target = byId.get(entry.undoes);
      if (target?.type === 'undo') {
        const original = byId.get(target.undoes);
        return text.redo(original ? describeEntry(original, byId, device, seen) : null);
      }
      return text.undo(target ? describeEntry(target, byId, device, seen) : null);
    }
    case 'restore': {
      if (entry.snapshot) return text.restoreSnapshot(byId.get(entry.snapshot)?.name ?? null);
      const target = byId.get(entry.before);
      return text.restoreBefore(target ? formatTime(target.time) : null);
    }
    case 'snapshot': return entry.auto === 'first' ? text.first : text.snapshot(entry.name ?? null);
    case 'rename': return text.rename(entry.from, entry.to);
    default: return text.unknown;
  }
}

/* ---------- Classification ---------- */

function isRoot(item) {
  return item instanceof TFolder && (typeof item.isRoot === 'function' ? item.isRoot() : item.path === '/');
}

function isNote(item) {
  return item instanceof TFile && item.extension === 'md';
}

function kindOf(item) {
  if (isNote(item)) return 'note';
  return item instanceof TFolder ? 'folder' : 'file';
}

function describe(item) {
  return { path: item.path, name: item.name, folder: item instanceof TFolder };
}

// Reads a front matter key without regard to case, as Obsidian's property names do.
function propertyValue(frontmatter, key) {
  if (!frontmatter) return undefined;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? undefined : frontmatter[actual];
}

// The same, as { key, value } with the key as the note spells it, or null.
function propertyEntry(frontmatter, key) {
  if (!frontmatter) return null;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? null : { key: actual, value: frontmatter[actual] };
}

// The keys that come before the section property in the suite's canonical property order (orbit-collab-core's
// properties.js ORDER, which puts `workspace` after the orbit_* keys and before aliases, tags, cssclasses and sources).
const KEYS_BEFORE_SECTION = new Set(['added', 'updated', 'author', 'agent', 'origin', 'status', 'orbit_reviewers',
  'orbit_review', 'orbit_review_round', 'orbit_review_decision', 'orbit_kind', 'orbit_owner', 'orbit_member',
  'orbit_folder_token', 'orbit_permission', 'orbit_editors', 'orbit_assignees', 'orbit_status', 'orbit_priority',
  'orbit_due', 'orbit_decision', 'orbit_document_id']);

// Sets a property in front matter: in place when the key is there, else right after the last key that comes before it
// in the canonical order (first when there is none). Other keys keep their order. `order` is Orbit Identity's canonical
// order (api.properties.order, lower-case keys) when it runs; a key it does not list goes last. Without it, the keys
// that this file knows to come before the section property.
function placeProperty(frontmatter, key, value, order = null) {
  if (Object.hasOwn(frontmatter, key)) { frontmatter[key] = value; return; }
  const entries = Object.entries(frontmatter);
  const rank = (name) => { const index = order.indexOf(name.toLowerCase()); return index < 0 ? order.length : index; };
  const before = !order ? (name) => KEYS_BEFORE_SECTION.has(name.toLowerCase())
    : rank(key) === order.length ? () => true : (name) => rank(name) < rank(key);
  let at = 0;
  entries.forEach(([name], index) => { if (before(name)) at = index + 1; });
  entries.splice(at, 0, [key, value]);
  for (const [name] of entries) delete frontmatter[name];
  for (const [name, item] of entries) frontmatter[name] = item;
}

// The kind one tag names: 'record' for orbit/log and its child tags, 'audit' for orbit/agent and its, else null.
function kindOfTag(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replace(/^#+/, '').toLowerCase();
  for (const [name, kind] of TAG_KINDS) if (tag === name || tag.startsWith(`${name}/`)) return kind;
  return null;
}

// The kind a note's front matter tags give it: 'record' for orbit/log, 'audit' for orbit/agent, or null. Reads `tags`
// or `tag` (any case), as a list or as text separated by commas or spaces, with or without '#'; inline tags never count.
function tagKindOf(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object') return null;
  const raw = propertyValue(frontmatter, 'tags') ?? propertyValue(frontmatter, 'tag');
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : [];
  for (const value of list) {
    const kind = kindOfTag(value);
    if (kind) return kind;
  }
  return null;
}

// Sets a note's kind by its tags, in place: `set` true adds the kind's tag (orbit/log or orbit/agent) unless one of its
// tags is there and drops the other kind's tags; false drops the kind's tags. Other tags stay. The list goes to the
// note's own `tags` or `tag` key (any case, `tags` when it has neither, placed by `order` as placeProperty places keys);
// an empty list removes the key.
function setKindTag(frontmatter, kind, set, order = null) {
  const keys = Object.keys(frontmatter);
  const key = keys.find((name) => name.toLowerCase() === 'tags') ?? keys.find((name) => name.toLowerCase() === 'tag') ?? 'tags';
  const raw = frontmatter[key];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/).filter(Boolean) : raw == null ? [] : [raw];
  const kept = list.filter((value) => {
    const own = kindOfTag(value);
    return !own || (set ? own === kind : own !== kind);
  });
  if (set && !kept.some((value) => kindOfTag(value) === kind)) kept.push(TAG_KINDS.find(([, each]) => each === kind)[0]);
  if (kept.length) placeProperty(frontmatter, key, kept, order);
  else delete frontmatter[key];
  return frontmatter;
}

// Whether a review row of Orbit Identity (api.reviews: state, reviewers and authors, decided by the suite's reviewState
// for a page Identity reviews) waits for `login`, by the rule of Orbit Board's Reviews tab (orbit-board/src/reviews-panel.js
// waitingFor): its reviewers while it is pending or revised, its authors while changes are requested, nobody once it is
// approved. A row that says so itself (`waiting`, from an Identity that decides it) is taken at its word.
function waitingFor(row, login) {
  if (!row || !login) return false;
  if (typeof row.waiting === 'boolean') return row.waiting;
  const names = (list) => Array.isArray(list) && list.includes(login);
  return row.state === 'pending' || row.state === 'revised' ? names(row.reviewers) : row.state === 'changes-requested' && names(row.authors);
}

// What Identity's review row of a path says for `login`: { state, round } while the page waits for them, else null. Identity
// throws for a path it leaves out of reviews (archived, excluded, outside the scanned scope): such a page waits for nobody.
function reviewWait(reviews, path, login) {
  let row;
  try {
    row = reviews.get(path);
  } catch {
    return null;
  }
  if (!waitingFor(row, login)) return null;
  return { state: row.state, round: Number.isSafeInteger(row.round) && row.round > 1 ? row.round : 1 };
}

// Whether a note can be under review: only front matter with `orbit_reviewers` is (orbit-collab-core/review-state.js).
function namesReviewers(frontmatter) {
  return Boolean(frontmatter) && typeof frontmatter === 'object' && Object.hasOwn(frontmatter, 'orbit_reviewers');
}

// The front matter fields that decide a page's review and whom it waits for (reviewState and documentAuthors): a note is
// asked about again only when one of them changed, so an edit of its text costs one comparison.
function reviewKey(frontmatter) {
  const { origin, status, orbit_reviewers, orbit_review, orbit_review_round, Author, orbit_author } = frontmatter ?? {};
  return JSON.stringify([origin, status, orbit_reviewers, orbit_review, orbit_review_round, Author, orbit_author]);
}

// The order in which a pane's tree lists two files, by their paths: folder by folder, folders before files, names that
// begin with a date newest first while `newest` (setting newestFirst) is on, other names alphabetically.
function treeOrder(a, b, newest = true) {
  const left = String(a).split('/'), right = String(b).split('/');
  for (let at = 0; at < Math.min(left.length, right.length); at++) {
    if (left[at] === right[at]) continue;
    const folder = at < left.length - 1, other = at < right.length - 1;
    if (folder !== other) return folder ? -1 : 1;
    const x = folder ? left[at] : left[at].replace(/\.md$/i, ''), y = other ? right[at] : right[at].replace(/\.md$/i, '');
    const dx = newest ? dateKey(x) : null, dy = newest ? dateKey(y) : null;
    if (dx !== null && dy !== null && dx !== dy) return dx < dy ? 1 : -1;
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) || (x < y ? -1 : 1);
  }
  return left.length - right.length;
}

function toSection(value) {
  if (Array.isArray(value) && value.length === 1) value = value[0];
  if (typeof value !== 'string') return null;
  const section = value.trim().toLowerCase();
  return SECTIONS.includes(section) ? section : null;
}

// Decides which section every file and folder belongs to, and which folders each section
// shows. Results are cached until the vault, the rules or a section property changes.
class Classifier {
  constructor({ readProperty, isDisplayable, hiddenDefault = () => null, readTagKind = () => null }) {
    this.readProperty = readProperty;     // (TFile) => the raw property value, or undefined
    this.readTagKind = readTagKind;       // (note) => 'record' or 'audit' from its front matter tags, or null
    this.tagKinds = new WeakMap();        // note => the kind its tags named when last read
    this.isDisplayable = isDisplayable;   // (TFile) => whether Files shows the file at all
    this.hiddenDefault = hiddenDefault;   // (item) => the section a hidden item takes by default, or null
    this.rules = [];
    this.kinds = [];                      // the record and audit lines: `record: <pattern>`, `audit: <pattern>`
    this.pending = new Map();             // item => { section, expect, value, timer }, until the note's property is read back
    this.properties = new WeakMap();      // note => the section its property named when last read
    this.sections = new Map();
    this.kindStates = new Map();          // item => 'record', 'audit' or null
    this.kindMasks = new Map();           // folder => { none, record, audit }: the sections it holds items of each kind for
    this.generation = 0;                  // counts invalidations, so that totals worked out elsewhere know when to redo them
  }

  setRules(lines) {
    this.rules = parseRules(lines);
    this.kinds = parseKindRules(lines);
    this.invalidate();
  }

  invalidate() {
    this.sections.clear();
    this.kindStates.clear();
    this.kindMasks.clear();
    this.generation += 1;
  }

  // Forgets only what one item's creation, deletion or rename can change: what is known about the item (and everything
  // inside it, whose paths changed with it) and the masks of `folders` (its folder now and before) and the folders above
  // them. Rules match paths, so nothing else changes.
  forget(item, folders = []) {
    const drop = (each) => {
      this.sections.delete(each);
      this.kindStates.delete(each);
      this.kindMasks.delete(each);
      if (each instanceof TFolder) for (const child of each.children) drop(child);
    };
    if (item) drop(item);
    for (const start of folders) for (let folder = start; folder; folder = folder.parent) this.kindMasks.delete(folder);
    this.generation += 1;
  }

  propertySection(file) {
    const section = toSection(this.readProperty(file));
    this.properties.set(file, section);
    return section;
  }

  // The section an item names for itself: a pending move, its property, then the rules.
  ownSection(item, { property = true, skipPath = null } = {}) {
    if (isStoreRoot(item.path)) return AGENT;
    if (property) {
      const pending = this.pending.get(item);
      if (pending) return pending.section;
      if (isNote(item)) {
        const section = this.propertySection(item);
        if (section) return section;
      }
    }
    return ruleSection(this.rules, describe(item), skipPath);
  }

  parentSection(item) {
    const parent = item.parent;
    return parent && !isRoot(parent) ? this.sectionOf(parent) : HUMAN;
  }

  // Where an item goes when nothing of its own places it: a hidden item shown by default
  // takes the default section of hidden items, anything else its folder's section.
  fallbackSection(item) {
    return this.hiddenDefault(item) ?? this.parentSection(item);
  }

  sectionOf(item) {
    if (!item || isRoot(item)) return HUMAN;
    let section = this.sections.get(item);
    if (!section) {
      section = this.ownSection(item) ?? this.fallbackSection(item);
      this.sections.set(item, section);
    }
    return section;
  }

  // Where a note would be without its own property: its own rules, then the defaults.
  inheritedSection(item) {
    return this.ownSection(item, { property: false }) ?? this.fallbackSection(item);
  }

  // What decides an item's section: a pending move, the note's property, a rule for the
  // item itself or the nearest folder above it, the default section of the hidden item it
  // is or is in, or nothing, which leaves it Human.
  explain(item) {
    const section = this.sectionOf(item);
    if (this.pending.has(item)) return { section, by: 'pending' };
    if (isNote(item)) {
      const value = this.propertySection(item);
      if (value) return { section, by: 'property', value };
    }
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const folder = level === item ? null : level.path;
      if (isStoreRoot(level.path)) return { section, by: 'store', folder };
      const rule = ruleMatch(this.rules, describe(level));
      if (rule) return { section, by: level === item ? 'rule' : 'folder', rule, folder };
      if (this.hiddenDefault(level)) return { section, by: 'hidden', folder };
    }
    return { section, by: 'default' };
  }

  // Bit 1: the folder has something for Agent; bit 2: for Human, of any kind (see masksOf).
  maskOf(folder) {
    const masks = this.masksOf(folder);
    return masks.none | masks.record | masks.audit;
  }

  shows(item, section) {
    return item instanceof TFolder ? (this.maskOf(item) & BIT[section]) !== 0 : this.sectionOf(item) === section;
  }

  // The section that a reveal should go to: a file's own, or for a folder Human first.
  revealSection(item) {
    if (!(item instanceof TFolder)) return this.sectionOf(item);
    return this.shows(item, HUMAN) ? HUMAN : AGENT;
  }

  /* Records and audits keep their section and their folder; the lists show them only in their own mode. */

  // An item's kind: 'record' (a log), 'audit' (an agent document) or null for an ordinary item. A note's front matter
  // tag decides first; then the last record or audit line that matches the item itself, else its folder's kind.
  kindOf(item) {
    if (!item || isRoot(item)) return null;
    let kind = this.kindStates.get(item);
    if (kind === undefined) {
      const tagged = isNote(item) ? this.tagKindOf(item) : null;
      if (tagged) kind = tagged;
      else {
        const own = ruleKind(this.kinds, describe(item));
        kind = own === undefined ? this.kindOf(item.parent) : own;
      }
      this.kindStates.set(item, kind);
    }
    return kind;
  }

  // The kind a note's tags give it, read again from the metadata cache and remembered for change checks.
  tagKindOf(file) {
    let kind = null;
    try { kind = this.readTagKind(file) ?? null; } catch { kind = null; }
    if (!KINDS.includes(kind)) kind = null;
    this.tagKinds.set(file, kind);
    return kind;
  }

  isRecord(item) {
    return this.kindOf(item) === 'record';
  }

  // For each kind (`none` for ordinary items), bit 1: the folder holds such an item for Agent; bit 2: for Human. An empty
  // folder counts for its own section and kind, so empty folders do not disappear; a folder that holds only files no
  // list shows (hidden file types, unsupported files) counts for nothing and is not listed.
  masksOf(folder) {
    let masks = this.kindMasks.get(folder);
    if (masks === undefined) {
      masks = { none: 0, record: 0, audit: 0 };
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          const inner = this.masksOf(child);
          for (const key of Object.keys(masks)) masks[key] |= inner[key];
        } else if (this.isDisplayable(child)) {
          masks[this.kindOf(child) ?? 'none'] |= BIT[this.sectionOf(child)];
        }
      }
      if (folder.children.length === 0) masks[this.kindOf(folder) ?? 'none'] = BIT[this.sectionOf(folder)];
      this.kindMasks.set(folder, masks);
    }
    return masks;
  }

  // Whether a section lists an item in a mode: null lists ordinary items, 'record' only records and 'audit' only
  // audits, each with the folders that lead to them.
  visible(item, section, mode = null) {
    if (item instanceof TFolder) return (this.masksOf(item)[mode ?? 'none'] & BIT[section]) !== 0;
    return this.sectionOf(item) === section && (this.kindOf(item) ?? null) === (mode ?? null);
  }

  // Why an item has its kind: the line for it or for the nearest folder above it, or, for an ordinary folder, that
  // everything it holds in its section is a record or an audit.
  explainKind(item) {
    const kind = this.kindOf(item);
    if (isNote(item) && kind && this.tagKinds.get(item) === kind) return { kind, tag: TAG_KINDS.find(([, each]) => each === kind)[0] };
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const rule = ruleMatch(this.kinds, describe(level));
      if (rule) return { kind, rule, folder: level === item ? null : level.path };
    }
    const section = this.revealSection(item);
    if (item instanceof TFolder && this.shows(item, section) && !this.visible(item, section)) return { kind, only: true };
    return { kind };
  }
}

/* ---------- Patching ---------- */

// Replaces object[name] with factory(original) and returns an uninstaller. If something
// else wraps the method after us, uninstalling keeps its wrapper and turns ours into a
// pass-through, so neither change is lost.
function wrapMethod(object, name, factory) {
  const original = object[name];
  const hadOwn = Object.prototype.hasOwnProperty.call(object, name);
  const replacement = factory(original);
  let active = true;
  const wrapper = function (...args) {
    return (active ? replacement : original).apply(this, args);
  };
  object[name] = wrapper;
  return () => {
    active = false;
    if (object[name] !== wrapper) return;
    if (hadOwn) object[name] = original;
    else delete object[name];
  };
}

/* ---------- Views ---------- */

// Shown in place of the Agent section when the core Files plugin is off.
class UnavailableView extends ItemView {
  constructor(leaf, type = AGENT_VIEW) {
    super(leaf);
    this.type = type;
  }

  getViewType() { return this.type; }
  getDisplayText() { return T.section[AGENT]; }
  getIcon() { return ICONS[AGENT]; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: 'split-explorer-unavailable', text: T.coreDisabled });
  }
}

// Asks before a restore, listing what it changes.
class ConfirmModal extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options;   // { title, lines, items, confirm, onConfirm }
  }

  onOpen() {
    const { title, lines, items = [], confirm, onConfirm } = this.options;
    this.titleEl.setText(title);
    for (const line of lines.slice(0, 1)) this.contentEl.createEl('p', { text: line });
    if (items.length) {
      this.contentEl.createEl('p', { text: T.confirmChanges });
      const list = this.contentEl.createEl('ul');
      for (const item of items) list.createEl('li', { text: item });
    }
    for (const line of lines.slice(1)) this.contentEl.createEl('p', { cls: 'setting-item-description', text: line });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(T.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(confirm).setCta().onClick(async () => {
        this.close();
        await onConfirm();
      }));
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Asks for an optional name before saving the current split.
class SnapshotModal extends Modal {
  constructor(app, onSave) {
    super(app);
    this.onSave = onSave;
    this.name = '';
  }

  onOpen() {
    this.titleEl.setText(T.snapshotTitle);
    this.contentEl.createEl('p', { cls: 'setting-item-description', text: T.saveSplitDesc });
    const save = async () => {
      this.close();
      await this.onSave(this.name.trim());
    };
    new Setting(this.contentEl)
      .setName(T.snapshotName)
      .addText((text) => {
        text.setPlaceholder(T.snapshotPlaceholder).onChange((value) => { this.name = value; });
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            save();
          }
        });
        window.setTimeout(() => text.inputEl.focus(), 0);
      });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(T.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(T.save).setCta().onClick(save));
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Every recorded change, newest first, with Undo and Restore.
class HistoryModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.limit = HISTORY_PAGE;
    this.refresh = () => this.render();
  }

  onOpen() {
    this.modalEl.addClass('split-explorer-history-modal');
    this.titleEl.setText(T.modalTitle);
    this.plugin.historyViews.add(this.refresh);
    this.render();
  }

  onClose() {
    this.plugin.historyViews.delete(this.refresh);
    this.contentEl.empty();
    this.plugin.settleGit();
  }

  async render() {
    const entries = await this.plugin.loadHistory();
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('p', { cls: 'setting-item-description', text: T.modalDesc });
    if (!this.plugin.settings.history) contentEl.createEl('p', { cls: 'split-explorer-warning', text: T.historyOffNote });
    if (this.plugin.historyReadFailed) contentEl.createEl('p', { cls: 'split-explorer-warning', text: T.historyBlocked });
    new Setting(contentEl)
      .setName(T.saveSplit)
      .setDesc(T.saveSplitDesc)
      .addButton((button) => button.setButtonText(T.save).onClick(() => this.plugin.promptSnapshot()));
    const listed = entries.filter((entry) => entry.type !== 'rename');
    const list = contentEl.createDiv({ cls: 'split-explorer-history-list' });
    if (listed.length === 0) list.createEl('p', { cls: 'setting-item-description', text: T.recentNone });
    const add = (build) => {
      const setting = new Setting(list);
      build(setting);
      return setting;
    };
    this.plugin.renderEntries(add, listed.slice(0, this.limit), entries);
    if (listed.length > this.limit) {
      new Setting(contentEl).addButton((button) => button.setButtonText(T.more).onClick(() => {
        this.limit += HISTORY_PAGE;
        this.render();
      }));
    }
  }
}

// Suggests the vault's files and folders while a path is typed.
class PathSuggest extends AbstractInputSuggest {
  constructor(app, inputEl, onPick) {
    super(app, inputEl);
    this.vault = app.vault;
    this.onPick = onPick;
  }

  getSuggestions(query) {
    const wanted = query.trim().toLowerCase();
    return this.vault.getAllLoadedFiles()
      .filter((item) => !isRoot(item) && item.path.toLowerCase().includes(wanted))
      .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
      .slice(0, 30);
  }

  renderSuggestion(item, el) {
    el.setText(item instanceof TFolder ? `${item.path}/` : item.path);
  }

  selectSuggestion(item) {
    this.setValue(item.path);
    this.onPick(item.path);
    this.close();
  }
}

/* ---------- Plugin ---------- */

class SplitExplorerPlugin extends Plugin {
  async onload() {
    // Turned on after Obsidian finished loading: an update through Orbit Sync, or the plugin turned off and on.
    this.reloaded = Boolean(this.app.workspace?.layoutReady);
    this.settings = sanitizeSettings(await this.loadData());
    this.applyLanguage();
    this.savedSettings = sanitizeSettings(this.settings);
    this.settingsWrite = Promise.resolve(true);
    this.deviceId = this.loadDeviceId();
    this.classifier = new Classifier({
      readProperty: (file) => propertyValue(this.app.metadataCache.getFileCache(file)?.frontmatter, this.settings.property),
      isDisplayable: (file) => !this.hidesExtension(file)
        && (this.app.viewRegistry.isExtensionRegistered(file.extension) || Boolean(this.app.vault.getConfig('showUnsupportedFiles'))),
      hiddenDefault: (item) => this.hiddenDefaultSection(item.path),
      readTagKind: (file) => tagKindOf(this.app.metadataCache.getFileCache(file)?.frontmatter),
    });
    this.vaultText = await this.readVaultRules();   // the text of .split-explorer, or null
    this.persistedVaultText = this.vaultText;
    this.vaultConflict = hasConflict(this.vaultText);
    this.vaultWrite = Promise.resolve();
    this.reloadVaultRules = debounce(() => this.loadVaultRules(), 100, true);
    this.classifier.setRules(this.allRules());
    this.agentViews = new WeakSet();
    this.middleViews = new WeakSet();      // the middle panes of the Panes layout
    this.splitActive = false;
    this.patched = false;
    this.writes = new Map();             // note => its latest property write, so writes run in order
    this.iconicWatches = new Map();      // Agent view => { observer, repaint }
    this.unwrapIconic = null;
    this.dropContainers = new WeakSet(); // section containers that already handle drops
    this.dragSection = null;             // the section a drag started in, until it ends
    this.ownMoves = new Set();           // moves this plugin is making: their rule lines follow in the same change
    this.dropping = false;               // a drop, undo or restore that moves items is running
    this.moveQueue = Promise.resolve();  // drops, section moves, undos and restores run one after another
    // Per pane ('upper', 'middle', 'agent'): the path of the folder new items go into, the folder of the row last clicked,
    // right-clicked or focused there ('' for the vault root, which only maintainers can choose). Kept until the pane
    // shows another folder, the folder goes or leaves the pane, or the pane's empty area is right-clicked.
    this.targets = {};
    this.headerViews = new WeakSet();    // explorer views whose header buttons are watched
    this.headerClick = null;             // the explorer view whose header button is being clicked
    this.created = new WeakMap();        // item => the pane view that lists it, for items the file manager created (claimCreated)
    this.app.saveLocalStorage(LEGACY_RECORDS_KEY, null);   // 0.1.0 development builds kept unfolded folders here
    this.scopes = this.loadScopes();     // { upper, middle }: the folder each pane shows, '' for all of its folders
    this.splitOff = this.app.loadLocalStorage(SPLIT_OFF_KEY) === '1';   // the split is off in Panes
    this.modes = { upper: {}, middle: {}, agent: {} };   // per pane: { record, audit, review }, which switches are on
    // 待审阅: the notes whose front matter names reviewers, each with the review fields last read and, while it waits for
    // this member, its state and round as Orbit Identity's api.reviews describes the page. Collected by one pass over the
    // metadata cache once the member is known, then kept per note on `changed`, `rename` and `delete`; the notes that
    // change in a burst are asked about once, REVIEW_MS later (flushReviews), never by a vault walk per event.
    this.reviewNotes = new Map();          // note => { key, path, wait: { state, round } | null }
    this.reviewsCollected = false;
    this.reviewLogin = null;               // the member the waits were worked out for, null while unknown
    this.reviewSource = null;              // the Identity review service they were asked of
    this.reviewDirty = new Set();          // notes to ask about again
    this.reviewTimer = null;
    this.reviewVersion = 0;                // counts changes of the waiting pages, for the panes' lists and counts
    this.reviewLists = new Map();          // explorer view => its 待审阅 list: { el, scroll, signature, pages, shown, observer }
    this.reveals = this.loadReveals();   // 'record:<folder>' and 'audit:<folder>': folders that show their own records or audits
    // The Agent pane shows only its row. A device that never used the robot (neither key stored) starts folded; '0' is
    // unfolded, which builds before this one read as unfolded too.
    const folded = this.app.loadLocalStorage(AGENT_FOLD_KEY);
    this.agentFolded = folded === '1' || (folded == null && this.app.loadLocalStorage(AGENT_HEIGHT_KEY) == null);
    this.foldGuards = new Map();         // Agent tab group => uninstaller of the guard that keeps its stored height
    this.lastPane = 'upper';             // the pane focused last, for the commands
    this.rows = new Map();               // explorer view => its pane row: folder icons and actions
    this.modeButtons = new Map();        // explorer view => { record, audit }: its header buttons in Two lists
    this.memberShown = new WeakSet();    // views that opened the member's folders since their member root was chosen
    this.unified = this.app.loadLocalStorage(UNIFIED_KEY) === '1';   // the left sidebar shows one classic tree (per device)
    this.relisting = new Set();          // notes whose section or kind changed, listed again together (relistSoon)
    this.relistTimer = null;
    this.dirtyFolders = new Map();       // explorer view => folder paths to list again on the next frame (vault events)
    this.dirtyFrame = null;
    this.carried = [];                   // { from, to } of folder renames whose contents' rename events follow at once
    this.maintainers = undefined;        // logins from <Tools>/obsidian/sync.json, lower case; undefined until read, null without a team
    this.login = null;                   // the member's login from Orbit Identity, lower case; null while unknown
    this.paneCache = null;               // { generation, switcher, upper, middle, tops }: the panes' folders for one classification
    this.hover = null;                   // { el, folder, timer }: the closed folder a drag hovers over
    this.diagnostics = this.app.orbitDiagnostics?.version === 1 ? this.app.orbitDiagnostics : null;
    this.diagnostics?.attach?.(PLUGIN_ID);
    this.repairPanes = debounce(() => this.ensurePanes(), 1000, true);
    // For the other plugins: the section an item is listed in ('human' or 'agent', or null for a bad path), whether
    // it is a record (true or false, or null for a bad path) and its kind ('record', 'audit' or null).
    this.api = Object.freeze({
      version: 3,
      sectionOf: (path) => this.apiSection(path),
      isRecord: (path) => {
        const state = this.apiKind(path);
        return state ? state.kind === 'record' : null;
      },
      kindOf: (path) => this.apiKind(path)?.kind ?? null,
      // Read-only, for folder maps (Orbit Diagrams): in the Panes layout, the top-level folder paths of each pane,
      // { upper, middle, agent }; null in another layout or while the split is off. Not versioned: check that it exists.
      paneFolders: () => this.apiPaneFolders(),
    });

    this.historyCache = null;            // the entries of every history file, newest first, until one changes
    this.historyNames = null;            // the paths kept entries name (namedPaths), once the history was read
    this.historyTails = new Map();       // history file => its size after this device's last append (it ends with a line break)
    this.historyStore = await this.findStore();   // the suite store's root in layout 2, where the history goes, or null
    this.historyExists = await this.hasHistory();
    this.historyWrite = Promise.resolve();
    this.historyViews = new Set();       // redraws for the open history window and settings
    this.sequence = 0;
    this.historyTime = 0;
    this.historyChanged = debounce(() => {
      this.historyCache = null;
      this.historyExists = true;
      for (const redraw of this.historyViews) redraw();
    }, 200, true);
    this.notifyGit = debounce(() => this.nudgeGit(), 1000, true);
    this.moveHistorySoon = debounce(() => { void this.moveHistory(); }, 2000, true);
    this.gitTimerAway = false;           // a change was made while another window was active

    this.installHidden();

    this.registerView(AGENT_VIEW, (leaf) => this.createPaneView(leaf, 'agent'));
    this.registerView(MIDDLE_VIEW, (leaf) => this.createPaneView(leaf, 'middle'));
    this.settingTab = new SplitExplorerSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.addCommand({ id: 'show-agent-section', name: T.showAgent, callback: () => this.showAgent() });
    for (const section of SECTIONS) {
      this.addCommand({
        id: `move-to-${section}`,
        name: T.moveActive[section],
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          if (!this.splitActive || !file || this.classifier.sectionOf(file) === section) return false;
          if (!checking) this.moveItems([file], section);
          return true;
        },
      });
    }
    for (const kind of KINDS) {
      this.addCommand({
        id: kind === 'record' ? 'show-records' : 'show-audits',
        name: T.modeCommand[kind],
        checkCallback: (checking) => {
          if (!this.splitActive) return false;
          if (!checking) {
            const view = this.paneView(this.lastPane) ?? this.paneView('upper');
            if (view) this.setMode(view, kind, !this.modeOf(view)[kind]);
          }
          return true;
        },
      });
    }
    this.addCommand({
      id: 'show-review',
      name: T.reviewCommand,
      checkCallback: (checking) => {
        const view = this.paneView(this.lastPane === 'agent' ? 'upper' : this.lastPane) ?? this.paneView('upper');
        if (!view || !this.reviewable(view)) return false;
        if (!checking) this.setReview(view, !this.modeOf(view).review);
        return true;
      },
    });
    this.addCommand({
      id: 'toggle-unified-view',
      name: T.viewSwitchCommand,
      checkCallback: (checking) => {
        if (!this.canUnify()) return false;
        if (!checking) this.setUnified(!this.unified);
        return true;
      },
    });
    this.addCommand({
      id: 'move-to-folder',
      name: T.moveToCommand,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) this.pickFolder([file]);
        return true;
      },
    });
    this.addCommand({ id: 'undo-last-change', name: T.undoLast, callback: () => this.undoLast() });
    this.addCommand({ id: 'show-history', name: T.showHistory, callback: () => new HistoryModal(this.app, this).open() });
    this.addCommand({ id: 'save-split', name: T.saveSplit, callback: () => this.promptSnapshot() });
    this.app.workspace.onLayoutReady(() => this.start());
  }

  onunload() {
    this.hiddenActive = false;
    this.unloading = true;
    for (const timer of this.timers ?? []) window.clearTimeout(timer);
    window.clearTimeout(this.relistTimer);
    window.clearTimeout(this.reviewTimer);
    if (this.dirtyFrame) window.cancelAnimationFrame(this.dirtyFrame);
    this.stopHover();
    this.topSwitch?.remove();
    document.body?.removeClass?.('split-explorer-unified');
    for (const el of this.unifiedHidden ?? []) el.removeClass?.('split-explorer-unified-hidden');
    this.diagnostics?.detach?.(PLUGIN_ID);
    this.settingTab?.cancelSaves();
    this.reloadVaultRules?.cancel?.();
    this.repairPanes?.cancel?.();
    this.historyChanged?.cancel?.();
    this.notifyGit?.cancel?.();
    this.moveHistorySoon?.cancel?.();
    for (const { observer } of this.iconicWatches.values()) observer.disconnect();
    this.unwrapIconic?.();
    for (const { timer } of this.classifier.pending.values()) window.clearTimeout(timer);
    for (const view of this.explorerViews()) {
      this.undecorate(view);
      view.requestSort();
    }
    for (const leaf of this.paneLeaves()) leaf.parent?.containerEl?.removeClass?.('split-explorer-pane-group', 'split-explorer-pane-folded');
    for (const [group, uninstall] of this.foldGuards) this.unguardFold(group, uninstall);
    this.forgetHidden();
  }

  async start() {
    this.watchVaultEvents();
    this.registerEvents();
    if (this.isPanes()) {
      if (!this.splitOff) {
        if (this.reloaded) {
          await this.waitForPanes();
          // Whatever Obsidian reopens after this check still meets the repair in updateSplit.
          this.later(() => this.updateSplit(), 2000);
        }
        await this.ensurePanes();
      }
    } else if (!this.app.loadLocalStorage(SET_UP_KEY)) {
      this.app.saveLocalStorage(SET_UP_KEY, '1');
      if (this.agentLeaves().length === 0) await this.showAgentSection(false);
    }
    const view = this.explorerViews()[0];
    if (view) this.patchExplorer(Object.getPrototypeOf(view));
    this.patchRevealCommand();
    this.watchCreation();
    this.updateSplit(true);
    this.showMemberFolders();
    if (this.vaultConflict) new Notice(T.conflictNotice, 10e3);
    this.syncHidden();
    this.tidying = this.tidyHistory();
    void this.loadMaintainers().then(() => this.moveHistorySoon());
    void this.loadProtection();
    void this.refreshLogin().then(() => this.loadReviews());
    // Iconic sets up its explorer support only once the layout is ready, after this runs, and may be turned on later.
    // Instead of a timer that runs all the time, the panes look for it a few times after startup, after every layout
    // change (decorate) and whenever a plugin is turned on.
    for (const delay of [1000, 4000, 12000]) this.later(() => this.watchIconicAll(), delay);
    const plugins = this.app.plugins;
    if (typeof plugins?.enablePlugin === 'function') {
      const plugin = this;
      this.register(wrapMethod(plugins, 'enablePlugin', (original) => async function (...args) {
        const result = await original.apply(this, args);
        plugin.later(() => { plugin.watchIconicAll(); void plugin.refreshLogin(); }, 500);
        return result;
      }));
    }
  }

  // A timeout that unloading clears.
  later(callback, delay) {
    this.timers = this.timers ?? new Set();
    const timer = window.setTimeout(() => {
      this.timers.delete(timer);
      if (!this.unloading) callback();
    }, delay);
    this.timers.add(timer);
    return timer;
  }

  watchIconicAll() {
    for (const view of this.explorerViews()) {
      if (this.agentViews.has(view) || this.middleViews.has(view)) this.watchIconic(view);
    }
  }

  // Reports an error, a warning or a slow operation to the suite's diagnostics, when Orbit Collab provides them. Never
  // passes note text: paths, counts and timings only.
  report(level, event, ms, data) {
    try {
      this.diagnostics?.push?.({ plugin: PLUGIN_ID, build: this.manifest?.version, level, event, ...(Number.isFinite(ms) ? { ms } : {}), ...(data === undefined ? {} : { data }) });
    } catch {
      // Diagnostics never break the explorer.
    }
  }

  // Times `task` and reports it when it took at least SLOW_MS.
  timed(event, task, data) {
    const start = performance.now();
    const done = () => {
      const ms = performance.now() - start;
      if (ms >= SLOW_MS) this.report('perf', event, ms, typeof data === 'function' ? data() : data);
    };
    let result;
    try {
      result = task();
    } catch (error) {
      done();
      throw error;
    }
    if (result && typeof result.then === 'function') return result.finally(done);
    done();
    return result;
  }

  registerEvents() {
    const { vault, metadataCache, workspace } = this.app;
    // Files re-sorts itself after these; the caches only have to be fresh by then.
    this.registerEvent(vault.on('create', (file) => this.onVaultChange(file, 'create')));
    this.registerEvent(vault.on('delete', (file) => this.onVaultChange(file, 'delete')));
    this.registerEvent(vault.on('rename', (file, oldPath) => this.onRename(file, oldPath)));
    // Obsidian leaves dotfiles out of the vault, but reports every change on disk as "raw".
    this.registerEvent(vault.on('raw', (path) => {
      if (path === VAULT_RULES_FILE) this.reloadVaultRules();
      else if (path === HISTORY_DIR || path.startsWith(`${HISTORY_DIR}/`) || this.isHistoryPath(path)) this.historyChanged();
      else if (this.isDeviceRecord(path)) this.moveHistorySoon();
    }));
    this.registerEvent(metadataCache.on('changed', (file) => this.onMetadataChanged(file)));
    // Once the metadata cache has read every changed note, what it changed is listed again at once.
    this.registerEvent(metadataCache.on('resolved', () => this.flushRelist()));
    // The team's maintainers follow <Tools>/obsidian/sync.json.
    const teamConfig = (file) => { if (this.isTeamConfig(file?.path)) this.loadMaintainersSoon(); };
    this.registerEvent(vault.on('modify', teamConfig));
    this.registerEvent(vault.on('create', teamConfig));
    this.registerEvent(vault.on('delete', teamConfig));
    this.registerEvent(vault.on('rename', (file, oldPath) => { if (this.isTeamConfig(oldPath) || this.isTeamConfig(file?.path)) this.loadMaintainersSoon(); }));
    this.registerEvent(vault.on('config-changed', (key) => {
      if (key === 'showUnsupportedFiles') this.refresh();
    }));
    this.registerEvent(this.app.viewRegistry.on('extensions-updated', () => this.refresh()));
    this.registerEvent(workspace.on('layout-change', () => this.updateSplit()));
    this.registerEvent(workspace.on('active-leaf-change', (leaf) => {
      if (leaf?.view && this.explorerViews().includes(leaf.view)) this.lastPane = this.paneOf(leaf.view);
    }));
    this.registerEvent(workspace.on('window-close', () => this.settleGit()));
    // A view that loaded before the patch still calls the original onFileOpen; calling it again through the patch drops
    // its hold on the other section's files. Views that loaded after it already call the patched one.
    this.registerEvent(workspace.on('file-open', (file) => {
      this.markReviewActive(file);
      if (!this.splitActive) return;
      for (const view of this.explorerViews()) if (this.earlyViews?.has(view)) view.onFileOpen(file);
    }));
    this.registerEvent(workspace.on('file-menu', (menu, file, source) => {
      if (MENU_SOURCES.has(source)) this.addMenuItems(menu, [file], source);
    }));
    this.registerEvent(workspace.on('files-menu', (menu, files, source) => {
      if (MENU_SOURCES.has(source)) this.addMenuItems(menu, files);
    }));
    this.registerDomEvent(document, 'dragend', () => this.endDrag(), true);
    // The suite: Orbit Identity's language and login, and Orbit Sync's team settings, when they run.
    const suite = () => {
      if (this.applyLanguage()) {
        this.refresh();
        for (const leaf of this.paneLeaves()) leaf.updateHeader?.();
        this.paintTopSwitch();
      }
      void this.refreshLogin().then(() => this.loadReviews());
      this.showMemberFolders();
      this.redrawSettings();
      this.forgetOwners();   // Identity may have just loaded its access rules
    };
    for (const name of ['orbit-identity:preferences', 'orbit-language:changed', 'orbit-identity:loaded', 'orbit-identity:changed', 'orbit-sync:team-settings']) {
      this.registerEvent(workspace.on(name, suite));
    }
    // Identity's folder owners and permissions changed: the folder rows' tooltips follow when they show next.
    this.registerEvent(workspace.on('orbit-access:changed', () => this.forgetOwners()));
    // Identity's review event names the page of a review step, whose front matter arrives here anyway; one without a page
    // says that every review may have changed (which pages Identity reviews), and every note is asked about again.
    this.registerEvent(workspace.on('orbit-reviews:changed', (path) => { if (!path) this.loadReviews({ all: true }); }));
  }

  /* ----- Views and layout ----- */

  // A further core Files view, for the Agent section or the middle pane, that reports its own type, title, icon and
  // pane (`splitPane` in its view state, so saved and shared layouts name it), and keeps its expanded folders apart.
  createPaneView(leaf, pane) {
    const type = pane === 'agent' ? AGENT_VIEW : MIDDLE_VIEW;
    const create = this.app.viewRegistry.getViewCreatorByType(CORE_VIEW);
    if (!create) return new UnavailableView(leaf, type);
    const view = create(leaf);
    view.getViewType = () => type;
    view.getDisplayText = () => (pane === 'agent' ? T.section[AGENT] : T.paneMiddle);
    view.icon = pane === 'agent' ? ICONS[AGENT] : 'folders';
    const getState = view.getState;
    view.getState = function (...args) {
      return { ...(getState?.apply(this, args) ?? {}), splitPane: pane };
    };
    if (view.tree) view.tree.id = type;
    (pane === 'agent' ? this.agentViews : this.middleViews).add(view);
    this.patchExplorer(Object.getPrototypeOf(view));
    return view;
  }

  agentLeaves() {
    return this.app.workspace.getLeavesOfType(AGENT_VIEW);
  }

  middleLeaves() {
    return this.app.workspace.getLeavesOfType(MIDDLE_VIEW);
  }

  paneLeaves() {
    return [...this.middleLeaves(), ...this.agentLeaves()];
  }

  // Every loaded explorer view, in every pane; views still deferred are skipped.
  explorerViews() {
    const { workspace } = this.app;
    return [...workspace.getLeavesOfType(CORE_VIEW), ...this.middleLeaves(), ...this.agentLeaves()]
      .map((leaf) => leaf.view)
      .filter((view) => typeof view?.getSortedFolderItems === 'function' && typeof view.requestSort === 'function');
  }

  // The pane a view is: 'agent', 'middle', or 'upper' for Files.
  paneOf(view) {
    if (this.agentViews.has(view)) return 'agent';
    return this.middleViews.has(view) ? 'middle' : 'upper';
  }

  paneView(pane) {
    return this.explorerViews().find((view) => this.paneOf(view) === pane) ?? null;
  }

  // The section a view lists: Agent in the Agent view, Human in Files and the middle pane, nothing while the split is
  // off (Files then lists everything).
  viewSection(view) {
    if (this.agentViews.has(view)) return AGENT;
    if (!this.splitActive) return null;
    if (this.middleViews.has(view)) return this.isPanes() ? HUMAN : null;
    return this.isUnified() ? null : HUMAN;
  }

  isPanes() {
    return this.settings.layout === 'panes';
  }

  /* ----- The unified view ----- */

  // The unified view needs the panes: it is offered in the Panes layout while the split is on.
  canUnify() {
    return this.isPanes() && !this.splitOff;
  }

  // Whether the left sidebar shows one classic tree of every top-level folder (Human, Agent and Archive) in Files,
  // instead of the three panes. Per device.
  isUnified() {
    return Boolean(this.unified) && this.canUnify();
  }

  // Switches between the split view and the unified view on this device. Only CSS classes change: the middle and Agent
  // panes stay open (hidden), no tab group is resized, collapsed or closed, so the stored pane heights and the layout
  // that Orbit Sync shares stay exactly as they were.
  setUnified(on) {
    const next = Boolean(on);
    if (next === Boolean(this.unified)) return;
    this.unified = next;
    this.app.saveLocalStorage(UNIFIED_KEY, next ? '1' : null);
    this.timed('view.switch', () => {
      this.wasUnified = this.isUnified();
      this.applyUnified();
      this.refresh();
    }, { unified: next });
  }

  // Marks the sidebar for the unified view's CSS: the tab groups that hold only the middle or Agent pane are hidden, and
  // the dividers between tab groups too, so that dragging one cannot store the hidden panes' height as zero.
  applyUnified() {
    const on = this.isUnified();
    document.body?.toggleClass?.('split-explorer-unified', on);
    const leaves = this.paneLeaves();
    const groups = new Set(leaves.map((leaf) => leaf.parent).filter(Boolean));
    // The elements this plugin hid, instead of a search of the whole document on every layout change.
    this.unifiedHidden = this.unifiedHidden ?? new Set();
    const keep = new Set([...groups].map((group) => group.containerEl));
    for (const el of this.unifiedHidden) {
      if (keep.has(el)) continue;
      el.removeClass?.('split-explorer-unified-hidden');
      this.unifiedHidden.delete(el);
    }
    for (const group of groups) {
      const hide = on && (group.children ?? []).every((child) => leaves.includes(child));
      group.containerEl?.toggleClass?.('split-explorer-unified-hidden', hide);
      if (hide && group.containerEl) this.unifiedHidden.add(group.containerEl);
    }
    this.paintTopSwitch();
  }

  // The tab group at the top of the left sidebar: the one that holds Files (with Search and Bookmarks), else the first.
  topTabGroup() {
    const { workspace } = this.app;
    const left = workspace.leftSplit;
    if (!left) return null;
    const files = workspace.getLeavesOfType(CORE_VIEW).find((leaf) => leaf.getRoot?.() === left);
    if (files?.parent?.tabHeaderContainerEl) return files.parent;
    const first = (node) => (node?.tabHeaderContainerEl ? node : (node?.children ?? []).map(first).find(Boolean) ?? null);
    return first(left);
  }

  // The switch between the split and the unified view, in the top tab row of the left sidebar next to Files, Search and
  // Bookmarks, drawn like those tab icons. Obsidian builds that row again when it applies a layout, so every layout
  // change puts the switch back (updateSplit).
  paintTopSwitch() {
    const group = this.unloading || !this.canUnify() ? null : this.topTabGroup();
    const container = group?.tabHeaderContainerEl ?? null;
    let el = this.topSwitch;
    if (el && (!container || el.parentElement !== container)) el.remove();
    if (!container) return;
    if (!el) {
      el = this.topSwitch = createDiv({ cls: 'workspace-tab-header tappable split-explorer-view-switch', attr: { role: 'button', tabindex: '0' } });
      el.createDiv({ cls: 'workspace-tab-header-inner' }).createDiv({ cls: 'workspace-tab-header-inner-icon' });
      const toggle = (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.setUnified(!this.unified);
      };
      el.addEventListener('click', toggle);
      el.addEventListener('mousedown', (event) => event.stopPropagation());
      el.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') toggle(event);
      });
    }
    const inner = group.tabsInnerEl ?? container.querySelector(':scope > .workspace-tab-header-container-inner');
    const after = inner?.parentElement === container ? inner : null;
    if (el.parentElement !== container || (after && el.previousElementSibling !== after)) {
      container.insertBefore(el, after ? after.nextSibling : container.firstChild);
    }
    const unified = this.isUnified();
    const tip = unified ? T.viewSwitch.split : T.viewSwitch.unified;
    if (el.dataset.tip !== tip) {
      el.dataset.tip = tip;
      el.setAttribute('aria-label', tip);
      setTooltip?.(el, tip, { placement: 'bottom' });
      const icon = el.querySelector('.workspace-tab-header-inner-icon');
      if (icon) {
        setIcon(icon, unified ? 'rows-3' : 'list-tree');
        if (!icon.querySelector('svg')) setIcon(icon, unified ? 'layout-list' : 'folder-tree');
      }
    }
    el.toggleClass('is-on', unified);
    el.setAttribute('aria-pressed', String(unified));
  }

  // "Show Agent section": the Agent pane or list.
  async showAgent() {
    if (!this.isPanes()) return this.showAgentSection(true);
    this.setSplitOff(false);
    await this.ensurePanes();
    const leaf = this.agentLeaves()[0];
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  }

  // Turns the split on or off in Panes, on this device: off closes the middle and Agent panes.
  async setSplitOff(off) {
    this.splitOff = off;
    this.app.saveLocalStorage(SPLIT_OFF_KEY, off ? '1' : null);
    if (off) for (const leaf of this.paneLeaves()) leaf.detach();
    else await this.ensurePanes();
    this.updateSplit();
  }

  // Applies the layout setting: Panes opens the middle and Agent panes, Two lists closes the middle pane and opens the
  // Agent list, unless the split is off.
  async applyLayout() {
    if (this.isPanes()) {
      if (!this.splitOff) await this.ensurePanes();
    } else {
      for (const leaf of this.middleLeaves()) leaf.detach();
      for (const leaf of this.paneLeaves()) leaf.parent?.containerEl?.removeClass?.('split-explorer-pane-group', 'split-explorer-pane-folded');
      if (!this.splitOff && this.agentLeaves().length === 0) await this.showAgentSection(false);
    }
    this.updateSplit(true);
  }

  // After a reload Obsidian opens the panes' leaves again a moment after their views are registered; until then they
  // are empty tabs. Waits for them (at most 1.5 s) instead of creating a second copy of each pane.
  async waitForPanes() {
    const wantMiddle = this.paneFolders('middle').length > 0;
    for (let waited = 0; waited < 1500 && !this.unloading; waited += 50) {
      if (this.agentLeaves().length && (!wantMiddle || this.middleLeaves().length)) return;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
  }

  // The Panes layout: Files, then the middle pane (while it has folders), then the Agent pane, each in its own tab
  // group below Files. A missing pane is created, a second copy closed; the panes' tab headers are hidden. Panes
  // created here get first heights of about 35, 40 and 25 percent; after that Obsidian keeps the user's heights.
  async ensurePanes() {
    if (!this.isPanes() || this.splitOff || this.ensuring) return;
    const workspace = this.app?.workspace;
    const files = workspace?.getLeavesOfType?.(CORE_VIEW)[0];
    if (!files) return;
    this.ensuring = true;
    try {
      const previous = workspace.getMostRecentLeaf();
      for (const leaves of [this.middleLeaves(), this.agentLeaves()]) for (const extra of leaves.slice(1)) extra.detach();
      const wantMiddle = this.paneFolders('middle').length > 0;
      let middle = this.middleLeaves()[0] ?? null;
      let agent = this.agentLeaves()[0] ?? null;
      let created = false;
      if (!wantMiddle && middle) {
        middle.detach();
        middle = null;
      }
      if (wantMiddle && !middle) {
        middle = workspace.createLeafBySplit(files, 'horizontal', false);
        await middle.setViewState({ type: MIDDLE_VIEW, active: false, state: { splitPane: 'middle' } });
        created = true;
      }
      if (!agent) {
        agent = workspace.createLeafBySplit(middle ?? files, 'horizontal', false);
        await agent.setViewState({ type: AGENT_VIEW, active: false, state: { splitPane: 'agent' } });
        created = true;
      }
      for (const leaf of [middle, agent]) {
        if (!leaf) continue;
        // A view created here loads before its list is on screen; apply its saved expanded folders again.
        if (created && typeof leaf.view?.sort === 'function') {
          leaf.view.sort();
          leaf.view.tree?.loadFolds?.();
        }
      }
      this.markPaneGroups();
      if (created) this.sizePanes(files, middle, agent);
      if (created && previous && workspace.getMostRecentLeaf() !== previous) workspace.setActiveLeaf(previous, { focus: false });
    } finally {
      this.ensuring = false;
    }
    this.updateSplit();
  }

  // In Panes the tab groups of the middle and Agent panes hide Obsidian's tab header: each pane's own row replaces it,
  // and in the folded Agent pane the header would cover the robot that unfolds it. Obsidian builds new tab groups
  // whenever a layout is applied (its workspace load, Orbit Sync's team layout at startup, Apply team layout), so every
  // layout change marks them again (updateSplit). A group that holds other tabs as well keeps its header.
  markPaneGroups() {
    const panes = this.isPanes() && !this.splitOff;
    for (const leaf of this.paneLeaves()) {
      const group = leaf.parent;
      group?.containerEl?.toggleClass?.('split-explorer-pane-group', panes && (group.children?.length ?? 1) === 1);
    }
  }

  // First heights of the panes, when their tab groups are the only groups of one split.
  sizePanes(files, middle, agent) {
    const groups = [[files, PANE_SIZES.upper], [middle, PANE_SIZES.middle], [agent, PANE_SIZES.agent]]
      .filter(([leaf]) => leaf).map(([leaf, size]) => [leaf.parent, size]);
    const split = groups[0][0]?.parent;
    if (!split || groups.some(([group]) => group?.parent !== split) || split.children?.length !== groups.length) return;
    if (groups.some(([group]) => typeof group.setDimension !== 'function')) return;
    const total = groups.reduce((sum, [, size]) => sum + size, 0);
    for (const [group, size] of groups) group.setDimension(Math.round((size / total) * 100));
    this.app.workspace.requestSaveLayout();
  }

  // Opens the Agent section below or above Files, as the settings say (or in the left
  // sidebar when Files is closed), and returns its leaf.
  async showAgentSection(reveal) {
    const { workspace } = this.app;
    let leaf = this.agentLeaves()[0];
    if (!leaf) {
      const files = workspace.getLeavesOfType(CORE_VIEW)[0];
      const previous = workspace.getMostRecentLeaf();
      const above = this.settings.position === 'above';
      leaf = files ? workspace.createLeafBySplit(files, 'horizontal', above) : workspace.getLeftLeaf(true);
      await leaf.setViewState({ type: AGENT_VIEW, active: false });
      // A view created here loads before its list is on screen and applies its saved
      // expanded folders to an empty tree; apply them again once the tree is built.
      if (this.agentViews.has(leaf.view)) {
        leaf.view.sort();
        leaf.view.tree?.loadFolds?.();
      }
      if (files) this.sizeSections(leaf, files);
      if (previous && previous !== leaf) workspace.setActiveLeaf(previous, { focus: false });
    }
    if (reveal) await workspace.revealLeaf(leaf);
    this.updateSplit();
    return leaf;
  }

  // Closes every Agent section, which turns the split off.
  hideAgentSection() {
    for (const leaf of this.agentLeaves()) leaf.detach();
    this.updateSplit();
  }

  // Gives a new Agent section about a third of the height, when it and Files are the
  // sidebar's only two groups.
  sizeSections(agentLeaf, filesLeaf) {
    const agentGroup = agentLeaf.parent, filesGroup = filesLeaf.parent;
    const split = agentGroup?.parent;
    if (!split || split !== filesGroup?.parent || split.children?.length !== 2) return;
    if (typeof agentGroup.setDimension !== 'function') return;
    agentGroup.setDimension(35);
    filesGroup.setDimension(65);
    this.app.workspace.requestSaveLayout();
  }

  // Moves an open Agent section to the side of Files that the settings name. Its expanded
  // folders are kept; they are saved under the section's own tree id.
  async placeAgentSection() {
    const leaves = this.agentLeaves();
    if (leaves.length === 0 || this.isPanes()) return;
    for (const leaf of leaves) leaf.detach();
    await this.showAgentSection(false);
  }

  // The split is on while an Agent section is open. Turning it on or off re-filters Files.
  updateSplit(force = false) {
    const views = this.explorerViews();
    for (const [view, { observer }] of this.iconicWatches) {
      if (!views.includes(view)) {
        observer.disconnect();
        this.iconicWatches.delete(view);
      }
    }
    for (const view of [...this.reviewLists.keys()]) if (!views.includes(view)) this.closeReviewList(view);
    // In Panes a restored or shared layout may lack a pane or bring a second copy; they are put right a moment later,
    // so that whatever applied that layout sees it applied first.
    if (this.isPanes() && !this.splitOff && !this.ensuring
      && (this.agentLeaves().length !== 1 || this.middleLeaves().length !== (this.paneFolders('middle').length ? 1 : 0))) this.repairPanes();
    if (!this.isPanes() && this.middleLeaves().length) this.repairLists();
    // A restored or shared layout rebuilds the tab groups: the panes' groups hide Obsidian's tab header again, and the
    // Agent pane stays folded on this device.
    this.markPaneGroups();
    this.applyAgentFold();
    const active = this.isPanes() ? !this.splitOff : this.agentLeaves().length > 0;
    const unified = this.isUnified();
    // A rebuilt sidebar gets its view switch and the unified view's classes again.
    this.applyUnified();
    if (active === this.splitActive && !force && unified === this.wasUnified) {
      for (const view of views) this.decorate(view);
      return;
    }
    this.splitActive = active;
    this.wasUnified = this.isUnified();
    this.applyUnified();
    this.refresh();
  }

  // In Two lists a middle pane from a restored or shared layout closes a moment later.
  repairLists() {
    if (this.listsRepair) return;
    this.listsRepair = window.setTimeout(() => {
      this.listsRepair = null;
      if (!this.isPanes()) for (const leaf of this.middleLeaves()) leaf.detach();
    }, 1000);
  }

  // Re-reads everything and redraws every list: for changes whose effect cannot be narrowed down (settings, rules
  // edited by hand, the language). Moves and property or tag changes list only the folders they touch (relist).
  refresh() {
    this.classifier.invalidate();
    this.paneCache = null;
    const active = this.app.workspace.getActiveFile();
    for (const view of this.explorerViews()) {
      this.decorate(view);
      view.requestSort();
      view.onFileOpen(active);
    }
  }

  /* ----- Listing again, folder by folder ----- */

  // Obsidian's explorer sorts every folder of a list again 20 ms after any file is created, deleted, renamed or (when
  // sorted by time) modified; with three lists, moving a folder of hundreds of files costs that many times over. While
  // the vault reports such an event, each list's requestSort only notes the folders the event touches, and once per
  // animation frame those folders and the folders above them, whose items may come or go, are listed again
  // (refreshFolders): the scroll position and every folder's open state stay as they are.
  watchVaultEvents() {
    const vault = this.app.vault;
    if (typeof vault?.trigger !== 'function' || this.vaultEventsWatched) return;
    this.vaultEventsWatched = true;
    const plugin = this;
    this.register(wrapMethod(vault, 'trigger', (original) => function (name, ...data) {
      if (!VAULT_EVENTS.has(name)) return original.call(this, name, ...data);
      const previous = plugin.vaultEvent;
      plugin.vaultEvent = { name, data };
      try {
        return original.call(this, name, ...data);
      } finally {
        plugin.vaultEvent = previous;
      }
    }));
  }

  // Holds a view's requestSort while the vault reports an event (see watchVaultEvents), keeps members from deleting a
  // top-level folder with the Delete key, and makes the row focused with the keyboard or the menu the pane's target.
  watchEvents(view) {
    this.eventViews = this.eventViews ?? new WeakSet();
    if (this.eventViews.has(view) || typeof view.requestSort !== 'function') return;
    this.eventViews.add(view);
    const plugin = this, original = view.requestSort;
    const held = function (...args) {
      const event = plugin.vaultEvent;
      if (event && !plugin.unloading && plugin.noteEvent(view, event)) return undefined;
      return original.apply(this, args);
    };
    held.cancel = (...args) => original.cancel?.(...args);
    held.run = (...args) => original.run?.(...args);
    view.requestSort = held;
    this.register(() => { if (view.requestSort === held) view.requestSort = original; });
    const tree = view.tree;
    if (typeof tree?.handleDeleteSelectedItems === 'function') {
      this.register(wrapMethod(tree, 'handleDeleteSelectedItems', (remove) => function (event, ...rest) {
        const files = [...(this.selectedDoms ?? [])].map((dom) => dom?.file).filter(Boolean);
        if (files.length === 0 && this.focusedItem?.file) files.push(this.focusedItem.file);
        const refusal = plugin.refusalOf('delete', files);
        if (refusal === 'top' || (refusal && plugin.splitActive)) {
          event?.preventDefault?.();
          plugin.noticeRefusal(refusal);
          return undefined;
        }
        return remove.call(this, event, ...rest);
      }));
    }
    // Obsidian focuses a row when it is navigated to with the keyboard, right-clicked or selected; the start of a rename
    // and reveals of the open file focus rows too, but choose nothing.
    if (typeof tree?.setFocusedItem === 'function') {
      this.register(wrapMethod(tree, 'setFocusedItem', (original) => function (item, ...rest) {
        if (item?.file && !view.fileBeingRenamed && !plugin.revealing) plugin.setTarget(view, item.file);
        return original.call(this, item, ...rest);
      }));
    }
  }

  // Whether a view's list can be updated folder by folder: it was sorted once, is on screen and has its virtual tree.
  canRelist(view) {
    return view?.ready !== false && !view?._sortQueued && Boolean(view?.tree?.infinityScroll?.rootEl?.vChildren)
      && Boolean(view.navFileContainerEl) && view.containerEl?.isShown?.() !== false;
  }

  // Notes the folders a vault event touches in a view; false when the view has to sort as Obsidian does. An event for a
  // file that no list shows (the store's JSON records arrive by the thousand) lists nothing again.
  noteEvent(view, { name, data }) {
    const [file, oldPath] = data;
    if (this.unseen(file, name, oldPath)) return true;
    if (!this.canRelist(view)) return false;
    if (typeof file?.path !== 'string') return false;
    let paths = this.dirtyFolders.get(view);
    if (!paths) this.dirtyFolders.set(view, (paths = new Set()));
    paths.add(parentOf(file.path));
    if (name === 'rename' && typeof oldPath === 'string') paths.add(parentOf(oldPath));
    this.scheduleDirty();
    return true;
  }

  // Once per animation frame, or after 100 ms in a window that draws no frames (minimized or on another Space).
  scheduleDirty() {
    if (this.dirtyFrame || this.dirtyTimer) return;
    const run = () => this.flushDirty();
    this.dirtyFrame = window.requestAnimationFrame?.(run) ?? null;
    this.dirtyTimer = window.setTimeout(run, 100);
  }

  flushDirty() {
    if (this.dirtyFrame) window.cancelAnimationFrame?.(this.dirtyFrame);
    window.clearTimeout(this.dirtyTimer);
    this.dirtyFrame = null;
    this.dirtyTimer = null;
    const work = this.dirtyFolders;
    this.dirtyFolders = new Map();
    if (work.size === 0 || this.unloading) return;
    let folders = 0;
    this.timed('list.events', () => {
      for (const [view, paths] of work) {
        try {
          if (!this.canRelist(view)) {
            view.requestSort();
            continue;
          }
          const list = this.foldersOf(paths);
          folders += list.length;
          this.refreshFolders(view, list);
          if (view.autoRevealFile && !view.fileBeingRenamed) view.revealActiveFile?.();
        } catch (error) {
          console.error('Orbit Split View: could not list the changed folders again', error);
          this.report('error', 'list.events', undefined, { error: errorInfo(error) });
          view.requestSort();
        }
      }
    }, () => ({ views: work.size, folders }));
  }

  // The folders at the given paths and every folder above them, the vault root included; paths that are gone are
  // skipped (their folder above is listed).
  foldersOf(paths) {
    const all = new Set();
    for (const path of paths) {
      for (let at = path; ; at = parentOf(at)) {
        if (all.has(at)) break;
        all.add(at);
        if (!at) break;
      }
    }
    const folders = [];
    for (const path of all) {
      const folder = path ? this.app.vault.getAbstractFileByPath(path) : this.app.vault.getRoot();
      if (folder instanceof TFolder) folders.push(folder);
    }
    return folders;
  }

  // Lists again what a change to these items can change: their folders and the folders above them, and with `subtree`
  // every folder inside a folder among them. Every view; a view that cannot do it folder by folder sorts as Obsidian does.
  relist(items, { subtree = false } = {}) {
    const paths = new Set();
    for (const item of items) {
      if (!item || (!item.parent && !isRoot(item))) continue;
      paths.add(isRoot(item) ? '' : parentOf(item.path));
      if (subtree && item instanceof TFolder) {
        const walk = (folder) => {
          paths.add(isRoot(folder) ? '' : folder.path);
          for (const child of folder.children) if (child instanceof TFolder) walk(child);
        };
        walk(item);
      }
    }
    if (paths.size === 0) return;
    const active = this.app.workspace.getActiveFile?.();
    const reveal = active && items.includes(active);
    this.timed('list.items', () => {
      const folders = this.foldersOf(paths);
      for (const view of this.explorerViews()) {
        if (!this.canRelist(view)) {
          view.requestSort();
          continue;
        }
        try {
          this.refreshFolders(view, folders);
        } catch (error) {
          console.error('Orbit Split View: could not list the changed folders again', error);
          this.report('error', 'list.items', undefined, { error: errorInfo(error) });
          view.requestSort();
        }
        if (reveal) view.onFileOpen?.(active);
      }
    }, () => ({ items: items.length, folders: paths.size }));
  }

  // Property and tag changes come one note at a time while Obsidian reads them; they are listed again together once
  // they stop for RELIST_MS (at most a second later), or as soon as the metadata cache says it is done.
  relistSoon(items) {
    for (const item of items) this.relisting.add(item);
    window.clearTimeout(this.relistTimer);
    this.relistSince = this.relistSince ?? Date.now();
    const wait = Date.now() - this.relistSince > 1000 ? 0 : RELIST_MS;
    this.relistTimer = window.setTimeout(() => this.flushRelist(), wait);
  }

  flushRelist() {
    window.clearTimeout(this.relistTimer);
    this.relistTimer = null;
    this.relistSince = null;
    const items = [...this.relisting];
    this.relisting.clear();
    if (items.length === 0 || this.unloading) return;
    this.classifier.invalidate();
    this.relist(items);
  }

  // Adds or removes a view's chrome: in Panes the pane's one row (folder icons and actions) in place of Obsidian's
  // buttons; in Two lists the section label and the records and audit buttons; the Agent section's empty-state hint.
  decorate(view) {
    const section = this.viewSection(view);
    const list = view.navFileContainerEl;
    const container = list?.parentElement;
    if (!container) return;
    let label = container.querySelector(':scope > .split-explorer-label');
    if (section && this.settings.labels && !this.isPanes()) {
      if (!label) {
        label = this.createLabel();
        container.insertBefore(label, list);
      }
      if (label.dataset.section !== section || label.dataset.text !== T.section[section]) {
        label.dataset.section = section;
        label.dataset.text = T.section[section];
        label.empty();
        setIcon(label.createSpan({ cls: 'split-explorer-label-icon' }), ICONS[section]);
        label.createSpan({ cls: 'split-explorer-label-text', text: T.section[section] });
      }
    } else label?.remove();

    let hint = container.querySelector(':scope > .split-explorer-empty');
    if (section === AGENT) {
      if (!hint) {
        hint = createDiv({ cls: 'split-explorer-empty' });
        container.insertBefore(hint, list);
      }
      hint.setText(this.isPanes() ? T.emptySwitch(this.settings.property) : T.empty(this.settings.property));
    } else {
      hint?.remove();
      container.removeClass('split-explorer-is-empty');
    }
    if (section && this.isPanes()) this.paintRow(view);
    else this.removeRow(view);
    if (section && !this.isPanes()) this.paintModeButtons(view);
    else this.removeModeButtons(view);
    this.syncReviewList(view);
    if (section && (this.agentViews.has(view) || this.middleViews.has(view))) this.watchIconic(view);
    this.watchDrops(view);
    this.watchEvents(view);
    if (section) {
      this.watchHeader(view);
      this.watchSearch(view);
    }
  }

  // While the list's filter box has text, records are listed too, so that the filter finds them: the
  // list is sorted again when the filter starts or ends. The box calls a copy of the view's search
  // handler made when the view was built, so the patch goes on the view's tree. Optional: without the
  // method the filter finds only what is listed.
  watchSearch(view) {
    const tree = view.tree;
    this.searchTrees = this.searchTrees ?? new WeakSet();
    if (!tree || typeof tree.setSearchFilter !== 'function' || this.searchTrees.has(tree)) return;
    this.searchTrees.add(tree);
    const plugin = this;
    this.register(wrapMethod(tree, 'setSearchFilter', (original) => function (filter, ...rest) {
      const before = Boolean(this.filter);
      const result = original.call(this, filter, ...rest);
      if (before !== Boolean(filter) && plugin.viewSection(view)) view.requestSort?.();
      return result;
    }));
  }

  undecorate(view) {
    this.closeReviewList(view);
    this.removeRow(view);
    this.removeModeButtons(view);
    const container = view.navFileContainerEl?.parentElement;
    if (!container) return;
    container.querySelector(':scope > .split-explorer-label')?.remove();
    container.querySelector(':scope > .split-explorer-empty')?.remove();
    container.removeClass('split-explorer-is-empty', 'split-explorer-drop-target');
  }

  // A label is also a drop target: files and folders dropped on it change to its section, without
  // moving on disk. Obsidian's drag manager highlights it and names the action, as for its own targets.
  createLabel() {
    const label = createDiv({ cls: 'split-explorer-label' });
    this.dropTarget(label, (items, over) => {
      const section = label.dataset.section;
      if (!section) return null;
      if (!over) {
        this.endDrag();
        this.moveItems(items, section);
      }
      return T.moveTo[section];
    });
    return label;
  }

  // Makes an element a drop target for files and folders dragged in Obsidian. `handle(items, over)` returns the action's
  // name, or null to refuse; it acts when `over` is false.
  dropTarget(el, handle) {
    const run = (draggable, over) => {
      const items = this.itemsOf(draggable);
      if (items.length === 0) return null;
      const action = handle(items, over);
      return action ? { action, dropEffect: 'move', hoverEl: el, hoverClass: 'is-drop-target' } : null;
    };
    const manager = this.app.dragManager;
    if (typeof manager?.handleDrop === 'function') {
      manager.handleDrop(el, (event, draggable, over) => run(draggable, over), false);
      return;
    }
    el.addEventListener('dragover', (event) => {
      if (!run(manager?.draggable, true)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      el.addClass('is-drop-target');
    });
    el.addEventListener('dragleave', () => el.removeClass('is-drop-target'));
    el.addEventListener('drop', (event) => {
      el.removeClass('is-drop-target');
      if (run(manager?.draggable, false)) event.preventDefault();
    });
  }

  // What Obsidian is dragging: a file, a folder or a selection of them.
  draggedItems() {
    return this.itemsOf(this.app.dragManager?.draggable);
  }

  itemsOf(draggable) {
    if (draggable?.type === 'file' || draggable?.type === 'folder') return draggable.file ? [draggable.file] : [];
    if (draggable?.type === 'files') return draggable.files ?? [];
    return [];
  }

  // Drops of items dragged within the lists, or from elsewhere in Obsidian (search results, other panes), are made
  // here, so that each is one recorded change that can be undone and the highlight while dragging names exactly where
  // the items go. Onto a folder row the items move into that folder, onto a file row into its folder, onto the list's
  // empty area into the pane's top-level folder (in the unified view: the vault root; never the vault root in the split
  // view). A closed folder under the pointer opens after a short hover; dropped in the other section's list the items
  // also take that section, and dropped into the archive from outside it they keep their folder path there. Dropped on
  // the other list's empty area where no folder is shown (the Agent pane, or a pane showing all of its folders), they
  // only change section, as on its label. A folder never moves into itself or a folder inside it, a drop that would
  // change nothing is refused, and only maintainers move top-level folders or put items at the vault root. Escape
  // cancels the drag as anywhere in Obsidian. Drags of anything else (links, tabs, files from the system) are left to
  // Obsidian, except that files from the system are refused where the empty area would put them at the vault root.
  watchDrops(view) {
    const container = this.containerOf(view);
    if (!container || this.dropContainers.has(container)) return;
    this.dropContainers.add(container);
    this.registerDomEvent(container, 'dragstart', () => {
      this.dragSection = this.handlesDrops(view) ? this.viewSection(view) ?? 'all' : null;
    });
    // The row clicked or right-clicked last is where the pane's new items go (its target); a right-click on the list's
    // empty area makes that the pane's root folder again.
    const choose = (event) => {
      const list = view.navFileContainerEl;
      if (!(event.target instanceof Element) || !list?.contains(event.target)) return;
      const row = event.target.closest('.nav-folder-title[data-path], .nav-file-title[data-path]');
      if (row && list.contains(row)) this.setTarget(view, this.vaultItem(row.dataset.path));
      // Obsidian opens the empty area's menu only for the list element itself.
      else if (event.type === 'contextmenu' && event.target === list && this.viewSection(view)) delete this.targets[this.paneOf(view)];
    };
    this.registerDomEvent(container, 'click', choose, true);
    this.registerDomEvent(container, 'contextmenu', choose, true);
    // A folder row's tooltip says who is in charge there: set as the pointer comes to the row, before the body's handler
    // that shows tooltips sees the event.
    this.registerDomEvent(container, 'pointerover', (event) => {
      const row = event.target instanceof Element ? event.target.closest('.nav-folder-title[data-path]') : null;
      if (row && view.navFileContainerEl?.contains(row)) this.paintOwner(row);
    }, true);
    // Capturing runs before Obsidian's own handlers on the rows and the list: what is decided here wins, and a
    // dragover marked as handled (preventDefault) is skipped by Obsidian's drag manager.
    const over = (event) => {
      const list = view.navFileContainerEl;
      if (!this.handlesDrops(view) || !(event.target instanceof Node) || !list?.contains(event.target)) return;
      const decision = this.dropDecision(view, event.target, event);
      if (!decision) return;
      event.preventDefault();
      const manager = this.app.dragManager;
      if (event.dataTransfer) event.dataTransfer.dropEffect = decision.refuse ? 'none' : 'move';
      manager?.setAction?.(decision.refuse ?? decision.action);
      manager?.updateHover?.(decision.refuse ? null : decision.hoverEl, decision.refuse ? '' : 'is-being-dragged-over');
      this.hoverOpen(view, decision.refuse ? null : decision.open);
    };
    this.registerDomEvent(container, 'dragover', over, true);
    this.registerDomEvent(container, 'dragenter', over, true);
    // Leaving the list stops a closed folder from opening later.
    this.registerDomEvent(container, 'dragleave', (event) => {
      const list = view.navFileContainerEl;
      if (!(event.relatedTarget instanceof Node) || !list?.contains(event.relatedTarget)) this.stopHover();
    }, true);
    this.registerDomEvent(container, 'drop', (event) => {
      const list = view.navFileContainerEl;
      if (!this.handlesDrops(view) || !(event.target instanceof Node) || !list?.contains(event.target)) return;   // the label handles its own drops
      const decision = this.dropDecision(view, event.target, event);
      if (!decision) return;
      event.preventDefault();
      event.stopPropagation();
      const items = decision.items;
      this.endDrag();
      if (decision.refuse) {
        if (decision.top) this.noticeRefusal(decision.reason);
        return;
      }
      if (decision.sectionOnly) {
        this.moveItems(items, decision.section).then((entry) => {
          if (entry) this.noticeUndo(T.sectionOnly(items.length, T.section[decision.section]), entry);
        }).catch((error) => {
          console.error('Orbit Split View: could not change the section', error);
          this.report('error', 'drop.section', undefined, { error: errorInfo(error) });
          new Notice(T.sectionFailed);
        });
        return;
      }
      // Items go exactly where they are dropped and, in the split view, stay in the list they were dropped in.
      this.dropItems(items, decision.target, { section: decision.section, archive: decision.archive, notify: decision.cross || decision.archive });
    }, true);
  }

  // Whether this plugin makes the drops of a view: the lists of the split view and the unified view's tree.
  handlesDrops(view) {
    return this.splitActive && Boolean(this.viewSection(view) || (this.isUnified() && this.paneOf(view) === 'upper'));
  }

  // Where a drop at `node` would land: { folder, el, area }. `folder` is the innermost folder row around the node (a
  // file row counts as its folder's), `el` the element that shows it (the folder's row with its children, or the whole
  // list for the list's own folder) and `area` whether the pointer is on the list's empty area. On the empty area the
  // folder is the pane's top-level folder; null when the pane shows all of its folders or is the Agent pane.
  dropPlace(view, node) {
    const list = view.navFileContainerEl;
    const items = view.fileItems && typeof view.fileItems === 'object' ? view.fileItems : {};
    let row = null;
    for (let el = node instanceof Element ? node : node?.parentElement; el && el !== list; el = el.parentElement) {
      if (!row && el.classList?.contains('nav-file')) row = el;
      if (!el.classList?.contains('nav-folder') || !el.classList.contains('tree-item')) continue;
      const path = el.querySelector(':scope > .nav-folder-title')?.dataset?.path;
      const item = path === undefined ? null : items[path];
      if (item?.file instanceof TFolder && item.el === el) return { folder: item.file, el, area: false };
    }
    // A file row listed at the top of the list: its folder is the pane's folder, or the vault root.
    const path = row?.querySelector(':scope > .nav-file-title')?.dataset?.path;
    const file = path === undefined ? null : items[path]?.file;
    if (file?.parent) return { folder: file.parent, el: list, area: false };
    if (!this.viewSection(view)) return { folder: this.app.vault.getRoot(), el: list, area: true };
    return { folder: this.targetFolder(this.paneOf(view)), el: list, area: true };
  }

  // What dropping the dragged items at `node` does, or null to leave the drag to Obsidian: { items, target, section,
  // cross, archive, action, hoverEl, open } for a move, { items, section, sectionOnly, action, hoverEl } for a change of
  // section only, or { refuse, top } when the drop is refused (the reason is shown next to the pointer).
  dropDecision(view, node, event) {
    const items = this.draggedItems().filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    const place = this.dropPlace(view, node);
    if (items.length === 0) {
      // Files from the system: Obsidian imports them where they land; never at the vault root from the empty area here.
      const files = Array.from(event?.dataTransfer?.types ?? []).includes('Files');
      if (!files || !place.area || this.app.dragManager?.draggable) return null;
      if (place.folder && !isRoot(place.folder)) return null;
      return this.viewSection(view) ? { refuse: T.dropOnFolder } : this.mayChange('create', null, '') ? { refuse: this.topText(), top: true } : null;
    }
    const section = this.viewSection(view);
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    const cross = Boolean(section) && (from ? from !== section : items.some((item) => this.classifier.sectionOf(item) !== section));
    // A folder or a file that is not a note keeps the other section where it lands only by a rule line, which this
    // device may not write: such a drop is refused, and nothing is written.
    if (cross && !this.mayWriteRules() && items.some((item) => !isNote(item) && this.classifier.sectionOf(item) !== section
      && (!place.folder || this.classifier.sectionOf(place.folder) !== section))) {
      return { refuse: this.protectedText(), top: true, reason: 'protected' };
    }
    if (!place.folder) {
      // The empty area of a list that shows no single folder: the other section's items change section there.
      if (cross) return { items, section, sectionOnly: true, action: T.moveTo[section], hoverEl: place.el };
      return { refuse: T.dropOnFolder };
    }
    const folder = place.folder, target = isRoot(folder) ? '' : folder.path;
    // A folder dropped on its own row in the other list only changes section; into itself or below it, never.
    if (items.some((item) => item instanceof TFolder && inside(target, item.path) && !(cross && target.toLowerCase() === item.path.toLowerCase()))) {
      return { refuse: T.dropSelf };
    }
    const archive = this.isArchiveDrop(items, target);
    const moves = items.filter((item) => archive || parentOf(item.path).toLowerCase() !== target.toLowerCase());
    if (!cross && moves.length === 0) return { refuse: T.dropHere };
    // While dragging, the question is asked again and again: only the drop itself may show a reminder.
    const refusal = this.moveRefusal(moves, target, archive, { quiet: event?.type !== 'drop' });
    if (refusal) return { refuse: this.refusalText(refusal), top: true, reason: refusal };
    const name = target ? folder.name : T.moveRootName;
    const item = target ? view.fileItems?.[target] : null;
    return {
      items, target, section: section ?? null, cross, archive,
      action: archive ? T.archiveMenu : T.dropInto(name),
      hoverEl: place.el,
      open: !place.area && item && item.collapsed && typeof item.setCollapsed === 'function' ? item : null,
    };
  }

  // A closed folder that a drag rests on opens after HOVER_OPEN_MS, as in Obsidian's own Files.
  hoverOpen(view, item) {
    if (this.hover?.item === item) return;
    this.stopHover();
    if (!item) return;
    const timer = window.setTimeout(() => {
      if (this.hover?.item !== item) return;
      this.hover = null;
      if (item.collapsed) item.setCollapsed(false, true);
    }, HOVER_OPEN_MS);
    this.hover = { item, timer };
  }

  stopHover() {
    if (this.hover) window.clearTimeout(this.hover.timer);
    this.hover = null;
  }

  // Whether items dropped into `target` go to the archive with their folder paths: the target is the archive
  // folder or inside it, and some of them come from outside it.
  isArchiveDrop(items, target) {
    const archive = this.archivePath();
    return Boolean(archive) && inside(target, archive) && items.some((item) => !inside(item.path, archive));
  }

  endDrag() {
    this.dragSection = null;
    this.stopHover();
  }

  /* ----- Top-level folders (maintainers only) ----- */

  // <Tools>/obsidian/<file> (sync.json by default) as this vault spells its folders (Tools or tools, obsidian and the
  // file in any case), or null.
  teamConfigPath(name = TEAM_CONFIG[1]) {
    const find = (folder, name) => {
      const children = folder?.children ?? [];
      return children.find((child) => child.name === name) ?? children.find((child) => child.name?.toLowerCase() === name.toLowerCase()) ?? null;
    };
    const tools = this.app.vault.getRoot?.()?.children?.find((child) => child instanceof TFolder && child.name === 'Tools')
      ?? find(this.app.vault.getRoot?.(), TOOLS_FOLDER);
    if (!(tools instanceof TFolder)) return null;
    const config = find(tools, TEAM_CONFIG[0]);
    const file = config instanceof TFolder ? find(config, name) : null;
    return file instanceof TFile ? file.path : null;
  }

  isTeamConfig(path) {
    if (typeof path !== 'string') return false;
    const lower = path.toLowerCase();
    return lower === [TOOLS_FOLDER, ...TEAM_CONFIG].join('/') || lower === [TOOLS_FOLDER, TEAM_CONFIG[0], PROTECTION_FILE].join('/');
  }

  // Both team files (sync.json and protection.json) are read again a moment after either changes.
  loadMaintainersSoon() {
    window.clearTimeout(this.maintainersTimer);
    this.maintainersTimer = this.later(() => { void this.loadMaintainers(); void this.loadProtection(); }, 300);
  }

  // The protected paths from <Tools>/obsidian/protection.json; a missing or invalid file protects nothing.
  async loadProtection() {
    let protection = null;
    const path = this.teamConfigPath(PROTECTION_FILE);
    if (path) {
      try {
        protection = parseProtection(JSON.parse(await this.app.vault.adapter.read(path)));
        if (!protection) this.report('warn', 'protection.invalid', undefined, { path });
      } catch (error) {
        this.report('warn', 'protection.read', undefined, { path, error: errorInfo(error) });
      }
    }
    this.protection = protection;
    return protection;
  }

  // Whether this device's member may not change `path`: a member (not a maintainer) and a protected path.
  protects(path) {
    if (!this.protection || this.isMaintainer()) return false;
    const login = this.identityActor()?.toLowerCase() ?? this.login;
    return inProtection(path, this.protection, login);
  }

  // Why moving `items` into `target` (as an archive drop when `archive`) is refused for this member: 'top' for a
  // top-level folder or the vault root, 'protected' for a protected path where an item is or would land, else null.
  moveRefusal(items, target, archive = false, options = {}) {
    const root = archive ? this.archivePath() : null;
    return this.refusalOf('move', items, (item) => (root && !inside(item.path, root) ? `${root}/${item.path}` : joinPath(target, item.name)), options);
  }

  // Why this device's member may not make a change, or null when they may: 'top' for a change to a top-level folder or
  // an item put at the vault root, 'protected' for a protected path (protection.json), 'access:<owners>' where Orbit
  // Identity's folder rules refuse it. `op` is 'create' (`to`: the folder the new item goes into, '' for the vault
  // root), 'move' (`from` the item, `to` its path afterwards, or left out to ask about the item alone), 'rename' (the
  // same, at its place) or 'delete'. Maintainers, and everyone in a vault without a team, may. The one place for these
  // checks: drops, Move to…, Archive, renames, the Delete key, menus and new items.
  // The top-level guard is this plugin's own. Then Identity's api.access.can answers when it runs (it also knows the
  // protected paths): a refusal that its rules enforce refuses, one they only show (enforce off) lets the change go on
  // with one notice, unless `quiet` (the question is asked to draw a menu, a highlight or a list, not to act). Without
  // it, or when it cannot answer (no actor yet, an error), this plugin's own protected-path check applies.
  mayChange(op, from = null, to = null, { quiet = false } = {}) {
    if (this.isMaintainer()) return null;
    const at = op === 'create' ? to : op === 'move' && typeof to === 'string' ? parentOf(to) : null;
    if ((from && this.isTopFolder(from)) || at === '') return 'top';
    const answer = this.askAccess(op, op === 'create' ? to : from?.path, op === 'create' ? null : to);
    if (answer) {
      if (answer.ok !== false) return null;
      if (answer.reason === 'protected') return 'protected';
      const owners = Array.isArray(answer.owners) ? answer.owners.filter((login) => typeof login === 'string' && /^[\w-]+$/.test(login)) : [];
      if (answer.enforced) return `access:${owners.join(',')}`;
      if (!quiet) this.noticeAccess(owners);
      return null;
    }
    if ((from && this.protects(from.path)) || (typeof to === 'string' && to && this.protects(to))) return 'protected';
    return null;
  }

  // Orbit Identity's folder rules (api.access, version 1), or null while Identity is off or older.
  accessApi() {
    const access = this.identity()?.access;
    return access && typeof access === 'object' && access.version === 1 && typeof access.can === 'function' ? access : null;
  }

  // Identity's answer { ok, reason, owners, enforced } for `action` on `path` (with `to` for a move or rename), or null
  // when it cannot give one: no API, no path, no actor yet, an error or an answer that is not synchronous.
  askAccess(action, path, to = null) {
    const access = this.accessApi();
    if (!access || typeof path !== 'string' || !path) return null;
    try {
      const answer = access.can(action, path, typeof to === 'string' && to ? { to } : undefined);
      if (!answer || typeof answer !== 'object' || typeof answer.then === 'function' || answer.reason === 'unknown') return null;
      return answer;
    } catch (error) {
      this.report('warn', 'access.can', undefined, { action, path, error: errorInfo(error) });
      return null;
    }
  }

  // The one notice for a change that the team's rules would refuse once they are enforced; repeated at most every
  // ACCESS_NOTICE_MS.
  noticeAccess(owners) {
    const text = T.accessNotice(owners.length ? this.handles(owners) : this.maintainerHandles());
    const now = Date.now();
    if (this.accessNoticed?.text === text && now - this.accessNoticed.at < ACCESS_NOTICE_MS) return;
    this.accessNoticed = { text, at: now };
    new Notice(text, 6e3);
  }

  // The refusal for a change to several items: 'top' when any is refused for that, else the first other reason, or null.
  // `toOf(item)` gives each item's `to` (mayChange); `options` go to mayChange.
  refusalOf(op, items, toOf = () => null, options = {}) {
    const reasons = items.map((item) => this.mayChange(op, item, toOf(item), options));
    return reasons.includes('top') ? 'top' : reasons.find(Boolean) ?? null;
  }

  // Whether this device may write rule lines (.split-explorer or the plugin's rules): not on a member's device where
  // .split-explorer is protected or the team shares the rules, because Orbit Sync would undo them there. Notes change
  // section and kind by their properties and tags, which every member may write.
  mayWriteRules() {
    if (this.isMaintainer()) return true;
    return !this.protects(VAULT_RULES_FILE) && !this.teamSettings()?.shared?.includes('rules');
  }

  protectedText() {
    return T.protectedOnly(this.maintainerHandles());
  }

  maintainerHandles() {
    return this.handles(this.maintainers?.length ? this.maintainers : DEFAULT_MAINTAINERS);
  }

  handles(logins) {
    return logins.map((login) => `@${login}`).join(T === STRINGS.zh ? '、' : ', ');
  }

  // What a refusal says: 'top', 'protected', or 'access:<owners>' (Identity's folder owners, comma-separated logins).
  refusalText(reason) {
    if (reason === 'protected') return this.protectedText();
    if (String(reason).startsWith('access:')) {
      const owners = reason.slice('access:'.length).split(',').filter(Boolean);
      return T.accessOnly(owners.length ? this.handles(owners) : this.maintainerHandles());
    }
    return this.topText();
  }

  // The Notice for a refusal (refusalText).
  noticeRefusal(reason) {
    new Notice(this.refusalText(reason), 6e3);
  }

  // The team's maintainers: `maintainers` in <Tools>/obsidian/sync.json (Orbit Sync's default when the key is missing),
  // else what Orbit Sync's API says. Without either, the vault has no team and nothing is guarded.
  async loadMaintainers() {
    let list = null;
    const path = this.teamConfigPath();
    if (path) {
      try {
        const data = JSON.parse(await this.app.vault.adapter.read(path));
        if (data?.maintainers === undefined) list = [...DEFAULT_MAINTAINERS];
        else if (Array.isArray(data.maintainers)) list = data.maintainers.filter((login) => typeof login === 'string' && login).map((login) => login.toLowerCase());
      } catch (error) {
        this.report('warn', 'maintainers.read', undefined, { path, error: errorInfo(error) });
      }
    }
    if (!list) {
      const team = this.teamSettings();
      if (team?.maintainers?.length) list = team.maintainers.map((login) => String(login).toLowerCase());
    }
    this.maintainers = list;
    return list;
  }

  // The member's GitHub login from Orbit Identity: getActor(), else its request API (identity.get). Unknown until then.
  async refreshLogin() {
    const actor = this.identityActor();
    if (actor) {
      this.login = actor.toLowerCase();
      return this.login;
    }
    const api = this.identity();
    if (typeof api?.request !== 'function') return this.login;
    try {
      const result = await api.request({ operation: 'identity.get' });
      if (typeof result?.actor === 'string' && result.actor) this.login = result.actor.toLowerCase();
    } catch {
      // Identity is not ready yet; it reports later (orbit-identity:loaded).
    }
    return this.login;
  }

  // Whether this device's member may change top-level folders and the vault root: a maintainer, or anyone in a vault
  // without a team (no sync.json and no Orbit Sync). While the maintainers are still being read, or the login is not
  // known yet, the device counts as a member.
  isMaintainer() {
    if (this.maintainers === null) return true;
    if (!this.maintainers) return false;
    const login = this.identityActor()?.toLowerCase() ?? this.login;
    return Boolean(login) && this.maintainers.includes(login);
  }

  isTopFolder(item) {
    return item instanceof TFolder && !isRoot(item) && Boolean(item.parent) && isRoot(item.parent);
  }

  topText() {
    return T.topOnly(this.maintainerHandles());
  }

  // Native menu entries that would rename, delete, copy or move a top-level folder are disabled for members.
  guardMenu(menu, items) {
    if (!this.refusalOf('move', items, undefined, { quiet: true })) return;
    const risky = ['lucide-edit-3', 'lucide-pencil', 'lucide-trash-2', 'lucide-trash', 'lucide-files', 'lucide-copy',
      'lucide-folder-input', 'lucide-folder-tree', 'lucide-folder-symlink', 'lucide-folder-output'];
    const disable = () => {
      for (const entry of menu?.items ?? []) {
        if (entry?.splitExplorerOwn || typeof entry?.setDisabled !== 'function') continue;
        const svg = entry.iconEl?.querySelector?.('svg');
        if (entry.section === 'danger' || (svg && risky.some((name) => svg.classList.contains(name)))) entry.setDisabled(true);
      }
    };
    disable();
    // Items that other plugins add after this one are checked once the menu is built.
    Promise.resolve().then(disable);
  }

  /* ----- Move to… ----- */

  // Opens a fuzzy picker over every folder of the vault (top-level folders first, full paths) and moves the items into
  // the chosen folder, as a drop there would: links are updated, the archive keeps folder paths, and the move is one
  // undoable entry in the history.
  pickFolder(files) {
    const items = outermostItems(files.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item)));
    if (items.length === 0) return;
    const refusal = this.refusalOf('move', items);
    if (refusal) {
      this.noticeRefusal(refusal);
      return;
    }
    const folders = [];
    for (const item of this.app.vault.getAllLoadedFiles()) {
      if (!(item instanceof TFolder) || isRoot(item)) continue;
      if (items.some((moved) => moved instanceof TFolder && inside(item.path, moved.path))) continue;
      // Members are not offered folders they may not change (protection.json).
      if (this.protects(item.path)) continue;
      folders.push(item);
    }
    this.openPicker(folders, T.movePlaceholder, (folder) => { void this.moveToFolder(items, folder); });
  }

  // Obsidian's fuzzy picker over `folders`, top-level folders first, with full paths; maintainers also get the vault root.
  openPicker(folders, placeholder, choose) {
    const Picker = folderPicker();
    if (!Picker) return;
    const depth = (folder) => folder.path.split('/').length;
    const sorted = [...folders].sort((a, b) => (depth(a) === 1) !== (depth(b) === 1) ? (depth(a) === 1 ? -1 : 1) : a.path.localeCompare(b.path));
    if (this.isMaintainer()) sorted.unshift(this.app.vault.getRoot());
    new Picker(this.app, {
      folders: sorted,
      text: (folder) => (isRoot(folder) ? `/ (${T.moveRootName})` : folder.path),
      placeholder,
      choose,
    }).open();
  }

  async moveToFolder(items, folder) {
    const target = isRoot(folder) ? '' : folder.path;
    const refusal = this.moveRefusal(items, target, this.isArchiveDrop(items, target));
    if (refusal) {
      this.noticeRefusal(refusal);
      return null;
    }
    if (items.some((item) => item instanceof TFolder && inside(target, item.path))) {
      new Notice(T.dropSelf);
      return null;
    }
    const archive = this.isArchiveDrop(items, target);
    const section = archive && this.splitActive ? this.sectionOfPath(this.archivePath()) : null;
    return this.dropItems(items, target, { section, archive, notify: true });
  }

  /* ----- Patches ----- */

  patchExplorer(proto) {
    if (this.patched || !proto) return;
    if (!EXPLORER_METHODS.every((name) => typeof proto[name] === 'function')) {
      this.patched = true;
      new Notice(T.unsupported);
      return;
    }
    this.patched = true;
    // The views that loaded before this patch keep calling the original onFileOpen from their event handler.
    this.earlyViews = new WeakSet(this.explorerViews());
    const plugin = this;
    // Items of the other section, outside the pane's folders or not shown in the mode are not in a list.
    const outside = (view, item) => Boolean(plugin.viewSection(view) && item && !plugin.listed(view, item));

    // A folder chosen in a pane is the list's root: its items are listed at the root, without its own row or
    // an indentation, and its row lists nothing.
    this.register(wrapMethod(proto, 'getSortedFolderItems', (original) => function (folder) {
      const section = plugin.viewSection(this);
      if (!section) {
        const items = original.call(this, folder).filter((item) => !plugin.hidesExtension(item.file));
        return plugin.settings.newestFirst ? plugin.newestFirst(items) : items;
      }
      const scope = plugin.scopeFolder(this);
      if (scope && folder === scope) return [];
      const root = isRoot(folder);
      // Obsidian's full sort sorts every folder of the vault: one that this list never shows sorts nothing.
      if (!root && !plugin.mayList(this, folder, section, scope)) return [];
      const items = original.call(this, scope && root ? scope : folder);
      const shown = items.filter((item) => !plugin.hidesExtension(item.file) && plugin.listed(this, item.file, section, scope));
      // Records and audits listed in place are quieter, so they are easy to tell apart from the folder's other items.
      for (const item of shown) plugin.markKind(item, section);
      if (section === AGENT && root) {
        plugin.containerOf(this)?.toggleClass('split-explorer-is-empty', shown.length === 0 && !this.tree?.filter);
      }
      // Top-level folders come and go with sorting: the pane's row follows.
      if (root && plugin.rows.has(this)) plugin.paintRow(this);
      return plugin.settings.newestFirst ? plugin.newestFirst(shown) : shown;
    }));
    // The other section's files are neither highlighted nor revealed here. A view that
    // loaded before this patch still calls the original onFileOpen from its event
    // handler, so revealActiveFile checks again.
    this.register(wrapMethod(proto, 'onFileOpen', (original) => function (file) {
      return original.call(this, outside(this, file) ? null : file);
    }));
    // Revealing the open file focuses its row, which does not choose the pane's folder for new items (setTarget).
    const revealing = (original) => function (...args) {
      const before = plugin.revealing;
      plugin.revealing = true;
      try {
        return original.apply(this, args);
      } finally {
        plugin.revealing = before;
      }
    };
    // A pane whose 待审阅 list shows keeps its tree as it was underneath: opening a page from the list reveals nothing
    // there. Revealing a file on request (Reveal file in navigation) ends the list first.
    this.register(wrapMethod(proto, 'revealActiveFile', (original) => function () {
      if (outside(this, this.activeDom?.file) || plugin.reviewLists.has(this)) return undefined;
      return revealing(original).call(this);
    }));
    this.register(wrapMethod(proto, 'revealInFolder', (original) => function (file) {
      if (outside(this, file)) return undefined;
      if (plugin.reviewLists.has(this)) plugin.setReview(this, false);
      return revealing(original).call(this, file);
    }));
    // A note or folder created from a section stays in that section.
    // It is listed at once: the records or audit mode ends unless the new item belongs to it. An item that the file
    // manager created while another pane had the focus (Obsidian's New folder command asks Files) is shown and renamed
    // in the pane that lists it, which shows its top-level folder if needed.
    this.register(wrapMethod(proto, 'afterCreate', (original) => function (file, newLeaf) {
      const owner = file ? plugin.created.get(file) : null;
      if (owner && owner !== this && plugin.explorerViews().includes(owner)) return owner.afterCreate(file, newLeaf);
      // The new item's name is edited in the tree, which a 待审阅 list would hide.
      if (plugin.reviewLists.has(this)) plugin.setReview(this, false);
      const section = plugin.viewSection(this);
      if (section && file) {
        if (owner !== this) plugin.assignCreated(file, section);
        if (plugin.isPanes() && plugin.paneOf(this) !== 'agent') plugin.scopeTo(this, file);
        plugin.uncover(this, file, section);
      }
      return original.call(this, file, newLeaf);
    }));
    // Renaming a top-level folder in place (menu, F2) is for maintainers, and nothing in a protected path is renamed
    // by a member. Optional, like the others below.
    if (typeof proto.startRenameFile === 'function') {
      this.register(wrapMethod(proto, 'startRenameFile', (original) => function (file, ...rest) {
        const refusal = plugin.splitActive && file ? plugin.mayChange('rename', file) : null;
        if (refusal) {
          plugin.noticeRefusal(refusal);
          return Promise.resolve();
        }
        if (plugin.reviewLists.has(this)) plugin.setReview(this, false);
        return original.call(this, file, ...rest);
      }));
    }
    // A rename that would land in a protected path is refused before Obsidian renames: the name stays being edited
    // with the reason shown, and leaving the field keeps the old name.
    if (typeof proto.saveRename === 'function') {
      this.register(wrapMethod(proto, 'saveRename', (original) => async function (...args) {
        const file = this.fileBeingRenamed, item = file ? this.fileItems?.[file.path] : null;
        const name = item?.innerEl?.getText?.()?.trim?.();
        if (plugin.splitActive && file && name && typeof file.getNewPathAfterRename === 'function') {
          const to = file.getNewPathAfterRename(name);
          const refusal = to === file.path ? null : plugin.mayChange('rename', file, to);
          if (refusal) {
            if (typeof this.displayError === 'function') this.displayError(plugin.refusalText(refusal), item);
            else plugin.noticeRefusal(refusal);
            return false;
          }
        }
        return original.apply(this, args);
      }));
    }
    // New note and New folder. From a pane an item goes into the pane's target (targetFolder): the header buttons, which
    // Obsidian points at the vault root or its default location (the click is noted on its way down, watchHeader), and
    // the empty area's menu (the vault root) ask the pane; a pane without a target that lists several folders, and the
    // Agent pane, offer its folders to pick from. A row menu's folder is kept and becomes the pane's target. Members never
    // create at the vault root or in a protected path. Optional: without this method Obsidian decides.
    if (typeof proto.createAbstractFile !== 'function') return;
    this.register(wrapMethod(proto, 'createAbstractFile', (original) => function (kind, parent, ...rest) {
      if (kind !== 'folder' && kind !== 'file') return original.call(this, kind, parent, ...rest);
      const section = plugin.splitActive ? plugin.viewSection(this) : null;
      const create = (folder) => {
        const refusal = plugin.createRefusal(kind, folder, section);
        if (refusal) {
          plugin.noticeRefusal(refusal);
          return Promise.resolve();
        }
        return original.call(this, kind, folder, ...rest);
      };
      if (!section) return create(parent);
      if (plugin.headerClick === this || !parent || isRoot(parent)) parent = plugin.targetFolder(plugin.paneOf(this), { picked: true });
      else plugin.setTarget(this, parent);
      if (parent) return create(parent);
      plugin.choosePaneFolder(this, kind, create);
      return Promise.resolve();
    }));
  }

  // Notes a click on a header button of an explorer view until the click has been handled.
  watchHeader(view) {
    const el = view.containerEl;
    this.headerViews = this.headerViews ?? new WeakSet();
    if (!el || this.headerViews.has(el)) return;
    this.headerViews.add(el);
    this.registerDomEvent(el, 'click', (event) => {
      if (!(event.target instanceof Element) || !event.target.closest('.nav-header .nav-action-button')) return;
      this.headerClick = view;
      window.setTimeout(() => { if (this.headerClick === view) this.headerClick = null; }, 0);
    }, true);
  }

  // "Reveal file in navigation", breadcrumbs and bookmarks go through the core plugin, which knows only the first
  // Files view. An item is revealed in the pane or list that has it: in Panes, that pane shows its top-level folder
  // (or keeps showing all of its folders), and the pane goes to the item's mode, records or audits, or back to
  // ordinary items.
  patchRevealCommand() {
    const instance = this.app.internalPlugins?.plugins?.[CORE_VIEW]?.instance;
    if (typeof instance?.revealInFolder !== 'function') return;
    const plugin = this;
    this.register(wrapMethod(instance, 'revealInFolder', (original) => async function (file) {
      if (plugin.splitActive && !plugin.isUnified() && file) {
        const section = plugin.classifier.revealSection(file);
        const pane = section === AGENT ? 'agent' : plugin.isPanes() ? plugin.paneOfPath(file.path) : 'upper';
        const view = plugin.paneView(pane);
        if (view) {
          if (plugin.isPanes() && pane !== 'agent') plugin.scopeTo(view, file);
          plugin.uncover(view, file, section);
          if (pane !== 'upper') {
            await plugin.app.workspace.revealLeaf(view.leaf);
            plugin.app.workspace.setActiveLeaf(view.leaf, { focus: true });
            view.sort?.();
            view.revealInFolder?.(file);
            return;
          }
          view.sort?.();
        }
      }
      return original.call(this, file);
    }));
  }

  containerOf(view) {
    return view.navFileContainerEl?.parentElement ?? null;
  }

  /* ----- Panes ----- */

  // The folder each pane showed last on this device: a top-level folder's path, or '' for all of the pane's folders.
  // A pane without a saved choice shows its first folder.
  loadScopes() {
    const saved = this.app.loadLocalStorage(SCOPE_KEY);
    const scopes = {};
    for (const pane of ['upper', 'middle']) {
      const path = saved?.[pane];
      if (path === '' || (typeof path === 'string' && safeVaultPath(path) && !path.includes('/'))) scopes[pane] = path;
    }
    return scopes;
  }

  saveScopes() {
    this.app.saveLocalStorage(SCOPE_KEY, Object.keys(this.scopes).length ? { ...this.scopes } : null);
  }

  // The folders of a pane with their icons. The setting's first group is the upper pane's, its other groups the middle
  // pane's, followed by the top-level Human folders that no group names, so nothing is unreachable. Folders that do not
  // exist are skipped; without groups, every top-level Human folder is in the upper pane.
  // Worked out once per classification (the vault's top-level folders change only with one) and switcher text: sorting
  // asks for them for every item it lists.
  paneFolders(pane) {
    if (pane === 'agent') return [];
    const { generation } = this.classifier, { switcher } = this.settings;
    if (this.paneCache?.generation !== generation || this.paneCache.switcher !== switcher) {
      const upper = this.computePaneFolders('upper'), middle = this.computePaneFolders('middle');
      this.paneCache = {
        generation, switcher, upper, middle,
        tops: { upper: new Set(upper.map(({ folder }) => folder.path)), middle: new Set(middle.map(({ folder }) => folder.path)) },
      };
    }
    return this.paneCache[pane] ?? [];
  }

  // The top-level folder paths of a pane, as a set.
  paneTops(pane) {
    this.paneFolders(pane);
    return this.paneCache?.tops?.[pane] ?? new Set();
  }

  computePaneFolders(pane) {
    const top = this.app.vault.getRoot().children.filter((item) => item instanceof TFolder);
    const find = (name) => top.find((folder) => folder.name === name)
      ?? top.find((folder) => folder.name.toLowerCase() === name.toLowerCase());
    const used = new Set();
    const groups = [];
    for (const group of parseSwitcher(this.settings.switcher)) {
      const entries = [];
      for (const { folder: name, icon } of group) {
        const folder = find(name);
        if (!folder || used.has(folder.path)) continue;
        used.add(folder.path);
        entries.push({ folder, icon });
      }
      if (entries.length) groups.push(entries);
    }
    const rest = top.filter((folder) => !used.has(folder.path) && this.classifier.shows(folder, HUMAN))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((folder) => ({ folder, icon: 'folder' }));
    if (groups.length === 0) return pane === 'upper' ? rest : [];
    return pane === 'upper' ? groups[0] : [...groups.slice(1).flat(), ...rest];
  }

  // The pane that lists a Human path: the pane of its top-level folder; files at the vault root are in the upper pane.
  paneOfPath(path) {
    const top = String(path).split('/')[0];
    return this.paneTops('middle').has(top) ? 'middle' : 'upper';
  }

  // The top-level folder a view lists as its root, or null (targetFolder).
  scopeFolder(view = null) {
    return view ? this.targetFolder(this.paneOf(view)) : null;
  }

  // The folder that a pane means by "here", for drops on its empty area, its listing and new items. With `picked`, first
  // the pane's target (the folder chosen last in it) while new items may still go there; then the pane's root folder:
  // the top-level folder an upper or middle pane lists in Panes, or null while it lists several folders, for the Agent
  // pane, in the unified view's upper pane and while the split is off.
  targetFolder(pane, { picked = false } = {}) {
    if (picked && Object.hasOwn(this.targets, pane)) {
      const path = this.targets[pane];
      const folder = path === '' ? this.app.vault.getRoot() : this.vaultItem(path);
      if (this.usableTarget(pane, folder)) return folder;
      delete this.targets[pane];   // gone, renamed away or no longer listed in the pane
    }
    if (!this.isPanes() || !this.splitActive || pane === 'agent' || (pane === 'upper' && this.isUnified())) return null;
    let path = this.scopes[pane];
    if (path === undefined) path = this.paneFolders(pane)[0]?.folder.path ?? '';
    if (!path) return null;
    const folder = this.vaultItem(path);
    return folder instanceof TFolder && folder.parent && isRoot(folder.parent) ? folder : null;
  }

  // Makes the folder of a row (a folder itself, a file its folder) the target of the view's pane.
  setTarget(view, item) {
    if (!item || !this.viewSection(view)) return;
    const folder = item instanceof TFolder ? item : item.parent;
    if (folder instanceof TFolder) this.targets[this.paneOf(view)] = isRoot(folder) ? '' : folder.path;
  }

  // Whether new items of a pane may go into `folder`: the pane's root folder or a folder it lists, outside the archive;
  // the vault root only for maintainers.
  usableTarget(pane, folder) {
    if (!(folder instanceof TFolder)) return false;
    if (isRoot(folder)) return this.isMaintainer();
    const view = this.paneView(pane), section = view ? this.viewSection(view) : null;
    const archive = this.archivePath();
    if (!section || (archive && inside(folder.path, archive))) return false;
    return folder === this.targetFolder(pane) || this.listed(view, folder, section);
  }

  // Whether a view may list anything inside `folder`: it is inside the pane's folders and holds something of the view's
  // section, of any kind.
  mayList(view, folder, section, scope = this.scopeFolder(view)) {
    if (scope) {
      if (!inside(folder.path, scope.path)) return false;
    } else if (this.isPanes() && this.paneOf(view) !== 'agent' && !this.paneTops(this.paneOf(view)).has(folder.path.split('/')[0])) {
      return false;
    }
    return (this.classifier.maskOf(folder) & BIT[section]) !== 0;
  }

  // The pane whose list has the focus, or null: a note or another view has it, or the split is off.
  activePane() {
    const view = this.app.workspace.activeLeaf?.view;
    return this.splitActive && view && this.explorerViews().includes(view) && this.viewSection(view) ? this.paneOf(view) : null;
  }

  // New items of a pane without a target that lists several folders, and of the Agent pane: Obsidian's fuzzy picker over
  // the folders new items of the pane may go into (top-level folders first; the vault root for maintainers), without the
  // ones this member may not create in; `create(folder)` runs with the choice, which becomes the pane's target.
  choosePaneFolder(view, kind, create) {
    const pane = this.paneOf(view), section = this.viewSection(view);
    const folders = this.app.vault.getAllLoadedFiles().filter((item) => item instanceof TFolder && !isRoot(item)
      && this.usableTarget(pane, item) && !this.createRefusal(kind, item, section, { quiet: true }));
    this.openPicker(folders, T.createPlaceholder, (folder) => {
      this.targets[pane] = isRoot(folder) ? '' : folder.path;
      void create(folder);
    });
  }

  // Why a new item of `kind` ('file' for a note, 'folder', or another file's extension) may not go into `folder` (the
  // vault root when null) from a list of `section`, or null: for members, 'top' at the vault root and 'protected' in a
  // protected path, and 'protected' as well where a folder or a file that is not a note would need a rule line to stay
  // in that section and this device may not write rule lines.
  createRefusal(kind, folder, section = null, options = {}) {
    const parent = folder ?? this.app.vault.getRoot();
    const refusal = this.mayChange('create', null, isRoot(parent) ? '' : parent.path, options);
    if (refusal) return refusal;
    const note = kind === 'file' || kind === 'md';
    return section && !note && !this.mayWriteRules() && this.classifier.sectionOf(parent) !== section ? 'protected' : null;
  }

  // Where a new item goes instead of `folder` (the vault root when null) when this member may not create there: the upper
  // pane's target, else the member's own folder; else `folder` stays, and creating there is refused.
  allowedParent(folder) {
    const parent = folder ?? this.app.vault.getRoot();
    const allowed = (each) => each && !this.mayChange('create', null, isRoot(each) ? '' : each.path, { quiet: true });
    if (allowed(parent)) return parent;
    return [this.targetFolder('upper', { picked: true }), this.memberFolder()].find(allowed) ?? parent;
  }

  // The member's own folder below the member root: one Orbit Collab binds to the member's login (as found when the
  // member root was last opened) or one named "alias (@login)", or null.
  memberFolder() {
    const login = this.identityActor()?.toLowerCase() ?? this.login;
    const root = this.settings.memberRoot ? this.vaultItem(this.settings.memberRoot) : null;
    if (!login || !(root instanceof TFolder)) return null;
    for (const path of this.ownFolders ?? []) {
      const folder = this.vaultItem(path);
      if (folder instanceof TFolder) return folder;
    }
    const queue = [root];
    while (queue.length) {
      for (const child of queue.shift().children) {
        if (!(child instanceof TFolder)) continue;
        if (child.name.toLowerCase().endsWith(`(@${login})`)) return child;
        queue.push(child);
      }
    }
    return null;
  }

  // Obsidian's own commands and other plugins create through the file manager: New note (Mod+N) and its variants, the
  // New folder command, New folder with the selected items, Templater, new canvases and bases. While a pane has the focus
  // their item goes into the pane's target and takes the pane's section, and the pane shows it; with the focus in a
  // note, Obsidian's default location stays. A member's new item never lands at the vault root or in a protected path
  // (allowedParent; else the creation is refused with the reason).
  watchCreation() {
    const manager = this.app.fileManager, plugin = this;
    if (!manager) return;
    if (typeof manager.getNewFileParent === 'function') {
      this.register(wrapMethod(manager, 'getNewFileParent', (original) => function (...args) {
        const pane = plugin.activePane();
        return plugin.allowedParent((pane && plugin.targetFolder(pane, { picked: true })) || original.apply(this, args));
      }));
    }
    const watch = (name, kindOf) => {
      if (typeof manager[name] !== 'function') return;
      this.register(wrapMethod(manager, name, (original) => async function (parent, ...rest) {
        const pane = plugin.activePane(), view = pane ? plugin.paneView(pane) : null, section = view ? plugin.viewSection(view) : null;
        // Without a folder (the New folder command) the pane's target; a folder given, the vault root too, is kept.
        const folder = plugin.allowedParent(parent ?? (pane && plugin.targetFolder(pane, { picked: true })) ?? null);
        const refusal = plugin.createRefusal(kindOf(rest), folder, section);
        if (refusal) {
          plugin.noticeRefusal(refusal);
          throw new Error(plugin.refusalText(refusal));
        }
        const item = await original.call(this, folder, ...rest);
        if (item instanceof TFile || item instanceof TFolder) plugin.claimCreated(item, view, section);
        return item;
      }));
    };
    watch('createNewFile', ([name, extension]) => String(extension || (String(name ?? '').includes('.') ? String(name).split('.').pop() : '') || 'md').toLowerCase());
    watch('createNewFolder', () => 'folder');
  }

  // An item the file manager created: with a pane's focus (`view`) it takes the pane's section. Either way the pane that
  // lists it shows it and starts its rename when Obsidian asks Files to (afterCreate), without changing its section.
  claimCreated(item, view, section) {
    if (view && section) {
      this.assignCreated(item, section);
      this.uncover(view, item, section);
    }
    const listedIn = section ?? this.classifier.sectionOf(item);
    const panes = this.isPanes() && this.splitActive && !this.isUnified();
    const owner = listedIn === AGENT ? view ?? this.paneView('agent') : panes ? this.paneView(this.paneOfPath(item.path)) : view;
    if (owner) this.created.set(item, owner);
  }

  // The kinds a view's pane shows in place: { record, audit }, each true or false.
  modeOf(view) {
    return this.modes[this.modePane(view)] ?? {};
  }

  modePane(view) {
    return this.isPanes() ? this.paneOf(view) : this.agentViews.has(view) ? 'agent' : 'upper';
  }

  // Whether a view lists an item: in its section; in Panes inside the pane's chosen folder, or while the pane shows
  // all of its folders inside one of them (the upper pane also lists the files at the vault root); and of the mode's
  // kind. The Agent pane, which has no mode buttons, lists every kind, and so does a list whose filter box has text.
  // `scope`, when given, is the view's scopeFolder(), worked out once for a whole folder's items.
  listed(view, item, section = this.viewSection(view), scope = undefined) {
    if (!section || !item || !this.inPane(view, item, scope)) return false;
    if (view.tree?.filter || (this.isPanes() && this.paneOf(view) === 'agent')) return this.classifier.shows(item, section);
    if (this.classifier.visible(item, section)) return true;
    // A record or audit item is listed in place while its pane shows that kind, or while the folder it is folded into
    // shows its own (per device). The folder it is folded into is looked for only for an item of such a kind.
    const kinds = KINDS.filter((kind) => this.classifier.visible(item, section, kind));
    if (kinds.length === 0) return false;
    const shown = this.modeOf(view);
    if (kinds.some((kind) => shown[kind])) return true;
    const home = this.homeOf(item, section);
    return kinds.some((kind) => this.reveals.has(`${kind}:${home}`));
  }

  // Whether an item is inside a view's pane: in Panes inside the upper or middle pane's chosen folder, or, while the pane
  // shows all of its folders, inside one of them (the upper pane also lists the files at the vault root). `scope`, when
  // given, is the view's scopeFolder().
  inPane(view, item, scope = undefined) {
    const pane = this.paneOf(view);
    if (!this.isPanes() || pane === 'agent') return true;
    if (scope === undefined) scope = this.scopeFolder(view);
    if (scope) return item !== scope && inside(item.path, scope.path);
    if (isRoot(item)) return true;
    const atRoot = !item.path.includes('/') && !(item instanceof TFolder);
    return (atRoot && pane === 'upper') || this.paneTops(pane).has(item.path.split('/')[0]);
  }

  /* ----- Pages waiting for my review (the 待审阅 switch) ----- */

  // Orbit Identity's review service (api.reviews, version 1), or null while Identity is off or older.
  reviewsApi() {
    try {
      const reviews = this.identity()?.reviews;
      return reviews?.version === 1 && typeof reviews.get === 'function' ? reviews : null;
    } catch {
      return null;
    }
  }

  // The member whose reviews the 待审阅 switch shows: the login Orbit Identity knows, while its review service runs. Whom
  // a page waits for is Identity's to say, so without it (Split View also runs alone) there is no member and no switch.
  reviewer() {
    return this.reviewsApi() ? this.identityActor()?.toLowerCase() ?? null : null;
  }

  // Whether a view's pane has the 待审阅 switch: the upper and middle panes of the Panes layout while they list the Human
  // section (the split on, outside the unified view), and Identity knows the member.
  reviewable(view) {
    return this.isPanes() && this.paneOf(view) !== 'agent' && this.viewSection(view) === HUMAN && Boolean(this.reviewer());
  }

  // Identity loaded or went, or the member changed (`all`: Identity says every review may have changed): every note that
  // names reviewers is asked about again. Identity's other events (it reports one on every window focus) cost nothing.
  // The notes are collected by one pass over the metadata cache the first time a member is known; after that they follow
  // the vault's events (noteReview, moveReview, forgetReview).
  loadReviews({ all = false } = {}) {
    const login = this.reviewer(), reviews = this.reviewsApi();
    if (login && !this.reviewsCollected) {
      this.reviewsCollected = true;
      for (const file of this.app.vault.getMarkdownFiles()) {
        const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
        if (namesReviewers(frontmatter)) this.reviewNotes.set(file, { key: reviewKey(frontmatter), path: file.path, wait: null });
      }
    }
    if (!all && login === this.reviewLogin && reviews === this.reviewSource) return;
    this.reviewLogin = login;
    this.reviewSource = reviews;
    for (const file of this.reviewNotes.keys()) this.reviewDirty.add(file);
    // The switch shows or hides with Identity, also when no page changed.
    this.flushReviews({ always: true });
  }

  // A note's front matter changed (metadataCache `changed`): it is asked about again when it names reviewers or did, and
  // only when a field that decides its review changed.
  noteReview(file) {
    if (!this.reviewsCollected) return;
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const entry = this.reviewNotes.get(file);
    if (!namesReviewers(frontmatter)) {
      if (entry) this.forgetReview(file);
      return;
    }
    const key = reviewKey(frontmatter);
    if (entry?.key === key) return;
    this.reviewNotes.set(file, { key, path: entry?.path ?? file.path, wait: entry?.wait ?? null });
    this.markReview([file]);
  }

  // A rename or move: the notes it carries are asked about again, since Identity may not review them where they are now
  // (the archive, an excluded folder) and their pane may change.
  moveReview(item) {
    if (!this.reviewNotes?.size) return;
    if (item instanceof TFolder) this.markReview([...this.reviewNotes.keys()].filter((file) => inside(file.path, item.path)));
    else if (this.reviewNotes.has(item)) this.markReview([item]);
  }

  // A deleted note, or the notes of a deleted folder, wait no more.
  forgetReview(item) {
    if (!this.reviewNotes?.size) return;
    const files = item instanceof TFolder ? [...this.reviewNotes.keys()].filter((file) => inside(file.path, item.path)) : [item];
    let changed = false;
    for (const file of files) {
      const entry = this.reviewNotes.get(file);
      if (!entry) continue;
      this.reviewNotes.delete(file);
      this.reviewDirty.delete(file);
      changed = changed || Boolean(entry.wait);
    }
    if (changed) this.reviewsChanged();
  }

  // Marks notes to ask Identity about: what changes in one burst (a sync, a review step) is asked about once.
  markReview(files) {
    for (const file of files) this.reviewDirty.add(file);
    if (this.reviewTimer || this.unloading) return;
    this.reviewTimer = window.setTimeout(() => this.flushReviews(), REVIEW_MS);
  }

  // Asks Identity about the marked notes: whether each waits for the member now, and in which state and round. A change
  // repaints the panes' counts and the lists that show it; `always` repaints them anyway.
  flushReviews({ always = false } = {}) {
    window.clearTimeout(this.reviewTimer);
    this.reviewTimer = null;
    const files = [...this.reviewDirty];
    this.reviewDirty.clear();
    const reviews = this.reviewsApi(), login = this.reviewLogin;
    let changed = false;
    if (files.length) {
      this.timed('review.check', () => {
        for (const file of files) {
          const entry = this.reviewNotes.get(file);
          if (!entry) continue;
          const wait = login && reviews ? reviewWait(reviews, file.path, login) : null;
          if (entry.path === file.path && entry.wait?.state === wait?.state && entry.wait?.round === wait?.round) continue;
          entry.path = file.path;
          entry.wait = wait;
          changed = true;
        }
      }, () => ({ notes: files.length }));
    }
    if (changed || always) this.reviewsChanged();
  }

  // The waiting pages changed: the panes' counts follow, and so do the lists that show them.
  reviewsChanged() {
    this.reviewVersion += 1;
    for (const view of this.explorerViews()) {
      if (this.reviewLists.has(view)) this.syncReviewList(view);
      if (this.rows.has(view)) this.paintRow(view);
    }
  }

  // The pages that wait for the member in an upper or middle pane, wherever they lie in its folders (the pane's top-level
  // folders, and for the upper pane the vault root's own pages) and whatever kind of page they are, as { file, state,
  // round }, in the order the pane's tree lists them. Worked out once per change of the waiting pages or of the panes.
  reviewPages(pane) {
    const { newestFirst, switcher } = this.settings;
    const key = `${this.reviewVersion}:${this.classifier.generation}:${switcher}:${newestFirst}`;
    if (this.reviewPagesCache?.key !== key) this.reviewPagesCache = { key };
    if (!this.reviewPagesCache[pane]) {
      const tops = this.paneTops(pane), pages = [];
      for (const [file, { wait }] of this.reviewNotes) {
        if (!wait) continue;
        const slash = file.path.indexOf('/');
        if (slash < 0 ? pane === 'upper' : tops.has(file.path.slice(0, slash))) pages.push({ file, ...wait });
      }
      this.reviewPagesCache[pane] = pages.sort((a, b) => treeOrder(a.file.path, b.file.path, newestFirst));
    }
    return this.reviewPagesCache[pane];
  }

  // How many pages wait for the member in a view's pane: the number on its switch.
  reviewCount(view) {
    return this.reviewable(view) ? this.reviewPages(this.paneOf(view)).length : 0;
  }

  // Turns a pane's 待审阅 switch on or off. On, the pane lists only the pages waiting for the member's review, in place of
  // its tree; the tree stays as it is underneath and comes back unchanged when the switch goes off: its scroll position,
  // open folders and chosen folder, and its Logs and Agent docs switches, which do not apply meanwhile.
  setReview(view, on) {
    const pane = this.modePane(view);
    this.modes[pane] = { ...this.modes[pane], review: Boolean(on) && this.reviewable(view) };
    this.syncReviewList(view);
    if (this.rows.has(view)) this.paintRow(view);
  }

  // A pane's 待审阅 list follows its switch: drawn again for a view that Obsidian rebuilt, ended where the switch is not
  // available (another layout, the split off, the unified view, without Identity).
  syncReviewList(view) {
    const pane = this.modePane(view);
    if (this.modes[pane]?.review && !this.reviewable(view)) this.modes[pane] = { ...this.modes[pane], review: false };
    if (this.modes[pane]?.review) this.openReviewList(view);
    else this.closeReviewList(view);
  }

  // Shows a pane's 待审阅 list in place of its tree, which is hidden as it is; its scroll position is kept for its return.
  openReviewList(view) {
    const container = this.containerOf(view), tree = view.navFileContainerEl;
    if (!container || !tree) return;
    let state = this.reviewLists.get(view);
    if (state?.el.parentElement !== container) {
      state?.observer?.disconnect();
      state?.el.remove();
      const el = createDiv({ cls: 'split-explorer-review-list', attr: { role: 'list', 'aria-label': T.reviewList } });
      container.insertBefore(el, tree.nextSibling);
      state = { el, scroll: state?.scroll ?? tree.scrollTop, signature: null, pages: [], shown: 0, observer: null };
      this.reviewLists.set(view, state);
      this.watchReviewList(view, el);
      this.watchReviewKeys(view);
      container.addClass('split-explorer-reviewing');
    }
    this.renderReviewList(view);
  }

  // Ends a pane's 待审阅 list: the tree comes back where it was.
  closeReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    this.reviewLists.delete(view);
    state.observer?.disconnect();
    state.el.remove();
    this.containerOf(view)?.removeClass('split-explorer-reviewing');
    const tree = view.navFileContainerEl;
    if (!tree) return;
    tree.scrollTop = state.scroll;
    view.tree?.infinityScroll?.compute?.();
  }

  // Draws a pane's 待审阅 list again when what it shows changed (the waiting pages, their state and round, their order),
  // keeping its scroll position and the row chosen with the keyboard. With no page it says so.
  renderReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    const pages = this.reviewPages(this.paneOf(view));
    const signature = JSON.stringify([T.reviewEmpty, pages.map(({ file, state: step, round }) => [file.path, step, round])]);
    if (signature === state.signature) return;
    state.signature = signature;
    const { el } = state, top = el.scrollTop, drawn = state.shown;
    el.setAttribute('aria-label', T.reviewList);
    const focus = el.querySelector('.split-explorer-review-row.has-focus')?.dataset.path;
    state.observer?.disconnect();
    el.empty();
    state.pages = pages;
    state.shown = 0;
    if (pages.length === 0) {
      const empty = el.createDiv({ cls: 'orbit-ui-empty split-explorer-review-empty' });
      setIcon(empty.createDiv(), REVIEW_ICON);
      empty.createDiv({ text: T.reviewEmpty });
      const back = empty.createEl('button', { cls: 'orbit-ui-btn mod-quiet mod-small', text: T.reviewBack });
      back.addEventListener('click', () => this.setReview(view, false));
      return;
    }
    do this.moreReviewRows(view, state); while (state.shown < Math.min(drawn, pages.length));
    el.scrollTop = top;
    if (focus) el.querySelector(`.split-explorer-review-row[data-path="${CSS.escape(focus)}"]`)?.addClass('has-focus');
  }

  // Draws the next REVIEW_PAGE rows of a 待审阅 list; while more remain, a marker at its end draws more once it comes into
  // view (one IntersectionObserver per list).
  moreReviewRows(view, state) {
    state.el.querySelector(':scope > .split-explorer-review-more')?.remove();
    const end = Math.min(state.pages.length, state.shown + REVIEW_PAGE), active = this.app.workspace.getActiveFile();
    for (let at = state.shown; at < end; at++) this.reviewRow(state.el, state.pages[at], active);
    state.shown = end;
    state.observer?.disconnect();
    if (end >= state.pages.length) return;
    const marker = state.el.createDiv({ cls: 'split-explorer-review-more' });
    state.observer = state.observer ?? new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && this.reviewLists.get(view) === state) this.moreReviewRows(view, state);
    }, { root: state.el });
    state.observer.observe(marker);
  }

  // One row of a 待审阅 list, drawn like a row of Files: the page's name, then in a muted second line its folder (the last
  // two folders; the whole path in the tooltip), and a chip when changes were requested or the review is in a later round.
  reviewRow(list, { file, state, round }, active) {
    const row = list.createDiv({ cls: 'tree-item-self is-clickable split-explorer-review-row', attr: { role: 'listitem', 'data-path': file.path } });
    row.toggleClass('is-active', file === active);
    const text = row.createDiv({ cls: 'split-explorer-review-text' });
    text.createDiv({ cls: 'tree-item-inner split-explorer-review-name', text: file.basename });
    const folder = parentOf(file.path), parts = folder ? folder.split('/') : [];
    const where = text.createDiv({ cls: 'split-explorer-review-folder', text: parts.length ? parts.slice(-2).join(' › ') : T.moveRootName });
    if (parts.length > 2) setTooltip?.(where, folder, { placement: 'bottom' });
    const chip = state === 'changes-requested' ? [T.reviewChanges, 'orange'] : round > 1 ? [T.reviewRound(round), 'gray'] : null;
    if (chip) row.createSpan({ cls: 'orbit-ui-chip split-explorer-review-chip', text: chip[0], attr: { 'data-tone': chip[1] } });
    // Dragged into a note, the row links the page, as a row of Files does.
    this.app.dragManager?.handleDrag?.(row, (event) => this.app.dragManager.dragFile(event, file));
  }

  // The pointer on a 待审阅 list, handled on the list itself (its rows come and go): a click opens the page (Mod-click or a
  // middle click in a new tab), a right-click shows the file's menu, Mod-hover its preview.
  watchReviewList(view, el) {
    const hit = (event) => {
      const row = event.target instanceof Element ? event.target.closest('.split-explorer-review-row') : null;
      const file = row ? this.app.vault.getAbstractFileByPath(row.dataset.path) : null;
      return file instanceof TFile ? { row, file } : null;
    };
    el.addEventListener('click', (event) => {
      const target = hit(event);
      if (!target) return;
      el.querySelector('.split-explorer-review-row.has-focus')?.removeClass('has-focus');
      void this.app.workspace.openLinkText(target.file.path, '', Keymap.isModEvent(event));
    });
    el.addEventListener('mousedown', (event) => { if (event.button === 1 && hit(event)) event.preventDefault(); });
    el.addEventListener('auxclick', (event) => {
      const target = event.button === 1 ? hit(event) : null;
      if (target) void this.app.workspace.openLinkText(target.file.path, '', 'tab');
    });
    el.addEventListener('contextmenu', (event) => {
      const target = hit(event);
      if (!target) return;
      event.preventDefault();
      const menu = new Menu();
      this.app.workspace.trigger('file-menu', menu, target.file, REVIEW_MENU, null);
      menu.showAtMouseEvent(event);
    });
    el.addEventListener('mouseover', (event) => {
      const target = hit(event);
      if (target) this.app.workspace.trigger('hover-link', { event, source: CORE_VIEW, hoverParent: view, targetEl: target.row, linktext: target.file.path });
    });
  }

  // While a pane's 待审阅 list shows, the keys of its view reach the list instead of the hidden tree, whose arrows would
  // move through rows nobody sees and whose Delete would remove the item chosen there. Keys the list does not use go to
  // the app's own hotkeys.
  watchReviewKeys(view) {
    const scope = view.scope;
    this.reviewScopes = this.reviewScopes ?? new WeakSet();
    if (typeof scope?.handleKey !== 'function' || this.reviewScopes.has(scope)) return;
    this.reviewScopes.add(scope);
    const plugin = this;
    this.register(wrapMethod(scope, 'handleKey', (original) => function (event, info) {
      if (!plugin.reviewLists.has(view)) return original.call(this, event, info);
      return plugin.reviewListKey(view, event) ? false : this.parent?.handleKey(event, info);
    }));
  }

  // The keys of a 待审阅 list: ↑ ↓ Home End choose a row, Enter or Space opens it (Mod+Enter in a new tab). True when the
  // key was the list's.
  reviewListKey(view, event) {
    const el = this.reviewLists.get(view)?.el;
    const rows = el ? [...el.querySelectorAll('.split-explorer-review-row')] : [];
    const at = rows.findIndex((row) => row.hasClass('has-focus'));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      const row = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, to))];
      if (row) {
        rows[at]?.removeClass('has-focus');
        row.addClass('has-focus');
        row.scrollIntoView({ block: 'nearest' });
      }
      return true;
    }
    if ((event.key === 'Enter' || event.key === ' ') && rows[at]) {
      void this.app.workspace.openLinkText(rows[at].dataset.path, '', Keymap.isModEvent(event));
      return true;
    }
    return false;
  }

  // The open page is marked in the 待审阅 lists, as Files marks it.
  markReviewActive(file) {
    for (const { el } of this.reviewLists.values()) {
      for (const row of el.querySelectorAll('.split-explorer-review-row')) row.toggleClass('is-active', row.dataset.path === file?.path);
    }
  }

  // Shows another folder in a view's pane; choosing the shown folder again shows all of the pane's folders. Other panes
  // keep theirs.
  setScope(view, path, { toggle = false } = {}) {
    const pane = this.paneOf(view);
    if (pane === 'agent') return;
    // A folder chosen while the 待审阅 list shows is shown in the tree.
    if (this.reviewLists.has(view)) this.setReview(view, false);
    const current = this.scopeFolder(view)?.path ?? '';
    this.scopes[pane] = toggle && current === path ? '' : path;
    this.saveScopes();
    delete this.targets[pane];   // new items go to the pane's new folder until a row is chosen there
    this.memberShown.delete(view);
    this.decorate(view);
    view.sort?.();
    view.onFileOpen?.(this.app.workspace.getActiveFile());
    this.showMemberFolders();
  }

  // Before a reveal: the folder of the pane that lists the item. A pane that shows all of its folders lists it already.
  scopeTo(view, item) {
    const top = item.path.split('/')[0];
    const current = this.scopeFolder(view);
    if (!item.path.includes('/')) {
      if (current) this.setScope(view, '');
      return;
    }
    if (current && current.path !== top) this.setScope(view, top);
  }

  // A pane's one row above its list: its folder icons on the left (the Agent pane shows a small mark), its actions on
  // the right. Obsidian's own buttons are hidden; the actions keep their functions. Built again only when the icons or
  // the language change; the active icon and pressed buttons are marked on every call.
  paintRow(view) {
    const container = this.containerOf(view);
    if (!container) return;
    const pane = this.paneOf(view);
    container.addClass('split-explorer-pane');
    let row = this.rows.get(view);
    if (!row || row.parentElement !== container) {
      row?.remove();
      row = createDiv({ cls: 'split-explorer-row' });
      const header = view.headerDom?.navHeaderEl;
      container.insertBefore(row, header?.parentElement === container ? header : container.firstChild);
      this.rows.set(view, row);
    }
    const folders = this.paneFolders(pane);
    const key = JSON.stringify([pane, folders.map(({ folder, icon }) => [folder.path, icon]), T.section[AGENT], T.actionNew]);
    if (row.dataset.key !== key) {
      row.dataset.key = key;
      row.empty();
      const left = row.createDiv({ cls: 'split-explorer-switcher', attr: { role: 'toolbar' } });
      if (pane === 'agent') {
        // The robot folds the Agent pane down to this row, and unfolds it to its earlier height.
        const mark = left.createDiv({ cls: 'clickable-icon split-explorer-pane-mark', attr: { role: 'button', tabindex: '0' } });
        setIcon(mark, ICONS[AGENT]);
        mark.addEventListener('click', () => this.setAgentFolded(!this.agentFolded));
        mark.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.setAgentFolded(!this.agentFolded);
        });
      }
      for (const { folder, icon } of folders) {
        const path = folder.path;
        const el = left.createDiv({ cls: 'clickable-icon split-explorer-switch', attr: { role: 'button', tabindex: '0', 'aria-label': folder.name } });
        el.dataset.scope = path;
        setIcon(el, icon);
        if (!el.querySelector('svg')) setIcon(el, 'folder');
        setTooltip?.(el, folder.name, { placement: 'bottom' });
        el.addEventListener('click', () => this.setScope(view, path, { toggle: true }));
        el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.setScope(view, path, { toggle: true });
        });
        this.dropTarget(el, (items, over) => this.dropOnFolderIcon(items, path, over));
      }
      const right = row.createDiv({ cls: 'split-explorer-actions' });
      const action = (icon, label, onClick, cls = '') => {
        const el = right.createDiv({ cls: `clickable-icon split-explorer-action ${cls}`.trim(), attr: { role: 'button', tabindex: '0', 'aria-label': label } });
        setIcon(el, icon);
        setTooltip?.(el, label, { placement: 'bottom' });
        el.addEventListener('click', (event) => onClick(event, el));
        el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onClick(event, el);
        });
        return el;
      };
      const create = action('square-pen', T.actionNew, (event) => this.createItem(view, 'file', event)); create.dataset.action = 'new';
      create.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.newMenu(view, event);
      });
      if (pane !== 'agent') {
        // 待审阅, left of the Logs and Agent docs switches: the pages waiting for the member's review.
        const review = action(REVIEW_ICON, T.reviewButton(0), () => this.setReview(view, !this.modeOf(view).review), 'split-explorer-mode-button split-explorer-review-button');
        review.dataset.kind = 'review';
        if (!review.querySelector('svg')) setIcon(review, 'mail');
        for (const kind of KINDS) {
          const el = action(KIND_ICONS[kind], T.modeButton[kind], () => this.setMode(view, kind, !this.modeOf(view)[kind]), 'split-explorer-mode-button');
          el.dataset.kind = kind;
          if (!el.querySelector('svg')) setIcon(el, kind === 'audit' ? 'file-search' : 'history');
        }
      }
      action('more-horizontal', T.actionMore, (event) => this.moreMenu(view, event));
    }
    const mark = row.querySelector('.split-explorer-pane-mark');
    if (mark) {
      const tip = T.agentFold[this.agentFolded ? 'unfold' : 'fold'];
      mark.toggleClass('is-active', this.agentFolded);
      mark.setAttribute('aria-pressed', String(this.agentFolded));
      if (mark.dataset.tip !== tip) {
        mark.dataset.tip = tip;
        mark.setAttribute('aria-label', tip);
        setTooltip?.(mark, tip, { placement: 'bottom' });
      }
    }
    const current = this.scopeFolder(view)?.path ?? '';
    for (const el of row.querySelectorAll('.split-explorer-switch')) {
      const active = Boolean(current) && el.dataset.scope === current;
      el.toggleClass('is-active', active);
      el.setAttribute('aria-pressed', String(active));
    }
    // While the 待审阅 list shows, Logs and Agent docs do not apply: they keep their state and look disabled.
    const reviewing = Boolean(this.modeOf(view).review);
    for (const el of row.querySelectorAll('.split-explorer-mode-button')) {
      const active = Boolean(this.modeOf(view)[el.dataset.kind]), off = reviewing && el.dataset.kind !== 'review';
      el.toggleClass('is-active', active);
      el.setAttribute('aria-pressed', String(active));
      el.toggleClass('is-disabled', off);
      el.setAttribute('aria-disabled', String(off));
    }
    // 待审阅 shows how many pages wait for the member in the pane's folders (99+ at most) and is dimmed while none does; it
    // is hidden while Orbit Identity does not run or does not know the member.
    const review = row.querySelector('.split-explorer-review-button');
    if (review) {
      review.toggleClass('split-explorer-hidden', !this.reviewable(view));
      const count = this.reviewCount(view);
      const text = count ? String(count > 99 ? '99+' : count) : '';
      if (review.dataset.count !== text) review.dataset.count = text;
      review.toggleClass('is-empty', !count);
      const tip = T.reviewButton(count);
      if (review.dataset.tip !== tip) {
        review.dataset.tip = tip;
        review.setAttribute('aria-label', tip);
        setTooltip?.(review, tip, { placement: 'bottom' });
      }
    }
  }

  // Folds the Agent pane down to its one row, or unfolds it to its earlier height, on this device. The leaf stays open: its
  // tab group only stops growing (its saved height is kept for unfolding) and its list is hidden.
  setAgentFolded(folded) {
    this.agentFolded = Boolean(folded);
    // '0' records an unfold, so that the default fold (onload) no longer applies; older builds read it as unfolded.
    this.app.saveLocalStorage(AGENT_FOLD_KEY, this.agentFolded ? '1' : '0');
    // The height to come back to: the Agent tab group's stored dimension before folding.
    if (this.agentFolded) {
      const dimension = this.agentLeaves()[0]?.parent?.dimension;
      this.app.saveLocalStorage(AGENT_HEIGHT_KEY, Number.isFinite(dimension) && dimension >= 5 && dimension < 100 ? String(dimension) : null);
    }
    for (const leaf of this.agentLeaves()) if (leaf.view && this.rows.has(leaf.view)) this.paintRow(leaf.view);
    this.applyAgentFold();
  }

  // The folded group keeps exactly the pane's row: its height is the row's, measured, so that neither the flex layout nor
  // Obsidian's resize handle can take it to 0 and leave nothing to click.
  applyAgentFold() {
    const fold = this.agentFolded && this.isPanes() && this.splitActive;
    for (const leaf of this.agentLeaves()) {
      const group = leaf.parent, el = group?.containerEl;
      if (!el?.toggleClass) continue;
      const folded = fold && (group.children?.length ?? 1) === 1;
      // The row is measured when the group folds, not on every layout change; a row not drawn yet is measured again.
      if (folded && el.dataset.foldMeasured !== '1') {
        const row = leaf.view ? this.rows.get(leaf.view) : null;
        const measured = Math.ceil(row?.getBoundingClientRect?.().height || 0);
        const height = measured >= 20 ? measured + 2 : FOLDED_ROW_HEIGHT;
        el.style.setProperty('--split-explorer-folded-height', `${height}px`);
        el.dataset.foldMeasured = measured >= 20 ? '1' : '';
      } else if (!folded && el.dataset.foldMeasured !== undefined) {
        el.style.removeProperty?.('--split-explorer-folded-height');
        delete el.dataset.foldMeasured;
      }
      el.toggleClass('split-explorer-pane-folded', folded);
      if (folded) {
        // The fold keeps the group's dimension at the height remembered for unfolding. A device folded by default has
        // none yet: the group's own dimension is remembered first (with the fold, so that it stays folded), so neither
        // this device's pane sizes nor the team layout that a maintainer's device shares change.
        if (this.app.loadLocalStorage(AGENT_HEIGHT_KEY) == null && Number.isFinite(group.dimension) && group.dimension >= 5 && group.dimension < 100) {
          this.app.saveLocalStorage(AGENT_HEIGHT_KEY, String(group.dimension));
          if (this.app.loadLocalStorage(AGENT_FOLD_KEY) == null) this.app.saveLocalStorage(AGENT_FOLD_KEY, '1');
        }
        this.guardFold(group);
      } else if (this.foldGuards.has(group)) this.unguardFold(group, this.foldGuards.get(group));
    }
    // Groups replaced by a new layout lose their guard.
    const groups = new Set(this.agentLeaves().map((leaf) => leaf.parent));
    for (const [group, uninstall] of this.foldGuards) if (!groups.has(group)) { uninstall(); this.foldGuards.delete(group); }
  }

  // The dimension the folded Agent pane keeps in the layout: the one remembered when it was folded, else 25.
  agentDimension() {
    const saved = Number(this.app.loadLocalStorage(AGENT_HEIGHT_KEY));
    return Number.isFinite(saved) && saved >= 5 && saved < 100 ? saved : AGENT_DIMENSION;
  }

  // While folded, the Agent tab group's stored dimension stays its unfolded one. Obsidian sets dimensions from the DOM
  // when a divider is dragged or the window resized, which would store the folded row's height; the guard keeps the
  // Agent value and scales the siblings so the split's total stays the same, keeping the ratio the user gave them. The
  // CSS holds the folded row, so nothing changes on screen, and getLayout() and the team layout record the unfolded
  // proportions.
  guardFold(group) {
    if (typeof group?.setDimension !== 'function') return;
    if (!this.foldGuards.has(group)) {
      const plugin = this;
      let scaling = false;
      const uninstall = wrapMethod(group, 'setDimension', (original) => function (value, ...rest) {
        // A split without stored dimensions (null) is left as Obsidian makes it.
        const result = original.call(this, value === null ? null : plugin.agentDimension(), ...rest);
        if (!scaling) {
          scaling = true;
          Promise.resolve().then(() => { try { plugin.balanceFold(group); } finally { scaling = false; } });
        }
        return result;
      });
      this.foldGuards.set(group, uninstall);
    }
    const siblings = (group.parent?.children ?? []).filter((child) => child !== group);
    if (siblings.length && siblings.every((child) => Number.isFinite(child.dimension))) {
      group.setDimension(this.agentDimension());
      this.balanceFold(group);
    }
  }

  // Scales the Agent group's siblings so that, with its kept dimension, the split adds up to 100 again.
  balanceFold(group) {
    const split = group?.parent, siblings = (split?.children ?? []).filter((child) => child !== group);
    if (!siblings.length || siblings.some((child) => !Number.isFinite(child.dimension) || typeof child.setDimension !== 'function')) return;
    const keep = this.agentDimension(), total = siblings.reduce((sum, child) => sum + child.dimension, 0);
    if (!(total > 0) || Math.abs(total + keep - 100) < 0.01) return;
    const scale = (100 - keep) / total;
    for (const child of siblings) child.setDimension(child.dimension * scale);
    this.app.workspace.requestSaveLayout?.();
  }

  // Removes the guard and, when the stored dimension is smaller than the remembered one (a fold from an older build, or
  // one Obsidian recomputed before the guard), restores the remembered height.
  unguardFold(group, uninstall) {
    uninstall?.();
    this.foldGuards.delete(group);
    const keep = this.agentDimension();
    if (typeof group?.setDimension === 'function' && (!Number.isFinite(group.dimension) || group.dimension < keep)) {
      const siblings = (group.parent?.children ?? []).filter((child) => child !== group);
      if (siblings.every((child) => Number.isFinite(child.dimension))) {
        group.setDimension(keep);
        this.balanceFold(group);
      }
    }
  }

  removeRow(view) {
    this.rows.get(view)?.remove();
    this.rows.delete(view);
    this.containerOf(view)?.removeClass('split-explorer-pane');
  }

  // New note or New folder from a pane's row: Obsidian's own handlers, in the pane's target (createAbstractFile).
  createItem(view, kind, event) {
    this.headerClick = view;
    window.setTimeout(() => { if (this.headerClick === view) this.headerClick = null; }, 0);
    const handler = kind === 'folder' ? view.onCreateNewFolderClick : view.onCreateNewNoteClick;
    if (typeof handler === 'function') handler.call(view, event ?? new MouseEvent('click'));
    else view.createAbstractFile?.(kind, null, 'tab');
  }

  // The New button's menu: New note and New folder.
  newMenu(view, event) {
    if (typeof Menu !== 'function') return;
    const menu = new Menu();
    menu.addItem((item) => item.setTitle(T.actionNewNote).setIcon('square-pen').onClick(() => this.createItem(view, 'file')));
    menu.addItem((item) => item.setTitle(T.actionNewFolder).setIcon('folder-plus').onClick(() => this.createItem(view, 'folder')));
    menu.showAtMouseEvent(event);
  }

  // The More button's menu: Obsidian's sort orders, collapse or expand all, and auto-reveal of the active file.
  moreMenu(view, event) {
    if (typeof Menu !== 'function') return;
    const menu = new Menu();
    menu.addItem((item) => item.setTitle(T.actionNewFolder).setIcon('folder-plus').onClick(() => this.createItem(view, 'folder')));
    menu.addSeparator();
    if (typeof view.setSortOrder === 'function') {
      for (const order of SORT_ORDERS) {
        menu.addItem((item) => item.setTitle(T.sortOrder[order]).setChecked(view.sortOrder === order).onClick(() => view.setSortOrder(order)));
      }
      menu.addSeparator();
    }
    const tree = view.tree;
    if (typeof tree?.setCollapseAll === 'function') {
      menu.addItem((item) => item.setTitle(T.collapseAll).setIcon('chevrons-down-up').onClick(() => tree.setCollapseAll(true)));
      menu.addItem((item) => item.setTitle(T.expandAll).setIcon('chevrons-up-down').onClick(() => tree.setCollapseAll(false)));
    }
    if (typeof view.onToggleAutoReveal === 'function') {
      menu.addItem((item) => item.setTitle(T.autoReveal).setIcon('gallery-vertical').setChecked(Boolean(view.autoRevealFile))
        .onClick(() => view.onToggleAutoReveal()));
    }
    menu.showAtMouseEvent(event);
  }

  // Items dropped on a folder icon move into that folder, exactly as on its row.
  // A folder never goes into itself, and only maintainers move a top-level folder; a refused drop is not highlighted.
  dropOnFolderIcon(items, path, over) {
    const folder = this.vaultItem(path);
    if (!(folder instanceof TFolder) || !this.splitActive || this.isUnified()) return null;
    items = items.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    if (items.length === 0 || items.some((item) => item instanceof TFolder && inside(path, item.path))) return null;
    const moves = items.filter((item) => parentOf(item.path).toLowerCase() !== path.toLowerCase());
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    const cross = from ? from !== HUMAN : items.some((item) => this.classifier.sectionOf(item) !== HUMAN);
    if (moves.length === 0 && !cross) return null;
    const refusal = this.moveRefusal(moves, path, this.isArchiveDrop(items, path), { quiet: over });
    if (refusal) {
      if (!over) this.noticeRefusal(refusal);
      return null;
    }
    if (!over) {
      const archive = this.isArchiveDrop(items, path);
      this.endDrag();
      this.dropItems(items, path, { section: HUMAN, archive, notify: cross || archive });
    }
    return T.dropInto(folder.name);
  }

  // Whether a file is kept out of every list: a type the setting hiddenExtensions names, or this plugin's history in the
  // store. Search and the quick switcher still find it.
  hidesExtension(file) {
    if (!(file instanceof TFile)) return false;
    const list = this.settings?.hiddenExtensions;
    return (Boolean(list?.length) && list.includes(String(file.extension).toLowerCase())) || this.isHistoryPath(file.path);
  }

  // The top-level folders of each pane, for other plugins; Agent lists the top-level folders whose own section is Agent.
  apiPaneFolders() {
    if (!this.isPanes() || !this.splitActive) return null;
    const paths = (pane) => this.paneFolders(pane).map(({ folder }) => folder.path);
    const agent = this.app.vault.getRoot().children
      .filter((item) => item instanceof TFolder && !isHiddenPath(item.path) && this.classifier.sectionOf(item) === AGENT)
      .map((folder) => folder.path).sort((a, b) => a.localeCompare(b));
    return { upper: paths('upper'), middle: paths('middle'), agent };
  }

  // Orbit Identity's canonical property order (api.properties.order: an array of keys, or a function that returns one),
  // in lower case, or null while Identity is off or older.
  propertyOrder() {
    try {
      const raw = this.identity()?.properties?.order;
      const order = typeof raw === 'function' ? raw() : raw;
      return Array.isArray(order) ? order.filter((key) => typeof key === 'string').map((key) => key.toLowerCase()) : null;
    } catch {
      return null;
    }
  }

  // The owners and duty of the folders that have a rule of their own in Identity's access rules (api.access.rules()),
  // by lower-case folder path, read once per change of the rules (orbit-access:changed).
  ownerRules() {
    if (this.owners !== undefined) return this.owners;
    this.owners = null;
    try {
      const rules = this.accessApi()?.rules?.();
      if (rules && typeof rules === 'object') {
        this.owners = new Map();
        for (const [key, rule] of Object.entries(rules)) {
          if (!key.endsWith('/') || !rule || typeof rule !== 'object') continue;
          const owners = Array.isArray(rule.owners) ? rule.owners.filter((login) => typeof login === 'string' && login) : [];
          const duty = typeof rule.duty === 'string' ? rule.duty.trim().slice(0, 200) : '';
          if (owners.length || duty) this.owners.set(key.slice(0, -1).toLowerCase(), { owners, duty });
        }
      }
    } catch (error) {
      this.report('warn', 'access.rules', undefined, { error: errorInfo(error) });
    }
    return this.owners;
  }

  // Who is in charge of a folder, for its row's tooltip: the owners of Identity's effective rule there (the union along
  // the folder's chain of rules, api.access.effective), grouped by the folder whose rule names them, the folder's own
  // first and those of a folder above with 继承自 <folder>, each owner once; then the nearest duty. Worked out once per
  // folder and change of the rules (forgetOwners).
  ownerTip(folder) {
    this.ownerTips = this.ownerTips ?? new Map();
    const key = folder.path.toLowerCase();
    if (this.ownerTips.has(key)) return this.ownerTips.get(key);
    let tip = '';
    try {
      const rule = this.accessApi()?.effective?.(folder.path), rules = this.ownerRules();
      if (rule && rules) {
        const named = new Set(), groups = [];
        for (const source of [...(rule.sources?.owners ?? [])].reverse()) {
          const path = String(source).replace(/\/$/, '');
          const logins = (rules.get(path.toLowerCase())?.owners ?? []).filter((login) => !named.has(login));
          for (const login of logins) named.add(login);
          if (logins.length) groups.push(path.toLowerCase() === key ? this.handles(logins) : T.ownersFrom(this.handles(logins), path));
        }
        const duty = typeof rule.duty === 'string' ? rule.duty.trim().slice(0, 200) : '';
        if (groups.length || duty) tip = T.ownersTip(groups.join(T.ownersSeparator), duty);
      }
    } catch (error) {
      this.report('warn', 'access.effective', undefined, { path: folder.path, error: errorInfo(error) });
    }
    this.ownerTips.set(key, tip);
    return tip;
  }

  // A folder row's tooltip names who is in charge there (ownerTip). It is set when the pointer comes to the row, before
  // Obsidian shows the row's tooltip a moment later; nothing is asked while the rows are drawn.
  paintOwner(el) {
    const folder = this.vaultItem(el.dataset.path);
    const tip = folder instanceof TFolder ? this.ownerTip(folder) : '';
    if ((el.dataset.ownersTip ?? '') === tip) return;
    el.dataset.ownersTip = tip;
    if (tip) setTooltip?.(el, tip, { placement: 'right' });
    else el.removeAttribute('aria-label');
  }

  // The access rules, the admins or the member changed (orbit-access:changed), or Identity loaded: the owners are worked
  // out again when a row's tooltip is about to show.
  forgetOwners() {
    this.owners = undefined;
    this.ownerTips = null;
  }

  // Marks a listed row that is a record or an audit item (or a folder of them), and unmarks an ordinary one.
  markKind(item, section) {
    const el = item?.el;
    if (!el?.toggleClass) return;
    const ordinary = this.classifier.visible(item.file, section);
    const kind = ordinary ? null : KINDS.find((each) => this.classifier.visible(item.file, section, each)) ?? null;
    el.toggleClass('split-explorer-record', kind === 'record');
    el.toggleClass('split-explorer-audit', kind === 'audit');
  }

  // Newest first among siblings whose names begin with a date (setting newestFirst).
  newestFirst(items) {
    return newestFirst(items, (item) => item?.file instanceof TFolder, (item) => (item?.file instanceof TFile ? item.file.basename : item?.file?.name));
  }

  /* ----- Records and audits ----- */

  // In Two lists, the header buttons that switch a list to its records or to its AI audits and research.
  paintModeButtons(view) {
    let buttons = this.modeButtons.get(view);
    if (!buttons || !buttons.record.isConnected || !buttons.audit.isConnected) {
      if (typeof view.headerDom?.addNavButton !== 'function') return;
      buttons?.record?.remove();
      buttons?.audit?.remove();
      buttons = {};
      for (const kind of KINDS) {
        const el = view.headerDom.addNavButton(KIND_ICONS[kind], '', () => this.setMode(view, kind, !this.modeOf(view)[kind]), 'split-explorer-mode-button');
        if (!el.querySelector('svg')) setIcon(el, kind === 'audit' ? 'file-search' : 'history');
        buttons[kind] = el;
      }
      this.modeButtons.set(view, buttons);
    }
    for (const kind of KINDS) {
      const el = buttons[kind];
      const active = Boolean(this.modeOf(view)[kind]);
      el.toggleClass('is-active', active);
      el.setAttribute('aria-pressed', String(active));
      const tip = T.modeButton[kind];
      if (el.dataset.tip !== tip) {
        el.dataset.tip = tip;
        el.setAttribute('aria-label', tip);
        setTooltip?.(el, tip);
      }
    }
  }

  removeModeButtons(view) {
    const buttons = this.modeButtons.get(view);
    buttons?.record?.remove();
    buttons?.audit?.remove();
    this.modeButtons.delete(view);
  }

  // Shows a kind (records or audits) in place in a view's pane, or folds it away again; other panes keep theirs. Only the
  // folders that hold such items are listed again, folders keep their open or closed state and the row at the top of
  // the list stays where it is. While the pane's 待审阅 list shows, the two switches do not apply.
  setMode(view, kind, on) {
    const pane = this.modePane(view);
    if (!KINDS.includes(kind) || (this.isPanes() && pane === 'agent') || this.reviewLists.has(view)) return;
    this.modes[pane] = { ...this.modes[pane], [kind]: Boolean(on) };
    this.decorate(view);
    const section = this.viewSection(view);
    if (!section) return;
    this.refreshFolders(view, this.foldersWith(view, section, kind));
  }

  // The outermost folder or file on an item's path that its section does not list as an ordinary item: the folder it is
  // in is where it is folded away ('' at the vault root). The item's own folder when the item itself is the first.
  homeOf(item, section) {
    const path = [];
    for (let level = item; level && !isRoot(level); level = level.parent) path.unshift(level);
    const outer = path.find((level) => !this.classifier.visible(level, section)) ?? item;
    return outer.parent && !isRoot(outer.parent) ? outer.parent.path : '';
  }

  // The folders of a view whose lists change when `kind` is shown or hidden below `under` (all of them by default): the
  // view's root and every folder that holds such an item in the section.
  foldersWith(view, section, kind, under = null) {
    const folders = [];
    const root = this.scopeFolder(view) ?? this.app.vault.getRoot();
    const start = under ?? root;
    const walk = (folder) => {
      if (!(this.classifier.masksOf(folder)[kind] & BIT[section])) return;
      folders.push(folder);
      for (const child of folder.children) if (child instanceof TFolder) walk(child);
    };
    walk(start);
    if (!folders.includes(root) && !under) folders.unshift(root);
    return folders;
  }

  // Lists the given folders of a view again, and only them (their children in Obsidian's virtual tree), then keeps the
  // first visible row where it was. A full sort would rebuild the list and lose the reader's place.
  refreshFolders(view, folders) {
    const scroll = view.tree?.infinityScroll, container = view.navFileContainerEl;
    if (!scroll || !container || typeof view.getSortedFolderItems !== 'function') {
      view.requestSort?.();
      return;
    }
    const anchor = this.anchorRow(container);
    const root = this.scopeFolder(view) ?? this.app.vault.getRoot();
    for (const folder of folders) {
      if (folder === root || isRoot(folder)) {
        if (scroll.rootEl?.vChildren) {
          scroll.rootEl.vChildren.setChildren(view.getSortedFolderItems(this.app.vault.getRoot()));
          scroll.invalidate(scroll.rootEl, true);
        }
        continue;
      }
      const item = view.fileItems?.[folder.path];
      if (!item || typeof item.sort !== 'function') continue;
      item.sort();
      scroll.invalidate(item, true);
    }
    if (view.tree?.filter) view.tree.applySearchFilter?.();
    scroll.compute();
    if (anchor) {
      const row = container.querySelector(`.tree-item-self[data-path="${CSS.escape(anchor.path)}"]`);
      if (row) container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - anchor.offset;
    }
  }

  // The first row the reader sees: its path and its distance from the top of the list.
  anchorRow(container) {
    const top = container.getBoundingClientRect().top;
    for (const row of container.querySelectorAll('.tree-item-self[data-path]')) {
      const rect = row.getBoundingClientRect();
      if (rect.height && rect.bottom > top) return { path: row.dataset.path, offset: rect.top - top };
    }
    return null;
  }

  // The folders that show their own records or audits on this device, as 'record:<path>' or 'audit:<path>'.
  loadReveals() {
    const saved = this.app.loadLocalStorage(REVEALS_KEY);
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === 'string' && /^(?:record|audit):/.test(key)) : []);
  }

  saveReveals() {
    this.app.saveLocalStorage(REVEALS_KEY, this.reveals.size ? [...this.reveals].sort() : null);
  }

  // Shows or folds away the records (or audits) folded into one folder, in every list that shows the folder.
  revealIn(folder, kind, on) {
    const key = `${kind}:${folder && !isRoot(folder) ? folder.path : ''}`;
    if (on) this.reveals.add(key);
    else this.reveals.delete(key);
    this.saveReveals();
    for (const view of this.explorerViews()) {
      const section = this.viewSection(view);
      if (!section) continue;
      const folders = this.foldersWith(view, section, kind, folder);
      if (folders.length) this.refreshFolders(view, folders);
    }
  }

  // Before an item is revealed or created: lists it in place when it is a record or audit its view does not show yet, by
  // showing that kind in the folder it is folded into.
  uncover(view, item, section) {
    if (!section || this.listed(view, item, section)) return;
    const kind = KINDS.find((each) => this.classifier.visible(item, section, each));
    if (!kind) return;
    const home = this.homeOf(item, section);
    const folder = home ? this.vaultItem(home) : this.app.vault.getRoot();
    if (folder instanceof TFolder) this.revealIn(folder, kind, true);
  }

  // Folder renames carry their records and audits state along.
  renameReveals(oldPath, newPath) {
    let changed = false;
    for (const key of [...this.reveals]) {
      const at = key.indexOf(':'), path = key.slice(at + 1);
      if (!path || !inside(path, oldPath)) continue;
      this.reveals.delete(key);
      this.reveals.add(`${key.slice(0, at)}:${renamedPath(path, oldPath, newPath)}`);
      changed = true;
    }
    if (changed) this.saveReveals();
  }

  // How many files the vault holds of each kind, counted again only after the split changes.
  kindCounts() {
    const { classifier } = this;
    if (this.kindTotals?.generation !== classifier.generation) {
      const totals = { generation: classifier.generation, record: 0, audit: 0 };
      for (const file of this.app.vault.getFiles()) {
        const kind = classifier.isDisplayable(file) ? classifier.kindOf(file) : null;
        if (kind) totals[kind] += 1;
      }
      this.kindTotals = totals;
    }
    return this.kindTotals;
  }

  // For the other plugins: { kind } for a vault path ('record', 'audit' or null), or null for a value that is not a
  // vault path. A path not in the vault yet takes its own line's kind, else its nearest existing folder's.
  apiKind(path) {
    if (typeof path !== 'string') return null;
    const clean = normalizePath(path.replace(/\/+$/, ''));
    if (!safeVaultPath(clean)) return null;
    const item = this.vaultItem(clean);
    if (item) return { kind: this.classifier.kindOf(item) };
    const own = ruleKind(this.classifier.kinds, { path: clean, name: clean.split('/').pop(), folder: false });
    if (own !== undefined) return { kind: own };
    for (let folder = parentOf(clean); folder; folder = parentOf(folder)) {
      const existing = this.vaultItem(folder);
      if (existing) return { kind: this.classifier.kindOf(existing) };
      const rule = ruleKind(this.classifier.kinds, { path: folder, name: folder.split('/').pop(), folder: true });
      if (rule !== undefined) return { kind: rule };
    }
    return { kind: null };
  }

  // Marks items as `kind` (`set` true) or as ordinary items again. A note gets or loses the kind's tag in its front
  // matter, on every device (setKindTag; not in the history). Folders and other files get a record or audit line each
  // where moves are saved, recorded in the history as a `fold` entry (`as: 'audit'` marks audits); where this device may
  // not write rule lines, nothing is changed and the member is told why.
  async markItems(items, kind, set) {
    const notes = items.filter(isNote), others = items.filter((item) => !isNote(item));
    if (others.length && !this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return null;
    }
    await Promise.all(notes.map((note) => this.writeKindTag(note, kind, set)));
    if (others.length === 0) return null;
    const change = this.beginChange();
    const rules = { vault: false, device: false };
    const target = this.settings.moves === 'device' ? 'device' : 'vault';
    for (const item of others) {
      const next = kindRulesFor(this.vaultText, this.settings.rules, describe(item), kind, set,
        this.classifier.kindOf(item.parent), target);
      if (next.text !== this.vaultText) {
        this.vaultText = next.text;
        rules.vault = true;
      }
      if (!sameLines(next.device, this.settings.rules)) {
        this.settings.rules = next.device;
        rules.device = true;
      }
      // Later items read the lines this one added.
      this.classifier.setRules(this.allRules());
    }
    this.saveRuleChanges(change, rules, others);
    return this.endChange(change, {
      type: 'fold', record: set, ...(kind === 'audit' ? { as: 'audit' } : {}),
      items: others.map((item) => ({ path: item.path, kind: kindOf(item) })),
    });
  }

  // Adds or removes a note's kind tag (setKindTag). The metadata cache then reports the change, which lists it again.
  async writeKindTag(file, kind, set) {
    this.watchWindow();
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter) => { setKindTag(frontmatter, kind, set, this.propertyOrder()); });
    } catch (error) {
      console.error('Orbit Split View: could not update the tags of', file.path, error);
      this.report('error', 'tag.write', undefined, { path: file.path, error: errorInfo(error) });
      new Notice(T.writeFailed(file.path));
    }
  }

  /* ----- The member's own folders ----- */

  // In the member root's view (团队 by default), opens the folders of the member that Orbit Identity names and closes the
  // other members', once each time the view is chosen. Folders are found by Orbit Collab's bindings
  // (`orbit-member-folder.json` with the member's login) and by the folder name's ` (@login)` ending.
  async showMemberFolders() {
    const memberRoot = this.settings.memberRoot;
    const views = this.explorerViews().filter((view) => !this.memberShown.has(view)
      && memberRoot && this.scopeFolder(view)?.path === memberRoot);
    if (views.length === 0) return;
    const root = this.scopeFolder(views[0]);
    const login = this.identityActor()?.toLowerCase();
    if (!login) return;
    for (const view of views) this.memberShown.add(view);
    const own = new Set(), others = new Set();
    const walk = async (folder) => {
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          const named = /\(@([A-Za-z0-9-]+)\)$/.exec(child.name);
          if (named) (named[1].toLowerCase() === login ? own : others).add(child);
          await walk(child);
        } else if (child instanceof TFile && child.name === MEMBER_MARKER) {
          try {
            const data = JSON.parse(await this.app.vault.cachedRead(child));
            if (typeof data?.login === 'string') (data.login.toLowerCase() === login ? own : others).add(folder);
          } catch {
            // An unreadable binding names nobody.
          }
        }
      }
    };
    await walk(root);
    for (const folder of own) others.delete(folder);
    this.ownFolders = [...own].map((folder) => folder.path).sort((a, b) => a.localeCompare(b));   // memberFolder
    for (const view of views) {
      const items = view.fileItems ?? {};
      for (const folder of others) await items[folder.path]?.setCollapsed?.(true);
      let first = null;
      for (const folder of [...own].sort((a, b) => a.path.localeCompare(b.path))) {
        for (let level = folder; level && level !== root && !isRoot(level); level = level.parent) {
          await items[level.path]?.setCollapsed?.(false);
        }
        first = first ?? items[folder.path];
      }
      if (first) this.app.nextFrame?.(() => view.tree?.infinityScroll?.scrollIntoView?.(first, 4));
    }
  }

  /* ----- Hidden files and folders ----- */

  // Wraps the adapter's reconcileDeletion before the layout is ready, so that the hidden
  // items this device shows enter the vault whenever Obsidian looks at them.
  installHidden() {
    const adapter = this.app.vault.adapter;
    this.showRules = parseShowList(this.settings.hidden);
    this.hiddenActive = true;
    this.hiddenSync = Promise.resolve();
    this.hiddenSupported = typeof FileSystemAdapter === 'function' && adapter instanceof FileSystemAdapter
      && ADAPTER_METHODS.every((name) => typeof adapter[name] === 'function')
      && typeof adapter.fsPromises?.readdir === 'function';
    if (!this.hiddenSupported) return;
    const plugin = this;
    this.register(wrapMethod(adapter, 'reconcileDeletion', (original) => {
      plugin.reconcileDeletion = original;
      return revealHidden(original, (path) => plugin.showsHidden(path));
    }));
  }

  showsHidden(path) {
    return this.hiddenActive !== false && this.hiddenVisibility(path).shown;
  }

  // Whether a hidden path is shown on this device, and if not, why.
  hiddenVisibility(path) {
    return hiddenVisibility(path, this.showRules ?? [], this.app.vault.configDir, this.settings.showHidden);
  }

  // The section a hidden item is listed in when no property or rule places it. It applies
  // while Show hidden items is on, to the outermost item whose name starts with a dot, so
  // that what is inside follows it, and only when no line of the show list names the item:
  // a listed item keeps the meaning its line always had, placed by its rules and folder.
  hiddenDefaultSection(path) {
    if (!this.settings.showHidden) return null;
    const name = String(path).split('/').pop();
    if (!name.startsWith('.') || isHiddenPath(parentOf(path))) return null;
    if (ruleSection(this.showRules ?? [], { path, name, folder: true }) === AGENT) return null;
    return this.settings.hiddenSection;
  }

  // The outermost hidden item on a path when, with Show hidden items on, a line of the show
  // list names it: its rules and folder place it then, not the default section.
  listedHidden(path) {
    if (!this.settings.showHidden) return null;
    const names = String(path).split('/');
    const first = names.findIndex((name) => name.startsWith('.'));
    if (first < 0) return null;
    const outer = names.slice(0, first + 1).join('/');
    return ruleSection(this.showRules ?? [], { path: outer, name: names[first], folder: true }) === AGENT ? outer : null;
  }

  // Brings the vault in line with the settings: hidden items no longer shown leave the vault,
  // and shown ones on disk enter it with what they contain. Runs one at a time.
  syncHidden() {
    this.showRules = parseShowList(this.settings.hidden);
    this.classifier?.invalidate();
    if (!this.hiddenSupported) return this.hiddenSync;
    this.watchWindow();
    this.hiddenSync = this.hiddenSync
      .then(() => this.reconcileHidden())
      .catch((error) => console.error('Orbit Split View: could not update hidden folders', error));
    return this.hiddenSync;
  }

  async reconcileHidden() {
    if (this.hiddenActive === false) return;
    const { vault } = this.app;
    const adapter = vault.adapter;
    const stale = vault.getAllLoadedFiles()
      .filter((item) => isHiddenPath(item.path) && !this.showsHidden(item.path))
      .sort((a, b) => a.path.length - b.path.length);
    for (const item of stale) {
      if (vault.getAbstractFileByPath(item.path) !== item) continue;   // gone with its folder
      await adapter.queue(() => this.reconcileDeletion.call(adapter, adapter.getRealPath(item.path), item.path, true));
    }
    if (!this.settings.showHidden && this.showRules.length === 0) return;
    // Hidden items may be in any folder while Show hidden items is on. Otherwise lines for
    // items at the vault root need only the root, and other lines every folder. Shown hidden
    // folders are always read again: a `!` line taken away may have hidden something in them.
    const deep = this.settings.showHidden
      || this.showRules.some((rule) => !rule.anchored || rule.text.replace(/^!?\s*\/*/, '').includes('/'));
    const folders = vault.getAllLoadedFiles()
      .filter((item) => item instanceof TFolder && (deep || isRoot(item) || isHiddenPath(item.path)));
    for (const folder of folders) {
      // Inside a hidden folder every name is hidden, with or without a dot of its own.
      const inside = !isRoot(folder) && isHiddenPath(folder.path);
      let names;
      try {
        names = await adapter.fsPromises.readdir(adapter.getFullPath(folder.path));
      } catch {
        continue;
      }
      for (const name of names) {
        if (!inside && !name.startsWith('.')) continue;
        const path = normalizePath(isRoot(folder) ? name : `${folder.path}/${name}`);
        if (!this.showsHidden(path) || this.vaultItem(path)) continue;
        await adapter.queue(() => adapter.reconcileInternalFile(path));
      }
    }
  }

  // Takes the hidden items back out of the vault when the plugin stops.
  forgetHidden() {
    this.hiddenActive = false;
    if (!this.hiddenSupported || !this.reconcileDeletion) return;
    const adapter = this.app.vault.adapter, original = this.reconcileDeletion;
    // Removing the outermost hidden items takes everything inside them along.
    const hidden = this.app.vault.getAllLoadedFiles()
      .filter((item) => isHiddenPath(item.path) && !isHiddenPath(parentOf(item.path)));
    for (const item of hidden) {
      adapter.queue(() => original.call(adapter, adapter.getRealPath(item.path), item.path, true))
        .catch((error) => console.error('Orbit Split View: could not hide', item.path, error));
    }
  }

  // The hidden folders at the vault root, by name.
  async hiddenRootFolders() {
    try {
      const { folders } = await this.app.vault.adapter.list('/');
      return folders.map((path) => path.split('/').pop()).filter((name) => name.startsWith('.')).sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  }

  // Sets a root folder to Default, Hidden or a section. Hidden and a section are lines of the
  // show list, so they hold whether Show hidden items is on or off; a section may also move
  // the folder there. Default drops the folder's own lines, in the show list and the rules.
  async setHiddenFolder(path, choice) {
    const show = choice === 'default' ? null : choice !== 'hidden';
    const saved = await this.updateSettings({ hidden: linesForShow(this.settings.hidden, path, show) });
    if (!saved || choice === 'hidden') return;
    await this.hiddenSync;
    const folder = this.vaultItem(path);
    if (!folder) return;
    if (choice !== 'default') {
      if (this.classifier.sectionOf(folder) !== choice) await this.moveItems([folder], choice);
      return;
    }
    const named = (line) => isLiteralLineFor(line, path);
    if (!splitText(this.vaultText).some(named) && !this.settings.rules.some(named)) return;
    const others = sourcedLines(this.vaultText, this.settings.rules).filter((line) => !named(line.text));
    await this.moveItems([folder], ruleSection(parseRules(others), describe(folder)) ?? this.classifier.fallbackSection(folder));
  }

  // What a root folder's choice shows: Hidden; Default when nothing sets it apart from the
  // defaults; or else the section it is listed in.
  hiddenChoice(path) {
    const line = ruleSection(this.showRules ?? [], { path, name: path.split('/').pop(), folder: true });
    if (!this.showsHidden(path)) return line === HUMAN || this.settings.showHidden ? 'hidden' : 'default';
    const section = this.sectionOfPath(path);
    return line !== AGENT && section === this.hiddenDefaultSection(path) ? 'default' : section;
  }

  // The files each section lists, and the hidden folders and files that are listed.
  sectionCounts() {
    const counts = { [AGENT]: 0, [HUMAN]: 0, hidden: 0 };
    for (const item of this.app.vault.getAllLoadedFiles()) {
      if (isRoot(item)) continue;
      const listed = item instanceof TFolder || this.classifier.isDisplayable(item);
      if (listed && isHiddenPath(item.path)) counts.hidden += 1;
      if (listed && item instanceof TFile) counts[this.classifier.sectionOf(item)] += 1;
    }
    return counts;
  }

  vaultItem(path) {
    const item = this.app.vault.getAbstractFileByPath(path);
    return item instanceof TFile || item instanceof TFolder ? item : null;
  }

  // The section of an item, or for a root folder not in the vault yet, the one rules or the
  // defaults give it.
  sectionOfPath(path) {
    const item = this.vaultItem(path);
    if (item) return this.classifier.sectionOf(item);
    return ruleSection(this.classifier.rules, { path, name: path.split('/').pop(), folder: true })
      ?? this.hiddenDefaultSection(path) ?? HUMAN;
  }

  /* ----- Moving between sections ----- */

  addMenuItems(menu, files, source = null) {
    const items = files.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    const own = (menuItem) => { menuItem.splitExplorerOwn = true; return menuItem; };
    if (this.splitActive) this.guardMenu(menu, items);
    // A file's row in a list creates next to the file, as a folder's row creates in the folder.
    const view = source === 'file-explorer-context-menu' ? this.app.workspace.activeLeaf?.view : null;
    if (items.length === 1 && items[0] instanceof TFile && items[0].parent && view && this.explorerViews().includes(view)) {
      const parent = items[0].parent;
      menu.addItem((menuItem) => own(menuItem).setSection('action-primary').setTitle(T.newNoteHere).setIcon('square-pen')
        .onClick(() => view.createAbstractFile?.('file', parent, false)));
      menu.addItem((menuItem) => own(menuItem).setSection('action-primary').setTitle(T.newFolderHere).setIcon('folder-plus')
        .onClick(() => view.createAbstractFile?.('folder', parent, false)));
    }
    // Orbit Identity's owners and permissions of one item, and the workspace of the project a folder is bound to.
    if (items.length === 1) {
      const item = items[0], access = this.accessApi();
      if (typeof access?.openDialog === 'function') {
        menu.addItem((menuItem) => own(menuItem).setSection('info').setTitle(T.accessMenu).setIcon('shield')
          .onClick(() => this.openAccess(item.path)));
      }
      const bound = item instanceof TFolder ? this.projectAt(item) : null;
      if (bound) {
        menu.addItem((menuItem) => own(menuItem).setSection('info').setTitle(T.projectMenu).setIcon('folder-kanban')
          .onClick(() => this.openProject(bound)));
      }
    }
    // Moving a top-level folder is for maintainers; their menus offer neither Move to… nor Archive to members.
    const tops = Boolean(this.refusalOf('move', items, undefined, { quiet: true }));
    if (items.length && !tops) {
      menu.addItem((menuItem) => own(menuItem)
        .setSection('action')
        .setTitle(items.length === 1 ? T.moveToMenu : T.moveManyToMenu(items.length))
        .setIcon('folder-input')
        .onClick(() => this.pickFolder(items)));
    }
    const archive = this.archivePath();
    const archivable = archive && !tops ? items.filter((item) => !inside(item.path, archive) && !inside(archive, item.path)) : [];
    if (archivable.length) {
      menu.addItem((menuItem) => own(menuItem)
        .setSection('action')
        .setTitle(T.archiveMenu)
        .setIcon('archive')
        .onClick(() => this.archiveItems(archivable)));
    }
    if (!this.splitActive) return;
    for (const section of SECTIONS) {
      const movable = items.filter((item) => this.classifier.sectionOf(item) !== section);
      if (movable.length === 0) continue;
      menu.addItem((menuItem) => menuItem
        .setSection('action')
        .setTitle(items.length === 1 ? T.moveTo[section] : T.moveManyTo[section](movable.length))
        .setIcon(ICONS[section])
        .onClick(() => this.moveItems(movable, section)));
    }
    // A folder that holds records or audits folded away shows or hides just its own, on this device.
    const folder = items.length === 1 && items[0] instanceof TFolder ? items[0] : null;
    const section = folder ? this.classifier.revealSection(folder) : null;
    if (folder && this.classifier.visible(folder, section)) {
      for (const kind of KINDS) {
        if (!(this.classifier.masksOf(folder)[kind] & BIT[section])) continue;
        const on = this.reveals.has(`${kind}:${folder.path}`);
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(on ? T.hideHere[kind] : T.showHere[kind])
          .setIcon(KIND_ICONS[kind])
          .onClick(() => this.revealIn(folder, kind, !on)));
      }
    }
    // Records and audits keep their section. A note is marked by its tag (orbit/log, orbit/agent), which wins over lines,
    // and is offered "No longer …" only while its tag alone makes it one; folders and other files by a record or audit
    // line, which also makes them ordinary items again.
    const { classifier } = this;
    const untagged = (item) => {
      const line = ruleKind(classifier.kinds, describe(item));
      return line === undefined ? classifier.kindOf(item.parent) : line;
    };
    for (const kind of KINDS) {
      const settable = items.filter((item) => classifier.kindOf(item) !== kind);
      if (settable.length) {
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(items.length === 1 ? T.markMenu[kind] : T.markManyMenu[kind](settable.length))
          .setIcon(KIND_ICONS[kind])
          .onClick(() => this.markItems(settable, kind, true)));
      }
      const clearable = items.filter((item) => classifier.kindOf(item) === kind
        && (!isNote(item) || (classifier.tagKinds.get(item) === kind && untagged(item) !== kind)));
      if (clearable.length) {
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(items.length === 1 ? T.unmarkMenu[kind] : T.unmarkManyMenu[kind](clearable.length))
          .setIcon('list-restart')
          .onClick(() => this.markItems(clearable, kind, false)));
      }
    }
  }

  // Identity's dialog 「负责人与权限」 for a path.
  openAccess(path) {
    try {
      const result = this.accessApi()?.openDialog?.(path);
      if (typeof result?.catch === 'function') result.catch((error) => this.report('warn', 'access.dialog', undefined, { path, error: errorInfo(error) }));
    } catch (error) {
      this.report('warn', 'access.dialog', undefined, { path, error: errorInfo(error) });
    }
  }

  // The project that Orbit Projects binds to exactly this folder (its `folder` is the folder's path), as { api, project },
  // or null without the plugin, without a binding, or for a folder inside a project's folder.
  projectAt(folder) {
    const api = this.app.plugins?.plugins?.[PROJECTS_PLUGIN]?.api;
    if (typeof api?.projectOf !== 'function' || typeof api.open !== 'function') return null;
    try {
      const project = api.projectOf(folder.path);
      return project && typeof project.folder === 'string' && project.folder.toLowerCase() === folder.path.toLowerCase() ? { api, project } : null;
    } catch {
      return null;
    }
  }

  // Opens the project's workspace in Orbit Projects (api.open({ project }), by the project's id).
  openProject({ api, project }) {
    try {
      const result = api.open({ project: typeof project.id === 'string' ? project.id : project });
      if (typeof result?.catch === 'function') result.catch((error) => this.report('warn', 'projects.open', undefined, { error: errorInfo(error) }));
    } catch (error) {
      this.report('warn', 'projects.open', undefined, { error: errorInfo(error) });
    }
  }

  // Notes move by their property; folders and other files by a rule line, in this vault's
  // rules or this device's, as the settings say. The move is recorded in the history.
  async moveItems(items, section, type = 'move') {
    // A folder or a file that is not a note changes section by a rule line, which this device may not write.
    if (items.some((item) => !isNote(item)) && !this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return null;
    }
    const change = this.beginChange();
    const moved = items.map((item) => ({ path: item.path, kind: kindOf(item), from: this.classifier.sectionOf(item) }));
    const writes = [];
    const rules = { vault: false, device: false };
    for (const item of items) {
      if (isNote(item)) writes.push(this.moveNote(item, section, change));
      else this.moveByRule(item, section, rules);
    }
    this.saveRuleChanges(change, rules, items);
    await Promise.all(writes);
    return this.endChange(change, { type, section, items: moved });
  }

  // Runs drops, undos and restores one after another, so that a drop made while the previous one is still
  // moving waits for it instead of being refused, and each keeps its own history entry. Section changes by
  // property or rule (moveItems) need no turn: each captures its own starting point at once.
  exclusive(task) {
    const run = (this.moveQueue ?? Promise.resolve()).then(async () => {
      this.dropping = true;
      try {
        return await task();
      } finally {
        this.dropping = false;
      }
    });
    this.moveQueue = run.catch(() => {});
    return run;
  }

  // Sets the line for an item, noting in `rules` which rules changed.
  moveByRule(item, section, rules = { vault: false, device: false }) {
    const parent = this.classifier.fallbackSection(item);
    let device;
    if (this.settings.moves === 'vault') {
      const next = vaultRulesForMove(this.vaultText, this.settings.rules, describe(item), section, parent);
      if (next.text !== this.vaultText) {
        this.vaultText = next.text;
        rules.vault = true;
      }
      device = next.device;
    } else {
      device = linesForMove(this.settings.rules, describe(item), section, parent, ruleLinesOf(this.vaultText));
    }
    if (!sameLines(device, this.settings.rules)) {
      this.settings.rules = device;
      rules.device = true;
    }
    return rules;
  }

  // Sets the property, or removes it when the note's folder or rules already put it in
  // `section`. Until the new property is read back, the note is shown in `section` anyway.
  moveNote(file, section, change = null) {
    const expect = this.classifier.inheritedSection(file) === section ? null : section;
    if (!this.classifier.pending.has(file) && this.classifier.propertySection(file) === expect) return Promise.resolve();
    const before = this.currentProperty(file);
    const value = expect ? { key: before?.key ?? this.settings.property, value: expect } : null;
    return this.writeProperty(file, value, { section, change });
  }

  // Writes a note's section property: `value` is { key, value }, or null to remove it. Until
  // the new property is read back, the note is shown in `section`. Writes to one note run in
  // order, so a quick move back cannot be overtaken. A write that succeeds is added to `change`.
  writeProperty(file, value, { section = null, change = null, expected } = {}) {
    this.watchWindow();
    const expect = toSection(value?.value);
    const shown = section ?? expect ?? this.classifier.inheritedSection(file);
    const property = this.settings.property;
    this.setPending(file, shown, expect, value);
    const pending = this.classifier.pending.get(file);
    let before;
    const write = (this.writes.get(file) ?? Promise.resolve())
      .then(() => this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        before = propertyEntry(frontmatter, property);
        if (expected !== undefined && !sameValue(before, expected)) throw new Error('The section property changed after the preview.');
        if (value && !compatibleProperty({ before: null, after: value }, property)) throw new Error('The section property name differs.');
        if (before && (!value || before.key !== value.key)) delete frontmatter[before.key];
        if (value) placeProperty(frontmatter, value.key, value.value, this.propertyOrder());
      }))
      .then(() => {
        if (!sameValue(before, value)) change?.properties.push({ kind: 'property', path: file.path, before, after: value });
        return true;
      })
      .catch((error) => {
        console.error('Orbit Split View: could not update properties', error);
        new Notice(T.writeFailed(file.path));
        if (this.classifier.pending.get(file) === pending) this.clearPending(file);
        if (change) change.failed = true;
        this.refresh();
        return false;
      })
      .finally(() => {
        if (this.writes.get(file) === write) this.writes.delete(file);
      });
    this.writes.set(file, write);
    return write;
  }

  // The note's section property as { key, value }, or null for known absence.
  // Unavailable metadata is undefined, never evidence that a property is absent.
  currentProperty(file) {
    const pending = this.classifier.pending.get(file);
    if (pending && 'value' in pending) return pending.value;
    const cache = this.app.metadataCache.getFileCache(file);
    return cache ? propertyEntry(cache.frontmatter, this.settings.property) : undefined;
  }

  setPending(file, section, expect, value) {
    this.clearPending(file);
    const timer = window.setTimeout(() => {
      if (this.classifier.pending.get(file)?.timer !== timer) return;
      this.classifier.pending.delete(file);
      this.classifier.invalidate();
      this.relist([file]);
    }, PENDING_TIMEOUT);
    this.classifier.pending.set(file, { section, expect, value, timer });
    this.classifier.invalidate();
  }

  clearPending(file) {
    const pending = this.classifier.pending.get(file);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    this.classifier.pending.delete(file);
  }

  // Runs while Files is still about to sort the new item, so it never shows up in the
  // other section first.
  assignCreated(file, section) {
    this.classifier.forget(file, [file.parent]);
    if (this.classifier.sectionOf(file) === section) return;
    if (!isNote(file) && !this.mayWriteRules()) return;   // refused before creating (createRefusal) where it matters
    const change = this.beginChange();
    const moved = [{ path: file.path, kind: kindOf(file), from: this.classifier.sectionOf(file) }];
    let write = Promise.resolve();
    if (isNote(file)) write = this.moveNote(file, section, change);
    else {
      const rules = this.moveByRule(file, section);
      this.saveRuleChanges(change, rules, [file]);
    }
    write.then(() => this.endChange(change, { type: 'create', section, items: moved }));
  }

  // A file or folder was created or deleted: only what it can change is forgotten (Classifier.forget), and nothing for a
  // file that no list shows. A deleted folder or one that held the deleted item stops being a pane's target.
  onVaultChange(file, name) {
    if (name === 'delete') {
      this.forgetReview(file);
      for (const pane of Object.keys(this.targets)) if (inside(this.targets[pane], file.path)) delete this.targets[pane];
    }
    if (this.unseen(file, name)) return;
    this.classifier.forget(file, [this.parentFolder(file.path)]);
  }

  // Whether a vault event for `file` changes no list: a file that no list shows, unless it is the first item to arrive in
  // a folder or the last to leave one, which turns an empty folder (listed) into one that is not listed, or back.
  unseen(file, name, oldPath = null) {
    if (!(file instanceof TFile) || this.classifier.isDisplayable(file)) return false;
    const count = (path) => this.parentFolder(path)?.children?.length ?? 0;
    if (name === 'create') return count(file.path) > 1;
    if (name === 'delete') return count(file.path) > 0;
    if (name === 'rename') return count(file.path) > 1 && (typeof oldPath !== 'string' || count(oldPath) > 0);
    return true;
  }

  // The folder that holds a path, the vault root for a top-level item, or null when it is gone.
  parentFolder(path) {
    const parent = parentOf(path);
    const folder = parent ? this.vaultItem(parent) : this.app.vault.getRoot?.();
    return folder instanceof TFolder ? folder : null;
  }

  // A note's section property or its log and agent-document tags changed: only that note's folders are listed again,
  // together with other notes that change at the same time.
  onMetadataChanged(file) {
    if (!isNote(file)) return;
    this.noteReview(file);
    const { classifier } = this;
    const known = classifier.properties.has(file);
    const before = classifier.properties.get(file);
    const after = classifier.propertySection(file);
    const pending = classifier.pending.get(file);
    if (pending && pending.expect === after) this.clearPending(file);
    const tagKnown = classifier.tagKinds.has(file);
    const tagBefore = classifier.tagKinds.get(file);
    const tagAfter = classifier.tagKindOf(file);
    const section = known ? before !== after : after !== null;
    const kind = tagKnown ? tagBefore !== tagAfter : tagAfter !== null;
    if (!section && !kind) return;
    classifier.invalidate();
    this.relistSoon([file]);
  }

  // Rule lines, the device's and the vault's, follow renames made in Obsidian. Pending moves
  // need nothing: they are keyed by the file object, which keeps its identity through a rename.
  // Renames of folders, of notes with a section property and of named paths are recorded,
  // so that older entries in the history find their items; a folder's contents go with it.
  // A move this plugin makes itself is recorded with its change, which also moves the rule lines.
  // A folder's contents report their own renames right after the folder's: the folder's rename already carried their
  // rule lines, hidden-item lines and shown folders along, and its history entry covers them, so they are skipped. A
  // rename that only changes the case (memory → Memory) changes no rule line and no history either: rules match
  // without regard to case, and every device that receives such a rename through Git would otherwise write both.
  onRename(file, oldPath) {
    if (typeof oldPath !== 'string') return;
    const carried = this.carriedRename(file, oldPath);
    if (file instanceof TFolder) this.noteCarry(oldPath, file.path);
    // Pages that wait for the member's review may have moved where Identity does not review them, or to another pane.
    this.moveReview(file);
    // A pane's target follows its folder.
    for (const pane of Object.keys(this.targets ?? {})) {
      const path = this.targets[pane];
      if (path && inside(path, oldPath)) this.targets[pane] = file.path + path.slice(oldPath.length);
    }
    const forget = () => {
      if (!this.unseen(file, 'rename', oldPath)) this.classifier.forget(file, [file.parent, this.parentFolder(oldPath)]);
    };
    if (carried) {
      forget();
      return;
    }
    if (oldPath.toLowerCase() === file.path.toLowerCase()) {
      if (file instanceof TFolder && this.scopes && !oldPath.includes('/')) {
        let changed = false;
        for (const pane of Object.keys(this.scopes)) if (this.scopes[pane] === oldPath) { this.scopes[pane] = file.path; changed = true; }
        if (changed) this.saveScopes();
      }
      if (file instanceof TFolder && this.reveals) this.renameReveals(oldPath, file.path);
      forget();
      return;
    }
    if (file instanceof TFolder && this.reveals) this.renameReveals(oldPath, file.path);
    // A pane keeps showing a top-level folder that is renamed.
    if (file instanceof TFolder && this.scopes && oldPath && !oldPath.includes('/')) {
      let changed = false;
      for (const pane of Object.keys(this.scopes)) {
        if (this.scopes[pane] !== oldPath) continue;
        this.scopes[pane] = file.path.includes('/') ? '' : file.path;
        changed = true;
      }
      if (changed) this.saveScopes();
    }
    const own = [...(this.ownMoves ?? [])].some(({ from, to }) => inside(oldPath, from) && renamedPath(oldPath, from, to) === file.path);
    // Where this device may not write rule lines, Orbit Sync would undo them: they stay as they are.
    const locked = !this.mayWriteRules();
    const next = own || locked ? null : renameInRules(this.settings.rules, oldPath, file.path);
    const hidden = renameInRules(this.settings.hidden, oldPath, file.path);
    if (next) this.settings.rules = next;
    if (hidden) {
      this.settings.hidden = hidden;
      this.syncHidden();
    }
    if (own) {
      if (hidden) this.persistSettings();
      forget();
      return;
    }
    if (next || hidden) this.persistSettings();
    const text = locked || this.vaultText === null ? null : renameInRuleText(this.vaultText, oldPath, file.path);
    if (text !== null) this.writeVaultRules(text, this.vaultText);
    if (next) this.classifier.setRules(this.allRules());
    forget();
    // Without earlier entries there is nothing to follow a rename for. A rename is recorded when its rule lines moved, or
    // when a kept entry names the path or something inside it (also a note whose property was removed since, so old
    // paths cannot hit a new note); until the history was read, every rename of a folder or a note is.
    if (!this.historyExists) return;
    const named = this.historyNames ? namesPath(this.historyNames, oldPath) : file instanceof TFolder || isNote(file);
    if (next || text !== null || named) this.record({ type: 'rename', from: oldPath, to: file.path });
  }

  // Remembers a folder rename until the current task ends, while its contents' rename events arrive.
  noteCarry(from, to) {
    this.carried = this.carried ?? [];
    this.carried.push({ from, to });
    if (this.carryClear) return;
    this.carryClear = true;
    Promise.resolve().then(() => {
      this.carried = [];
      this.carryClear = false;
    });
  }

  carriedRename(file, oldPath) {
    const lower = oldPath.toLowerCase();
    return (this.carried ?? []).some(({ from, to }) => lower.startsWith(`${from.toLowerCase()}/`)
      && `${to}${oldPath.slice(from.length)}` === file.path);
  }

  /* ----- The vault's rules ----- */

  // The vault's rules come first, so a device's own lines win where both match.
  allRules() {
    return sourcedLines(this.vaultText, this.settings.rules);
  }

  async readVaultRules(strict = false) {
    const { adapter } = this.app.vault;
    try {
      if (!(await adapter.exists(VAULT_RULES_FILE))) return null;
      if ((await adapter.stat(VAULT_RULES_FILE))?.type !== 'file') return null;
      return await adapter.read(VAULT_RULES_FILE);
    } catch (error) {
      if (strict) throw error;
      console.error('Orbit Split View: could not read .split-explorer', error);
      return this.persistedVaultText ?? null;
    }
  }

  // After the file changes on disk, for example with a Git pull.
  async loadVaultRules() {
    await this.vaultWrite;
    const text = await this.readVaultRules();
    if (text === this.vaultText) return;
    this.vaultText = text;
    this.persistedVaultText = text;
    this.noticeConflict();
    this.classifier.setRules(this.allRules());
    this.refresh();
    this.redrawSettings();
  }

  // Says once when the file gets a Git conflict.
  noticeConflict() {
    const conflicted = hasConflict(this.vaultText);
    if (conflicted && !this.vaultConflict) new Notice(T.conflictNotice, 10e3);
    this.vaultConflict = conflicted;
  }

  // Writes run in order; the "raw" event each one causes reads back the same text.
  writeVaultRules(text, expected) {
    this.watchWindow();
    this.vaultText = text;
    this.noticeConflict();
    this.classifier.setRules(this.allRules());
    this.vaultWrite = this.vaultWrite.then(async () => {
      try {
        const disk = await this.readVaultRules(true);
        if (expected !== undefined && (disk ?? '') !== (expected ?? '')) {
          throw new Error('The vault rules changed on disk. Reload before saving.');
        }
        await this.app.vault.adapter.write(VAULT_RULES_FILE, text);
        this.persistedVaultText = text;
        this.notifyGit();
        return true;
      } catch (error) {
        console.error('Orbit Split View: could not write .split-explorer', error);
        new Notice(T.vaultWriteFailed);
        if (this.vaultText === text) {
          this.vaultText = await this.readVaultRules();
          this.noticeConflict();
          this.classifier.setRules(this.allRules());
          this.refresh();
        }
        return false;
      }
    });
    return this.vaultWrite;
  }

  // From the settings: an empty box does not create the file.
  async updateVaultRules(value) {
    if (this.vaultText === null && !value.trim()) return;
    const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
    if (text === this.vaultText) return;
    const saved = await this.writeVaultRules(text, this.vaultText);
    this.refresh();
    return saved;
  }

  // Keeps both sides of a Git conflict and removes the markers.
  async resolveConflict() {
    const change = this.beginChange();
    this.vaultText = withoutConflict(this.vaultText);
    this.saveRuleChanges(change, { vault: true });
    await this.endChange(change, { type: 'resolve' });
  }

  // Moves this device's rules into the vault's, where Git shares them.
  async shareDeviceRules() {
    if (this.settings.rules.length === 0) return;
    if (!this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return false;
    }
    const change = this.beginChange();
    const items = this.app.vault.getAllLoadedFiles().filter((item) => !isRoot(item)).map(describe);
    const text = shareLines(this.vaultText, this.settings.rules, items);
    const saved = await this.writeVaultRules(text, change.vault);
    if (!saved) return false; // Never delete the source before the destination is durable.
    change.rules.push({ change: { kind: 'vault', before: change.vault, after: text }, saved: Promise.resolve(true) });
    if (sameLines(this.settings.rules, change.device)) {
      this.settings.rules = [];
      change.rules.push({ change: { kind: 'device', before: change.device, after: [] }, saved: this.persistSettings() });
    }
    this.classifier.setRules(this.allRules());
    this.refresh();
    await this.endChange(change, { type: 'share' });
    return true;
  }

  /* ----- Settings ----- */

  // Capture this operation's rule deltas before awaiting note writes. A concurrent move
  // must not be swept into this change's undo record.
  // `items`: the items the change is about; only their folders (and what is inside a folder among them) are listed
  // again. Without it every list is.
  saveRuleChanges(change, { vault = false, device = false } = {}, items = null) {
    if ((vault || device) && !this.mayWriteRules()) {
      // Orbit Sync would undo rule lines written on this device: none are written and nothing is recorded.
      this.vaultText = change.vault;
      this.settings.rules = [...change.device];
      vault = device = false;
      this.noticeRefusal('protected');
    }
    let destination = Promise.resolve(true);
    if (vault && (change.vault ?? '') !== (this.vaultText ?? '')) {
      const after = this.vaultText;
      destination = this.writeVaultRules(after, change.vault);
      change.rules.push({ change: { kind: 'vault', before: change.vault, after }, saved: destination });
    }
    if (device && !sameLines(change.device, this.settings.rules)) {
      const after = [...this.settings.rules];
      change.rules.push({ change: { kind: 'device', before: change.device, after }, saved: this.persistSettings(destination) });
    }
    this.classifier.setRules(this.allRules());
    if (items) this.relist(items, { subtree: true });
    else this.refresh();
  }

  persistSettings(prerequisite = Promise.resolve(true)) {
    const saved = sanitizeSettings(this.settings);
    const dependent = this.settingsPending === true;
    this.settingsPending = true;
    const write = (this.settingsWrite ?? Promise.resolve(true)).then(async (previousSaved) => {
      try {
        // Queued snapshots include earlier optimistic edits. A failed predecessor
        // invalidates them too; retry from durable settings after the queue drains.
        if (dependent && !previousSaved) throw new Error('An earlier settings save failed. Retry the change.');
        if (!await prerequisite) throw new Error('The destination rules were not saved.');
        await this.saveData(saved);
        this.savedSettings = saved;
        return true;
      } catch (error) {
        console.error('Orbit Split View: could not save settings', error);
        new Notice(T.settingsWriteFailed);
        if (sameValue(this.settings, saved)) {
          this.settings = sanitizeSettings(this.savedSettings);
          this.classifier.properties = new WeakMap();
          this.classifier.setRules(this.allRules());
          this.syncHidden();
          this.refresh();
        }
        return false;
      }
    }).finally(() => {
      if (this.settingsWrite === write) this.settingsPending = false;
    });
    this.settingsWrite = write;
    return write;
  }

  async updateSettings(change) {
    const { hidden, showHidden, layout, switcher } = this.settings;
    Object.assign(this.settings, change);
    this.settings = sanitizeSettings(this.settings);
    this.showRules = parseShowList(this.settings.hidden);   // the default section of hidden items reads it
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    const saved = await this.persistSettings();
    this.applyLanguage();
    this.refresh();
    if (!sameLines(hidden, this.settings.hidden) || showHidden !== this.settings.showHidden) await this.syncHidden();
    if (layout !== this.settings.layout) await this.applyLayout();
    else if (switcher !== this.settings.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();   // the middle pane follows its folders
    this.app.workspace?.trigger?.('orbit-split-view:changed');   // folder maps (Orbit Diagrams) draw the panes again
    return saved;
  }

  async saveSwitcherEdit(value, expected) {
    if (this.settings.switcher !== expected) {
      new Notice(T.staleDraft);
      return false;
    }
    return this.updateSettings({ switcher: value });
  }

  async saveHiddenEdit(value, expected) {
    if (!sameLines(this.settings.hidden, expected)) {
      new Notice(T.staleDraft);
      return false;
    }
    return this.updateSettings({ hidden: cleanLines(value.split('\n')) });
  }

  // The rules of one scope, as a history change stores them.
  rulesOf(scope) {
    return scope === 'vault' ? this.vaultText : [...this.settings.rules];
  }

  // Explicit Save keeps unfinished drafts out of both Git and the history. A pulled
  // change is never silently overwritten by an old textarea or a pending timer.
  async saveRulesEdit(scope, value, expected) {
    if (!sameValue(this.rulesOf(scope), expected)) {
      new Notice(T.staleDraft);
      return false;
    }
    const change = this.beginChange();
    if (scope === 'vault') {
      const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
      if ((this.vaultText ?? '') === text) return true;
      this.vaultText = text;
    } else this.settings.rules = cleanLines(value.split('\n'));
    this.saveRuleChanges(change, { [scope]: true });
    await this.endChange(change, { type: 'rules' });
    return !change.failed;
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isShown?.()) this.settingTab.display();
  }

  /* ----- History ----- */

  // A random ID for this device, kept in Obsidian's local storage for this vault.
  loadDeviceId() {
    const saved = this.app.loadLocalStorage(DEVICE_KEY);
    if (typeof saved === 'string' && /^[0-9a-f]{6,16}$/.test(saved)) return saved;
    const bytes = new Uint8Array(8);
    window.crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    this.app.saveLocalStorage(DEVICE_KEY, id);
    return id;
  }

  // What a change starts from. Before the first entry in a vault, the whole split is kept
  // too, so that the history can always go back to how it was.
  beginChange() {
    if (this.settings.history && this.historyExists === false && !this.initialBaseline) {
      this.initialBaseline = this.captureState();
    }
    return {
      vault: this.vaultText,
      device: [...this.settings.rules],
      properties: [],
      rules: [],
      baseline: this.settings.history && this.historyExists === false ? this.initialBaseline : null,
    };
  }

  // Records what a change did, if anything.
  async endChange(change, entry) {
    const changes = [];
    for (const rule of change.rules) {
      if (await rule.saved) changes.push(rule.change);
      else change.failed = true;
    }
    changes.push(...change.properties);
    // Moves on disk come first when the rest was worked out on their result (a drop), last otherwise (an
    // undo writes the properties where the notes are before moving them back).
    const moves = change.paths ?? [];
    if (change.pathsFirst) changes.unshift(...moves);
    else changes.push(...moves);
    if (changes.length === 0) return null;
    if (change.baseline) await this.record({ type: 'snapshot', auto: 'first', state: change.baseline });
    const recorded = await this.record({ ...entry, changes });
    if (this.settings.history && !recorded) change.failed = true;
    return recorded;
  }

  // The split as observed here: the property of every note that has one. Notes without it are left out, so a restore
  // leaves them alone, like notes created later.
  captureState() {
    const properties = {};
    for (const file of this.app.vault.getMarkdownFiles()) {
      const value = this.currentProperty(file);
      if (value !== undefined && value !== null) properties[file.path] = value;
    }
    return { vault: this.vaultText, device: [...this.settings.rules], property: this.settings.property, properties };
  }

  // The state that undoing and restoring work on.
  currentState() {
    return {
      key: this.settings.property,
      vault: this.vaultText,
      device: [...this.settings.rules],
      property: (path) => {
        const file = this.vaultItem(path);
        return file && isNote(file) ? this.currentProperty(file) : undefined;
      },
      notes: () => this.app.vault.getMarkdownFiles().filter((file) => this.currentProperty(file)).map((file) => file.path),
      kind: (path) => this.kindAt(path),
    };
  }

  // Appends an entry to this device's file for the month. Writes run in order.
  async record(entry) {
    if (!this.settings.history) return null;
    this.watchWindow();
    const time = Math.max(Date.now(), (this.historyTime ?? 0) + 1);
    this.historyTime = time;
    const sequence = this.sequence++;
    const full = {
      v: HISTORY_VERSION,
      id: `${time.toString(36)}-${this.deviceId}-${sequence.toString(36)}`,
      time: new Date(time).toISOString(),
      sequence,
      device: this.deviceId,
      ...(this.historyAuthor() ? { author: this.historyAuthor() } : {}),
      ...entry,
    };
    this.historyWrite = this.historyWrite
      .then(async () => {
        if (entry.auto === 'first' && this.historyExists) return false;
        await this.appendHistory(historyFile(full, this.historyStore), [JSON.stringify(full)]);
        this.historyExists = true;
        this.historyCache = null;
        if (this.historyNames) namedPaths([full], this.historyNames);
        this.notifyGit();
        return true;
      })
      .catch((error) => {
        console.error('Orbit Split View: could not write the history', error);
        new Notice(T.historyWriteFailed);
        this.historyFolder = null;   // check the folders again next time: one may have gone
        return false;
      });
    const saved = await this.historyWrite;
    if (saved) this.historyChanged();
    return saved ? full : null;
  }

  // Appends lines to a history file, creating its folders, on a line of their own: the file is read first only when its
  // size is not the one this device's last append left (an append cut short may have left no line break).
  async appendHistory(path, lines) {
    const { adapter } = this.app.vault;
    this.historyTails = this.historyTails ?? new Map();
    const folder = parentOf(path);
    if (this.historyFolder !== folder) {
      const parts = folder.split('/');
      for (let index = 1; index <= parts.length; index++) {
        const each = parts.slice(0, index).join('/');
        if (!(await adapter.exists(each))) await adapter.mkdir(each);
      }
      this.historyFolder = folder;   // the month's folder exists: the next append skips these checks
    }
    const stat = await adapter.stat(path);
    let separator = '';
    if (stat && !(Number.isFinite(stat.size) && stat.size === this.historyTails.get(path))) {
      const previous = await adapter.read(path);
      separator = previous && !previous.endsWith('\n') ? '\n' : '';
    }
    await adapter.append(path, `${separator}${lines.join('\n')}\n`);
    this.historyTails.set(path, (await adapter.stat(path))?.size);
  }

  // The suite store's root in layout 2: a folder at the vault root named collaboration in any letter case that holds
  // store.json; null without one.
  async findStore() {
    const { adapter } = this.app.vault;
    try {
      for (const path of (await adapter.list('/')).folders ?? []) {
        const name = path.split('/').pop();
        if (name.toLowerCase() === 'collaboration' && await adapter.exists(`${name}/store.json`)) return name;
      }
    } catch (error) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(error) });
    }
    return null;
  }

  // Whether a path is in the history's place in the store. No list shows it, and its events list nothing again.
  isHistoryPath(path) {
    return Boolean(this.historyStore) && typeof path === 'string' && inside(path, `${this.historyStore}/${HISTORY_PLACE}`);
  }

  // Whether a path is a device record of the store (state/devices/*.json), which decides when the history moves.
  isDeviceRecord(path) {
    const store = this.historyStore;
    return Boolean(store) && typeof path === 'string' && path.endsWith('.json')
      && path.toLowerCase().startsWith(`${store.toLowerCase()}/state/devices/`);
  }

  // Every history file: .split-explorer-history/*.jsonl and, with the store, <store>/log/explorer/<YYYY-MM>/*.jsonl.
  async historyFiles() {
    const { adapter } = this.app.vault;
    const files = [];
    const list = async (path) => ((await adapter.exists(path)) ? adapter.list(path) : { files: [], folders: [] });
    files.push(...(await list(HISTORY_DIR)).files);
    if (this.historyStore) {
      for (const month of (await list(`${this.historyStore}/${HISTORY_PLACE}`)).folders ?? []) files.push(...(await list(month)).files);
    }
    return files.filter((path) => path.endsWith('.jsonl'));
  }

  // Whether any history file exists, from the folder listings alone.
  async hasHistory() {
    try {
      return (await this.historyFiles()).length > 0;
    } catch {
      return false;
    }
  }

  // Every entry of the history, in both places, newest first. Builds before the store left a `moved` entry in the old
  // place: it only keeps them from restoring across entries they cannot see, so it is left out here.
  async loadHistory() {
    if (this.historyCache) return this.historyCache;
    const { adapter } = this.app.vault;
    const entries = [];
    this.historyReadFailed = false;
    try {
      for (const path of await this.historyFiles()) {
        const text = await adapter.read(path);
        const parsed = parseHistory(text);
        entries.push(...parsed);
        // Display readable entries, but do not restore across missing/corrupt events.
        if (parsed.length !== splitText(text).filter((line) => line.trim()).length) this.historyReadFailed = true;
      }
    } catch (error) {
      console.error('Orbit Split View: could not read the history', error);
      this.historyReadFailed = true;
    }
    const sorted = sortEntries(entries.filter((entry) => entry.type !== 'moved'));
    this.historyNames = namedPaths(sorted);
    if (!this.historyReadFailed) this.historyCache = sorted;
    return sorted;
  }

  // At startup: this device's month files older than HISTORY_KEEP_MONTHS go, the old place gets this device's `moved`
  // entry once the history lives in the store, and the paths that kept entries name are read (for renames).
  async tidyHistory() {
    try {
      await this.timed('history.tidy', async () => {
        await this.historyWrite;
        await this.pruneHistory();
        await this.markMoved();
        await this.loadHistory();
      });
    } catch (error) {
      console.error('Orbit Split View: could not tidy the history', error);
      this.report('warn', 'history.tidy', undefined, { error: errorInfo(error) });
    }
  }

  // Removes this device's month files from before keptSince(), in either place. Their named snapshots move into this
  // device's newest file where the history is written, so a split saved by name stays restorable.
  async pruneHistory() {
    const { adapter } = this.app.vault;
    const since = keptSince();
    const own = (await this.historyFiles()).map((path) => ({ path, ...historyFileInfo(path) }))
      .filter((file) => file.device === this.deviceId);
    const old = own.filter((file) => file.month < since);
    if (old.length === 0) return;
    const named = [];
    for (const file of old) {
      named.push(...parseHistory(await adapter.read(file.path)).filter((entry) => entry.type === 'snapshot' && entry.name));
    }
    const newest = own.filter((file) => file.month >= since && (!this.historyStore || this.isHistoryPath(file.path)))
      .sort((a, b) => a.month.localeCompare(b.month)).pop()?.path
      ?? historyFile({ time: new Date().toISOString(), device: this.deviceId }, this.historyStore);
    if (named.length) await this.appendHistory(newest, named.map((entry) => JSON.stringify(entry)));
    for (const file of old) await adapter.remove(file.path);
    this.historyCache = null;
    this.report('info', 'history.pruned', undefined, { files: old.length, snapshots: named.length });
  }

  // Once per device, when the history lives in the store: a `v: 2` entry of type `moved` at the end of this device's
  // newest file in .split-explorer-history/ (a new one when it has none there). Builds before the store read an unknown
  // version as a barrier and never undo or restore across it, so never across the entries they cannot see.
  async markMoved() {
    if (!this.historyStore || this.app.loadLocalStorage(HISTORY_MOVED_KEY) === '1') return;
    const { adapter } = this.app.vault;
    if (await adapter.exists(HISTORY_DIR)) {
      const time = Date.now();
      const entry = {
        v: HISTORY_VERSION + 1, id: `${time.toString(36)}-${this.deviceId}-moved`, time: new Date(time).toISOString(),
        device: this.deviceId, type: 'moved', to: `${this.historyStore}/${HISTORY_PLACE}`,
      };
      const own = (await adapter.list(HISTORY_DIR)).files.filter((path) => historyFileInfo(path)?.device === this.deviceId).sort();
      await this.appendHistory(own.pop() ?? historyFile(entry), [JSON.stringify(entry)]);
    }
    this.app.saveLocalStorage(HISTORY_MOVED_KEY, '1');
  }

  // On a maintainer's device, once every device record of the store names HISTORY_MOVE_BUILD or later: every file of
  // .split-explorer-history/ moves to the store (the entries a store file already has are not repeated) and the folder
  // goes. Runs at startup and after a device record changes.
  async moveHistory() {
    if (!this.historyStore || !this.isMaintainer() || this.movingHistory || this.unloading) return;
    const { adapter } = this.app.vault;
    const devices = `${this.historyStore}/state/devices`;
    try {
      await this.tidying;
      if (!(await adapter.exists(HISTORY_DIR)) || !(await adapter.exists(devices))) return;
      const records = (await adapter.list(devices)).files.filter((path) => path.endsWith('.json'));
      if (records.length === 0) return;
      for (const path of records) {
        let build = null;
        try { build = JSON.parse(await adapter.read(path))?.build; } catch { return; }
        if (!buildAtLeast(build, HISTORY_MOVE_BUILD)) return;
      }
      this.movingHistory = true;
      await this.historyWrite;
      let moved = 0;
      for (const path of (await adapter.list(HISTORY_DIR)).files) {
        const info = historyFileInfo(path);
        if (!info || !path.endsWith('.jsonl')) continue;
        const to = historyFile({ time: `${info.month}-01T00:00:00.000Z`, device: info.device }, this.historyStore);
        const present = (await adapter.exists(to)) ? new Set(parseHistory(await adapter.read(to)).map((entry) => entry.id)) : new Set();
        const lines = splitText(await adapter.read(path)).filter((line) => {
          if (!line.trim()) return false;
          try { return !present.has(JSON.parse(line)?.id); } catch { return true; }
        });
        if (lines.length) await this.appendHistory(to, lines);
        await adapter.remove(path);
        moved += 1;
      }
      const rest = await adapter.list(HISTORY_DIR);
      // The folder is empty here. Obsidian 1.15 removes a folder through fs.rm, which refuses one without `recursive`
      // (EISDIR), so the emptied folder stayed and this failed again at every start.
      if (!rest.files.length && !rest.folders.length) await adapter.rmdir(HISTORY_DIR, true);
      this.historyCache = null;
      this.historyChanged?.();
      this.report('info', 'history.moved', undefined, { files: moved });
    } catch (error) {
      console.error('Orbit Split View: could not move the history into the store', error);
      this.report('warn', 'history.move', undefined, { error: errorInfo(error) });
    } finally {
      this.movingHistory = false;
    }
  }

  canUndo(entry) {
    if (!actionableEntry(entry) || !(UNDOABLE.has(entry.type) || entry.type === 'undo')) return false;
    return (entry.changes ?? []).some((change) => change.kind !== 'device' || entry.device === this.deviceId);
  }

  canRestore(entry) {
    return actionableEntry(entry) && entry.type !== 'rename';
  }

  // Reverts one entry; items changed since are left alone.
  async undo(entry) {
    if (!this.settings.history) { new Notice(T.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { new Notice(T.historyBlocked); return; }
    const newer = all.filter((other) => isNewer(other, entry));
    const plan = planRevert([...newer, entry], new Set([entry.id]), this.currentState(), { device: this.deviceId });
    const summary = describeEntry(entry, new Map(all.map((item) => [item.id, item])), this.deviceId);
    if (plan.blocked) { new Notice(T.historyBlocked); return; }
    if (plan.refused?.length) { new Notice(T.undoRefused(formatList(plan.refused.map((item) => item.path), 5)), 10e3); return; }
    if (plan.changes.length === 0 && !plan.ops?.length) {
      new Notice(plan.skipped.length ? T.skipped(formatList(plan.skipped.map((item) => item.path), 5)) : T.alreadyThere);
      return;
    }
    if (!await this.applyPlan(plan, { type: 'undo', undoes: entry.id })) return;
    const skipped = plan.skipped.length ? `\n${T.skipped(formatList(plan.skipped.map((item) => item.path), 5))}` : '';
    new Notice(`${T.undid(summary)}${skipped}`, 8e3);
  }

  // Undoes this device's latest change that is not undone yet; again and again goes back further.
  async undoLast() {
    if (!this.settings.history) { new Notice(T.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { new Notice(T.historyBlocked); return; }
    const undone = undoneIds(all);
    const entry = all.find((item) => item.device === this.deviceId && UNDOABLE.has(item.type) && !undone.has(item.id) && this.canUndo(item));
    if (!entry) {
      new Notice(T.nothingToUndo);
      return;
    }
    await this.undo(entry);
  }

  // Brings back the split from before an entry, or a saved one, after asking.
  async restore(entry) {
    if (!this.settings.history) { new Notice(T.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { new Notice(T.historyBlocked); return; }
    const newer = all.filter((other) => isNewer(other, entry));
    if (!this.canRestore(entry) || newer.some((item) => !actionableEntry(item))) {
      new Notice(T.historyBlocked);
      return;
    }
    const current = this.currentState();
    const snapshot = entry.type === 'snapshot';
    const plan = snapshot
      ? planSnapshot(entry, movesOf(newer), current, { device: this.deviceId })
      : planRevert([...newer, entry], new Set([...newer, entry].map((item) => item.id)), current, { device: this.deviceId, force: true });
    if (plan.blocked) { new Notice(T.historyBlocked); return; }
    if (plan.refused?.length) { new Notice(T.undoRefused(formatList(plan.refused.map((item) => item.path), 5)), 10e3); return; }
    if (plan.changes.length === 0 && !plan.ops?.length) {
      new Notice(plan.skipped.length ? T.skipped(formatList(plan.skipped.map((item) => item.path), 5)) : T.alreadyThere);
      return;
    }
    const items = [];
    if (plan.ops?.length) items.push(T.confirmPaths(plan.ops.length));
    if (plan.changes.some((change) => change.kind === 'vault')) items.push(T.confirmVault);
    if (plan.changes.some((change) => change.kind === 'device')) items.push(T.confirmDevice);
    const notes = plan.changes.filter((change) => change.kind === 'property').length;
    if (notes) items.push(T.confirmNotes(notes));
    const time = formatTime(entry.time);
    const lines = [snapshot ? T.confirmSnapshot(time, entry.name ?? null) : T.confirmBefore(time)];
    if (plan.skipped.length) lines.push(T.confirmSkipped(plan.skipped.length));
    lines.push(T.confirmUndo);
    new ConfirmModal(this.app, {
      title: T.confirmTitle,
      lines,
      items,
      confirm: T.restore.replace(/…$/, ''),
      onConfirm: async () => {
        if (await this.applyPlan(plan, snapshot ? { type: 'restore', snapshot: entry.id } : { type: 'restore', before: entry.id })) {
          new Notice(T.restored);
        }
      },
    }).open();
  }

  // Applies planned changes and records what actually changed: properties first, where the notes are now,
  // then the moves back, then the rules. A plan whose moves no longer fit the vault is refused whole.
  async applyPlan(plan, entry) {
    if (plan.blocked) { new Notice(T.historyBlocked); return false; }
    // Rule lines this device may not write are not restored in part: nothing is.
    if (plan.changes.some((item) => item.kind === 'vault' || item.kind === 'device') && !this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return false;
    }
    return this.exclusive(async () => {
      await this.vaultWrite;
      await this.loadVaultRules();
      const current = this.currentState();
      if (plan.changes.some((item) => !sameValue(item.before, item.kind === 'vault' ? current.vault
        : item.kind === 'device' ? current.device : current.property(item.path)))
        || (plan.ops?.length && invalidOp(plan.ops, (path) => this.kindAt(path)))) {
        new Notice(T.stalePlan);
        return false;
      }
      const change = this.beginChange();
      const writes = [];
      const rules = { vault: false, device: false };
      for (const item of plan.changes) {
        if (item.kind === 'vault') {
          this.vaultText = item.after ?? '';
          rules.vault = true;
        } else if (item.kind === 'device') {
          this.settings.rules = cleanLines(item.after);
          rules.device = true;
        } else if (item.kind === 'property') {
          const file = this.vaultItem(item.path);
          if (file && isNote(file)) writes.push(this.writeProperty(file, item.after, { change, expected: item.before }));
        }
      }
      this.saveRuleChanges(change, rules);
      await Promise.all(writes);
      if (plan.ops?.length) {
        const { kept } = await this.applyOps(plan.ops, change);
        if (kept.length) new Notice(T.keptFolders(formatList(kept, 5)), 8e3);
        await this.relinkMoves(change.paths);
      }
      const recorded = await this.endChange(change, entry);
      return !change.failed && (this.settings.history ? Boolean(recorded) : true);
    });
  }

  /* ----- Moving on disk ----- */

  // The archive folder's path, or null when archiving is off.
  archivePath() {
    return this.settings.archive || null;
  }

  // What the vault holds at a path, 'file', 'folder' or null, ignoring case as macOS and Windows do.
  kindAt(path) {
    if (path === '') return 'folder';
    const { vault } = this.app;
    const item = typeof vault.getAbstractFileByPathInsensitive === 'function'
      ? vault.getAbstractFileByPathInsensitive(path) : vault.getAbstractFileByPath(path);
    if (item instanceof TFolder) return 'folder';
    return item instanceof TFile ? 'file' : null;
  }

  // Archives items from their menu: each keeps its folder path in the archive, in the archive's section.
  archiveItems(items) {
    const archive = this.archivePath();
    if (!archive) return null;
    const refusal = this.moveRefusal(items, archive, true);
    if (refusal) {
      this.noticeRefusal(refusal);
      return null;
    }
    return this.dropItems(items, archive, { section: this.splitActive ? this.sectionOfPath(archive) : null, archive: true, notify: true });
  }

  // Moves items into the folder `target` ('' for the vault root) on disk, with their links updated; with
  // `archive`, items from outside the archive go to their own folder path inside it (see planDrop). With
  // `section`, every moved item then belongs to that section: its own property or rule line is set or
  // removed when where it now is would put it elsewhere. The whole drop is one entry in the history.
  dropItems(items, target, { section = null, archive = false, notify = false } = {}) {
    return this.exclusive(() => this.timed('drop', () => this.runDrop(items, target, { section, archive, notify }),
      () => ({ items: items.length, target, archive })));
  }

  async runDrop(items, target, { section, archive, notify }) {
    const files = items.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    if (files.length === 0) return null;
    await Promise.all([...this.writes.values()]);
    const plan = planDrop(files.map(describe), target, {
      archive: archive ? this.archivePath() : null,
      kind: (path) => this.kindAt(path),
      realPath: (path) => this.app.vault.getAbstractFileByPathInsensitive?.(path)?.path ?? null,
      children: (path) => {
        const folder = this.vaultItem(path);
        return folder instanceof TFolder ? folder.children.filter((child) => child instanceof TFile || child instanceof TFolder).map(describe) : [];
      },
      date: localDate(),
      label: T.archiveSuffix,
    });
    const change = this.beginChange();
    change.pathsFirst = true;
    const { kept } = await this.applyOps(plan.ops, change);
    await this.relinkMoves(change.paths);
    // Rule lines follow the moved items, unless this device may not write them (a maintainer's device follows them).
    const locked = !this.mayWriteRules();
    const rules = locked ? { vault: false, device: false } : this.followMoves(change.paths);
    this.classifier.invalidate();
    if (!locked) this.pruneLines(change.paths, rules);
    this.classifier.invalidate();
    const writes = [];
    const placed = plan.placed.map((item) => ({ ...item, file: this.vaultItem(item.to) }))
      .filter((item) => item.file && (item.to === item.path || change.paths.some((op) => op.kind === 'path' && op.to === item.to)));
    if (section) {
      for (const { file } of placed) {
        if (this.classifier.sectionOf(file) === section) continue;
        if (isNote(file)) writes.push(this.moveNote(file, section, change));
        else if (!locked) this.moveByRule(file, section, rules);
      }
    }
    // A moved note keeps its section property only where its new place would list it elsewhere: one that only
    // repeats what its folder or rules already give goes, also inside moved folders.
    const notes = new Set();
    for (const { file } of placed) {
      if (isNote(file)) notes.add(file);
      else if (file instanceof TFolder && change.paths.some((op) => op.kind === 'path' && op.to === file.path)) {
        const walk = (folder) => folder.children.forEach((child) => (child instanceof TFolder ? walk(child) : isNote(child) && notes.add(child)));
        walk(file);
      }
    }
    for (const file of notes) {
      if (this.writes.has(file) || this.classifier.pending.has(file)) continue;
      const own = this.classifier.propertySection(file);
      if (own && this.classifier.inheritedSection(file) === own) writes.push(this.moveNote(file, own, change));
    }
    this.saveRuleChanges(change, rules, placed.map(({ file }) => file));
    await Promise.all(writes);
    const recorded = await this.endChange(change, {
      type: 'drop', target, ...(archive ? { archive: true } : {}), ...(section ? { section } : {}),
      items: placed.map(({ path, to, file }) => ({ path, to, kind: kindOf(file) })),
    });
    if (plan.skipped.length) new Notice(T.notMoved(formatList(plan.skipped.map((item) => item.path), 5)), 8e3);
    if (kept.length) new Notice(T.keptFolders(formatList(kept, 5)), 8e3);
    const moved = change.paths.filter((op) => op.kind === 'path').length;
    if (notify && moved) this.noticeUndo(archive ? T.archivedDone(moved) : T.dropped(moved, target || T.vaultRoot), recorded);
    return recorded;
  }

  // A notice with an Undo button for the change just recorded.
  noticeUndo(message, entry) {
    if (!entry || typeof document === 'undefined') {
      new Notice(message, 5e3);
      return;
    }
    const content = document.createDocumentFragment();
    content.append(document.createTextNode(message));
    const button = document.createElement('button');
    button.className = 'split-explorer-notice-undo';
    button.textContent = T.undo;
    content.append(button);
    const notice = new Notice(content, 8e3);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      notice.hide?.();
      this.undo(entry);
    });
  }

  // Runs the steps of a plan in order and adds each one that happened to `change`. A step that fails stops
  // the rest; what ran stays recorded, so it can be undone. Folders to remove that still hold something
  // stay and are returned in `kept`.
  async applyOps(ops, change) {
    change.paths = change.paths ?? [];
    const kept = [];
    for (const op of ops) {
      try {
        if (op.kind === 'mkdir') {
          const there = this.kindAt(op.path);
          if (there === 'folder') continue;
          if (there || await this.app.vault.adapter.exists(op.path)) throw new Error(`${op.path} is taken.`);
          await this.app.vault.createFolder(op.path);
          change.paths.push({ kind: 'mkdir', path: op.path });
        } else if (op.kind === 'rmdir') {
          if (await this.removeEmptyFolder(op.path)) change.paths.push({ kind: 'rmdir', path: op.path, ...(op.into ? { into: op.into } : {}) });
          else if (this.kindAt(op.path) === 'folder') kept.push(op.path);
        } else if (op.kind === 'path') {
          await this.moveOnDisk(op);
          change.paths.push({ kind: 'path', from: op.from, to: op.to, folder: op.folder });
        }
      } catch (error) {
        console.error('Orbit Split View: could not move', op, error);
        this.report('error', 'move.failed', undefined, { op: op.kind, path: op.from ?? op.path, to: op.to, error: errorInfo(error) });
        new Notice(T.moveFailed(op.from ?? op.path), 10e3);
        change.failed = true;
        return { kept, ok: false };
      }
    }
    return { kept, ok: true };
  }

  // Moves one file or folder with Obsidian's file manager, which updates links to it. It never replaces
  // anything: the destination must be free, in the vault and on disk, and its folder must exist.
  async moveOnDisk({ from, to, folder }) {
    const item = this.vaultItem(from);
    if (!item || (item instanceof TFolder) !== folder) throw new Error(`${from} is no longer there.`);
    if (this.kindAt(to) || await this.app.vault.adapter.exists(to)) throw new Error(`${to} is taken.`);
    if (this.kindAt(parentOf(to)) !== 'folder') throw new Error(`${parentOf(to)} is missing.`);
    const own = { from, to };
    this.ownMoves = this.ownMoves ?? new Set();
    this.ownMoves.add(own);
    try {
      await this.app.fileManager.renameFile(item, to);
      // Obsidian may queue the rename behind other link updates; wait until the vault reports it.
      const until = Date.now() + PATH_TIMEOUT;
      while (item.path !== to) {
        if (Date.now() > until) throw new Error(`${to} did not appear.`);
        await new Promise((resolve) => window.setTimeout(resolve, 50));
      }
    } finally {
      this.ownMoves.delete(own);
    }
  }

  // Removes a folder only if nothing is in it, on disk as well as in the vault, and says whether it did.
  async removeEmptyFolder(path) {
    const folder = this.vaultItem(path);
    if (!(folder instanceof TFolder) || folder.children.length) return false;
    const { adapter } = this.app.vault;
    try {
      const listed = await adapter.list(path);
      if (listed.files.length || listed.folders.length) return false;
      if (typeof adapter.fsPromises?.rmdir === 'function' && typeof adapter.getFullPath === 'function'
        && typeof adapter.queue === 'function' && typeof adapter.reconcileInternalFile === 'function') {
        // rmdir itself refuses a folder that is not empty, so nothing that arrived meanwhile is lost.
        await adapter.queue(async () => {
          await adapter.fsPromises.rmdir(adapter.getFullPath(path));
          await adapter.reconcileInternalFile(path);
        });
      } else await this.app.vault.delete(folder, true);
      return true;
    } catch (error) {
      if (error?.code !== 'ENOTEMPTY' && error?.code !== 'EEXIST') console.error('Orbit Split View: could not remove', path, error);
      return false;
    }
  }

  // After moves, the moved notes' own relative links that no longer resolve from their new folder point at their
  // targets again (see relinkMoved). The rewrite is part of the move and is not recorded; undoing the move moves
  // the note back and repairs its links the same way.
  async relinkMoves(paths = []) {
    const moves = paths.filter((op) => op.kind === 'path');
    if (moves.length === 0) return;
    const forward = (path) => moves.reduce((current, op) => renamedPath(current, op.from, op.to), path);
    const notes = new Map();   // the note's path now => its path before the moves
    for (const op of moves) {
      const now = forward(op.to), item = this.vaultItem(now);
      const add = (file) => {
        if (!isNote(file) || notes.has(file.path)) return;
        const traced = traceOps(moves, file.path);
        if (traced.path) notes.set(file.path, traced.path);
      };
      if (item instanceof TFolder) {
        const walk = (folder) => folder.children.forEach((child) => (child instanceof TFolder ? walk(child) : add(child)));
        walk(item);
      } else if (item) add(item);
    }
    const exists = (path) => this.kindAt(path) !== null;
    let slice = performance.now();
    for (const [path, before] of notes) {
      const file = this.vaultItem(path);
      if (!(file instanceof TFile) || parentOf(path) === parentOf(before) || !this.mayLinkRelatively(file)) continue;
      // A folder of hundreds of notes is read in slices, so that the window keeps responding.
      if (performance.now() - slice > YIELD_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        slice = performance.now();
      }
      try {
        // Most notes need nothing: they are read from the cache, and only a note whose links change is written.
        const text = await this.app.vault.cachedRead(file);
        if (relinkMoved(text, before, path, { exists, moved: forward }) === text) continue;
        await this.app.vault.process(file, (current) => relinkMoved(current, before, path, { exists, moved: forward }));
      } catch (error) {
        console.error('Orbit Split View: could not update the links of', path, error);
        this.report('warn', 'relink.failed', undefined, { path, error: errorInfo(error) });
      }
    }
  }

  // Whether a note may hold a Markdown link or embed with a relative path ([text](path)), going by the metadata cache;
  // true when the cache has not read the note yet.
  mayLinkRelatively(file) {
    const cache = this.app.metadataCache?.getFileCache?.(file);
    if (!cache) return true;
    const markdown = (entry) => typeof entry?.original === 'string' && /^!?\[(?!\[)/.test(entry.original) && entry.original.includes('](');
    return [...(cache.links ?? []), ...(cache.embeds ?? [])].some(markdown);
  }

  // The section that `path` is listed in, for the other plugins: an item's own, or for a path not in the vault yet,
  // the one its rules or nearest folder give it. Null for a path that is not a vault path.
  apiSection(path) {
    if (typeof path !== 'string') return null;
    const clean = path.replace(/^\/+|\/+$/g, '');
    if (!clean) return HUMAN;
    if (!safeVaultPath(clean)) return null;
    const item = this.vaultItem(clean);
    if (item) return this.classifier.sectionOf(item);
    const own = ruleSection(this.classifier.rules, { path: clean, name: clean.split('/').pop(), folder: false });
    if (own) return own;
    let folder = parentOf(clean);
    while (folder && !(this.vaultItem(folder) instanceof TFolder)) {
      const rule = ruleSection(this.classifier.rules, { path: folder, name: folder.split('/').pop(), folder: true });
      if (rule) return rule;
      folder = parentOf(folder);
    }
    return folder ? this.classifier.sectionOf(this.vaultItem(folder)) : (this.hiddenDefaultSection(clean) ?? HUMAN);
  }

  // Rule lines follow the moves a change made, as they follow renames made in Obsidian, so that no line
  // names a path that is gone: a moved item's lines go with it, and the lines of a folder merged into an
  // archived one go to that folder.
  followMoves(paths = []) {
    const rules = { vault: false, device: false };
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null;
      const to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to) continue;
      const lines = renameInRules(this.settings.rules, from, to);
      if (lines) {
        this.settings.rules = lines;
        rules.device = true;
      }
      const text = this.vaultText === null ? null : renameInRuleText(this.vaultText, from, to);
      if (text !== null) {
        this.vaultText = text;
        rules.vault = true;
      }
    }
    if (rules.vault || rules.device) this.classifier.setRules(this.allRules());
    return rules;
  }

  // Removes the literal lines naming where moved items now are when they changed nothing: the folder an item
  // landed in, such as /Archive, already gives it that section. Lines of other paths are left alone.
  pruneLines(paths = [], rules = { vault: false, device: false }) {
    const targets = paths.map((op) => (op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null)).filter(Boolean);
    for (const path of targets) {
      const item = this.vaultItem(path);
      if (!item) continue;
      const own = describe(item), fallback = this.classifier.fallbackSection(item);
      const section = (lines) => ruleSection(parseRules(lines), own) ?? fallback;
      const vault = splitText(this.vaultText), device = [...this.settings.rules];
      const all = [...vault, ...device];
      const named = (line) => isLiteralLineFor(line, path);
      if (!all.some(named)) continue;
      const without = [...vault.filter((line) => !named(line)), ...device.filter((line) => !named(line))];
      if (section(without) !== section(all)) continue;
      if (vault.some(named)) {
        this.vaultText = joinText(vault.filter((line) => !named(line)), this.vaultText);
        rules.vault = true;
      }
      if (device.some(named)) {
        this.settings.rules = device.filter((line) => !named(line));
        rules.device = true;
      }
      this.classifier.setRules(this.allRules());
    }
    return rules;
  }

  /* ----- The suite ----- */

  // Orbit Identity's API while it runs; it has to be read again each time, as it goes when Identity unloads.
  identity() {
    const api = this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.api;
    return api && typeof api === 'object' ? api : null;
  }

  // The member's GitHub login from Orbit Identity, or null.
  identityActor() {
    try {
      const login = this.identity()?.getActor?.();
      return typeof login === 'string' && login ? login : null;
    } catch {
      return null;
    }
  }

  // The suite's language from Orbit Identity, 'zh' or 'en', or null without it.
  identityLanguage() {
    const api = this.identity();
    if (!api) return null;
    let language;
    try {
      language = typeof api.preferences === 'function' ? api.preferences()?.language
        : this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.settings?.language;
    } catch {
      return null;
    }
    return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
  }

  // Sets the interface language: Orbit Identity's when it runs, otherwise this plugin's setting. Says
  // whether it changed.
  applyLanguage() {
    const before = T;
    setLanguage(this.identityLanguage() ?? (this.settings.language === 'auto' ? moment?.locale() : this.settings.language));
    return T !== before;
  }

  // The name next to this device's changes: the GitHub login Orbit Identity knows, or the setting.
  historyAuthor() {
    return (this.identityActor() ?? this.settings.author ?? '').slice(0, 100);
  }

  // Which settings the team shares, from Orbit Sync while it runs, or null.
  teamSettings() {
    try {
      return teamSharing(this.app.plugins?.plugins?.[SYNC_PLUGIN]?.api?.teamSettings?.(PLUGIN_ID));
    } catch {
      return null;
    }
  }

  // Obsidian, and Orbit Sync after it writes the team's settings, call this when data.json changed on disk.
  // The settings are read again and applied at once; calling it again without a change does nothing.
  async onExternalSettingsChange() {
    await this.settingsWrite;
    let data;
    try {
      data = await this.loadData();
    } catch (error) {
      console.error('Orbit Split View: could not read the settings', error);
      return;
    }
    const next = sanitizeSettings(data);
    if (sameValue(next, this.settings) && sameValue(next, this.savedSettings)) return;
    const before = this.settings;
    this.settings = next;
    this.savedSettings = sanitizeSettings(next);
    this.showRules = parseShowList(next.hidden);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    this.applyLanguage();
    this.refresh();
    if (!sameLines(before.hidden, next.hidden) || before.showHidden !== next.showHidden) this.syncHidden();
    if (before.layout !== next.layout) await this.applyLayout();
    else if (before.position !== next.position) await this.placeAgentSection();
    else if (before.switcher !== next.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();
    this.app.workspace?.trigger?.('orbit-split-view:changed');
    this.redrawSettings();
  }

  promptSnapshot() {
    if (!this.settings.history) {
      new Notice(T.historyOff);
      return;
    }
    new SnapshotModal(this.app, (name) => this.saveSnapshot(name)).open();
  }

  async saveSnapshot(name) {
    if (!this.settings.history) { new Notice(T.historyOff); return false; }
    await Promise.all([...this.writes.values(), this.vaultWrite, this.settingsWrite]);
    const saved = await this.record({ type: 'snapshot', ...(name ? { name } : {}), state: this.captureState() });
    if (saved) new Notice(T.savedSplit);
    return Boolean(saved);
  }

  // Lists entries as setting rows with their buttons; `add` builds one row.
  renderEntries(add, shown, all) {
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const undone = undoneIds(all);
    for (const entry of shown) {
      const who = entry.author || T.device(entry.device);
      const details = [formatTime(entry.time), entry.device === this.deviceId ? `${who} (${T.thisDevice})` : who];
      if (undone.has(entry.id)) details.push(T.undone);
      const setting = add((row) => row
        .setName(actionableEntry(entry) ? describeEntry(entry, byId, this.deviceId) : T.entry.unknown)
        .setDesc(details.join(' · ')));
      setting.settingEl.addClass('split-explorer-entry');
      if (this.canUndo(entry) && !undone.has(entry.id)) {
        const redo = entry.type === 'undo';
        setting.addButton((button) => {
          button.setButtonText(redo ? T.redo : T.undo).setDisabled(!this.settings.history).onClick(() => this.undo(entry));
          setTooltip?.(button.buttonEl, redo ? T.redoTip : T.undoTip);
        });
      }
      if (this.canRestore(entry)) {
        setting.addButton((button) => {
          button.setButtonText(T.restore).setDisabled(!this.settings.history).onClick(() => this.restore(entry));
          setTooltip?.(button.buttonEl, entry.type === 'snapshot' ? T.restoreSnapshotTip : T.restoreTip);
        });
      }
    }
  }

  /* ----- Git ----- */

  // The Git plugin starts its "commit after file edits stop" timer on vault events, which
  // dotfiles never cause; this starts it the same way after Orbit Split View writes its files.
  // Obsidian's debounce keeps its timer in the window that was active when it started, and
  // Obsidian 1.14 shows the settings in a window of their own: a timer started there dies
  // when they close, and the Git plugin never commits again until it restarts. So the timer
  // is restarted here in the main window, which also heals one that a change made from the
  // settings left behind.
  nudgeGit() {
    const git = this.app.plugins?.getPlugin?.(GIT_PLUGIN);
    if (!git) return;
    const debouncer = git.autoCommitDebouncer;
    if (typeof debouncer === 'function') {
      const previous = window.activeWindow;
      try {
        if (previous) window.activeWindow = window;
        debouncer.cancel?.();
        debouncer.call(git);
      } catch (error) {
        console.error('Orbit Split View: could not notify the Git plugin', error);
      } finally {
        if (previous) window.activeWindow = previous;
      }
    }
    this.app.workspace.trigger('obsidian-git:refresh');
  }

  // Notes that a change happens while another window, such as the settings, is active: the
  // Git plugin may have started its timer there, so it is restarted once that window closes.
  watchWindow() {
    if (window.activeWindow && window.activeWindow !== window) this.gitTimerAway = true;
  }

  // Called when the settings or the history window close.
  settleGit() {
    if (!this.gitTimerAway) return;
    this.gitTimerAway = false;
    this.nudgeGit();
  }

  gitState() {
    if (this.app.plugins?.getPlugin?.(GIT_PLUGIN)) return 'on';
    return this.app.plugins?.manifests?.[GIT_PLUGIN] ? 'off' : 'missing';
  }

  async hasUnionLine() {
    try {
      const { adapter } = this.app.vault;
      if (!(await adapter.exists(GIT_ATTRIBUTES))) return false;
      return splitText(await adapter.read(GIT_ATTRIBUTES)).some((line) => /^\s*\/?\.split-explorer\s+(?:.*\s)?merge=union(?:\s|$)/.test(line));
    } catch {
      return false;
    }
  }

  async addUnionLine() {
    const { adapter } = this.app.vault;
    try {
      if (await this.hasUnionLine()) return;
      const text = (await adapter.exists(GIT_ATTRIBUTES)) ? await adapter.read(GIT_ATTRIBUTES) : '';
      const lines = splitText(text);
      lines.push('# Orbit Split View: keep the rule lines from both sides when two devices change them.', UNION_LINE);
      await adapter.write(GIT_ATTRIBUTES, joinText(lines, text));
      this.notifyGit();
    } catch (error) {
      console.error('Orbit Split View: could not update .gitattributes', error);
      new Notice(T.unionFailed);
    }
  }

  /* ----- Iconic ----- */

  // Iconic, a community plugin for custom icons, draws into a single file explorer. When
  // it is installed, its icons are drawn into the Agent section as well.
  iconic() {
    const plugin = this.app.plugins?.getPlugin?.('iconic');
    const manager = plugin?.fileIconManager;
    if (typeof manager?.refreshChildIcons !== 'function' || typeof plugin.getFileItems !== 'function') return null;
    if (this.iconicManager !== manager) {
      this.unwrapIconic?.();
      const self = this;
      // Repaint the Agent section, a moment later, whenever Iconic repaints its explorer:
      // that is how a changed icon reaches it. When Iconic unloads, its icons are removed
      // from the Agent section at once, as from its own explorer.
      this.unwrapIconic = wrapMethod(manager, 'refreshIcons', (original) => function (...args) {
        const result = original.apply(this, args);
        for (const [view, { repaint }] of self.iconicWatches) {
          if (args[0] === true) self.paintIconic(view, { plugin, manager }, true);
          else repaint();
        }
        return result;
      });
      this.iconicManager = manager;
    }
    return { plugin, manager };
  }

  paintIconic(view, iconic = this.iconic(), unloading = false) {
    const root = view.navFileContainerEl?.querySelector(':scope > div');
    if (!iconic || !root) return;
    try {
      const rows = Array.from(root.children).filter((el) => el.classList.contains('tree-item'));
      iconic.manager.refreshChildIcons(iconic.plugin.getFileItems(unloading), rows, unloading);
    } catch (error) {
      console.error('Orbit Split View: could not draw Iconic icons', error);
    }
  }

  watchIconic(view) {
    if (this.iconicWatches.has(view) || !this.iconic()) return;
    const root = view.navFileContainerEl?.querySelector(':scope > div');
    if (!root) return;
    const repaint = debounce(() => this.paintIconic(view), 50, true);
    // Like Iconic itself: react to new rows and changed paths, not to the icons it adds.
    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) => mutation.type === 'attributes'
        || Array.from(mutation.addedNodes).some((node) => node instanceof HTMLElement && node.classList.contains('tree-item')));
      if (relevant) repaint();
    });
    observer.observe(root, { subtree: true, childList: true, attributeFilter: ['data-path'] });
    this.iconicWatches.set(view, { observer, repaint });
    this.paintIconic(view);
  }
}

/* ---------- Settings tab ---------- */

// A titled group of settings; Obsidian 1.11 and later draw it as one card. `cls` marks the
// group, so that the core features can stand apart.
function settingGroup(containerEl, heading, cls = null) {
  if (typeof SettingGroup === 'function') {
    const group = new SettingGroup(containerEl).setHeading(heading);
    if (cls) {
      if (typeof group.addClass === 'function') group.addClass(cls);
      else group.groupEl?.addClass?.(cls);
    }
    return (build) => {
      let added;
      group.addSetting((setting) => {
        added = setting;
        build(setting);
      });
      return added;
    };
  }
  const parent = cls ? containerEl.createDiv({ cls }) : containerEl;
  new Setting(parent).setName(heading).setHeading();
  return (build) => {
    const setting = new Setting(parent);
    build(setting);
    return setting;
  };
}

// Below a setting's explanation: its default value, given as `value` text or as `codes`,
// then examples folded away, each a pattern or value with what it does.
function addHelp(el, { value = '', codes = null, examples = [], open = false }) {
  const line = el.createDiv({ cls: 'split-explorer-default' });
  line.appendText(T.defaultIs);
  if (codes) {
    codes.forEach((code, index) => {
      if (index) line.appendText(' ');
      line.createEl('code', { text: code });
    });
  } else line.appendText(value);
  if (examples.length === 0) return;
  const details = el.createEl('details', { cls: 'split-explorer-help' });
  details.open = open;
  details.createEl('summary', { text: T.examples });
  const table = details.createEl('table');
  for (const [example, meaning] of examples) {
    const row = table.createEl('tr');
    row.createEl('td').createEl('code', { text: example });
    row.createEl('td', { text: meaning });
  }
}

class SplitExplorerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = 'rows-2';
    this.drafts = {};  // unfinished text survives redraws and incoming Git changes
    this.saves = new Set();
  }

  // A status card and the core features first; then classification, hidden items, history
  // and Git; the language last.
  display() {
    const { containerEl } = this;
    const scroll = containerEl.scrollTop;
    this.cancelSaves(true);
    containerEl.empty();
    containerEl.addClass('split-explorer-settings');
    this.team = this.plugin.teamSettings?.() ?? null;
    this.renderStatus(containerEl);
    this.renderCore(containerEl);
    if (this.plugin.isPanes()) this.renderSwitch(containerEl);
    this.renderClassification(containerEl);
    this.renderHidden(containerEl);
    this.renderHistory(containerEl);
    this.renderGit(containerEl);
    this.renderLanguage(containerEl);
    containerEl.scrollTop = scroll;
  }

  // Marks a setting the team shares with a chip; while Orbit Sync says only maintainers may change team
  // settings, its controls are turned off. Settings of this device stay usable.
  teamMark(setting, ...keys) {
    const team = this.team;
    if (!team || !setting || !keys.some((key) => team.shared.includes(key))) return setting;
    const chip = setting.nameEl?.createSpan?.({ cls: 'split-explorer-team', text: T.team });
    if (chip) setTooltip?.(chip, T.teamTip);
    if (!team.editable) {
      setting.setDisabled?.(true);
      setting.settingEl?.addClass?.('split-explorer-locked');
    }
    return setting;
  }

  hide() {
    this.cancelSaves(true);
    this.plugin.historyViews.delete(this.redrawRecent);
    this.plugin.settleGit();
    super.hide?.();
  }

  // Whether the split is on, where the Agent section is, and what each section lists.
  renderStatus(containerEl) {
    const { plugin } = this;
    const card = containerEl.createDiv({ cls: 'split-explorer-status' });
    const head = card.createDiv({ cls: 'split-explorer-status-head' });
    head.createSpan({ cls: plugin.splitActive ? 'split-explorer-status-dot is-on' : 'split-explorer-status-dot' });
    head.createSpan({ text: !plugin.splitActive ? T.statusOff : plugin.isPanes() ? T.statusSwitch : T.statusOn(T.place[plugin.settings.position]) });
    const counts = plugin.sectionCounts();
    const stats = card.createDiv({ cls: 'split-explorer-stats' });
    const stat = (value, label) => {
      const tile = stats.createDiv({ cls: 'split-explorer-stat' });
      tile.createDiv({ cls: 'split-explorer-stat-value', text: value.toLocaleString() });
      tile.createDiv({ cls: 'split-explorer-stat-label', text: label });
    };
    if (plugin.splitActive) {
      stat(counts[AGENT], T.statAgent);
      stat(counts[HUMAN], T.statHuman);
      const kinds = plugin.kindCounts();
      if (kinds.record) stat(kinds.record, T.statRecords);
      if (kinds.audit) stat(kinds.audit, T.statAudits);
    }
    if (plugin.hiddenSupported) stat(counts.hidden, T.statHidden);
    if (!stats.hasChildNodes()) stats.remove();
    card.createDiv({ cls: 'split-explorer-small', text: T.intro });
    if (this.team) {
      const who = this.team.maintainers.map((login) => `@${login}`).join(T === STRINGS.zh ? '、' : ', ') || T.team;
      card.createDiv({ cls: 'split-explorer-team-note', text: this.team.editable ? T.teamMaintainer : T.teamIntro(who) });
    }
  }

  // The switches that change what the explorer shows, set apart from the advanced settings.
  renderCore(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupCore, 'split-explorer-core');
    add((setting) => setting
      .setName(T.split)
      .setDesc(T.splitDesc)
      .addToggle((toggle) => toggle.setValue(plugin.splitActive).onChange(async (value) => {
        if (plugin.isPanes()) await plugin.setSplitOff(!value);
        else if (value) await plugin.showAgentSection(true);
        else plugin.hideAgentSection();
        this.display();
      })));
    add((setting) => this.teamMark(setting
      .setName(T.layout)
      .setDesc(T.layoutDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(T.layoutChoice)
        .setValue(plugin.settings.layout)
        .onChange(async (value) => {
          await plugin.updateSettings({ layout: value });
          this.display();
        })), 'layout'));
    add((setting) => this.teamMark(setting
      .setName(T.newestFirst)
      .setDesc(T.newestFirstDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.newestFirst).onChange((value) => plugin.updateSettings({ newestFirst: value }))), 'newestFirst'));
    add((setting) => {
      setting.setName(T.hiddenExtensions).setDesc(T.hiddenExtensionsDesc);
      addHelp(setting.descEl, { value: T.defaultEmpty });
      const save = this.deferSave((value) => plugin.updateSettings({ hiddenExtensions: parseExtensions(value) }), 500);
      setting.addText((text) => text.setPlaceholder('json').setValue(plugin.settings.hiddenExtensions.join(' ')).onChange(save));
      this.teamMark(setting, 'hiddenExtensions');
    });
    add((setting) => {
      setting.setName(T.showHidden).setDesc(plugin.hiddenSupported ? T.showHiddenDesc : T.hiddenUnsupported);
      if (!plugin.hiddenSupported) return;
      setting.addDropdown((dropdown) => dropdown
        .addOptions(T.hiddenSectionChoice)
        .setValue(plugin.settings.hiddenSection)
        .setDisabled(!plugin.settings.showHidden)
        .onChange(async (value) => {
          await plugin.updateSettings({ hiddenSection: value });
          this.display();
        }));
      setting.addToggle((toggle) => toggle.setValue(plugin.settings.showHidden).onChange(async (value) => {
        await plugin.updateSettings({ showHidden: value });
        this.display();
      }));
      this.teamMark(setting, 'showHidden', 'hiddenSection');
    });
    add((setting) => setting
      .setName(T.history)
      .setDesc(T.historyDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.history).onChange(async (value) => {
        await plugin.updateSettings({ history: value });
        this.display();
      })));
    if (plugin.isPanes()) return;
    add((setting) => this.teamMark(setting
      .setName(T.labels)
      .setDesc(T.labelsDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.labels).onChange((value) => plugin.updateSettings({ labels: value }))), 'labels'));
    add((setting) => this.teamMark(setting
      .setName(T.position)
      .setDesc(T.positionDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(T.positionChoice)
        .setValue(plugin.settings.position)
        .onChange(async (value) => {
          await plugin.updateSettings({ position: value });
          await plugin.placeAgentSection();
          this.display();
        })), 'position'));
  }

  // The folders of the panes and the member root, in the Panes layout.
  renderSwitch(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupSwitch);
    add((setting) => {
      setting.setName(T.switcher).setDesc(T.switcherDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: T.defaultEmpty, examples: [...T.switcherExamples, ...SWITCHER_EXAMPLES] });
      this.draftArea(setting, 'switcher', plugin.settings.switcher, 8);
      this.teamMark(setting, 'switcher');
    });
    add((setting) => {
      setting.setName(T.memberRoot).setDesc(T.memberRootDesc);
      addHelp(setting.descEl, { codes: [DEFAULTS.memberRoot] });
      const save = this.deferSave((value) => plugin.updateSettings({ memberRoot: value }), 500);
      setting.addText((text) => text.setPlaceholder(DEFAULTS.memberRoot).setValue(plugin.settings.memberRoot).onChange(save));
      this.teamMark(setting, 'memberRoot');
    });
  }

  // The property and the rules that decide where items are listed, and a check for any path.
  renderClassification(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupClassify);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(T.classifyIntro);
    });
    add((setting) => {
      setting.setName(T.property);
      // Drawn again in place after a save, so that the text box keeps its focus.
      const help = setting.descEl.createDiv();
      const draw = () => {
        const open = help.querySelector('details')?.open ?? false;
        help.empty();
        help.createDiv({ text: T.propertyDesc(plugin.settings.property) });
        addHelp(help, { codes: [DEFAULTS.property], examples: T.propertyExamples(plugin.settings.property), open });
      };
      draw();
      const save = this.deferSave(async (value) => {
        await plugin.updateSettings({ property: value.trim() || DEFAULTS.property });
        draw();
      }, 500);
      setting.addText((text) => text.setPlaceholder(DEFAULTS.property).setValue(plugin.settings.property).onChange(save));
      this.teamMark(setting, 'property');
    });
    add((setting) => {
      setting.setName(T.moves).setDesc(T.movesDesc);
      addHelp(setting.descEl, { value: T.movesChoice[DEFAULTS.moves], examples: T.movesExamples });
      setting.addDropdown((dropdown) => dropdown
        .addOptions(T.movesChoice)
        .setValue(plugin.settings.moves)
        .onChange((value) => plugin.updateSettings({ moves: value })));
      this.teamMark(setting, 'moves');
    });
    add((setting) => {
      setting.setName(T.archive).setDesc(T.archiveDesc);
      addHelp(setting.descEl, { codes: [DEFAULTS.archive], examples: T.archiveExamples });
      const save = this.deferSave((value) => plugin.updateSettings({ archive: value }), 500);
      setting.addText((text) => text.setPlaceholder(DEFAULTS.archive).setValue(plugin.settings.archive).onChange(save));
      this.teamMark(setting, 'archive');
    });

    add((setting) => {
      setting.setName(T.vaultRules).setDesc(T.vaultRulesDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: T.defaultNoFile, examples: VAULT_EXAMPLES.map((index) => T.patterns[index]) });
      this.draftArea(setting, 'vault', plugin.vaultText, 8);
      const status = setting.controlEl.createDiv({ cls: 'split-explorer-rule-status' });
      if (plugin.vaultConflict) {
        status.addClass('split-explorer-warning');
        status.setText(T.conflict);
        setting.addButton((button) => button.setButtonText(T.resolve).setWarning().onClick(async () => {
          await plugin.resolveConflict();
          this.display();
        }));
      } else {
        status.setText(plugin.vaultText === null ? T.vaultNone : T.vaultCount(ruleLinesOf(plugin.vaultText).filter((line) => !line.startsWith('#')).length));
      }
    });

    add((setting) => {
      setting.setName(T.rules).setDesc(T.rulesDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { codes: DEFAULTS.rules, examples: DEVICE_EXAMPLES.map((index) => T.patterns[index]) });
      this.draftArea(setting, 'device', plugin.settings.rules, 6);
      this.teamMark(setting, 'rules');
    });
    const count = plugin.settings.rules.filter((line) => !line.startsWith('#')).length;
    if (count > 0) {
      add((setting) => this.teamMark(setting
        .setName(T.shareName)
        .setDesc(T.shareDesc(count))
        .addButton((button) => button.setButtonText(T.share).onClick(async () => {
          await plugin.shareDeviceRules();
          this.display();
        })), 'rules'));
    }

    add((setting) => {
      setting.setName(T.check).setDesc(T.checkDesc);
      const result = setting.descEl.createDiv({ cls: 'split-explorer-check-result' });
      const check = (path) => result.setText(path.trim() ? this.explainPath(path.trim()) : '');
      setting.addText((text) => {
        text.setPlaceholder(T.checkPlaceholder).onChange(check);
        if (typeof AbstractInputSuggest === 'function') new PathSuggest(this.app, text.inputEl, check);
      });
    });
  }

  // Why an item is listed where it is, or for a hidden item outside the vault, why it is not shown.
  explainPath(path) {
    const { plugin } = this;
    const clean = normalizePath(path.replace(/\/+$/, ''));
    const item = plugin.vaultItem(clean);
    if (!item) {
      if (!isHiddenPath(clean)) return T.explain.missing;
      if (!plugin.hiddenSupported) return T.hiddenUnsupported;
      const visibility = plugin.hiddenVisibility(clean);
      if (visibility.by === 'protected') return T.explain.protected;
      if (visibility.by === 'line') return T.explain.hiddenLine(visibility.rule.text);
      if (visibility.by === 'off') return T.explain.hiddenOff;
      return T.explain.missing;
    }
    const reason = plugin.classifier.explain(item);
    const section = T.section[reason.section];
    const where = (rule) => T.where[rule.source] ?? T.where.device;
    const record = this.explainKind(item, where);
    const join = (text) => (record ? `${text}${T === STRINGS.zh ? '' : ' '}${record}` : text);
    switch (reason.by) {
      case 'pending': return join(T.explain.pending(section));
      case 'property': return join(T.explain.property(section, plugin.settings.property, reason.value));
      case 'rule': return join(T.explain.rule(section, reason.rule.text, where(reason.rule), reason.rule.line));
      case 'folder': return join(T.explain.folder(section, reason.folder, reason.rule.text, where(reason.rule), reason.rule.line));
      case 'hidden': return join(reason.folder ? T.explain.hiddenFolder(section, reason.folder) : T.explain.hidden(section));
      case 'store': return join(reason.folder ? T.explain.storeFolder(section, reason.folder) : T.explain.store(section));
      default: {
        const listed = plugin.listedHidden(item.path);
        return join(listed ? T.explain.listed(section, listed) : T.explain.default);
      }
    }
  }

  // Whether an item is a record or an audit, and the line that decides it, or null when no such line is involved.
  explainKind(item, where) {
    const reason = this.plugin.classifier.explainKind(item);
    if (reason.only) return T.explain.kindOnly;
    if (reason.tag) return T.explain.kindTag(reason.kind, reason.tag);
    if (!reason.rule) return null;
    const { text, line } = reason.rule;
    if (reason.kind) return reason.folder ? T.explain.kindFolder(reason.kind, reason.folder, text, where(reason.rule), line) : T.explain.kind(reason.kind, text, where(reason.rule), line);
    return reason.folder ? T.explain.ordinaryFolder(reason.folder, text, where(reason.rule), line) : T.explain.ordinary(text, where(reason.rule), line);
  }

  // This device's exceptions to Show hidden items: a choice per hidden folder at the vault
  // root, and pattern lines for anything deeper.
  renderHidden(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupHidden);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(plugin.hiddenSupported ? T.hiddenIntro : T.hiddenUnsupported);
      if (plugin.hiddenSupported) {
        setting.descEl.createDiv({ cls: 'split-explorer-small', text: T.hiddenProtected(plugin.app.vault.configDir || '.obsidian') });
      }
    });
    if (!plugin.hiddenSupported) return;
    // The folders are read from disk, so their rows arrive later, in this row's place.
    const anchor = add((setting) => setting.settingEl.addClass('split-explorer-text'));
    plugin.hiddenRootFolders().then((names) => {
      if (!anchor.settingEl.isConnected) return;
      const insert = (build) => anchor.settingEl.before(add(build).settingEl);
      const configDir = plugin.app.vault.configDir;
      const never = (name) => {
        const lower = name.toLowerCase();
        if (lower === configDir?.toLowerCase()) return T.hiddenConfig;
        if (lower === HISTORY_DIR) return T.hiddenHistory;
        if (lower === TRASH_DIR) return T.hiddenTrash;
        if (lower === '.git') return T.hiddenGit;
        return protectedPath(name, configDir) ? T.explain.protected : null;
      };
      // Default names what the folder gets without an exception: Show hidden items decides.
      const options = {
        default: T.hiddenDefaultChoice[plugin.settings.showHidden ? plugin.settings.hiddenSection : 'hidden'],
        [AGENT]: T.hiddenChoice[AGENT],
        [HUMAN]: T.hiddenChoice[HUMAN],
        hidden: T.hiddenChoice.hidden,
      };
      for (const name of names) {
        if (never(name)) {
          insert((setting) => setting.setName(name).setDesc(never(name)).setDisabled(true));
          continue;
        }
        insert((setting) => this.teamMark(setting
          .setName(name)
          .addDropdown((dropdown) => dropdown
            .addOptions(options)
            .setValue(plugin.hiddenChoice(name))
            .onChange(async (choice) => {
              await plugin.setHiddenFolder(name, choice);
              this.display();
            })), 'hidden'));
      }
      if (names.some((name) => !never(name))) anchor.settingEl.remove();
      else anchor.setDesc(T.hiddenNone);
    });
    add((setting) => {
      setting.setName(T.hiddenList).setDesc(T.hiddenListDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: T.defaultEmpty, examples: T.hiddenListExamples });
      this.draftArea(setting, 'hidden', plugin.settings.hidden, 4);
      this.teamMark(setting, 'hidden');
    });
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(T.hiddenNote);
    });
  }

  // Tools for the change history; the switch that keeps it is among the core features.
  renderHistory(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupHistory);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(T.historyIntro);
      if (!plugin.settings.history) setting.descEl.createDiv({ cls: 'split-explorer-warning', text: T.historyOffNote });
    });
    const login = plugin.identityActor?.();
    add((setting) => setting
      .setName(T.author)
      .setDesc(login ? T.authorIdentity(`@${login}`) : T.authorDesc(plugin.deviceId))
      .addText((text) => text
        .setPlaceholder(plugin.deviceId)
        .setValue(plugin.settings.author)
        .onChange(this.deferSave((value) => plugin.updateSettings({ author: value }), 500))));
    add((setting) => setting
      .setName(T.historyOpen)
      .setDesc(T.historyOpenDesc)
      .addButton((button) => button.setButtonText(T.show).onClick(() => new HistoryModal(this.app, plugin).open())));
    add((setting) => setting
      .setName(T.saveSplit)
      .setDesc(T.saveSplitDesc)
      .addButton((button) => button.setButtonText(T.save).setDisabled(!plugin.settings.history).onClick(() => plugin.promptSnapshot())));

    // The latest changes, in a group of their own that redraws when the history changes.
    const recentEl = containerEl.createDiv({ cls: 'split-explorer-recent' });
    plugin.historyViews.delete(this.redrawRecent);
    this.redrawRecent = () => this.renderRecent(recentEl);
    plugin.historyViews.add(this.redrawRecent);
    this.renderRecent(recentEl);
  }

  async renderRecent(recentEl) {
    const { plugin } = this;
    const entries = await plugin.loadHistory();
    if (!recentEl.isConnected) return;
    recentEl.empty();
    const listed = entries.filter((entry) => entry.type !== 'rename');
    const add = settingGroup(recentEl, T.recent);
    if (plugin.historyReadFailed) add((setting) => setting.setDesc(T.historyBlocked));
    else if (listed.length === 0) add((setting) => setting.setDesc(T.recentNone));
    else plugin.renderEntries(add, listed.slice(0, RECENT_CHANGES), entries);
  }

  renderGit(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupGit);
    const state = plugin.gitState();
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(state === 'on' ? T.gitOn : state === 'off' ? T.gitOff : T.gitMissing);
    });
    const union = add((setting) => setting.setName(T.union).setDesc(T.unionDesc));
    plugin.hasUnionLine().then((present) => {
      if (present) {
        union.controlEl.createDiv({ cls: 'split-explorer-rule-status', text: T.unionDone });
        return;
      }
      union.addButton((button) => button.setButtonText(T.unionAdd).onClick(async () => {
        await plugin.addUnionLine();
        this.display();
      }));
    });
  }

  // The interface language, in a small row at the end of the page.
  renderLanguage(containerEl) {
    const footer = containerEl.createDiv({ cls: 'split-explorer-footer' });
    const suite = this.plugin.identityLanguage?.();
    const setting = new Setting(footer).setName(T.language).setDesc(suite ? T.languageSuite(T.languageChoice[suite]) : T.languageDesc)
      .addDropdown((dropdown) => dropdown.addOptions(T.languageChoice).setValue(suite ?? this.plugin.settings.language)
        .setDisabled(Boolean(suite))
        .onChange(async (value) => {
          await this.plugin.updateSettings({ language: value });
          this.display();
        }));
    if (!suite) this.teamMark(setting, 'language');
  }

  deferSave(callback, delay) {
    const save = debounce(callback, delay, true);
    this.saves.add(save);
    return save;
  }

  cancelSaves(flush = false) {
    for (const save of this.saves) {
      if (flush) save.run?.();
      save.cancel?.();
    }
    this.saves.clear();
  }

  draftArea(setting, scope, current, rows) {
    const text = (value) => Array.isArray(value) ? value.join('\n') : value ?? '';
    let saveButton, discardButton;
    setting.descEl.createDiv({ cls: 'split-explorer-rule-status', text: T.draftHelp });
    setting.addTextArea((area) => {
      area.setValue(this.drafts[scope]?.value ?? text(current)).onChange((value) => {
        const before = this.drafts[scope] ? this.drafts[scope].before : current;
        this.drafts[scope] = { value, before };
        saveButton?.setDisabled(false);
        discardButton?.setDisabled(false);
      });
      area.inputEl.rows = rows;
      area.inputEl.spellcheck = false;
    });
    setting.addButton((button) => {
      saveButton = button;
      button.setButtonText(T.save).setCta().setDisabled(!this.drafts[scope]).onClick(async () => {
        const draft = this.drafts[scope];
        if (!draft) return;
        button.setDisabled(true);
        let saved;
        if (scope === 'hidden') {
          saved = await this.plugin.saveHiddenEdit(draft.value, draft.before);
        } else if (scope === 'switcher') {
          saved = await this.plugin.saveSwitcherEdit(draft.value, draft.before);
        } else saved = await this.plugin.saveRulesEdit(scope, draft.value, draft.before);
        if (saved && this.drafts[scope] === draft) delete this.drafts[scope];
        this.display();
      });
    });
    setting.addButton((button) => {
      discardButton = button;
      button.setButtonText(T.discard).setDisabled(!this.drafts[scope]).onClick(() => {
        delete this.drafts[scope];
        this.display();
      });
    });
  }
}

module.exports = SplitExplorerPlugin;
