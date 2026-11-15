'use strict';

const { Notice, TFolder, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { loginFromEmail } = require('../../../orbit-core/runtime/login');
const { rootNames, teamConfigPath } = require('../../../orbit-core/collab/vault-paths');
const { YIELD_MS, yieldToFrame } = require('../../../orbit-core/split-explorer/constants');
const { inside } = require('../../../orbit-core/split-explorer/disk-move');
const { parentOf } = require('../../../orbit-core/split-explorer/hidden');
const { isRoot } = require('../../../orbit-core/split-explorer/classifier');
const { getT } = require('../../../orbit-core/split-explorer/strings-core');
const {
  ACCESS_NOTICE_MS,
  DEFAULT_MAINTAINERS,
  IDENTITY_PLUGIN,
  MEMBER_MARKER,
  PROJECTS_PLUGIN,
  PROTECTION_FILE,
  SYNC_PLUGIN,
  TEAM_CONFIG,
} = require('./constants');
const { SWITCHER_EXAMPLES, teamSharing } = require('./settings');

// Whether `path` is protected by a team's protection.json ({ paths, allow }).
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

// Parses protection.json into { paths, allow }, or null when missing / not schema 1.
function parseProtection(data) {
  if (!data || typeof data !== 'object' || data.schema !== 1 || !Array.isArray(data.paths)) return null;
  const strings = (list) => (Array.isArray(list) ? list.filter((entry) => typeof entry === 'string' && entry.trim()).map((entry) => entry.trim()) : []);
  return { paths: strings(data.paths), allow: strings(data.allow) };
}

function memberLoginFromFolderName(name) {
  const match = /\(\s*@([^)\s/]+)\s*\)/.exec(String(name ?? ''));
  return match ? match[1].toLowerCase() : null;
}

async function readMemberMarker(app, folder) {
  const path = `${folder.path}/${MEMBER_MARKER}`;
  try {
    const { adapter } = app.vault;
    if (!(await adapter.exists(path))) return null;
    const data = JSON.parse(await adapter.read(path));
    if (typeof data?.login !== 'string' || !data.login.trim()) return null;
    return data.login.trim().replace(/^@/, '').toLowerCase() || null;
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

class PolicyController {
  constructor(plugin, { onLoginResolved = null } = {}) {
    this.plugin = plugin;
    this.onLoginResolved = onLoginResolved;
    this.maintainers = [...DEFAULT_MAINTAINERS];
    this.maintainersExplicit = false;
    this.protection = null;
    this.login = null;
    this.loginPromise = null;
    this.memberShownLogin = new WeakMap();
    this.memberGeneration = 0;
    this.accessNotices = new Map();
  }

  get app() {
    return this.plugin.app;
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
    return orbitOf(this.app).capability('sync')
      ?? this.syncPlugin()?.api
      ?? null;
  }

  projectsApi() {
    return orbitOf(this.app).capability('projects')
      ?? (this.app?.plugins?.getPlugin?.(PROJECTS_PLUGIN) ?? this.app?.plugins?.plugins?.[PROJECTS_PLUGIN])?.api
      ?? null;
  }

  actorLogin() {
    const actorApi = this.identityApi()?.actor;
    const actorVal = typeof actorApi === 'function' ? actorApi.call(this.identityApi()) : actorApi;
    const raw = (typeof actorVal === 'string' && actorVal.trim() ? actorVal : null)
      ?? this.identityApi()?.account?.login
      ?? this.identityPlugin()?.account?.login
      ?? this.login
      ?? this.plugin.login
      ?? null;
    return typeof raw === 'string' && raw.trim() ? raw.trim().replace(/^@/, '').toLowerCase() : null;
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
      let next = null;
      const api = this.identityApi();
      const mod = this.identityPlugin();
      if (api || mod) {
        try {
          if (typeof api?.actor === 'function') next = await api.actor();
          else if (typeof mod?.getActor === 'function') next = await mod.getActor();
          else if (typeof api?.refresh === 'function') next = (await api.refresh())?.login ?? api?.actor?.();
        } catch {
          next = null;
        }
        if (!next) next = this.actorLogin();
      } else {
        // Standalone fallback when orbit-identity is absent or disabled (`V2-COMP-03`).
        next = await this.loginFromGitConfig();
      }
      const normalized = typeof next === 'string' && next.trim() ? next.trim().replace(/^@/, '').toLowerCase() : null;
      const changed = normalized !== this.login;
      this.login = normalized;
      this.plugin.login = normalized;
      if (normalized) await this.onLoginResolved?.(normalized, changed);
      return normalized;
    })().finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  configPath(fileName) {
    const names = rootNames(this.app);
    return teamConfigPath(names, fileName);
  }

  async loadTeamConfig() {
    this.maintainersExplicit = false;
    try {
      const adapter = this.app?.vault?.adapter;
      if (adapter && typeof adapter.read === 'function') {
        const names = rootNames(this.app);
        const candidates = [teamConfigPath(names, TEAM_CONFIG[1])];
        for (const root of ['Tools', 'tools']) {
          const alt = `${root}/${TEAM_CONFIG[0]}/${TEAM_CONFIG[1]}`;
          if (!candidates.includes(alt)) candidates.push(alt);
        }
        for (const path of candidates) {
          if (typeof adapter.exists === 'function' && !(await adapter.exists(path))) continue;
          const parsed = JSON.parse(await adapter.read(path));
          if (Array.isArray(parsed?.maintainers)) {
            this.maintainers = parsed.maintainers
              .filter((m) => typeof m === 'string' && m.trim())
              .map((m) => m.trim().replace(/^@/, '').toLowerCase());
            this.maintainersExplicit = true;
            return;
          }
          break;
        }
      }
    } catch { /* fall back */ }
    const team = this.teamSettings();
    this.maintainers = team?.maintainers?.length ? [...team.maintainers] : [...DEFAULT_MAINTAINERS];
  }

  async loadProtection() {
    try {
      const { adapter } = this.app.vault;
      const path = this.configPath(PROTECTION_FILE);
      if (await adapter.exists(path)) {
        this.protection = parseProtection(JSON.parse(await adapter.read(path)));
        return;
      }
    } catch { /* ignore */ }
    this.protection = null;
  }

  configuredMaintainers() {
    if (this.maintainers.length) return this.maintainers;
    if (!this.maintainersExplicit) {
      const team = this.teamSettings();
      if (team?.maintainers?.length) return team.maintainers;
    }
    return DEFAULT_MAINTAINERS;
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
    const badge = setting.nameEl?.createSpan?.({ cls: 'split-explorer-team-badge', text: t.team });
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

  renderLanguageSetting(footer, Setting, markShared, redraw) {
    const api = this.identityApi();
    if (typeof api?.language !== 'function' && typeof api?.languageName !== 'function') return false;
    const t = getT();
    const code = api.language?.() ?? 'zh';
    const label = api.languageName?.() ?? (t.languageChoice?.[code] || code);
    const setting = new Setting(footer)
      .setName(t.language)
      .setDesc(t.languageSuite(label));
    markShared(setting, 'language');
    void redraw;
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
    return SWITCHER_EXAMPLES;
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
            const root = value.trim().replace(/^\/+|\/+$/g, '');
            plugin.settings.memberRoot = !root || !root.includes('/') ? root : plugin.settings.memberRoot;
            deferSave();
          }));
    });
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
    const api = this.identityApi()?.access;
    if (typeof api?.can !== 'function') return null;
    const path = typeof from === 'string' ? from : from?.path ?? '';
    const target = typeof to === 'string' ? to : to?.path ?? null;
    if (!path && !target) return null;
    const res = api.can(action, path || target, { actor: this.actorLogin(), ...(target && path ? { to: target } : {}) });
    if (!res || res.ok) return null;
    const owners = res.owners?.length ? res.owners : this.configuredMaintainers();
    const who = owners.join(', ');
    if (res.enforced) return { kind: 'access', who, enforced: true };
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

  fallbackFolder() {
    const rootName = this.plugin.settings.memberRoot;
    const login = this.actorLogin();
    if (!rootName || !login) return null;
    const root = this.plugin.vaultItem?.(rootName);
    if (!(root instanceof TFolder)) return null;
    for (const path of this.ownFolders ?? []) {
      const folder = this.plugin.vaultItem?.(path);
      if (folder instanceof TFolder) return folder;
    }
    const queue = [root];
    while (queue.length) {
      const folder = queue.shift();
      for (const child of folder.children ?? []) {
        if (!(child instanceof TFolder)) continue;
        if (memberLoginFromFolderName(child.name) === login) return child;
        queue.push(child);
      }
    }
    return null;
  }

  // Expands the signed-in member's own folders inside `memberRoot` cleanly across frames (`PERF-09` & `SLICE7-05`).
  async showMemberFolders() {
    const { plugin } = this;
    const rootName = plugin.settings.memberRoot;
    const login = this.actorLogin();
    if (!rootName || !login || !plugin.splitActive || !plugin.isPanes() || plugin.unloading) return;
    const generation = ++this.memberGeneration;
    let sliceStart = performance.now();

    for (const view of plugin.explorerViews()) {
      if (generation !== this.memberGeneration || plugin.unloading) return;
      if (plugin.paneOf(view) === 'agent') continue;
      const scope = plugin.scopeFolder(view);
      if (!scope || scope.path.toLowerCase() !== rootName.toLowerCase()) continue;
      if (this.memberShownLogin.get(view) === login) continue;

      const fileItems = view.fileItems && typeof view.fileItems === 'object' ? view.fileItems : {};
      const rootItem = fileItems[scope.path];
      if (rootItem?.collapsed) rootItem.setCollapsed?.(false);

      const own = new Set();
      const others = new Set();
      const queue = [scope];
      while (queue.length) {
        const folder = queue.shift();
        for (const child of folder.children ?? []) {
          if (!(child instanceof TFolder)) continue;
          const owner = (await readMemberMarker(this.app, child)) ?? memberLoginFromFolderName(child.name);
          if (owner) (owner === login ? own : others).add(child);
          else queue.push(child);
          if (performance.now() - sliceStart >= YIELD_MS) {
            await yieldToFrame();
            sliceStart = performance.now();
          }
          if (generation !== this.memberGeneration || plugin.unloading) return;
        }
      }
      for (const folder of own) others.delete(folder);
      this.ownFolders = [...own].map((folder) => folder.path).sort((a, b) => a.localeCompare(b));
      for (const folder of others) fileItems[folder.path]?.setCollapsed?.(true);
      for (const folder of [...own].sort((a, b) => a.path.localeCompare(b.path))) {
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
    } catch {
      this.owners = null;
    }
    return this.owners;
  }

  ownerTip(folderPath) {
    this.ownerTips = this.ownerTips ?? new Map();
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
    } catch {
      tip = '';
    }
    this.ownerTips.set(key, tip);
    return tip;
  }

  forgetOwners() {
    this.owners = undefined;
    this.ownerTips = null;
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
        .onClick(() => access.openDialog(item.path)));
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
                result.catch((error) => this.plugin.suite?.report?.('warn', 'projects.open', undefined, { error: String(error?.message || error || '') }));
              }
            } catch (error) {
              this.plugin.suite?.report?.('warn', 'projects.open', undefined, { error: String(error?.message || error || '') });
            }
          }));
      }
    }
  }

  guardMenu(menu, items) {
    const refusal = this.refusalOf('delete', items, undefined, { quiet: true });
    if (!refusal) return;
    const list = menu.items;
    if (!Array.isArray(list)) return;
    for (const menuItem of list) {
      if (menuItem.splitExplorerOwn) continue;
      if (menuItem.section === 'danger' || /delete|trash|删除/i.test(String(menuItem.titleEl?.textContent ?? ''))) {
        menuItem.setDisabled?.(true);
      }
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

  suiteLanguage() {
    const lang = this.identityApi()?.language?.();
    return typeof lang === 'string' && lang ? lang : null;
  }
}

module.exports = {
  gitConfigUserEmail,
  inProtection,
  parseProtection,
  memberLoginFromFolderName,
  PolicyController,
};
