'use strict';

/*
 * Orbit Cards (plugin id orbit-tweet-card, Orbit Labs) — renders links as cards.
 *
 * Two kinds of links alone on their line become cards in Live Preview and Reading
 * view: X post links, as Tweet Card always did (bare, or named while the team
 * setting allows it), and any link titled "card" ([text](url "card")): GitHub
 * issues, pull requests, repositories and commits, and other web pages. A paste of
 * one URL inserts a short link, each card's menu switches it to a link and back,
 * and dragging a card's edge gives it its own width, kept in the link's text
 * ([text|480](url "card")); these are the only edits the plugin makes to notes.
 * Fetched cards are cached on this device only (cache.json, next to this file).
 *
 * The sources are the modules of this folder; orbit-collab-core/build.mjs bundles
 * them into main.js. Obsidian supplies `obsidian` and `@codemirror/*`; there are no
 * other dependencies. It is part of the Orbit collaboration suite (Orbit Collab)
 * and follows Orbit Identity's language and Orbit Sync's team settings while they
 * run; it works on its own too.
 */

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
const { switchCard, resizeCard, lineMenu, toggleLine } = require('./menu');
const { addControls, listen } = require('./controls');

// Plugins of the Orbit collaboration suite that this one follows when they run.
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
// Performance (Orbit Collab 0.1.0).
const NEAR_VIEW = '600px 0px';     // Reading view: an uncached card is fetched when it comes this close to view
const SLOW_FETCH = 3000;           // ms; slower requests are reported to the suite's diagnostics
const SAVE_IDLE = 5000;            // ms; the cache is written when the app is idle, at the latest this long after
const SWEEP_AFTER = 600e3;         // ms; cards of notes closed this long ago are no longer waited for or re-mounted
const CACHE_FILE = 'cache.json';
const MANAGED_MARKERS = [
  'Tools/obsidian/access.json',
  'tools/obsidian/access.json',
  'Tools/obsidian/sync.json',
  'tools/obsidian/sync.json',
  'Collaboration/team.json',
  'collaboration/team.json',
];
// The device-only switch that stops all requests, in Obsidian's per-vault local storage: never in data.json, so no
// team policy can share it.
const OFFLINE_KEY = 'orbit-tweet-card-offline';
// Error messages that are safe to report: fixed texts, never a URL or a page.
const FETCH_MESSAGE = /^(timeout|rate-limited|projects-miss|(syndication )?HTTP \d+)$/;

// The suite's diagnostics sink (Orbit Collab 0.1.0), when a suite plugin created it: errors and slow requests, never
// note text or post contents. Without the sink nothing is recorded.
function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || sink.version !== 1 || typeof sink.push !== 'function') return;
  try {
    if (!plugin.diagnosticsAttached) { sink.attach?.(plugin.manifest?.id || 'orbit-tweet-card'); plugin.diagnosticsAttached = sink; }
    sink.push({ plugin: plugin.manifest?.id || 'orbit-tweet-card', build: plugin.manifest?.version, level, event, ms, data });
  } catch (_) { /* diagnostics never break cards */ }
}

/* ---------- Plugin ---------- */

class TweetCardPlugin extends Plugin {
  async onload() {
    const saved = (await this.loadData()) || {};
    this.settings = sanitizeSettings(saved.settings);
    this.epochs = Object.fromEntries(PROVIDERS.map((provider) => [provider.id, 0]));
    this.heights = new Map();   // card id → last card height in the editor
    this.waiting = new Map();   // Reading view: card host → its fetch, until it comes near view
    this.hosts = new Map();     // Reading view: card host → when it was mounted, to re-mount it when what cards show changes
    this.nearObservers = new Map();
    this.listening = new WeakSet();  // documents whose card controls are listened to
    this.swept = 0;
    this._managedVault = false;
    // Writing the cache serialises every kept card: it waits for an idle moment, so typing and scrolling stay smooth.
    this.saveCache = debounce(() => this.whenIdle(() => this.writeCache()), 2000, true);
    const cache = await this.readCache(saved);
    this.store = new CardStore(cache.saved, () => this.saveCache());
    this.store.app = this.app;
    this.offline = this.readOffline();
    this.store.report = (ms, state, error, provider) => {
      if (state === 'error') diagnose(this, 'warn', 'tweet-card.fetch-error', ms, { provider, name: error?.name, message: FETCH_MESSAGE.test(error?.message) ? error.message : undefined });
      else if (ms >= SLOW_FETCH) diagnose(this, 'perf', 'tweet-card.fetch', ms, { provider, state });
    };
    this.applySettings();
    if (cache.moved) this.moveCache(saved);
    else if (Object.keys(cache.saved?.entries || {}).length > this.settings.cacheSize) this.writeCache();
    void this.probeManagedVault();
    this.restyle();
    for (const doc of this.documents()) listen(this, doc);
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

    this.registerEditorExtension(editorExtension(this));
    this.registerMarkdownPostProcessor((el, ctx) => renderLinks(this, el, ctx));
    this.registerEvent(this.app.workspace.on('editor-paste', (evt, editor, info) => this.paste(evt, editor, info)));
    this.addCommand({ id: 'refresh-cards', name: lang.T.refresh, callback: () => this.refetch() });
    this.addCommand({ id: 'toggle-line-card', name: lang.T.toggleLine, editorCheckCallback: (checking, editor, info) => toggleLine(this, checking, editor, info) });
    this.addCommand({ id: 'line-card-menu', name: lang.T.lineMenu, editorCheckCallback: (checking, editor) => lineMenu(this, checking, editor) });
    this.addSettingTab(this.settingTab = new TweetCardSettingTab(this.app, this));
    // The suite: Orbit Identity's language and Orbit Sync's team settings, when they run; Orbit Projects' connection
    // and cache decide what GitHub cards show; Identity's folder owners' rules decide whether a card offers its handles.
    for (const name of ['orbit-identity:preferences', 'orbit-language:changed', 'orbit-identity:loaded', 'orbit-identity:changed', 'orbit-sync:team-settings']) {
      this.registerEvent(this.app.workspace.on(name, () => this.suiteChanged()));
    }
    this.registerEvent(this.app.workspace.on('orbit-projects:changed', () => {
      if (this.store) {
        for (const id of [...this.store.failures.keys()]) {
          if (id.startsWith('github:')) this.store.failures.delete(id);
        }
        for (const [id, entry] of this.store.entries) {
          if (id.startsWith('github:') && entry) entry.fetched = 0;
        }
      }
      this.refreshViews('content', 'github');
    }));
    this.registerEvent(this.app.workspace.on('orbit-access:changed', () => this.refreshViews('content')));
  }

  cachePath() {
    return `${this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/${CACHE_FILE}`;
  }

  // { saved, moved }: cache.json, or the old cache from data.json (Tweet Card up to 0.1.0-dev.4), which moveCache
  // then writes to cache.json and drops from data.json. A cache that cannot be read starts empty.
  async readCache(saved) {
    const adapter = this.app.vault.adapter, path = this.cachePath();
    try {
      if (await adapter.exists(path)) return { saved: JSON.parse(await adapter.read(path)), moved: false };
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.cache-read', undefined, { name: error?.name });
      return { saved: null, moved: false };
    }
    return saved.cache ? { saved: CardStore.migrate(saved.cache), moved: true } : { saved: null, moved: false };
  }

  async moveCache(saved) {
    try {
      await this.app.vault.adapter.write(this.cachePath(), JSON.stringify(this.store.toJSON()));
      const { cache, ...rest } = saved;
      await this.saveData(rest);
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.cache-move', undefined, { name: error?.name });
    }
  }

  async writeCache() {
    try {
      await this.app.vault.adapter.write(this.cachePath(), JSON.stringify(this.store.toJSON()));
    } catch (error) {
      diagnose(this, 'warn', 'tweet-card.cache-write', undefined, { name: error?.name });
    }
  }

  // Settings only: the cache has its own file.
  saveSettings() {
    return this.saveData({ settings: this.settings });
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

  // The suite's language from Orbit Identity, 'zh' or 'en', or null without it.
  identityLanguage() {
    let language;
    try { language = this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.api?.preferences?.()?.language; } catch (_) { return null; }
    return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
  }

  // Which settings the team shares through Orbit Sync while it runs ({ shared, editable, maintainers }),
  // or null. The settings live under `settings` in data.json (up to 0.1.0-dev.4 next to the device's
  // `cache`), so a policy names them as `settings` or `settings.<key>`. On a member's device the shared settings are
  // the maintainers' and cannot be changed here.
  teamSettings() {
    let info;
    try { info = this.app.plugins?.plugins?.[SYNC_PLUGIN]?.api?.teamSettings?.(this.manifest.id); } catch (_) { return null; }
    if (!info || typeof info !== 'object' || !info.managed) return null;
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
    const names = (key) => ['settings', `settings.${key}`];
    const local = list(info.local), keys = info.policy === 'keys' ? list(info.keys) : null;
    const shared = Object.keys(DEFAULTS).filter((key) => (!keys || names(key).some((name) => keys.includes(name)))
      && !names(key).some((name) => local.includes(name)));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
  }

  // The suite's language or team settings changed: cards and an open settings page follow.
  suiteChanged() {
    if (this.unloaded || !this.store) return;
    const before = lang.locale;
    this.applySettings();
    if (lang.locale !== before) this.refreshViews('content');
    this.redrawSettings();
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  // Obsidian, and Orbit Sync after it writes the team's settings, call this when data.json changed
  // on disk. The settings are read again and applied at once; the in-memory cache stays (it belongs
  // to this device). Without a change it does nothing.
  async onExternalSettingsChange() {
    if (this.unloaded || !this.store) return;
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

  // Archived and excluded notes are history: no cards, no requests (on by default).
  skips(path) {
    if (!this.settings.skipArchive || typeof path !== 'string' || !path) return false;
    return path.split('/').some((part) => /^archive$/i.test(part)) || this.app.metadataCache?.isUserIgnored?.(path) === true;
  }

  onunload() {
    this.unloaded = true;
    this.unloading = true;
    this.saveCache?.run?.();
    for (const observer of this.nearObservers?.values() || []) observer.disconnect();
    this.waiting?.clear();
    this.hosts?.clear();
    for (const doc of this.documents()) applyStyle(doc, null);
  }

  // Probes disk markers for managed TeamHub/Collab vaults so access gating fails closed even before Identity loads.
  async probeManagedVault() {
    const adapter = this.app?.vault?.adapter;
    if (!adapter || typeof adapter.exists !== 'function') return;
    for (const path of MANAGED_MARKERS) {
      try {
        if (await adapter.exists(path)) {
          if (!this._managedVault) {
            this._managedVault = true;
            this.refreshViews('content');
          }
          return;
        }
      } catch (_) { /* ignore adapter errors */ }
    }
  }

  // Words follow the suite's language while Orbit Identity runs, else this plugin's setting.
  applySettings() {
    setLanguage(this.identityLanguage() ?? this.settings.language);
    const beforeLimit = this.store.limit;
    this.store.limit = this.settings.cacheSize;
    this.store.staleAfter = this.settings.refreshHours * 3600e3;
    this.store.offline = this.offline;
    this.store.trim();
    if (this.settings.cacheSize < beforeLimit) void this.writeCache();
  }

  // Stops watching and tracking a detached Reading view card host immediately (`PERF-11`).
  unwatch(host) {
    if (!host) return;
    this.nearObservers.get(host.ownerDocument?.defaultView)?.unobserve(host);
    this.waiting.delete(host);
    this.hosts.delete(host);
  }

  // Renders the card of `ref` into `host`: from the cache, from what a provider knows without a request (Orbit
  // Projects), or a loading card that is filled once the request answers. `where`: { view } in Live Preview, where a
  // link may still be typed, so the request waits until it has settled; { sourcePath, section? } in Reading view,
  // where it waits until the card comes near view. A stale cached card refreshes the same way, and only a fresh answer
  // replaces it. `width`: the card's own width from its link, or null for the default width.
  mount(host, ref, onChange, where, width = null, options = {}) {
    host.orbitCard = { ref, where, width };
    setCardWidth(host, width, ref.provider.minWidth);
    const settle = Boolean(where?.view);
    if (!settle) this.track(host);
    const force = Boolean(options?.force);
    const { provider } = ref;
    const show = (result) => {
      if (!result) provider.renderLoading(host, ref);
      else if (result.state === 'ok') provider.render(host, result.data, this.settings, ref);
      else {
        const retry = result.state === 'error' ? () => {
          this.store.failures.delete(ref.id);
          this.mount(host, ref, onChange, where, host.orbitCard.width, { force: true });
        } : null;
        provider.renderStatus(host, result.state, ref, retry);
      }
      addControls(this, host);
      if (onChange) onChange();
    };
    const localHit = !force ? provider.local?.(ref, this.app) : null;
    const known = force ? null : (localHit || this.store.peek(ref) || (this.offline ? { state: 'offline' } : null));
    show(known);
    if (!force && known && !known.stale) return;
    const load = () => {
      if (!host.isConnected) {
        if (!settle) this.unwatch(host);
        return;
      }
      this.store.load(ref, { force }).then((result) => {
        if (!host.isConnected) { if (!settle) this.unwatch(host); return; }
        if (!known || result.state === 'ok') show(result);
      });
    };
    if (force) load();
    else if (settle) setTimeout(load, 500);
    else this.whenNear(host, load);
  }

  // Reading view renders sections around the visible ones and keeps others aside: a card is fetched when it comes
  // near the visible part of the note, not for every link of a long note at once.
  whenNear(host, load) {
    if (!host.isConnected) return;
    const win = host.ownerDocument?.defaultView || window;
    if (!win.IntersectionObserver) { load(); return; }
    let observer = this.nearObservers.get(win);
    if (!observer) {
      observer = new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.target.isConnected) {
            this.unwatch(entry.target);
            continue;
          }
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          const waiting = this.waiting.get(entry.target);
          this.waiting.delete(entry.target);
          waiting?.load();
        }
      }, { rootMargin: NEAR_VIEW });
      this.nearObservers.set(win, observer);
    }
    this.waiting.set(host, { load, at: Date.now() });
    observer.observe(host);
  }

  // Reading view card hosts, so a change of what cards show re-mounts them instead of re-rendering whole notes.
  track(host) {
    const now = Date.now();
    this.hosts.set(host, now);
    if (now - this.swept > 60e3) this.sweep(now);
  }

  // Cards of notes that were closed long ago stop waiting and are no longer re-mounted (at most once a minute).
  sweep(now) {
    this.swept = now;
    for (const [host, at] of this.hosts) if (!host.isConnected && now - at > SWEEP_AFTER) this.hosts.delete(host);
    for (const [host, waiting] of this.waiting) {
      if (host.isConnected || now - waiting.at <= SWEEP_AFTER) continue;
      this.nearObservers.get(host.ownerDocument?.defaultView)?.unobserve(host);
      this.waiting.delete(host);
    }
  }

  // A pop-out window closed: its observer and the cards it showed go.
  windowClosed(win) {
    this.nearObservers.get(win)?.disconnect();
    this.nearObservers.delete(win);
    for (const map of [this.waiting, this.hosts]) {
      for (const host of [...map.keys()]) if (host.ownerDocument?.defaultView === win) map.delete(host);
    }
  }

  // Obsidian's editor-paste event (and the e2e check): a pasted URL becomes a short link.
  paste(evt, editor, info) {
    return pasteLink(this, evt, editor, info);
  }

  // The card menu's switch: writes the card's line as a link (`on` false) or as a card.
  switchCard(host, on) {
    return switchCard(this, host, on);
  }

  // What a drag, a double click on a handle and the menu's width items do: writes the card's own width into its link
  // (`width` null: the default width).
  resizeCard(host, width) {
    return resizeCard(this, host, width);
  }

  // Whether a "card" link to `url` may request that host (web pages only; X and GitHub ask fixed API hosts).
  fetchable(url) {
    return fetchable(url);
  }

  // Runs `task` when the app is idle (at the latest after SAVE_IDLE), or at once while the plugin unloads.
  whenIdle(task) {
    if (this.unloading || typeof window === 'undefined' || typeof window.requestIdleCallback !== 'function') return task();
    window.requestIdleCallback(() => task(), { timeout: SAVE_IDLE });
  }

  // The main window and any pop-out windows.
  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => docs.add(leaf.view.containerEl.ownerDocument));
    return docs;
  }

  // Applies size, alignment, colour and density settings to every window.
  restyle() {
    for (const doc of this.documents()) applyStyle(doc, this.settings);
  }

  // Shows a change. 'detect' (which links are cards changed): every open note renders again. 'content' (what cards
  // show changed): only cards are re-mounted, in Live Preview through new widgets and in Reading view host by host,
  // so notes with diagrams are not drawn again; `providerId` limits that to one provider's cards.
  refreshViews(scope = 'content', providerId = null) {
    for (const id of Object.keys(this.epochs)) if (!providerId || id === providerId) this.epochs[id] += 1;
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (!view || view.getViewType() !== 'markdown') return;
      view.editor?.cm?.dispatch({ effects: refreshCards.of(null) });
      if (scope === 'detect') view.previewMode?.rerender(true);
    });
    if (scope === 'detect') {
      for (const host of [...this.waiting.keys()]) this.unwatch(host);
      this.hosts.clear();
      return;
    }
    for (const host of [...this.hosts.keys()]) {
      if (!host.isConnected) {
        this.unwatch(host);
        continue;
      }
      const card = host.orbitCard;
      if (card && (!providerId || card.ref.provider.id === providerId)) this.mount(host, card.ref, null, card.where, card.width);
    }
  }

  // The command: drops the cached cards of the active note and shows them again.
  refetch() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const ids = [];
    for (const line of (view?.getViewData() ?? '').split('\n')) {
      const match = matchLinkLine(line, this.settings.namedLinks);
      const ref = match && resolve(match.url, match.title === 'card');
      if (ref) ids.push(ref.id);
    }
    this.store.forget(ids);
    this.refreshViews('content');
  }
}

module.exports = TweetCardPlugin;
