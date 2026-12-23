'use strict';

const { Notice, TFile, TFolder, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { CORE_MENU_SOURCES, GIT_ATTRIBUTES, PLUGIN_ID, VAULT_RULES_FILE, YIELD_MS, cancelTimeout, scheduleTimeout, yieldToFrame } = require('../../../orbit-core/split-explorer/constants');
const { inside } = require('../../../orbit-core/split-explorer/disk-move');
const { isRoot } = require('../../../orbit-core/split-explorer/classifier');
const { CORE_DEFAULTS, addMenuItem, errorInfo, safeVaultPath, sanitizeCoreSettings } = require('../../../orbit-core/split-explorer/settings-core');
const { STRINGS, extendStrings, getT, prepareKitText } = require('../../../orbit-core/split-explorer/strings-core');
const { REVIEW_MENU, ReviewController } = require('./reviews');

const MENU_SOURCES = new Set([...CORE_MENU_SOURCES, REVIEW_MENU]);
const TEAM_FILE = 'sync.json';
const DEVICE_KEYS = ['author', 'history'];
const MEMBER_MARKER = 'orbit-member-folder.json';
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
const NOT_READY = Object.freeze({
  loading: 'This change was not made because permissions are not ready. Try again shortly.',
  unknown: 'Your account is unknown, so this change was not made. Check Orbit Identity.',
  off: 'Orbit Identity is turned off, so permissions cannot be checked and nothing was changed. Turn it on and try again.',
});
const RELOAD_MS = 300;
const READ_AGAIN_MS = [1000, 5000, 30_000, 60_000];
const REMIND_AGAIN_MS = 5000;
const READY_POLL_MS = 100;
const READY_WAIT_MS = 5000;
const DEFAULTS = Object.freeze({ ...CORE_DEFAULTS, author: '', memberRoot: '团队' });
const TEAM_SWITCHER = [
  '公司 = building-2', '团队 = users', '知识与指南 = library', '',
  '产品与研发 = code', '市场与增长 = trending-up', '商务与销售 = handshake',
  '品牌与设计 = palette', '其他职能 = briefcase',
].join('\n');
const MENU_OPS = [
  ['danger', 'lucide-trash-2', 'delete'],
  ['danger', 'lucide-edit-3', 'rename'],
  ['action', 'lucide-folder-tree', 'move'],
  ['action', 'lucide-files', 'copy'],
  ['action-primary', 'lucide-folder-plus', 'move'],
];

const storeLayout = () => require('../../../orbit-core/collab/store-layout');
const maint = (en, zh) => [
  (w) => (w ? `${en} managed by the maintainers; please contact ${w}` : `${en} managed by the maintainers.`),
  (w) => (w ? `${zh}由维护者管理，请联系 ${w}` : `${zh}由维护者管理。`),
];
const charge = (w) => `${w} ${w.includes(',') ? 'are' : 'is'} in charge here`;

const COLLAB_PAIRS = {
  topOnly: maint('Top-level folders are', '一级文件夹'),
  protectedOnly: maint('This place is', '这里'),
  stays: [
    'This item stays on this device, so the section rules of the team cannot name it. Nothing was changed. Move it to a folder that the team shares first.',
    '这一项只留在这台设备上，团队的分区规则不能写出它，所以没有做任何更改。请先把它移到团队共享的文件夹。',
  ],
  memberRoot: ['Member root', '成员根目录'],
  memberRootDesc: ['Auto-expand your own member folders and fold others.', '自动展开你的个人文件夹并收起其他成员。'],
  reviewButton: [
    (n) => `To review: ${n ? `${n} ${n === 1 ? 'page waits' : 'pages wait'}` : 'no page waits'} for you`,
    (n) => (n ? `待审阅：${n} 个页面等你审阅` : '待审阅：没有等你审阅的页面'),
  ],
  reviewCommand: ['Show the pages waiting for my review', '显示待我审阅的页面'],
  reviewList: ['Pages waiting for your review', '等你审阅的页面'],
  reviewEmpty: ['No page waits for your review.', '没有等你审阅的页面。'],
  reviewBack: ['Back to the files', '返回文件列表'],
  reviewChanges: ['Changes requested', '需修改'],
  reviewRound: [(n) => `Round ${n}`, (n) => `第 ${n} 轮`],
  accessOnly: [
    (w) => (w ? `${charge(w)}; please contact ${w}` : 'Only folder owners may change this path.'),
    (w) => (w ? `这里由 ${w} 负责，请联系 ${w}` : '仅文件夹负责人可修改此处。'),
  ],
  accessNotice: [(w) => `${charge(w)}. Team permissions are advisory.`, (w) => `这里由 ${w} 负责（当前仅提示）。`],
  ownersTip: [(w, d) => `Owners: ${w}${d ? ` · ${d}` : ''}`, (w, d) => `负责人：${w}${d ? ` · ${d}` : ''}`],
  ownersFrom: [(w, f) => `${w} (inherited from ${f})`, (w, f) => `${w}（继承自 ${f}）`],
  ownersSeparator: ['; ', '；'],
  accessMenu: ['Owners and permissions…', '负责人与权限…'],
  team: ['Team', '团队'],
  teamTip: ['Shared team setting synced across members.', '团队共享设置，各成员保持一致。'],
  teamIntro: [
    (m) => `Team settings · managed by ${m || 'the maintainers'}. Marked settings sync via Orbit Sync.`,
    (m) => `团队设置 · 由${m || '维护者'}管理，标有“团队”的设置经 Orbit Sync 同步。`,
  ],
  teamMaintainer: ['Team settings: marked edits sync via Orbit Sync.', '团队设置：标有“团队”的修改经 Orbit Sync 同步。'],
  languageSuite: [
    (n) => `Follows Orbit Identity: ${n}. Change it in Orbit Identity’s settings.`,
    (n) => `跟随 Orbit Identity：${n}。请在 Orbit Identity 设置中修改。`,
  ],
  authorIdentity: [
    (l) => `Recorded as ${l} from Orbit Identity; fallback below applies when Identity is off.`,
    (l) => `更改记为 Orbit Identity 的 ${l}；下方名称仅在未启用时生效。`,
  ],
  author: ['Your name in the history', '你在历史中的名字'],
  authorDesc: [(id) => `Shown next to changes from this device (defaults to ${id}).`, (id) => `显示在本设备更改旁（默认显示 ${id}）。`],
  switcherTeamExample: ['Orbit Labs today', '今天的 Orbit Labs'],
  historyIntro: [
    'Stored per device and month in Collaboration/log/explorer (or .split-explorer-history); pruned after 3 months.',
    '按设备和月份保存在协作存储或 .split-explorer-history，三个月后清理（命名快照保留）。',
  ],
};

const COLLAB_EXPLAIN = {
  store: [(s) => `${s}: shared collaboration store, always listed in ${s}.`, (s) => `${s}：协作存储目录，始终列在${s}区。`],
  storeFolder: [(s, f) => `${s}, via folder ${f}: shared collaboration store.`, (s, f) => `${s}（跟随 ${f}）：协作存储目录。`],
};

const pickLang = (i) => ({
  ...Object.fromEntries(Object.entries(COLLAB_PAIRS).map(([k, v]) => [k, v[i]])),
  explain: Object.fromEntries(Object.entries(COLLAB_EXPLAIN).map(([k, v]) => [k, v[i]])),
});

extendStrings({ en: pickLang(0), zh: pickLang(1) });

const switcherExamples = (t) => [[TEAM_SWITCHER, t.switcherTeamExample]];
const memberLoginFromFolderName = (n) => /\(\s*@([^)\s/]+)\s*\)/.exec(String(n ?? ''))?.[1]?.toLowerCase() ?? null;
const normLogin = (v) => (typeof v === 'string' && v.trim() ? v.trim().replace(/^@/, '').toLowerCase() : null);
const logins = (l) => (Array.isArray(l) ? l : []).map(normLogin).filter(Boolean);
const cleanRoot = (v) => {
  if (typeof v !== 'string') return null;
  const r = v.trim().replace(/^\/+|\/+$/g, '');
  return !r || (safeVaultPath(r) && !r.includes('/')) ? r : null;
};

function resolvePropertyOrder(app) {
  const ord = orbitOf(app).capability('identity')?.properties?.order
    ?? app?.plugins?.getPlugin?.(IDENTITY_PLUGIN)?.api?.properties?.order;
  return Array.isArray(ord) && ord.length ? ord : require('../../../orbit-core/collab/property-order').ORDER;
}

function namedMaintainers(text) {
  const { maintainers = [] } = JSON.parse(text);
  if (!Array.isArray(maintainers)) throw new Error('The maintainers are not a list.');
  return logins(maintainers);
}

function sanitizeSettings(saved) {
  return sanitizeCoreSettings(saved, DEFAULTS, (out, raw) => {
    if (typeof raw?.author === 'string') out.author = raw.author.trim().slice(0, 100);
    const root = cleanRoot(raw?.memberRoot);
    if (root !== null) out.memberRoot = root;
  });
}

function teamSharing(info) {
  if (!info || typeof info !== 'object' || !info.managed) return null;
  const strs = (v) => (Array.isArray(v) ? v.filter((i) => typeof i === 'string') : null);
  const local = strs(info.local) ?? DEVICE_KEYS;
  const keys = info.policy === 'keys' ? strs(info.keys) ?? [] : Object.keys(DEFAULTS);
  const shared = keys.filter((k) => Object.hasOwn(DEFAULTS, k) && !local.includes(k));
  return shared.length ? { shared, editable: info.editable !== false, maintainers: strs(info.maintainers) ?? [] } : null;
}

function gitConfigUserEmail(text) {
  if (typeof text !== 'string' || !text) return null;
  let inUser = false;
  let email = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l[0] === '#' || l[0] === ';') continue;
    const sec = /^\[([^\]]+)\]/.exec(l);
    if (sec) {
      inUser = sec[1].trim().toLowerCase() === 'user';
      continue;
    }
    const m = inUser && /^email\s*=\s*(.+)$/i.exec(l);
    if (!m) continue;
    const v = m[1].trim();
    const q = (v[0] === '"' || v[0] === "'") ? v.indexOf(v[0], 1) : -1;
    const clean = q > 0 ? v.slice(1, q) : v.replace(/\s+[#;].*$/, '').trim();
    if (clean) email = clean;
  }
  return email;
}

function obsidianMenuOperation(item) {
  const svg = item?.iconEl?.querySelector?.('svg');
  const cls = svg?.classList ? [...svg.classList] : String(svg?.getAttribute?.('class') ?? '').split(/\s+/);
  const icon = cls.find((n) => n.startsWith('lucide-')) ?? null;
  return MENU_OPS.find(([s, ic]) => s === item?.section && ic === icon)?.[2] ?? (item?.section === 'danger' ? 'delete' : null);
}

class PolicyController {
  constructor(plugin, { onLoginResolved = null, report = null } = {}) {
    this.plugin = plugin;
    this.onLoginResolved = onLoginResolved;
    this.reportTo = report;
    this.configReady = false;
    this.configGeneration = this.unread = 0;
    this.maintainers = this.teamFile = this.login = this.gitLogin = this.loginPromise = this.configTimer = null;
    this.teamConfigReady = Promise.resolve();
    this.memberShownLogin = new WeakMap();
    this.memberGeneration = 0;
    for (const k of ['ownFolders', 'memberMarkers', 'accessNotices', 'ownerTips']) this[k] = new Map();
    this.owners = undefined;
  }

  get app() { return this.plugin.app; }
  report(lvl, ev, ms, d) { this.reportTo?.(lvl, ev, ms, d); }

  dispose() {
    this.configGeneration++;
    cancelTimeout(this.configTimer);
    this.configTimer = null;
    for (const k of ['memberMarkers', 'accessNotices', 'ownerTips', 'ownFolders']) this[k].clear();
  }

  _plg(id, reqOn = false) {
    const en = this.app?.plugins?.enabledPlugins;
    if (reqOn && typeof en?.has === 'function' && !en.has(id)) return null;
    return this.app?.plugins?.getPlugin?.(id) ?? this.app?.plugins?.plugins?.[id] ?? null;
  }

  identityApi() { return orbitOf(this.app).capability('identity') ?? this._plg(IDENTITY_PLUGIN, true)?.api ?? null; }
  _starts(id, api) { return !api && this.app?.plugins?.enabledPlugins?.has?.(id) === true; }
  ownPlaces() {
    const api = this.identityApi();
    if (api?.places) return api.places;
    return (this.placesAlone ??= new (require('../../../orbit-core/collab/own-places').OwnPlaces)({
      ready: async () => { if (this._starts(IDENTITY_PLUGIN, this.identityApi())) throw new Error('Orbit Identity is still starting.'); },
    }));
  }
  syncPlugin() { return this._plg(SYNC_PLUGIN); }
  syncApi() { return this.syncPlugin()?.api ?? null; }
  projectsApi() { return orbitOf(this.app).capability('projects') ?? this._plg('orbit-projects')?.api ?? null; }
  providers() { return [this.identityApi(), this.syncApi()]; }

  _actor() {
    const src = this.identityApi() ?? this._plg(IDENTITY_PLUGIN, true);
    if (!src) return undefined;
    try { return normLogin(src.getActor?.()); } catch { return null; }
  }

  actorLogin() {
    const a = this._actor();
    return a === undefined ? this.gitLogin : a;
  }

  identityLanguage() {
    let lang = null;
    try { lang = this.identityApi()?.preferences?.()?.language ?? null; } catch {}
    if (typeof lang !== 'string' || !lang) lang = this._plg(IDENTITY_PLUGIN, true)?.settings?.language ?? null;
    return typeof lang === 'string' && lang ? lang : null;
  }

  async refreshLogin() {
    return (this.loginPromise ??= (async () => {
      let login = this._actor();
      this.gitLogin = null;
      if (login === undefined) {
        login = null;
        try {
          const ad = this.app?.vault?.adapter;
          if (typeof ad?.read === 'function' && (typeof ad.exists !== 'function' || await ad.exists('.git/config'))) {
            const { loginFromEmail } = require('../../../orbit-core/runtime/login');
            login = normLogin(loginFromEmail(gitConfigUserEmail(await ad.read('.git/config'))));
          }
        } catch {}
        this.gitLogin = login;
      }
      this.login = this.plugin.login = login;
      await this.onLoginResolved?.(login);
      return login;
    })().finally(() => { this.loginPromise = null; }));
  }

  _cfgPath(name) {
    const { rootNames, teamConfigPath } = require('../../../orbit-core/collab/vault-paths');
    return teamConfigPath(rootNames(this.app), name);
  }

  loadConfigs() {
    this.teamConfigReady = this.loadTeamConfig();
    return this.teamConfigReady;
  }

  _dropMarkers(file) {
    if (!file?.path || !this.memberMarkers.size) return;
    if (file instanceof TFolder) {
      for (const p of [...this.memberMarkers.keys()]) if (inside(p, file.path)) this.memberMarkers.delete(p);
    } else if (file.path.endsWith(`/${MEMBER_MARKER}`)) {
      this.memberMarkers.delete(file.path);
    }
  }

  onFileDeleted(file) {
    this._dropMarkers(file);
    this.reviews?.forgetReview(file);
  }

  onFileRenamed(file) {
    this._dropMarkers(file);
    this.reviews?.moveReview(file);
  }

  onRawPath(path) {
    if (typeof path !== 'string' || !path) return;
    if (path.endsWith(`/${MEMBER_MARKER}`)) this.memberMarkers.delete(path);
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (name !== TEAM_FILE || path !== this._cfgPath(name)) return;
    this.configReady = false;
    this.configGeneration++;
    this._loadLater(RELOAD_MS);
  }

  _loadLater(ms) {
    cancelTimeout(this.configTimer);
    this.configTimer = scheduleTimeout(() => {
      this.configTimer = null;
      this.loadConfigs();
    }, ms);
  }

  async loadTeamConfig() {
    const generation = ++this.configGeneration;
    this.configReady = false;
    const read = await this._readTeamFile().catch((error) => ({ state: 'unusable', text: null, error }));
    if (generation !== this.configGeneration) return;
    if (read.state === 'unusable') {
      const closed = read.text === null;
      if (!closed || !this.unread) this.report('warn', 'maintainers.read', undefined, { path: this._cfgPath(TEAM_FILE), error: errorInfo(read.error) });
      if (closed) this._loadLater(READ_AGAIN_MS[Math.min(this.unread++, READ_AGAIN_MS.length - 1)]);
    } else {
      this.maintainers = read.value ?? [];
      this.unread = 0;
    }
    this.configReady = this.maintainers !== null;
    this.plugin.retryDropRecovery?.();
  }

  async _readTeamFile() {
    const { readRuleFile } = require('../../../orbit-core/storage/rule-file');
    const { AGENT_FOLDERS, TEAM_CONFIG } = require('../../../orbit-core/collab/vault-paths');
    const { adapter } = this.app.vault;
    for (const path of new Set([this._cfgPath(TEAM_FILE), ...AGENT_FOLDERS.tools.map((t) => `${t}/${TEAM_CONFIG}/${TEAM_FILE}`)])) {
      const had = path === this.teamFile;
      if (!had && !(await adapter.exists(path))) continue;
      const read = await readRuleFile(adapter, path, namedMaintainers, { had });
      this.teamFile = read.state === 'missing' ? null : path;
      if (read.state !== 'missing') return read;
    }
    return { state: 'missing', value: null };
  }

  _standing() {
    const identity = this.identityApi();
    const login = this.actorLogin();
    let info = null;
    let admins = [];
    try {
      info = this.syncApi()?.teamSettings?.(PLUGIN_ID) ?? null;
      admins = logins(identity?.admins?.());
    } catch (e) {
      this.report('warn', 'maintainers.read', undefined, { error: errorInfo(e) });
      return { role: 'loading', login, maintainers: this.maintainers ?? [], team: null, identity };
    }
    const listed = logins(info?.maintainers);
    const maintainers = [listed, admins, this.maintainers ?? []].find((l) => l.length) ?? [];
    const verified = info ? listed.length > 0 || (!info.managed && admins.length > 0) : !this._starts(SYNC_PLUGIN);
    const role = () => {
      if (this._starts(IDENTITY_PLUGIN, identity)) return 'loading';
      if (!maintainers.length) return this.configReady && !info?.managed && (info || verified) ? 'none' : 'loading';
      if (!identity) return 'off';
      if (!login) return 'unknown';
      if (!maintainers.includes(login)) return admins.includes(login) ? 'loading' : 'member';
      return verified ? 'maintainer' : 'loading';
    };
    return { role: role(), login, maintainers, team: teamSharing(info), identity };
  }

  _maintainers() { return this._standing().maintainers; }
  isMaintainer() { return this._standing().role === 'maintainer'; }
  teamSettings() { return this._standing().team; }

  policyState() {
    const { team, maintainers, role } = this._standing();
    return { team, shared: new Set(team?.shared ?? []), locked: Boolean(team) && !(team.editable && ['maintainer', 'off'].includes(role)), maintainers };
  }

  settingsRecovery() {
    const { role, team } = this._standing();
    if (role === 'loading' || role === 'unknown') return 'wait';
    return team && (role === 'maintainer' || role === 'off') ? 'sync' : 'local';
  }

  markSetting(s, pol, ...keys) {
    if (!pol?.team || !keys.some((k) => pol.shared.has(k))) return s;
    const t = getT();
    const badge = s.nameEl?.createSpan?.({ cls: 'flair split-explorer-team-badge', text: t.team });
    if (badge) setTooltip?.(badge, t.teamTip);
    if (pol.locked) s.setDisabled?.(true);
    return s;
  }

  renderStatusNote(card, pol) {
    if (!pol?.team) return;
    const t = getT();
    card.createEl?.('p', { cls: 'split-explorer-team-note' })?.setText(
      pol.locked ? t.teamIntro(pol.maintainers.join(', ')) : t.teamMaintainer,
    );
  }

  renderLanguageSetting(footer, Setting, markShared) {
    const lang = this.identityLanguage();
    if (!lang) return false;
    const t = getT();
    const code = /^zh/i.test(lang) ? 'zh' : 'en';
    const s = new Setting(footer)
      .setName(t.language)
      .setDesc(t.languageSuite(t.languageChoice?.[code] ?? lang))
      .addDropdown((d) => d.addOptions(t.languageChoice).setValue(code));
    s.setDisabled(true);
    markShared(s, 'language');
    return true;
  }

  renderHistoryActor(add, deferSave) {
    const t = getT();
    const login = this.actorLogin();
    add((s) => {
      s.setName(t.author).setDesc(login ? t.authorIdentity(login) : t.authorDesc(this.plugin.deviceId));
      if (!login) {
        s.addText((x) => x.setValue(this.plugin.settings.author).onChange(deferSave((author) => this.plugin.updateSettings({ author }), 500)));
      }
    });
  }

  switcherExamples() { return switcherExamples(getT()); }

  renderSwitchExtras(add, markShared, deferSave) {
    const t = getT();
    add((s) => markShared(s.setName(t.memberRoot).setDesc(t.memberRootDesc).addText((x) => {
      x.setValue(this.plugin.settings.memberRoot).onChange(deferSave((v) => this.setMemberRoot(v), 500));
    }), 'memberRoot'));
  }

  setMemberRoot(val) {
    const root = cleanRoot(String(val ?? ''));
    if (root === null || root === this.plugin.settings.memberRoot) return false;
    return this.plugin.updateSettings({ memberRoot: root });
  }

  onSettingsChanged(previous) {
    if (previous.memberRoot === this.plugin.settings.memberRoot) return;
    this.memberShownLogin = new WeakMap();
    void this.showMemberFolders().catch((e) => this.report('warn', 'member.folders', undefined, { error: errorInfo(e) }));
  }

  protects(p) { return Boolean(p) && this.mayChange('edit', p, null, { quiet: true })?.kind === 'protected'; }
  usesNoteRules() { return this._standing().role !== 'none'; }
  ruleMoves() { return this.isMaintainer() ? this.identityApi()?.moves : null; }

  mayWriteSetting(key) {
    const { locked, shared } = this.policyState();
    return !locked || !shared.has(key);
  }
  mayWriteRules() { return this.mayWriteSetting('rules') && !this.mayChange('edit', VAULT_RULES_FILE, null, { quiet: true }); }
  allowRootTarget() { const { role } = this._standing(); return role === 'none' || role === 'maintainer'; }
  topText() { return getT().topOnly(this._maintainers().join(', ')); }
  protectedText() { return this.refusalText('protected'); }

  _notReady(path = '') {
    const kind = this.mayChange('edit', path, null, { quiet: true })?.kind;
    return NOT_READY[kind] ? kind : null;
  }

  _settling() {
    const kind = this._notReady();
    return kind === 'loading' || (kind === 'unknown' && this.identityApi()?.membersReady?.() !== true);
  }

  async whenReady() {
    const until = Date.now() + READY_WAIT_MS;
    while (this._settling() && Date.now() < until && !this.plugin.unloading) await new Promise((r) => scheduleTimeout(r, READY_POLL_MS));
    return !this._settling();
  }

  mayChange(op, from = null, to = null, opts = {}) {
    const fp = typeof from === 'string' ? from : from?.path ?? '';
    const tp = typeof to === 'string' ? to : to?.path ?? '';
    const act = op === 'drop' || op === 'archive' ? 'move' : op;
    const state = this._standing();
    const folder = from instanceof TFolder || from?.folder === true;
    if (state.role !== 'none' && state.role !== 'maintainer') {
      if ((folder && fp && !fp.includes('/')) || (act === 'create' && !tp)
        || (tp && !tp.includes('/') && (act === 'move' || act === 'copy' || act === 'mkdir' || (act === 'rename' && fp.includes('/'))))) return { kind: 'top' };
      if (fp === GIT_ATTRIBUTES) return { kind: 'protected' };
    }
    if (NOT_READY[state.role]) return { kind: state.role };
    const check = (src, dest) => {
      if (act !== 'copy' && act !== 'mkdir') return this._askAccess(state, act, src || dest, src && dest ? dest : null, opts);
      const kept = src && this._askAccess(state, 'edit', src, null, { quiet: true })?.kind === 'protected';
      return kept ? { kind: 'protected' } : this._askAccess(state, 'create', dest, null, opts);
    };
    const refusal = check(fp, tp);
    if (refusal || !folder || state.role === 'maintainer' || !['move', 'rename', 'delete', 'copy'].includes(act)) return refusal;
    const pending = [...(from.children ?? [])];
    while (pending.length) {
      const child = pending.pop();
      const suffix = child.path.slice(fp.length);
      const denied = check(child.path, tp ? tp + suffix : '');
      if (denied) return { ...denied, path: child.path };
      if (child instanceof TFolder) for (const sub of child.children) pending.push(sub);
    }
    return null;
  }

  _askAccess({ identity, role, maintainers }, act, path, to, opts) {
    let v;
    try { v = identity?.access?.can?.(act, path, to ? { to } : {}); }
    catch (e) { this.report('warn', 'access.can', undefined, { action: act, path, error: errorInfo(e) }); }
    if (typeof v?.then === 'function') Promise.resolve(v).catch(() => {});
    const { editRefusal } = require('../../../orbit-core/collab/edit-refusal');
    const refusal = editRefusal(v, { managed: role !== 'none' });
    if (v?.ok === false && v.reason === 'unknown') return refusal || role !== 'none' ? { kind: 'unknown' } : null;
    if (refusal?.pending || refusal?.reason === 'protected') return { kind: refusal.reason };
    if (v?.ok !== false) return null;
    const owners = refusal ? refusal.owners : Array.isArray(v.owners) ? v.owners : [];
    const who = (owners.length ? owners : maintainers).join(', ');
    if (refusal) return { kind: 'access', who, enforced: true };
    if (who && !opts.quiet) this._remind(who);
    return null;
  }

  _remind(who) {
    const now = Date.now();
    for (const [name, at] of this.accessNotices) if (now - at >= REMIND_AGAIN_MS) this.accessNotices.delete(name);
    if (this.accessNotices.has(who)) return;
    this.accessNotices.set(who, now);
    new Notice(getT().accessNotice(who));
  }

  refusalOf(op, items, toOf = () => null, opts = {}) {
    for (const i of items) {
      const r = this.mayChange(op, i, toOf(i), opts);
      if (r) return r;
    }
    return null;
  }

  moveRefusal(items, target, archive = false, opts = {}) {
    const base = !target ? '' : typeof target === 'string'
      ? (target === '/' ? '' : target)
      : isRoot(target) ? '' : (target.path ?? '');
    if (!base && !this.allowRootTarget() && !archive) return { kind: 'top' };
    const arch = archive ? (typeof archive === 'string' ? archive : (this.plugin.archivePath?.() || this.plugin.settings?.archive || '')) : '';
    return this.refusalOf(
      archive ? 'archive' : 'drop',
      items,
      (i) => (arch && !inside(i.path, arch) ? `${arch}/${i.path}` : base ? `${base}/${i.name}` : i.name),
      opts,
    );
  }

  refusalText(r) {
    if (!r) return '';
    const k = typeof r === 'string' ? r : r.kind;
    if (r.path) return `${r.path}: ${this.refusalText({ ...r, path: null })}`;
    const wait = NOT_READY[k] ? k : (k === 'top' || k === 'protected') && this._notReady();
    if (wait) {
      prepareKitText();
      return require('../../../orbit-core/runtime/i18n').t(NOT_READY[wait]);
    }
    if (k === 'top') return this.topText();
    if (k === 'stays') return getT().stays;
    if (k === 'protected') return getT().protectedOnly(this._maintainers().join(', '));
    if (k === 'access' || (typeof r === 'string' && r.startsWith('access:'))) {
      const raw = typeof r === 'string' ? r.slice(7).split(',').map((s) => s.trim()).filter(Boolean).join(', ') : r.who;
      return getT().accessOnly(raw || this._maintainers().join(', '));
    }
    return String(r);
  }

  noticeRefusal(r) {
    const txt = this.refusalText(r);
    if (txt) new Notice(txt);
  }

  _markerHit(f) {
    const mf = this.app.vault?.getAbstractFileByPath?.(`${f.path}/${MEMBER_MARKER}`);
    if (!(mf instanceof TFile)) return { mf: null, owner: undefined };
    const mt = mf.stat?.mtime ?? 0;
    const hit = this.memberMarkers.get(mf.path);
    return { mf, mt, owner: hit && hit.mtime === mt ? hit.login : undefined };
  }

  _memberRoot() {
    const n = this.plugin.settings.memberRoot;
    if (!n) return null;
    const ex = this.app.vault?.getAbstractFileByPath?.(n);
    if (ex instanceof TFolder) return ex;
    return (this.app.vault?.getRoot?.()?.children ?? []).find((c) => c instanceof TFolder && c.name.toLowerCase() === n.toLowerCase()) ?? null;
  }

  fallbackFolder() {
    const login = this.actorLogin();
    const root = login ? this._memberRoot() : null;
    if (!root) return null;
    for (const p of this.ownFolders.get(login) ?? []) {
      const f = this.app.vault?.getAbstractFileByPath?.(p);
      if (f instanceof TFolder) return f;
    }
    for (const q = [root]; q.length;) {
      for (const c of q.shift().children ?? []) {
        if (!(c instanceof TFolder)) continue;
        const owner = this._markerHit(c).owner ?? memberLoginFromFolderName(c.name);
        if (owner === login) return c;
        if (!owner) q.push(c);
      }
    }
    return null;
  }

  async showMemberFolders() {
    const { plugin } = this;
    const login = this.actorLogin();
    const root = login && !plugin.unloading ? this._memberRoot() : null;
    if (!root) return;
    const gen = ++this.memberGeneration;
    const owned = new Map();
    let slice = performance.now();
    for (const q = [root]; q.length;) {
      for (const c of q.shift().children ?? []) {
        if (!(c instanceof TFolder)) continue;
        let { mf, mt, owner } = this._markerHit(c);
        if (mf && owner === undefined) {
          let tx = '';
          try {
            const v = this.app.vault;
            tx = typeof v.cachedRead === 'function' ? await v.cachedRead(mf) : await v.adapter.read(mf.path);
          } catch {}
          try { owner = normLogin(JSON.parse(tx)?.login); } catch { owner = null; }
          this.memberMarkers.set(mf.path, { mtime: mt, login: owner });
        }
        owner ??= memberLoginFromFolderName(c.name);
        if (owner) (owned.get(owner) ?? owned.set(owner, []).get(owner)).push(c);
        else q.push(c);
        if (performance.now() - slice >= YIELD_MS) {
          await yieldToFrame();
          slice = performance.now();
        }
        if (gen !== this.memberGeneration || plugin.unloading) return;
      }
    }
    const own = [...(owned.get(login) ?? [])].sort((a, b) => a.path.localeCompare(b.path));
    this.ownFolders.set(login, own.map((f) => f.path));
    if (!plugin.splitActive || !plugin.isPanes()) return;
    for (const v of plugin.explorerViews()) {
      if (plugin.paneOf(v) === 'agent') continue;
      const sc = plugin.scopeFolder(v);
      if (!sc || sc.path.toLowerCase() !== root.path.toLowerCase() || this.memberShownLogin.get(v) === login) continue;
      const fi = v.fileItems && typeof v.fileItems === 'object' ? v.fileItems : {};
      if (fi[sc.path]?.collapsed) fi[sc.path].setCollapsed?.(false);
      for (const [ow, fs] of owned) if (ow !== login) for (const f of fs) fi[f.path]?.setCollapsed?.(true);
      for (const f of own) for (let l = f; l && l !== sc && !isRoot(l); l = l.parent) fi[l.path]?.setCollapsed?.(false);
      this.memberShownLogin.set(v, login);
    }
  }

  onScopeChanged(v) { if (v) this.memberShownLogin.delete(v); }
  handles(ls) { return ls.map((l) => `@${String(l).replace(/^@/, '')}`).join(getT().ownersSeparator === '；' ? '、' : ', '); }
  forgetOwners() {
    this.owners = undefined;
    this.ownerTips.clear();
  }

  _ownerRules() {
    if (this.owners !== undefined) return this.owners;
    this.owners = null;
    try {
      const rs = this.identityApi()?.access?.rules?.();
      if (rs && typeof rs === 'object') {
        this.owners = new Map();
        for (const [k, r] of Object.entries(rs)) {
          if (!k.endsWith('/') || !r || typeof r !== 'object') continue;
          const owners = Array.isArray(r.owners) ? r.owners.filter((l) => typeof l === 'string' && l) : [];
          const duty = typeof r.duty === 'string' ? r.duty.trim().slice(0, 200) : '';
          if (owners.length || duty) this.owners.set(k.slice(0, -1).toLowerCase(), { owners, duty });
        }
      }
    } catch (e) {
      this.owners = null;
      this.report('warn', 'access.rules', undefined, { error: errorInfo(e) });
    }
    return this.owners;
  }

  _ownerTip(fp) {
    const key = String(fp).replace(/\/$/, '').toLowerCase();
    if (this.ownerTips.has(key)) return this.ownerTips.get(key);
    let tip = '';
    try {
      const rule = this.identityApi()?.access?.effective?.(fp) ?? null;
      if (rule) {
        const t = getT();
        const rs = this._ownerRules();
        const duty = typeof rule.duty === 'string' ? rule.duty.trim().slice(0, 200) : '';
        const named = new Set();
        const groups = [];
        const pairs = rs
          ? [...(rule.sources?.owners ?? [])].reverse().map((s) => {
            const sp = String(s).replace(/\/$/, '');
            return [sp, rs.get(sp.toLowerCase())?.owners ?? []];
          })
          : [[
            String(rule.sources?.owners?.at?.(-1) ?? '').replace(/\/$/, ''),
            Array.isArray(rule.owners) ? rule.owners.filter((l) => typeof l === 'string' && l) : [],
          ]];
        for (const [sp, ls] of pairs) {
          const add = ls.filter((l) => !named.has(l));
          for (const l of add) named.add(l);
          if (!add.length) continue;
          const who = this.handles(add);
          groups.push(sp && sp.toLowerCase() !== key ? t.ownersFrom(who, sp) : who);
        }
        if (groups.length || duty) tip = t.ownersTip(groups.join(t.ownersSeparator), duty);
      }
    } catch (e) {
      tip = '';
      this.report('warn', 'access.effective', undefined, { path: String(fp), error: errorInfo(e) });
    }
    this.ownerTips.set(key, tip);
    return tip;
  }

  paintRowMeta(row) {
    const p = row?.dataset?.path;
    if (!p) return;
    const tip = (typeof this.plugin.vaultItem === 'function' ? this.plugin.vaultItem(p) instanceof TFolder : true) ? this._ownerTip(p) : '';
    if ((row.dataset.orbitOwnersTip ?? '') === tip) return;
    row.dataset.orbitOwnersTip = tip;
    if (tip) setTooltip?.(row, tip, { placement: 'right' });
    else row.removeAttribute?.('aria-label');
  }

  addSingleItemMenus(menu, item) {
    const t = getT();
    const run = (tag, fn, data) => {
      try { fn()?.catch?.((e) => this.report('warn', tag, undefined, { ...data, error: errorInfo(e) })); }
      catch (e) { this.report('warn', tag, undefined, { ...data, error: errorInfo(e) }); }
    };
    const access = this.identityApi()?.access;
    if (typeof access?.openDialog === 'function') {
      addMenuItem(menu, t.accessMenu, 'shield', () => run('access.dialog', () => access.openDialog(item.path), { path: item.path }), { sec: 'action', own: true });
    }
    const projApi = this.projectsApi();
    if (!(item instanceof TFolder) || typeof projApi?.projectOf !== 'function' || typeof projApi?.open !== 'function') return;
    let proj = null;
    try { proj = projApi.projectOf(item.path); } catch {}
    const bound = typeof proj?.folder === 'string' ? proj.folder.replace(/^\/+|\/+$/g, '') : '';
    if (bound && bound.toLowerCase() === item.path.toLowerCase()) {
      addMenuItem(menu, t.projectMenu, 'folder-git-2', () => run('projects.open', () => projApi.open({ project: typeof proj.id === 'string' ? proj.id : proj })), { sec: 'action', own: true });
    }
  }

  guardMenu(menu, items) {
    if (!Array.isArray(menu?.items) || !items?.length) return;
    const ask = (op, quiet) => this.refusalOf(op, items, op === 'copy'
      ? (i) => this.plugin.copyPath(i, i.parent ?? this.app.vault.getRoot())
      : undefined, { quiet });
    const checks = new Map();
    for (const mi of menu.items) {
      if (mi.splitExplorerOwn) continue;
      const op = obsidianMenuOperation(mi);
      if (!op) continue;
      const picker = op === 'move' && mi.section === 'action';
      if (!checks.has(op)) checks.set(op, ask(op, true));
      if (checks.get(op) || (picker && !this.allowRootTarget())) {
        mi.setDisabled?.(true);
      } else if (typeof mi.callback === 'function') {
        const run = mi.callback;
        mi.onClick?.((...args) => {
          const ref = ask(op, false);
          if (ref) return this.noticeRefusal(ref);
          return picker && !this.allowRootTarget() ? this.plugin.pickFolder(items) : run(...args);
        });
      }
    }
  }

  actorField() {
    const v = this.actorLogin() || this.plugin.settings.author;
    return v ? { key: 'author', value: v } : null;
  }
  entryActorName(e) { return e?.author || null; }
}

class CollabSuite extends PolicyController {
  constructor(plugin) {
    super(plugin, {
      onLoginResolved: async () => {
        plugin.retryDropRecovery?.();
        plugin.applySections?.();
        this.reviews.loadReviews();
        await this.showMemberFolders();
      },
    });
    this.policy = this;
    this.providersCache = this.logger = null;
    this.reviews = new ReviewController(plugin, this);
  }

  menuSources() { return MENU_SOURCES; }
  syncsGit() { return Boolean(this.syncPlugin()); }
  showGitSettings() { return !this.syncsGit() && this.allowRootTarget(); }
  historyPlace() { return storeLayout().PLACES.explorer[1]; }
  removeHistory(p) { return require('../../../orbit-core/collab/store-removals').removeRecord(this.app, p); }
  propertyOrder() { return resolvePropertyOrder(this.app); }
  isHistoryPath(p) {
    const s = this.plugin.historyStore;
    return Boolean(s) && typeof p === 'string' && storeLayout().within(p, `${s}/${this.historyPlace()}`);
  }
  paintRowActions(v, _r, action) { this.reviews.paintRowActions(v, action); }

  async takesArchive(files) {
    const { references } = this.identityApi() ?? {};
    const service = typeof references?.intercept === 'function' ? references : this._plg(IDENTITY_PLUGIN, true)?.referencesService?.();
    return ((await service?.intercept?.('archive', files)) || 'native') !== 'native';
  }

  onLoad() {
    this.logger = require('../../../orbit-core/runtime/diagnostics').createLogger(this.app, { plugin: PLUGIN_ID, build: this.plugin.manifest?.version ?? '' });
  }

  readyForRecovery() {
    return !this._notReady(VAULT_RULES_FILE)
      && (!this.isMaintainer() || (this.mayWriteSetting('rules') && this.mayWriteSetting('hidden')));
  }

  onStart() {
    this.providersCache = this.providers();
    this.loadConfigs();
    this.refreshIdentity();
  }

  onUnload() {
    this.reviews.dispose();
    this.dispose();
    const l = this.logger;
    this.logger = null;
    l?.dispose?.()?.catch?.(() => {});
  }

  onPluginEnabled() {
    const next = this.providers();
    if (this.providersCache && next.every((p, i) => p === this.providersCache[i])) return;
    this.providersCache = next;
    this.forgetOwners();
    this.loadConfigs();
    this.refreshIdentity();
  }

  refreshIdentity() {
    this.refreshLogin().catch((e) => this.report('warn', 'identity.refresh', undefined, { error: errorInfo(e) }));
  }

  _followLang() {
    this.forgetOwners();
    if (this.plugin.applyLanguage()) this.plugin.refresh();
    this.plugin.redrawSettings();
  }

  registerCommands() {
    this.plugin.addLocalizedCommand({
      id: 'show-review',
      name: () => getT().reviewCommand,
      checkCallback: (c) => {
        const v = this.plugin.paneView(this.plugin.lastPane === 'agent' ? 'upper' : this.plugin.lastPane) ?? this.plugin.paneView('upper');
        return Boolean(v && this.reviews.reviewable(v)) && (!c && this.reviews.setReview(v, !this.plugin.modeOf(v).review), true);
      },
    });
  }

  attachEvents() {
    const ws = this.app.workspace;
    if (!ws?.on) return;
    const onId = () => {
      this._followLang();
      this.refreshIdentity();
    };
    for (const [ev, fn] of [
      ['orbit-identity:changed', onId],
      ['orbit-identity:loaded', onId],
      ['orbit-identity:preferences', () => this._followLang()],
      ['orbit-language:changed', () => this._followLang()],
      ['orbit-reviews:changed', (p) => this.reviews.onReviewEvent(p)],
      ['orbit-collab:changed', () => this.reviews.onCollabChanged()],
      ['orbit-access:changed', () => { this.forgetOwners(); this.plugin.retryDropRecovery?.(); }],
      ['orbit-sync:team-settings', () => {
        this.forgetOwners();
        this.loadConfigs();
        this.plugin.redrawSettings();
      }],
      ['orbit-moves:changed', () => void this.plugin.pulledRules?.follow()],
      ['orbit-store:changed', () => void this._followStore()],
    ]) this.plugin.registerEvent(ws.on(ev, fn));
  }

  report(lvl, ev, ms, d) {
    const l = this.logger;
    if (!l) return;
    const n = String(ev || '');
    try {
      if (lvl === 'perf') l.perf(n, ms, d);
      else if (lvl === 'error') l.error(n, d?.error, d);
      else l[lvl === 'warn' ? 'warn' : 'info'](n, d);
    } catch {}
  }

  pruneViews(vs) {
    for (const v of [...this.reviews.reviewLists.keys()]) if (!vs.includes(v)) this.reviews.closeReviewList(v);
  }

  async findStore() {
    try {
      const sl = storeLayout();
      return sl.layoutOf(this.app) === 2 || (await sl.layoutAt(this.app?.vault?.adapter)) === 2 ? sl.storeRootName() : null;
    } catch (e) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(e) });
      return null;
    }
  }

  async _followStore() {
    try {
      const store = await this.findStore();
      if (store === this.plugin.historyStore) return;
      this.plugin.historyStore = store;
      this.plugin.forgetHistory();
      this.plugin.historyExists = await this.plugin.hasHistory();
    } catch (e) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(e) });
    }
  }
}

for (const [m, to] of [
  ['suiteLanguage', 'identityLanguage'], ['historyActorField', 'actorField'], ['expandOwnFolders', 'showMemberFolders'],
]) CollabSuite.prototype[m] = function (...a) { return this[to](...a); };

for (const [m, to] of [
  ['updateRowActions', 'updateRowActions'], ['isSpecialListOpen', 'isOpen'],
  ['closeSpecialList', 'closeReview'], ['teardownSpecialList', 'closeReviewList'],
  ['syncSpecialList', 'syncReviewList'], ['onFileOpen', 'markReviewActive'], ['onNoteMetadata', 'noteReview'],
]) CollabSuite.prototype[m] = function (...a) { return this.reviews[to](...a); };

module.exports = {
  STRINGS, DEFAULTS, TEAM_SWITCHER, switcherExamples, sanitizeSettings, teamSharing,
  gitConfigUserEmail, memberLoginFromFolderName,
  obsidianMenuOperation, resolvePropertyOrder, PolicyController, CollabSuite,
};
