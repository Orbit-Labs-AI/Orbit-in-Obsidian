'use strict';

const { MarkdownView, Plugin, debounce } = require('obsidian');
const { lang, setLanguage } = require('./strings');
const { applyStyle, setCardWidth } = require('./render');
const { matchLinkLine } = require('./links');
const { PROVIDERS, resolve } = require('./registry');
const { CardStore } = require('./store');
const { DEFAULTS, DETECT_KEYS, sanitizeSettings, TweetCardSettingTab } = require('./settings');
const { refreshCards, editorExtension } = require('./live-preview');
const { renderLinks } = require('./reading-view');
const { pasteLink } = require('./paste');
const { managedMarkers, lineMenu, toggleLine, switchNoteLine, resizeNoteLine } = require('./menu');
const { addControls, listen } = require('./controls');

const NEAR_MARGIN = '600px 0px';
const OFFLINE_KEY = 'orbit-tweet-card-offline';
const RETRYABLE = new Set(['error', 'refused']);
const REPORT_ERR = /^(timeout|rate-limited|projects-miss|(syndication )?HTTP \d+)$/;
const CMD_LABELS = [
  ['refresh-cards', 'refresh'],
  ['toggle-line-card', 'toggleLine'],
  ['line-card-menu', 'lineMenu'],
];
const PROJECTS_REASONS = new Set(['cards', 'items', 'lists']);

const agentErr = (msg, code) => Object.assign(new Error(msg), { code });
const sameAnswer = (a, b) => b?.state === 'ok' && JSON.stringify(a.data) === JSON.stringify(b.data);

function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || !(Number(sink.version) >= 1) || typeof sink.push !== 'function') return;
  const id = plugin.manifest?.id || 'orbit-tweet-card';
  try {
    if (plugin.diagnosticsAttached !== sink) {
      sink.attach?.(id);
      plugin.diagnosticsAttached = sink;
    }
    sink.push({ plugin: id, build: plugin.manifest?.version, level, event, ms, data });
  } catch {
    plugin.diagnosticsAttached = null;
  }
}

class TweetCardPlugin extends Plugin {
  onload() {
    Object.assign(this, {
      settings: sanitizeSettings(null),
      hydrated: false,
      renderedBeforeReady: false,
      _managedVault: false,
      epochs: Object.fromEntries(PROVIDERS.map((p) => [p.id, 0])),
      waiting: new Map(),
      hosts: new Set(),
      nearObservers: new Map(),
      listening: new Map(),
      timers: new Set(),
      writeChain: Promise.resolve(),
      heightTimer: null,
    });
    this.saveCache = debounce(() => this.writeCacheWhenIdle(), 2000, true);
    this.store = new CardStore(null, () => this.saveCache(), undefined, () => this.scheduleHeightSave());
    this.store.app = this.app;
    this.store.report = (ms, st, err, prov) => this.reportFetch(ms, st, err, prov);
    this.heights = this.store.heights;
    const savedOffline = this.app.loadLocalStorage?.(OFFLINE_KEY);
    this.offline = savedOffline === true || savedOffline === 'true';
    this.commandLabels = CMD_LABELS.map(([id, lbl]) => [
      this.addCommand({
        id,
        name: lang.T[lbl],
        ...(id === 'refresh-cards'
          ? { callback: () => this.refreshCardsOf(this.app.workspace.getActiveViewOfType(MarkdownView)?.getViewData() ?? '') }
          : id === 'toggle-line-card'
            ? { editorCheckCallback: (c, ed, info) => toggleLine(this, c, ed, info) }
            : { editorCheckCallback: (c, ed) => lineMenu(this, c, ed) }),
      }),
      lbl,
    ]);
    const ws = this.app.workspace;
    const on = (ev, fn) => this.registerEvent(ws.on(ev, fn));
    this.registerEditorExtension(editorExtension(this));
    this.registerMarkdownPostProcessor((el, ctx) => renderLinks(this, el, ctx));
    on('editor-paste', (e, ed, info) => pasteLink(this, e, ed, info));
    this.addSettingTab(this.settingTab = new TweetCardSettingTab(this.app, this));
    on('window-open', (w, o) => {
      const d = o?.document || w?.doc || w?.document;
      if (!d) return;
      applyStyle(d, this.settings);
      listen(this, d);
    });
    on('window-close', (w, o) => {
      const target = o || w?.win || w;
      if (target) this.windowClosed(target);
    });
    for (const ev of ['identity:preferences', 'language:changed', 'identity:loaded', 'identity:changed', 'sync:team-settings']) {
      on(`orbit-${ev}`, () => this.suiteChanged());
    }
    on('orbit-projects:changed', (d) => this.projectsChanged(d));
    on('orbit-access:changed', () => this.refreshControls());
    this.api = { request: (input) => this.agentRequest(input) };
    this.applySettings();
    this.restyle();
    for (const d of this.documents()) listen(this, d);
    this.ready = this.hydrate();
  }

  async hydrate() {
    const [saved, cache] = await Promise.all([this.readSettings(), this.readCacheFile()]);
    if (this.unloaded) return;
    this.settings = sanitizeSettings(saved.data.settings);
    this.settingsUnreadable = saved.failed;
    const legacy = cache.missing && saved.data.cache ? CardStore.migrate(saved.data.cache) : null;
    this.store.hydrate(legacy || cache.saved);
    this.projectsConnection = this.projectsConnected();
    this.applySettings();
    this.hydrated = true;
    this.restyle();
    if (legacy) void this.moveCache(saved.data);
    else if (this.store.savedCount > this.store.limit) this.saveCache();
    void this.probeManagedVault();
    if (this.renderedBeforeReady) this.refreshViews('detect');
    this.redrawSettings();
  }

  async readSettings() {
    try {
      return { data: (await this.loadData()) || {}, failed: false };
    } catch (err) {
      diagnose(this, 'warn', 'tweet-card.settings-read', undefined, { name: err?.name });
      return { data: {}, failed: true };
    }
  }

  cachePath() {
    return `${this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/cache.json`;
  }

  async readCacheFile() {
    const adapter = this.app.vault.adapter;
    const path = this.cachePath();
    try {
      if (!(await adapter.exists(path))) return { saved: null, missing: true };
      return { saved: JSON.parse(await adapter.read(path)), missing: false };
    } catch (err) {
      diagnose(this, 'warn', 'tweet-card.cache-read', undefined, { name: err?.name });
      return { saved: null, missing: false };
    }
  }

  async moveCache(data) {
    try {
      await this.writeCache();
      const { cache: _cache, ...rest } = data;
      await this.saveData(rest);
    } catch (err) {
      diagnose(this, 'warn', 'tweet-card.cache-move', undefined, { name: err?.name });
    }
  }

  writeCache() {
    if (!this.hydrated) return Promise.resolve();
    const run = async () => {
      try {
        await this.app.vault.adapter.write(this.cachePath(), this.store.serialize());
      } catch (err) {
        diagnose(this, 'warn', 'tweet-card.cache-write', undefined, { name: err?.name });
      }
    };
    return (this.writeChain = (this.writeChain || Promise.resolve()).then(run, run));
  }

  scheduleHeightSave() {
    if (this.unloaded || this.heightTimer) return;
    this.heightTimer = setTimeout(() => {
      this.heightTimer = null;
      if (!this.unloaded) this.saveCache();
    }, 30e3);
    this.heightTimer.unref?.();
  }

  async saveSettings() {
    await this.ready;
    if (!this.settingsUnreadable && !this.unloaded) await this.saveData({ settings: this.settings });
  }

  setOffline(on) {
    this.offline = on;
    this.app.saveLocalStorage?.(OFFLINE_KEY, on ? 'true' : null);
    this.applySettings();
    this.refreshViews('content');
  }

  identityLanguage() {
    try {
      const l = this.app.plugins?.plugins?.['orbit-identity']?.api?.preferences?.()?.language;
      return typeof l === 'string' && l ? (/^zh/i.test(l) ? 'zh' : 'en') : null;
    } catch {
      return null;
    }
  }

  teamSettings() {
    let info;
    try { info = this.app.plugins?.plugins?.['orbit-sync']?.api?.teamSettings?.(this.manifest.id); } catch { return null; }
    if (!info?.managed) return null;
    const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    const loc = arr(info.local);
    const ks = info.policy === 'keys' ? arr(info.keys) : null;
    const has = (l, k) => l.includes('settings') || l.includes(`settings.${k}`);
    const shared = Object.keys(DEFAULTS).filter((k) => (!ks || has(ks, k)) && !has(loc, k));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: arr(info.maintainers) } : null;
  }

  suiteChanged() {
    if (this.unloaded || !this.hydrated) return;
    const prev = lang.locale;
    this.applySettings();
    if (lang.locale !== prev) this.refreshViews('content');
    this.redrawSettings();
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  async onExternalSettingsChange() {
    await this.ready;
    if (this.unloaded || !this.hydrated) return;
    let saved;
    try { saved = await this.loadData(); } catch (err) { console.error('[Tweet Card] settings read failed', err); return; }
    const next = sanitizeSettings(saved?.settings);
    const changed = Object.keys(next).filter((k) => next[k] !== this.settings[k]);
    if (!changed.length) return;
    this.settings = next;
    this.applySettings();
    this.restyle();
    this.refreshViews(changed.some((k) => DETECT_KEYS.includes(k)) ? 'detect' : 'content');
    this.redrawSettings();
  }

  skips(path) {
    if (!this.settings.skipArchive || typeof path !== 'string' || !path) return false;
    return path.split('/').some((p) => /^archive$/i.test(p)) || this.app.metadataCache?.isUserIgnored?.(path) === true;
  }

  onunload() {
    this.unloaded = true;
    this.unloading = true;
    if (this.heightTimer) {
      clearTimeout(this.heightTimer);
      this.heightTimer = null;
      this.saveCache?.();
    }
    this.saveCache?.run?.();
    if (this.idleWrite) {
      const { win, handle } = this.idleWrite;
      this.idleWrite = null;
      win.cancelIdleCallback?.(handle);
      void this.writeCache();
    }
    this.store?.dispose();
    for (const t of this.timers || []) clearTimeout(t);
    this.timers?.clear();
    for (const o of this.nearObservers?.values() || []) o.disconnect();
    this.nearObservers?.clear();
    this.waiting?.clear();
    this.hosts?.clear();
    for (const d of this.listening?.values() || []) d();
    this.listening?.clear();
    for (const d of this.documents()) applyStyle(d, null);
    const sink = this.diagnosticsAttached;
    this.diagnosticsAttached = null;
    if (sink) Promise.resolve().then(() => sink.detach?.(this.manifest?.id || 'orbit-tweet-card')).catch(() => {});
  }

  async probeManagedVault() {
    const adapter = this.app?.vault?.adapter;
    if (typeof adapter?.exists !== 'function') return;
    for (const path of managedMarkers()) {
      let found = false;
      try { found = await adapter.exists(path); } catch {}
      if (this.unloaded) return;
      if (!found) continue;
      if (!this._managedVault) {
        this._managedVault = true;
        this.refreshControls();
      }
      return;
    }
  }

  applySettings() {
    setLanguage(this.identityLanguage() ?? this.settings.language);
    const prev = this.store.limit;
    this.store.limit = this.settings.cacheSize;
    this.store.staleAfter = this.settings.refreshHours * 3600e3;
    this.store.offline = this.offline;
    this.store.trim();
    if (this.hydrated && this.store.limit < prev) this.saveCache();
    const prefix = this.manifest?.name ? `${this.manifest.name}: ` : '';
    for (const [cmd, lbl] of this.commandLabels || []) {
      if (cmd) cmd.name = `${prefix}${lang.T[lbl]}`;
    }
  }

  reportFetch(ms, state, err, provider) {
    if (state === 'error') {
      diagnose(this, 'warn', 'tweet-card.fetch-error', ms, {
        provider,
        name: err?.name,
        message: REPORT_ERR.test(err?.message) ? err.message : undefined,
      });
    } else if (state === 'refused') {
      diagnose(this, 'info', 'tweet-card.fetch-refused', ms, { provider });
    } else if (ms >= 3000) {
      diagnose(this, 'perf', 'tweet-card.fetch', ms, { provider, state });
    }
  }

  unwatch(host) {
    if (!host) return;
    for (const o of this.nearObservers.values()) o.unobserve(host);
    this.waiting.delete(host);
    this.hosts.delete(host);
  }

  mount(host, ref, onChange, where, width = null, opts = {}) {
    const card = { ref, where, width, onChange, shown: null };
    host.orbitCard = card;
    this.waiting.delete(host);
    setCardWidth(host, width, ref.provider.minWidth);
    if (!where?.view) this.hosts.add(host);
    const force = Boolean(opts?.force);
    const { provider } = ref;
    const current = () => host.orbitCard === card && !this.unloaded;
    const show = (res) => {
      if (!current()) return;
      card.shown = res;
      if (!res) provider.renderLoading(host, ref);
      else if (res.state === 'ok') provider.render(host, res.data, this.settings, ref);
      else provider.renderStatus(host, res.state, ref, RETRYABLE.has(res.state) ? () => this.retry(host) : null);
      addControls(this, host);
      card.onChange?.();
    };
    const kept = force && opts?.keep?.state === 'ok' ? opts.keep : null;
    const known = force ? kept : (provider.local?.(ref, this.app) || this.store.peek(ref) || (this.offline ? { state: 'offline' } : null));
    if (kept) card.shown = kept;
    else show(known);
    if (!force && known && !known.stale) return;
    const load = () => {
      if (!current() || (where?.view && !host.isConnected)) return;
      this.store.load(ref, { force }).then((res) => {
        if (!known || res.state === 'ok') show(res);
      });
    };
    if (!where?.view) this.whenNear(host, load);
    else if (where.settle && !force) this.later(load, 500);
    else Promise.resolve().then(load);
  }

  remount(host, opts) {
    const card = host.orbitCard;
    if (card) this.mount(host, card.ref, card.onChange, card.where, card.width, opts);
  }

  retry(host) {
    const card = host.orbitCard;
    if (!card) return;
    this.store.failures.delete(card.ref.id);
    this.remount(host, { force: true });
  }

  later(task, ms) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      task();
    }, ms);
    this.timers.add(timer);
  }

  whenNear(host, load) {
    const obs = this.nearObserversFor(host);
    if (!obs.length) return load();
    this.waiting.set(host, load);
    for (const o of obs) o.observe(host);
  }

  nearObserversFor(host) {
    const win = host?.ownerDocument?.defaultView;
    if (!win) return [];
    let obs = this.nearObservers.get(win);
    if (!obs && typeof win.IntersectionObserver === 'function') {
      obs = new win.IntersectionObserver((es) => this.nearViewChanged(es), { rootMargin: NEAR_MARGIN, scrollMargin: NEAR_MARGIN });
      this.nearObservers.set(win, obs);
    }
    return obs ? [obs] : [];
  }

  nearViewChanged(entries) {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const load = this.waiting.get(e.target);
      for (const o of this.nearObservers.values()) o.unobserve(e.target);
      this.waiting.delete(e.target);
      load?.();
    }
  }

  windowClosed(win) {
    this.nearObservers.get(win)?.disconnect();
    this.nearObservers.delete(win);
    for (const h of [...this.hosts, ...this.waiting.keys()]) {
      if (h.ownerDocument?.defaultView === win) this.unwatch(h);
    }
    const doc = win?.document;
    const dispose = doc && this.listening.get(doc);
    if (dispose) {
      dispose();
      this.listening.delete(doc);
    }
  }

  writeCacheWhenIdle() {
    const win = typeof window !== 'undefined' ? window : null;
    if (this.unloading || typeof win?.requestIdleCallback !== 'function') {
      void this.writeCache();
      return;
    }
    if (this.idleWrite) return;
    this.idleWrite = {
      win,
      handle: win.requestIdleCallback(() => {
        this.idleWrite = null;
        void this.writeCache();
      }, { timeout: 5000 }),
    };
  }

  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((l) => {
      const d = l.view?.containerEl?.ownerDocument;
      if (d) docs.add(d);
    });
    return docs;
  }

  restyle() {
    for (const d of this.documents()) applyStyle(d, this.settings);
  }

  mountedHosts() {
    const found = new Set();
    for (const d of this.documents()) {
      for (const h of d.querySelectorAll?.('.tweet-card-host') || []) if (h.orbitCard) found.add(h);
    }
    for (const h of this.hosts) if (h.orbitCard) found.add(h);
    return [...found];
  }

  refreshControls() {
    if (this.unloaded) return;
    for (const h of this.mountedHosts()) addControls(this, h);
  }

  refreshViews(scope = 'content', providerId = null) {
    for (const id of Object.keys(this.epochs)) {
      if (!providerId || id === providerId) this.epochs[id] += 1;
    }
    this.app.workspace.iterateAllLeaves((l) => {
      const v = l.view;
      if (v?.getViewType?.() !== 'markdown') return;
      v.editor?.cm?.dispatch({ effects: refreshCards.of(null) });
      if (scope === 'detect') v.previewMode?.rerender(true);
    });
    if (scope === 'detect') {
      for (const h of [...this.hosts, ...this.waiting.keys()]) this.unwatch(h);
      return;
    }
    for (const h of [...this.hosts]) {
      if (!providerId || h.orbitCard?.ref.provider.id === providerId) this.remount(h);
    }
  }

  projectsConnected() {
    try { return this.app.plugins?.plugins?.['orbit-projects']?.api?.connected?.() === true; } catch { return false; }
  }

  projectsChanged(detail) {
    if (this.unloaded || !this.hydrated) return;
    const reason = typeof detail?.reason === 'string' ? detail.reason : '';
    const connected = this.projectsConnected();
    const flipped = connected !== this.projectsConnection;
    this.projectsConnection = connected;
    if (reason === 'connection' || (!reason && flipped)) {
      for (const id of [...this.store.failures.keys()]) if (id.startsWith('github:')) this.store.failures.delete(id);
      this.refreshViews('content', 'github');
      return;
    }
    if (reason && !PROJECTS_REASONS.has(reason)) return;
    const keys = reason && Array.isArray(detail.keys) && detail.keys.length
      ? new Set(detail.keys.map((k) => String(k).toLowerCase()))
      : null;
    for (const h of this.mountedHosts()) {
      const { ref, shown } = h.orbitCard;
      if (ref.provider.id !== 'github' || (keys && !keys.has(ref.key.slice(ref.key.indexOf(':') + 1)))) continue;
      const ans = ref.provider.local?.(ref, this.app);
      if (ans && !sameAnswer(ans, shown)) this.remount(h);
    }
  }

  cardIdsOf(text) {
    const ids = new Set();
    for (const line of String(text).split('\n')) {
      const m = matchLinkLine(line, this.settings.namedLinks);
      const ref = m && resolve(m.url, m.title === 'card');
      if (ref) ids.add(ref.id);
    }
    return ids;
  }

  refreshCardsOf(text) {
    const ids = this.cardIdsOf(text);
    this.store.forget([...ids]);
    for (const h of this.mountedHosts()) {
      if (ids.has(h.orbitCard.ref.id)) this.remount(h, { force: true, keep: h.orbitCard.shown });
    }
    return ids.size;
  }

  async agentRequest(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.operation !== 'string') {
      throw agentErr('Provide a request object with operation.', 'invalid');
    }
    const { CARDS_REQUEST_FIELDS } = require('./request-fields');
    const fields = Object.hasOwn(CARDS_REQUEST_FIELDS, input.operation) ? CARDS_REQUEST_FIELDS[input.operation] : null;
    if (!fields) throw agentErr('Unknown operation.', 'UNKNOWN_OPERATION');
    const unknown = Object.keys(input).filter((k) => !fields.includes(k));
    if (unknown.length) throw agentErr(`Unknown fields: ${unknown.join(', ')}.`, 'invalid');
    if (typeof input.path !== 'string' || !/\.md$/i.test(input.path)) throw agentErr('Invalid Markdown path.', 'invalid');
    await this.ready;
    if (input.operation === 'cards.refresh') {
      const file = this.app.vault.getAbstractFileByPath(input.path);
      if (!file || !('extension' in file)) throw agentErr('No note at this path.', 'not-found');
      return { cards: this.refreshCardsOf(await this.app.vault.cachedRead(file)) };
    }
    if (!Number.isInteger(input.line) || input.line < 1) throw agentErr('Invalid line.', 'invalid');
    if (input.operation === 'cards.switch') {
      if (typeof input.card !== 'boolean') throw agentErr('Invalid card flag.', 'invalid');
      return { changed: await switchNoteLine(this, input.path, input.line, input.card) };
    }
    if (input.operation === 'cards.resize') {
      if (input.width !== null && !(Number.isInteger(input.width) && input.width >= 100 && input.width <= 4000)) {
        throw agentErr('Invalid width.', 'invalid');
      }
      return { changed: await resizeNoteLine(this, input.path, input.line, input.width) };
    }
    throw agentErr('Unknown operation.', 'UNKNOWN_OPERATION');
  }
}

module.exports = TweetCardPlugin;
