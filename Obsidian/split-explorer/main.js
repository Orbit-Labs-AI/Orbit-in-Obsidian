'use strict';

/*
 * Split Explorer (Orbit Labs) — shows the file explorer as two sections, Agent and Human.
 *
 * The core Files view becomes the Human section and a second Files view, registered by
 * this plugin, becomes the Agent section, below it by default. Both show the vault's real
 * folders: each lists only the files that belong to it, with the folders needed to reach
 * them, so no "Agent" or "Human" folders are ever created.
 *
 * A note belongs to the section its property names (`workspace: agent` or `human` by
 * default). Other files and folders follow Agent rules, patterns in the style of
 * .gitignore: first the vault's own rules in `.split-explorer` at the vault root, which
 * travel with the vault, then this device's rules in the plugin settings. Anything without
 * a property or rule of its own follows its folder. Everything else is Human. Dragging items from one list to the other changes
 * their section; dragging within a list still moves files between folders.
 *
 * Obsidian has no public API for filtering the file explorer. The plugin wraps five
 * methods of the core explorer view (getSortedFolderItems, onFileOpen, revealActiveFile,
 * revealInFolder, afterCreate), checked against Obsidian 1.14.4, and stays off when they
 * are missing. Closing the Agent section turns the split off: Files then lists
 * everything again.
 *
 * Plain CommonJS with no build step: this file is the source.
 */

const {
  ItemView, Notice, Plugin, PluginSettingTab, Setting, TFile, TFolder, debounce, moment, setIcon,
} = require('obsidian');

const AGENT = 'agent';
const HUMAN = 'human';
const SECTIONS = [AGENT, HUMAN];
const BIT = { [AGENT]: 1, [HUMAN]: 2 };
const ICONS = { [AGENT]: 'bot', [HUMAN]: 'user' };

const CORE_VIEW = 'file-explorer';
const AGENT_VIEW = 'split-explorer-agent';
const SET_UP_KEY = 'split-explorer-set-up';   // per device and vault: the Agent section was opened once
const VAULT_RULES_FILE = '.split-explorer';    // the vault's own Agent rules, at the vault root
const EXPLORER_METHODS = ['getSortedFolderItems', 'onFileOpen', 'revealActiveFile', 'revealInFolder', 'afterCreate'];
const PENDING_TIMEOUT = 10e3;                // how long a note's new section waits for its property to be read back
const MENU_SOURCES = new Set(['file-explorer-context-menu', 'more-options', 'tab-header']);

/* ---------- Settings ---------- */

const DEFAULTS = Object.freeze({
  property: 'workspace',
  rules: Object.freeze(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']),
  labels: true,
  position: 'below',                         // the Agent section's place: below or above Files
});
const POSITIONS = ['below', 'above'];

// Keeps known keys only, with values of the right type. Rule lines are trimmed and blank ones dropped.
function sanitizeSettings(saved) {
  const settings = { ...DEFAULTS, rules: [...DEFAULTS.rules] };
  if (typeof saved?.property === 'string' && saved.property.trim()) settings.property = saved.property.trim();
  if (Array.isArray(saved?.rules)) settings.rules = cleanLines(saved.rules.filter((line) => typeof line === 'string'));
  if (typeof saved?.labels === 'boolean') settings.labels = saved.labels;
  if (POSITIONS.includes(saved?.position)) settings.position = saved.position;
  return settings;
}

function cleanLines(lines) {
  return lines.map((line) => line.trim()).filter(Boolean);
}

/* ---------- Strings ---------- */

const STRINGS = {
  en: {
    section: { [AGENT]: 'Agent', [HUMAN]: 'Human' },
    moveTo: { [AGENT]: 'Move to Agent section', [HUMAN]: 'Move to Human section' },
    moveManyTo: {
      [AGENT]: (n) => `Move ${n} ${n === 1 ? 'item' : 'items'} to Agent section`,
      [HUMAN]: (n) => `Move ${n} ${n === 1 ? 'item' : 'items'} to Human section`,
    },
    moveActive: { [AGENT]: 'Move current file to Agent section', [HUMAN]: 'Move current file to Human section' },
    showAgent: 'Show Agent section',
    empty: (property) => `Nothing here yet. Drag files or folders here from the Human list, right-click one and choose “Move to Agent section”, or give a note the property ${property}: agent.`,
    writeFailed: (path) => `Split Explorer couldn't update the properties of ${path}. Check that its front matter is valid YAML.`,
    unsupported: 'Split Explorer could not find the file explorer methods it needs in this version of Obsidian, so it stays off and Files is unchanged.',
    coreDisabled: 'Turn on the core Files plugin to use the Agent section.',
    intro: 'Files appear in the Human section unless a note property or an Agent rule sends them to the Agent section. A folder shows in every section that has something inside it; no folders are added.',
    agentSection: 'Agent section',
    agentSectionDesc: 'Open the Agent section next to Files. Closing it turns the split off, and Files lists everything again.',
    show: 'Show',
    position: 'Agent section position',
    positionDesc: 'Where the Agent section sits. Changing it moves an open Agent section.',
    positionChoice: { below: 'Below Files', above: 'Above Files' },
    property: 'Property',
    propertyDesc: 'A note whose property is agent or human goes to that section. Moving a note sets this property, or removes it when the note’s folder already puts it there.',
    vaultRules: 'Agent rules for this vault',
    vaultRulesDesc: 'Saved in .split-explorer at the vault root, so they travel with the vault to everyone who has it, for example through Git. One pattern per line, as in .gitignore. Matching files and folders go to Agent, and everything in a matching folder follows it; a line starting with ! sends matches to Human, and the last matching line wins. Without a slash a pattern matches a name at any depth (AGENTS.md, *.prompt.md); with one it matches the path from the vault root (/00-System, Projects/*/Specs). * stays within a folder, ** crosses folders, # starts a comment. While this box is empty, no file is created.',
    vaultWriteFailed: "Split Explorer couldn't save .split-explorer at the vault root.",
    rules: 'Agent rules on this device',
    rulesDesc: 'The same patterns, kept in this device’s plugin settings. They apply after the rules for this vault, so a line here wins. Moving a folder or a file that is not a note adds or removes a line here.',
    labels: 'Section labels',
    labelsDesc: 'Show “Agent” and “Human” above the two lists. Files and folders dropped on a label, or anywhere in the other list, move to that section.',
  },
  zh: {
    section: { [AGENT]: 'Agent', [HUMAN]: 'Human' },
    moveTo: { [AGENT]: '移到 Agent 区', [HUMAN]: '移到 Human 区' },
    moveManyTo: { [AGENT]: (n) => `把 ${n} 项移到 Agent 区`, [HUMAN]: (n) => `把 ${n} 项移到 Human 区` },
    moveActive: { [AGENT]: '把当前文件移到 Agent 区', [HUMAN]: '把当前文件移到 Human 区' },
    showAgent: '显示 Agent 区',
    empty: (property) => `这里还没有内容。从 Human 列表把文件或文件夹拖到这里，或者右键选择“移到 Agent 区”，也可以给笔记加上属性 ${property}: agent。`,
    writeFailed: (path) => `Split Explorer 无法更新 ${path} 的属性，请检查它的 front matter 是否为有效的 YAML。`,
    unsupported: 'Split Explorer 在当前版本的 Obsidian 中找不到所需的文件列表方法，因此保持关闭，文件列表不受影响。',
    coreDisabled: '请先启用核心插件“文件列表”，才能使用 Agent 区。',
    intro: '文件默认显示在 Human 区；笔记属性或 Agent 规则可以把它们放进 Agent 区。文件夹在每个含有其内容的区里都会出现，不会新建任何文件夹。',
    agentSection: 'Agent 区',
    agentSectionDesc: '在文件列表旁打开 Agent 区。关闭 Agent 区即取消分区，文件列表重新显示全部文件。',
    show: '显示',
    position: 'Agent 区的位置',
    positionDesc: 'Agent 区放在哪里。修改后，已打开的 Agent 区会随之移动。',
    positionChoice: { below: '文件列表下方', above: '文件列表上方' },
    property: '属性',
    propertyDesc: '属性值为 agent 或 human 的笔记会显示在对应的区。移动笔记时会写入这个属性；如果笔记所在的文件夹本来就属于目标区，则删除该属性。',
    vaultRules: '本仓库的 Agent 规则',
    vaultRulesDesc: '保存在仓库根目录的 .split-explorer 中，随仓库一起到达每个拥有它的人，例如通过 Git。每行一个模式，写法同 .gitignore。匹配的文件和文件夹进入 Agent 区，匹配文件夹里的内容随之进入；以 ! 开头的行把匹配项送回 Human 区，多行匹配时以最后一行为准。不含斜杠的模式匹配任意层级的名称（AGENTS.md、*.prompt.md）；含斜杠的模式从仓库根目录匹配路径（/00-System、Projects/*/Specs）。* 不跨文件夹，** 可跨文件夹，# 开头为注释。此框为空时不会创建该文件。',
    vaultWriteFailed: 'Split Explorer 无法保存仓库根目录的 .split-explorer。',
    rules: '本设备的 Agent 规则',
    rulesDesc: '写法相同，保存在本设备的插件设置中，在本仓库的规则之后生效，所以这里的行优先。移动文件夹或非笔记文件时，会在这里添加或删除对应的行。',
    labels: '分区标签',
    labelsDesc: '在两个列表上方显示“Agent”和“Human”。把文件或文件夹拖到标签上，或拖到另一个列表的任意位置，即可移到该区。',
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

// Parses rule lines. A pattern without a slash matches an item's name at any depth; one
// with a slash (leading, or in the middle) matches the whole path from the vault root; a
// trailing slash limits it to folders. `!` sends matches to Human; `#` starts a comment.
function parseRules(lines) {
  const rules = [];
  for (const line of lines) {
    let text = String(line).trim();
    if (!text || text.startsWith('#')) continue;
    const negated = text.startsWith('!');
    if (negated) text = text.slice(1).trim();
    const foldersOnly = text.endsWith('/');
    text = text.replace(/\/+$/, '');
    const anchored = text.includes('/');
    text = text.replace(/^\/+/, '');
    if (!text) continue;
    rules.push({
      section: negated ? HUMAN : AGENT,
      anchored,
      foldersOnly,
      literal: anchored && !/[*?]/.test(text) ? text.toLowerCase() : null,
      regex: globToRegExp(text),
    });
  }
  return rules;
}

// The section the rules give an item at its own level, or null. The last matching rule
// wins, as in .gitignore. `skipPath` ignores literal rules that name exactly that path.
function ruleSection(rules, item, skipPath = null) {
  const skip = skipPath?.toLowerCase();
  let section = null;
  for (const rule of rules) {
    if (rule.foldersOnly && !item.folder) continue;
    if (skip !== undefined && rule.literal === skip) continue;
    if (rule.regex.test(rule.anchored ? item.path : item.name)) section = rule.section;
  }
  return section;
}

function isLiteralLineFor(line, path) {
  const [rule] = parseRules([line]);
  return rule?.literal === path.toLowerCase();
}

// The device's rule lines after moving an item to `target`: earlier lines naming exactly
// this path are dropped, and a line is added only if the vault's rules (`baseLines`), the
// other device rules and the item's folder would not already put it there.
function linesForMove(lines, item, target, parentSection, baseLines = []) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, item.path));
  const natural = ruleSection(parseRules([...baseLines, ...kept]), item) ?? parentSection;
  return natural === target ? kept : [...kept, `${target === HUMAN ? '!' : ''}/${item.path}`];
}

// The rule lines with literal paths at or under `oldPath` moved to `newPath`, or null
// when no line names that path. Name patterns and wildcards are left alone.
function renameInRules(lines, oldPath, newPath) {
  const from = oldPath.toLowerCase();
  let changed = false;
  const next = lines.map((line) => {
    if (line.trimStart().startsWith('#')) return line;
    const match = /^(\s*!?\s*)(\/?)([^*?]*?)(\/*)(\s*)$/.exec(line);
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

// The rule lines a rules file holds, without blank lines.
function ruleLinesOf(text) {
  return cleanLines(String(text ?? '').split(/\r?\n/));
}

/* ---------- Classification ---------- */

function isRoot(item) {
  return item instanceof TFolder && (typeof item.isRoot === 'function' ? item.isRoot() : item.path === '/');
}

function isNote(item) {
  return item instanceof TFile && item.extension === 'md';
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

function toSection(value) {
  if (Array.isArray(value) && value.length === 1) value = value[0];
  if (typeof value !== 'string') return null;
  const section = value.trim().toLowerCase();
  return SECTIONS.includes(section) ? section : null;
}

// Decides which section every file and folder belongs to, and which folders each section
// shows. Results are cached until the vault, the rules or a section property changes.
class Classifier {
  constructor({ readProperty, isDisplayable }) {
    this.readProperty = readProperty;     // (TFile) => the raw property value, or undefined
    this.isDisplayable = isDisplayable;   // (TFile) => whether Files shows the file at all
    this.rules = [];
    this.pending = new Map();             // item => { section, expect, timer }, until the note's property is read back
    this.properties = new WeakMap();      // note => the section its property named when last read
    this.sections = new Map();
    this.masks = new Map();
  }

  setRules(lines) {
    this.rules = parseRules(lines);
    this.invalidate();
  }

  invalidate() {
    this.sections.clear();
    this.masks.clear();
  }

  propertySection(file) {
    const section = toSection(this.readProperty(file));
    this.properties.set(file, section);
    return section;
  }

  // The section an item names for itself: a pending move, its property, then the rules.
  ownSection(item, { property = true, skipPath = null } = {}) {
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

  sectionOf(item) {
    if (!item || isRoot(item)) return HUMAN;
    let section = this.sections.get(item);
    if (!section) {
      section = this.ownSection(item) ?? this.parentSection(item);
      this.sections.set(item, section);
    }
    return section;
  }

  // Where a note would be without its own property: its own rules, then its folder.
  inheritedSection(item) {
    return this.ownSection(item, { property: false }) ?? this.parentSection(item);
  }

  // Bit 1: the folder has something for Agent; bit 2: for Human. A folder with nothing
  // to show stays in the section it belongs to, so empty folders do not disappear.
  maskOf(folder) {
    let mask = this.masks.get(folder);
    if (mask === undefined) {
      mask = 0;
      let shown = false;
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          mask |= this.maskOf(child);
          shown = true;
        } else if (this.isDisplayable(child)) {
          mask |= BIT[this.sectionOf(child)];
          shown = true;
        }
      }
      if (!shown) mask = BIT[this.sectionOf(folder)];
      this.masks.set(folder, mask);
    }
    return mask;
  }

  shows(item, section) {
    return item instanceof TFolder ? (this.maskOf(item) & BIT[section]) !== 0 : this.sectionOf(item) === section;
  }

  // The section that a reveal should go to: a file's own, or for a folder Human first.
  revealSection(item) {
    if (!(item instanceof TFolder)) return this.sectionOf(item);
    return this.shows(item, HUMAN) ? HUMAN : AGENT;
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
  getViewType() { return AGENT_VIEW; }
  getDisplayText() { return T.section[AGENT]; }
  getIcon() { return ICONS[AGENT]; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: 'split-explorer-unavailable', text: T.coreDisabled });
  }
}

/* ---------- Plugin ---------- */

class SplitExplorerPlugin extends Plugin {
  async onload() {
    setLanguage(moment?.locale());
    this.settings = sanitizeSettings(await this.loadData());
    this.classifier = new Classifier({
      readProperty: (file) => propertyValue(this.app.metadataCache.getFileCache(file)?.frontmatter, this.settings.property),
      isDisplayable: (file) => this.app.viewRegistry.isExtensionRegistered(file.extension)
        || Boolean(this.app.vault.getConfig('showUnsupportedFiles')),
    });
    this.vaultText = await this.readVaultRules();   // the text of .split-explorer, or null
    this.vaultWrite = Promise.resolve();
    this.reloadVaultRules = debounce(() => this.loadVaultRules(), 100, true);
    this.classifier.setRules(this.allRules());
    this.agentViews = new WeakSet();
    this.splitActive = false;
    this.patched = false;
    this.writes = new Map();             // note => its latest property write, so writes run in order
    this.iconicWatches = new Map();      // Agent view => { observer, repaint }
    this.unwrapIconic = null;
    this.dropContainers = new WeakSet(); // section containers that already handle drops
    this.dragSection = null;             // the section a drag started in, until it ends

    this.registerView(AGENT_VIEW, (leaf) => this.createAgentView(leaf));
    this.addSettingTab(new SplitExplorerSettingTab(this.app, this));
    this.addCommand({ id: 'show-agent-section', name: T.showAgent, callback: () => this.showAgentSection(true) });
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
    this.app.workspace.onLayoutReady(() => this.start());
  }

  onunload() {
    this.reloadVaultRules?.cancel?.();
    for (const { observer } of this.iconicWatches.values()) observer.disconnect();
    this.unwrapIconic?.();
    for (const { timer } of this.classifier.pending.values()) window.clearTimeout(timer);
    for (const view of this.explorerViews()) {
      this.undecorate(view);
      view.requestSort();
    }
  }

  async start() {
    this.registerEvents();
    if (!this.app.loadLocalStorage(SET_UP_KEY)) {
      this.app.saveLocalStorage(SET_UP_KEY, '1');
      if (this.agentLeaves().length === 0) await this.showAgentSection(false);
    }
    const view = this.explorerViews()[0];
    if (view) this.patchExplorer(Object.getPrototypeOf(view));
    this.patchRevealCommand();
    this.updateSplit(true);
    // Iconic sets up its explorer support only once the layout is ready, after this runs,
    // and may be turned on later; a cheap check picks it up whenever it appears.
    this.registerInterval(window.setInterval(() => {
      for (const agentView of this.explorerViews()) {
        if (this.agentViews.has(agentView)) this.watchIconic(agentView);
      }
    }, 2000));
  }

  registerEvents() {
    const { vault, metadataCache, workspace } = this.app;
    const invalidate = () => this.classifier.invalidate();
    // Files re-sorts itself after these; the caches only have to be fresh by then.
    this.registerEvent(vault.on('create', invalidate));
    this.registerEvent(vault.on('delete', invalidate));
    this.registerEvent(vault.on('rename', (file, oldPath) => this.onRename(file, oldPath)));
    // Obsidian leaves dotfiles out of the vault, but reports every change on disk as "raw".
    this.registerEvent(vault.on('raw', (path) => {
      if (path === VAULT_RULES_FILE) this.reloadVaultRules();
    }));
    this.registerEvent(metadataCache.on('changed', (file) => this.onMetadataChanged(file)));
    this.registerEvent(vault.on('config-changed', (key) => {
      if (key === 'showUnsupportedFiles') this.refresh();
    }));
    this.registerEvent(this.app.viewRegistry.on('extensions-updated', () => this.refresh()));
    this.registerEvent(workspace.on('layout-change', () => this.updateSplit()));
    // A view that loaded before the patch still calls the original onFileOpen; calling it
    // again through the patch drops its hold on the other section's files.
    this.registerEvent(workspace.on('file-open', (file) => {
      if (!this.splitActive) return;
      for (const view of this.explorerViews()) view.onFileOpen(file);
    }));
    this.registerEvent(workspace.on('file-menu', (menu, file, source) => {
      if (MENU_SOURCES.has(source)) this.addMenuItems(menu, [file]);
    }));
    this.registerEvent(workspace.on('files-menu', (menu, files, source) => {
      if (MENU_SOURCES.has(source)) this.addMenuItems(menu, files);
    }));
    this.registerDomEvent(document, 'dragend', () => this.endDrag(), true);
  }

  /* ----- Views and layout ----- */

  // A second core Files view that reports its own type, title and icon, and keeps its
  // expanded folders apart from the Human section's.
  createAgentView(leaf) {
    const create = this.app.viewRegistry.getViewCreatorByType(CORE_VIEW);
    if (!create) return new UnavailableView(leaf);
    const view = create(leaf);
    view.getViewType = () => AGENT_VIEW;
    view.getDisplayText = () => T.section[AGENT];
    view.icon = ICONS[AGENT];
    if (view.tree) view.tree.id = AGENT_VIEW;
    this.agentViews.add(view);
    this.patchExplorer(Object.getPrototypeOf(view));
    return view;
  }

  agentLeaves() {
    return this.app.workspace.getLeavesOfType(AGENT_VIEW);
  }

  // Every loaded explorer view, in both sections; views still deferred are skipped.
  explorerViews() {
    const { workspace } = this.app;
    return [...workspace.getLeavesOfType(CORE_VIEW), ...this.agentLeaves()]
      .map((leaf) => leaf.view)
      .filter((view) => typeof view?.getSortedFolderItems === 'function' && typeof view.requestSort === 'function');
  }

  viewSection(view) {
    if (this.agentViews.has(view)) return AGENT;
    return this.splitActive ? HUMAN : null;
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
    if (leaves.length === 0) return;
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
    const active = this.agentLeaves().length > 0;
    if (active === this.splitActive && !force) {
      for (const view of views) this.decorate(view);
      return;
    }
    this.splitActive = active;
    this.refresh();
  }

  // Re-reads everything and redraws both sections.
  refresh() {
    this.classifier.invalidate();
    const active = this.app.workspace.getActiveFile();
    for (const view of this.explorerViews()) {
      this.decorate(view);
      view.requestSort();
      view.onFileOpen(active);
    }
  }

  // Adds or removes the section label and the Agent section's empty-state hint.
  decorate(view) {
    const section = this.viewSection(view);
    const list = view.navFileContainerEl;
    const container = list?.parentElement;
    if (!container) return;
    let label = container.querySelector(':scope > .split-explorer-label');
    if (section && this.settings.labels) {
      if (!label) {
        label = this.createLabel();
        container.insertBefore(label, list);
      }
      if (label.dataset.section !== section) {
        label.dataset.section = section;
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
      hint.setText(T.empty(this.settings.property));
    } else {
      hint?.remove();
      container.removeClass('split-explorer-is-empty');
    }
    if (section === AGENT) this.watchIconic(view);
    if (section) this.watchDrops(view);
  }

  undecorate(view) {
    const container = view.navFileContainerEl?.parentElement;
    if (!container) return;
    container.querySelector(':scope > .split-explorer-label')?.remove();
    container.querySelector(':scope > .split-explorer-empty')?.remove();
    container.removeClass('split-explorer-is-empty', 'split-explorer-drop-target');
  }

  // A label is also a drop target: files and folders dropped on it move to its section.
  createLabel() {
    const label = createDiv({ cls: 'split-explorer-label' });
    const dragged = () => this.draggedItems();
    label.addEventListener('dragover', (event) => {
      if (dragged().length === 0) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      label.addClass('is-drop-target');
    });
    label.addEventListener('dragleave', () => label.removeClass('is-drop-target'));
    label.addEventListener('drop', (event) => {
      label.removeClass('is-drop-target');
      const items = dragged();
      if (items.length === 0 || !label.dataset.section) return;
      event.preventDefault();
      this.moveItems(items, label.dataset.section);
    });
    return label;
  }

  // What Obsidian is dragging: a file, a folder or a selection of them.
  draggedItems() {
    const draggable = this.app.dragManager?.draggable;
    if (draggable?.type === 'file' || draggable?.type === 'folder') return draggable.file ? [draggable.file] : [];
    if (draggable?.type === 'files') return draggable.files ?? [];
    return [];
  }

  // Dragging items from one list into the other changes their section, wherever they are
  // dropped, instead of moving them into a folder. Drags within a list, and drags that
  // start anywhere else, are left to Obsidian.
  watchDrops(view) {
    const container = this.containerOf(view);
    if (!container || this.dropContainers.has(container)) return;
    this.dropContainers.add(container);
    const target = () => this.viewSection(view);
    const accepts = () => Boolean(this.splitActive && this.dragSection && target()
      && this.dragSection !== target() && this.draggedItems().length > 0);
    this.registerDomEvent(container, 'dragstart', () => {
      this.dragSection = target();
    });
    // Capturing runs before Obsidian's own handlers on the rows and the list.
    this.registerDomEvent(container, 'dragover', (event) => {
      if (!accepts()) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      container.addClass('split-explorer-drop-target');
    }, true);
    this.registerDomEvent(container, 'dragleave', (event) => {
      if (!container.contains(event.relatedTarget)) container.removeClass('split-explorer-drop-target');
    }, true);
    this.registerDomEvent(container, 'drop', (event) => {
      if (!accepts()) return;
      event.preventDefault();
      event.stopPropagation();
      const items = this.draggedItems(), section = target();
      this.endDrag();
      this.moveItems(items, section);
    }, true);
  }

  endDrag() {
    this.dragSection = null;
    for (const view of this.explorerViews()) this.containerOf(view)?.removeClass('split-explorer-drop-target');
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
    const plugin = this;
    const outside = (view, item) => {
      const section = plugin.viewSection(view);
      return Boolean(section && item && !plugin.classifier.shows(item, section));
    };

    this.register(wrapMethod(proto, 'getSortedFolderItems', (original) => function (folder) {
      const items = original.call(this, folder);
      const section = plugin.viewSection(this);
      if (!section) return items;
      const shown = items.filter((item) => plugin.classifier.shows(item.file, section));
      if (section === AGENT && isRoot(folder)) {
        plugin.containerOf(this)?.toggleClass('split-explorer-is-empty', shown.length === 0);
      }
      return shown;
    }));
    // The other section's files are neither highlighted nor revealed here. A view that
    // loaded before this patch still calls the original onFileOpen from its event
    // handler, so revealActiveFile checks again.
    this.register(wrapMethod(proto, 'onFileOpen', (original) => function (file) {
      return original.call(this, outside(this, file) ? null : file);
    }));
    this.register(wrapMethod(proto, 'revealActiveFile', (original) => function () {
      if (outside(this, this.activeDom?.file)) return undefined;
      return original.call(this);
    }));
    this.register(wrapMethod(proto, 'revealInFolder', (original) => function (file) {
      if (outside(this, file)) return undefined;
      return original.call(this, file);
    }));
    // A note or folder created from a section stays in that section.
    this.register(wrapMethod(proto, 'afterCreate', (original) => function (file, newLeaf) {
      const section = plugin.viewSection(this);
      if (section && file) plugin.assignCreated(file, section);
      return original.call(this, file, newLeaf);
    }));
  }

  // "Reveal file in navigation", breadcrumbs and bookmarks go through the core plugin,
  // which knows only the first Files view; Agent items are revealed in the Agent section.
  patchRevealCommand() {
    const instance = this.app.internalPlugins?.plugins?.[CORE_VIEW]?.instance;
    if (typeof instance?.revealInFolder !== 'function') return;
    const plugin = this;
    this.register(wrapMethod(instance, 'revealInFolder', (original) => async function (file) {
      if (plugin.splitActive && file && plugin.classifier.revealSection(file) === AGENT) {
        const leaf = plugin.agentLeaves()[0];
        if (leaf) {
          await plugin.app.workspace.revealLeaf(leaf);
          plugin.app.workspace.setActiveLeaf(leaf, { focus: true });
          leaf.view.revealInFolder?.(file);
          return;
        }
      }
      return original.call(this, file);
    }));
  }

  containerOf(view) {
    return view.navFileContainerEl?.parentElement ?? null;
  }

  /* ----- Moving between sections ----- */

  addMenuItems(menu, files) {
    if (!this.splitActive) return;
    const items = files.filter((item) => item && !isRoot(item));
    for (const section of SECTIONS) {
      const movable = items.filter((item) => this.classifier.sectionOf(item) !== section);
      if (movable.length === 0) continue;
      menu.addItem((menuItem) => menuItem
        .setSection('action')
        .setTitle(items.length === 1 ? T.moveTo[section] : T.moveManyTo[section](movable.length))
        .setIcon(ICONS[section])
        .onClick(() => this.moveItems(movable, section)));
    }
  }

  // Notes move by their property; folders and other files by a rule line.
  async moveItems(items, section) {
    const writes = [];
    let rulesChanged = false;
    for (const item of items) {
      if (isNote(item)) writes.push(this.moveNote(item, section));
      else rulesChanged = this.moveByRule(item, section) || rulesChanged;
    }
    if (rulesChanged) this.rulesChanged();
    else this.refresh();
    await Promise.all(writes);
  }

  moveByRule(item, section) {
    const next = linesForMove(this.settings.rules, describe(item), section, this.classifier.parentSection(item),
      ruleLinesOf(this.vaultText));
    if (next.length === this.settings.rules.length && next.every((line, index) => line === this.settings.rules[index])) return false;
    this.settings.rules = next;
    return true;
  }

  // Sets the property, or removes it when the note's folder or rules already put it in
  // `section`. Until the new property is read back, the note is shown in `section` anyway.
  // Writes to one note run in order, so a quick move back cannot be overtaken.
  moveNote(file, section) {
    const expect = this.classifier.inheritedSection(file) === section ? null : section;
    if (!this.classifier.pending.has(file) && this.classifier.propertySection(file) === expect) return Promise.resolve();
    this.setPending(file, section, expect);
    const property = this.settings.property.toLowerCase();
    const write = (this.writes.get(file) ?? Promise.resolve())
      .then(() => this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        const key = Object.keys(frontmatter).find((name) => name.toLowerCase() === property);
        if (expect) frontmatter[key ?? this.settings.property] = expect;
        else if (key !== undefined) delete frontmatter[key];
      }))
      .catch((error) => {
        console.error('Split Explorer: could not update properties', error);
        new Notice(T.writeFailed(file.path));
        this.clearPending(file);
        this.refresh();
      })
      .finally(() => {
        if (this.writes.get(file) === write) this.writes.delete(file);
      });
    this.writes.set(file, write);
    return write;
  }

  setPending(file, section, expect) {
    this.clearPending(file);
    const timer = window.setTimeout(() => {
      if (this.classifier.pending.get(file)?.timer !== timer) return;
      this.classifier.pending.delete(file);
      this.refresh();
    }, PENDING_TIMEOUT);
    this.classifier.pending.set(file, { section, expect, timer });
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
    this.classifier.invalidate();
    if (this.classifier.sectionOf(file) === section) return;
    if (isNote(file)) this.moveNote(file, section);
    else if (this.moveByRule(file, section)) this.rulesChanged();
  }

  onMetadataChanged(file) {
    if (!isNote(file)) return;
    const known = this.classifier.properties.has(file);
    const before = this.classifier.properties.get(file);
    const after = this.classifier.propertySection(file);
    const pending = this.classifier.pending.get(file);
    if (pending && pending.expect === after) this.clearPending(file);
    if (known && before === after) return;
    this.refresh();
  }

  // Rule lines, the device's and the vault's, follow renames made in Obsidian. Pending moves
  // need nothing: they are keyed by the file object, which keeps its identity through a rename.
  onRename(file, oldPath) {
    const next = renameInRules(this.settings.rules, oldPath, file.path);
    if (next) {
      this.settings.rules = next;
      this.saveData(this.settings);
    }
    const text = this.vaultText === null ? null : renameInRuleText(this.vaultText, oldPath, file.path);
    if (text !== null) this.writeVaultRules(text);
    if (next) this.classifier.setRules(this.allRules());
    this.classifier.invalidate();
  }

  /* ----- The vault's rules ----- */

  // The vault's rules come first, so a device's own lines win where both match.
  allRules() {
    return [...ruleLinesOf(this.vaultText), ...this.settings.rules];
  }

  async readVaultRules() {
    const { adapter } = this.app.vault;
    try {
      if (!(await adapter.exists(VAULT_RULES_FILE))) return null;
      if ((await adapter.stat(VAULT_RULES_FILE))?.type !== 'file') return null;
      return await adapter.read(VAULT_RULES_FILE);
    } catch (error) {
      console.error('Split Explorer: could not read .split-explorer', error);
      return this.vaultText ?? null;
    }
  }

  // After the file changes on disk, for example with a Git pull.
  async loadVaultRules() {
    const text = await this.readVaultRules();
    if (text === this.vaultText) return;
    this.vaultText = text;
    this.classifier.setRules(this.allRules());
    this.refresh();
  }

  // Writes run in order; the "raw" event each one causes reads back the same text.
  writeVaultRules(text) {
    this.vaultText = text;
    this.classifier.setRules(this.allRules());
    this.vaultWrite = this.vaultWrite
      .then(() => this.app.vault.adapter.write(VAULT_RULES_FILE, text))
      .catch((error) => {
        console.error('Split Explorer: could not write .split-explorer', error);
        new Notice(T.vaultWriteFailed);
      });
    return this.vaultWrite;
  }

  // From the settings: an empty box does not create the file.
  async updateVaultRules(value) {
    if (this.vaultText === null && !value.trim()) return;
    const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
    if (text === this.vaultText) return;
    await this.writeVaultRules(text);
    this.refresh();
  }

  /* ----- Settings ----- */

  rulesChanged() {
    this.classifier.setRules(this.allRules());
    this.saveData(this.settings);
    this.refresh();
  }

  async updateSettings(change) {
    Object.assign(this.settings, change);
    this.settings = sanitizeSettings(this.settings);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    await this.saveData(this.settings);
    this.refresh();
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
      console.error('Split Explorer: could not draw Iconic icons', error);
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

class SplitExplorerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    containerEl.createEl('p', { cls: 'setting-item-description', text: T.intro });

    new Setting(containerEl)
      .setName(T.agentSection)
      .setDesc(T.agentSectionDesc)
      .addButton((button) => button.setButtonText(T.show).onClick(() => plugin.showAgentSection(true)));

    new Setting(containerEl)
      .setName(T.position)
      .setDesc(T.positionDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(T.positionChoice)
        .setValue(plugin.settings.position)
        .onChange(async (value) => {
          await plugin.updateSettings({ position: value });
          await plugin.placeAgentSection();
        }));

    new Setting(containerEl)
      .setName(T.property)
      .setDesc(T.propertyDesc)
      .addText((text) => text
        .setPlaceholder(DEFAULTS.property)
        .setValue(plugin.settings.property)
        .onChange(debounce((value) => plugin.updateSettings({ property: value.trim() || DEFAULTS.property }), 500, true)));

    new Setting(containerEl)
      .setName(T.vaultRules)
      .setDesc(T.vaultRulesDesc)
      .setClass('split-explorer-rules')
      .addTextArea((area) => {
        area.setValue(plugin.vaultText ?? '')
          .onChange(debounce((value) => plugin.updateVaultRules(value), 500, true));
        area.inputEl.rows = 8;
        area.inputEl.spellcheck = false;
      });

    new Setting(containerEl)
      .setName(T.rules)
      .setDesc(T.rulesDesc)
      .setClass('split-explorer-rules')
      .addTextArea((area) => {
        area.setValue(plugin.settings.rules.join('\n'))
          .onChange(debounce((value) => plugin.updateSettings({ rules: cleanLines(value.split('\n')) }), 500, true));
        area.inputEl.rows = 8;
        area.inputEl.spellcheck = false;
      });

    new Setting(containerEl)
      .setName(T.labels)
      .setDesc(T.labelsDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.labels).onChange((value) => plugin.updateSettings({ labels: value })));
  }
}

module.exports = SplitExplorerPlugin;
