"use strict";
const kit = require("../ui/ui-kit");
const w = require("../ui/ui-widgets");
const charts = require("../ui/ui-charts");
const { cachedDtf } = require("../ui/dates");
const { addDays } = require("./stats");
const { levelsOf, levelOf } = require("../ui/levels");
const { t, language } = require("../runtime/i18n");

const EMPTY = Object.freeze({}), SIZE = /^(?:[1-9]|1[0-2])x[1-6]$/, FOLDER_ROW_PX = 34, LEGEND_PX = 28;
const S = "orbit-notify-stats", ACCENT = "var(--orbit-ui-data-accent)";
const num = v => (Number.isFinite(v) ? v : 0);
const sum = list => list.reduce((s, v) => s + num(v), 0);
const round1 = v => v === null ? null : Math.round(num(v) * 10) / 10;
const pick = (item, scope) => (scope ? item?.series?.[scope] : item?.total) || EMPTY;
const scoped = (ctx, obj) => (ctx.scope ? obj?.series?.[ctx.scope] : obj?.total);
const fmt = (v, opts) => w.formatNumber(v, opts);
const plain = v => w.formatNumber(v, { compact: false });
const numStr = v => (v == null || !Number.isFinite(v) ? "–" : plain(v));
const plural = (n, one, many) => t(Number(n) === 1 ? one : many, { count: n });
const bodySize = ctx => ({ width: ctx.width(), height: ctx.height() });
const sel = (p, tag, c, txt) => kit.el(p, tag, c ? `${S}-${c}` : "", txt);

function made(draw, doc) {
  if (typeof draw !== "function") return undefined;
  const h = doc.createElement("span");
  try { draw(h); } catch { return undefined; }
  const n = h.firstElementChild;
  if (n) { n.removeAttribute("title"); n.removeAttribute("aria-label"); }
  return n || undefined;
}
function countedSeries(series) {
  const list = Array.isArray(series) ? series : [];
  return list.some(x => typeof x.counted === "boolean") ? list.filter(x => x.counted) : list.filter(x => x.id !== "");
}
function scoreOf(stats, scope, series = []) {
  const sc = stats?.scores || {};
  if (scope) return sc.series?.[scope] || null;
  if (sc.own) return sc.own;
  const counted = countedSeries(series).map(x => sc.series?.[x.id]).filter(Boolean);
  const dimensions = (sc.table?.dimensions || []).map(d => {
    const parts = counted.map(s => (s.dimensions || []).find(x => x.id === d.id)).filter(Boolean);
    const mean = k => (parts.length ? sum(parts.map(p => p[k])) / parts.length : 0);
    return {
      id: d.id, weight: d.weight, reference: d.reference, dailyCap: Number.isFinite(d.dailyCap) ? d.dailyCap : null,
      raw: mean("raw"), quantity: mean("quantity"), rate: mean("rate"), share: mean("share"), points: mean("points"),
    };
  });
  return { score: num(sc.total), dimensions, counted: counted.length };
}
const prevScore = ctx => { const v = scoped(ctx, ctx.stats.scores?.previous); return Number.isFinite(v) ? v : null; };
const partsOf = (ctx, sc) => (ctx.stats.scores?.table?.dimensions || []).map(d => {
  const found = (sc?.dimensions || []).find(x => x.id === d.id) || {}, about = ctx.model.dimensions?.[d.id] || {};
  return { id: d.id, label: about.label || d.id, color: about.color || ACCENT, points: num(found.points), weight: num(d.weight), found, dimension: d };
});
const metricChoices = (ctx, ids) => (ids || [])
  .map(id => ({ id, label: id === "score" ? ctx.text("score") : ctx.model.metrics?.[id]?.label || id }))
  .filter(o => o.label);
function pickedMetric(ctx, fb) {
  const opts = metricChoices(ctx, ctx.def.metrics || fb);
  const metric = opts.some(o => o.id === ctx.choice.metric) ? ctx.choice.metric : opts[0]?.id;
  return { metric, label: opts.find(o => o.id === metric)?.label || "" };
}
const valueOf = (m, v) => (m === "score" ? String(Math.round(num(v))) : fmt(v));
const dayTable = (ctx, cols, rows) => ({
  columns: [{ id: "day", label: t("Day"), format: d => ctx.date(d, "long"), width: "minmax(0, 1.4fr)" }, ...cols],
  rows, sort: { id: "day", dir: "desc" },
});

function factList(parent, items) {
  const row = sel(parent, "div", "facts");
  for (const it of items) {
    const fig = w.stat(row, { label: it.label, value: it.value, unit: it.unit, caption: it.caption, size: "s" });
    if (it.metric) fig.el.dataset.metric = it.metric;
    if (it.title) fig.el.title = it.title;
  }
  return row;
}
function liveChart(ctx, { parent = ctx.body, renderKey, create, spec }) {
  let statsRef = ctx.stats, sizeKey = `${ctx.width()}x${ctx.height()}:${language()}`, rKey = renderKey(ctx);
  const chart = ctx.chart(create(parent, spec(ctx)));
  return next => {
    const ns = `${next.width()}x${next.height()}:${language()}`, nr = renderKey(next);
    if (next.stats !== statsRef || ns !== sizeKey || nr !== rKey) { statsRef = next.stats; sizeKey = ns; rKey = nr; chart.update(spec(next)); }
  };
}

function figureSpec(ctx) {
  const id = ctx.def.metric, about = ctx.model.metrics?.[id] || {}, metrics = ctx.metrics(ctx.day);
  const value = num(metrics[id]), wide = ctx.wide >= 2, before = !ctx.day ? ctx.previous() : null;
  const old = before ? num(before[id]) : 0;
  const change = before ? { value: old > 0 ? value / old - 1 : null, good: ctx.def.good || about.good || "up", against: ctx.against() } : undefined;
  return { id, about, value, wide, change, detail: ctx.def.detail?.(metrics, ctx) || "" };
}
const deltaKey = c => (c ? `${c.value ?? "null"}\0${c.good || ""}\0${c.against || ""}\0${language()}` : "");
function figure(ctx) {
  let cur = figureSpec(ctx), prevVal = cur.value, prevUnit = cur.about.unit, prevDK = deltaKey(cur.change);
  const { id, wide } = cur;
  const box = sel(ctx.body, "div", `figure${wide ? " mod-wide" : ""}`), lead = sel(box, "div", "figure-lead");
  const stat = w.stat(lead, { value: prevVal, unit: prevUnit, size: wide ? "l" : "m" });
  stat.el.dataset.metric = id;
  const line = sel(lead, "div", "figure-line");
  let deltaEl = cur.change ? w.delta(line, cur.change) : null;
  let detailEl = cur.detail ? sel(line, "span", "figure-detail", cur.detail) : null;
  if (detailEl) detailEl.title = cur.detail;
  const sync = liveChart(ctx, {
    parent: wide ? box : ctx.body,
    renderKey: c => `${c.scope || ""}\0${id}\0${wide ? 1 : 0}\0${c.color()}`,
    create: charts.sparkline,
    spec: c => ({
      values: c.values(id), x: (c.stats.days || []).map(x => c.date(x.day, "day")), color: c.color(),
      seriesLabel: cur.about.label || "", format: plain, height: wide ? null : 28,
      label: t("{name} per day", { name: cur.about.label || c.def.title }),
    }),
  });
  ctx.onUpdate?.(next => {
    cur = figureSpec(next);
    if (cur.wide !== wide || cur.id !== id) return false;
    if (cur.value !== prevVal || cur.about.unit !== prevUnit) { prevVal = cur.value; prevUnit = cur.about.unit; stat.set({ value: prevVal, unit: prevUnit }); }
    const dk = deltaKey(cur.change);
    if (dk !== prevDK) {
      prevDK = dk;
      deltaEl?.remove();
      deltaEl = cur.change ? w.delta(line, cur.change) : null;
      if (deltaEl && detailEl) line.insertBefore(deltaEl, detailEl);
    }
    if (cur.detail) { detailEl ||= sel(line, "span", "figure-detail"); detailEl.textContent = cur.detail; detailEl.title = cur.detail; }
    else if (detailEl) { detailEl.remove(); detailEl = null; }
    sync(next);
    return true;
  });
}
function figureTable(ctx) {
  const id = ctx.def.metric, vals = ctx.values(id);
  return dayTable(ctx, [{ id: "value", label: ctx.model.metrics?.[id]?.label || ctx.def.title, align: "end", format: numStr }],
    (ctx.stats.days || []).map((x, i) => ({ day: x.day, value: vals[i] })));
}

function score(ctx) {
  const val = scoreOf(ctx.stats, ctx.scope, ctx.series());
  if (!val) { ctx.tile.setEmpty(t("No data")); return; }
  const before = prevScore(ctx), parts = partsOf(ctx, val), wide = ctx.wide >= 4;
  const box = sel(ctx.body, "div", `score${wide ? " mod-wide" : ""}`), lead = sel(box, "div", "score-lead");
  const sc = Math.round(num(val.score));
  const st = w.stat(lead, {
    value: sc, unit: "/ 100", size: "hero",
    delta: before === null ? undefined : { value: sc - before, format: "number", good: "up", against: ctx.against() },
  });
  st.el.dataset.metric = "score";
  if (wide) {
    const barParts = [
      ...parts.map(p => ({ id: p.id, label: p.label, value: p.points, color: p.color })),
      { id: "", label: t("Not scored"), value: Math.max(0, 100 - sum(parts.map(p => p.points))), color: "var(--orbit-ui-heat-0)" },
    ];
    ctx.chart(w.segmentBar(lead, { tall: true, label: ctx.def.title, format: p => fmt(round1(p)), print: "share", parts: barParts }));
  }
  const list = sel(box, "div", "parts");
  list.setAttribute("role", "list");
  for (const p of parts) {
    const line = sel(list, "div", "part");
    line.setAttribute("role", "listitem");
    line.dataset.metric = p.id;
    w.legend(line, { items: [{ id: p.id, label: p.label, color: p.color, shape: "square" }] }).el.removeAttribute("role");
    w.meter(line, { value: p.points, max: p.weight || 1, color: p.color, label: `${p.label}: ${Math.round(p.points)} / ${p.weight}` });
    const figs = sel(line, "span", "part-value");
    kit.el(figs, "strong", "", String(Math.round(p.points)));
    kit.el(figs, "span", "", ` / ${p.weight}`);
  }
  if (ctx.text("scoreNote")) sel(box, "p", "note", ctx.text("scoreNote"));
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
const scoreTable = ctx => ({
  columns: [{ id: "label", label: t("Dimension") }, { id: "points", label: t("Points"), format: p => fmt(round1(p), { compact: false }) }, { id: "weight", label: t("Weight") }],
  rows: partsOf(ctx, scoreOf(ctx.stats, ctx.scope, ctx.series())).map(p => ({ label: p.label, points: round1(p.points), weight: p.weight })),
});

const activeOf = (ctx, e, v) => (e?.active && typeof e.active === "object" ? scoped(ctx, e.active) === true : v > 0);
function heatValues(ctx, metric) {
  const heat = ctx.stats.heat || [];
  if (metric === "score") {
    return heat.map(x => { const v = num(scoped(ctx, x)); return { day: x.day, value: v, basis: x.basis === "pages" ? "pages" : "score", active: activeOf(ctx, x, v) }; });
  }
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
  const { metric, label } = pickedMetric(ctx, ["score"]);
  const days = heatValues(ctx, metric), inRange = new Set((ctx.stats.days || []).map(x => x.day));
  const within = days.filter(x => inRange.has(x.day));
  const comp = (metric === "score" ? within.filter(x => x.basis === "score") : within).filter(x => ctx.estimated?.(x.day) !== true);
  const best = comp.reduce((top, x) => (x.value > (top?.value ?? 0) ? x : top), null), { longest, current } = runs(days);
  const dTxt = n => plural(n, "{count} day", "{count} days");
  const factItems = [
    { label: t("Active days"), value: `${within.filter(x => x.active).length} / ${inRange.size}`, metric: "active" },
    { label: t("Longest run"), value: dTxt(longest), metric: "longest" },
    { label: t("Current run"), value: dTxt(current), metric: "current" },
    ...(best ? [{ label: t("Busiest day"), value: ctx.date(best.day, "day"), caption: `${label} ${valueOf(metric, best.value)}`, metric: "best" }] : []),
  ];
  const groups = new Map();
  for (const x of days) { let g = groups.get(x.basis); if (!g) groups.set(x.basis, g = []); g.push(x.value); }
  const limits = new Map([...groups].map(([b, vs]) => [b, levelsOf(vs)]));
  return {
    metric, label, factItems, side: ctx.width() >= 1180,
    byDay: new Map(days.map(x => [x.day, x])),
    metricsOf: new Map((ctx.stats.days || []).map(x => [x.day, pick(x, ctx.scope)])),
    chartDays: days.map(x => ({ day: x.day, value: levelOf(x.value, limits.get(x.basis)) })),
  };
}
function heatmap(ctx) {
  const factsKey = c => `${c.scope || ""}\0${cur.metric}\0${language()}`;
  let cur = heatSpec(ctx), st = { ctx, ...cur }, prevStats = ctx.stats, prevKey = factsKey(ctx);
  const { side } = cur, holder = sel(ctx.body, "div", `heat${side ? " mod-side" : ""}`);
  let facts = factList(holder, cur.factItems);
  const tip = d => {
    const item = st.byDay.get(d);
    if (!item) return [];
    const primary = item.basis === "pages" ? st.ctx.text("heatPages") || t("Pages changed")
      : item.basis === "score" ? st.ctx.text("heatScore") || st.ctx.text("score") : st.label;
    const rows = [{ label: primary, value: valueOf(st.metric, item.value) }], m = st.metricsOf.get(d);
    if (m) for (const id of (st.ctx.def.metrics || []).filter(x => x !== "score" && x !== st.metric)) {
      rows.push({ label: st.ctx.model.metrics?.[id]?.label || id, value: plain(num(m[id])) });
    }
    return rows;
  };
  const sync = liveChart(ctx, {
    parent: holder,
    renderKey: c => `${c.scope || ""}\0${cur.metric}\0${c.day || ""}\0${c.scope ? c.color() : ""}`,
    create: charts.calendarHeatmap,
    spec: c => ({
      days: cur.chartDays, thresholds: [1.5, 2.5, 3.5], end: c.stats.range?.to, weeks: "fill", cell: 18,
      color: c.scope ? c.color() : undefined, selected: c.day || undefined, onPick: d => st.ctx.setDay(d), label: c.def.title, tip,
    }),
  });
  ctx.onUpdate?.(next => {
    cur = heatSpec(next);
    if (cur.side !== side) return false;
    const fk = factsKey(next);
    if (next.stats !== prevStats || fk !== prevKey) { prevStats = next.stats; prevKey = fk; const n = factList(holder, cur.factItems); holder.replaceChild(n, facts); facts = n; }
    st = { ctx: next, ...cur };
    sync(next);
    return true;
  });
}
function heatCaption(ctx) {
  const f = ctx.filling();
  if (f?.total > 0) return t("Filling in day {done} of {total}…", { done: Math.min(f.done, f.total), total: f.total });
  const { metric, label } = pickedMetric(ctx, ["score"]);
  return metric === "score" ? label : `${label} · ${ctx.range()}`;
}
function heatTable(ctx) {
  const { metric, label } = pickedMetric(ctx, ["score"]);
  return dayTable(ctx, [{ id: "value", label }], heatValues(ctx, metric).map(x => ({ day: x.day, value: x.value })));
}

const scoredFrom = ctx => { const f = ctx.stats.coverage?.counted?.from || ctx.stats.coverage?.from; return typeof f === "string" ? f : ""; };
function firstScored(ctx, m) {
  const f = m === "score" ? scoredFrom(ctx) : "", days = ctx.stats.days || [];
  if (!f) return 0;
  const i = days.findIndex(x => x.day >= f);
  return i < 0 ? days.length : i;
}
function trendValues(ctx, m, id) {
  const days = ctx.stats.days || [];
  if (m === "score") { const r = ctx.stats.scores?.rolling; return (id === null ? r?.total : r?.series?.[id]) || days.map(() => 0); }
  return days.map(x => (ctx.estimated?.(x.day) === true ? null : num(pick(x, id)[m])));
}
function trend(ctx) {
  const ref = { ctx };
  const spec = c => {
    const { metric } = pickedMetric(c), skip = firstScored(c, metric), days = (c.stats.days || []).slice(skip), cut = l => l.slice(skip);
    const doc = kit.docOf(c.body);
    let series;
    if (c.scope) {
      series = [{ id: c.scope, label: c.entry(c.scope)?.label || c.scope, color: c.color(), values: cut(trendValues(c, metric, c.scope)) }];
      const cnt = countedSeries(c.series());
      const mean = metric === "score"
        ? (c.stats.scores?.rolling?.total ? cut(c.stats.scores.rolling.total).map(round1) : null)
        : (cnt.length ? cut((c.stats.days || []).map(d => (c.estimated?.(d.day) === true ? null : sum(cnt.map(s => d.series?.[s.id]?.[metric])) / cnt.length))).map(round1) : null);
      if (mean) series.push({ id: "", label: c.text("average") || t("Average"), color: "var(--orbit-ui-data-muted)", values: mean, dashed: true });
    } else {
      series = c.series()
        .map(s => ({ id: s.id, label: s.label, color: s.color, icon: made(s.icon, doc), values: cut(trendValues(c, metric, s.id)) }))
        .filter(s => s.values.some(v => v > 0));
      if (!series.length) series = [{ id: "", label: c.text("total") || t("Total"), color: ACCENT, values: cut(trendValues(c, metric, null)) }];
    }
    const focused = c.dayIndex() - skip;
    return {
      x: days.map(d => c.date(d.day, "short")), series, area: series.length === 1, legend: series.length >= 2, size: bodySize(c),
      selected: c.dayIndex() >= 0 && focused >= 0 ? focused : undefined,
      onPick: i => ref.ctx.setDay(days[i]?.day || null), tipTitle: i => ref.ctx.date(days[i]?.day, "long"),
      format: v => valueOf(metric, v), label: c.def.title,
    };
  };
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}\0${pickedMetric(c).metric}\0${c.day || ""}\0${c.scope ? c.color() : ""}`, create: charts.lineChart, spec });
  ctx.onUpdate?.(next => { ref.ctx = next; sync(next); return true; });
}
function trendCaption(ctx) {
  const { metric, label } = pickedMetric(ctx);
  return metric === "score" ? t("{name}, 7 days rolling", { name: label }) : label;
}
function trendTable(ctx) {
  const { metric } = pickedMetric(ctx), skip = firstScored(ctx, metric), days = (ctx.stats.days || []).slice(skip);
  const lines = ctx.scope ? [{ id: ctx.scope, label: ctx.entry(ctx.scope)?.label || ctx.scope }] : ctx.series().map(s => ({ id: s.id, label: s.label }));
  const list = lines.length ? lines : [{ id: null, label: ctx.text("total") || t("Total") }], vals = list.map(l => trendValues(ctx, metric, l.id).slice(skip));
  return dayTable(ctx, list.map((l, i) => ({ id: `s${i}`, label: l.label, align: "end", format: numStr })),
    days.map((d, r) => Object.fromEntries([["day", d.day], ...vals.map((v, i) => [`s${i}`, v[r] == null ? null : num(v[r])])])));
}

const folderRows = ctx => (scoped(ctx, ctx.stats.folders) || []).map(item => {
  const parts = (ctx.model.sources || []).map(s => ({ id: s.id, label: s.label, value: num(item[s.words]), color: s.color }));
  return { item, parts, total: sum(parts.map(p => p.value)) };
}).sort((a, b) => b.total - a.total || num(b.item.pages) - num(a.item.pages) || String(a.item.path).localeCompare(String(b.item.path)));
const folderName = (ctx, p) => (p ? String(p) : ctx.text("root") || t("Vault root"));
function folders(ctx) {
  const rows = folderRows(ctx);
  if (!rows.length) { ctx.tile.setEmpty(t("No data")); return; }
  const opens = ctx.canOpen(), srcs = ctx.model.sources || [], top = Math.max(1, rows[0]?.total || 0);
  const list = kit.rows(ctx.body, { cols: "minmax(0, 1fr) auto" });
  list.classList.add("mod-compact", `${S}-bars`);
  const key = srcs.length > 1 ? w.legend(ctx.body, { items: srcs.map(s => ({ id: s.id, label: s.label, color: s.color, shape: "square" })) }).el : null;
  key?.classList.add(`${S}-legend`);
  const count = Math.min(rows.length, Math.max(3, Math.floor((ctx.height() - (key ? LEGEND_PX : 0) + 2) / FOLDER_ROW_PX)));
  for (const row of rows.slice(0, count)) {
    const p = String(row.item.path || ""), name = folderName(ctx, p), pagesTxt = plural(num(row.item.pages), "{count} page", "{count} pages");
    const line = kit.row(list, opens && p ? { onOpen: () => ctx.openFolder(p) } : {});
    line.dataset.path = p;
    line.title = `${name}\n${row.parts.filter(x => x.value).map(x => `${x.label} ${numStr(x.value)}`).join(" · ") || pagesTxt}`;
    const cell = kit.cell(line, "mod-title"), cut = p.lastIndexOf("/");
    if (cut > 0) { sel(cell, "span", "path", p.slice(0, cut + 1)); kit.el(cell, "span", "", p.slice(cut + 1)); }
    else kit.el(cell, "span", "", name);
    kit.cell(line, "mod-num", row.total ? fmt(row.total) : pagesTxt);
    const detail = kit.cell(line, "mod-detail");
    if (row.total > 0) {
      const bar = ctx.chart(w.segmentBar(detail, { parts: row.parts, focusable: false, label: name }));
      bar.el.style.width = `${Math.max(2, (row.total / top) * 100)}%`;
    }
  }
}
const folderTable = ctx => ({
  columns: [{ id: "path", label: t("Folder"), width: "minmax(0, 2fr)" }, { id: "pages", label: ctx.model.metrics?.pages?.label || t("Pages changed") },
    ...(ctx.model.sources || []).map(s => ({ id: s.id, label: s.label }))],
  rows: folderRows(ctx).map(r => ({ path: folderName(ctx, r.item.path), pages: num(r.item.pages), ...Object.fromEntries(r.parts.map(p => [p.id, p.value])) })),
});

const kwList = ctx => (scoped(ctx, ctx.day ? ctx.stats.keywords?.days?.[ctx.day] : ctx.stats.keywords) || []).filter(e => Array.isArray(e) && e[1] > 0);
function keywords(ctx) {
  let list = kwList(ctx);
  const wide4 = ctx.wide >= 4;
  if (!list.length) { ctx.tile.setEmpty(ctx.day ? t("No words on this day.") : t("No data")); return; }
  const sync = liveChart(ctx, {
    renderKey: c => `${c.scope || ""}\0${c.day || ""}\0${c.color()}\0${wide4 ? 1 : 0}`, create: charts.wordCloud,
    spec: c => ({ words: list.map(([text, value]) => ({ text, value })), color: c.color(), max: 60, minSize: wide4 ? 13 : 12, maxSize: wide4 ? 38 : 30, label: c.def.title, size: bodySize(c) }),
  });
  ctx.onUpdate?.(next => { list = kwList(next); if (!list.length || (next.wide >= 4) !== wide4) return false; sync(next); return true; });
}

const hourMat = ctx => scoped(ctx, ctx.stats.hours) || [];
const hasHours = m => m.some(r => Array.isArray(r) && r.some(v => v > 0));
const wdName = i => cachedDtf(`wd:${language()}`, language(), { weekday: "short" }).format(new Date(2024, 0, 1 + i, 12));
function hours(ctx) {
  let mat = hourMat(ctx);
  if (!hasHours(mat)) { ctx.tile.setEmpty(t("No data")); return; }
  const sync = liveChart(ctx, {
    renderKey: c => `${c.scope || ""}\0${c.color()}`, create: charts.punchCard,
    spec: c => ({ matrix: mat, color: c.color(), labels: { hours: String }, format: plain, label: c.def.title, size: bodySize(c) }),
  });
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
  return {
    columns: [{ id: "weekday", label: t("Weekday"), align: "start", format: d => wdName(d - 1) },
      { id: "hour", label: t("Hour"), align: "start", format: h => `${String(h).padStart(2, "0")}:00` }, { id: "value", label: t("Times") }],
    rows, sort: { id: "value", dir: "desc" },
  };
}

function sources(ctx) {
  const ref = { ctx };
  const spec = c => {
    const days = c.stats.days || [], totals = c.metrics();
    return {
      x: days.map(d => c.date(d.day, "short")), stacked: true, legend: true, size: bodySize(c),
      series: (c.model.sources || []).map(s => ({ id: s.id, label: s.label, color: s.color, values: c.values(s.words), value: fmt(num(totals[s.words])) })),
      selected: c.dayIndex() >= 0 ? c.dayIndex() : undefined,
      onPick: i => ref.ctx.setDay(days[i]?.day || null), tipTitle: i => ref.ctx.date(days[i]?.day, "long"), format: plain, label: c.def.title,
    };
  };
  const sync = liveChart(ctx, { renderKey: c => `${c.scope || ""}\0${c.day || ""}`, create: charts.columnChart, spec });
  ctx.onUpdate?.(next => { ref.ctx = next; sync(next); return true; });
}
function sourcesCaption(ctx) {
  const l = ctx.model.sources || [], tot = ctx.metrics(), all = sum(l.map(s => tot[s.words]));
  return l.length && all > 0 ? `${l[0].label} ${w.formatPercent(num(tot[l[0].words]) / all)}` : "";
}
function sourcesTable(ctx) {
  const l = ctx.model.sources || [];
  return dayTable(ctx, [...l.map(s => ({ id: s.id, label: s.label })), { id: "total", label: t("Total") }],
    (ctx.stats.days || []).map(x => {
      const m = pick(x, ctx.scope), r = { day: x.day };
      for (const s of l) r[s.id] = num(m[s.words]);
      r.total = sum(l.map(s => r[s.id]));
      return r;
    }));
}
function showRule(ctx, anchor, name) {
  const rule = ctx.text(name);
  if (!rule) return;
  (typeof ctx.popover === "function" ? ctx.popover : kit.popover)(anchor, panel => {
    const box = sel(kit.popSection(panel, ctx.text(`${name}Title`) || ctx.def.title), "div", "rule");
    for (const p of String(rule).split(/\n+/).filter(Boolean)) kit.el(box, "p", "", p);
  }, { placement: "bottom-end", width: 380, owner: ctx.tile?.el });
}

function overview(ctx) {
  const proj = ctx.stats.project || {}, tasks = proj.tasks || {}, wide4 = ctx.wide >= 4;
  const box = sel(ctx.body, "div", `overview${wide4 ? " mod-wide" : ""}`);
  factList(box, (ctx.model.overview || []).map(x => {
    let v;
    try { v = x.value(ctx.stats); } catch { v = null; }
    const known = v != null && v !== "";
    return { label: x.label, value: known ? (typeof v === "number" ? (x.format ? x.format(v) : v) : String(v)) : "–", metric: x.id, title: known ? String(v) : "" };
  }));
  const block = sel(box, "div", "tasks"), head = sel(block, "div", "tasks-head");
  sel(head, "span", "tasks-title", ctx.text("tasks") || t("Tasks"));
  const statuses = (ctx.model.statuses || []).map(s => ({ ...s, value: num(tasks.byStatus?.[s.id]) })).filter(s => s.value > 0);
  if (num(tasks.total) > 0 && statuses.length) {
    sel(head, "span", "tasks-count", plain(num(tasks.total)));
    kit.el(head, "span", "orbit-ui-spacer");
    sel(head, "span", "tasks-rate", t("{rate} done", { rate: w.formatPercent(num(tasks.rate)) }));
    ctx.chart(w.segmentBar(block, { tall: true, parts: statuses.map(s => ({ id: s.id, label: s.label, value: s.value, color: s.color })), print: "value", format: plain, label: ctx.text("tasks") || t("Tasks") }));
    w.legend(block, { items: statuses.map(s => ({ id: s.id, label: s.label, color: s.color, value: plain(s.value) })) });
    if (num(tasks.overdue) > 0) sel(block, "p", "line is-late", t("{count} overdue", { count: plain(num(tasks.overdue)) }));
  } else sel(block, "p", "line", t("No tasks yet."));
  for (const l of ctx.model.overviewNotes?.(ctx.stats) || []) sel(box, "p", `line ${S}-note-line`, l);
  const rel = ctx.text("release");
  if (proj.release?.title && rel) {
    const at = Date.parse(proj.release.at || ""), line = sel(box, "p", `line ${S}-release`);
    sel(line, "span", "release-label", rel);
    sel(line, "span", "release-title", proj.release.title);
    if (Number.isFinite(at)) kit.el(line, "span", "", kit.relativeTime(at));
  }
}

const formulaText = ctx => (ctx.stats.scores?.table?.curve === "linear"
  ? t(
    "Each part scores its weight × (amount per week ÷ weekly reference), at most its weight; a day counts up to its daily cap. The score adds the parts up, from 0 to 100.",
  )
  : t(
    "Each part scores its weight × √(amount per week ÷ weekly reference), at most its weight: half its weight at a quarter of the reference. A day counts up to its daily cap. The score adds the parts up, from 0 to 100.",
  ));
const small = v => (Math.abs(num(v)) < 100 ? fmt(round1(v), { compact: false }) : fmt(Math.round(num(v))));
function keyed(ctx, label, color) {
  const span = kit.docOf(ctx.body).createElement("span");
  span.className = `${S}-keyed`;
  const key = kit.el(span, "span", "orbit-ui-legend-key");
  key.dataset.shape = "square";
  key.style.setProperty("--orbit-ui-key", color);
  kit.el(span, "span", "", label);
  return span;
}
function breakdownRows(ctx) {
  const sep = language() === "en" ? ", " : "、";
  return partsOf(ctx, scoreOf(ctx.stats, ctx.scope, ctx.series())).map(p => ({
    id: p.id, label: p.label, color: p.color, weight: p.weight, reference: num(p.dimension.reference),
    counts: (p.dimension.terms || []).map(([m, wt]) => { const n = ctx.model.metrics?.[m]?.label || m; return Number(wt) === 1 ? n : `${n} × ${wt}`; }).join(sep),
    cap: Number.isFinite(p.dimension.dailyCap) ? p.dimension.dailyCap : null,
    raw: num(p.found.raw), quantity: num(p.found.quantity), rate: num(p.found.rate), points: round1(p.points),
  }));
}
function breakdown(ctx) {
  const width = ctx.width(), doc = kit.docOf(ctx.body);
  sel(ctx.body, "p", "formula", formulaText(ctx));
  if (!ctx.scope && !ctx.stats.scores?.own && ctx.series().length > 0) {
    const parts = partsOf(ctx, null), sc = ctx.stats.scores?.series || {};
    const each = Math.max(36, Math.min(44, Math.floor((width - 16 - 8 * (parts.length + 1) - 116) / Math.max(1, parts.length))));
    const rows = ctx.series().map(x => {
      const s = sc[x.id], r = { id: x.id, label: x.label, color: x.color, counted: Boolean(x.counted), total: num(s?.score) };
      for (const p of parts) r[p.id] = round1(num((s?.dimensions || []).find(e => e.id === p.id)?.points));
      return r;
    });
    ctx.chart(w.dataTable(ctx.body, {
      sticky: true, rows, sort: { id: "total", dir: "desc" }, onRow: r => ctx.setScope(r.id || null),
      decorate: (n, r) => { n.dataset.series = r.id; n.classList.toggle("is-muted", !r.counted); },
      columns: [
        { id: "label", label: ctx.text("seriesName") || t("Name"), width: "minmax(72px, 1.6fr)", format: (l, r) => keyed(ctx, l, r.color) },
        ...parts.map(p => ({ id: p.id, label: `${p.label} ${p.weight}`, width: `minmax(${each}px, 1fr)`, format: v => fmt(v, { compact: false }) })),
        { id: "total", label: ctx.text("score") || t("Total"), width: "minmax(44px, 0.9fr)" },
      ],
    }));
    return;
  }
  const titled = s => { const sp = doc.createElement("span"); sp.textContent = s; sp.title = s; return sp; };
  const capT = c => (c === null ? "–" : small(c));
  const capped = (raw, cnt) => {
    const sh = [small(raw), small(cnt)], full = sh[0] === sh[1] ? [raw, cnt].map(v => fmt(Math.round(num(v)), { compact: false })) : sh;
    return t("{raw} ({counted} counted)", { raw: full[0], counted: full[1] });
  };
  const all = [
    { id: "label", label: t("Dimension"), width: "minmax(72px, 0.9fr)", min: 72, format: (l, r) => keyed(ctx, l, r.color) },
    { id: "weight", label: t("Weight"), width: "52px", min: 52, drop: 5, tip: r => String(r.weight) },
    { id: "counts", label: t("What counts"), width: "minmax(0, 1.9fr)", min: 120, drop: 1, format: titled, tip: r => r.counts },
    { id: "reference", label: t("Weekly reference"), width: "minmax(56px, 0.8fr)", min: 56, drop: 2, format: small, tip: r => small(r.reference) },
    { id: "cap", label: t("Daily cap"), width: "minmax(52px, 0.7fr)", min: 52, drop: 3, align: "end", format: capT, tip: r => capT(r.cap) },
    { id: "quantity", label: t("This period (counted)"), width: "minmax(84px, 1.9fr)", min: 84, format: (q, r) => titled(r.raw > q + 0.5 ? capped(r.raw, q) : small(q)) },
    { id: "rate", label: t("Per week"), width: "minmax(52px, 0.7fr)", min: 52, drop: 4, format: small, tip: r => small(r.rate) },
    { id: "points", label: t("Points"), width: "minmax(62px, 0.8fr)", min: 62, format: (p, r) => `${fmt(p, { compact: false })} / ${r.weight}` },
  ];
  let cols = all;
  for (const c of all.filter(x => x.drop).sort((a, b) => a.drop - b.drop)) {
    if (cols.reduce((s, x) => s + x.min, 0) + 8 * (cols.length - 1) + 16 <= width) break;
    cols = cols.filter(x => x !== c);
  }
  const left = all.filter(c => !cols.includes(c));
  ctx.chart(w.dataTable(ctx.body, {
    sticky: false, rows: breakdownRows(ctx), columns: cols,
    decorate: left.length ? (n, r) => { n.title = left.map(c => `${c.label}: ${c.tip(r)}`).join("\n"); } : undefined,
  }));
}

const dailyCols = ctx => (ctx.def.metrics || []).map(id => (id === "score"
  ? { id, label: ctx.text("score"), format: numStr }
  : { id, label: ctx.model.metrics?.[id]?.short || ctx.model.metrics?.[id]?.label || id, format: numStr }));
function dailyRows(ctx) {
  const days = ctx.stats.days || [], from = scoredFrom(ctx), ds = scoped(ctx, ctx.stats.scores?.daily);
  return days.map((x, i) => {
    const m = pick(x, ctx.scope), r = { day: x.day };
    for (const c of ctx.def.metrics || []) r[c] = c !== "score" ? num(m[c]) : from && x.day < from ? null : num(ds?.[i]);
    return r;
  });
}
function daily(ctx) {
  const vis = dailyCols(ctx).slice(0, Math.max(1, Math.floor((ctx.width() - 112) / 66)));
  const room = vis.length, doc = kit.docOf(ctx.body), initLang = language();
  let live = ctx, prevDay = ctx.day || null;
  const est = new Set(ctx.stats.coverage?.estimated || []), rowMap = new Map();
  const markDay = (n, on) => { n.classList.toggle("is-selected", on); if (on) n.setAttribute("aria-current", "true"); else n.removeAttribute("aria-current"); };
  const formatDay = d => {
    const sp = doc.createElement("span");
    if (est.has(d)) sel(sp, "span", "estimate", "≈").title = live.text("estimated") || "";
    kit.el(sp, "span", "", live.date(d, "long"));
    return sp;
  };
  ctx.chart(w.dataTable(ctx.body, {
    rows: dailyRows(ctx), sort: { id: "day", dir: "desc" }, onRow: r => live.setDay(r.day),
    decorate: (n, r) => { n.dataset.day = r.day; rowMap.set(r.day, n); if (r.day === live.day) markDay(n, true); },
    columns: [{ id: "day", label: t("Day"), width: "minmax(96px, 1.4fr)", format: formatDay }, ...vis],
  }));
  ctx.onUpdate?.(next => {
    if (next.stats !== live.stats || next.scope !== live.scope || Math.max(1, Math.floor((next.width() - 112) / 66)) !== room || language() !== initLang) return false;
    live = next;
    const nd = next.day || null;
    if (nd !== prevDay) {
      if (prevDay && rowMap.has(prevDay)) markDay(rowMap.get(prevDay), false);
      if (nd && rowMap.has(nd)) markDay(rowMap.get(nd), true);
      prevDay = nd;
    }
    return true;
  });
}
function copyCsv(ctx) {
  const est = new Set(ctx.stats.coverage?.estimated || []);
  const q = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const cols = [{ id: "day", label: t("Day") }, ...(est.size ? [{ id: "estimated", label: ctx.text("estimated") || "≈" }] : []), ...dailyCols(ctx)];
  const rows = dailyRows(ctx).map(r => ({ ...r, estimated: est.has(r.day) ? "≈" : "" })).sort((a, b) => (a.day < b.day ? 1 : -1));
  const text = `${[cols.map(c => q(c.label)).join(","), ...rows.map(r => cols.map(c => q(r[c.id])).join(","))].join("\n")}\n`;
  const clip = (kit.docOf(ctx.body).defaultView || globalThis).navigator?.clipboard;
  return (typeof clip?.writeText === "function" ? Promise.resolve().then(() => clip.writeText(text)) : Promise.reject(new Error("No clipboard")))
    .then(() => ctx.notice(t("Copied")), () => ctx.notice(t("The table could not be copied.")));
}

const graphOf = ctx => { try { return ctx.model.graph?.(ctx.stats, ctx.scope) || null; } catch { return null; } };
function network(ctx) {
  let g = graphOf(ctx);
  if (!g?.nodes?.length) { ctx.tile.setEmpty(t("No data")); return; }
  const ref = { ctx };
  const sync = liveChart(ctx, {
    renderKey: c => `${c.scope || ""}`, create: charts.network,
    spec: c => ({ nodes: g.nodes, links: g.links || [], selected: c.scope ?? undefined, onPick: id => ref.ctx.model.pick?.(id, ref.ctx), format: plain, label: c.def.title, size: bodySize(c) }),
  });
  ctx.onUpdate?.(next => { g = graphOf(next); if (!g?.nodes?.length) return false; ref.ctx = next; sync(next); return true; });
}
function networkCaption(ctx) {
  const g = graphOf(ctx), top = (g?.links || []).reduce((b, l) => (num(l.value) > num(b?.value) ? l : b), null);
  const name = id => g.nodes.find(n => n.id === id)?.label || id;
  return top ? t("Closest: {a} ↔ {b}", { a: name(top.source), b: name(top.target) }) : "";
}
function networkTable(ctx) {
  const g = graphOf(ctx) || { nodes: [], links: [] }, kinds = g.kinds || [], name = id => g.nodes.find(n => n.id === id)?.label || id;
  return {
    columns: [{ id: "pair", label: t("Link"), width: "minmax(0, 2fr)" }, ...kinds.map(k => ({ id: `k:${k.id}`, label: k.label })), { id: "value", label: t("Weight") }],
    rows: (g.links || []).map(l => ({
      pair: `${name(l.source)} ↔ ${name(l.target)}`, value: num(l.value),
      ...Object.fromEntries(kinds.map(k => [`k:${k.id}`, num((l.parts || []).find(p => p.id === k.id)?.value)])),
    })),
    sort: { id: "value", dir: "desc" },
  };
}
const keywordTable = ctx => ({
  columns: [{ id: "text", label: t("Word"), width: "minmax(0, 2fr)" }, { id: "value", label: t("Pages written on") }],
  rows: kwList(ctx).map(([text, value]) => ({ text, value })), sort: { id: "value", dir: "desc" },
});

const ruleAction = key => ({ id: "rule", icon: "info", label: c => c.text(`${key}Title`) || t("How it is computed"), run: (c, a) => showRule(c, a, key) });
const KINDS = {
  figure: { sizes: ["1x1", "2x1"], days: true, draw: figure, table: figureTable, caption: c => (c.day && c.wide >= 2 ? c.date(c.day, "day") : "") },
  score: { sizes: ["2x2", "4x2"], draw: score, table: scoreTable, caption: scoreCaption, tone: "accent",
    actions: [{ id: "explain", icon: "help-circle", label: () => t("How it is computed"), run: (c, a) => c.explain(a) }] },
  heatmap: { sizes: ["6x2", "4x2"], days: true, fluid: true, history: true, draw: heatmap, table: heatTable, caption: heatCaption, choices: c => metricChoices(c, c.def.metrics || ["score"]) },
  trend: { sizes: ["4x2", "6x2", "2x2"], days: true, draw: trend, table: trendTable, caption: trendCaption, choices: c => metricChoices(c, c.def.metrics) },
  folders: { sizes: ["2x2", "2x3"], fluid: true, draw: folders, table: folderTable },
  keywords: { sizes: ["2x2", "4x2"], days: true, draw: keywords, table: keywordTable, caption: c => (c.day ? c.date(c.day, "day") : c.range()), actions: [ruleAction("keywordRule")] },
  hours: { sizes: ["2x2", "4x2"], draw: hours, table: hoursTable, caption: hoursCaption },
  sources: { sizes: ["4x2", "2x2"], days: true, draw: sources, table: sourcesTable, caption: sourcesCaption, actions: [ruleAction("writtenRule")] },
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
