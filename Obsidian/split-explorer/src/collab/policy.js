'use strict';

const { Notice, TFile, TFolder, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { loginFromEmail } = require('../../../orbit-core/runtime/login');
const { rootNames, teamConfigPath } = require('../../../orbit-core/collab/vault-paths');
const { YIELD_MS, yieldToFrame } = require('../../../orbit-core/split-explorer/constants');
const { inside } = require('../../../orbit-core/split-explorer/disk-move');
const { isRoot } = require('../../../orbit-core/split-explorer/classifier');
const { errorInfo, safeVaultPath } = require('../../../orbit-core/split-explorer/settings-core');
const { getT } = require('../../../orbit-core/split-explorer/strings-core');
const {
  ACCESS_NOTICE_MS,
  IDENTITY_PLUGIN,
  MEMBER_MARKER,
  PROJECTS_PLUGIN,
  PROTECTION_FILE,
  SYNC_PLUGIN,
  TEAM_CONFIG,
  TEAM_CONFIG_RELOAD_MS,
} = require('./constants');
const { switcherExamples, teamSharing } = require('./settings');

const OBSIDIAN_MENU_OPERATIONS = Object.freeze([
  Object.freeze({ section: 'danger', icon: 'lucide-trash-2', op: 'delete' }),
  Object.freeze({ section: 'danger', icon: 'lucide-edit-3', op: 'rename' }),
  Object.freeze({ section: 'action', icon: 'lucide-folder-tree', op: 'move' }),
  Object.freeze({ section: 'action', icon: 'lucide-files', op: 'copy' }),
  Object.freeze({ section: 'action-primary', icon: 'lucide-folder-plus', op: 'move' }),
]);

function inProtection(path, protection, login = null) {
  if (!protection || typeof path !== 'string') return false;
  const clean = path.replace(/^\/+|\/+$/g, '');
  if (!clean) return false;
  const { protectedFor } = require('../../../orbit-core/collab/access');
  return protectedFor(protection, login || '', clean);
}

function parseProtection(data) {
  if (!data || typeof data !== 'object' || data.schema !== 1 || !Array.isArray(data.paths)) return null;
  const strings = (list) => (Array.isArray(list) ? list.filter((entry) => typeof entry === 'string' && entry.trim()).map((entry) => entry.trim()) : []);
  return { paths: strings(data.paths), allow: strings(data.allow) };
}

function memberLoginFromFolderName(name) {
  const match = /\(\s*@([^)\s/]+)\s*\)/.exec(String(name ?? ''));
  return match ? match[1].toLowerCase() : null;
}

function normalLogin(value) {
  return typeof value === 'string' && value.trim() ? value.trim().replace(/^@/, '').toLowerCase() : null;
}

function markerLogin(text) {
  try {
    return normalLogin(JSON.parse(text)?.login);
  } catch {
    return null;
  }
}

function gitConfigUserEmail(configText) {
  if (typeof configText !== 'string' || !configText) return null;
  let inUser = false;
  let email = null;
  for (const rawLine of configText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sec = /^\[([^\]]+)\]/.exec(line);
    if (sec) {
      inUser = sec[1].trim().toLowerCase() === 'user';
      continue;
    }
    if (!inUser) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    if (line.slice(0, eq).trim().toLowerCase() !== 'email') continue;
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"') && value.includes('"', 1)) {
      value = value.slice(1, value.indexOf('"', 1));
    } else if (value.startsWith("'") && value.includes("'", 1)) {
      value = value.slice(1, value.indexOf("'", 1));
    } else {
      value = value.replace(/\s+[#;].*$/, '').trim();
    }
    if (value) email = value;
  }
  return email;
}

function menuItemIcon(menuItem) {
  const svg = menuItem?.iconEl?.querySelector?.('svg');
  const names = svg?.classList ? [...svg.classList] : String(svg?.getAttribute?.('class') ?? '').split(/\s+/);
  return names.find((name) => name.startsWith('lucide-')) ?? null;
}

function obsidianMenuOperation(menuItem) {
  const icon = menuItemIcon(menuItem);
  const known = OBSIDIAN_MENU_OPERATIONS.find((entry) => entry.section === menuItem?.section && entry.icon === icon);
  if (known) return known.op;
  return menuItem?.section === 'danger' ? 'delete' : null;
}

class PolicyController {
  constructor(plugin, { onLoginResolved = null, report = null } = {}) {
    this.plugin = plugin;
    this.onLoginResolved = onLoginResolved;
    this.reportTo = report;
    this.maintainers = [];
    this.maintainersExplicit = false;
    this.protection = null;
    this.login = null;
    this.loginPromise = null;
    this.teamConfigReady = Promise.resolve();
    this.configTimer = null;
    this.memberShownLogin = new WeakMap();
    this.memberGeneration = 0;
    this.ownFolders = new Map();
    this.memberMarkers = new Map();
    this.accessNotices = new Map();
    this.owners = undefined;
    this.ownerTips = new Map();
  }

  get app() {
    return this.plugin.app;
  }

  report(level, event, ms, data) {
    this.reportTo?.(level, event, ms, data);
  }

  dispose() {
    clearTimeout(this.configTimer);
    this.configTimer = null;
  }

  identityApi() {
    const cap = orbitOf(this.app).capability('identity');
    if (cap) return cap;
    const enabled = this.app?.plugins?.enabledPlugins;
    if (enabled && typeof enabled.has === 'function' && !enabled.has(IDENTITY_PLUGIN)) return null;
    return (this.app?.plugins?.getPlugin?.(IDENTITY_PLUGIN) ?? this.app?.plugins?.plugins?.[IDENTITY_PLUGIN])?.api ?? null;
  }

  identityPlugin() {
    const enabled = this.app?.plugins?.enabledPlugins;
    if (enabled && typeof enabled.has === 'function' && !enabled.has(IDENTITY_PLUGIN)) return null;
    return this.app?.plugins?.getPlugin?.(IDENTITY_PLUGIN) ?? this.app?.plugins?.plugins?.[IDENTITY_PLUGIN] ?? null;
  }

  syncPlugin() {
    return this.app?.plugins?.getPlugin?.(SYNC_PLUGIN) ?? this.app?.plugins?.plugins?.[SYNC_PLUGIN] ?? null;
  }

  syncApi() {
    return this.syncPlugin()?.api ?? null;
  }

  projectsApi() {
    return orbitOf(this.app).capability('projects')
      ?? (this.app?.plugins?.getPlugin?.(PROJECTS_PLUGIN) ?? this.app?.plugins?.plugins?.[PROJECTS_PLUGIN])?.api
      ?? null;
  }

  providers() {
    return [this.identityApi(), this.syncApi()];
  }

  identityActor() {
    const source = this.identityApi() ?? this.identityPlugin();
    if (!source) return undefined;
    try {
      return normalLogin(source.getActor?.());
    } catch {
      return null;
    }
  }

  actorLogin() {
    const actor = this.identityActor();
    return actor === undefined ? this.login : actor;
  }

  identityLanguage() {
    let language = null;
    try {
      language = this.identityApi()?.preferences?.()?.language ?? null;
    } catch {
      language = null;
    }
    if (typeof language !== 'string' || !language) language = this.identityPlugin()?.settings?.language ?? null;
    return typeof language === 'string' && language ? language : null;
  }

  async loginFromGitConfig() {
    try {
      const adapter = this.app?.vault?.adapter;
      if (!adapter || typeof adapter.read !== 'function') return null;
      if (typeof adapter.exists === 'function' && !(await adapter.exists('.git/config'))) return null;
      const raw = await adapter.read('.git/config');
      return loginFromEmail(gitConfigUserEmail(raw));
    } catch {
      return null;
    }
  }

  async refreshLogin() {
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = (async () => {
      const actor = this.identityActor();
      const login = actor === undefined ? normalLogin(await this.loginFromGitConfig()) : actor;
      this.login = login;
      this.plugin.login = login;
      await this.onLoginResolved?.(login);
      return login;
    })().finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  configPath(fileName) {
    return teamConfigPath(rootNames(this.app), fileName);
  }

  loadConfigs() {
    this.teamConfigReady = this.loadTeamConfig();
    void this.loadProtection();
    return this.teamConfigReady;
  }

  onRawPath(path) {
    if (path.endsWith(`/${MEMBER_MARKER}`)) this.memberMarkers.delete(path);
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (name !== TEAM_CONFIG[1] && name !== PROTECTION_FILE) return;
    if (path !== this.configPath(name)) return;
    clearTimeout(this.configTimer);
    this.configTimer = setTimeout(() => {
      this.configTimer = null;
      this.forgetOwners();
      this.loadConfigs();
    }, TEAM_CONFIG_RELOAD_MS);
  }

  async loadTeamConfig() {
    this.maintainersExplicit = false;
    const adapter = this.app?.vault?.adapter;
    if (adapter && typeof adapter.read === 'function') {
      const candidates = [this.configPath(TEAM_CONFIG[1])];
      for (const root of ['Tools', 'tools']) {
        const alt = `${root}/${TEAM_CONFIG[0]}/${TEAM_CONFIG[1]}`;
        if (!candidates.includes(alt)) candidates.push(alt);
      }
      for (const path of candidates) {
        try {
          if (typeof adapter.exists === 'function' && !(await adapter.exists(path))) continue;
          const parsed = JSON.parse(await adapter.read(path));
          if (Array.isArray(parsed?.maintainers)) {
            this.maintainers = parsed.maintainers.map(normalLogin).filter(Boolean);
            this.maintainersExplicit = true;
            return;
          }
        } catch (error) {
          this.report('warn', 'maintainers.read', undefined, { path, error: errorInfo(error) });
        }
        break;
      }
    }
    const team = this.teamSettings();
    this.maintainers = team?.maintainers?.length ? [...team.maintainers] : [];
  }

  async loadProtection() {
    try {
      const { adapter } = this.app.vault;
      const path = this.configPath(PROTECTION_FILE);
      if (await adapter.exists(path)) {
        this.protection = parseProtection(JSON.parse(await adapter.read(path)));
        return;
      }
    } catch (error) {
      this.report('warn', 'protection.read', undefined, { error: errorInfo(error) });
    }
    this.protection = null;
  }

  configuredMaintainers() {
    if (this.maintainers.length) return this.maintainers;
    if (!this.maintainersExplicit) {
      const team = this.teamSettings();
      if (team?.maintainers?.length) return team.maintainers;
    }
    return [];
  }

  isMaintainer() {
    const login = this.actorLogin();
    if (!login) return !this.identityApi() && !this.identityPlugin() && !this.syncPlugin();
    return this.configuredMaintainers().includes(login);
  }

  teamSettings() {
    return teamSharing(this.syncApi()?.teamSettings?.('orbit-split-explorer'));
  }

  policyState() {
    const team = this.teamSettings();
    const shared = new Set(team?.shared ?? []);
    const locked = Boolean(team && !team.editable);
    const maintainers = !this.maintainersExplicit && team?.maintainers?.length ? team.maintainers : this.configuredMaintainers();
    return { team, shared, locked, maintainers };
  }

  markSetting(setting, policy, ...keys) {
    if (!policy?.team || !keys.some((key) => policy.shared.has(key))) return setting;
    const t = getT();
    const badge = setting.nameEl?.createSpan?.({ cls: 'flair split-explorer-team-badge', text: t.team });
    if (badge) setTooltip?.(badge, t.teamTip);
    if (policy.locked) setting.setDisabled?.(true);
    return setting;
  }

  renderStatusNote(card, policy) {
    if (!policy?.team) return;
    const t = getT();
    const note = card.createEl?.('p', { cls: 'split-explorer-team-note' });
    if (!note) return;
    const who = policy.maintainers.join(', ');
    note.setText(policy.locked ? t.teamIntro(who) : t.teamMaintainer);
  }

  renderLanguageSetting(footer, Setting, markShared) {
    const language = this.identityLanguage();
    if (!language) return false;
    const t = getT();
    const code = /^zh/i.test(language) ? 'zh' : 'en';
    const setting = new Setting(footer)
      .setName(t.language)
      .setDesc(t.languageSuite(t.languageChoice?.[code] ?? language))
      .addDropdown((dropdown) => dropdown.addOptions(t.languageChoice).setValue(code));
    setting.setDisabled(true);
    markShared(setting, 'language');
    return true;
  }

  renderHistoryActor(add, deferSave) {
    const t = getT();
    const { plugin } = this;
    const login = this.actorLogin();
    if (login) {
      add((s) => s.setName(t.author).setDesc(t.authorIdentity(login)));
      return;
    }
    add((s) => s
      .setName(t.author)
      .setDesc(t.authorDesc(plugin.deviceId))
      .addText((text) => text
        .setValue(plugin.settings.author)
        .onChange((value) => {
          plugin.settings.author = value.trim().slice(0, 100);
          deferSave();
        })));
  }

  switcherExamples() {
    return switcherExamples(getT());
  }

  renderSwitchExtras(add, markShared, deferSave) {
    const t = getT();
    const { plugin } = this;
    add((s) => {
      markShared(s, 'memberRoot');
      return s
        .setName(t.memberRoot)
        .setDesc(t.memberRootDesc)
        .addText((text) => text
          .setValue(plugin.settings.memberRoot)
          .onChange((value) => {
            if (!this.setMemberRoot(value)) return;
            deferSave();
          }));
    });
  }

  setMemberRoot(value) {
    const root = String(value ?? '').trim().replace(/^\/+|\/+$/g, '');
    if (root && !(safeVaultPath(root) && !root.includes('/'))) return false;
    if (root === this.plugin.settings.memberRoot) return false;
    this.plugin.settings.memberRoot = root;
    this.memberShownLogin = new WeakMap();
    void this.showMemberFolders().catch((error) => this.report('warn', 'member.folders', undefined, { error: errorInfo(error) }));
    return true;
  }

  protects(path) {
    if (!path || this.isMaintainer()) return false;
    return inProtection(path, this.protection, this.actorLogin());
  }

  mayWriteRules() {
    if (this.protects('.split-explorer')) return false;
    return !this.policyState().locked;
  }

  allowRootTarget() {
    return this.isMaintainer();
  }

  topText() {
    const who = this.configuredMaintainers().join(', ');
    return getT().topOnly(who);
  }

  protectedText() {
    const who = this.configuredMaintainers().join(', ');
    return getT().protectedOnly(who);
  }

  accessRefusal(action, from, to = null, { quiet = false } = {}) {
    const access = this.identityApi()?.access;
    if (typeof access?.can !== 'function') return null;
    const path = typeof from === 'string' ? from : from?.path ?? '';
    const target = typeof to === 'string' ? to : to?.path ?? null;
    if (!path && !target) return null;
    let verdict = null;
    try {
      verdict = access.can(action, path || target, target && path ? { to: target } : {});
    } catch (error) {
      this.report('warn', 'access.can', undefined, { action, path: path || target, error: errorInfo(error) });
      return null;
    }
    if (!verdict || typeof verdict !== 'object') return null;
    if (typeof verdict.then === 'function') {
      verdict.then(null, () => {});
      return null;
    }
    if (verdict.ok || verdict.reason === 'unknown' || verdict.reason === 'loading') return null;
    if (verdict.reason === 'protected') return { kind: 'protected' };
    const owners = Array.isArray(verdict.owners) && verdict.owners.length ? verdict.owners : this.configuredMaintainers();
    const who = owners.join(', ');
    if (verdict.enforced) return { kind: 'access', who, enforced: true };
    if (!quiet) this.remindAccess(path || target, who);
    return null;
  }

  remindAccess(path, who) {
    const now = Date.now();
    const prev = this.accessNotices.get(path) ?? 0;
    if (now - prev < ACCESS_NOTICE_MS) return;
    this.accessNotices.set(path, now);
    new Notice(getT().accessNotice(who));
  }

  mayChange(op, from = null, to = null, options = {}) {
    const fromPath = typeof from === 'string' ? from : from?.path ?? '';
    const toPath = typeof to === 'string' ? to : to?.path ?? '';
    if (fromPath && !fromPath.includes('/') && from instanceof TFolder && !this.isMaintainer()) {
      return { kind: 'top' };
    }
    if ((fromPath && this.protects(fromPath)) || (toPath && this.protects(toPath))) {
      return { kind: 'protected' };
    }
    if (op === 'create' && toPath === '' && !this.isMaintainer()) {
      return { kind: 'top' };
    }
    const action = op === 'drop' || op === 'archive' ? 'move' : op;
    return this.accessRefusal(action, fromPath, toPath || null, options);
  }

  refusalOf(op, items, toOf = () => null, options = {}) {
    for (const item of items) {
      const refusal = this.mayChange(op, item, toOf(item), options);
      if (refusal) return refusal;
    }
    return null;
  }

  copyRefusal(items, options = {}) {
    for (const item of items) {
      const parent = item?.parent && !isRoot(item.parent) ? item.parent.path : '';
      const refusal = this.mayChange('create', null, parent, options);
      if (refusal) return refusal;
    }
    return null;
  }

  moveRefusal(items, target, archive = false, options = {}) {
    const base = !target
      ? ''
      : typeof target === 'string'
        ? (target === '/' ? '' : target)
        : isRoot(target)
          ? ''
          : (target.path ?? '');
    if (!base && !this.isMaintainer() && !archive) return { kind: 'top' };
    const archiveRoot = archive
      ? (typeof archive === 'string' ? archive : (this.plugin.archivePath?.() || this.plugin.settings?.archive || ''))
      : '';
    return this.refusalOf(archive ? 'archive' : 'drop', items, (item) => {
      if (archiveRoot && !inside(item.path, archiveRoot)) return `${archiveRoot}/${item.path}`;
      return base ? `${base}/${item.name}` : item.name;
    }, options);
  }

  refusalText(reason) {
    if (!reason) return '';
    if (reason === 'top' || reason?.kind === 'top') return this.topText();
    if (reason === 'protected' || reason?.kind === 'protected') return this.protectedText();
    if (reason?.kind === 'access') return getT().accessOnly(reason.who || this.configuredMaintainers().join(', '));
    if (typeof reason === 'string' && reason.startsWith('access:')) {
      const who = reason.slice('access:'.length).split(',').map((s) => s.trim()).filter(Boolean).join(', ');
      return getT().accessOnly(who || this.configuredMaintainers().join(', '));
    }
    return String(reason);
  }

  noticeRefusal(reason) {
    const text = this.refusalText(reason);
    if (text) new Notice(text);
  }

  memberMarkerFile(folder) {
    const file = this.app.vault?.getAbstractFileByPath?.(`${folder.path}/${MEMBER_MARKER}`);
    return file instanceof TFile ? file : null;
  }

  cachedMarkerOwner(folder) {
    const file = this.memberMarkerFile(folder);
    if (!file) return null;
    const cached = this.memberMarkers.get(file.path);
    return cached && cached.mtime === (file.stat?.mtime ?? 0) ? cached.login : null;
  }

  async memberMarkerOwner(folder) {
    const file = this.memberMarkerFile(folder);
    if (!file) return null;
    const mtime = file.stat?.mtime ?? 0;
    const cached = this.memberMarkers.get(file.path);
    if (cached && cached.mtime === mtime) return cached.login;
    let text = '';
    try {
      text = typeof this.app.vault.cachedRead === 'function'
        ? await this.app.vault.cachedRead(file)
        : await this.app.vault.adapter.read(file.path);
    } catch {
      text = '';
    }
    const login = markerLogin(text);
    this.memberMarkers.set(file.path, { mtime, login });
    return login;
  }

  memberRootFolder() {
    const rootName = this.plugin.settings.memberRoot;
    if (!rootName) return null;
    const exact = this.app.vault?.getAbstractFileByPath?.(rootName);
    if (exact instanceof TFolder) return exact;
    const lower = rootName.toLowerCase();
    return (this.app.vault?.getRoot?.()?.children ?? []).find((child) => child instanceof TFolder && child.name.toLowerCase() === lower) ?? null;
  }

  async memberFolders(root, cancelled) {
    const owned = new Map();
    let sliceStart = performance.now();
    const queue = [root];
    while (queue.length) {
      const folder = queue.shift();
      for (const child of folder.children ?? []) {
        if (!(child instanceof TFolder)) continue;
        const owner = (await this.memberMarkerOwner(child)) ?? memberLoginFromFolderName(child.name);
        if (owner) {
          if (!owned.has(owner)) owned.set(owner, []);
          owned.get(owner).push(child);
        } else {
          queue.push(child);
        }
        if (performance.now() - sliceStart >= YIELD_MS) {
          await yieldToFrame();
          sliceStart = performance.now();
        }
        if (cancelled()) return null;
      }
    }
    return owned;
  }

  fallbackFolder() {
    const login = this.actorLogin();
    const root = login ? this.memberRootFolder() : null;
    if (!root) return null;
    for (const path of this.ownFolders.get(login) ?? []) {
      const folder = this.app.vault?.getAbstractFileByPath?.(path);
      if (folder instanceof TFolder) return folder;
    }
    const queue = [root];
    while (queue.length) {
      const folder = queue.shift();
      for (const child of folder.children ?? []) {
        if (!(child instanceof TFolder)) continue;
        const owner = this.cachedMarkerOwner(child) ?? memberLoginFromFolderName(child.name);
        if (owner === login) return child;
        if (!owner) queue.push(child);
      }
    }
    return null;
  }

  async showMemberFolders() {
    const { plugin } = this;
    const login = this.actorLogin();
    const root = login && !plugin.unloading ? this.memberRootFolder() : null;
    if (!root) return;
    const generation = ++this.memberGeneration;
    const owned = await this.memberFolders(root, () => generation !== this.memberGeneration || plugin.unloading);
    if (!owned) return;
    const own = [...(owned.get(login) ?? [])].sort((a, b) => a.path.localeCompare(b.path));
    this.ownFolders.set(login, own.map((folder) => folder.path));
    if (!plugin.splitActive || !plugin.isPanes()) return;
    for (const view of plugin.explorerViews()) {
      if (plugin.paneOf(view) === 'agent') continue;
      const scope = plugin.scopeFolder(view);
      if (!scope || scope.path.toLowerCase() !== root.path.toLowerCase()) continue;
      if (this.memberShownLogin.get(view) === login) continue;
      const fileItems = view.fileItems && typeof view.fileItems === 'object' ? view.fileItems : {};
      const rootItem = fileItems[scope.path];
      if (rootItem?.collapsed) rootItem.setCollapsed?.(false);
      for (const [owner, folders] of owned) {
        if (owner === login) continue;
        for (const folder of folders) fileItems[folder.path]?.setCollapsed?.(true);
      }
      for (const folder of own) {
        for (let level = folder; level && level !== scope && !isRoot(level); level = level.parent) {
          fileItems[level.path]?.setCollapsed?.(false);
        }
      }
      this.memberShownLogin.set(view, login);
    }
  }

  onScopeChanged(view) {
    if (view) this.memberShownLogin.delete(view);
  }

  handles(logins) {
    const sep = getT().ownersSeparator === '；' ? '、' : ', ';
    return logins.map((login) => `@${String(login).replace(/^@/, '')}`).join(sep);
  }

  ownerRules() {
    if (this.owners !== undefined) return this.owners;
    this.owners = null;
    try {
      const rules = this.identityApi()?.access?.rules?.();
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
      this.owners = null;
      this.report('warn', 'access.rules', undefined, { error: errorInfo(error) });
    }
    return this.owners;
  }

  ownerTip(folderPath) {
    const key = String(folderPath).replace(/\/$/, '').toLowerCase();
    if (this.ownerTips.has(key)) return this.ownerTips.get(key);
    let tip = '';
    try {
      const api = this.identityApi()?.access;
      const rule = typeof api?.effective === 'function' ? api.effective(folderPath) : null;
      if (rule) {
        const t = getT();
        const rules = this.ownerRules();
        const duty = typeof rule.duty === 'string' ? rule.duty.trim().slice(0, 200) : '';
        if (rules) {
          const named = new Set();
          const groups = [];
          for (const source of [...(rule.sources?.owners ?? [])].reverse()) {
            const srcPath = String(source).replace(/\/$/, '');
            const logins = (rules.get(srcPath.toLowerCase())?.owners ?? []).filter((login) => !named.has(login));
            for (const login of logins) named.add(login);
            if (logins.length) {
              const who = this.handles(logins);
              groups.push(srcPath.toLowerCase() === key ? who : t.ownersFrom(who, srcPath));
            }
          }
          if (groups.length || duty) tip = t.ownersTip(groups.join(t.ownersSeparator), duty);
        } else {
          const owners = Array.isArray(rule.owners) ? rule.owners.filter((login) => typeof login === 'string' && login) : [];
          const ownerSource = String(rule.sources?.owners?.at?.(-1) ?? '').replace(/\/$/, '');
          const who = owners.length
            ? (ownerSource && ownerSource.toLowerCase() !== key ? t.ownersFrom(this.handles(owners), ownerSource) : this.handles(owners))
            : '';
          if (who || duty) tip = t.ownersTip(who, duty);
        }
      }
    } catch (error) {
      tip = '';
      this.report('warn', 'access.effective', undefined, { path: String(folderPath), error: errorInfo(error) });
    }
    this.ownerTips.set(key, tip);
    return tip;
  }

  forgetOwners() {
    this.owners = undefined;
    this.ownerTips.clear();
  }

  paintRowMeta(row) {
    const path = row?.dataset?.path;
    if (!path) return;
    const isFolder = typeof this.plugin.vaultItem === 'function' ? this.plugin.vaultItem(path) instanceof TFolder : true;
    const tip = isFolder ? this.ownerTip(path) : '';
    if ((row.dataset.orbitOwnersTip ?? '') === tip) return;
    row.dataset.orbitOwnersTip = tip;
    if (tip) setTooltip?.(row, tip, { placement: 'right' });
    else row.removeAttribute?.('aria-label');
  }

  addSingleItemMenus(menu, item, own) {
    const t = getT();
    const access = this.identityApi()?.access;
    if (typeof access?.openDialog === 'function') {
      menu.addItem((menuItem) => own(menuItem)
        .setSection('action')
        .setTitle(t.accessMenu)
        .setIcon('shield')
        .onClick(() => {
          try {
            const opened = access.openDialog(item.path);
            if (typeof opened?.catch === 'function') opened.catch((error) => this.report('warn', 'access.dialog', undefined, { path: item.path, error: errorInfo(error) }));
          } catch (error) {
            this.report('warn', 'access.dialog', undefined, { path: item.path, error: errorInfo(error) });
          }
        }));
    }
    const projects = this.projectsApi();
    if (item instanceof TFolder && typeof projects?.projectOf === 'function' && typeof projects?.open === 'function') {
      let project = null;
      try {
        project = projects.projectOf(item.path);
      } catch {
        project = null;
      }
      const boundFolder = project && typeof project.folder === 'string'
        ? project.folder.replace(/^\/+|\/+$/g, '')
        : '';
      if (boundFolder && boundFolder.toLowerCase() === item.path.toLowerCase()) {
        menu.addItem((menuItem) => own(menuItem)
          .setSection('action')
          .setTitle(t.projectMenu)
          .setIcon('folder-kanban')
          .onClick(() => {
            try {
              const result = projects.open({ project: typeof project.id === 'string' ? project.id : project });
              if (typeof result?.catch === 'function') {
                result.catch((error) => this.report('warn', 'projects.open', undefined, { error: errorInfo(error) }));
              }
            } catch (error) {
              this.report('warn', 'projects.open', undefined, { error: errorInfo(error) });
            }
          }));
      }
    }
  }

  guardMenu(menu, items) {
    const list = menu?.items;
    if (!Array.isArray(list) || !items?.length) return;
    const refused = new Map();
    const refuses = (op) => {
      if (!refused.has(op)) {
        const refusal = op === 'copy' ? this.copyRefusal(items, { quiet: true }) : this.refusalOf(op, items, undefined, { quiet: true });
        refused.set(op, Boolean(refusal));
      }
      return refused.get(op);
    };
    for (const menuItem of list) {
      if (menuItem.splitExplorerOwn) continue;
      const op = obsidianMenuOperation(menuItem);
      if (op && refuses(op)) menuItem.setDisabled?.(true);
    }
  }

  actorField() {
    const login = this.actorLogin();
    const configured = this.plugin.settings.author;
    const value = login || configured;
    return value ? { key: 'author', value } : null;
  }

  entryActorName(entry) {
    return entry?.author || null;
  }
}

module.exports = {
  gitConfigUserEmail,
  inProtection,
  parseProtection,
  memberLoginFromFolderName,
  obsidianMenuOperation,
  PolicyController,
};
