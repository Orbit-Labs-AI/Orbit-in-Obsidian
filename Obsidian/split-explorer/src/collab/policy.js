'use strict';

const { Notice, TFile, TFolder, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { loginFromEmail } = require('../../../orbit-core/runtime/login');
const { rootNames, teamConfigPath } = require('../../../orbit-core/collab/vault-paths');
const { YIELD_MS, cancelTimeout, scheduleTimeout, yieldToFrame } = require('../../../orbit-core/split-explorer/constants');
const { inside } = require('../../../orbit-core/split-explorer/disk-move');
const { isRoot } = require('../../../orbit-core/split-explorer/classifier');
const { CORE_DEFAULTS, errorInfo, safeVaultPath, sanitizeCoreSettings } = require('../../../orbit-core/split-explorer/settings-core');
const { getT } = require('../../../orbit-core/split-explorer/strings-core');
const { ACCESS_NOTICE_MS, DEVICE_KEYS, IDENTITY_PLUGIN, MEMBER_MARKER, PROJECTS_PLUGIN, PROTECTION_FILE, SYNC_PLUGIN, TEAM_CONFIG, TEAM_CONFIG_RELOAD_MS } = require('./constants');

const DEFAULTS = Object.freeze({ ...CORE_DEFAULTS, author: '', memberRoot: '团队' });
const TEAM_SWITCHER = '公司 = building-2\n团队 = users\n知识与指南 = library\n\n产品与研发 = code\n市场与增长 = trending-up\n商务与销售 = handshake\n品牌与设计 = palette\n其他职能 = briefcase';
const MENU_OPS = [['danger', 'lucide-trash-2', 'delete'], ['danger', 'lucide-edit-3', 'rename'], ['action', 'lucide-folder-tree', 'move'], ['action', 'lucide-files', 'copy'], ['action-primary', 'lucide-folder-plus', 'move']];
const switcherExamples = (t) => [[TEAM_SWITCHER, t.switcherTeamExample]];
const memberLoginFromFolderName = (n) => /\(\s*@([^)\s/]+)\s*\)/.exec(String(n ?? ''))?.[1]?.toLowerCase() ?? null;
const normLogin = (v) => (typeof v === 'string' && v.trim() ? v.trim().replace(/^@/, '').toLowerCase() : null);
const trimStrs = (l) => (Array.isArray(l) ? l.filter((e) => typeof e === 'string' && e.trim()).map((e) => e.trim()) : []);
const inProtection = (p, prot, login = null) => { const c = prot && typeof p === 'string' ? p.replace(/^\/+|\/+$/g, '') : ''; return c ? require('../../../orbit-core/collab/access').protectedFor(prot, login || '', c) : false; };
const parseProtection = (d) => (!d || typeof d !== 'object' || d.schema !== 1 || !Array.isArray(d.paths) ? null : { paths: trimStrs(d.paths), allow: trimStrs(d.allow) });

const sanitizeSettings = (saved) => sanitizeCoreSettings(saved, DEFAULTS, (out, raw) => {
  if (typeof raw?.author === 'string') out.author = raw.author.trim().slice(0, 100);
  if (typeof raw?.memberRoot === 'string') { const r = raw.memberRoot.trim().replace(/^\/+|\/+$/g, ''); if (!r || (safeVaultPath(r) && !r.includes('/'))) out.memberRoot = r; }
});

function teamSharing(info) {
  if (!info || typeof info !== 'object' || !info.managed) return null;
  const ls = (v) => (Array.isArray(v) ? v.filter((i) => typeof i === 'string') : null);
  const local = ls(info.local) ?? DEVICE_KEYS, keys = info.policy === 'keys' ? ls(info.keys) ?? [] : Object.keys(DEFAULTS);
  const shared = keys.filter((k) => Object.hasOwn(DEFAULTS, k) && !local.includes(k));
  return shared.length ? { shared, editable: info.editable !== false, maintainers: ls(info.maintainers) ?? [] } : null;
}

function gitConfigUserEmail(text) {
  if (typeof text !== 'string' || !text) return null;
  let inU = false, email = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l[0] === '#' || l[0] === ';') continue;
    const sec = /^\[([^\]]+)\]/.exec(l);
    if (sec) { inU = sec[1].trim().toLowerCase() === 'user'; continue; }
    const eq = inU ? l.indexOf('=') : -1;
    if (eq < 0 || l.slice(0, eq).trim().toLowerCase() !== 'email') continue;
    let v = l.slice(eq + 1).trim();
    v = (v[0] === '"' || v[0] === "'") && v.includes(v[0], 1) ? v.slice(1, v.indexOf(v[0], 1)) : v.replace(/\s+[#;].*$/, '').trim();
    if (v) email = v;
  }
  return email;
}

function obsidianMenuOperation(mi) {
  const svg = mi?.iconEl?.querySelector?.('svg');
  const icon = (svg?.classList ? [...svg.classList] : String(svg?.getAttribute?.('class') ?? '').split(/\s+/)).find((n) => n.startsWith('lucide-')) ?? null;
  return MENU_OPS.find(([s, ic]) => s === mi?.section && ic === icon)?.[2] ?? (mi?.section === 'danger' ? 'delete' : null);
}

class PolicyController {
  constructor(plugin, { onLoginResolved = null, report = null } = {}) {
    this.plugin = plugin; this.onLoginResolved = onLoginResolved; this.reportTo = report;
    this.maintainers = []; this.maintainersExplicit = false;
    this.protection = this.login = this.loginPromise = this.configTimer = null;
    this.teamConfigReady = Promise.resolve(); this.memberShownLogin = new WeakMap(); this.memberGeneration = 0;
    this.ownFolders = new Map(); this.memberMarkers = new Map(); this.accessNotices = new Map(); this.ownerTips = new Map();
    this.owners = undefined;
  }

  get app() { return this.plugin.app; }
  report(l, e, ms, d) { this.reportTo?.(l, e, ms, d); }
  dispose() { cancelTimeout(this.configTimer); this.configTimer = null; this.memberMarkers.clear(); this.accessNotices.clear(); this.ownerTips.clear(); this.ownFolders.clear(); }

  _plg(id, reqOn = false) {
    const en = this.app?.plugins?.enabledPlugins;
    if (reqOn && typeof en?.has === 'function' && !en.has(id)) return null;
    return this.app?.plugins?.getPlugin?.(id) ?? this.app?.plugins?.plugins?.[id] ?? null;
  }

  identityApi() { return orbitOf(this.app).capability('identity') ?? this._plg(IDENTITY_PLUGIN, true)?.api ?? null; }
  syncPlugin() { return this._plg(SYNC_PLUGIN); }
  syncApi() { return this.syncPlugin()?.api ?? null; }
  projectsApi() { return orbitOf(this.app).capability('projects') ?? this._plg(PROJECTS_PLUGIN)?.api ?? null; }
  providers() { return [this.identityApi(), this.syncApi()]; }
  _actor() { const s = this.identityApi() ?? this._plg(IDENTITY_PLUGIN, true); if (!s) return undefined; try { return normLogin(s.getActor?.()); } catch { return null; } }
  actorLogin() { const a = this._actor(); return a === undefined ? this.login : a; }

  identityLanguage() {
    let l = null; try { l = this.identityApi()?.preferences?.()?.language ?? null; } catch {}
    if (typeof l !== 'string' || !l) l = this._plg(IDENTITY_PLUGIN, true)?.settings?.language ?? null;
    return typeof l === 'string' && l ? l : null;
  }

  async refreshLogin() {
    return (this.loginPromise ??= (async () => {
      let login = this._actor();
      if (login === undefined) {
        login = null;
        try {
          const ad = this.app?.vault?.adapter;
          if (typeof ad?.read === 'function' && (typeof ad.exists !== 'function' || await ad.exists('.git/config'))) login = normLogin(loginFromEmail(gitConfigUserEmail(await ad.read('.git/config'))));
        } catch {}
      }
      this.login = this.plugin.login = login;
      await this.onLoginResolved?.(login);
      return login;
    })().finally(() => { this.loginPromise = null; }));
  }

  _cfgPath(n) { return teamConfigPath(rootNames(this.app), n); }
  loadConfigs() { this.teamConfigReady = this.loadTeamConfig(); void this._loadProtection(); return this.teamConfigReady; }
  _dropMarkers(f) { if (!f?.path || !this.memberMarkers.size) return; if (f instanceof TFolder) { for (const p of [...this.memberMarkers.keys()]) if (inside(p, f.path)) this.memberMarkers.delete(p); } else if (f.path.endsWith(`/${MEMBER_MARKER}`)) this.memberMarkers.delete(f.path); }
  onFileDeleted(f) { this._dropMarkers(f); }
  onFileRenamed(f) { this._dropMarkers(f); }

  onRawPath(p) {
    if (p.endsWith(`/${MEMBER_MARKER}`)) this.memberMarkers.delete(p);
    const n = p.slice(p.lastIndexOf('/') + 1);
    if ((n !== TEAM_CONFIG[1] && n !== PROTECTION_FILE) || p !== this._cfgPath(n)) return;
    cancelTimeout(this.configTimer);
    this.configTimer = scheduleTimeout(() => { this.configTimer = null; this.forgetOwners(); this.loadConfigs(); }, TEAM_CONFIG_RELOAD_MS);
  }

  async loadTeamConfig() {
    this.maintainersExplicit = false;
    const ad = this.app?.vault?.adapter;
    if (typeof ad?.read === 'function') {
      for (const p of new Set([this._cfgPath(TEAM_CONFIG[1]), ...['Tools', 'tools'].map((r) => `${r}/${TEAM_CONFIG[0]}/${TEAM_CONFIG[1]}`)])) {
        try {
          if (typeof ad.exists === 'function' && !(await ad.exists(p))) continue;
          const d = JSON.parse(await ad.read(p));
          if (Array.isArray(d?.maintainers)) { this.maintainers = d.maintainers.map(normLogin).filter(Boolean); this.maintainersExplicit = true; return; }
        } catch (e) { this.report('warn', 'maintainers.read', undefined, { path: p, error: errorInfo(e) }); }
        break;
      }
    }
    const t = this.teamSettings();
    this.maintainers = t?.maintainers?.length ? [...t.maintainers] : [];
  }

  async _loadProtection() {
    try { const { adapter } = this.app.vault, p = this._cfgPath(PROTECTION_FILE); if (await adapter.exists(p)) { this.protection = parseProtection(JSON.parse(await adapter.read(p))); return; } }
    catch (e) { this.report('warn', 'protection.read', undefined, { error: errorInfo(e) }); }
    this.protection = null;
  }

  _maintainers() { return this.maintainers.length ? this.maintainers : (!this.maintainersExplicit && this.teamSettings()?.maintainers?.length ? this.teamSettings().maintainers : []); }
  isMaintainer() { const l = this.actorLogin(); return !l ? (!this.identityApi() && !this._plg(IDENTITY_PLUGIN, true) && !this.syncPlugin()) : this._maintainers().includes(l); }
  teamSettings() { return teamSharing(this.syncApi()?.teamSettings?.('orbit-split-explorer')); }
  policyState() { const team = this.teamSettings(); return { team, shared: new Set(team?.shared ?? []), locked: Boolean(team && !team.editable), maintainers: !this.maintainersExplicit && team?.maintainers?.length ? team.maintainers : this._maintainers() }; }

  markSetting(s, pol, ...keys) {
    if (!pol?.team || !keys.some((k) => pol.shared.has(k))) return s;
    const t = getT(), b = s.nameEl?.createSpan?.({ cls: 'flair split-explorer-team-badge', text: t.team });
    if (b) setTooltip?.(b, t.teamTip);
    if (pol.locked) s.setDisabled?.(true);
    return s;
  }

  renderStatusNote(card, pol) { if (pol?.team) card.createEl?.('p', { cls: 'split-explorer-team-note' })?.setText(pol.locked ? getT().teamIntro(pol.maintainers.join(', ')) : getT().teamMaintainer); }

  renderLanguageSetting(footer, Setting, markShared) {
    const lang = this.identityLanguage();
    if (!lang) return false;
    const t = getT(), code = /^zh/i.test(lang) ? 'zh' : 'en';
    const s = new Setting(footer).setName(t.language).setDesc(t.languageSuite(t.languageChoice?.[code] ?? lang)).addDropdown((d) => d.addOptions(t.languageChoice).setValue(code));
    s.setDisabled(true); markShared(s, 'language');
    return true;
  }

  renderHistoryActor(add, deferSave) {
    const t = getT(), l = this.actorLogin();
    if (l) { add((s) => s.setName(t.author).setDesc(t.authorIdentity(l))); return; }
    add((s) => s.setName(t.author).setDesc(t.authorDesc(this.plugin.deviceId)).addText((x) => x.setValue(this.plugin.settings.author).onChange((v) => { this.plugin.settings.author = v.trim().slice(0, 100); deferSave(); })));
  }

  switcherExamples() { return switcherExamples(getT()); }
  renderSwitchExtras(add, markShared, deferSave) { const t = getT(); add((s) => markShared(s.setName(t.memberRoot).setDesc(t.memberRootDesc).addText((x) => x.setValue(this.plugin.settings.memberRoot).onChange((v) => { if (this.setMemberRoot(v)) deferSave(); })), 'memberRoot')); }

  setMemberRoot(val) {
    const r = String(val ?? '').trim().replace(/^\/+|\/+$/g, '');
    if ((r && !(safeVaultPath(r) && !r.includes('/'))) || r === this.plugin.settings.memberRoot) return false;
    this.plugin.settings.memberRoot = r; this.memberShownLogin = new WeakMap();
    void this.showMemberFolders().catch((e) => this.report('warn', 'member.folders', undefined, { error: errorInfo(e) }));
    return true;
  }

  protects(p) { return Boolean(p) && !this.isMaintainer() && inProtection(p, this.protection, this.actorLogin()); }
  mayWriteRules() { return !this.protects('.split-explorer') && !this.policyState().locked; }
  allowRootTarget() { return this.isMaintainer(); }
  topText() { return getT().topOnly(this._maintainers().join(', ')); }
  protectedText() { return getT().protectedOnly(this._maintainers().join(', ')); }

  mayChange(op, from = null, to = null, opts = {}) {
    const fp = typeof from === 'string' ? from : from?.path ?? '', tp = typeof to === 'string' ? to : to?.path ?? '';
    if ((fp && !fp.includes('/') && from instanceof TFolder && !this.isMaintainer()) || (op === 'create' && tp === '' && !this.isMaintainer())) return { kind: 'top' };
    if ((fp && this.protects(fp)) || (tp && this.protects(tp))) return { kind: 'protected' };
    const access = this.identityApi()?.access, target = tp || null, act = op === 'drop' || op === 'archive' ? 'move' : op;
    if (typeof access?.can !== 'function' || (!fp && !target)) return null;
    let v = null;
    try { v = access.can(act, fp || target, target && fp ? { to: target } : {}); }
    catch (e) { this.report('warn', 'access.can', undefined, { action: act, path: fp || target, error: errorInfo(e) }); return null; }
    if (!v || typeof v !== 'object') return null;
    if (typeof v.then === 'function') { v.then(null, () => {}); return null; }
    if (v.ok || v.reason === 'unknown' || v.reason === 'loading') return null;
    if (v.reason === 'protected') return { kind: 'protected' };
    const who = (Array.isArray(v.owners) && v.owners.length ? v.owners : this._maintainers()).join(', ');
    if (v.enforced) return { kind: 'access', who, enforced: true };
    if (!opts.quiet) {
      const p = fp || target, now = Date.now();
      if (now - (this.accessNotices.get(p) ?? 0) >= ACCESS_NOTICE_MS) {
        if (this.accessNotices.size > 64) for (const [k, ts] of this.accessNotices) if (now - ts >= ACCESS_NOTICE_MS) this.accessNotices.delete(k);
        this.accessNotices.set(p, now); new Notice(getT().accessNotice(who));
      }
    }
    return null;
  }

  refusalOf(op, items, toOf = () => null, opts = {}) { for (const i of items) { const r = this.mayChange(op, i, toOf(i), opts); if (r) return r; } return null; }

  moveRefusal(items, target, archive = false, opts = {}) {
    const base = !target ? '' : typeof target === 'string' ? (target === '/' ? '' : target) : isRoot(target) ? '' : (target.path ?? '');
    if (!base && !this.isMaintainer() && !archive) return { kind: 'top' };
    const arch = archive ? (typeof archive === 'string' ? archive : (this.plugin.archivePath?.() || this.plugin.settings?.archive || '')) : '';
    return this.refusalOf(archive ? 'archive' : 'drop', items, (i) => (arch && !inside(i.path, arch) ? `${arch}/${i.path}` : base ? `${base}/${i.name}` : i.name), opts);
  }

  refusalText(r) {
    if (!r) return '';
    if (r === 'top' || r?.kind === 'top') return this.topText();
    if (r === 'protected' || r?.kind === 'protected') return this.protectedText();
    if (r?.kind === 'access') return getT().accessOnly(r.who || this._maintainers().join(', '));
    if (typeof r === 'string' && r.startsWith('access:')) return getT().accessOnly(r.slice(7).split(',').map((s) => s.trim()).filter(Boolean).join(', ') || this._maintainers().join(', '));
    return String(r);
  }

  noticeRefusal(r) { const tx = this.refusalText(r); if (tx) new Notice(tx); }
  _markerFile(f) { const x = this.app.vault?.getAbstractFileByPath?.(`${f.path}/${MEMBER_MARKER}`); return x instanceof TFile ? x : null; }
  _memberRoot() { const n = this.plugin.settings.memberRoot; if (!n) return null; const ex = this.app.vault?.getAbstractFileByPath?.(n); return ex instanceof TFolder ? ex : (this.app.vault?.getRoot?.()?.children ?? []).find((c) => c instanceof TFolder && c.name.toLowerCase() === n.toLowerCase()) ?? null; }

  fallbackFolder() {
    const login = this.actorLogin(), root = login ? this._memberRoot() : null;
    if (!root) return null;
    for (const p of this.ownFolders.get(login) ?? []) { const f = this.app.vault?.getAbstractFileByPath?.(p); if (f instanceof TFolder) return f; }
    for (const q = [root]; q.length;) {
      for (const c of q.shift().children ?? []) {
        if (!(c instanceof TFolder)) continue;
        const mf = this._markerFile(c), cm = mf && this.memberMarkers.get(mf.path);
        const owner = (cm && cm.mtime === (mf.stat?.mtime ?? 0) ? cm.login : null) ?? memberLoginFromFolderName(c.name);
        if (owner === login) return c;
        if (!owner) q.push(c);
      }
    }
    return null;
  }

  async showMemberFolders() {
    const { plugin } = this, login = this.actorLogin(), root = login && !plugin.unloading ? this._memberRoot() : null;
    if (!root) return;
    const gen = ++this.memberGeneration, owned = new Map(), q = [root];
    let slice = performance.now();
    while (q.length) {
      for (const c of q.shift().children ?? []) {
        if (!(c instanceof TFolder)) continue;
        let owner = null;
        const mf = this._markerFile(c);
        if (mf) {
          const mt = mf.stat?.mtime ?? 0, cm = this.memberMarkers.get(mf.path);
          if (cm && cm.mtime === mt) owner = cm.login;
          else {
            let tx = ''; try { tx = typeof this.app.vault.cachedRead === 'function' ? await this.app.vault.cachedRead(mf) : await this.app.vault.adapter.read(mf.path); } catch {}
            try { owner = normLogin(JSON.parse(tx)?.login); } catch { owner = null; }
            this.memberMarkers.set(mf.path, { mtime: mt, login: owner });
          }
        }
        owner ??= memberLoginFromFolderName(c.name);
        if (owner) (owned.get(owner) ?? (owned.set(owner, []), owned.get(owner))).push(c); else q.push(c);
        if (performance.now() - slice >= YIELD_MS) { await yieldToFrame(); slice = performance.now(); }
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
  forgetOwners() { this.owners = undefined; this.ownerTips.clear(); }

  _ownerRules() {
    if (this.owners !== undefined) return this.owners;
    this.owners = null;
    try {
      const rs = this.identityApi()?.access?.rules?.();
      if (rs && typeof rs === 'object') {
        this.owners = new Map();
        for (const [k, r] of Object.entries(rs)) {
          if (!k.endsWith('/') || !r || typeof r !== 'object') continue;
          const owners = Array.isArray(r.owners) ? r.owners.filter((l) => typeof l === 'string' && l) : [], duty = typeof r.duty === 'string' ? r.duty.trim().slice(0, 200) : '';
          if (owners.length || duty) this.owners.set(k.slice(0, -1).toLowerCase(), { owners, duty });
        }
      }
    } catch (e) { this.owners = null; this.report('warn', 'access.rules', undefined, { error: errorInfo(e) }); }
    return this.owners;
  }

  _ownerTip(fp) {
    const key = String(fp).replace(/\/$/, '').toLowerCase();
    if (this.ownerTips.has(key)) return this.ownerTips.get(key);
    let tip = '';
    try {
      const api = this.identityApi()?.access, rule = typeof api?.effective === 'function' ? api.effective(fp) : null;
      if (rule) {
        const t = getT(), rs = this._ownerRules(), duty = typeof rule.duty === 'string' ? rule.duty.trim().slice(0, 200) : '', named = new Set(), groups = [];
        const pairs = rs
          ? [...(rule.sources?.owners ?? [])].reverse().map((s) => { const sp = String(s).replace(/\/$/, ''); return [sp, rs.get(sp.toLowerCase())?.owners ?? []]; })
          : [[String(rule.sources?.owners?.at?.(-1) ?? '').replace(/\/$/, ''), Array.isArray(rule.owners) ? rule.owners.filter((l) => typeof l === 'string' && l) : []]];
        for (const [sp, ls] of pairs) {
          const add = ls.filter((l) => !named.has(l));
          for (const l of add) named.add(l);
          if (add.length) { const who = this.handles(add); groups.push(sp && sp.toLowerCase() !== key ? t.ownersFrom(who, sp) : who); }
        }
        if (groups.length || duty) tip = t.ownersTip(groups.join(t.ownersSeparator), duty);
      }
    } catch (e) { tip = ''; this.report('warn', 'access.effective', undefined, { path: String(fp), error: errorInfo(e) }); }
    this.ownerTips.set(key, tip);
    return tip;
  }

  paintRowMeta(row) {
    const p = row?.dataset?.path;
    if (!p) return;
    const tip = (typeof this.plugin.vaultItem === 'function' ? this.plugin.vaultItem(p) instanceof TFolder : true) ? this._ownerTip(p) : '';
    if ((row.dataset.orbitOwnersTip ?? '') === tip) return;
    row.dataset.orbitOwnersTip = tip;
    if (tip) setTooltip?.(row, tip, { placement: 'right' }); else row.removeAttribute?.('aria-label');
  }

  addSingleItemMenus(menu, item, own) {
    const t = getT(), run = (tag, fn, data) => { try { fn()?.catch?.((e) => this.report('warn', tag, undefined, { ...data, error: errorInfo(e) })); } catch (e) { this.report('warn', tag, undefined, { ...data, error: errorInfo(e) }); } };
    const access = this.identityApi()?.access, projApi = this.projectsApi();
    if (typeof access?.openDialog === 'function') menu.addItem((mi) => own(mi).setSection('action').setTitle(t.accessMenu).setIcon('shield').onClick(() => run('access.dialog', () => access.openDialog(item.path), { path: item.path })));
    const proj = item instanceof TFolder && typeof projApi?.projectOf === 'function' && typeof projApi?.open === 'function' ? (() => { try { return projApi.projectOf(item.path); } catch { return null; } })() : null;
    const bound = typeof proj?.folder === 'string' ? proj.folder.replace(/^\/+|\/+$/g, '') : '';
    if (bound && bound.toLowerCase() === item.path.toLowerCase()) menu.addItem((mi) => own(mi).setSection('action').setTitle(t.projectMenu).setIcon('folder-git-2').onClick(() => run('projects.open', () => projApi.open({ project: typeof proj.id === 'string' ? proj.id : proj }))));
  }

  guardMenu(menu, items) {
    if (!Array.isArray(menu?.items) || !items?.length) return;
    const mem = new Map(), ref = (op) => mem.get(op) ?? (mem.set(op, Boolean(op === 'copy' ? items.some((i) => this.mayChange('create', null, i?.parent && !isRoot(i.parent) ? i.parent.path : '', { quiet: true })) : this.refusalOf(op, items, undefined, { quiet: true }))), mem.get(op));
    for (const mi of menu.items) if (!mi.splitExplorerOwn) { const op = obsidianMenuOperation(mi); if (op && ref(op)) mi.setDisabled?.(true); }
  }

  actorField() { const v = this.actorLogin() || this.plugin.settings.author; return v ? { key: 'author', value: v } : null; }
  entryActorName(e) { return e?.author || null; }
}

module.exports = {
  DEFAULTS, TEAM_SWITCHER, switcherExamples, sanitizeSettings, teamSharing,
  gitConfigUserEmail, inProtection, parseProtection, memberLoginFromFolderName, obsidianMenuOperation, PolicyController,
};
