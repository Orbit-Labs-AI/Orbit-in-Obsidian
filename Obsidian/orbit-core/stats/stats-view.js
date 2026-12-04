"use strict";
const { Notice } = require("obsidian");
const kit = require("../ui/ui-kit");
const w = require("../ui/ui-widgets");
const { cachedDtf } = require("../ui/dates");
const { t, language } = require("../runtime/i18n");
const { ensureKitStyles } = require("../ui/kit-styles");
const { addDays } = require("./stats");
const { catalog } = require("./stats-widgets");

const RANGES = Object.freeze([7, 30, 90, 365]);
const STATS_FIRST_PAINT_TILES = 8;
const HISTORY_DAYS = 365, POINT_MS = 1200, LOAD_DEADLINE_MS = 15000;
const CELL_PX = 166, ROW_PX = 148, GAP_PX = 12, CHROME_PX = 70;
const ID = /^[A-Za-z][\w-]{0,47}$/, SIZE = /^(?:[1-9]|1[0-2])x[1-6]$/, MAX = 48, EMPTY = Object.freeze({});
const num = v => (Number.isFinite(v) ? v : 0);
const sizeOf = s => (SIZE.test(String(s)) ? String(s).split("x").map(Number) : [2, 2]);
const pick = (item, scope) => (scope ? item?.series?.[scope] : item?.total) || EMPTY;
const fill = (tpl, vals = {}) => String(tpl ?? "").replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vals, k) ? String(vals[k]) : m));

function boardState(val) {
  const src = val && typeof val === "object" && !Array.isArray(val) ? val : {}, seen = new Set(), layout = [];
  for (const item of Array.isArray(src.layout) ? src.layout : []) {
    if (layout.length >= MAX || !item || typeof item.id !== "string" || !ID.test(item.id) || seen.has(item.id) || !SIZE.test(String(item.size))) continue;
    seen.add(item.id); layout.push({ id: item.id, size: String(item.size) });
  }
  const hidden = [...new Set((Array.isArray(src.hidden) ? src.hidden : []).filter(id => typeof id === "string" && ID.test(id)))].slice(0, MAX);
  const choices = {}, given = src.choices && typeof src.choices === "object" && !Array.isArray(src.choices) ? src.choices : {};
  for (const [id, ch] of Object.entries(given).slice(0, MAX)) {
    if (!ID.test(id) || !ch || typeof ch !== "object") continue;
    const e = {};
    if (typeof ch.metric === "string" && ID.test(ch.metric)) e.metric = ch.metric;
    if (ch.table === true) e.table = true;
    if (Object.keys(e).length) choices[id] = e;
  }
  const scope = typeof src.scope === "string" && src.scope && src.scope.length <= 128 && !/[\u0000-\u001f]/.test(src.scope) ? src.scope : null;
  return { range: RANGES.includes(src.range) ? src.range : 30, scope, layout: Array.isArray(src.layout) ? layout : null, hidden, choices,
    version: Number.isSafeInteger(src.version) && src.version >= 0 ? src.version : 0 };
}

const dateCache = new Map();
function dateText(key, form = "day", year = false) {
  const raw = String(key || "");
  if (raw.length !== 10 || raw.charCodeAt(4) !== 45 || raw.charCodeAt(7) !== 45) return "";
  const y = +raw.slice(0, 4), m = +raw.slice(5, 7), d = +raw.slice(8, 10);
  if (!(y > 0 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return "";
  const lang = language(), other = Boolean(year || y !== new Date().getFullYear());
  const ck = `${lang}:${form}:${other ? 1 : 0}:${raw}`;
  const hit = dateCache.get(ck);
  if (hit !== undefined) return hit;
  let out = raw;
  try {
    const opts = form === "short" ? { month: "numeric", day: "numeric" }
      : { month: lang === "en" ? "short" : "long", day: "numeric", ...(form === "long" ? { weekday: "short" } : {}), ...(other ? { year: "numeric" } : {}) };
    out = cachedDtf(`sv:${lang}:${form}:${other ? 1 : 0}`, lang, opts).format(new Date(y, m - 1, d, 12));
  } catch {}
  if (dateCache.size >= 4096) dateCache.clear();
  dateCache.set(ck, out);
  return out;
}

const rangeName = days => (days === 365 ? t("1 year") : t("{count} days", { count: days }));
function dayList(days) {
  const spans = [];
  for (const k of [...new Set(days)].sort()) { const last = spans.at(-1); if (last && addDays(last[1], 1) === k) last[1] = k; else spans.push([k, k]); }
  const text = spans.map(([a, b]) => { const yr = a.slice(0, 4) !== b.slice(0, 4); return a === b ? dateText(a) : `${dateText(a, "day", yr)}–${dateText(b, "day", yr)}`; });
  return (text.length > 4 ? [...text.slice(0, 4), "…"] : text).join(language() === "en" ? ", " : "、");
}

const isStatsResult = v => Boolean(v) && typeof v === "object" && !Array.isArray(v) && Array.isArray(v.days) && v.days.every(x => x && typeof x === "object");
const hasNoActivity = r => (r.days || []).every(x => Object.values(x.total || {}).every(v => !v));
const snapModel = r => {
  if (!isStatsResult(r)) return null;
  const kw = r.keywords && typeof r.keywords === "object" ? { total: r.keywords.total || [], series: r.keywords.series || {} } : undefined;
  return { ...r, ...(kw ? { keywords: kw } : {}) };
};

const serials = new WeakMap();
let nextSerial = 0;
const serialOf = v => { if (!v || typeof v !== "object") return 0; let s = serials.get(v); if (s === undefined) serials.set(v, s = ++nextSerial); return s; };

function createStatsBoard({ host, model, load, backfill, state, saveState, onState, openFolder, notify, logger, snapshot, deadlineMs = LOAD_DEADLINE_MS } = {}) {
  const { createLoadState, LOAD_TIMEOUT_CODE } = require("../ui/load-state");
  const { loadSurface, skeleton } = require("../ui/loading");
  const { frameScheduler, sliceWork, createRenderRun } = require("../runtime/frame");
  const doc = kit.docOf(host), win = doc.defaultView || globalThis, defs = new Map(catalog(model).map(d => [d.id, d]));
  const version = Number.isSafeInteger(model?.version) ? model.version : 0;
  ensureKitStyles(doc, "stats");
  let choices = boardState(state), shown = null, day = null, pendingDay = null, editing = false, destroyed = false;
  let filling = null, bfPhase = "idle", bfCtrl = null, lastToolbar = "", lastRead = null, pointTimer = null, openPop = null, drawing = null;
  let cache = { stats: null, series: [], scopes: [], estimated: new Set(), dayMap: new Map(), byId: new Map(), scopeIds: new Set(), slices: new Map() };
  const entries = new Map(), entryByBody = new WeakMap(), written = new Map(), renderRun = createRenderRun(), bfKey = Object.freeze({ board: "stats-backfill" });
  const root = kit.el(host, "div", "orbit-notify-stats");
  let frame = null, grid = null, note = null, noTiles = null;
  const observer = win.ResizeObserver ? new win.ResizeObserver(resized) : null;

  const report = (ev, err, data = {}) => { try { logger?.warn?.(ev, { ...data, error: err?.code || err?.name || "Error" }); } catch {} };
  const guarded = (ev, fn) => { try { return fn(); } catch (err) { report(ev, err); return undefined; } };
  const text = (name, vals) => { const v = model?.texts?.[name]; return typeof v === "function" ? v(vals || {}) : v ? fill(v, vals) : ""; };
  const tell = msg => guarded("notify.stats-host", () => (typeof notify === "function" ? notify(msg) : new Notice(msg)));
  const stored = () => ({ range: choices.range, scope: choices.scope, layout: choices.layout ? choices.layout.map(x => ({ ...x })) : null, hidden: [...choices.hidden], choices: JSON.parse(JSON.stringify(choices.choices)), version: choices.version });
  const save = () => guarded("notify.stats-host", () => saveState?.(stored()));
  const snapStore = days => (typeof snapshot === "function" ? guarded("notify.stats-snapshot", () => snapshot(days)) || null : null);
  function storedModel(days) {
    const store = snapStore(days);
    if (typeof store?.read !== "function") return null;
    const found = guarded("notify.stats-snapshot", () => store.read());
    return found?.then ? found.then(x => (isStatsResult(x?.model) ? x.model : null), () => null) : isStatsResult(found?.model) ? found.model : null;
  }

  function lists() {
    if (cache.stats !== shown) {
      let series = [], scopes = [];
      try { series = shown ? model.series?.(shown) || [] : []; } catch {}
      try { scopes = shown ? model.scopes?.(shown) || [] : []; } catch {}
      series = Array.isArray(series) ? series.filter(x => x && typeof x === "object") : [];
      scopes = Array.isArray(scopes) ? scopes.filter(x => x && typeof x === "object") : [];
      const dayMap = new Map(), byId = new Map();
      (shown?.days || []).forEach((x, i) => { if (x?.day) dayMap.set(x.day, { item: x, index: i }); });
      for (const x of scopes) if (!byId.has(x.id)) byId.set(x.id, x);
      for (const x of series) if (!byId.has(x.id)) byId.set(x.id, x);
      cache = { stats: shown, series, scopes, estimated: new Set(Array.isArray(shown?.coverage?.estimated) ? shown.coverage.estimated : []), dayMap, byId, scopeIds: new Set(scopes.map(x => x.id)), slices: new Map() };
    }
    return cache;
  }
  function scopeSlice(scope) {
    const c = lists(), k = scope || "";
    let sl = c.slices.get(k);
    if (!sl) c.slices.set(k, sl = { values: new Map(), bag: new Map() });
    return sl;
  }
  const entryOf = id => lists().byId.get(id) || null;
  const scopeOf = () => (choices.scope && lists().scopeIds.has(choices.scope) ? choices.scope : null);
  const shownRange = () => (RANGES.includes(shown?.range?.days) ? shown.range.days : choices.range);
  const visibleBusy = () => !destroyed && loadState.busy && !loadState.snapshot.quiet;

  function changed() {
    const tb = [visibleBusy() ? 1 : 0, choices.range, scopeOf() || "", day || "", editing ? 1 : 0, serialOf(lists().scopes)].join("\0");
    if (tb === lastToolbar) return;
    lastToolbar = tb;
    guarded("notify.stats-host", () => onState?.(api));
  }
  function afterChange(snap) {
    if ((snap.phase === "ready" || snap.phase === "empty" || snap.phase === "error") && snap.requestId && snap.requestId === lastRead?.requestId) {
      const r = lastRead; lastRead = { ...r, requestId: -1 };
      if (snap.phase === "error") {
        pendingDay = null;
        if (!r.quiet) {
          report(snap.error?.code === LOAD_TIMEOUT_CODE ? "notify.stats-timeout" : "notify.stats-read", snap.error,
            snap.error?.code === LOAD_TIMEOUT_CODE ? { days: r.days, done: r.progress?.done ?? null, total: r.progress?.total ?? null } : { days: r.days });
          if (shown) {
            const range = shown?.range?.days;
            if (RANGES.includes(range) && range !== choices.range) { choices = { ...choices, range }; save(); }
            if (day && !lists().dayMap.has(day)) { day = null; pass(); }
          }
        }
      } else {
        if (snap.value && snap.value?.range?.days === r.days && written.get(r.days) !== snap.value) {
          const store = snapStore(r.days);
          if (typeof store?.write === "function") { written.set(r.days, snap.value); guarded("notify.stats-snapshot", () => { const m = snapModel(snap.value); if (m) store.write(m); }); }
        }
        if (snap.phase === "ready") startBackfill();
      }
    }
    changed();
  }

  function read({ refresh = false, quiet = false, keepDay = null } = {}) {
    if (destroyed) return Promise.resolve(null);
    const days = choices.range, key = `${days}:${refresh === true ? 1 : 0}`;
    if (typeof keepDay === "string" && keepDay) pendingDay = keepDay; else if (!quiet) pendingDay = null;
    const running = lastRead;
    if (!quiet && running && !running.quiet && running.key === key && loadState.busy && running.requestId === loadState.snapshot.requestId) return running.promise;
    if (!quiet && bfPhase === "failed") bfPhase = "idle";
    const rec = { key, days, refresh: refresh === true, quiet: Boolean(quiet), requestId: 0, progress: null, promise: null };
    rec.promise = loadState.request(async ({ signal, progress }) => {
      rec.requestId = loadState.snapshot.requestId; lastRead = rec;
      const storedVal = shown?.range?.days === rec.days ? null : storedModel(rec.days);
      let partialShown = false;
      const showPartial = v => { if (!signal.aborted && isStatsResult(v)) { partialShown = true; progress({ partial: v }); } };
      if (storedVal?.then) storedVal.then(v => { if (!partialShown && v) showPartial(v); }); else if (storedVal) showPartial(storedVal);
      const res = await load({
        days: rec.days, refresh: rec.refresh, signal,
        onProgress: u => {
          if (signal.aborted || !u || typeof u !== "object") return;
          rec.progress = { done: u.done, total: u.total };
          const next = { done: u.done, total: u.total };
          if (isStatsResult(u.partial)) { partialShown = true; next.partial = u.partial; }
          progress(next);
        },
      });
      if (!isStatsResult(res)) throw Object.assign(new Error("Statistics are unavailable."), { name: "InvalidStatsResult" });
      return res;
    }, { quiet: Boolean(quiet), coalesce: Boolean(quiet) }).then(r => (destroyed || r.phase === "error" ? null : r.value ?? null));
    changed();
    return rec.promise;
  }

  function placed() {
    const saved = choices.layout && choices.version === version ? choices.layout : null, hid = new Set(saved ? choices.hidden : []), out = [], seen = new Set();
    const take = x => { const d = defs.get(x?.id); if (!d || seen.has(d.id)) return; seen.add(d.id); out.push({ id: d.id, size: d.sizes.includes(x.size) ? x.size : d.size }); };
    for (const x of saved || model?.layout || []) take(x);
    if (saved) for (const x of model?.layout || []) if (!hid.has(x.id)) take(x);
    return out;
  }
  function keepLayout() {
    const layout = grid.order().filter(id => entries.has(id)).map(id => ({ id, size: entries.get(id).tile.size }));
    const shownIds = new Set(layout.map(x => x.id));
    choices = { ...choices, layout, hidden: (model?.layout || []).map(x => x.id).filter(id => !shownIds.has(id)), version };
    save();
  }
  function ensureFrame(content) {
    if (frame) return;
    frame = kit.el(content, "div", "orbit-notify-stats-frame");
    grid = w.widgetGrid(frame, { label: text("board") || t("Statistics"), onReorder: () => { keepLayout(); changed(); } });
    note = kit.el(frame, "p", "orbit-notify-stats-coverage"); note.hidden = true;
  }
  function renderValue(content, val) {
    ensureFrame(content);
    const prev = shown; shown = val;
    if (pendingDay && lists().dayMap.has(pendingDay)) { day = pendingDay; pendingDay = null; }
    if (day && !lists().dayMap.has(day)) day = null;
    const want = placed(), ids = new Set(want.map(x => x.id));
    for (const [id, e] of [...entries]) if (!ids.has(id)) dropEntry(id, e);
    for (const x of want) { const e = entries.get(x.id); if (!e) create(x); else if (e.tile.size !== x.size) { e.tile.setSize(x.size); e.drawn = ""; } }
    if (grid.order().join("\n") !== want.map(x => x.id).join("\n")) want.forEach((x, i) => grid.move(x.id, i));
    if (!entries.size) {
      frame.hidden = true;
      noTiles ||= kit.empty(content, { icon: "layout-grid", text: t("No widgets on the board."), action: { label: t("Restore default"), icon: "rotate-ccw", size: "small", onClick: () => reset() } });
      return;
    }
    frame.hidden = false; noTiles?.remove(); noTiles = null;
    if (val === prev && drawing?.isCurrent()) return;
    pass();
    if (val !== prev) coverage();
  }

  function create(item) {
    const def = defs.get(item.id), entry = { def, tile: null, items: new Set(), live: null, updater: null, box: null, drawn: "" };
    const actions = (def.actions || []).map(a => ({ id: a.id, icon: a.icon, label: typeof a.label === "function" ? guarded("notify.stats-action", () => a.label(context(entry))) || "" : a.label,
      onClick: e => { try { a.run(context(entry), e.currentTarget); } catch (err) { report("notify.stats-action", err, { widget: def.id }); } } }));
    entry.tile = w.widget(grid, { id: def.id, title: def.title, icon: def.icon, size: item.size, sizes: def.sizes, tone: def.tone, actions,
      onResize: () => { keepLayout(); entry.drawn = ""; draw(entry); changed(); }, onRemove: () => { removeTile(def.id); return false; }, menu: (p, cl) => menu(entry, p, cl) });
    entry.tile.el.dataset.state = "pending";
    entryByBody.set(entry.tile.body, entry); observer?.observe(entry.tile.body); entries.set(def.id, entry);
    return entry;
  }
  function dropEntry(id, entry) { release(entry); observer?.unobserve(entry.tile.body); entries.delete(id); grid.remove(id); }
  function removeTile(id) {
    const entry = entries.get(id); if (!entry) return;
    dropEntry(id, entry); keepLayout();
    if (!entries.size && shown && frame) {
      frame.hidden = true;
      noTiles ||= kit.empty(surface.content, { icon: "layout-grid", text: t("No widgets on the board."), action: { label: t("Restore default"), icon: "rotate-ccw", size: "small", onClick: () => reset() } });
    }
    changed();
  }
  function addTile(id) {
    const def = defs.get(id); if (!def || entries.has(id)) return;
    ensureFrame(surface.content);
    const entry = create({ id, size: def.size }); keepLayout();
    if (shown) { frame.hidden = false; noTiles?.remove(); noTiles = null; draw(entry); coverage(); startBackfill(); }
    entry.tile.el.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); changed();
  }
  function setEditing(on) { editing = Boolean(on); if (editing) ensureFrame(surface.content); grid?.setEditing(editing); root.classList.toggle("is-editing", editing); changed(); }
  function reset() {
    choices = { ...choices, layout: null, hidden: [], version }; save();
    for (const [id, e] of [...entries]) dropEntry(id, e);
    if (shown && frame) renderValue(surface.content, shown);
    changed();
  }
  function release(entry) {
    for (const it of [...entry.items]) guarded("notify.stats-widget", () => it.destroy?.());
    if (entry.live?.mode === "table") guarded("notify.stats-widget", () => entry.live.table?.destroy?.());
    entry.items.clear(); entry.live = null; entry.updater = null;
  }
  const drawKey = e => [serialOf(shown), scopeOf() || "", e.def.days ? day || "" : "", JSON.stringify(choices.choices[e.def.id] || EMPTY), e.tile.size, e.def.fluid && e.box ? `${e.box.width}x${e.box.height}` : "", language()].join("\0");

  function pass() {
    if (!shown || !grid) return Promise.resolve();
    const run = renderRun.begin(); drawing = run;
    const list = [...entries.values()].filter(e => e.drawn !== drawKey(e));
    let full = 0;
    const cut = list.findIndex(e => !e.live && ++full > STATS_FIRST_PAINT_TILES);
    const first = cut < 0 ? list : list.slice(0, cut), later = cut < 0 ? [] : list.slice(cut);
    const step = e => { if (run.isCurrent() && entries.get(e.def.id) === e) draw(e); };
    const rest = () => new Promise(res => {
      const cancel = frameScheduler(win).write(() => { run.signal.removeEventListener("abort", stop); res(sliceWork(later, step, { win, signal: run.signal })); });
      const stop = () => { cancel(); res(null); };
      run.signal.addEventListener("abort", stop, { once: true });
    });
    const end = () => { run.end(); if (drawing === run) drawing = null; };
    return sliceWork(first, step, { win, signal: run.signal })
      .then(r => (r.done && later.length && run.isCurrent() ? rest() : r))
      .then(end, err => { end(); report("notify.stats-render", err); });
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
        const tk = JSON.stringify([cols.map(c => [c.id, c.label, c.align, c.width]), Boolean(spec.sticky ?? true), spec.sort || null]);
        if (entry.live?.mode === "table" && entry.live.key === tk && entry.live.table?.el?.isConnected && entry.live.table.el.parentNode === tile.body) {
          entry.live.spec = spec; entry.live.table.set(spec.rows); tile.el.dataset.state = "ready"; return;
        }
        release(entry); tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null);
        const live = { mode: "table", key: tk, spec, table: null };
        live.table = w.dataTable(tile.body, { columns: spec.columns, rows: spec.rows, sticky: spec.sticky, sort: spec.sort,
          onRow: spec.onRow ? r => live.spec.onRow(r) : undefined, onSort: spec.onSort, decorate: spec.decorate ? (n, r) => live.spec.decorate(n, r) : undefined });
        entry.live = live; tile.el.dataset.state = "ready"; return;
      }
      if (entry.live?.mode === "widget" && typeof entry.updater === "function") {
        let kept = false; try { kept = entry.updater(ctx) === true; } catch {}
        if (kept) { tile.el.dataset.state = tile.el.classList.contains("is-empty") ? "empty" : "ready"; return; }
      }
      release(entry); tile.body.replaceChildren(); tile.foot.replaceChildren(); tile.setEmpty(null);
      def.draw(ctx);
      if (entry.updater) entry.live = { mode: "widget" };
      tile.el.dataset.state = tile.el.classList.contains("is-empty") ? "empty" : "ready";
    } catch (err) {
      release(entry); tile.body.replaceChildren(); tile.setEmpty(t("This widget could not be drawn."));
      tile.el.dataset.state = "error"; report("notify.stats-widget", err, { widget: def.id });
    }
  }
  function resized(records) {
    if (destroyed) return;
    let moved = false;
    for (const r of records || []) {
      const e = entryByBody.get(r.target), b = r.contentRect;
      if (!e || !b) continue;
      const next = { width: Math.round(b.width), height: Math.round(b.height) };
      if (!(next.width > 0 && next.height > 0) || (e.box && e.box.width === next.width && e.box.height === next.height)) continue;
      e.box = next; if (e.def.fluid) moved = true;
    }
    if (moved && shown) pass();
  }
  function captions(only) {
    for (const e of entries.values()) if (!only || only(e.def)) try { e.tile.setCaption(e.def.caption?.(context(e)) || ""); } catch (err) { report("notify.stats-widget", err, { widget: e.def.id }); }
  }
  function coverage() {
    if (!note) return;
    const info = shown?.coverage || {}, inRange = new Set((shown?.days || []).map(x => x.day)), parts = [];
    const miss = (info.missing || []).filter(k => inRange.has(k)), est = (info.estimated || []).filter(k => inRange.has(k));
    if (miss.length) parts.push(t(miss.length === 1 ? "{count} day of this range is not counted: {days}." : "{count} days of this range are not counted: {days}.", { count: miss.length, days: dayList(miss) }));
    const cnt = info.counted;
    if (cnt && Number.isFinite(cnt.days) && typeof cnt.from === "string") {
      const whole = cnt.days >= num(shown?.range?.days), later = typeof info.wordsFrom === "string" && info.wordsFrom > cnt.from && info.wordsFrom <= String(shown?.range?.to || "");
      if (!whole || later) parts.push(text("counted", { day: dateText(cnt.from), count: cnt.days, words: later ? dateText(info.wordsFrom) : "", whole }));
    }
    if (est.length) parts.push(text("estimatedDays", { count: est.length, days: dayList(est) }));
    for (const s of String(info.note || "").split(/(?<=\.)\s+/)) if (s.trim()) parts.push(t(s.trim()));
    const en = language() === "en";
    note.textContent = parts.filter(Boolean).map(p => p.replace(/…[.。]$/u, "…")).map(p => (!en && p.endsWith("…") ? `${p} ` : p)).join(en ? " " : "").trim();
    note.hidden = !note.textContent;
  }

  function context(entry, extra = {}) {
    const def = entry.def, tile = extra.tile || entry.tile, body = extra.body || tile?.body, size = extra.size || tile?.size || def.size, [wide, high] = sizeOf(size), scope = scopeOf();
    const c = lists(), slice = scopeSlice(scope), measured = body === entry.tile?.body ? entry.box : null;
    const estW = wide * CELL_PX + (wide - 1) * GAP_PX, estH = high * ROW_PX + (high - 1) * GAP_PX - CHROME_PX;
    return {
      stats: shown, model, def, tile, body, scope, day, size, wide, high, choice: choices.choices[def.id] || EMPTY,
      metrics: at => (at ? pick(c.dayMap.get(at)?.item, scope) : pick(shown?.totals, scope)),
      previous: () => (shown?.previous ? pick(shown.previous, scope) : null),
      values: m => { let a = slice.values.get(m); if (!a) slice.values.set(m, a = (shown?.days || []).map(x => (c.estimated.has(x.day) ? null : num(pick(x, scope)[m])))); return a; },
      memo: (k, fn) => { if (slice.bag.has(k)) return slice.bag.get(k); const v = fn(); slice.bag.set(k, v); return v; },
      estimated: at => c.estimated.has(at),
      color: () => (scope ? entryOf(scope)?.color : null) || "var(--orbit-ui-data-accent)",
      series: () => c.series, entry: entryOf, dayIndex: () => (day ? (c.dayMap.get(day)?.index ?? -1) : -1),
      date: (k, f) => dateText(k, f), range: () => t("Last {range}", { range: rangeName(shownRange()) }), against: () => t("vs the {range} before", { range: rangeName(shownRange()) }),
      text, popover, explain, setScope, setDay, choose: p => choose(def.id, p),
      chart: item => {
        if (!item || typeof item.destroy !== "function") return item;
        entry.items.add(item);
        const orig = item.destroy;
        try { item.destroy = (...a) => { entry.items.delete(item); return orig.apply(item, a); }; } catch {}
        return item;
      },
      canOpen: () => typeof openFolder === "function",
      openFolder: p => guarded("notify.stats-host", () => openFolder?.(p) === true) === true,
      notice: tell, width: () => measured?.width || estW, height: () => measured?.height || estH,
      filling: () => filling, onUpdate: fn => { entry.updater = typeof fn === "function" ? fn : null; },
    };
  }

  function startBackfill() {
    if (destroyed || bfPhase !== "idle" || typeof backfill !== "function") return;
    if (!shown || loadState.snapshot.phase !== "ready" || ![...entries.values()].some(e => e.def.history === true)) return;
    if (shown.coverage?.complete === true || num(shown.range?.days) >= HISTORY_DAYS) return;
    bfPhase = "waiting";
    const ctrl = bfCtrl = new AbortController();
    void frameScheduler(win).task(async () => {
      if (destroyed || ctrl.signal.aborted) return;
      bfPhase = "running";
      const heat = d => d.history === true;
      let fresh = false;
      try {
        fresh = Boolean(await backfill({
          signal: ctrl.signal,
          onProgress: p => {
            if (destroyed || ctrl.signal.aborted || !p || typeof p !== "object") return;
            const next = { done: Number(p.done) || 0, total: Number(p.total) || 0 };
            if (filling && filling.done === next.done && filling.total === next.total) return;
            filling = next; captions(heat);
          },
        }));
        bfPhase = "done";
      } catch (err) {
        bfPhase = ctrl.signal.aborted ? "done" : "failed";
        if (!ctrl.signal.aborted) report("notify.stats-backfill", err);
      } finally {
        filling = null; if (bfCtrl === ctrl) bfCtrl = null;
        if (!destroyed) captions(heat);
      }
      if (fresh && !destroyed && !ctrl.signal.aborted) void read({ quiet: true });
    }, { priority: "background", signal: ctrl.signal, key: bfKey });
  }

  function choose(id, patch) {
    const e = { ...choices.choices[id], ...patch };
    for (const k of Object.keys(e)) if (e[k] === false || e[k] == null) delete e[k];
    const next = { ...choices.choices };
    if (Object.keys(e).length) next[id] = e; else delete next[id];
    choices = { ...choices, choices: next }; save();
    const target = entries.get(id); if (target && shown) draw(target);
  }
  function setRange(days, { keepDay = null } = {}) {
    if (!RANGES.includes(days)) return;
    if (days === choices.range && !keepDay) { if (day !== null) { day = null; pass(); changed(); } return; }
    choices = { ...choices, range: days }; if (!keepDay) day = null; save(); void read({ keepDay });
  }
  function setScope(id) {
    const next = id && lists().scopeIds.has(id) ? id : null;
    if (next === scopeOf()) return;
    choices = { ...choices, scope: next }; save(); pass(); changed();
  }
  function setDay(val) {
    if (!val || !shown) { if (day === null) return; day = null; pass(); changed(); return; }
    if (lists().dayMap.has(val)) { day = day === val ? null : val; pass(); changed(); return; }
    const to = shown.range?.to || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(val)) || val > to) return;
    const wider = RANGES.find(span => span >= Math.round((new Date(`${to}T12:00:00`) - new Date(`${val}T12:00:00`)) / 86400000) + 1);
    if (wider) { setRange(wider, { keepDay: val }); changed(); }
  }
  function popover(anchor, build, opts) { const opened = kit.popover(anchor, build, opts); openPop = opened || null; return opened; }
  function menu(entry, panel, close) {
    const ctx = context(entry), def = entry.def, ch = ctx.choice, opts = def.choices?.(ctx) || [];
    if (opts.length > 1) {
      const sec = kit.popSection(panel, t("Show")), cur = opts.some(o => o.id === ch.metric) ? ch.metric : opts[0].id;
      for (const o of opts) kit.popRow(sec, { label: o.label, checked: o.id === cur, choice: "radio", onClick: () => { close(); choose(def.id, { metric: o.id }); } }).dataset.metric = o.id;
    }
    const acts = kit.popSection(panel);
    if (def.table) kit.popRow(acts, { label: ch.table ? t("Show chart") : t("Show data"), icon: ch.table ? "chart-column" : "table-2", onClick: () => { close(); choose(def.id, { table: !ch.table }); } }).dataset.action = "table";
    for (const item of def.menu?.(ctx) || []) kit.popRow(acts, { label: item.label, icon: item.icon, onClick: () => { close(); void Promise.resolve().then(item.run).catch(err => report("notify.stats-action", err, { widget: def.id })); } }).dataset.action = item.id;
    kit.popRow(acts, { label: t("Remove widget"), icon: "circle-minus", onClick: () => { close(); removeTile(def.id); } }).dataset.action = "remove";
  }
  function openGallery(anchor) {
    return popover(anchor, (panel, close) => {
      panel.classList.add("orbit-notify-stats-gallery");
      const missing = [...defs.values()].filter(d => !entries.has(d.id));
      if (!missing.length) { kit.el(kit.popSection(panel), "p", "orbit-notify-stats-gallery-empty", t("Every widget is on the board.")); return; }
      const sec = kit.popSection(panel, t("Widgets to add"));
      for (const d of missing) {
        const row = kit.popRow(sec, { label: d.title, icon: d.icon, hint: d.sizes.map(s => { const [c, r] = sizeOf(s); return t("{columns} × {rows}", { columns: c, rows: r }); }).join(" · "), onClick: () => { close(); addTile(d.id); } });
        row.dataset.value = d.id; if (d.describe) kit.el(row, "span", "orbit-notify-stats-gallery-text", d.describe);
      }
    }, { placement: "bottom-end", width: 360 });
  }
  function openScopes(anchor) {
    if (!shown) return null;
    const scope = scopeOf(), list = lists().scopes, all = text("all");
    return popover(anchor, (panel, close) => {
      panel.classList.add("orbit-notify-stats-scopes");
      if (all) kit.popRow(kit.popSection(panel), { label: all, icon: model?.scopeIcon, hint: Number.isFinite(shown.scores?.total) ? String(Math.round(shown.scores.total)) : "", checked: !scope, onClick: () => { close(); setScope(null); } }).dataset.value = "";
      if (!list.length) return;
      const sec = kit.popSection(panel, text("scopes"));
      for (const item of list) {
        let icon;
        if (typeof item.icon === "function") { const h = doc.createElement("span"); try { item.icon(h); icon = h.firstElementChild || undefined; icon?.removeAttribute("title"); icon?.removeAttribute("aria-label"); } catch {} }
        const row = kit.popRow(sec, { label: item.label, icon, hint: item.hint == null ? "" : String(item.hint), checked: scope === item.id, onClick: () => { close(); setScope(item.id); } });
        row.dataset.value = item.id; row.dataset.series = item.id;
      }
    }, { placement: "bottom-end", width: 268 });
  }
  function explain(anchor) {
    const kindOf = d => d.kind || d.id;
    const pointed = [...entries.values()].find(e => kindOf(e.def) === "breakdown");
    if (pointed) {
      pointed.tile.el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      pointed.tile.el.classList.add("is-pointed");
      if (pointTimer !== null) win.clearTimeout(pointTimer);
      pointTimer = win.setTimeout(() => { pointTimer = null; pointed.tile.el.classList.remove("is-pointed"); }, POINT_MS);
      return;
    }
    const def = [...defs.values()].find(d => kindOf(d) === "breakdown");
    if (!def || !shown || !anchor) return;
    const explained = { def, tile: null, items: new Set(), box: null };
    popover(anchor, panel => {
      panel.classList.add("orbit-notify-stats-explain");
      kit.el(panel, "div", "orbit-ui-pop-title", def.title);
      const body = kit.el(panel, "div", "orbit-notify-stats-explain-body");
      try { def.draw(context(explained, { body, size: "6x2", tile: { body, el: panel, size: "6x2", setEmpty() {}, setCaption() {} } })); } catch { body.textContent = t("This widget could not be drawn."); }
    }, { placement: "bottom-start", width: 760, onClose: () => release(explained) });
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true; loadState.destroy(); surface.destroy(); renderRun.abort();
    bfCtrl?.abort(); bfCtrl = null;
    if (pointTimer !== null) win.clearTimeout(pointTimer); pointTimer = null;
    if (openPop?.el?.isConnected) guarded("notify.stats-host", () => openPop.close({ focus: false })); openPop = null;
    if (editing) { editing = false; grid?.setEditing(false); }
    observer?.disconnect();
    for (const e of entries.values()) release(e);
    entries.clear(); grid?.destroy(); root.remove();
  }

  const api = {
    read, setRange, setScope, setDay, setEditing, reset, openGallery, openScopes, destroy,
    scopeEntry: () => { const s = scopeOf(); return s ? entryOf(s) : null; },
    scopes: () => lists().scopes,
    get range() { return choices.range; }, get scope() { return scopeOf(); }, get day() { return day; }, get editing() { return editing; },
    get busy() { return visibleBusy(); }, get stats() { return shown; }, get phase() { return loadState.snapshot.phase; }, el: root,
  };
  const initFound = storedModel(choices.range);
  const loadState = createLoadState({
    deadlineMs, isEmpty: hasNoActivity, value: initFound && !initFound.then ? initFound : undefined,
    onChange: snap => { if (!destroyed) { surface.update(snap); afterChange(snap); } },
    setTimer: (fn, ms) => win.setTimeout(fn, ms), clearTimer: h => win.clearTimeout(h),
  });
  const surface = loadSurface(root, {
    skeleton: holder => {
      const want = placed(), shape = skeleton(holder, { shape: "tiles", count: Math.max(1, want.length) });
      shape.el.classList.add("orbit-notify-stats-skeleton");
      [...shape.el.children].forEach((tile, i) => { const [cw, ch] = sizeOf(want[i]?.size); tile.dataset.w = String(cw); tile.dataset.h = String(ch); });
    },
    render: renderValue,
    renderEmpty: box => {
      const wider = RANGES.find(s => s > choices.range);
      kit.empty(box, { icon: "calendar-x", text: t("No activity in the last {range}.", { range: rangeName(choices.range) }),
        action: wider ? { label: t("Show the last {range}", { range: rangeName(wider) }), size: "small", onClick: () => setRange(wider) } : undefined });
    },
    label: t("Statistics"),
    retry: () => {
      const r = lastRead;
      if (r && RANGES.includes(r.days) && r.days !== choices.range) { choices = { ...choices, range: r.days }; save(); }
      return api.read({ refresh: Boolean(r?.refresh) });
    },
  });
  surface.update(loadState.snapshot); afterChange(loadState.snapshot);
  return api;
}

module.exports = { createStatsBoard, boardState, dateText, RANGES, STATS_FIRST_PAINT_TILES };
