"use strict";
const { Notice } = require("obsidian");
const kit = require("../ui/ui-kit");
const w = require("../ui/ui-widgets");
const { t, language } = require("../runtime/i18n");
const { ensureKitStyles } = require("../ui/kit-styles");
const { addDays } = require("./stats");
const { catalog } = require("./stats-widgets");

const RANGES = Object.freeze([7, 30, 90, 365]);
const STATS_STYLE_LAYER = "stats";
const STATS_SNAPSHOT_VERSION = 1;
const STATS_HISTORY_DAYS = 365;
const STATS_POINT_MS = 1200;
const STATS_FIRST_PAINT_TILES = 8;
const STATS_LOAD_DEADLINE_MS = 15000;
const STATS_CELL_ESTIMATE_PX = 166;
const STATS_ROW_ESTIMATE_PX = 148;
const STATS_GAP_PX = 12;
const STATS_TILE_CHROME_PX = 70;
const ID = /^[A-Za-z][\w-]{0,47}$/, SIZE = /^(?:[1-9]|1[0-2])x[1-6]$/, MAX = 48;
const EMPTY = Object.freeze({});
const num = value => (Number.isFinite(value) ? value : 0);
const sizeOf = size => (SIZE.test(String(size)) ? String(size).split("x").map(Number) : [2, 2]);
const pick = (item, scope) => (scope ? item?.series?.[scope] : item?.total) || EMPTY;
const docOf = node => node?.doc || (node?.getRootNode?.()?.nodeType === 9 ? node.getRootNode() : null) || globalThis.activeDocument || globalThis.document;
const fill = (template, values = {}) => String(template ?? "").replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key]) : match));

function boardState(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const seen = new Set(), layout = [];
  for (const item of Array.isArray(source.layout) ? source.layout : []) {
    if (layout.length >= MAX || !item || typeof item.id !== "string" || !ID.test(item.id) || seen.has(item.id) || !SIZE.test(String(item.size))) continue;
    seen.add(item.id); layout.push({ id: item.id, size: String(item.size) });
  }
  const hidden = [...new Set((Array.isArray(source.hidden) ? source.hidden : []).filter(id => typeof id === "string" && ID.test(id)))].slice(0, MAX);
  const choices = {}, given = source.choices && typeof source.choices === "object" && !Array.isArray(source.choices) ? source.choices : {};
  for (const [id, choice] of Object.entries(given).slice(0, MAX)) {
    if (!ID.test(id) || !choice || typeof choice !== "object") continue;
    const entry = {};
    if (typeof choice.metric === "string" && ID.test(choice.metric)) entry.metric = choice.metric;
    if (choice.table === true) entry.table = true;
    if (Object.keys(entry).length) choices[id] = entry;
  }
  const scope = typeof source.scope === "string" && source.scope && source.scope.length <= 128 && !/[\u0000-\u001f]/.test(source.scope) ? source.scope : null;
  return { range: RANGES.includes(source.range) ? source.range : 30, scope, layout: Array.isArray(source.layout) ? layout : null, hidden, choices,
    version: Number.isSafeInteger(source.version) && source.version >= 0 ? source.version : 0 };
}

const dateFormats = new Map(), dateTextCache = new Map(), DATE_TEXT_MAX = 4096;
function dateText(key, form = "day", year = false) {
  const raw = String(key || "");
  if (raw.length !== 10 || raw.charCodeAt(4) !== 45 || raw.charCodeAt(7) !== 45) return "";
  const y = Number(raw.slice(0, 4)), m = Number(raw.slice(5, 7)), d = Number(raw.slice(8, 10));
  if (!(y > 0 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return "";
  const lang = language(), nowYear = new Date().getFullYear(), other = Boolean(year || y !== nowYear);
  const cacheKey = `${lang}:${form}:${other ? 1 : 0}:${raw}`;
  const cached = dateTextCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const date = new Date(y, m - 1, d, 12);
  const id = `${lang}:${form}:${other ? 1 : 0}`;
  let out = raw;
  try {
    if (!dateFormats.has(id)) {
      const options = form === "short"
        ? { month: "numeric", day: "numeric" }
        : { month: lang === "en" ? "short" : "long", day: "numeric", ...(form === "long" ? { weekday: "short" } : {}), ...(other ? { year: "numeric" } : {}) };
      dateFormats.set(id, new Intl.DateTimeFormat(lang, options));
    }
    out = dateFormats.get(id).format(date);
  } catch { out = raw; }
  if (dateTextCache.size >= DATE_TEXT_MAX) dateTextCache.clear();
  dateTextCache.set(cacheKey, out);
  return out;
}
const rangeName = days => (days === 365 ? t("1 year") : t("{count} days", { count: days }));
function dayList(days) {
  const spans = [];
  for (const key of [...new Set(days)].sort()) { const last = spans.at(-1); if (last && addDays(last[1], 1) === key) last[1] = key; else spans.push([key, key]); }
  const text = spans.map(([from, to]) => { const year = from.slice(0, 4) !== to.slice(0, 4); return from === to ? dateText(from) : `${dateText(from, "day", year)}–${dateText(to, "day", year)}`; });
  return (text.length > 4 ? [...text.slice(0, 4), "…"] : text).join(language() === "en" ? ", " : "、");
}

function isStatsResult(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.days) && value.days.every(item => item && typeof item === "object");
}

function invalidResultError() {
  const error = new Error("Statistics are unavailable.");
  error.name = "InvalidStatsResult";
  return error;
}

const hasNoActivity = result => (result.days || []).every(item => Object.values(item.total || {}).every(value => !value));

function statsSnapshotModel(result) {
  if (!isStatsResult(result)) return null;
  const keywords = result.keywords && typeof result.keywords === "object" ? { total: result.keywords.total || [], series: result.keywords.series || {} } : undefined;
  return { ...result, ...(keywords ? { keywords } : {}) };
}

const resultSerials = new WeakMap();
let resultSerial = 0;
function serialOf(value) {
  if (!value || typeof value !== "object") return 0;
  let serial = resultSerials.get(value);
  if (serial === undefined) { serial = ++resultSerial; resultSerials.set(value, serial); }
  return serial;
}

function createStatsBoard({ host, model, load, backfill, state, saveState, onState, openFolder, notify, logger, snapshot, deadlineMs = STATS_LOAD_DEADLINE_MS } = {}) {
  const { createLoadState, LOAD_TIMEOUT_CODE } = require("../ui/load-state");
  const { loadSurface, skeleton } = require("../ui/loading");
  const { frameScheduler, sliceWork, createRenderRun } = require("../runtime/frame");
  const doc = docOf(host), win = doc.defaultView || globalThis, defs = new Map(catalog(model).map(def => [def.id, def]));
  const version = Number.isSafeInteger(model?.version) ? model.version : 0;
  ensureKitStyles(doc, STATS_STYLE_LAYER);
  let choices = boardState(state), shown = null, day = null, pendingDay = null, editing = false, destroyed = false;
  let filling = null, backfillPhase = "idle", backfillController = null, lastToolbar = "", lastRead = null, pointTimer = null, openPopover = null, drawing = null;
  let indexCache = { stats: null, series: [], scopes: [], estimated: new Set(), dayMap: new Map(), byId: new Map(), scopeIds: new Set(), slices: new Map() };
  const entries = new Map(), entryByBody = new WeakMap(), written = new Map(), renderRun = createRenderRun(), backfillTaskKey = Object.freeze({ board: "stats-backfill" });
  const root = kit.el(host, "div", "orbit-notify-stats");
  let frame = null, grid = null, note = null, noTiles = null;
  const Observer = win.ResizeObserver;
  const observer = Observer ? new Observer(records => resized(records)) : null;

  const report = (event, error, data = {}) => {
    try { logger?.warn?.(event, { ...data, error: error?.code || error?.name || "Error" }); } catch (failure) { void failure; }
  };
  const guarded = (event, fn) => {
    try { return fn(); } catch (error) { report(event, error); return undefined; }
  };

  function text(name, values) {
    const value = model?.texts?.[name];
    return typeof value === "function" ? value(values || {}) : value ? fill(value, values) : "";
  }
  function tell(message) {
    guarded("notify.stats-host", () => { if (typeof notify === "function") notify(message); else new Notice(message); });
  }
  function save() { guarded("notify.stats-host", () => saveState?.(stored())); }
  function stored() { return { range: choices.range, scope: choices.scope, layout: choices.layout ? choices.layout.map(item => ({ ...item })) : null, hidden: [...choices.hidden], choices: JSON.parse(JSON.stringify(choices.choices)), version: choices.version }; }
  function snapshotStore(days) {
    if (typeof snapshot !== "function") return null;
    return guarded("notify.stats-snapshot", () => snapshot(days)) || null;
  }
  function storedModel(days) {
    const store = snapshotStore(days);
    if (!store || typeof store.read !== "function") return null;
    const found = guarded("notify.stats-snapshot", () => store.read());
    if (found && typeof found.then === "function") return found.then(item => (isStatsResult(item?.model) ? item.model : null), () => null);
    return isStatsResult(found?.model) ? found.model : null;
  }
  function changed() {
    const scopesKey = serialOf(lists().scopes);
    const toolbar = [visibleBusy() ? 1 : 0, choices.range, scopeOf() || "", day || "", editing ? 1 : 0, scopesKey].join("\u0000");
    if (toolbar === lastToolbar) return;
    lastToolbar = toolbar;
    guarded("notify.stats-host", () => onState?.(api));
  }

  function lists() {
    if (indexCache.stats !== shown) {
      let series = [], scopes = [];
      try { series = shown ? model.series?.(shown) || [] : []; } catch { series = []; }
      try { scopes = shown ? model.scopes?.(shown) || [] : []; } catch { scopes = []; }
      series = Array.isArray(series) ? series.filter(item => item && typeof item === "object") : [];
      scopes = Array.isArray(scopes) ? scopes.filter(item => item && typeof item === "object") : [];
      const estimated = new Set(Array.isArray(shown?.coverage?.estimated) ? shown.coverage.estimated : []);
      const dayMap = new Map();
      const daysList = Array.isArray(shown?.days) ? shown.days : [];
      for (let i = 0; i < daysList.length; i++) if (daysList[i]?.day) dayMap.set(daysList[i].day, { item: daysList[i], index: i });
      const byId = new Map();
      for (const item of scopes) if (!byId.has(item.id)) byId.set(item.id, item);
      for (const item of series) if (!byId.has(item.id)) byId.set(item.id, item);
      indexCache = { stats: shown, series, scopes, estimated, dayMap, byId, scopeIds: new Set(scopes.map(item => item.id)), slices: new Map() };
    }
    return indexCache;
  }
  function scopeSlice(scope) {
    const c = lists(), key = scope || "";
    let slice = c.slices.get(key);
    if (!slice) { slice = { values: new Map(), bag: new Map() }; c.slices.set(key, slice); }
    return slice;
  }
  const entryOf = id => lists().byId.get(id) || null;
  const scopeOf = () => (choices.scope && lists().scopeIds.has(choices.scope) ? choices.scope : null);
  const shownRange = () => (RANGES.includes(shown?.range?.days) ? shown.range.days : choices.range);

  function initialModel() {
    const found = storedModel(choices.range);
    return found && typeof found.then !== "function" ? found : undefined;
  }
  function visibleBusy() { return !destroyed && loadState.busy && !loadState.snapshot.quiet; }

  function loadChanged(snapshotNow) {
    if (destroyed) return;
    surface.update(snapshotNow);
    afterChange(snapshotNow);
  }
  function afterChange(snapshotNow) {
    const settled = snapshotNow.phase === "ready" || snapshotNow.phase === "empty" || snapshotNow.phase === "error";
    if (settled && snapshotNow.requestId && snapshotNow.requestId === lastRead?.requestId) settledRead(snapshotNow);
    changed();
  }
  function settledRead(snapshotNow) {
    const read = lastRead;
    lastRead = { ...read, requestId: -1 };
    if (snapshotNow.phase === "error") {
      if (read.quiet) return;
      const timedOut = snapshotNow.error?.code === LOAD_TIMEOUT_CODE;
      if (timedOut) report("notify.stats-timeout", snapshotNow.error, { days: read.days, done: read.progress?.done ?? null, total: read.progress?.total ?? null });
      else report("notify.stats-read", snapshotNow.error, { days: read.days });
      if (shown) keepShownRange();
      return;
    }
    if (snapshotNow.value) writeSnapshot(read.days, snapshotNow.value);
    if (snapshotNow.phase === "ready") startBackfill();
  }
  function keepShownRange() {
    const range = shown?.range?.days;
    if (RANGES.includes(range) && range !== choices.range) { choices = { ...choices, range }; save(); }
    if (day && !lists().dayMap.has(day)) { day = null; pass(); }
  }
  function writeSnapshot(days, value) {
    if (value?.range?.days !== days || written.get(days) === value) return;
    const store = snapshotStore(days);
    if (!store || typeof store.write !== "function") return;
    written.set(days, value);
    guarded("notify.stats-snapshot", () => { const model = statsSnapshotModel(value); if (model) store.write(model); });
  }

  function read({ refresh = false, quiet = false, keepDay = null } = {}) {
    if (destroyed) return Promise.resolve(null);
    const days = choices.range, key = `${days}:${refresh === true ? 1 : 0}`;
    if (typeof keepDay === "string" && keepDay) pendingDay = keepDay;
    const running = lastRead;
    if (!quiet && running && !running.quiet && running.key === key && loadState.busy && running.requestId === loadState.snapshot.requestId) return running.promise;
    if (!quiet && backfillPhase === "failed") backfillPhase = "idle";
    const record = { key, days, refresh: refresh === true, quiet: Boolean(quiet), requestId: 0, progress: null, promise: null };
    const run = ({ signal, progress }) => {
      record.requestId = loadState.snapshot.requestId;
      lastRead = record;
      return readRun(record, signal, progress);
    };
    record.promise = loadState.request(run, { quiet: Boolean(quiet), coalesce: Boolean(quiet) })
      .then(result => (destroyed || result.phase === "error" ? null : result.value ?? null));
    changed();
    return record.promise;
  }
  function retryRead() {
    const read = lastRead;
    if (read && RANGES.includes(read.days) && read.days !== choices.range) { choices = { ...choices, range: read.days }; save(); }
    return api.read({ refresh: Boolean(read?.refresh) });
  }
  async function readRun(record, signal, progress) {
    const stored = shown?.range?.days === record.days ? null : storedModel(record.days);
    let partialShown = false;
    const showPartial = value => {
      if (signal.aborted || !isStatsResult(value)) return;
      partialShown = true;
      progress({ partial: value });
    };
    if (stored && typeof stored.then !== "function") showPartial(stored);
    else if (stored) stored.then(value => { if (!partialShown && value) showPartial(value); });
    const result = await load({
      days: record.days, refresh: record.refresh, signal,
      onProgress: update => {
        if (signal.aborted || !update || typeof update !== "object") return;
        record.progress = { done: update.done, total: update.total };
        const next = { done: update.done, total: update.total };
        if (isStatsResult(update.partial)) { partialShown = true; next.partial = update.partial; }
        progress(next);
      },
    });
    if (!isStatsResult(result)) throw invalidResultError();
    return result;
  }

  function placed() {
    const saved = choices.layout && choices.version === version ? choices.layout : null, hidden = new Set(saved ? choices.hidden : []), out = [], seen = new Set();
    const take = item => { const def = defs.get(item?.id); if (!def || seen.has(def.id)) return; seen.add(def.id); out.push({ id: def.id, size: def.sizes.includes(item.size) ? item.size : def.size }); };
    for (const item of saved || model?.layout || []) take(item);
    if (saved) for (const item of model?.layout || []) if (!hidden.has(item.id)) take(item);
    return out;
  }
  function keepLayout() {
    const layout = grid.order().filter(id => entries.has(id)).map(id => ({ id, size: entries.get(id).tile.size }));
    const shownIds = new Set(layout.map(item => item.id));
    choices = { ...choices, layout, hidden: (model?.layout || []).map(item => item.id).filter(id => !shownIds.has(id)), version };
    save();
  }

  function drawSkeleton(holder) {
    const want = placed();
    const shape = skeleton(holder, { shape: "tiles", count: Math.max(1, want.length) });
    shape.el.classList.add("orbit-notify-stats-skeleton");
    [...shape.el.children].forEach((tile, index) => { const [wide, high] = sizeOf(want[index]?.size); tile.dataset.w = String(wide); tile.dataset.h = String(high); });
  }
  function drawNoActivity(box) {
    const wider = RANGES.find(span => span > choices.range);
    kit.empty(box, { icon: "calendar-x", text: t("No activity in the last {range}.", { range: rangeName(choices.range) }),
      action: wider ? { label: t("Show the last {range}", { range: rangeName(wider) }), size: "small", onClick: () => setRange(wider) } : undefined });
  }

  function ensureFrame(content) {
    if (frame) return;
    frame = kit.el(content, "div", "orbit-notify-stats-frame");
    grid = w.widgetGrid(frame, { label: text("board") || t("Statistics"), onReorder: () => { keepLayout(); changed(); } });
    note = kit.el(frame, "p", "orbit-notify-stats-coverage");
    note.hidden = true;
  }
  function renderValue(content, value) {
    ensureFrame(content);
    const previous = shown;
    shown = value;
    if (pendingDay && lists().dayMap.has(pendingDay)) { day = pendingDay; pendingDay = null; }
    if (day && !lists().dayMap.has(day)) day = null;
    arrange();
    if (!entries.size) { showNoTiles(content); return; }
    hideNoTiles();
    if (value === previous && drawing?.isCurrent()) return;
    pass();
    if (value !== previous) coverage();
  }
  function showNoTiles(content) {
    frame.hidden = true;
    if (noTiles) return;
    noTiles = kit.empty(content, { icon: "layout-grid", text: t("No widgets on the board."),
      action: { label: t("Restore default"), icon: "rotate-ccw", size: "small", onClick: () => reset() } });
  }
  function hideNoTiles() {
    frame.hidden = false;
    noTiles?.remove();
    noTiles = null;
  }

  function create(item) {
    const def = defs.get(item.id), entry = { def, tile: null, items: new Set(), live: null, updater: null, box: null, drawn: "" };
    const actions = (def.actions || []).map(action => ({ id: action.id, icon: action.icon, label: typeof action.label === "function" ? guarded("notify.stats-action", () => action.label(context(entry))) || "" : action.label,
      onClick: event => { try { action.run(context(entry), event.currentTarget); } catch (error) { report("notify.stats-action", error, { widget: def.id }); } } }));
    entry.tile = w.widget(grid, { id: def.id, title: def.title, icon: def.icon, size: item.size, sizes: def.sizes, tone: def.tone, actions,
      onResize: () => { keepLayout(); entry.drawn = ""; draw(entry); changed(); }, onRemove: () => { removeTile(def.id); return false; }, menu: (panel, close) => menu(entry, panel, close) });
    entry.tile.el.dataset.state = "pending";
    entryByBody.set(entry.tile.body, entry);
    observer?.observe(entry.tile.body);
    entries.set(def.id, entry);
    return entry;
  }
  function arrange() {
    const want = placed(), ids = new Set(want.map(item => item.id));
    for (const [id, entry] of [...entries]) if (!ids.has(id)) dropEntry(id, entry);
    for (const item of want) { const entry = entries.get(item.id); if (!entry) create(item); else if (entry.tile.size !== item.size) { entry.tile.setSize(item.size); entry.drawn = ""; } }
    if (grid.order().join("\n") !== want.map(item => item.id).join("\n")) want.forEach((item, index) => grid.move(item.id, index));
  }
  function dropEntry(id, entry) {
    release(entry);
    observer?.unobserve(entry.tile.body);
    entries.delete(id);
    grid.remove(id);
  }
  function removeTile(id) {
    const entry = entries.get(id);
    if (!entry) return;
    dropEntry(id, entry);
    keepLayout();
    if (!entries.size && shown && frame) showNoTiles(surface.content);
    changed();
  }
  function addTile(id) {
    const def = defs.get(id);
    if (!def || entries.has(id)) return;
    ensureFrame(surface.content);
    const entry = create({ id, size: def.size });
    keepLayout();
    if (shown) { hideNoTiles(); draw(entry); coverage(); startBackfill(); }
    entry.tile.el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    changed();
  }
  function setEditing(on) {
    editing = Boolean(on);
    if (editing) ensureFrame(surface.content);
    grid?.setEditing(editing);
    root.classList.toggle("is-editing", editing);
    changed();
  }
  function reset() {
    choices = { ...choices, layout: null, hidden: [], version };
    save();
    for (const [id, entry] of [...entries]) dropEntry(id, entry);
    if (shown && frame) renderValue(surface.content, shown);
    changed();
  }

  function release(entry) {
    for (const item of [...entry.items]) guarded("notify.stats-widget", () => item.destroy?.());
    if (entry.live?.mode === "table") guarded("notify.stats-widget", () => entry.live.table?.destroy?.());
    entry.items.clear();
    entry.live = null;
    entry.updater = null;
  }
  function drawKey(entry) {
    const def = entry.def, box = def.fluid && entry.box ? `${entry.box.width}x${entry.box.height}` : "";
    return [serialOf(shown), scopeOf() || "", def.days ? day || "" : "", JSON.stringify(choices.choices[def.id] || EMPTY), entry.tile.size, box, language()].join("\u0000");
  }
  function pass() {
    if (!shown || !grid) return Promise.resolve();
    const run = renderRun.begin();
    drawing = run;
    const list = [...entries.values()].filter(entry => entry.drawn !== drawKey(entry));
    let fullDraws = 0;
    const cut = list.findIndex(entry => !entry.live && ++fullDraws > STATS_FIRST_PAINT_TILES);
    const first = cut < 0 ? list : list.slice(0, cut), later = cut < 0 ? [] : list.slice(cut);
    const step = entry => { if (run.isCurrent() && entries.get(entry.def.id) === entry) draw(entry); };
    const rest = () => new Promise(resolve => {
      const cancel = frameScheduler(win).write(() => { run.signal.removeEventListener("abort", stop); resolve(sliceWork(later, step, { win, signal: run.signal })); });
      const stop = () => { cancel(); resolve(null); };
      run.signal.addEventListener("abort", stop, { once: true });
    });
    return sliceWork(first, step, { win, signal: run.signal })
      .then(result => (result.done && later.length && run.isCurrent() ? rest() : result))
      .then(() => finishPass(run), error => { finishPass(run); report("notify.stats-render", error); });
  }
  function finishPass(run) {
    run.end();
    if (drawing === run) drawing = null;
  }
  function draw(entry) {
    const { tile, def } = entry;
    if (!shown) { release(entry); tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null); entry.drawn = ""; tile.el.dataset.state = "pending"; return; }
    entry.drawn = drawKey(entry);
    try {
      const ctx = context(entry), table = Boolean(ctx.choice.table && def.table);
      tile.el.classList.toggle("is-table", table);
      try { tile.setCaption(def.caption?.(ctx) || ""); } catch { tile.setCaption(""); }
      if (table) {
        const spec = def.table(ctx), cols = Array.isArray(spec.columns) ? spec.columns : [];
        const tableKey = JSON.stringify([cols.map(c => [c.id, c.label, c.align, c.width]), Boolean(spec.sticky ?? true), spec.sort || null]);
        if (entry.live?.mode === "table" && entry.live.key === tableKey && entry.live.table?.el?.isConnected && entry.live.table.el.parentNode === tile.body) {
          entry.live.spec = spec;
          entry.live.table.set(spec.rows);
          tile.el.dataset.state = "ready";
          return;
        }
        release(entry);
        tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null);
        const live = { mode: "table", key: tableKey, spec, table: null };
        live.table = w.dataTable(tile.body, {
          columns: spec.columns, rows: spec.rows, sticky: spec.sticky, sort: spec.sort,
          onRow: spec.onRow ? row => live.spec.onRow(row) : undefined,
          onSort: spec.onSort,
          decorate: spec.decorate ? (node, row) => live.spec.decorate(node, row) : undefined,
        });
        entry.live = live;
        tile.el.dataset.state = "ready";
        return;
      }
      if (entry.live?.mode === "widget" && typeof entry.updater === "function") {
        let kept = false;
        try { kept = entry.updater(ctx) === true; } catch { kept = false; }
        if (kept) { tile.el.dataset.state = tile.el.classList.contains("is-empty") ? "empty" : "ready"; return; }
      }
      release(entry);
      tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null);
      def.draw(ctx);
      if (entry.updater) entry.live = { mode: "widget" };
      tile.el.dataset.state = tile.el.classList.contains("is-empty") ? "empty" : "ready";
    } catch (error) {
      release(entry); tile.body.replaceChildren(); tile.setEmpty(t("This widget could not be drawn."));
      tile.el.dataset.state = "error";
      report("notify.stats-widget", error, { widget: def.id });
    }
  }
  function resized(records) {
    if (destroyed) return;
    const moved = [];
    for (const record of records || []) {
      const entry = entryByBody.get(record.target);
      const box = record.contentRect;
      if (!entry || !box) continue;
      const next = { width: Math.round(box.width), height: Math.round(box.height) };
      if (!(next.width > 0 && next.height > 0) || (entry.box && entry.box.width === next.width && entry.box.height === next.height)) continue;
      entry.box = next;
      if (entry.def.fluid) moved.push(entry.def.id);
    }
    if (moved.length && shown) pass();
  }
  function captions(only) {
    for (const entry of entries.values()) {
      if (only && !only(entry.def)) continue;
      try { entry.tile.setCaption(entry.def.caption?.(context(entry)) || ""); } catch (error) { report("notify.stats-widget", error, { widget: entry.def.id }); }
    }
  }
  function coverage() {
    if (!note) return;
    const info = shown?.coverage || {}, inRange = new Set((shown?.days || []).map(item => item.day)), parts = [];
    const missing = (info.missing || []).filter(key => inRange.has(key)), estimated = (info.estimated || []).filter(key => inRange.has(key));
    if (missing.length) parts.push(t(missing.length === 1 ? "{count} day of this range is not counted: {days}." : "{count} days of this range are not counted: {days}.", { count: missing.length, days: dayList(missing) }));
    const counted = info.counted;
    if (counted && Number.isFinite(counted.days) && typeof counted.from === "string") {
      const whole = counted.days >= num(shown?.range?.days), later = typeof info.wordsFrom === "string" && info.wordsFrom > counted.from && info.wordsFrom <= String(shown?.range?.to || "");
      if (!whole || later) parts.push(text("counted", { day: dateText(counted.from), count: counted.days, words: later ? dateText(info.wordsFrom) : "", whole }));
    }
    if (estimated.length) parts.push(text("estimatedDays", { count: estimated.length, days: dayList(estimated) }));
    for (const sentence of String(info.note || "").split(/(?<=\.)\s+/)) if (sentence.trim()) parts.push(t(sentence.trim()));
    const en = language() === "en";
    note.textContent = parts.filter(Boolean).map(part => part.replace(/…[.。]$/u, "…")).map(part => (!en && part.endsWith("…") ? `${part} ` : part)).join(en ? " " : "").trim();
    note.hidden = !note.textContent;
  }
  function estimateBox(size) {
    const [wide, high] = sizeOf(size);
    return { width: wide * STATS_CELL_ESTIMATE_PX + (wide - 1) * STATS_GAP_PX, height: high * STATS_ROW_ESTIMATE_PX + (high - 1) * STATS_GAP_PX - STATS_TILE_CHROME_PX };
  }
  function chartOf(entry, item) {
    if (!item || typeof item.destroy !== "function") return item;
    entry.items.add(item);
    const destroyChart = item.destroy;
    try { item.destroy = (...args) => { entry.items.delete(item); return destroyChart.apply(item, args); }; } catch (error) { void error; }
    return item;
  }
  function context(entry, extra = {}) {
    const def = entry.def, tile = extra.tile || entry.tile, body = extra.body || tile?.body, size = extra.size || tile?.size || def.size, [wide, high] = sizeOf(size), scope = scopeOf();
    const c = lists(), slice = scopeSlice(scope), measured = body === entry.tile?.body ? entry.box : null, estimate = estimateBox(size);
    return {
      stats: shown, model, def, tile, body, scope, day, size, wide, high, choice: choices.choices[def.id] || EMPTY,
      metrics: at => (at ? pick(c.dayMap.get(at)?.item, scope) : pick(shown?.totals, scope)),
      previous: () => (shown?.previous ? pick(shown.previous, scope) : null),
      values: metric => {
        let arr = slice.values.get(metric);
        if (!arr) {
          arr = (shown?.days || []).map(item => (c.estimated.has(item.day) ? null : num(pick(item, scope)[metric])));
          slice.values.set(metric, arr);
        }
        return arr;
      },
      memo: (key, compute) => {
        if (slice.bag.has(key)) return slice.bag.get(key);
        const value = compute();
        slice.bag.set(key, value);
        return value;
      },
      estimated: at => c.estimated.has(at),
      color: () => (scope ? entryOf(scope)?.color : null) || "var(--orbit-ui-data-accent)",
      series: () => c.series,
      entry: id => entryOf(id),
      dayIndex: () => (day ? (c.dayMap.get(day)?.index ?? -1) : -1),
      date: (key, form) => dateText(key, form),
      range: () => t("Last {range}", { range: rangeName(shownRange()) }),
      against: () => t("vs the {range} before", { range: rangeName(shownRange()) }),
      text: (name, values) => text(name, values),
      chart: item => chartOf(entry, item),
      setScope, setDay, choose: patch => choose(def.id, patch), explain,
      canOpen: () => typeof openFolder === "function",
      openFolder: path => guarded("notify.stats-host", () => openFolder?.(path) === true) === true,
      notice: message => tell(message),
      width: () => measured?.width || estimate.width,
      height: () => measured?.height || estimate.height,
      filling: () => filling,
      onUpdate: fn => { entry.updater = typeof fn === "function" ? fn : null; },
    };
  }

  function historyTileShown() {
    return [...entries.values()].some(entry => entry.def.history === true);
  }
  function startBackfill() {
    if (destroyed || backfillPhase !== "idle" || typeof backfill !== "function") return;
    const value = shown;
    if (!value || loadState.snapshot.phase !== "ready" || !historyTileShown()) return;
    if (value.coverage?.complete === true || num(value.range?.days) >= STATS_HISTORY_DAYS) return;
    backfillPhase = "waiting";
    const controller = new AbortController();
    backfillController = controller;
    void frameScheduler(win).task(() => runBackfill(controller), { priority: "background", signal: controller.signal, key: backfillTaskKey });
  }
  async function runBackfill(controller) {
    if (destroyed || controller.signal.aborted) return;
    backfillPhase = "running";
    const heat = def => def.history === true;
    let fresh = false;
    try {
      fresh = Boolean(await backfill({
        signal: controller.signal,
        onProgress: progress => {
          if (destroyed || controller.signal.aborted || !progress || typeof progress !== "object") return;
          const next = { done: Number(progress.done) || 0, total: Number(progress.total) || 0 };
          if (filling && filling.done === next.done && filling.total === next.total) return;
          filling = next;
          captions(heat);
        },
      }));
      backfillPhase = "done";
    } catch (error) {
      backfillPhase = controller.signal.aborted ? "done" : "failed";
      if (!controller.signal.aborted) report("notify.stats-backfill", error);
    } finally {
      filling = null;
      if (backfillController === controller) backfillController = null;
      if (!destroyed) captions(heat);
    }
    if (fresh && !destroyed && !controller.signal.aborted) void read({ quiet: true });
  }

  function choose(id, patch) {
    const entry = { ...(choices.choices[id] || {}), ...patch };
    for (const key of Object.keys(entry)) if (entry[key] === false || entry[key] === null || entry[key] === undefined) delete entry[key];
    const next = { ...choices.choices };
    if (Object.keys(entry).length) next[id] = entry; else delete next[id];
    choices = { ...choices, choices: next };
    save();
    const target = entries.get(id);
    if (target && shown) draw(target);
  }
  function setRange(days, { keepDay = null } = {}) {
    if (!RANGES.includes(days)) return;
    if (days === choices.range && !keepDay) {
      if (day !== null) {
        day = null;
        pass();
        changed();
      }
      return;
    }
    choices = { ...choices, range: days };
    if (!keepDay) day = null;
    save();
    void read({ keepDay });
  }
  function setScope(id) {
    const next = id && lists().scopeIds.has(id) ? id : null;
    if (next === scopeOf()) return;
    choices = { ...choices, scope: next };
    save();
    pass();
    changed();
  }
  function setDay(value) {
    if (!value || !shown) { if (day === null) return; day = null; pass(); changed(); return; }
    if (lists().dayMap.has(value)) { day = day === value ? null : value; pass(); changed(); return; }
    const to = shown.range?.to || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || value > to) return;
    const back = Math.round((new Date(`${to}T12:00:00`) - new Date(`${value}T12:00:00`)) / 86400000) + 1, wider = RANGES.find(span => span >= back);
    if (!wider) return;
    setRange(wider, { keepDay: value });
    changed();
  }

  function popover(anchor, build, options) {
    const opened = kit.popover(anchor, build, options);
    openPopover = opened || null;
    return opened;
  }
  function menu(entry, panel, close) {
    const ctx = context(entry), def = entry.def, choice = ctx.choice, options = def.choices?.(ctx) || [];
    if (options.length > 1) {
      const section = kit.popSection(panel, t("Show"));
      const current = options.some(option => option.id === choice.metric) ? choice.metric : options[0].id;
      for (const option of options) kit.popRow(section, { label: option.label, checked: option.id === current, choice: "radio", onClick: () => { close(); choose(def.id, { metric: option.id }); } }).dataset.metric = option.id;
    }
    const actions = kit.popSection(panel);
    if (def.table) kit.popRow(actions, { label: choice.table ? t("Show chart") : t("Show data"), icon: choice.table ? "chart-column" : "table-2", onClick: () => { close(); choose(def.id, { table: !choice.table }); } }).dataset.action = "table";
    for (const item of def.menu?.(ctx) || []) kit.popRow(actions, { label: item.label, icon: item.icon, onClick: () => { close(); void Promise.resolve().then(item.run).catch(error => report("notify.stats-action", error, { widget: def.id })); } }).dataset.action = item.id;
    kit.popRow(actions, { label: t("Remove widget"), icon: "circle-minus", onClick: () => { close(); removeTile(def.id); } }).dataset.action = "remove";
  }
  function openGallery(anchor) {
    return popover(anchor, (panel, close) => {
      panel.classList.add("orbit-notify-stats-gallery");
      const missing = [...defs.values()].filter(def => !entries.has(def.id));
      if (!missing.length) { kit.el(kit.popSection(panel), "p", "orbit-notify-stats-gallery-empty", t("Every widget is on the board.")); return; }
      const section = kit.popSection(panel, t("Widgets to add"));
      for (const def of missing) {
        const row = kit.popRow(section, { label: def.title, icon: def.icon, hint: def.sizes.map(size => { const [columns, rows] = sizeOf(size); return t("{columns} × {rows}", { columns, rows }); }).join(" · "), onClick: () => { close(); addTile(def.id); } });
        row.dataset.value = def.id;
        if (def.describe) kit.el(row, "span", "orbit-notify-stats-gallery-text", def.describe);
      }
    }, { placement: "bottom-end", width: 360 });
  }
  function openScopes(anchor) {
    if (!shown) return null;
    const scope = scopeOf(), list = lists().scopes, all = text("all");
    return popover(anchor, (panel, close) => {
      panel.classList.add("orbit-notify-stats-scopes");
      if (all) {
        kit.popRow(kit.popSection(panel), { label: all, icon: model?.scopeIcon, hint: Number.isFinite(shown.scores?.total) ? String(Math.round(shown.scores.total)) : "", checked: !scope,
          onClick: () => { close(); setScope(null); } }).dataset.value = "";
      }
      if (!list.length) return;
      const section = kit.popSection(panel, text("scopes"));
      for (const item of list) {
        const icon = iconNode(item.icon);
        const row = kit.popRow(section, { label: item.label, icon, hint: item.hint === undefined || item.hint === null ? "" : String(item.hint), checked: scope === item.id, onClick: () => { close(); setScope(item.id); } });
        row.dataset.value = item.id; row.dataset.series = item.id;
      }
    }, { placement: "bottom-end", width: 268 });
  }
  function iconNode(drawIcon) {
    if (typeof drawIcon !== "function") return undefined;
    const holder = doc.createElement("span");
    try { drawIcon(holder); } catch { return undefined; }
    const node = holder.firstElementChild;
    if (node) { node.removeAttribute("title"); node.removeAttribute("aria-label"); }
    return node || undefined;
  }
  function point(tile) {
    tile.el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    tile.el.classList.add("is-pointed");
    if (pointTimer !== null) win.clearTimeout(pointTimer);
    pointTimer = win.setTimeout(() => { pointTimer = null; tile.el.classList.remove("is-pointed"); }, STATS_POINT_MS);
  }
  function explain(anchor) {
    const kindOf = def => def.kind || def.id;
    const pointed = [...entries.values()].find(entry => kindOf(entry.def) === "breakdown");
    if (pointed) { point(pointed.tile); return; }
    const def = [...defs.values()].find(item => kindOf(item) === "breakdown");
    if (!def || !shown || !anchor) return;
    popover(anchor, panel => {
      panel.classList.add("orbit-notify-stats-explain");
      kit.el(panel, "div", "orbit-ui-pop-title", def.title);
      const body = kit.el(panel, "div", "orbit-notify-stats-explain-body");
      const explained = { def, tile: null, items: new Set(), box: null };
      try { def.draw(context(explained, { body, size: "6x2", tile: { body, el: panel, size: "6x2", setEmpty() {}, setCaption() {} } })); } catch { body.textContent = t("This widget could not be drawn."); }
    }, { placement: "bottom-start", width: 760 });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    loadState.destroy();
    surface.destroy();
    renderRun.abort();
    backfillController?.abort();
    backfillController = null;
    if (pointTimer !== null) win.clearTimeout(pointTimer);
    pointTimer = null;
    if (openPopover?.el?.isConnected) guarded("notify.stats-host", () => openPopover.close({ focus: false }));
    openPopover = null;
    if (editing) { editing = false; grid?.setEditing(false); }
    observer?.disconnect();
    for (const entry of entries.values()) release(entry);
    entries.clear();
    grid?.destroy();
    root.remove();
  }
  const api = {
    read, setRange, setScope, setDay, setEditing, reset, openGallery, openScopes, destroy,
    scopeEntry: () => { const scope = scopeOf(); return scope ? entryOf(scope) : null; },
    scopes: () => lists().scopes,
    get range() { return choices.range; }, get scope() { return scopeOf(); }, get day() { return day; }, get editing() { return editing; },
    get busy() { return visibleBusy(); }, get stats() { return shown; }, get phase() { return loadState.snapshot.phase; }, el: root,
  };
  const loadState = createLoadState({
    deadlineMs, isEmpty: value => hasNoActivity(value), onChange: loadChanged, value: initialModel(),
    setTimer: (callback, ms) => win.setTimeout(callback, ms), clearTimer: handle => win.clearTimeout(handle),
  });
  const surface = loadSurface(root, { skeleton: drawSkeleton, render: renderValue, renderEmpty: drawNoActivity, label: t("Statistics"), retry: () => retryRead() });
  surface.update(loadState.snapshot);
  afterChange(loadState.snapshot);
  return api;
}

module.exports = {
  createStatsBoard, boardState, dateText, statsSnapshotModel, RANGES, STATS_STYLE_LAYER, STATS_SNAPSHOT_VERSION, STATS_HISTORY_DAYS, STATS_POINT_MS,
  STATS_FIRST_PAINT_TILES, STATS_LOAD_DEADLINE_MS, STATS_CELL_ESTIMATE_PX, STATS_ROW_ESTIMATE_PX, STATS_GAP_PX, STATS_TILE_CHROME_PX,
};
