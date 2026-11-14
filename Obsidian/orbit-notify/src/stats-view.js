"use strict";
// Orbit Notify: the statistics dashboard, the second view of the activity tab. A board
// of tiles on the UI kit's home-screen grid (ui-widgets.js widgetGrid and widget): the key figures first and largest, one
// hero (the score), then the charts; each tile makes one point in one of a few sizes, and an edit mode lets the reader
// rearrange, resize, hide and add tiles back, like widgets on a phone's home screen. The shell reads one result per
// range through the host's `load` (the suite's buildStats result, as the dashboard's contract shapes it), keeps the
// reader's choices through `saveState` (range, scope, layout, hidden tiles, each tile's metric and table twin; the host
// stores them on this device), and redraws tile bodies in place when a choice changes: charts are destroyed before their
// body is replaced, and once destroy() ran no listener, observer, frame or timer of the board is left. stats-widgets.js
// draws each kind of tile; the model says what the suite calls things, which tiles exist, the default layout, the scopes
// and the series. This file and stats-widgets.js are shared verbatim by both suites, so they speak of series, scopes,
// sources, items and nodes only.
//
//   createStatsBoard({ host, model, load, backfill?, state?, saveState?, onScope?, onState?, openFolder?, notify?, logger? })
//     load({ days, refresh, onProgress }) → Promise<result>; backfill({ onProgress }) → Promise<boolean: new days came>;
//     onScope(id | null) after the scope changed; onState(board) after anything the host's toolbar shows changed (range,
//     scope, day, edit mode, a read starting or ending); openFolder(path) → true when it showed the folder; notify(text)
//     tells the reader something in passing (a table copied or not, a read they asked for that failed).
//     A first read that fails shows the error with a Refresh action. Once the board shows a result it stays: a quiet
//     read that fails leaves one diagnostics record, any other read that fails notifies and keeps the board's range.
//   → board: read({ refresh?, quiet? }), setRange(days), setScope(id | null), setDay(day | null), setEditing(on), reset(),
//     openGallery(anchor), openScopes(anchor), scopeEntry(), destroy(); range, scope, day, editing, busy, stats
//   boardState(value) → the reader's choices as stored, field by field (a field that does not check out falls back)
//   RANGES: the ranges in days (7, 30, 90, 365)
//
// The model (each suite brings its own, in the module beside this one):
//   version                     the default layout's version: a layout saved under another one gives way to the default
//   metrics: { [id]: { label, short?, unit?, icon?, good? } }   the result's metric ids as the suite names them; `good`
//                               ("up", "down", "none") colours a change, `short` heads a table column
//   sources: [{ id, label, color, words, removed?, pages? }]     the kinds of writing in order, with their metric ids
//   dimensions: { [id]: { label, color } }                        the score table's parts
//   statuses: [{ id, label, color }]                              task states, in the overview's order
//   widgets: [{ id, kind?, title, icon, describe, sizes?, size?, metric?, metrics?, detail?(metrics, ctx), draw?, … }]
//                               the tiles this board may show (stats-widgets.js has the kinds; an entry with a draw of its
//                               own is a kind of its own); `metrics` lists a tile's choices or columns ("score" included)
//   layout: [{ id, size }]      the default board, in order
//   scopes(result) → [{ id, label, icon?(parent), hint? }]       what the board can narrow to (none: the host offers no
//                               scope control); scopeIcon?: the icon of the scope list's first row, the whole
//   series(result) → [{ id, label, color, icon?(parent), counted? }]   the lines and rows without a scope; the series
//                               marked `counted` make the whole (their mean); with none marked, every named series does
//   graph?(result, scope) → { nodes, links, kinds }; pick?(id, ctx)    the network tile's graph and a node's click
//   overview: [{ id, label, value(result), format? }]; overviewNotes?(result) → [text]
//   texts: { board, all, scopes, score, scoreNote, overall, rank, notCounted, average, total, root, tasks, heatScore,
//     heatPages, writtenRule, writtenRuleTitle, keywordRule, keywordRuleTitle, seriesName, estimated, estimatedDays, counted, release, … }: the suite's
//     words, with {placeholders}. A text the model leaves out leaves out what it names: `all` the scope list's first row
//     (back to the whole), `rank` a scope's place in the score's caption ({rank}, {count}), `release` the overview's
//     optional line, `counted` the line on the days the score reads ({day} and {count} of `coverage.counted`; {words}, the
//     first day with word counts when it comes later, else ""; `whole`, whether the score reads the whole range)
const { Notice } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const w = require("../../orbit-collab-core/ui-widgets");
const { t, language, registerCatalogs } = require("../../orbit-core/runtime/i18n");
registerCatalogs?.([{ "No widgets on the board.": "面板上没有组件。" }]);
const { addDays } = require("../../orbit-collab-core/stats");
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { catalog } = require("./stats-widgets");

const RANGES = Object.freeze([7, 30, 90, 365]);
const ID = /^[A-Za-z][\w-]{0,47}$/, SIZE = /^(?:[1-9]|1[0-2])x[1-6]$/, MAX = 48;
const EMPTY = Object.freeze({});
const num = value => (Number.isFinite(value) ? value : 0);
const sizeOf = size => (SIZE.test(String(size)) ? String(size).split("x").map(Number) : [2, 2]);
const pick = (item, scope) => (scope ? item?.series?.[scope] : item?.total) || EMPTY;
const docOf = node => node?.doc || (node?.getRootNode?.()?.nodeType === 9 ? node.getRootNode() : null) || globalThis.activeDocument || globalThis.document;
const fill = (template, values = {}) => String(template ?? "").replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key]) : match));

// ---- The stored choices -------------------------------------------------------------------------------------------------
// { range, scope, layout, hidden, choices, version }: the range in days; the scope's id (null: everything); the board's
// tiles in order with their sizes (null until the reader changed it: the model's default); the default tiles the reader
// took off (so a later build does not add them again); per tile the chosen metric and whether it shows its table.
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

// ---- Dates --------------------------------------------------------------------------------------------------------------
// "short" 11/13 (axes), "day" 11月13日 (chips, captions), "long" with the weekday, and the year when it is not this one
// or when `year` asks for it (both ends of a span across two years).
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
// A few days in a line: consecutive days as one span ("11月2日–11月5日"), at most four spans.
function dayList(days) {
  const spans = [];
  for (const key of [...new Set(days)].sort()) { const last = spans.at(-1); if (last && addDays(last[1], 1) === key) last[1] = key; else spans.push([key, key]); }
  const text = spans.map(([from, to]) => { const year = from.slice(0, 4) !== to.slice(0, 4); return from === to ? dateText(from) : `${dateText(from, "day", year)}–${dateText(to, "day", year)}`; });
  return (text.length > 4 ? [...text.slice(0, 4), "…"] : text).join(language() === "en" ? ", " : "、");
}

// ---- The board ----------------------------------------------------------------------------------------------------------
function createStatsBoard({ host, model, load, backfill, state, saveState, onScope, onState, openFolder, notify, logger } = {}) {
  const doc = docOf(host), defs = new Map(catalog(model).map(def => [def.id, def])), version = Number.isSafeInteger(model?.version) ? model.version : 0;
  let choices = boardState(state), stats = null, day = null, editing = false, reading = 0, ended = false, filled = false, busy = false, filling = null;
  let cache = { stats: null, series: [], scopes: [], estimated: new Set(), dayMap: new Map(), byId: new Map(), scopeIds: new Set(), slices: new Map() }, columns = "";
  const root = kit.el(host, "div", "orbit-notify-stats");
  const status = kit.el(root, "div", "orbit-notify-stats-status");
  const frame = kit.el(root, "div", "orbit-notify-stats-frame");
  frame.hidden = true;
  const grid = w.widgetGrid(frame, { label: text("board") || t("Statistics"), onReorder: () => { keepLayout(); changed(); } });
  const note = kit.el(frame, "p", "orbit-notify-stats-coverage");
  note.hidden = true;
  const entries = new Map();
  // When the grid's column count changes, tiles that fill their body by measuring it (rows that fit, columns that fit)
  // draw again on the next animation frame; the kit's grid batches its resize updates on frames too.
  const Observer = doc.defaultView?.ResizeObserver;
  const scheduleResize = frameBatched(() => {
    if (ended) return;
    const now = grid.el.style.getPropertyValue("--orbit-ui-widget-cols");
    if (now === columns) return;
    const before = columns;
    columns = now;
    if (before && stats) redraw(def => def.fluid);
  }, () => doc.defaultView);
  const observer = Observer ? new Observer(() => scheduleResize()) : null;
  observer?.observe(grid.el);

  function text(name, values) {
    const value = model?.texts?.[name];
    return typeof value === "function" ? value(values || {}) : value ? fill(value, values) : "";
  }
  function changed() { try { onState?.(api); } catch { /* The host's toolbar follows on the next change. */ } }
  // A word to the reader in passing: through the host's notify, else Obsidian's notice.
  function tell(message) { try { if (typeof notify === "function") notify(message); else new Notice(message); } catch { /* Nothing to show it in. */ } }
  function save() { try { saveState?.(snapshot()); } catch { /* The choice holds for this session. */ } }
  function snapshot() { return { range: choices.range, scope: choices.scope, layout: choices.layout ? choices.layout.map(item => ({ ...item })) : null, hidden: [...choices.hidden], choices: JSON.parse(JSON.stringify(choices.choices)), version: choices.version }; }

  // The model's series and scopes of the result on screen, and the days the result estimates (coverage.estimated), made
  // once per result.
  function lists() {
    if (cache.stats !== stats) {
      let series = [], scopes = [];
      try { series = stats ? model.series?.(stats) || [] : []; } catch { series = []; }
      try { scopes = stats ? model.scopes?.(stats) || [] : []; } catch { scopes = []; }
      const estimated = new Set(Array.isArray(stats?.coverage?.estimated) ? stats.coverage.estimated : []);
      const dayMap = new Map();
      const daysList = Array.isArray(stats?.days) ? stats.days : [];
      for (let i = 0; i < daysList.length; i++) if (daysList[i]?.day) dayMap.set(daysList[i].day, { item: daysList[i], index: i });
      const byId = new Map();
      for (const item of scopes) if (item && !byId.has(item.id)) byId.set(item.id, item);
      for (const item of series) if (item && !byId.has(item.id)) byId.set(item.id, item);
      const scopeIds = new Set(scopes.map(item => item.id));
      cache = { stats, series, scopes, estimated, dayMap, byId, scopeIds, slices: new Map() };
    }
    return cache;
  }
  function scopeSlice(scope) {
    const c = lists(), key = scope || "";
    let slice = c.slices.get(key);
    if (!slice) { slice = { values: new Map(), bag: new Map() }; c.slices.set(key, slice); }
    return slice;
  }
  const entryOf = id => lists().byId.get(id) || null;
  // The scope on screen: the stored one while the result knows it, else everything.
  const scopeOf = () => (choices.scope && lists().scopeIds.has(choices.scope) ? choices.scope : null);

  // ---- Reading ----
  async function read({ refresh = false, quiet = false, keepDay = null } = {}) {
    if (ended) return null;
    const generation = ++reading, days = choices.range;
    busy = true;
    root.classList.toggle("is-reloading", Boolean(stats) && !quiet);
    if (!stats) loading(null);
    changed();
    let result = null;
    try { result = await load({ days, refresh: refresh === true, onProgress: progress => { if (generation === reading && !stats && !ended) loading(progress); } }); }
    catch (error) {
      if (generation !== reading || ended) return null;
      busy = false; root.classList.remove("is-reloading");
      // A failure may pass (a store that is not ready yet): a board that shows a result keeps it.
      if (!stats) failed(error);
      else if (quiet) logger?.warn?.("notify.stats-read", { error: error?.name || "Error" });
      else kept(error);
      changed();
      return null;
    }
    if (generation !== reading || ended) return null;
    busy = false; root.classList.remove("is-reloading");
    const prevStats = stats;
    stats = result && typeof result === "object" ? result : null;
    if (typeof keepDay === "string" && keepDay) day = keepDay;
    if (day && !(stats && lists().dayMap.has(day))) day = null;
    if (!refresh && !keepDay && stats && stats === prevStats && entries.size > 0 && !frame.hidden) {
      grid.fit();
      columns = grid.el.style.getPropertyValue("--orbit-ui-widget-cols");
      changed();
    } else {
      render(); changed();
    }
    if (!filled && typeof backfill === "function" && stats) fillIn();
    return stats;
  }
  // The first read waits with the kit's spinner and the engine's progress; later reads keep the board, dimmed.
  function loading(progress) {
    frame.hidden = true;
    let box = status.querySelector(":scope > .orbit-notify-stats-loading");
    if (!box) {
      status.replaceChildren();
      box = kit.el(status, "div", "orbit-notify-stats-loading");
      kit.spinner(box);
      kit.el(box, "span", "orbit-notify-stats-loading-text");
    }
    box.lastElementChild.textContent = progress?.total > 0 ? t("Counting day {done} of {total}…", { done: Math.min(progress.done, progress.total), total: progress.total }) : t("Loading statistics…");
  }
  function failed(error) {
    frame.hidden = true;
    status.replaceChildren();
    kit.empty(status, { icon: "circle-alert", text: t(error?.message || "Statistics are unavailable."), action: { label: t("Refresh"), icon: "refresh-cw", size: "small", onClick: () => { void read(); } } });
  }
  // A read the reader asked for failed while the board showed a result: the board stays as it is, with the range it shows
  // (a new range goes back) and without a focused day it does not hold; a notice says why.
  function kept(error) {
    const shown = stats?.range?.days;
    if (RANGES.includes(shown) && shown !== choices.range) { choices = { ...choices, range: shown }; save(); }
    if (day && !(stats?.days || []).some(item => item.day === day)) { day = null; redraw(def => def.days); }
    tell(t(error?.message || "Statistics are unavailable."));
  }
  // After the first result, once: the backfill fills the days the heatmap reaches; new days bring a quiet read.
  function fillIn() {
    filled = true;
    Promise.resolve().then(() => backfill({ onProgress: progress => { if (ended) return; filling = progress; captions(def => (def.kind || def.id) === "heatmap"); } }))
      .then(fresh => { filling = null; if (ended) return; if (fresh) void read({ quiet: true }); else captions(def => (def.kind || def.id) === "heatmap"); })
      .catch(() => { filling = null; if (!ended) captions(def => (def.kind || def.id) === "heatmap"); });
  }

  // ---- Layout ----
  // The tiles in order: the saved layout of this version (unknown tiles dropped, default tiles of a later build that the
  // reader never took off appended), else the model's default.
  function placed() {
    const saved = choices.layout && choices.version === version ? choices.layout : null, hidden = new Set(saved ? choices.hidden : []), out = [], seen = new Set();
    const take = item => { const def = defs.get(item?.id); if (!def || seen.has(def.id)) return; seen.add(def.id); out.push({ id: def.id, size: def.sizes.includes(item.size) ? item.size : def.size }); };
    for (const item of saved || model?.layout || []) take(item);
    if (saved) for (const item of model?.layout || []) if (!hidden.has(item.id)) take(item);
    return out;
  }
  function keepLayout() {
    const layout = grid.order().filter(id => entries.has(id)).map(id => ({ id, size: entries.get(id).tile.size }));
    const shown = new Set(layout.map(item => item.id));
    choices = { ...choices, layout, hidden: (model?.layout || []).map(item => item.id).filter(id => !shown.has(id)), version };
    save();
  }
  function create(item) {
    const def = defs.get(item.id), entry = { def, tile: null, items: new Set(), live: null, updater: null };
    const actions = (def.actions || []).map(action => ({ id: action.id, icon: action.icon, label: typeof action.label === "function" ? action.label(context(entry)) : action.label,
      onClick: event => { try { action.run(context(entry), event.currentTarget); } catch (error) { logger?.warn?.("notify.stats-action", { widget: def.id, error: error?.name || "Error" }); } } }));
    entry.tile = w.widget(grid, { id: def.id, title: def.title, icon: def.icon, size: item.size, sizes: def.sizes, tone: def.tone, actions,
      onResize: () => { keepLayout(); draw(entry); changed(); }, onRemove: () => { removeTile(def.id); return false; }, menu: (panel, close) => menu(entry, panel, close) });
    entries.set(def.id, entry);
    return entry;
  }
  // Puts the tiles of the layout on the grid in its order (tiles that left are released first).
  function arrange() {
    const want = placed(), ids = new Set(want.map(item => item.id));
    for (const [id, entry] of [...entries]) if (!ids.has(id)) { release(entry); entries.delete(id); grid.remove(id); }
    for (const item of want) { const entry = entries.get(item.id); if (!entry) create(item); else if (entry.tile.size !== item.size) entry.tile.setSize(item.size); }
    if (grid.order().join("\n") !== want.map(item => item.id).join("\n")) want.forEach((item, index) => grid.move(item.id, index));
  }
  function removeTile(id) {
    const entry = entries.get(id);
    if (!entry) return;
    release(entry); entries.delete(id); grid.remove(id);
    keepLayout();
    if (!entries.size && stats && !quiet(stats)) emptyBoard();
    changed();
  }
  function addTile(id) {
    const def = defs.get(id);
    if (!def || entries.has(id)) return;
    const wasEmpty = !entries.size;
    const entry = create({ id, size: def.size });
    keepLayout();
    if (stats && !quiet(stats)) {
      if (wasEmpty || frame.hidden) {
        status.replaceChildren();
        frame.hidden = false;
        grid.fit();
        columns = grid.el.style.getPropertyValue("--orbit-ui-widget-cols");
      }
      draw(entry);
      if (wasEmpty) coverage();
    }
    entry.tile.el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    changed();
  }
  function setEditing(on) {
    editing = Boolean(on);
    grid.setEditing(editing); root.classList.toggle("is-editing", editing);
    changed();
  }
  // The default layout again (tile choices stay).
  function reset() {
    choices = { ...choices, layout: null, hidden: [], version };
    save();
    for (const [id, entry] of [...entries]) { release(entry); entries.delete(id); grid.remove(id); }
    if (stats) render();
    changed();
  }

  // ---- Drawing ----
  function render() {
    status.replaceChildren();
    if (!stats || quiet(stats)) { frame.hidden = true; if (stats) nothing(); return; }
    arrange();
    if (!entries.size) { emptyBoard(); return; }
    frame.hidden = false;
    grid.fit();
    columns = grid.el.style.getPropertyValue("--orbit-ui-widget-cols");
    redraw();
    coverage();
  }
  // A range in which nothing happened says so, with the next longer range as the way out.
  const quiet = result => (result.days || []).every(item => Object.values(item.total || {}).every(value => !value));
  function nothing() {
    const wider = RANGES.find(span => span > choices.range);
    kit.empty(status, { icon: "calendar-x", text: t("No activity in the last {range}.", { range: rangeName(choices.range) }),
      action: wider ? { label: t("Show the last {range}", { range: rangeName(wider) }), size: "small", onClick: () => setRange(wider) } : undefined });
  }
  function emptyBoard() {
    frame.hidden = true;
    status.replaceChildren();
    kit.empty(status, { icon: "layout-grid", text: t("No widgets on the board."),
      action: { label: t("Restore default"), icon: "rotate-ccw", size: "small", onClick: () => reset() } });
  }
  function release(entry) {
    for (const item of entry.items) { try { item.destroy?.(); } catch { /* Already gone. */ } }
    entry.items.clear();
    entry.live = null;
    entry.updater = null;
  }
  function draw(entry, { measured = false } = {}) {
    if (!measured) measure(entry);
    const { tile, def } = entry;
    if (!stats) { release(entry); tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null); return; }
    const ctx = context(entry), table = Boolean(ctx.choice.table && def.table);
    tile.el.classList.toggle("is-table", table);
    try { tile.setCaption(def.caption?.(ctx) || ""); } catch { tile.setCaption(""); }
    try {
      if (table) {
        const spec = def.table(ctx), cols = Array.isArray(spec.columns) ? spec.columns : [];
        const tableKey = JSON.stringify([cols.map(c => [c.id, c.label, c.align, c.width]), Boolean(spec.sticky ?? true), spec.sort || null]);
        if (entry.live?.mode === "table" && entry.live.key === tableKey && entry.live.table?.el?.isConnected && entry.live.table.el.parentNode === tile.body) {
          entry.live.spec = spec;
          entry.live.table.set(spec.rows);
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
        return;
      }
      if (entry.live?.mode === "widget" && typeof entry.updater === "function") {
        let kept = false;
        try { kept = entry.updater(ctx) === true; } catch { kept = false; }
        if (kept) return;
      }
      release(entry);
      tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null);
      def.draw(ctx);
      if (entry.updater) entry.live = { mode: "widget" };
    } catch (error) {
      release(entry); tile.body.replaceChildren(); tile.setEmpty(t("This widget could not be drawn."));
      logger?.warn?.("notify.stats-widget", { widget: def.id, error: error?.name || "Error" });
    }
  }
  // Every tile (or those `only` picks) again; their bodies are measured first, in one layout, before any of them changes.
  function redraw(only) {
    const list = [...entries.values()].filter(entry => !only || only(entry.def));
    for (const entry of list) measure(entry);
    for (const entry of list) draw(entry, { measured: true });
  }
  // A body keeps its size while its content changes (the grid sizes the tile), so a draw reads the size taken before.
  function measure(entry) { entry.box = { width: entry.tile.body.clientWidth, height: entry.tile.body.clientHeight }; }
  function captions(only) {
    for (const entry of entries.values()) {
      if (only && !only(entry.def)) continue;
      try { entry.tile.setCaption(entry.def.caption?.(context(entry)) || ""); } catch { /* The caption stays. */ }
    }
  }
  // One quiet line under the grid: days of the range that are not counted, the days the score reads (and from which day
  // word counts exist, when that comes later), estimated days, and what the engine could not read. A list of days cut
  // short ends with "…" and takes no full stop after it.
  function coverage() {
    const info = stats?.coverage || {}, inRange = new Set((stats?.days || []).map(item => item.day)), parts = [];
    const missing = (info.missing || []).filter(key => inRange.has(key)), estimated = (info.estimated || []).filter(key => inRange.has(key));
    if (missing.length) parts.push(t(missing.length === 1 ? "{count} day of this range is not counted: {days}." : "{count} days of this range are not counted: {days}.", { count: missing.length, days: dayList(missing) }));
    const counted = info.counted;
    if (counted && Number.isFinite(counted.days) && typeof counted.from === "string") {
      const whole = counted.days >= num(stats?.range?.days), later = typeof info.wordsFrom === "string" && info.wordsFrom > counted.from && info.wordsFrom <= String(stats?.range?.to || "");
      if (!whole || later) parts.push(text("counted", { day: dateText(counted.from), count: counted.days, words: later ? dateText(info.wordsFrom) : "", whole }));
    }
    if (estimated.length) parts.push(text("estimatedDays", { count: estimated.length, days: dayList(estimated) }));
    for (const sentence of String(info.note || "").split(/(?<=\.)\s+/)) if (sentence.trim()) parts.push(t(sentence.trim()));
    const en = language() === "en";
    note.textContent = parts.filter(Boolean).map(part => part.replace(/…[.。]$/u, "…")).map(part => (!en && part.endsWith("…") ? `${part} ` : part)).join(en ? " " : "").trim();
    note.hidden = !note.textContent;
  }
  function context(entry, extra = {}) {
    const def = entry.def, tile = extra.tile || entry.tile, body = extra.body || tile?.body, size = extra.size || tile?.size || def.size, [wide, high] = sizeOf(size), scope = scopeOf();
    const estimate = sizeOf(size), cell = 166, row = 148, c = lists(), slice = scopeSlice(scope);
    return {
      stats, model, def, tile, body, scope, day, size, wide, high, choice: choices.choices[def.id] || EMPTY,
      metrics: at => (at ? pick(c.dayMap.get(at)?.item, scope) : pick(stats?.totals, scope)),
      previous: () => (stats?.previous ? pick(stats.previous, scope) : null),
      // A day the result estimates (coverage.estimated) counts in no figure, so its line has no value there (null).
      values: metric => {
        let arr = slice.values.get(metric);
        if (!arr) {
          arr = (stats?.days || []).map(item => (c.estimated.has(item.day) ? null : num(pick(item, scope)[metric])));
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
      range: () => t("Last {range}", { range: rangeName(choices.range) }),
      against: () => t("vs the {range} before", { range: rangeName(choices.range) }),
      text: (name, values) => text(name, values),
      chart: item => { if (item && typeof item.destroy === "function") entry.items.add(item); return item; },
      setScope, setDay, choose: patch => choose(def.id, patch), explain,
      canOpen: () => typeof openFolder === "function",
      openFolder: path => { try { return openFolder?.(path) === true; } catch { return false; } },
      notice: message => tell(message),
      width: () => (body === entry.tile?.body && entry.box?.width) || body?.clientWidth || estimate[0] * cell,
      height: () => (body === entry.tile?.body && entry.box?.height) || body?.clientHeight || estimate[1] * (row + 12) - 70,
      filling: () => filling,
      onUpdate: fn => { if (entry) entry.updater = typeof fn === "function" ? fn : null; },
    };
  }

  // ---- Choices ----
  function choose(id, patch) {
    const entry = { ...(choices.choices[id] || {}), ...patch };
    for (const key of Object.keys(entry)) if (entry[key] === false || entry[key] === null || entry[key] === undefined) delete entry[key];
    const next = { ...choices.choices };
    if (Object.keys(entry).length) next[id] = entry; else delete next[id];
    choices = { ...choices, choices: next };
    save();
    const target = entries.get(id);
    if (target) draw(target);
  }
  function setRange(days, { keepDay = null } = {}) {
    if (!RANGES.includes(days)) return;
    if (days === choices.range && !keepDay) {
      if (day !== null) {
        day = null;
        if (stats && !frame.hidden) redraw(def => def.days);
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
    if (stats && !frame.hidden) { redraw(); }
    try { onScope?.(next); } catch { /* The host follows on the next change. */ }
    changed();
  }
  // A day of the range is focused (again: unfocused); a day before the range widens the range to the shortest that holds it.
  function setDay(value) {
    if (!value || !stats) { if (day === null) return; day = null; redraw(def => def.days); changed(); return; }
    if (lists().dayMap.has(value)) { day = day === value ? null : value; redraw(def => def.days); changed(); return; }
    const to = stats.range?.to || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || value > to) return;
    const back = Math.round((new Date(`${to}T12:00:00`) - new Date(`${value}T12:00:00`)) / 86400000) + 1, wider = RANGES.find(span => span >= back);
    if (!wider) return;
    setRange(wider, { keepDay: value });
    changed();
  }

  // ---- Popovers ----
  function menu(entry, panel, close) {
    const ctx = context(entry), def = entry.def, choice = ctx.choice, options = def.choices?.(ctx) || [];
    if (options.length > 1) {
      const section = kit.popSection(panel, t("Show"));
      const current = options.some(option => option.id === choice.metric) ? choice.metric : options[0].id;
      for (const option of options) kit.popRow(section, { label: option.label, checked: option.id === current, onClick: () => { close(); choose(def.id, { metric: option.id }); } }).dataset.metric = option.id;
    }
    const actions = kit.popSection(panel);
    if (def.table) kit.popRow(actions, { label: choice.table ? t("Show chart") : t("Show data"), icon: choice.table ? "chart-column" : "table-2", onClick: () => { close(); choose(def.id, { table: !choice.table }); } }).dataset.action = "table";
    for (const item of def.menu?.(ctx) || []) kit.popRow(actions, { label: item.label, icon: item.icon, onClick: () => { close(); void Promise.resolve().then(item.run).catch(() => {}); } }).dataset.action = item.id;
    kit.popRow(actions, { label: t("Remove widget"), icon: "circle-minus", onClick: () => { close(); removeTile(def.id); } }).dataset.action = "remove";
  }
  // Every tile of the catalog that is not on the board: icon, name, one line on what it shows, its sizes.
  function openGallery(anchor) {
    return kit.popover(anchor, (panel, close) => {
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
  // The whole (when the model names it), then each scope with its hint (the host's scope button opens this).
  function openScopes(anchor) {
    if (!stats) return null;
    const scope = scopeOf(), list = lists().scopes, all = text("all");
    return kit.popover(anchor, (panel, close) => {
      panel.classList.add("orbit-notify-stats-scopes");
      if (all) {
        kit.popRow(kit.popSection(panel), { label: all, icon: model?.scopeIcon, hint: Number.isFinite(stats.scores?.total) ? String(Math.round(stats.scores.total)) : "", checked: !scope,
          onClick: () => { close(); setScope(null); } }).dataset.value = "";
      }
      if (!list.length) return;
      const section = kit.popSection(panel, text("scopes"));
      for (const item of list) {
        const icon = made(item.icon);
        const row = kit.popRow(section, { label: item.label, icon, hint: item.hint === undefined || item.hint === null ? "" : String(item.hint), checked: scope === item.id, onClick: () => { close(); setScope(item.id); } });
        row.dataset.value = item.id; row.dataset.series = item.id;
      }
    }, { placement: "bottom-end", width: 268 });
  }
  function made(draw) {
    if (typeof draw !== "function") return undefined;
    const holder = doc.createElement("span");
    try { draw(holder); } catch { return undefined; }
    const node = holder.firstElementChild;
    if (node) { node.removeAttribute("title"); node.removeAttribute("aria-label"); }
    return node || undefined;
  }
  // The open formula: the breakdown tile when it is on the board, else the same table in a popover.
  function explain(anchor) {
    const kindOf = def => def.kind || def.id;
    const shown = [...entries.values()].find(entry => kindOf(entry.def) === "breakdown");
    if (shown) {
      shown.tile.el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      shown.tile.el.classList.remove("is-pointed"); void shown.tile.el.offsetWidth; shown.tile.el.classList.add("is-pointed");
      return;
    }
    const def = [...defs.values()].find(item => kindOf(item) === "breakdown");
    if (!def || !stats || !anchor) return;
    kit.popover(anchor, panel => {
      panel.classList.add("orbit-notify-stats-explain");
      kit.el(panel, "div", "orbit-ui-pop-title", def.title);
      const body = kit.el(panel, "div", "orbit-notify-stats-explain-body"), items = new Set();
      try { def.draw(context({ def, tile: null, items }, { body, size: "6x2", tile: { body, el: panel, size: "6x2", setEmpty() {}, setCaption() {} } })); } catch { body.textContent = t("This widget could not be drawn."); }
    }, { placement: "bottom-start", width: 760 });
  }

  function destroy() {
    if (ended) return;
    ended = true; reading++;
    if (editing) { editing = false; grid.setEditing(false); }
    scheduleResize.cancel();
    observer?.disconnect();
    for (const entry of entries.values()) release(entry);
    entries.clear();
    grid.destroy();
    root.remove();
  }
  const api = {
    read, setRange, setScope, setDay, setEditing, reset, openGallery, openScopes, destroy,
    scopeEntry: () => { const scope = scopeOf(); return scope ? entryOf(scope) : null; },
    scopes: () => lists().scopes,
    get range() { return choices.range; }, get scope() { return scopeOf(); }, get day() { return day; }, get editing() { return editing; },
    get busy() { return busy; }, get stats() { return stats; }, el: root,
  };
  return api;
}

module.exports = { createStatsBoard, boardState, RANGES, dateText };
