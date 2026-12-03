'use strict';

const { MarkdownView, Plugin, debounce } = require('obsidian');
const { lang, setLanguage } = require('./strings');
const { applyStyle, setCardWidth } = require('./render');
const { matchLinkLine } = require('./links');
const { fetchable } = require('./policy');
const { PROVIDERS, resolve } = require('./registry');
const { CardStore } = require('./store');
const { DEFAULTS, DETECT_KEYS, sanitizeSettings, TweetCardSettingTab } = require('./settings');
const { refreshCards, editorExtension } = require('./live-preview');
const { renderLinks } = require('./reading-view');
const { pasteLink } = require('./paste');
const { MANAGED_MARKERS, switchCard, resizeCard, lineMenu, toggleLine, switchNoteLine, resizeNoteLine } = require('./menu');
const { addControls, listen } = require('./controls');

const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
const PROJECTS_PLUGIN = 'orbit-projects';
const NEAR_VIEW_MARGIN = '600px 0px';
const SLOW_FETCH_MS = 3000;
const CACHE_WRITE_DEBOUNCE_MS = 2000;
const CACHE_WRITE_IDLE_MS = 5000;
const LIVE_PREVIEW_SETTLE_MS = 500;
const HOUR_MS = 3600e3;
const AGENT_WIDTH_RANGE_PX = Object.freeze([100, 4000]);
const CACHE_FILE = 'cache.json';
const OFFLINE_KEY = 'orbit-tweet-card-offline';
const REPORTABLE_FETCH_ERROR = /^(timeout|rate-limited|projects-miss|(syndication )?HTTP \d+)$/;
const RETRYABLE_STATES = new Set(['error', 'refused']);
const COMMAND_LABELS = Object.freeze([['refresh-cards', 'refresh'], ['toggle-line-card', 'toggleLine'], ['line-card-menu', 'lineMenu']]);
const AGENT_FIELDS = Object.freeze({
  'cards.switch': ['operation', 'path', 'line', 'card'],
  'cards.resize': ['operation', 'path', 'line', 'width'],
  'cards.refresh': ['operation', 'path'],
});

function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || !(Number(sink.version) >= 1) || typeof sink.push !== 'function') return;
  const name = plugin.manifest?.id || 'orbit-tweet-card';
  try {
    if (plugin.diagnosticsAttached !== sink) {
      sink.attach?.(name);
      plugin.diagnosticsAttached = sink;
    }
    sink.push({ plugin: name, build: plugin.manifest?.version, level, event, ms, data });
  } catch {
    plugin.diagnosticsAttached = null;
  }
}

function agentError(message, code) {
  return Object.assign(new Error(message), { code });
}

function sameAnswer(answer, shown) {
  return shown?.state === 'ok' && JSON.stringify(answer.data) === JSON.stringify(shown.data);
}

class TweetCardPlugin extends Plugin {
  onload() {
    this.settings = sanitizeSettings(null);
    this.hydrated = false;
    this.renderedBeforeReady = false;
    this.epochs = Object.fromEntries(PROVIDERS.map((provider) => [provider.id, 0]));
    this.waiting = new Map();
    this.hosts = new Set();
    this.nearObservers = new Map();
    this.listening = new Map();
    this.timers = new Set();
    this._managedVault = false;
    this.saveCache = debounce(() => this.writeCacheWhenIdle(), CACHE_WRITE_DEBOUNCE_MS, true);
    this.store = new CardStore(null, () => this.saveCache());
    this.store.app = this.app;
    this.store.report = (ms, state, error, provider) => this.reportFetch(ms, state, error, provider);
    this.heights = this.store.heights;
    this.offline = this.readOffline();
    this.commandLabels = COMMAND_LABELS.map(([id, label]) => [this.addCommand({ id, name: lang.T[label], ...this.commandCallbacks(id) }), label]);
    this.registerEditorExtension(editorExtension(this));
    this.registerMarkdownPostProcessor((el, ctx) => renderLinks(this, el, ctx));
    this.registerEvent(this.app.workspace.on('editor-paste', (evt, editor, info) => this.paste(evt, editor, info)));
    this.addSettingTab(this.settingTab = new TweetCardSettingTab(this.app, this));
    this.registerEvent(this.app.workspace.on('window-open', (win, windowObj) => {
      const doc = windowObj?.document || win?.doc || win?.document;
      if (!doc) return;
      applyStyle(doc, this.settings);
      listen(this, doc);
    }));
    this.registerEvent(this.app.workspace.on('window-close', (win, windowObj) => {
      const targetWin = windowObj || win?.win || win;
      if (targetWin) this.windowClosed(targetWin);
    }));
    for (const name of ['orbit-identity:preferences', 'orbit-language:changed', 'orbit-identity:loaded', 'orbit-identity:changed', 'orbit-sync:team-settings']) {
      this.registerEvent(this.app.workspace.on(name, () => this.suiteChanged()));
    }
    this.registerEvent(this.app.workspace.on('orbit-projects:changed', (detail) => this.projectsChanged(detail)));
    this.registerEvent(this.app.workspace.on('orbit-access:changed', () => this.refreshControls()));
    this.api = { request: (input) => this.agentRequest(input) };
    this.applySettings();
    this.restyle();
    for (const doc of this.documents()) listen(this, doc);
    this.ready = this.hydrate();
  }

  commandCallbacks(id) {
    if (id === 'refresh-cards') return { callback: () => this.refetch() };
    if (id === 'toggle-line-card') return { editorCheckCallback: (checking, editor, info) => toggleLine(this, checking, editor, info) };
    return { editorCheckCallback: (checking, editor) => lineMenu(this, checking, editor) };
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
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.settings-read', undefined, { name: error?.name });
      return { data: {}, failed: true };
    }
  }

  cachePath() {
    return `${this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/${CACHE_FILE}`;
  }

  async readCacheFile() {
    const adapter = this.app.vault.adapter, path = this.cachePath();
    try {
      if (!(await adapter.exists(path))) return { saved: null, missing: true };
      return { saved: JSON.parse(await adapter.read(path)), missing: false };
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.cache-read', undefined, { name: error?.name });
      return { saved: null, missing: false };
    }
  }

  async moveCache(data) {
    try {
      await this.app.vault.adapter.write(this.cachePath(), this.store.serialize());
      const { cache: _cache, ...rest } = data;
      await this.saveData(rest);
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.cache-move', undefined, { name: error?.name });
    }
  }

  async writeCache() {
    if (!this.hydrated) return;
    try {
      await this.app.vault.adapter.write(this.cachePath(), this.store.serialize());
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.cache-write', undefined, { name: error?.name });
    }
  }

  async saveSettings() {
    await this.ready;
    if (this.settingsUnreadable || this.unloaded) return;
    await this.saveData({ settings: this.settings });
  }

  readOffline() {
    const value = this.app.loadLocalStorage?.(OFFLINE_KEY);
    return value === true || value === 'true';
  }

  setOffline(on) {
    this.offline = on;
    this.app.saveLocalStorage?.(OFFLINE_KEY, on ? 'true' : null);
    this.applySettings();
    this.refreshViews('content');
  }

  identityLanguage() {
    let language;
    try { language = this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.api?.preferences?.()?.language; } catch { return null; }
    return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
  }

  teamSettings() {
    let info;
    try { info = this.app.plugins?.plugins?.[SYNC_PLUGIN]?.api?.teamSettings?.(this.manifest.id); } catch { return null; }
    if (!info || typeof info !== 'object' || !info.managed) return null;
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
    const names = (key) => ['settings', `settings.${key}`];
    const local = list(info.local), keys = info.policy === 'keys' ? list(info.keys) : null;
    const shared = Object.keys(DEFAULTS).filter((key) => (!keys || names(key).some((name) => keys.includes(name)))
      && !names(key).some((name) => local.includes(name)));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
  }

  suiteChanged() {
    if (this.unloaded || !this.hydrated) return;
    const before = lang.locale;
    this.applySettings();
    if (lang.locale !== before) this.refreshViews('content');
    this.redrawSettings();
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  async onExternalSettingsChange() {
    await this.ready;
    if (this.unloaded || !this.hydrated) return;
    let saved;
    try { saved = await this.loadData(); } catch (error) { console.error('[Tweet Card] could not read the settings', error); return; }
    const next = sanitizeSettings(saved?.settings);
    const changed = Object.keys(next).filter((key) => next[key] !== this.settings[key]);
    if (!changed.length) return;
    this.settings = next;
    this.applySettings();
    this.restyle();
    this.refreshViews(changed.some((key) => DETECT_KEYS.includes(key)) ? 'detect' : 'content');
    this.redrawSettings();
  }

  skips(path) {
    if (!this.settings.skipArchive || typeof path !== 'string' || !path) return false;
    return path.split('/').some((part) => /^archive$/i.test(part)) || this.app.metadataCache?.isUserIgnored?.(path) === true;
  }

  onunload() {
    this.unloaded = true;
    this.unloading = true;
    this.saveCache?.run?.();
    if (this.idleWrite) {
      this.cancelIdleWrite();
      void this.writeCache();
    }
    this.store?.dispose();
    for (const timer of this.timers || []) clearTimeout(timer);
    this.timers?.clear();
    for (const observer of this.nearObservers?.values() || []) observer.disconnect();
    this.nearObservers?.clear();
    this.waiting?.clear();
    this.hosts?.clear();
    for (const dispose of this.listening?.values() || []) dispose();
    this.listening?.clear();
    for (const doc of this.documents()) applyStyle(doc, null);
    const sink = this.diagnosticsAttached;
    this.diagnosticsAttached = null;
    if (sink) Promise.resolve().then(() => sink.detach?.(this.manifest?.id || 'orbit-tweet-card')).catch(() => {});
  }

  async probeManagedVault() {
    const adapter = this.app?.vault?.adapter;
    if (!adapter || typeof adapter.exists !== 'function') return;
    for (const path of MANAGED_MARKERS) {
      let found = false;
      try { found = await adapter.exists(path); } catch { found = false; }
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
    const previousLimit = this.store.limit;
    this.store.limit = this.settings.cacheSize;
    this.store.staleAfter = this.settings.refreshHours * HOUR_MS;
    this.store.offline = this.offline;
    this.store.trim();
    if (this.hydrated && this.store.limit < previousLimit) this.saveCache();
    this.relabelCommands();
  }

  relabelCommands() {
    const prefix = this.manifest?.name ? `${this.manifest.name}: ` : '';
    for (const [command, label] of this.commandLabels || []) if (command) command.name = `${prefix}${lang.T[label]}`;
  }

  reportFetch(ms, state, error, provider) {
    if (state === 'error') diagnose(this, 'warn', 'tweet-card.fetch-error', ms, { provider, name: error?.name, message: REPORTABLE_FETCH_ERROR.test(error?.message) ? error.message : undefined });
    else if (state === 'refused') diagnose(this, 'info', 'tweet-card.fetch-refused', ms, { provider });
    else if (ms >= SLOW_FETCH_MS) diagnose(this, 'perf', 'tweet-card.fetch', ms, { provider, state });
  }

  unwatch(host) {
    if (!host) return;
    for (const observer of this.nearObservers.values()) observer.unobserve(host);
    this.waiting.delete(host);
    this.hosts.delete(host);
  }

  mount(host, ref, onChange, where, width = null, options = {}) {
    const card = { ref, where, width, onChange, shown: null };
    host.orbitCard = card;
    this.waiting.delete(host);
    setCardWidth(host, width, ref.provider.minWidth);
    if (!where?.view) this.hosts.add(host);
    const force = Boolean(options?.force);
    const { provider } = ref;
    const current = () => host.orbitCard === card && !this.unloaded;
    const show = (result) => {
      if (!current()) return;
      card.shown = result;
      if (!result) provider.renderLoading(host, ref);
      else if (result.state === 'ok') provider.render(host, result.data, this.settings, ref);
      else provider.renderStatus(host, result.state, ref, RETRYABLE_STATES.has(result.state) ? () => this.retry(host) : null);
      addControls(this, host);
      card.onChange?.();
    };
    const kept = force && options?.keep?.state === 'ok' ? options.keep : null;
    const localHit = !force ? provider.local?.(ref, this.app) : null;
    const known = force ? kept : (localHit || this.store.peek(ref) || (this.offline ? { state: 'offline' } : null));
    if (kept) card.shown = kept;
    else show(known);
    if (!force && known && !known.stale) return;
    const load = () => {
      if (!current() || (where?.view && !host.isConnected)) return;
      this.store.load(ref, { force }).then((result) => {
        if (!known || result.state === 'ok') show(result);
      });
    };
    if (!where?.view) this.whenNear(host, load);
    else if (where.settle && !force) this.later(load, LIVE_PREVIEW_SETTLE_MS);
    else Promise.resolve().then(load);
  }

  remount(host, options) {
    const card = host.orbitCard;
    if (card) this.mount(host, card.ref, card.onChange, card.where, card.width, options);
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
    const observers = this.nearObserversFor(host);
    if (!observers.length) {
      load();
      return;
    }
    this.waiting.set(host, load);
    for (const observer of observers) observer.observe(host);
  }

  nearObserversFor(host) {
    const windows = new Set();
    const own = host.ownerDocument?.defaultView;
    if (own) windows.add(own);
    if (!host.isConnected) for (const doc of this.documents()) if (doc?.defaultView) windows.add(doc.defaultView);
    const observers = [];
    for (const win of windows) {
      let observer = this.nearObservers.get(win);
      if (!observer && typeof win.IntersectionObserver === 'function') {
        observer = new win.IntersectionObserver((entries) => this.nearViewChanged(entries), { rootMargin: NEAR_VIEW_MARGIN, scrollMargin: NEAR_VIEW_MARGIN });
        this.nearObservers.set(win, observer);
      }
      if (observer) observers.push(observer);
    }
    return observers;
  }

  nearViewChanged(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const load = this.waiting.get(entry.target);
      for (const observer of this.nearObservers.values()) observer.unobserve(entry.target);
      this.waiting.delete(entry.target);
      load?.();
    }
  }

  windowClosed(win) {
    this.nearObservers.get(win)?.disconnect();
    this.nearObservers.delete(win);
    for (const host of [...this.hosts, ...this.waiting.keys()]) if (host.ownerDocument?.defaultView === win) this.unwatch(host);
    const doc = win?.document;
    const dispose = doc && this.listening.get(doc);
    if (dispose) {
      dispose();
      this.listening.delete(doc);
    }
  }

  paste(evt, editor, info) {
    return pasteLink(this, evt, editor, info);
  }

  switchCard(host, on) {
    return switchCard(this, host, on);
  }

  resizeCard(host, width) {
    return resizeCard(this, host, width);
  }

  fetchable(url) {
    return fetchable(url);
  }

  writeCacheWhenIdle() {
    const win = typeof window !== 'undefined' ? window : null;
    if (this.unloading || typeof win?.requestIdleCallback !== 'function') {
      void this.writeCache();
      return;
    }
    if (this.idleWrite) return;
    this.idleWrite = { win, handle: win.requestIdleCallback(() => {
      this.idleWrite = null;
      void this.writeCache();
    }, { timeout: CACHE_WRITE_IDLE_MS }) };
  }

  cancelIdleWrite() {
    const { win, handle } = this.idleWrite;
    this.idleWrite = null;
    win.cancelIdleCallback?.(handle);
  }

  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => {
      const doc = leaf.view?.containerEl?.ownerDocument;
      if (doc) docs.add(doc);
    });
    return docs;
  }

  restyle() {
    for (const doc of this.documents()) applyStyle(doc, this.settings);
  }

  mountedHosts() {
    const found = new Set();
    for (const doc of this.documents()) {
      for (const host of doc.querySelectorAll?.('.tweet-card-host') || []) if (host.orbitCard) found.add(host);
    }
    for (const host of this.hosts) if (host.orbitCard) found.add(host);
    return [...found];
  }

  refreshControls() {
    if (this.unloaded) return;
    for (const host of this.mountedHosts()) addControls(this, host);
  }

  refreshViews(scope = 'content', providerId = null) {
    for (const id of Object.keys(this.epochs)) if (!providerId || id === providerId) this.epochs[id] += 1;
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (!view || view.getViewType?.() !== 'markdown') return;
      view.editor?.cm?.dispatch({ effects: refreshCards.of(null) });
      if (scope === 'detect') view.previewMode?.rerender(true);
    });
    if (scope === 'detect') {
      for (const host of [...this.hosts, ...this.waiting.keys()]) this.unwatch(host);
      return;
    }
    for (const host of [...this.hosts]) {
      if (!providerId || host.orbitCard?.ref.provider.id === providerId) this.remount(host);
    }
  }

  projectsConnected() {
    try { return this.app.plugins?.plugins?.[PROJECTS_PLUGIN]?.api?.connected?.() === true; } catch { return false; }
  }

  projectsChanged(detail) {
    if (this.unloaded || !this.hydrated) return;
    const reason = typeof detail?.reason === 'string' ? detail.reason : '';
    const connected = this.projectsConnected();
    const flipped = connected !== this.projectsConnection;
    this.projectsConnection = connected;
    if (reason === 'connection' || (!reason && flipped)) {
      this.githubConnectionChanged();
      return;
    }
    if (reason && reason !== 'cards') return;
    const keys = reason && Array.isArray(detail.keys) && detail.keys.length ? new Set(detail.keys.map((key) => String(key).toLowerCase())) : null;
    for (const host of this.mountedHosts()) {
      const { ref, shown } = host.orbitCard;
      if (ref.provider.id !== 'github' || (keys && !keys.has(ref.key.slice(ref.key.indexOf(':') + 1)))) continue;
      const answer = ref.provider.local?.(ref, this.app);
      if (answer && !sameAnswer(answer, shown)) this.remount(host);
    }
  }

  githubConnectionChanged() {
    for (const id of [...this.store.failures.keys()]) if (id.startsWith('github:')) this.store.failures.delete(id);
    this.refreshViews('content', 'github');
  }

  cardIdsOf(text) {
    const ids = new Set();
    for (const line of String(text).split('\n')) {
      const match = matchLinkLine(line, this.settings.namedLinks);
      const ref = match && resolve(match.url, match.title === 'card');
      if (ref) ids.add(ref.id);
    }
    return ids;
  }

  refreshCardsOf(text) {
    const ids = this.cardIdsOf(text);
    this.store.forget([...ids]);
    for (const host of this.mountedHosts()) if (ids.has(host.orbitCard.ref.id)) this.remount(host, { force: true, keep: host.orbitCard.shown });
    return ids.size;
  }

  refetch() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    this.refreshCardsOf(view?.getViewData() ?? '');
  }

  async agentRequest(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.operation !== 'string') {
      throw agentError('Provide a JSON request object with an operation.', 'invalid');
    }
    const fields = Object.hasOwn(AGENT_FIELDS, input.operation) ? AGENT_FIELDS[input.operation] : null;
    if (!fields) throw agentError('Unknown Orbit Cards operation. Use cards.switch, cards.resize or cards.refresh.', 'UNKNOWN_OPERATION');
    const unknown = Object.keys(input).filter((key) => !fields.includes(key));
    if (unknown.length) throw agentError(`Unknown ${input.operation} fields: ${unknown.join(', ')}.`, 'invalid');
    if (typeof input.path !== 'string' || !/\.md$/i.test(input.path)) throw agentError('Give the path of a Markdown note in the vault.', 'invalid');
    await this.ready;
    if (input.operation === 'cards.refresh') {
      const file = this.app.vault.getAbstractFileByPath(input.path);
      if (!file || !('extension' in file)) throw agentError('No note at this path.', 'not-found');
      return { cards: this.refreshCardsOf(await this.app.vault.cachedRead(file)) };
    }
    if (!Number.isInteger(input.line) || input.line < 1) throw agentError('Give line as a line number from 1.', 'invalid');
    if (input.operation === 'cards.switch') {
      if (typeof input.card !== 'boolean') throw agentError('Give card as true (show as a card) or false (show as a link).', 'invalid');
      return { changed: await switchNoteLine(this, input.path, input.line, input.card) };
    }
    if (input.operation === 'cards.resize') {
      const [min, max] = AGENT_WIDTH_RANGE_PX;
      if (input.width !== null && !(Number.isInteger(input.width) && input.width >= min && input.width <= max)) {
        throw agentError(`Give width as whole pixels from ${min} to ${max}, or null for the default width.`, 'invalid');
      }
      return { changed: await resizeNoteLine(this, input.path, input.line, input.width) };
    }
    throw agentError('Unknown Orbit Cards operation.', 'UNKNOWN_OPERATION');
  }
}

module.exports = TweetCardPlugin;
