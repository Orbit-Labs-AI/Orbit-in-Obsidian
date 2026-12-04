"use strict";
const kit = require("../ui/ui-kit");
const w = require("../ui/ui-widgets");
const charts = require("../ui/ui-charts");
const { cachedDtf } = require("../ui/dates");
const { addDays } = require("./stats");
const { levelsOf, levelOf } = require("./levels");
const { t, language } = require("../runtime/i18n");

const EMPTY = Object.freeze({}), SIZE = /^(?:[1-9]|1[0-2])x[1-6]$/, FOLDER_ROW_PX = 34, LEGEND_PX = 28;
const num = v => (Number.isFinite(v) ? v : 0);
const sum = list => list.reduce((s, v) => s + num(v), 0);
const round1 = v => Math.round(num(v) * 10) / 10;
const pick = (item, scope) => (scope ? item?.series?.[scope] : item?.total) || EMPTY;
const fmt = (v, opts) => w.formatNumber(v, opts);
const plain = v => w.formatNumber(v, { compact: false });
const plural = (n, one, many, vals = {}) => t(Number(n) === 1 ? one : many, { count: n, ...vals });
const bodySize = ctx => ({ width: ctx.width(), height: ctx.height() });
const sliceMemo = (ctx, k, fn) => (typeof ctx.memo === "function" ? ctx.memo(k, fn) : fn());
const STATS_MEMO = new WeakMap(), PLAIN_CACHE = new Map();

function statsMemo(stats, key, fn) {
  if (!stats || typeof stats !== "object") return fn();
  let map = STATS_MEMO.get(stats);
  if (!map) STATS_MEMO.set(stats, map = new Map());
  if (map.has(key)) return map.get(key);
  const v = fn(); map.set(key, v); return v;
}
function fastPlain(v) {
  if (v == null || !Number.isFinite(v)) return "–";
  const lang = language();
  let tbl = PLAIN_CACHE.get(lang);
  if (!tbl) PLAIN_CACHE.set(lang, tbl = new Map());
  let s = tbl.get(v);
  if (s === undefined) { if (tbl.size >= 4096) tbl.clear(); s = plain(v); tbl.set(v, s); }
  return s;
}
function made(draw, doc) {
  if (typeof draw !== "function") return undefined;
  const h = doc.createElement("span");
  try { draw(h); } catch { return undefined; }
  const n = h.firstElementChild;
  if (n) { n.removeAttribute("title"); n.removeAttribute("aria-label"); }
  return n || undefined;
}

function countedSeries(series) {
  const list = Array.isArray(series) ? series : [], marked = list.filter(x => x.counted);
  return marked.length ? marked : list.filter(x => x.id !== "");
}
function scoreOf(stats, scope, series = []) {
  const sc = stats?.scores || {};
  if (scope) return sc.series?.[scope] || null;
  if (sc.own) return sc.own;
  const counted = countedSeries(series).map(x => sc.series?.[x.id]).filter(Boolean);
  const dimensions = (sc.table?.dimensions || []).map(d => {
    const parts = counted.map(s => (s.dimensions || []).find(x => x.id === d.id)).filter(Boolean);
    const mean = k => (parts.length ? sum(parts.map(p => p[k])) / parts.length : 0);
    return { id: d.id, weight: d.weight, reference: d.reference, dailyCap: Number.isFinite(d.dailyCap) ? d.dailyCap : null,
      raw: mean("raw"), quantity: mean("quantity"), rate: mean("rate"), share: mean("share"), points: mean("points") };
  });
  return { score: num(sc.total), dimensions, counted: counted.length };
}
const prevScore = (stats, scope) => { const v = scope ? stats?.scores?.previous?.series?.[scope] : stats?.scores?.previous?.total; return Number.isFinite(v) ? v : null; };
const partsOf = (ctx, sc) => (ctx.stats.scores?.table?.dimensions || []).map(d => {
  const found = (sc?.dimensions || []).find(x => x.id === d.id) || {}, about = ctx.model.dimensions?.[d.id] || {};
  return { id: d.id, label: about.label || d.id, color: about.color || "var(--orbit-ui-data-accent)", points: num(found.points), weight: num(d.weight), found, dimension: d };
});
const metricChoices = (ctx, ids) => (ids || []).map(id => ({ id, label: id === "score" ? ctx.text("score") : ctx.model.metrics?.[id]?.label || id })).filter(o => o.label);
const chosen = (ctx, opts) => (opts.some(o => o.id === ctx.choice.metric) ? ctx.choice.metric : opts[0]?.id);
const valueOf = (ctx, m, v) => (m === "score" ? String(Math.round(num(v))) : fmt(v));
const valText = v => (v == null ? "–" : plain(v));

function factList(parent, items) {
  const row = kit.el(parent, "div", "orbit-notify-stats-facts"), refs = [];
  for (const it of items) {
    const fig = w.stat(row, { label: it.label, value: it.value, unit: it.unit, caption: it.caption, size: "s" });
    if (it.metric) fig.el.dataset.metric = it.metric;
    if (it.title) fig.el.title = it.title;
    refs.push({ metric: it.metric || "", stat: fig });
  }
  return { row, refs };
}
function syncFacts(holder, state, items) {
  if (state.refs.length === items.length && state.refs.every((r, i) => r.metric === (items[i].metric || ""))) {
    items.forEach((it, i) => {
      state.refs[i].stat.set({ label: it.label, value: it.value, unit: it.unit, caption: it.caption });
      if (it.title) state.refs[i].stat.el.title = it.title; else state.refs[i].stat.el.removeAttribute("title");
    });
    return state;
  }
  const next = factList(holder, items);
  state.row.replaceWith(next.row);
  return next;
}

function liveChart(ctx, { parent = ctx.body, renderKey, create, spec }) {
  let statsRef = ctx.stats, sizeKey = `${ctx.width()}x${ctx.height()}:${language()}`, rKey = renderKey(ctx);
  const chart = ctx.chart(create(parent, spec(ctx)));
  return next => {
    const nextSize = `${next.width()}x${next.height()}:${language()}`, nextRender = renderKey(next);
    if (next.stats !== statsRef || nextSize !== sizeKey || nextRender !== rKey) {
      statsRef = next.stats; sizeKey = nextSize; rKey = nextRender;
      chart.update(spec(next));
    }
  };
}

function figureSpec(ctx) {
  const { def } = ctx, id = def.metric, about = ctx.model.metrics?.[id] || {}, metrics = ctx.metrics(ctx.day), value = num(metrics[id]), wide = ctx.wide >= 2;
  let change;
  if (!ctx.day) {
    const before = ctx.previous();
    if (before) { const old = num(before[id]); change = { value: old > 0 ? value / old - 1 : null, good: def.good || about.good || "up", against: ctx.against() }; }
  }
  const xDays = statsMemo(ctx.stats, `fig-x:${language()}`, () => (ctx.stats.days || []).map(x => ctx.date(x.day, "day")));
  return { id, about, value, wide, change, detail: def.detail?.(metrics, ctx) || "", xDays };
}
const deltaKey = c => (c ? `${c.value ?? "null"}\0${c.good || ""}\0${c.against || ""}\0${language()}` : "");

function figure(ctx) {
  let cur = figureSpec(ctx), prevVal = cur.value, prevUnit = cur.about.unit, prevDK = deltaKey(cur.change);
  const { id, wide } = cur;
  const box = kit.el(ctx.body, "div", `orbit-notify-stats-figure${wide ? " mod-wide" : ""}`), lead = kit.el(box, "div", "orbit-notify-stats-figure-lead");
  const stat = w.stat(lead, { value: prevVal, unit: prevUnit, size: wide ? "l" : "m" }); stat.el.dataset.metric = id;
  const line = kit.el(lead, "div", "orbit-notify-stats-figure-line");
  let deltaEl = cur.change ? w.delta(line, cur.change) : null, detailEl = cur.detail ? kit.el(line, "span", "orbit-notify-stats-figure-detail", cur.detail) : null;
  if (detailEl) detailEl.title = cur.detail;
  const sync = liveChart(ctx, {
    parent: wide ? box : ctx.body,
    renderKey: c => `${c.scope || ""}\0${id}\0${wide ? 1 : 0}\0${c.color()}`,
    create: (p, s) => charts.sparkline(p, s),
    spec: c => ({ values: c.values(id), x: cur.xDays, color: c.color(), seriesLabel: cur.about.label || "", format: plain, height: wide ? null : 28, label: t("{name} per day", { name: cur.about.label || c.def.title }) }),
  });
  ctx.onUpdate?.(next => {
    cur = figureSpec(next);
    if (cur.wide !== wide || cur.id !== id) return false;
    if (cur.value !== prevVal || cur.about.unit !== prevUnit) { prevVal = cur.value; prevUnit = cur.about.unit; stat.set({ value: prevVal, unit: prevUnit }); }
    const dk = deltaKey(cur.change);
    if (dk !== prevDK) { prevDK = dk; deltaEl?.remove(); deltaEl = cur.change ? w.delta(line, cur.change) : null; if (deltaEl && detailEl) line.insertBefore(deltaEl, detailEl); }
    if (cur.detail) { detailEl ||= kit.el(line, "span", "orbit-notify-stats-figure-detail"); if (detailEl.textContent !== cur.detail) detailEl.textContent = cur.detail; detailEl.title = cur.detail; }
    else if (detailEl) { detailEl.remove(); detailEl = null; }
    sync(next); return true;
  });
}
function figureTable(ctx) {
  const id = ctx.def.metric, about = ctx.model.metrics?.[id] || {}, vals = ctx.values(id);
  return { columns: [{ id: "day", label: t("Day"), format: d => ctx.date(d, "long"), width: "minmax(0, 1.4fr)" }, { id: "value", label: about.label || ctx.def.title, align: "end", format: valText }],
    rows: (ctx.stats.days || []).map((x, i) => ({ day: x.day, value: vals[i] })), sort: { id: "day", dir: "desc" } };
}

function score(ctx) {
  const val = scoreOf(ctx.stats, ctx.scope, ctx.series());
  if (!val) { ctx.tile.setEmpty(t("No data")); return; }
  const before = prevScore(ctx.stats, ctx.scope), parts = partsOf(ctx, val), wide = ctx.wide >= 4;
  const box = kit.el(ctx.body, "div", `orbit-notify-stats-score${wide ? " mod-wide" : ""}`), lead = kit.el(box, "div", "orbit-notify-stats-score-lead");
  const st = w.stat(lead, { value: Math.round(num(val.score)), unit: "/ 100", size: "hero",
    delta: before === null ? undefined : { value: Math.round(num(val.score)) - before, format: "number", good: "up", against: ctx.against() } });
  st.el.dataset.metric = "score";
  const barParts = ps => [...ps.map(p => ({ id: p.id, label: p.label, value: p.points, color: p.color })), { id: "", label: t("Not scored"), value: Math.max(0, 100 - sum(ps.map(p => p.points))), color: "var(--orbit-ui-heat-0)" }];
  const bar = wide ? ctx.chart(w.segmentBar(lead, { tall: true, label: ctx.def.title, format: p => fmt(round1(p)), print: "share", parts: barParts(parts) })) : null;
  const list = kit.el(box, "div", "orbit-notify-stats-parts"); list.setAttribute("role", "list");
  const refs = parts.map(p => {
    const line = kit.el(list, "div", "orbit-notify-stats-part"); line.setAttribute("role", "listitem"); line.dataset.metric = p.id;
    w.legend(line, { items: [{ id: p.id, label: p.label, color: p.color, shape: "square" }] }).el.removeAttribute("role");
    const meter = w.meter(line, { value: p.points, max: p.weight || 1, color: p.color, label: `${p.label}: ${Math.round(p.points)} / ${p.weight}` });
    const figs = kit.el(line, "span", "orbit-notify-stats-part-value"), strong = kit.el(figs, "strong", "", String(Math.round(p.points)));
    kit.el(figs, "span", "", ` / ${p.weight}`);
    return { id: p.id, weight: p.weight, color: p.color, meter, strong };
  });
  let noteEl = ctx.text("scoreNote") ? kit.el(box, "p", "orbit-notify-stats-note", ctx.text("scoreNote")) : null;
  ctx.onUpdate?.(next => {
    const nv = scoreOf(next.stats, next.scope, next.series());
    if (!nv || (next.wide >= 4) !== wide) return false;
    const np = partsOf(next, nv);
    if (np.length !== refs.length || np.some((p, i) => p.id !== refs[i].id || p.weight !== refs[i].weight || p.color !== refs[i].color)) return false;
    const nb = prevScore(next.stats, next.scope);
    st.set({ value: Math.round(num(nv.score)), delta: nb === null ? undefined : { value: Math.round(num(nv.score)) - nb, format: "number", good: "up", against: next.against() } });
    bar?.set(barParts(np));
    np.forEach((p, i) => { refs[i].meter.set(p.points); refs[i].meter.el.setAttribute("aria-label", `${p.label}: ${Math.round(p.points)} / ${p.weight}`); refs[i].strong.textContent = String(Math.round(p.points)); });
    const nn = next.text("scoreNote");
    if (nn) { noteEl ||= kit.el(box, "p", "orbit-notify-stats-note"); noteEl.textContent = nn; } else if (noteEl) { noteEl.remove(); noteEl = null; }
    return true;
  });
}
function scoreCaption(ctx) {
  const counted = countedSeries(ctx.series());
  if (ctx.scope) {
    if (!counted.some(x => x.id === ctx.scope)) return ctx.text("notCounted");
    const sc = num(ctx.stats.scores?.series?.[ctx.scope]?.score);
    return ctx.text("rank", { rank: 1 + counted.filter(x => num(ctx.stats.scores?.series?.[x.id]?.score) > sc).length, count: counted.length }) || ctx.range();
  }
  return ctx.stats.scores?.own ? ctx.range() : ctx.text("overall", { count: counted.length });
}
const scoreTable = ctx => ({ columns: [{ id: "label", label: t("Dimension") }, { id: "points", label: t("Points"), format: p => fmt(round1(p), { compact: false }) }, { id: "weight", label: t("Weight") }],
  rows: partsOf(ctx, scoreOf(ctx.stats, ctx.scope, ctx.series())).map(p => ({ label: p.label, points: round1(p.points), weight: p.weight })) });

const activeOf = (ctx, e, v) => (e?.active && typeof e.active === "object" ? (ctx.scope ? e.active.series?.[ctx.scope] : e.active.total) === true : v > 0);
function heatValues(ctx, metric) {
  const heat = ctx.stats.heat || [];
  if (metric === "score") return heat.map(x => { const v = num(ctx.scope ? x.series?.[ctx.scope] : x.total); return { day: x.day, value: v, basis: x.basis === "pages" ? "pages" : "score", active: activeOf(ctx, x, v) }; });
  const map = new Map(heat.map(x => [x.day, x]));
  return (ctx.stats.days || []).map(x => { const v = num(pick(x, ctx.scope)[metric]); return { day: x.day, value: v, basis: metric, active: activeOf(ctx, map.get(x.day), v) }; });
}
function runs(days) {
  let longest = 0, run = 0, prev = "", current = 0, i = days.length - 1;
  for (const x of days) { run = x.active ? (prev && addDays(prev, 1) === x.day ? run + 1 : 1) : 0; if (run > longest) longest = run; prev = x.day; }
  if (i >= 0 && !days[i].active) i--;
  for (; i >= 0 && days[i].active; i--) { current++; if (i > 0 && addDays(days[i - 1].day, 1) !== days[i].day) break; }
  return { longest, current };
}
function heatSpec(ctx) {
  const opts = metricChoices(ctx, ctx.def.metrics || ["score"]), metric = chosen(ctx, opts);
  const base = sliceMemo(ctx, `heat:${metric}:${language()}`, () => {
    const days = heatValues(ctx, metric), inRange = new Set((ctx.stats.days || []).map(x => x.day)), within = days.filter(x => inRange.has(x.day));
    const label = opts.find(o => o.id === metric)?.label || "";
    const comp = (metric === "score" ? within.filter(x => x.basis === "score") : within).filter(x => ctx.estimated?.(x.day) !== true);
    const best = comp.reduce((top, x) => (x.value > (top?.value ?? 0) ? x : top), null), { longest, current } = runs(days);
    const daysText = n => plural(n, "{count} day", "{count} days");
    const factItems = [
      { label: t("Active days"), value: `${within.filter(x => x.active).length} / ${inRange.size}`, metric: "active" },
      { label: t("Longest run"), value: daysText(longest), metric: "longest" },
      { label: t("Current run"), value: daysText(current), metric: "current" },
      ...(best ? [{ label: t("Busiest day"), value: ctx.date(best.day, "day"), caption: `${label} ${valueOf(ctx, metric, best.value)}`, metric: "best" }] : []),
    ];
    const groups = new Map();
    for (const x of days) { let g = groups.get(x.basis); if (!g) groups.set(x.basis, g = []); g.push(x.value); }
    const limits = new Map([...groups].map(([b, vs]) => [b, levelsOf(vs)]));
    return { metric, label, factItems, byDay: new Map(days.map(x => [x.day, x])), metricsOf: new Map((ctx.stats.days || []).map(x => [x.day, pick(x, ctx.scope)])),
      chartDays: days.map(x => ({ day: x.day, value: levelOf(x.value, limits.get(x.basis)) })) };
  });
  return { ...base, side: ctx.width() >= 1180 };
}
function heatmap(ctx) {
  let cur = heatSpec(ctx), st = { ctx, ...cur }, prevFacts = cur.factItems;
  const { side } = cur, holder = kit.el(ctx.body, "div", `orbit-notify-stats-heat${side ? " mod-side" : ""}`);
  let facts = factList(holder, cur.factItems);
  const tip = d => {
    const item = st.byDay.get(d); if (!item) return [];
    const rows = [{ label: item.basis === "pages" ? st.ctx.text("heatPages") || t("Pages changed") : item.basis === "score" ? st.ctx.text("heatScore") || st.ctx.text("score") : st.label, value: valueOf(st.ctx, st.metric, item.value) }];
    const m = st.metricsOf.get(d);
    if (m) for (const id of (st.ctx.def.metrics || []).filter(x => x !== "score" && x !== st.metric)) rows.push({ label: st.ctx.model.metrics?.[id]?.label || id, value: plain(num(m[id])) });
    return rows;
  };
  const sync = liveChart(ctx, {
    parent: holder, renderKey: c => `${c.scope || ""}\0${cur.metric}\0${c.day || ""}\0${c.scope ? c.color() : ""}`,
    create: (p, s) => charts.calendarHeatmap(p, s),
    spec: c => ({ days: cur.chartDays, thresholds: [1.5, 2.5, 3.5], end: c.stats.range?.to, weeks: "fill", cell: 18, color: c.scope ? c.color() : undefined, selected: c.day || undefined, onPick: d => st.ctx.setDay(d), label: c.def.title, tip }),
  });
  ctx.onUpdate?.(next => {
    cur = heatSpec(next); if (cur.side !== side) return false;
    if (cur.factItems !== prevFacts) { facts = syncFacts(holder, facts, cur.factItems); prevFacts = cur.factItems; }
    st = { ctx: next, ...cur }; sync(next); return true;
  });
}
function heatCaption(ctx) {
  if (ctx.filling()?.total > 0) return t("Filling in day {done} of {total}…", { done: Math.min(ctx.filling().done, ctx.filling().total), total: ctx.filling().total });
  const opts = metricChoices(ctx, ctx.def.metrics || ["score"]), m = chosen(ctx, opts), lbl = opts.find(o => o.id === m)?.label || "";
  return m === "score" ? lbl : `${lbl} · ${ctx.range()}`;
}
function heatTable(ctx) {
  const opts = metricChoices(ctx, ctx.def.metrics || ["score"]), m = chosen(ctx, opts);
  return { columns: [{ id: "day", label: t("Day"), format: d => ctx.date(d, "long"), width: "minmax(0, 1.4fr)" }, { id: "value", label: opts.find(o => o.id === m)?.label || "" }],
    rows: heatValues(ctx, m).map(x => ({ day: x.day, value: x.value })), sort: { id: "day", dir: "desc" } };
}

const scoredFrom = ctx => { const f = ctx.stats.coverage?.counted?.from || ctx.stats.coverage?.from; return typeof f === "string" ? f : ""; };
function firstScored(ctx, m) { const f = m === "score" ? scoredFrom(ctx) : "", days = ctx.stats.days || []; if (!f) return 0; const i = days.findIndex(x => x.day >= f); return i < 0 ? days.length : i; }
function trendValues(ctx, m, id) {
  const days = ctx.stats.days || [];
  if (m === "score") { const r = ctx.stats.scores?.rolling; return (id === null ? r?.total : r?.series?.[id]) || days.map(() => 0); }
  return days.map(x => (ctx.estimated?.(x.day) === true ? null : num(pick(x, id)[m])));
}
function trendSpec(ctx, cache, liveRef) {
  const metric = chosen(ctx, metricChoices(ctx, ctx.def.metrics)), doc = kit.docOf(ctx.body), lang = language();
  const base = sliceMemo(ctx, `trend:${metric}:${lang}`, () => {
    const { skip, days, x } = statsMemo(ctx.stats, `trend-x:${metric}:${lang}`, () => {
      const s = firstScored(ctx, metric), list = (ctx.stats.days || []).slice(s);
      return { skip: s, days: list, x: list.map(d => ctx.date(d.day, "short")) };
    });
    const cut = l => l.slice(skip);
    let rawSeries;
    if (ctx.scope) {
      const e = ctx.entry(ctx.scope);
      rawSeries = [{ id: ctx.scope, label: e?.label || ctx.scope, color: ctx.color(), values: cut(trendValues(ctx, metric, ctx.scope)) }];
      const mean = statsMemo(ctx.stats, `trend-mean:${metric}:${skip}`, () => {
        if (metric === "score") return ctx.stats.scores?.rolling?.total ? cut(ctx.stats.scores.rolling.total).map(round1) : null;
        const cnt = countedSeries(ctx.series());
        return cnt.length ? cut((ctx.stats.days || []).map(d => (ctx.estimated?.(d.day) === true ? null : sum(cnt.map(s => d.series?.[s.id]?.[metric])) / cnt.length))).map(round1) : null;
      });
      if (mean) rawSeries.push({ id: "", label: ctx.text("average") || t("Average"), color: "var(--orbit-ui-data-muted)", values: mean, dashed: true });
    } else {
      rawSeries = ctx.series().map(s => ({ id: s.id, label: s.label, color: s.color, iconFn: s.icon, values: cut(trendValues(ctx, metric, s.id)) })).filter(s => s.values.some(v => v > 0));
      if (!rawSeries.length) rawSeries = [{ id: "", label: ctx.text("total") || t("Total"), color: "var(--orbit-ui-data-accent)", values: cut(trendValues(ctx, metric, null)) }];
    }
    return { skip, days, x, rawSeries, area: rawSeries.length === 1, legend: rawSeries.length >= 2 };
  });
  let series = cache?.base === base ? cache.series : base.rawSeries.map(s => (s.iconFn ? { id: s.id, label: s.label, color: s.color, icon: made(s.iconFn, doc), values: s.values, dashed: s.dashed } : s));
  if (cache && cache.base !== base) { cache.base = base; cache.series = series; }
  const focused = ctx.dayIndex() - base.skip, tgt = () => liveRef.ctx;
  return { x: base.x, series, area: base.area, legend: base.legend, size: bodySize(ctx),
    selected: ctx.dayIndex() >= 0 && focused >= 0 ? focused : undefined, onPick: i => tgt().setDay(base.days[i]?.day || null),
    tipTitle: i => tgt().date(base.days[i]?.day, "long"), format: v => valueOf(tgt(), metric, v), label: ctx.def.title };
}
function trend(ctx) {
  const cache = { base: null, series: null }, ref = { ctx }, mOf = c => chosen(c, metricChoices(c, c.def.metrics));
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}\0${mOf(c)}\0${c.day || ""}\0${c.scope ? c.color() : ""}`, create: (p, s) => charts.lineChart(p, s), spec: c => trendSpec(c, cache, ref) });
  ctx.onUpdate?.(next => { ref.ctx = next; sync(next); return true; });
}
function trendCaption(ctx) { const opts = metricChoices(ctx, ctx.def.metrics), m = chosen(ctx, opts), name = opts.find(o => o.id === m)?.label || ""; return m === "score" ? t("{name}, 7 days rolling", { name }) : name; }
function trendTable(ctx) {
  const m = chosen(ctx, metricChoices(ctx, ctx.def.metrics)), skip = firstScored(ctx, m), days = (ctx.stats.days || []).slice(skip);
  const lines = ctx.scope ? [{ id: ctx.scope, label: ctx.entry(ctx.scope)?.label || ctx.scope }] : ctx.series().map(s => ({ id: s.id, label: s.label }));
  const list = lines.length ? lines : [{ id: null, label: ctx.text("total") || t("Total") }], vals = list.map(l => trendValues(ctx, m, l.id).slice(skip));
  return { columns: [{ id: "day", label: t("Day"), format: d => ctx.date(d, "long"), width: "minmax(0, 1.4fr)" }, ...list.map((l, i) => ({ id: `s${i}`, label: l.label, align: "end", format: valText }))],
    rows: days.map((d, r) => Object.fromEntries([["day", d.day], ...vals.map((v, i) => [`s${i}`, v[r] == null ? null : num(v[r])])])), sort: { id: "day", dir: "desc" } };
}

const folderRows = ctx => sliceMemo(ctx, `folders:${language()}`, () => ((ctx.scope ? ctx.stats.folders?.series?.[ctx.scope] : ctx.stats.folders?.total) || []).map(item => {
  const parts = (ctx.model.sources || []).map(s => ({ id: s.id, label: s.label, value: num(item[s.words]), color: s.color }));
  return { item, parts, total: sum(parts.map(p => p.value)) };
}).sort((a, b) => b.total - a.total || num(b.item.pages) - num(a.item.pages) || String(a.item.path).localeCompare(String(b.item.path))));
const folderName = (ctx, p) => (p ? String(p) : ctx.text("root") || t("Vault root"));

function folders(ctx) {
  const rows = folderRows(ctx);
  if (!rows.length) { ctx.tile.setEmpty(t("No data")); return; }
  let live = ctx, prevStats = ctx.stats, prevScope = ctx.scope, prevH = ctx.height();
  const opens = ctx.canOpen(), sources = ctx.model.sources || [], pool = [];
  const list = kit.rows(ctx.body, { cols: "minmax(0, 1fr) auto" }); list.classList.add("mod-compact", "orbit-notify-stats-bars");
  const key = sources.length > 1 ? w.legend(ctx.body, { items: sources.map(s => ({ id: s.id, label: s.label, color: s.color, shape: "square" })) }).el : null;
  key?.classList.add("orbit-notify-stats-legend");
  function syncSlot(slot, row, top) {
    const p = String(row.item.path || ""); slot.path = p;
    if (opens && p) { slot.line.tabIndex = 0; slot.line.classList.add("is-action"); } else { slot.line.removeAttribute("tabindex"); slot.line.classList.remove("is-action"); }
    slot.line.dataset.path = p;
    slot.line.title = `${folderName(live, p)}\n${row.parts.filter(x => x.value).map(x => `${x.label} ${fastPlain(x.value)}`).join(" · ") || plural(num(row.item.pages), "{count} page", "{count} pages")}`;
    const cut = p.lastIndexOf("/");
    if (cut > 0) {
      if (!slot.prefix) { slot.prefix = kit.docOf(slot.name).createElement("span"); slot.prefix.className = "orbit-notify-stats-path"; slot.name.insertBefore(slot.prefix, slot.leaf); }
      slot.prefix.textContent = p.slice(0, cut + 1); slot.leaf.textContent = p.slice(cut + 1);
    } else { slot.prefix?.remove(); slot.prefix = null; slot.leaf.textContent = folderName(live, p); }
    slot.count.textContent = row.total ? fmt(row.total) : plural(num(row.item.pages), "{count} page", "{count} pages");
    if (row.total > 0) {
      const lbl = folderName(live, p);
      if (slot.bar) { slot.bar.el.setAttribute("aria-label", lbl); slot.bar.set(row.parts); }
      else slot.bar = live.chart(w.segmentBar(slot.detail, { parts: row.parts, focusable: false, label: lbl }));
      slot.bar.el.style.width = `${Math.max(2, (row.total / top) * 100)}%`;
    } else if (slot.bar) { slot.bar.destroy(); slot.bar.el.remove(); slot.bar = null; }
  }
  function renderRows(target, h) {
    const top = Math.max(1, target[0]?.total || 0), count = Math.min(target.length, Math.max(3, Math.floor((h - (key ? LEGEND_PX : 0) + 2) / FOLDER_ROW_PX)));
    for (let i = 0; i < count; i++) {
      let slot = pool[i];
      if (!slot) {
        const s = { path: "", line: null, name: null, prefix: null, leaf: null, count: null, detail: null, bar: null };
        s.line = kit.row(list, opens ? { onOpen: () => { if (s.path) live.openFolder(s.path); } } : {});
        s.name = kit.cell(s.line, "mod-title"); s.leaf = kit.el(s.name, "span", "");
        s.count = kit.cell(s.line, "mod-num"); s.detail = kit.cell(s.line, "mod-detail");
        pool.push(slot = s);
      }
      syncSlot(slot, target[i], top);
    }
    for (const r of pool.splice(count)) { r.bar?.destroy(); r.line.remove(); }
  }
  renderRows(rows, prevH);
  ctx.onUpdate?.(next => {
    const nh = next.height();
    if (next.stats === prevStats && next.scope === prevScope && nh === prevH) return true;
    const nr = folderRows(next);
    if (next.canOpen() !== opens || !nr.length) return false;
    live = next; prevStats = next.stats; prevScope = next.scope; prevH = nh; renderRows(nr, nh); return true;
  });
}
const folderTable = ctx => ({ columns: [{ id: "path", label: t("Folder"), width: "minmax(0, 2fr)" }, { id: "pages", label: ctx.model.metrics?.pages?.label || t("Pages changed") }, ...(ctx.model.sources || []).map(s => ({ id: s.id, label: s.label }))],
  rows: folderRows(ctx).map(r => ({ path: folderName(ctx, r.item.path), pages: num(r.item.pages), ...Object.fromEntries(r.parts.map(p => [p.id, p.value])) })) });

const kwList = ctx => { const src = ctx.day ? ctx.stats.keywords?.days?.[ctx.day] : ctx.stats.keywords; return ((ctx.scope ? src?.series?.[ctx.scope] : src?.total) || []).filter(e => Array.isArray(e) && e[1] > 0); };
function keywords(ctx) {
  let list = kwList(ctx); const wide4 = ctx.wide >= 4;
  if (!list.length) { ctx.tile.setEmpty(ctx.day ? t("No words on this day.") : t("No data")); return; }
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}\0${c.day || ""}\0${c.color()}\0${wide4 ? 1 : 0}`, create: (p, s) => charts.wordCloud(p, s),
    spec: c => ({ words: list.map(([text, value]) => ({ text, value })), color: c.color(), max: 60, minSize: wide4 ? 13 : 12, maxSize: wide4 ? 38 : 30, label: c.def.title, size: bodySize(c) }) });
  ctx.onUpdate?.(next => { list = kwList(next); if (!list.length || (next.wide >= 4) !== wide4) return false; sync(next); return true; });
}

const hourMat = ctx => (ctx.scope ? ctx.stats.hours?.series?.[ctx.scope] : ctx.stats.hours?.total) || [];
const hasHours = m => m.some(r => Array.isArray(r) && r.some(v => v > 0));
const wdName = i => cachedDtf(`wd:${language()}`, language(), { weekday: "short" }).format(new Date(2024, 0, 1 + i, 12));
function hours(ctx) {
  let mat = hourMat(ctx);
  if (!hasHours(mat)) { ctx.tile.setEmpty(t("No data")); return; }
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}\0${c.color()}`, create: (p, s) => charts.punchCard(p, s),
    spec: c => ({ matrix: mat, color: c.color(), labels: { hours: String }, format: plain, label: c.def.title, size: bodySize(c) }) });
  ctx.onUpdate?.(next => { mat = hourMat(next); if (!hasHours(mat)) return false; sync(next); return true; });
}
function hoursCaption(ctx) {
  let best = null;
  hourMat(ctx).forEach((r, d) => (r || []).forEach((v, h) => { if (v > (best?.v || 0)) best = { d, h, v }; }));
  return best ? t("Most often {weekday} {hour}:00", { weekday: wdName(best.d), hour: best.h }) : "";
}
function hoursTable(ctx) {
  const rows = [];
  hourMat(ctx).forEach((r, d) => (r || []).forEach((v, h) => { if (v > 0) rows.push({ weekday: d + 1, hour: h, value: v }); }));
  return { columns: [{ id: "weekday", label: t("Weekday"), align: "start", format: d => wdName(d - 1) }, { id: "hour", label: t("Hour"), align: "start", format: h => `${String(h).padStart(2, "0")}:00` }, { id: "value", label: t("Times") }], rows, sort: { id: "value", dir: "desc" } };
}

function sources(ctx) {
  const ref = { ctx };
  const spec = c => {
    const lang = language();
    const base = sliceMemo(c, `sources:${lang}`, () => {
      const days = c.stats.days || [], totals = c.metrics();
      const series = (c.model.sources || []).map(s => ({ id: s.id, label: s.label, color: s.color, values: c.values(s.words), value: fmt(num(totals[s.words])) }));
      return { days, x: statsMemo(c.stats, `short-x:${lang}`, () => days.map(d => c.date(d.day, "short"))), series };
    });
    return { x: base.x, series: base.series, stacked: true, legend: true, size: bodySize(c), selected: c.dayIndex() >= 0 ? c.dayIndex() : undefined,
      onPick: i => ref.ctx.setDay(base.days[i]?.day || null), tipTitle: i => ref.ctx.date(base.days[i]?.day, "long"), format: plain, label: c.def.title };
  };
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}\0${c.day || ""}`, create: (p, s) => charts.columnChart(p, s), spec });
  ctx.onUpdate?.(next => { ref.ctx = next; sync(next); return true; });
}
function sourcesCaption(ctx) { const l = ctx.model.sources || [], tot = ctx.metrics(), all = sum(l.map(s => tot[s.words])); return l.length && all > 0 ? `${l[0].label} ${w.formatPercent(num(tot[l[0].words]) / all)}` : ""; }
const sourcesTable = ctx => {
  const l = ctx.model.sources || [];
  return { columns: [{ id: "day", label: t("Day"), format: d => ctx.date(d, "long"), width: "minmax(0, 1.4fr)" }, ...l.map(s => ({ id: s.id, label: s.label })), { id: "total", label: t("Total") }],
    rows: (ctx.stats.days || []).map(x => { const m = pick(x, ctx.scope), r = { day: x.day }; for (const s of l) r[s.id] = num(m[s.words]); r.total = sum(l.map(s => r[s.id])); return r; }), sort: { id: "day", dir: "desc" } };
};
function showRule(ctx, anchor, name) {
  const rule = ctx.text(name); if (!rule) return;
  const openPop = typeof ctx.popover === "function" ? ctx.popover : kit.popover;
  openPop(anchor, panel => {
    const box = kit.el(kit.popSection(panel, ctx.text(`${name}Title`) || ctx.def.title), "div", "orbit-notify-stats-rule");
    for (const p of String(rule).split(/\n+/).filter(Boolean)) kit.el(box, "p", "", p);
  }, { placement: "bottom-end", width: 380, owner: ctx.tile?.el });
}

const overviewFacts = ctx => (ctx.model.overview || []).map(x => {
  let v; try { v = x.value(ctx.stats); } catch { v = null; }
  const known = v != null && v !== "";
  return { label: x.label, value: known ? (typeof v === "number" ? (x.format ? x.format(v) : v) : String(v)) : "–", metric: x.id, title: known ? String(v) : "" };
});
function overview(ctx) {
  const proj = ctx.stats.project || {}, tasks = proj.tasks || {}, wide4 = ctx.wide >= 4;
  let prevStats = ctx.stats;
  const box = kit.el(ctx.body, "div", `orbit-notify-stats-overview${wide4 ? " mod-wide" : ""}`);
  let facts = factList(box, overviewFacts(ctx));
  const block = kit.el(box, "div", "orbit-notify-stats-tasks"), head = kit.el(block, "div", "orbit-notify-stats-tasks-head");
  const titleEl = kit.el(head, "span", "orbit-notify-stats-tasks-title", ctx.text("tasks") || t("Tasks"));
  const statusList = (m, tk) => (m.statuses || []).map(s => ({ ...s, value: num(tk.byStatus?.[s.id]) })).filter(s => s.value > 0);
  const statuses = statusList(ctx.model, tasks), hasTasks = Boolean(num(tasks.total) > 0 && statuses.length);
  let countEl = null, rateEl = null, bar = null, leg = null, overdueEl = null;
  if (hasTasks) {
    countEl = kit.el(head, "span", "orbit-notify-stats-tasks-count", plain(num(tasks.total)));
    kit.el(head, "span", "orbit-ui-spacer");
    rateEl = kit.el(head, "span", "orbit-notify-stats-tasks-rate", t("{rate} done", { rate: w.formatPercent(num(tasks.rate)) }));
    bar = ctx.chart(w.segmentBar(block, { tall: true, parts: statuses.map(s => ({ id: s.id, label: s.label, value: s.value, color: s.color })), print: "value", format: plain, label: ctx.text("tasks") || t("Tasks") }));
    leg = w.legend(block, { items: statuses.map(s => ({ id: s.id, label: s.label, color: s.color, value: plain(s.value) })) });
    if (num(tasks.overdue) > 0) overdueEl = kit.el(block, "p", "orbit-notify-stats-line is-late", t("{count} overdue", { count: plain(num(tasks.overdue)) }));
  } else kit.el(block, "p", "orbit-notify-stats-line", t("No tasks yet."));
  const notes = ctx.model.overviewNotes?.(ctx.stats) || [], rel = ctx.text("release"), hasRel = Boolean(proj.release?.title && rel);
  const noteEls = notes.map(l => kit.el(box, "p", "orbit-notify-stats-line orbit-notify-stats-note-line", l));
  if (hasRel) {
    const at = Date.parse(proj.release.at || ""), line = kit.el(box, "p", "orbit-notify-stats-line orbit-notify-stats-release");
    kit.el(line, "span", "orbit-notify-stats-release-label", rel); kit.el(line, "span", "orbit-notify-stats-release-title", proj.release.title);
    if (Number.isFinite(at)) kit.el(line, "span", "", kit.relativeTime(at));
  }
  ctx.onUpdate?.(next => {
    if ((next.wide >= 4) !== wide4) return false;
    if (next.stats === prevStats) return true;
    const np = next.stats.project || {}, nt = np.tasks || {}, ns = statusList(next.model, nt), nn = next.model.overviewNotes?.(next.stats) || [];
    if (Boolean(num(nt.total) > 0 && ns.length) !== hasTasks || nn.length !== noteEls.length || Boolean(np.release?.title && next.text("release")) || hasRel || Boolean(num(nt.overdue) > 0) !== Boolean(overdueEl)) return false;
    prevStats = next.stats; facts = syncFacts(box, facts, overviewFacts(next)); titleEl.textContent = next.text("tasks") || t("Tasks");
    if (hasTasks) {
      countEl.textContent = plain(num(nt.total)); rateEl.textContent = t("{rate} done", { rate: w.formatPercent(num(nt.rate)) });
      bar.set(ns.map(s => ({ id: s.id, label: s.label, value: s.value, color: s.color })));
      leg.set(ns.map(s => ({ id: s.id, label: s.label, color: s.color, value: plain(s.value) })));
      if (overdueEl) overdueEl.textContent = t("{count} overdue", { count: plain(num(nt.overdue)) });
    }
    nn.forEach((l, i) => { noteEls[i].textContent = l; }); return true;
  });
}

const formulaText = ctx => (ctx.stats.scores?.table?.curve === "linear"
  ? t("Each part scores its weight × (amount per week ÷ weekly reference), at most its weight; a day counts up to its daily cap. The score adds the parts up, from 0 to 100.")
  : t("Each part scores its weight × √(amount per week ÷ weekly reference), at most its weight: half its weight at a quarter of the reference. A day counts up to its daily cap. The score adds the parts up, from 0 to 100."));
const small = v => (Math.abs(num(v)) < 100 ? fmt(round1(v), { compact: false }) : fmt(Math.round(num(v))));
function keyed(ctx, label, color) {
  const span = kit.docOf(ctx.body).createElement("span"); span.className = "orbit-notify-stats-keyed";
  const key = kit.el(span, "span", "orbit-ui-legend-key"); key.dataset.shape = "square"; key.style.setProperty("--orbit-ui-key", color);
  kit.el(span, "span", "", label); return span;
}
function breakdownRows(ctx) {
  const sep = language() === "en" ? ", " : "、";
  return partsOf(ctx, scoreOf(ctx.stats, ctx.scope, ctx.series())).map(p => ({
    id: p.id, label: p.label, color: p.color, weight: p.weight, reference: num(p.dimension.reference),
    counts: (p.dimension.terms || []).map(([m, wt]) => { const n = ctx.model.metrics?.[m]?.label || m; return Number(wt) === 1 ? n : `${n} × ${wt}`; }).join(sep),
    cap: Number.isFinite(p.dimension.dailyCap) ? p.dimension.dailyCap : null, raw: num(p.found.raw), quantity: num(p.found.quantity), rate: num(p.found.rate), points: round1(p.points),
  }));
}
function matrixRows(ctx, parts) {
  const sc = ctx.stats.scores?.series || {};
  return ctx.series().map(x => {
    const s = sc[x.id], r = { id: x.id, label: x.label, color: x.color, counted: Boolean(x.counted), total: num(s?.score) };
    for (const p of parts) r[p.id] = round1(num((s?.dimensions || []).find(e => e.id === p.id)?.points));
    return r;
  });
}
function breakdown(ctx) {
  let live = ctx, activeMat = !ctx.scope && !ctx.stats.scores?.own && ctx.series().length > 0, prevF = formulaText(ctx), matSt = null, scSt = null;
  const width = ctx.width(), initLang = language(), formulaEl = kit.el(ctx.body, "p", "orbit-notify-stats-formula", prevF);
  function buildScope(target) {
    const doc = kit.docOf(target.body), titled = s => { const sp = doc.createElement("span"); sp.textContent = s; sp.title = s; return sp; };
    const capT = c => (c === null ? "–" : small(c));
    const capped = (raw, cnt) => { const sh = [small(raw), small(cnt)], full = sh[0] === sh[1] ? [raw, cnt].map(v => fmt(Math.round(num(v)), { compact: false })) : sh; return t("{raw} ({counted} counted)", { raw: full[0], counted: full[1] }); };
    const all = [
      { id: "label", label: t("Dimension"), width: "minmax(72px, 0.9fr)", min: 72, format: (l, r) => keyed(live, l, r.color) },
      { id: "weight", label: t("Weight"), width: "52px", min: 52, drop: 5, tip: r => String(r.weight) },
      { id: "counts", label: t("What counts"), width: "minmax(0, 1.9fr)", min: 120, drop: 1, format: titled, tip: r => r.counts },
      { id: "reference", label: t("Weekly reference"), width: "minmax(56px, 0.8fr)", min: 56, drop: 2, format: small, tip: r => small(r.reference) },
      { id: "cap", label: t("Daily cap"), width: "minmax(52px, 0.7fr)", min: 52, drop: 3, align: "end", format: capT, tip: r => capT(r.cap) },
      { id: "quantity", label: t("This period (counted)"), width: "minmax(84px, 1.9fr)", min: 84, format: (q, r) => titled(r.raw > q + 0.5 ? capped(r.raw, q) : small(q)) },
      { id: "rate", label: t("Per week"), width: "minmax(52px, 0.7fr)", min: 52, drop: 4, format: small, tip: r => small(r.rate) },
      { id: "points", label: t("Points"), width: "minmax(62px, 0.8fr)", min: 62, format: (p, r) => `${fmt(p, { compact: false })} / ${r.weight}` },
    ];
    let cols = all;
    for (const c of all.filter(x => x.drop).sort((a, b) => a.drop - b.drop)) { if (cols.reduce((s, x) => s + x.min, 0) + 8 * (cols.length - 1) + 16 <= width) break; cols = cols.filter(x => x !== c); }
    const left = all.filter(c => !cols.includes(c)), rows = sliceMemo(target, `breakdown:${initLang}`, () => breakdownRows(target));
    return { stats: target.stats, scope: target.scope, table: ctx.chart(w.dataTable(ctx.body, { sticky: false, rows, columns: cols, decorate: left.length ? (n, r) => { n.title = left.map(c => `${c.label}: ${c.tip(r)}`).join("\n"); } : undefined })) };
  }
  function buildMatrix(target) {
    const parts = partsOf(target, null), each = Math.max(36, Math.min(44, Math.floor((width - 16 - 8 * (parts.length + 1) - 72 - 44) / Math.max(1, parts.length))));
    return { stats: target.stats, parts, table: ctx.chart(w.dataTable(ctx.body, { sticky: true, rows: matrixRows(target, parts), sort: { id: "total", dir: "desc" }, onRow: r => live.setScope(r.id || null),
      decorate: (n, r) => { n.dataset.series = r.id; n.classList.toggle("is-muted", !r.counted); },
      columns: [{ id: "label", label: target.text("seriesName") || t("Name"), width: "minmax(72px, 1.6fr)", format: (l, r) => keyed(live, l, r.color) },
        ...parts.map(p => ({ id: p.id, label: `${p.label} ${p.weight}`, width: `minmax(${each}px, 1fr)`, format: v => fmt(v, { compact: false }) })),
        { id: "total", label: target.text("score") || t("Total"), width: "minmax(44px, 0.9fr)" }] })) };
  }
  if (activeMat) matSt = buildMatrix(ctx); else scSt = buildScope(ctx);
  ctx.onUpdate?.(next => {
    if (next.width() !== width || language() !== initLang) return false;
    live = next;
    const nf = formulaText(next); if (nf !== prevF) { prevF = nf; formulaEl.textContent = nf; }
    const nextMat = !next.scope && !next.stats.scores?.own && next.series().length > 0;
    if (nextMat) {
      const np = partsOf(next, null);
      if (matSt) {
        if (np.length !== matSt.parts.length || np.some((p, i) => p.id !== matSt.parts[i].id || p.weight !== matSt.parts[i].weight)) return false;
        if (!activeMat) { scSt?.table.el.remove(); ctx.body.appendChild(matSt.table.el); activeMat = true; }
        if (matSt.stats !== next.stats) { matSt.stats = next.stats; matSt.table.set(matrixRows(next, np)); }
      } else { scSt?.table.el.remove(); matSt = buildMatrix(next); activeMat = true; }
      return true;
    }
    if (scSt) {
      if (activeMat) { matSt?.table.el.remove(); ctx.body.appendChild(scSt.table.el); activeMat = false; }
      if (scSt.stats !== next.stats || scSt.scope !== next.scope) { scSt.stats = next.stats; scSt.scope = next.scope; scSt.table.set(sliceMemo(next, `breakdown:${initLang}`, () => breakdownRows(next))); }
    } else { matSt?.table.el.remove(); scSt = buildScope(next); activeMat = false; }
    return true;
  });
}

const dailyCols = ctx => (ctx.def.metrics || []).map(id => (id === "score" ? { id, label: ctx.text("score"), format: v => (Number.isFinite(v) ? fastPlain(v) : "–") } : { id, label: ctx.model.metrics?.[id]?.short || ctx.model.metrics?.[id]?.label || id, format: fastPlain }));
const dailyRows = ctx => sliceMemo(ctx, `daily:${(ctx.def.metrics || []).join(",")}`, () => {
  const days = ctx.stats.days || [], ds = ctx.scope ? ctx.stats.scores?.daily?.series?.[ctx.scope] : ctx.stats.scores?.daily?.total, from = scoredFrom(ctx);
  return days.map((x, i) => {
    const m = pick(x, ctx.scope), r = { day: x.day };
    for (const c of ctx.def.metrics || []) r[c] = c !== "score" ? num(m[c]) : from && x.day < from ? null : num(ds?.[i]);
    return r;
  });
});
function daily(ctx) {
  const vis = dailyCols(ctx).slice(0, Math.max(1, Math.floor((ctx.width() - 112) / 66))), room = vis.length, doc = kit.docOf(ctx.body), initLang = language();
  let live = ctx, prevStats = ctx.stats, prevScope = ctx.scope, prevDay = ctx.day || null;
  const est = new Set(ctx.stats.coverage?.estimated || []), rowMap = new Map();
  const formatDay = d => {
    const cache = statsMemo(live.stats, `long-dates:${language()}`, () => new Map());
    let lbl = cache.get(d); if (lbl === undefined) cache.set(d, lbl = live.date(d, "long"));
    const sp = doc.createElement("span");
    if (est.has(d)) kit.el(sp, "span", "orbit-notify-stats-estimate", "≈").title = live.text("estimated") || "";
    kit.el(sp, "span", "", lbl); return sp;
  };
  const table = ctx.chart(w.dataTable(ctx.body, { rows: dailyRows(ctx), sort: { id: "day", dir: "desc" }, onRow: r => live.setDay(r.day),
    decorate: (n, r) => { n.dataset.day = r.day; rowMap.set(r.day, n); if (r.day === live.day) { n.classList.add("is-selected"); n.setAttribute("aria-current", "true"); } },
    columns: [{ id: "day", label: t("Day"), width: "minmax(96px, 1.4fr)", format: formatDay }, ...vis] }));
  function syncDay(nd) {
    if (nd === prevDay) return;
    const old = prevDay && rowMap.get(prevDay); if (old) { old.classList.remove("is-selected"); old.removeAttribute("aria-current"); }
    const cur = nd && rowMap.get(nd); if (cur) { cur.classList.add("is-selected"); cur.setAttribute("aria-current", "true"); }
    prevDay = nd;
  }
  ctx.onUpdate?.(next => {
    if (Math.max(1, Math.floor((next.width() - 112) / 66)) !== room || language() !== initLang) return false;
    live = next;
    const nd = next.day || null;
    if (next.stats === prevStats && next.scope === prevScope) { syncDay(nd); return true; }
    const ne = new Set(next.stats.coverage?.estimated || []);
    if (ne.size !== est.size || ![...ne].every(d => est.has(d))) return false;
    prevStats = next.stats; prevScope = next.scope; prevDay = nd;
    rowMap.clear(); table.set(dailyRows(next)); return true;
  });
}
function copyCsv(ctx) {
  const est = new Set(ctx.stats.coverage?.estimated || []), q = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const cols = [{ id: "day", label: t("Day") }, ...(est.size ? [{ id: "estimated", label: ctx.text("estimated") || "≈" }] : []), ...dailyCols(ctx)];
  const rows = dailyRows(ctx).map(r => ({ ...r, estimated: est.has(r.day) ? "≈" : "" })).sort((a, b) => (a.day < b.day ? 1 : -1));
  const text = [cols.map(c => q(c.label)).join(","), ...rows.map(r => cols.map(c => q(r[c.id])).join(","))].join("\n") + "\n";
  const clip = (kit.docOf(ctx.body).defaultView || globalThis).navigator?.clipboard;
  return (typeof clip?.writeText === "function" ? Promise.resolve().then(() => clip.writeText(text)) : Promise.reject(new Error("No clipboard")))
    .then(() => ctx.notice(t("Copied")), () => ctx.notice(t("The table could not be copied.")));
}

const graphOf = ctx => sliceMemo(ctx, "graph", () => { try { return ctx.model.graph?.(ctx.stats, ctx.scope) || null; } catch { return null; } });
function network(ctx) {
  let g = graphOf(ctx); if (!g?.nodes?.length) { ctx.tile.setEmpty(t("No data")); return; }
  const ref = { ctx };
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}`, create: (p, s) => charts.network(p, s),
    spec: c => ({ nodes: g.nodes, links: g.links || [], selected: c.scope ?? undefined, onPick: id => ref.ctx.model.pick?.(id, ref.ctx), format: plain, label: c.def.title, size: bodySize(c) }) });
  ctx.onUpdate?.(next => { g = graphOf(next); if (!g?.nodes?.length) return false; ref.ctx = next; sync(next); return true; });
}
function networkCaption(ctx) {
  const g = graphOf(ctx), top = (g?.links || []).reduce((b, l) => (num(l.value) > num(b?.value) ? l : b), null);
  if (!top) return "";
  const name = id => g.nodes.find(n => n.id === id)?.label || id;
  return t("Closest: {a} ↔ {b}", { a: name(top.source), b: name(top.target) });
}
function networkTable(ctx) {
  const g = graphOf(ctx) || { nodes: [], links: [] }, kinds = g.kinds || [], name = id => g.nodes.find(n => n.id === id)?.label || id;
  return { columns: [{ id: "pair", label: t("Link"), width: "minmax(0, 2fr)" }, ...kinds.map(k => ({ id: `k:${k.id}`, label: k.label })), { id: "value", label: t("Weight") }],
    rows: (g.links || []).map(l => ({ pair: `${name(l.source)} ↔ ${name(l.target)}`, value: num(l.value), ...Object.fromEntries(kinds.map(k => [`k:${k.id}`, num((l.parts || []).find(p => p.id === k.id)?.value)])) })), sort: { id: "value", dir: "desc" } };
}

function keywordTable(ctx) {
  return {
    columns: [{ id: "text", label: t("Word"), width: "minmax(0, 2fr)" }, { id: "value", label: t("Pages written on") }],
    rows: kwList(ctx).map(([text, value]) => ({ text, value })),
    sort: { id: "value", dir: "desc" },
  };
}

const KINDS = {
  figure: { sizes: ["1x1", "2x1"], days: true, draw: figure, table: figureTable, caption: c => (c.day && c.wide >= 2 ? c.date(c.day, "day") : "") },
  score: { sizes: ["2x2", "4x2"], draw: score, table: scoreTable, caption: scoreCaption, tone: "accent", actions: [{ id: "explain", icon: "help-circle", label: () => t("How it is computed"), run: (c, a) => c.explain(a) }] },
  heatmap: { sizes: ["6x2", "4x2"], days: true, fluid: true, history: true, draw: heatmap, table: heatTable, caption: heatCaption, choices: c => metricChoices(c, c.def.metrics || ["score"]) },
  trend: { sizes: ["4x2", "6x2", "2x2"], days: true, draw: trend, table: trendTable, caption: trendCaption, choices: c => metricChoices(c, c.def.metrics) },
  folders: { sizes: ["2x2", "2x3"], fluid: true, draw: folders, table: folderTable },
  keywords: {
    sizes: ["2x2", "4x2"], days: true, draw: keywords, table: keywordTable,
    caption: c => (c.day ? c.date(c.day, "day") : c.range()),
    actions: [{ id: "rule", icon: "info", label: c => c.text("keywordRuleTitle") || t("How it is computed"), run: (c, a) => showRule(c, a, "keywordRule") }],
  },
  hours: { sizes: ["2x2", "4x2"], draw: hours, table: hoursTable, caption: hoursCaption },
  sources: { sizes: ["4x2", "2x2"], days: true, draw: sources, table: sourcesTable, caption: sourcesCaption, actions: [{ id: "rule", icon: "info", label: c => c.text("writtenRuleTitle") || t("How it is computed"), run: (c, a) => showRule(c, a, "writtenRule") }] },
  overview: { sizes: ["2x2", "4x2"], draw: overview },
  breakdown: { sizes: ["4x2", "4x3", "6x2"], fluid: true, draw: breakdown },
  daily: { sizes: ["6x3", "4x3"], days: true, fluid: true, draw: daily, menu: c => [{ id: "csv", icon: "clipboard-copy", label: t("Copy as CSV"), run: () => copyCsv(c) }] },
  network: { sizes: ["2x2", "3x3", "4x3"], draw: network, table: networkTable, caption: networkCaption },
};

function catalog(model) {
  const out = [];
  for (const e of Array.isArray(model?.widgets) ? model.widgets : []) {
    if (!e || typeof e.id !== "string") continue;
    const def = { ...KINDS[e.kind || e.id], ...e };
    if (typeof def.draw !== "function") continue;
    def.sizes = [...new Set((def.sizes || ["2x2"]).filter(s => SIZE.test(s)))];
    if (!def.sizes.length) def.sizes = ["2x2"];
    def.size = def.sizes.includes(e.size) ? e.size : def.sizes[0];
    out.push(def);
  }
  return out;
}

module.exports = { catalog };
