'use strict';

const { MarkdownView, Notice, Plugin, debounce } = require('obsidian');
const { configureI18n, t } = require('../../orbit-core/runtime/i18n');
const { readPluginData, savePluginData, SETTINGS_NOT_SAVED } = require('../../orbit-core/runtime/plugin-data');
const { lang, setLanguage } = require('./strings');
const { applyStyle, setCardWidth, tryGet, pluginApi, link } = require('./render');
const { protectedLines, matchLinkLine, fetchable } = require('./links');
const { CardStore } = require('./store');
const { DEFAULTS, DETECT_KEYS, sanitizeSettings, TweetCardSettingTab } = require('./settings');
const { refreshCards, editorExtension, renderLinks, pasteLink } = require('./live-preview');
const {
  managedMarkers, lineMenu, toggleLine, switchCard, resizeCard,
  switchNoteLine, resizeNoteLine, addControls, listen,
} = require('./controls');

const NEAR_MARGIN = '600px 0px';
const OFFLINE_KEY = 'orbit-tweet-card-offline';
const RETRYABLE = new Set(['error', 'refused']);
const REPORT_ERR = /^(timeout|rate-limited|projects-miss|(syndication )?HTTP \d+)$/;
const PROJECTS_REASONS = new Set(['cards', 'items', 'lists']);
const SUITE_EVENTS = ['identity:preferences', 'language:changed', 'identity:loaded', 'identity:changed', 'sync:team-settings'];

const agentErr = (msg, code) => Object.assign(new Error(msg), { code });
const sameAnswer = (a, b) => b?.state === 'ok' && JSON.stringify(a.data) === JSON.stringify(b.data);
const nameOf = (id) => id.slice(id.lastIndexOf(':') + 1);
const identityActor = (app) => tryGet(() => pluginApi(app, 'orbit-identity')?.getActor?.()) || '';

class TweetCardPlugin extends Plugin {
  onload() {
    configureI18n(() => lang.locale);
    Object.assign(this, {
      settings: sanitizeSettings(null), hydrated: false, renderedBeforeReady: false, _managedVault: null,
      epochs: { x: 0, github: 0, web: 0 },
      waiting: new Map(), hosts: new Set(), nearObservers: new Map(), listening: new Map(), timers: new Set(),
      writeChain: Promise.resolve(), heightTimer: null,
    });
    this.saveCache = debounce(() => this.writeCacheWhenIdle(), 2000, true);
    this.store = new CardStore(null, () => this.saveCache(), undefined, () => this.scheduleHeightSave());
    this.store.app = this.app;
    this.store.report = (ms, st, err, prov) => this.reportFetch(ms, st, err, prov);
    this.heights = this.store.heights;
    const off = this.app.loadLocalStorage?.(OFFLINE_KEY);
    this.offline = off === true || off === 'true';
    const cmds = [
      ['refresh-cards', 'refresh', {
        callback: () => this.refreshCardsOf(this.app.workspace.getActiveViewOfType(MarkdownView)?.getViewData() ?? ''),
      }],
      ['toggle-line-card', 'toggleLine', { editorCheckCallback: (c, ed, info) => toggleLine(this, c, ed, info) }],
      ['line-card-menu', 'lineMenu', { editorCheckCallback: (c, ed) => lineMenu(this, c, ed) }],
    ];
    this.commandLabels = cmds.map(([id, lbl, spec]) => [this.addCommand({ id, name: lang.T[lbl], ...spec }), lbl]);
    this.registerEditorExtension(editorExtension(this));
    this.registerMarkdownPostProcessor(require('../../orbit-core/runtime/post-processor').guardedPostProcessor(this.app, this.manifest?.id || 'orbit-tweet-card', (el, ctx) => renderLinks(this, el, ctx)));
    this.addSettingTab((this.settingTab = new TweetCardSettingTab(this.app, this)));
    const events = [
      ['editor-paste', (e, ed, info) => this.paste(e, ed, info)],
      ['window-open', (w, o) => {
        const d = o?.document || w?.doc || w?.document;
        if (!d) return;
        applyStyle(d, this.settings);
        listen(this, d);
      }],
      ['window-close', (w, o) => {
        const target = o || w?.win || w;
        const doc = o?.document || w?.doc || w?.document;
        if (target || doc) this.windowClosed(target, doc);
      }],
      ['orbit-projects:changed', (d) => this.projectsChanged(d)],
      ['orbit-access:changed', () => this.refreshControls()],
      ...SUITE_EVENTS.map((ev) => [`orbit-${ev}`, () => this.suiteChanged(ev)]),
    ];
    for (const [ev, fn] of events) this.registerEvent(this.app.workspace.on(ev, fn));
    this.api = { request: (input) => this.agentRequest(input) };
    this.applySettings();
    for (const d of this.documents()) {
      applyStyle(d, this.settings);
      listen(this, d);
    }
    this.ready = this.hydrate();
  }

  paste(e, ed, info) { return pasteLink(this, e, ed, info); }
  switchCard(host, on) { return switchCard(this, host, on); }
  resizeCard(host, width) { return resizeCard(this, host, width); }
  fetchable(url) { return fetchable(url); }

  cachePath() { return `${this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/cache.json`; }

  diagnose(level, event, ms, data) {
    const sink = this.app?.orbitDiagnostics;
    if (!sink || !(Number(sink.version) >= 1) || typeof sink.push !== 'function') return;
    const id = this.manifest?.id || 'orbit-tweet-card';
    try {
      if (this.diagnosticsAttached !== sink) { sink.attach?.(id); this.diagnosticsAttached = sink; }
      sink.push({ plugin: id, build: this.manifest?.version, level, event, ms, data });
    } catch { this.diagnosticsAttached = null; }
  }

  warn(event, err) { this.diagnose('warn', event, undefined, { name: err?.name }); }

  async hydrate() {
    const adapter = this.app.vault.adapter;
    const cacheFile = this.cachePath();
    const readCache = async () => {
      try {
        return (await adapter.exists(cacheFile)) ? JSON.parse(await adapter.read(cacheFile)) : null;
      } catch (err) {
        this.warn('tweet-card.cache-read', err);
        return null;
      }
    };
    const [saved, cache] = await Promise.all([readPluginData(this), readCache()]);
    if (this.unloaded) return;
    this.settings = sanitizeSettings(saved.data?.settings);
    this.settingsUnreadable = saved.state === 'unreadable';
    const purge = this.store.hydrate(cache);
    this.projectsConnection = this.projectsConnected();
    this.actor = identityActor(this.app);
    this.hydrated = true;
    this.syncUi(this.renderedBeforeReady ? 'detect' : null);
    if (purge) void this.writeCache();
    else if (this.store.savedCount > this.store.limit) this.saveCache();
    await this.probeManagedVault();
  }

  syncUi(scope) { this.applySettings(); this.restyle(); if (scope) this.refreshViews(scope); this.redrawSettings(); }

  writeCache() {
    if (!this.hydrated) return Promise.resolve();
    const run = async () => {
      try { await this.app.vault.adapter.write(this.cachePath(), this.store.serialize()); }
      catch (err) { this.warn('tweet-card.cache-write', err); }
    };
    return (this.writeChain = (this.writeChain || Promise.resolve()).then(run, run));
  }

  scheduleHeightSave() {
    if (this.unloaded || this.heightTimer) return;
    this.heightTimer = setTimeout(() => { this.heightTimer = null; if (!this.unloaded) this.saveCache(); }, 30e3);
    this.heightTimer.unref?.();
  }

  async saveSettings() {
    await this.ready;
    if (this.unloaded || this.settingsUnreadable) return;
    try {
      const result = await savePluginData(this, { settings: { ...this.settings } });
      if (result === 'changed') await this.onExternalSettingsChange();
    } catch (error) {
      if (!this.unloaded) new Notice(error?.code === SETTINGS_NOT_SAVED ? t(error.message) : t('The settings were not saved: the settings file could not be written.'));
    }
  }

  setOffline(on) {
    this.offline = on;
    this.app.saveLocalStorage?.(OFFLINE_KEY, on ? 'true' : null);
    this.applySettings();
    this.refreshViews('content');
  }

  identityLanguage() {
    const l = tryGet(() => pluginApi(this.app, 'orbit-identity')?.preferences?.()?.language);
    return typeof l === 'string' && l ? (/^zh/i.test(l) ? 'zh' : 'en') : null;
  }

  teamSettings() {
    const info = tryGet(() => pluginApi(this.app, 'orbit-sync')?.teamSettings?.(this.manifest.id));
    if (!info?.managed) return null;
    const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    const loc = arr(info.local);
    const ks = info.policy === 'keys' ? arr(info.keys) : null;
    const has = (l, k) => l.includes('settings') || l.includes(`settings.${k}`);
    const shared = Object.keys(DEFAULTS).filter((k) => (!ks || has(ks, k)) && !has(loc, k));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: arr(info.maintainers) } : null;
  }

  redrawSettings() { if (this.settingTab?.containerEl?.isConnected) this.settingTab.display(); }

  suiteChanged(ev) {
    if (this.unloaded || !this.hydrated) return;
    if (ev === 'identity:changed') {
      const actor = identityActor(this.app);
      if (actor !== this.actor || (!actor && this.projectsConnection)) {
        this.actor = actor;
        this.projectsChanged({ reason: 'connection' });
      }
    }
    const prev = lang.locale;
    this.applySettings();
    if (lang.locale !== prev) this.refreshViews('content');
    this.redrawSettings();
  }

  async onExternalSettingsChange() {
    await this.ready;
    if (this.unloaded || !this.hydrated) return;
    const { state, data } = await readPluginData(this);
    if (this.unloaded) return;
    this.settingsUnreadable = state === 'unreadable';
    if (this.settingsUnreadable) return;
    const next = sanitizeSettings(data?.settings);
    const changed = Object.keys(next).filter((k) => next[k] !== this.settings[k]);
    if (!changed.length) return;
    this.settings = next;
    this.syncUi(changed.some((k) => DETECT_KEYS.includes(k)) ? 'detect' : 'content');
  }

  skips(path) {
    if (!this.settings.skipArchive || typeof path !== 'string' || !path) return false;
    return /(?:^|\/)archive(?:\/|$)/i.test(path) || this.app.metadataCache?.isUserIgnored?.(path) === true;
  }

  onunload() {
    this.unloaded = true;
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
    for (const h of this.hosts || []) this.unwatch(h);
    for (const t of this.timers || []) clearTimeout(t);
    for (const o of this.nearObservers?.values() || []) o.disconnect();
    for (const d of this.listening?.values() || []) d();
    for (const col of [this.timers, this.nearObservers, this.waiting, this.hosts, this.listening]) col?.clear();
    for (const d of this.documents()) applyStyle(d, null);
    const sink = this.diagnosticsAttached;
    this.diagnosticsAttached = null;
    if (sink) Promise.resolve().then(() => sink.detach?.(this.manifest?.id || 'orbit-tweet-card')).catch(() => {});
  }

  async probeManagedVault() {
    this.markerError = false;
    const vault = this.app.vault;
    let found = null;
    try {
      const markers = managedMarkers(this.app);
      if (markers.some(p => vault.getAbstractFileByPath?.(p))) found = true;
      else {
        const results = await Promise.all(markers.map(async p => vault.adapter.exists(p)));
        if (results.some(Boolean)) found = true;
        else if (results.every(v => v === false)) found = false;
      }
    } catch (err) {
      this.warn('tweet-card.vault-check', err);
    }
    if (this.unloaded) return;
    this.markerError = found === null;
    this._managedVault = found;
    if (!this.markerError) this.refreshControls();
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
      const message = REPORT_ERR.test(err?.message) ? err.message : undefined;
      this.diagnose('warn', 'tweet-card.fetch-error', ms, { provider, name: err?.name, message });
    } else if (state === 'refused') {
      this.diagnose('info', 'tweet-card.fetch-refused', ms, { provider });
    } else if (ms >= 3000) {
      this.diagnose('perf', 'tweet-card.fetch', ms, { provider, state });
    }
  }

  unwatch(host) {
    if (!host) return;
    for (const o of this.nearObservers.values()) o.unobserve(host);
    this.waiting.delete(host);
    this.hosts.delete(host);
    if (host.orbitCard?.ref.provider.id === 'github') {
      const { url } = host.orbitCard.ref;
      delete host.orbitCard;
      host.empty();
      link(host, url, 'external-link', url);
    }
  }

  mount(host, ref, onChange, where, width = null, opts = {}) {
    const card = { ref, where, width, onChange, shown: null };
    host.orbitCard = card;
    this.waiting.delete(host);
    setCardWidth(host, width, ref.provider.minWidth);
    if (!where?.view || ref.provider.id === 'github') this.hosts.add(host);
    const force = Boolean(opts?.force);
    const { provider } = ref;
    const current = () => host.orbitCard === card && !this.unloaded;
    const show = (res) => {
      if (!current()) return;
      card.shown = res;
      if (!res) provider.renderLoading(host, ref);
      else if (res.state === 'ok') provider.render(host, res.data, { ...this.settings, offline: this.offline }, ref);
      else provider.renderStatus(host, res.state, ref, RETRYABLE.has(res.state) ? () => this.retry(host) : null);
      addControls(this, host);
      card.onChange?.();
    };
    const kept = force && opts?.keep?.state === 'ok' ? opts.keep : null;
    const known = force
      ? kept
      : (provider.local?.(ref, this.app) || this.store.peek(ref) || (this.offline ? { state: 'offline' } : null));
    if (kept) card.shown = kept;
    else show(known);
    if (!force && known && !known.stale) return;
    const load = () => {
      if (!current() || (where?.view && !host.isConnected)) return;
      this.store.load(ref, { force }).then((res) => {
        if (!known || res.state === 'ok' || res.state === 'gone') show(res);
      });
    };
    if (!where?.view) this.whenNear(host, load);
    else if (where.settle && !force) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        load();
      }, 500);
      this.timers.add(t);
    } else Promise.resolve().then(load);
  }

  remount(host, opts) { const c = host.orbitCard; if (c) this.mount(host, c.ref, c.onChange, c.where, c.width, opts); }

  retry(host) { if (host.orbitCard) { this.store.failures.delete(host.orbitCard.ref.id); this.remount(host, { force: true }); } }

  whenNear(host, load) {
    const win = host?.ownerDocument?.defaultView;
    let obs = win && this.nearObservers.get(win);
    if (!obs && typeof win?.IntersectionObserver === 'function') {
      obs = new win.IntersectionObserver((es) => {
        for (const e of es) {
          if (!e.isIntersecting) continue;
          const fn = this.waiting.get(e.target);
          obs.unobserve(e.target);
          this.waiting.delete(e.target);
          fn?.();
        }
      }, { rootMargin: NEAR_MARGIN, scrollMargin: NEAR_MARGIN });
      this.nearObservers.set(win, obs);
    }
    if (!obs) return load();
    this.waiting.set(host, load);
    obs.observe(host);
  }

  windowClosed(win, doc = win?.document) {
    this.nearObservers.get(win)?.disconnect();
    this.nearObservers.delete(win);
    for (const h of [...this.hosts, ...this.waiting.keys()]) {
      const d = h.ownerDocument;
      if ((doc && d === doc) || (win && d?.defaultView === win) || d?.defaultView === null) this.unwatch(h);
    }
    const dispose = doc && this.listening.get(doc);
    if (dispose) { dispose(); this.listening.delete(doc); }
  }

  writeCacheWhenIdle() {
    const win = typeof window !== 'undefined' ? window : null;
    if (this.unloaded || typeof win?.requestIdleCallback !== 'function') {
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

  restyle() { for (const d of this.documents()) applyStyle(d, this.settings); }

  mountedHosts() {
    const found = new Set([...this.hosts].filter((h) => h.orbitCard));
    for (const d of this.documents()) for (const h of d.querySelectorAll?.('.tweet-card-host') || []) if (h.orbitCard) found.add(h);
    return [...found];
  }

  refreshControls() { if (!this.unloaded) for (const h of this.mountedHosts()) addControls(this, h); }

  refreshViews(scope = 'content', providerId = null) {
    const previous = scope === 'detect' ? [...this.hosts] : null;
    for (const id of Object.keys(this.epochs)) {
      if (!providerId || id === providerId) this.epochs[id] += 1;
    }
    this.app.workspace.iterateAllLeaves((l) => {
      const v = l.view;
      if (v?.getViewType?.() !== 'markdown') return;
      v.editor?.cm?.dispatch({ effects: refreshCards.of(null) });
      if (scope === 'detect') v.previewMode?.rerender(true);
    });
    if (previous) {
      for (const h of previous) {
        if (!this.hosts.has(h) || h.orbitCard?.where?.view) continue;
        if (h.isConnected) this.remount(h);
        else this.unwatch(h);
      }
      return;
    }
    for (const h of [...this.hosts]) {
      if (!providerId || h.orbitCard?.ref.provider.id === providerId) this.remount(h);
    }
  }

  projectsConnected() { return tryGet(() => pluginApi(this.app, 'orbit-projects')?.connected?.()) === true; }

  projectsChanged(detail) {
    if (this.unloaded || !this.hydrated) return;
    const reason = typeof detail?.reason === 'string' ? detail.reason : '';
    const connected = this.projectsConnected();
    const flipped = connected !== this.projectsConnection;
    this.projectsConnection = connected;
    if (reason === 'connection' || (!reason && flipped)) {
      this.store.invalidateRequests('github');
      return this.refreshViews('content', 'github');
    }
    if (reason === 'status' && detail.keys?.length) return this.askAgain(new Set(detail.keys));
    if (reason && !PROJECTS_REASONS.has(reason)) return;
    const keys = reason && Array.isArray(detail.keys) && detail.keys.length
      ? new Set(detail.keys.map((k) => String(k).toLowerCase()))
      : null;
    for (const h of this.mountedHosts()) {
      const { ref, shown } = h.orbitCard;
      if (ref.provider.id !== 'github' || (keys && !keys.has(nameOf(ref.key)))) continue;
      const ans = ref.provider.local?.(ref, this.app);
      if (ans && !sameAnswer(ans, shown)) this.remount(h);
    }
  }

  askAgain(names) {
    for (const id of this.store.failures.keys()) if (id.startsWith('github:') && names.has(nameOf(id))) this.store.failures.delete(id);
    for (const h of this.mountedHosts()) {
      const { ref } = h.orbitCard;
      if (ref.provider.id === 'github' && names.has(nameOf(ref.key))) this.remount(h);
    }
  }

  cardIdsOf(text) {
    const ids = new Set();
    let resolve = null;
    const lines = String(text).split('\n');
    const blocked = protectedLines(lines);
    for (let i = 0; i < lines.length; i += 1) {
      if (blocked[i]) continue;
      const m = matchLinkLine(lines[i], this.settings.namedLinks);
      const ref = m && (resolve ||= require('./registry').resolve)(m.url, m.title === 'card');
      if (ref) ids.add(ref.id);
    }
    return ids;
  }

  refreshCardsOf(text) {
    const ids = this.cardIdsOf(text);
    const unmounted = new Set(ids);
    for (const h of this.mountedHosts()) {
      const { ref, shown } = h.orbitCard;
      if (!ids.has(ref.id)) continue;
      unmounted.delete(ref.id);
      this.remount(h, { force: true, keep: shown });
    }
    this.store.forget(unmounted);
    return ids.size;
  }

  async agentRequest(input) {
    const req = (ok, msg, code = 'invalid') => {
      if (!ok) throw agentErr(msg, code);
    };
    req(input && typeof input === 'object' && !Array.isArray(input) && typeof input.operation === 'string', 'Provide a request object with operation.');
    const { CARDS_REQUEST_FIELDS } = require('./request-fields');
    const fields = Object.hasOwn(CARDS_REQUEST_FIELDS, input.operation) ? CARDS_REQUEST_FIELDS[input.operation] : null;
    req(fields, 'Unknown operation.', 'UNKNOWN_OPERATION');
    const unknown = Object.keys(input).filter((k) => !fields.includes(k));
    req(!unknown.length, `Unknown fields: ${unknown.join(', ')}.`);
    req(typeof input.path === 'string' && /\.md$/i.test(input.path), 'Invalid Markdown path.');
    await this.ready;
    if (input.operation === 'cards.refresh') {
      const file = this.app.vault.getAbstractFileByPath(input.path);
      req(file && 'extension' in file, 'No note at this path.', 'not-found');
      return { cards: this.refreshCardsOf(await this.app.vault.cachedRead(file)) };
    }
    req(Number.isInteger(input.line) && input.line >= 1, 'Invalid line.');
    if (input.operation === 'cards.switch') {
      req(typeof input.card === 'boolean', 'Invalid card flag.');
      return { changed: await switchNoteLine(this, input.path, input.line, input.card) };
    }
    if (input.operation === 'cards.resize') {
      const w = input.width;
      req(w === null || (Number.isInteger(w) && w >= 100 && w <= 4000), 'Invalid width.');
      return { changed: await resizeNoteLine(this, input.path, input.line, w) };
    }
    throw agentErr('Unknown operation.', 'UNKNOWN_OPERATION');
  }
}

module.exports = TweetCardPlugin;
