"use strict";
// Orbit Notify: the kinds of tile of the statistics dashboard. figure: one key number with
// its change against the period before and, two cells wide, its daily sparkline; score: the hero figure, its parts as thin
// meters and, four cells wide, as one tall segmented bar; heatmap: a year of days with a line of facts above it; trend:
// lines over the range; folders: where the writing went, split by kind of writing; keywords: the word cloud of the range or
// of the focused day; hours: weekday × hour; sources: the kinds of writing per day; overview: the whole now; breakdown:
// the open formula with this period's numbers; daily: the table of days; network: the graph of links between nodes.
// stats-view.js places the tiles and passes each draw a context (below); the model names the metrics, the sources, the
// dimensions and the statuses, lists the tiles with their texts and sizes, and may bring kinds of its own. Every chart can
// show its numbers as a table (table()), and every number is the result's own: a tile picks the scope's entries (`total`
// without a scope) and the focused day, and derives only what the dashboard's contract names (net words, a share) and,
// without a scope, the mean of the counted series' score parts (scoreOf). Both suites share this file verbatim, so it
// speaks of series, scopes, sources, items and nodes only.
//
// A tile's context (stats-view.js context()): { stats, model, def, tile, body, scope, day, size, wide, high, choice,
//   metrics(day?), previous(), values(metric) (null on a day the result estimates), estimated(day), color(), series(),
//   entry(id), dayIndex(), date(day, form), range(),
//   against(), text(name, values), chart(item), setScope(id), setDay(day), choose(patch), explain(anchor), openFolder(path),
//   height() }.
const kit = require("../../orbit-collab-core/ui-kit");
const w = require("../../orbit-collab-core/ui-widgets");
const charts = require("../../orbit-collab-core/ui-charts");
const { levelsOf, levelOf, addDays } = require("../../orbit-collab-core/stats");
const { t, language } = require("../../orbit-core/runtime/i18n");

const EMPTY = Object.freeze({});
const SIZE = /^(?:[1-9]|1[0-2])x[1-6]$/;
const num = value => (Number.isFinite(value) ? value : 0);
const sum = list => list.reduce((total, value) => total + num(value), 0);
const round1 = value => Math.round(num(value) * 10) / 10;
// The scope's entry of a day or of a period's metrics: `total` without a scope.
const pick = (item, scope) => (scope ? item?.series?.[scope] : item?.total) || EMPTY;
const fmt = (value, options) => w.formatNumber(value, options);
// A count in words: the singular key for one (English needs it; other languages may say both the same way).
const plural = (count, one, many, values = {}) => t(Number(count) === 1 ? one : many, { count, ...values });
// A node's document: Obsidian's node.doc follows popout windows; else the document that holds it.
const docOf = node => node?.doc || (node?.getRootNode?.()?.nodeType === 9 ? node.getRootNode() : null) || globalThis.activeDocument || globalThis.document;
const plain = value => w.formatNumber(value, { compact: false });
// An element the model draws (an icon of a series or a node), made in a holder that is not in the document.
function made(draw, doc) {
  if (typeof draw !== "function") return undefined;
  const holder = doc.createElement("span");
  try { draw(holder); } catch { return undefined; }
  const node = holder.firstElementChild;
  if (node) { node.removeAttribute("title"); node.removeAttribute("aria-label"); }
  return node || undefined;
}

// ---- Scores -----------------------------------------------------------------------------------------------------------
// The score of a scope: that series' Score, else the result's own Score (a suite with one series), else the period's
// total with each part the mean of the counted series' parts, as the total itself is their mean. The series that make
// the whole are the model's series marked `counted`; with none marked, every named series.
function countedSeries(series) {
  const list = Array.isArray(series) ? series : [], marked = list.filter(item => item.counted);
  return marked.length ? marked : list.filter(item => item.id !== "");
}
function scoreOf(stats, scope, series = []) {
  const scores = stats?.scores || {};
  if (scope) return scores.series?.[scope] || null;
  if (scores.own) return scores.own;
  const counted = countedSeries(series).map(item => scores.series?.[item.id]).filter(Boolean);
  const dimensions = (scores.table?.dimensions || []).map(dimension => {
    const parts = counted.map(score => (score.dimensions || []).find(item => item.id === dimension.id)).filter(Boolean);
    const mean = key => (parts.length ? sum(parts.map(part => part[key])) / parts.length : 0);
    return { id: dimension.id, weight: dimension.weight, reference: dimension.reference, dailyCap: Number.isFinite(dimension.dailyCap) ? dimension.dailyCap : null,
      raw: mean("raw"), quantity: mean("quantity"), rate: mean("rate"), share: mean("share"), points: mean("points") };
  });
  return { score: num(scores.total), dimensions, counted: counted.length };
}
function previousScore(stats, scope) {
  const before = stats?.scores?.previous;
  const value = scope ? before?.series?.[scope] : before?.total;
  return Number.isFinite(value) ? value : null;
}
// The parts of a Score in the table's order, named and coloured by the model.
function partsOf(ctx, score) {
  return (ctx.stats.scores?.table?.dimensions || []).map(dimension => {
    const found = (score?.dimensions || []).find(item => item.id === dimension.id) || {}, about = ctx.model.dimensions?.[dimension.id] || {};
    return { id: dimension.id, label: about.label || dimension.id, color: about.color || "var(--orbit-ui-data-accent)", points: num(found.points), weight: num(dimension.weight), found, dimension };
  });
}

// ---- Shared pieces ------------------------------------------------------------------------------------------------------
// The metric a tile shows: the reader's choice when the tile offers it, else the tile's first choice.
function chosen(ctx, options) {
  const ids = options.map(option => option.id);
  return ids.includes(ctx.choice.metric) ? ctx.choice.metric : ids[0];
}
// Metric choices of a tile (score first when listed): [{ id, label }].
function metricChoices(ctx, ids) {
  return (ids || []).map(id => ({ id, label: id === "score" ? ctx.text("score") : ctx.model.metrics?.[id]?.label || id })).filter(option => option.label);
}
const valueOf = (ctx, metric, value) => (metric === "score" ? String(Math.round(num(value))) : fmt(value));
// Small figures in a row (label above, value below), the kit's small stat.
function factList(parent, items) {
  const row = kit.el(parent, "div", "orbit-notify-stats-facts"), refs = [];
  for (const item of items) {
    const figure = w.stat(row, { label: item.label, value: item.value, unit: item.unit, caption: item.caption, size: "s" });
    if (item.metric) figure.el.dataset.metric = item.metric;
    if (item.title) figure.el.title = item.title;
    refs.push({ metric: item.metric || "", stat: figure });
  }
  return { row, refs };
}
const facts = (parent, items) => factList(parent, items).row;
function syncFacts(holder, state, items) {
  if (state.refs.length === items.length && state.refs.every((ref, i) => ref.metric === (items[i].metric || ""))) {
    items.forEach((item, i) => {
      state.refs[i].stat.set({ label: item.label, value: item.value, unit: item.unit, caption: item.caption });
      if (item.title) state.refs[i].stat.el.title = item.title; else state.refs[i].stat.el.removeAttribute("title");
    });
    return state;
  }
  const next = factList(holder, items);
  state.row.replaceWith(next.row);
  return next;
}

// ---- Figure -------------------------------------------------------------------------------------------------------------
// One metric of the scope: the period's value; under it one line with its change against the period before (none when
// that period is unknown, a grey dash when it held nothing) and the model's detail (detail(metrics, ctx)); at the foot
// the daily shape as a sparkline. With a focused day, that day's value and detail. Two cells wide, the sparkline takes
// the right half at the tile's full height.
const sliceMemo = (ctx, key, compute) => (typeof ctx.memo === "function" ? ctx.memo(key, compute) : compute());
const STATS_MEMO = new WeakMap();
function statsMemo(stats, key, compute) {
  if (!stats || typeof stats !== "object") return compute();
  let map = STATS_MEMO.get(stats);
  if (!map) { map = new Map(); STATS_MEMO.set(stats, map); }
  if (map.has(key)) return map.get(key);
  const value = compute();
  map.set(key, value);
  return value;
}
const PLAIN_CACHE = new Map();
function fastPlain(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const lang = language();
  let table = PLAIN_CACHE.get(lang);
  if (!table) { table = new Map(); PLAIN_CACHE.set(lang, table); }
  let text = table.get(value);
  if (text === undefined) {
    if (table.size >= 4096) table.clear();
    text = plain(value);
    table.set(value, text);
  }
  return text;
}
const deltaKeyOf = change => (change ? `${change.value ?? "null"}\u0000${change.good || ""}\u0000${change.against || ""}\u0000${language()}` : "");

function scopedChart(ctx, { parent = ctx.body, slotKey, renderKey, create, spec }) {
  let statsRef = ctx.stats, sizeKey = `${ctx.width()}x${ctx.height()}:${language()}`;
  const firstSlot = slotKey(ctx), firstRender = renderKey(ctx);
  let active = { chart: ctx.chart(create(parent, spec(ctx))), renderKey: firstRender };
  const pool = new Map([[firstSlot, active]]);
  return next => {
    const nextSize = `${next.width()}x${next.height()}:${language()}`;
    const sKey = slotKey(next), rKey = renderKey(next);
    if (next.stats !== statsRef || nextSize !== sizeKey) {
      for (const entry of pool.values()) if (entry !== active) entry.chart.destroy?.();
      pool.clear();
      statsRef = next.stats;
      sizeKey = nextSize;
      active.chart.update(spec(next));
      active.renderKey = rKey;
      pool.set(sKey, active);
      return;
    }
    let entry = pool.get(sKey);
    if (entry) {
      if (entry !== active) {
        active.chart.el.replaceWith(entry.chart.el);
        active = entry;
      }
      if (entry.renderKey !== rKey) {
        entry.chart.update(spec(next));
        entry.renderKey = rKey;
      }
      return;
    }
    if (pool.size >= 16) {
      for (const [k, old] of pool) {
        if (old !== active) { old.chart.destroy?.(); pool.delete(k); break; }
      }
    }
    const chart = next.chart(create(parent, spec(next)));
    active.chart.el.replaceWith(chart.el);
    entry = { chart, renderKey: rKey };
    pool.set(sKey, entry);
    active = entry;
  };
}

function figureSpec(ctx) {
  const { def } = ctx, id = def.metric, about = ctx.model.metrics?.[id] || {}, metrics = ctx.metrics(ctx.day), value = num(metrics[id]), wide = ctx.wide >= 2;
  let change;
  if (!ctx.day) {
    const before = ctx.previous();
    if (before) { const old = num(before[id]); change = { value: old > 0 ? value / old - 1 : null, good: def.good || about.good || "up", against: ctx.against() }; }
  }
  const detail = def.detail?.(metrics, ctx) || "", days = ctx.stats.days || [];
  const xDays = statsMemo(ctx.stats, `fig-x:${language()}`, () => days.map(item => ctx.date(item.day, "day")));
  return { id, about, value, wide, change, detail, days, xDays };
}
function figure(ctx) {
  let cur = figureSpec(ctx);
  const { id, wide } = cur;
  let prevValue = cur.value, prevUnit = cur.about.unit;
  const box = kit.el(ctx.body, "div", `orbit-notify-stats-figure${wide ? " mod-wide" : ""}`), lead = kit.el(box, "div", "orbit-notify-stats-figure-lead");
  const figureStat = w.stat(lead, { value: prevValue, unit: prevUnit, size: wide ? "l" : "m" });
  figureStat.el.dataset.metric = id;
  const line = kit.el(lead, "div", "orbit-notify-stats-figure-line");
  let deltaEl = cur.change ? w.delta(line, cur.change) : null, prevDeltaKey = deltaKeyOf(cur.change), detailEl = null;
  if (cur.detail) { detailEl = kit.el(line, "span", "orbit-notify-stats-figure-detail", cur.detail); detailEl.title = cur.detail; }
  const syncSpark = scopedChart(ctx, {
    parent: wide ? box : ctx.body,
    slotKey: c => `${c.scope || ""}\u0000${id}`,
    renderKey: c => `${c.scope || ""}\u0000${id}\u0000${wide ? 1 : 0}\u0000${c.color()}`,
    create: (parent, s) => charts.sparkline(parent, s),
    spec: c => ({ values: c.values(id), x: cur.xDays, color: c.color(), seriesLabel: cur.about.label || "", format: plain,
      height: wide ? null : 28, label: t("{name} per day", { name: cur.about.label || c.def.title }) }),
  });
  ctx.onUpdate?.(next => {
    cur = figureSpec(next);
    if (cur.wide !== wide || cur.id !== id) return false;
    if (cur.value !== prevValue || cur.about.unit !== prevUnit) {
      prevValue = cur.value; prevUnit = cur.about.unit;
      figureStat.set({ value: prevValue, unit: prevUnit });
    }
    const nextDeltaKey = deltaKeyOf(cur.change);
    if (nextDeltaKey !== prevDeltaKey) {
      prevDeltaKey = nextDeltaKey;
      if (deltaEl) { deltaEl.remove(); deltaEl = null; }
      if (cur.change) { deltaEl = w.delta(line, cur.change); if (detailEl) line.insertBefore(deltaEl, detailEl); }
    }
    if (cur.detail) {
      if (!detailEl) detailEl = kit.el(line, "span", "orbit-notify-stats-figure-detail", cur.detail);
      else if (detailEl.textContent !== cur.detail) detailEl.textContent = cur.detail;
      detailEl.title = cur.detail;
    } else if (detailEl) { detailEl.remove(); detailEl = null; }
    syncSpark(next);
    return true;
  });
}
// A day the result estimates counts in no figure: its line and its row have no value ("–"), as in the trend.
const valueText = value => (value === null || value === undefined ? "–" : plain(value));
function figureTable(ctx) {
  const id = ctx.def.metric, about = ctx.model.metrics?.[id] || {}, values = ctx.values(id);
  return { columns: [{ id: "day", label: t("Day"), format: day => ctx.date(day, "long"), width: "minmax(0, 1.4fr)" }, { id: "value", label: about.label || ctx.def.title, align: "end", format: valueText }],
    rows: (ctx.stats.days || []).map((item, index) => ({ day: item.day, value: values[index] })), sort: { id: "day", dir: "desc" } };
}

// ---- Score --------------------------------------------------------------------------------------------------------------
// The hero: the scope's score of 100 and its change in points against the period before; each part as a thin meter of its
// points against its weight; four cells wide, the parts also as one tall bar of 100 (what is not scored stays faint); the
// model's one line on what the score measures at the foot.
function score(ctx) {
  const value = scoreOf(ctx.stats, ctx.scope, ctx.series());
  if (!value) { ctx.tile.setEmpty(t("No data")); return; }
  const before = previousScore(ctx.stats, ctx.scope), parts = partsOf(ctx, value), wide = ctx.wide >= 4;
  const box = kit.el(ctx.body, "div", `orbit-notify-stats-score${wide ? " mod-wide" : ""}`);
  const lead = kit.el(box, "div", "orbit-notify-stats-score-lead");
  const scoreStat = w.stat(lead, { value: Math.round(num(value.score)), unit: "/ 100", size: "hero",
    delta: before === null ? undefined : { value: Math.round(num(value.score)) - before, format: "number", good: "up", against: ctx.against() } });
  scoreStat.el.dataset.metric = "score";
  let bar = null;
  if (wide) {
    const scored = sum(parts.map(part => part.points));
    bar = ctx.chart(w.segmentBar(lead, { tall: true, label: ctx.def.title, format: points => fmt(round1(points)), print: "share",
      parts: [...parts.map(part => ({ id: part.id, label: part.label, value: part.points, color: part.color })), { id: "", label: t("Not scored"), value: Math.max(0, 100 - scored), color: "var(--orbit-ui-heat-0)" }] }));
  }
  const list = kit.el(box, "div", "orbit-notify-stats-parts");
  list.setAttribute("role", "list");
  const partRefs = [];
  for (const part of parts) {
    const line = kit.el(list, "div", "orbit-notify-stats-part");
    line.setAttribute("role", "listitem"); line.dataset.metric = part.id;
    w.legend(line, { items: [{ id: part.id, label: part.label, color: part.color, shape: "square" }] }).el.removeAttribute("role");
    const meter = w.meter(line, { value: part.points, max: part.weight || 1, color: part.color, label: `${part.label}: ${Math.round(part.points)} / ${part.weight}` });
    const figures = kit.el(line, "span", "orbit-notify-stats-part-value");
    const strong = kit.el(figures, "strong", "", String(Math.round(part.points)));
    kit.el(figures, "span", "", ` / ${part.weight}`);
    partRefs.push({ id: part.id, weight: part.weight, color: part.color, meter, strong });
  }
  const note = ctx.text("scoreNote");
  let noteEl = note ? kit.el(box, "p", "orbit-notify-stats-note", note) : null;
  ctx.onUpdate?.(next => {
    const nextValue = scoreOf(next.stats, next.scope, next.series()), nextWide = next.wide >= 4;
    if (!nextValue || nextWide !== wide) return false;
    const nextParts = partsOf(next, nextValue);
    if (nextParts.length !== partRefs.length || nextParts.some((p, i) => p.id !== partRefs[i].id || p.weight !== partRefs[i].weight || p.color !== partRefs[i].color)) return false;
    const nextBefore = previousScore(next.stats, next.scope);
    scoreStat.set({ value: Math.round(num(nextValue.score)),
      delta: nextBefore === null ? undefined : { value: Math.round(num(nextValue.score)) - nextBefore, format: "number", good: "up", against: next.against() } });
    if (bar) {
      const scored = sum(nextParts.map(part => part.points));
      bar.set([...nextParts.map(part => ({ id: part.id, label: part.label, value: part.points, color: part.color })), { id: "", label: t("Not scored"), value: Math.max(0, 100 - scored), color: "var(--orbit-ui-heat-0)" }]);
    }
    nextParts.forEach((part, i) => {
      partRefs[i].meter.set(part.points);
      partRefs[i].meter.el.setAttribute("aria-label", `${part.label}: ${Math.round(part.points)} / ${part.weight}`);
      partRefs[i].strong.textContent = String(Math.round(part.points));
    });
    const nextNote = next.text("scoreNote");
    if (nextNote) {
      if (!noteEl) noteEl = kit.el(box, "p", "orbit-notify-stats-note", nextNote);
      else noteEl.textContent = nextNote;
    } else if (noteEl) { noteEl.remove(); noteEl = null; }
    return true;
  });
}
// With a scope: its place among the counted series in the model's words (`rank`; without them, the range), or the model's
// note that it is not counted; without one: the range for a suite with one series, else the model's line on the whole.
function scoreCaption(ctx) {
  const counted = countedSeries(ctx.series());
  if (ctx.scope) {
    const score = num(ctx.stats.scores?.series?.[ctx.scope]?.score);
    if (!counted.some(item => item.id === ctx.scope)) return ctx.text("notCounted");
    const rank = 1 + counted.filter(item => num(ctx.stats.scores?.series?.[item.id]?.score) > score).length;
    return ctx.text("rank", { rank, count: counted.length }) || ctx.range();
  }
  if (ctx.stats.scores?.own) return ctx.range();
  return ctx.text("overall", { count: counted.length });
}
function scoreTable(ctx) {
  const value = scoreOf(ctx.stats, ctx.scope, ctx.series());
  return { columns: [{ id: "label", label: t("Dimension") }, { id: "points", label: t("Points"), format: points => fmt(round1(points), { compact: false }) }, { id: "weight", label: t("Weight") }],
    rows: partsOf(ctx, value).map(part => ({ label: part.label, points: round1(part.points), weight: part.weight })) };
}

// ---- Heatmap ------------------------------------------------------------------------------------------------------------
// Every known day of the result's heat (a day score each) or, for a metric, the range's days. A cell may say what its
// value counts (`basis`: "score", or "pages" for a day before real word counts began); each basis gets its own quartiles
// (stats.js levelsOf) and the chart receives the levels themselves (thresholds 1.5, 2.5, 3.5), so two scales share the
// five steps. The cells are as large as the tile's height allows, up to 18 px, and the grid shows as many whole weeks as
// its width holds (a year at most). Beside it on a wide tile, else above it, the facts: active days of the range, the
// longest and the current run of active days, and the range's busiest day (the highest value). A day is active when its
// heat entry says so (`active`: the whole's flag, or the scope's), whatever metric the cells show; a day whose entry has
// no flag is active when its value is above 0.
function activeOf(ctx, entry, value) {
  const flags = entry?.active;
  if (!flags || typeof flags !== "object") return value > 0;
  return (ctx.scope ? flags.series?.[ctx.scope] : flags.total) === true;
}
function heatValues(ctx, metric) {
  const heat = ctx.stats.heat || [];
  if (metric === "score") {
    return heat.map(item => { const value = num(ctx.scope ? item.series?.[ctx.scope] : item.total); return { day: item.day, value, basis: item.basis === "pages" ? "pages" : "score", active: activeOf(ctx, item, value) }; });
  }
  const entries = new Map(heat.map(item => [item.day, item]));
  return (ctx.stats.days || []).map(item => { const value = num(pick(item, ctx.scope)[metric]); return { day: item.day, value, basis: metric, active: activeOf(ctx, entries.get(item.day), value) }; });
}
// Runs of active days (ascending days; a day the result does not know breaks a run). The current run ends on the last
// day, or the day before while the last (today) has nothing yet.
function runs(days) {
  let longest = 0, run = 0, previous = "";
  for (const item of days) {
    run = item.active ? (previous && addDays(previous, 1) === item.day ? run + 1 : 1) : 0;
    longest = Math.max(longest, run); previous = item.day;
  }
  let current = 0, index = days.length - 1;
  if (index >= 0 && !days[index].active) index--;
  for (; index >= 0 && days[index].active; index--) { current++; if (index > 0 && addDays(days[index - 1].day, 1) !== days[index].day) break; }
  return { longest, current };
}
function heatSpec(ctx) {
  const options = metricChoices(ctx, ctx.def.metrics || ["score"]), metric = chosen(ctx, options);
  const base = sliceMemo(ctx, `heat:${metric}:${language()}`, () => {
    const days = heatValues(ctx, metric);
    const inRange = new Set((ctx.stats.days || []).map(item => item.day)), within = days.filter(item => inRange.has(item.day));
    const label = options.find(option => option.id === metric)?.label || "";
    const comparable = (metric === "score" ? within.filter(item => item.basis === "score") : within).filter(item => ctx.estimated?.(item.day) !== true);
    const best = comparable.reduce((top, item) => (item.value > (top?.value ?? 0) ? item : top), null), { longest, current } = runs(days);
    const daysText = count => plural(count, "{count} day", "{count} days");
    const factItems = [
      { label: t("Active days"), value: `${within.filter(item => item.active).length} / ${inRange.size}`, metric: "active" },
      { label: t("Longest run"), value: daysText(longest), metric: "longest" },
      { label: t("Current run"), value: daysText(current), metric: "current" },
      ...(best ? [{ label: t("Busiest day"), value: ctx.date(best.day, "day"), caption: `${label} ${valueOf(ctx, metric, best.value)}`, metric: "best" }] : []),
    ];
    const groups = new Map();
    for (const item of days) { if (!groups.has(item.basis)) groups.set(item.basis, []); groups.get(item.basis).push(item.value); }
    const limits = new Map([...groups].map(([basis, values]) => [basis, levelsOf(values)])), byDay = new Map(days.map(item => [item.day, item]));
    const metricsOf = new Map((ctx.stats.days || []).map(item => [item.day, pick(item, ctx.scope)]));
    return { metric, label, factItems, byDay, metricsOf, chartDays: days.map(item => ({ day: item.day, value: levelOf(item.value, limits.get(item.basis)) })) };
  });
  return { ...base, side: ctx.width() >= 1180 };
}
function heatmap(ctx) {
  let cur = heatSpec(ctx);
  const { side } = cur;
  let state = { ctx, metric: cur.metric, label: cur.label, byDay: cur.byDay, metricsOf: cur.metricsOf };
  const holder = kit.el(ctx.body, "div", `orbit-notify-stats-heat${side ? " mod-side" : ""}`);
  let factState = factList(holder, cur.factItems), prevFactItems = cur.factItems;
  const tipFn = day => {
    const item = state.byDay.get(day);
    if (!item) return [];
    const rows = [{ label: item.basis === "pages" ? state.ctx.text("heatPages") || t("Pages changed") : item.basis === "score" ? state.ctx.text("heatScore") || state.ctx.text("score") : state.label, value: valueOf(state.ctx, state.metric, item.value) }];
    const metrics = state.metricsOf.get(day);
    if (metrics) for (const id of (state.ctx.def.metrics || []).filter(entry => entry !== "score" && entry !== state.metric)) rows.push({ label: state.ctx.model.metrics?.[id]?.label || id, value: plain(num(metrics[id])) });
    return rows;
  };
  const syncHeat = scopedChart(ctx, {
    parent: holder,
    slotKey: c => `${c.scope || ""}\u0000${cur.metric}`,
    renderKey: c => `${c.scope || ""}\u0000${cur.metric}\u0000${c.day || ""}\u0000${c.scope ? c.color() : ""}`,
    create: (parent, s) => charts.calendarHeatmap(parent, s),
    spec: c => ({ days: cur.chartDays, thresholds: [1.5, 2.5, 3.5], end: c.stats.range?.to, weeks: "fill", cell: 18,
      color: c.scope ? c.color() : undefined, selected: c.day || undefined, onPick: day => state.ctx.setDay(day), label: c.def.title, tip: tipFn }),
  });
  ctx.onUpdate?.(next => {
    cur = heatSpec(next);
    if (cur.side !== side) return false;
    if (cur.factItems !== prevFactItems) {
      factState = syncFacts(holder, factState, cur.factItems);
      prevFactItems = cur.factItems;
    }
    state = { ctx: next, metric: cur.metric, label: cur.label, byDay: cur.byDay, metricsOf: cur.metricsOf };
    syncHeat(next);
    return true;
  });
}
// The cell's measure; a metric other than the score is known for the range's days only, and the caption says so.
function heatCaption(ctx) {
  if (ctx.filling()?.total > 0) return t("Filling in day {done} of {total}…", { done: Math.min(ctx.filling().done, ctx.filling().total), total: ctx.filling().total });
  const options = metricChoices(ctx, ctx.def.metrics || ["score"]), metric = chosen(ctx, options), label = options.find(option => option.id === metric)?.label || "";
  return metric === "score" ? label : `${label} · ${ctx.range()}`;
}
function heatTable(ctx) {
  const options = metricChoices(ctx, ctx.def.metrics || ["score"]), metric = chosen(ctx, options);
  return { columns: [{ id: "day", label: t("Day"), format: day => ctx.date(day, "long"), width: "minmax(0, 1.4fr)" }, { id: "value", label: options.find(option => option.id === metric)?.label || "" }],
    rows: heatValues(ctx, metric).map(item => ({ day: item.day, value: item.value })), sort: { id: "day", dir: "desc" } };
}

// ---- Trend --------------------------------------------------------------------------------------------------------------
// Lines over the range: the score (seven days rolling) or a metric. Without a scope one line per series that has any
// value (the model's series, with their keys and icons), or the total when the model lists none; with a scope, its line
// and the counted series' mean, dashed in the muted ink. A day before the first day the result scores (its
// `coverage.counted.from`, when it names one) has no score: the score's line starts on that day.
function scoredFrom(ctx) { const from = ctx.stats.coverage?.counted?.from || ctx.stats.coverage?.from; return typeof from === "string" ? from : ""; }
function firstScored(ctx, metric) {
  const from = metric === "score" ? scoredFrom(ctx) : "", days = ctx.stats.days || [];
  if (!from) return 0;
  const index = days.findIndex(item => item.day >= from);
  return index < 0 ? days.length : index;
}
// A metric day by day; a day the result estimates has no value (null), as in a figure's line.
function trendValues(ctx, metric, id) {
  const days = ctx.stats.days || [], estimated = day => ctx.estimated?.(day) === true;
  if (metric === "score") { const rolling = ctx.stats.scores?.rolling; return (id === null ? rolling?.total : rolling?.series?.[id]) || days.map(() => 0); }
  return days.map(item => (estimated(item.day) ? null : num(pick(item, id)[metric])));
}
function meanLine(ctx, metric) {
  if (metric === "score") return ctx.stats.scores?.rolling?.total || null;
  const counted = countedSeries(ctx.series());
  if (!counted.length) return null;
  return (ctx.stats.days || []).map(item => (ctx.estimated?.(item.day) === true ? null : sum(counted.map(series => item.series?.[series.id]?.[metric])) / counted.length));
}
function trendBase(ctx, metric) {
  return sliceMemo(ctx, `trend:${metric}:${language()}`, () => {
    const lang = language();
    const { skip, days, x } = statsMemo(ctx.stats, `trend-x:${metric}:${lang}`, () => {
      const s = firstScored(ctx, metric), list = (ctx.stats.days || []).slice(s);
      return { skip: s, days: list, x: list.map(item => ctx.date(item.day, "short")) };
    });
    const cut = list => list.slice(skip);
    let rawSeries;
    if (ctx.scope) {
      const entry = ctx.entry(ctx.scope);
      rawSeries = [{ id: ctx.scope, label: entry?.label || ctx.scope, color: ctx.color(), values: cut(trendValues(ctx, metric, ctx.scope)) }];
      const meanValues = statsMemo(ctx.stats, `trend-mean:${metric}:${skip}`, () => {
        const mean = meanLine(ctx, metric);
        return mean ? cut(mean).map(round1) : null;
      });
      if (meanValues) rawSeries.push({ id: "", label: ctx.text("average") || t("Average"), color: "var(--orbit-ui-data-muted)", values: meanValues, dashed: true });
    } else {
      rawSeries = ctx.series().map(item => ({ id: item.id, label: item.label, color: item.color, iconFn: item.icon, values: cut(trendValues(ctx, metric, item.id)) })).filter(item => item.values.some(value => value > 0));
      if (!rawSeries.length) rawSeries = [{ id: "", label: ctx.text("total") || t("Total"), color: "var(--orbit-ui-data-accent)", values: cut(trendValues(ctx, metric, null)) }];
    }
    return { skip, days, x, rawSeries, area: rawSeries.length === 1, legend: rawSeries.length >= 2 };
  });
}
function materializeTrendSeries(base, doc) {
  return base.rawSeries.map(item => (item.iconFn ? { id: item.id, label: item.label, color: item.color, icon: made(item.iconFn, doc), values: item.values, dashed: item.dashed } : item));
}
function trendSpec(ctx, cache = null, liveRef = null) {
  const options = metricChoices(ctx, ctx.def.metrics), metric = chosen(ctx, options), doc = docOf(ctx.body);
  const base = trendBase(ctx, metric);
  let series;
  if (cache && cache.base === base) {
    series = cache.series;
  } else {
    series = materializeTrendSeries(base, doc);
    if (cache) { cache.base = base; cache.series = series; }
  }
  const focused = ctx.dayIndex() - base.skip, target = () => (liveRef ? liveRef.ctx : ctx);
  return { x: base.x, series, area: base.area, legend: base.legend,
    selected: ctx.dayIndex() >= 0 && focused >= 0 ? focused : undefined, onPick: index => target().setDay(base.days[index]?.day || null), tipTitle: index => target().date(base.days[index]?.day, "long"),
    format: value => valueOf(target(), metric, value), label: ctx.def.title };
}
function trend(ctx) {
  const cache = { base: null, series: null }, liveRef = { ctx };
  const metricOf = c => chosen(c, metricChoices(c, c.def.metrics));
  const syncTrend = scopedChart(ctx, {
    slotKey: c => `${c.scope || ""}\u0000${metricOf(c)}`,
    renderKey: c => `${c.scope || ""}\u0000${metricOf(c)}\u0000${c.day || ""}\u0000${c.scope ? c.color() : ""}`,
    create: (parent, s) => charts.lineChart(parent, s),
    spec: c => trendSpec(c, cache, liveRef),
  });
  ctx.onUpdate?.(next => { liveRef.ctx = next; syncTrend(next); return true; });
}
function trendCaption(ctx) {
  const options = metricChoices(ctx, ctx.def.metrics), metric = chosen(ctx, options), name = options.find(option => option.id === metric)?.label || "";
  return metric === "score" ? t("{name}, 7 days rolling", { name }) : name;
}
function trendTable(ctx) {
  const options = metricChoices(ctx, ctx.def.metrics), metric = chosen(ctx, options), skip = firstScored(ctx, metric), days = (ctx.stats.days || []).slice(skip);
  const lines = ctx.scope ? [{ id: ctx.scope, label: ctx.entry(ctx.scope)?.label || ctx.scope }] : ctx.series().map(item => ({ id: item.id, label: item.label }));
  const list = lines.length ? lines : [{ id: null, label: ctx.text("total") || t("Total") }];
  const values = list.map(line => trendValues(ctx, metric, line.id).slice(skip));
  return { columns: [{ id: "day", label: t("Day"), format: day => ctx.date(day, "long"), width: "minmax(0, 1.4fr)" }, ...list.map((line, index) => ({ id: `s${index}`, label: line.label, align: "end", format: valueText }))],
    rows: days.map((item, row) => Object.fromEntries([["day", item.day], ...values.map((list, index) => [`s${index}`, list[row] === null || list[row] === undefined ? null : num(list[row])])])), sort: { id: "day", dir: "desc" } };
}

// ---- Folders ------------------------------------------------------------------------------------------------------------
// The scope's folders by words added, as many as fit: each row its path and the words, and under it a thin bar split by
// the model's sources (the same colours as the sources tile), as long as its share of the busiest folder. A row opens
// the folder in the file explorer when the host can.
function folderRows(ctx) {
  return sliceMemo(ctx, `folders:${language()}`, () => {
    const list = (ctx.scope ? ctx.stats.folders?.series?.[ctx.scope] : ctx.stats.folders?.total) || [], sources = ctx.model.sources || [];
    return list.map(item => {
      const parts = sources.map(source => ({ id: source.id, label: source.label, value: num(item[source.words]), color: source.color }));
      return { item, parts, total: sum(parts.map(part => part.value)) };
    }).sort((a, b) => b.total - a.total || num(b.item.pages) - num(a.item.pages) || String(a.item.path).localeCompare(String(b.item.path)));
  });
}
const folderName = (ctx, path) => (path ? String(path) : ctx.text("root") || t("Vault root"));
function folders(ctx) {
  const rows = folderRows(ctx);
  if (!rows.length) { ctx.tile.setEmpty(t("No data")); return; }
  let live = ctx, prevStats = ctx.stats, prevScope = ctx.scope, prevHeight = ctx.height();
  const opens = ctx.canOpen(), sources = ctx.model.sources || [];
  const list = kit.rows(ctx.body, { cols: "minmax(0, 1fr) auto" });
  list.classList.add("mod-compact", "orbit-notify-stats-bars");
  const key = sources.length > 1 ? w.legend(ctx.body, { items: sources.map(source => ({ id: source.id, label: source.label, color: source.color, shape: "square" })) }).el : null;
  key?.classList.add("orbit-notify-stats-legend");
  const pool = [];
  function syncSlot(slot, row, top) {
    const path = String(row.item.path || "");
    slot.path = path;
    if (opens && path) { slot.line.tabIndex = 0; slot.line.classList.add("is-action"); }
    else { slot.line.removeAttribute("tabindex"); slot.line.classList.remove("is-action"); }
    slot.line.dataset.path = path;
    slot.line.title = `${folderName(live, path)}\n${row.parts.filter(part => part.value).map(part => `${part.label} ${fastPlain(part.value)}`).join(" · ") || plural(num(row.item.pages), "{count} page", "{count} pages")}`;
    const cut = path.lastIndexOf("/");
    if (cut > 0) {
      if (!slot.prefixEl) {
        slot.prefixEl = docOf(slot.nameCell).createElement("span");
        slot.prefixEl.className = "orbit-notify-stats-path";
        slot.nameCell.insertBefore(slot.prefixEl, slot.leafEl);
      }
      slot.prefixEl.textContent = path.slice(0, cut + 1);
      slot.leafEl.textContent = path.slice(cut + 1);
    } else {
      if (slot.prefixEl) { slot.prefixEl.remove(); slot.prefixEl = null; }
      slot.leafEl.textContent = folderName(live, path);
    }
    slot.countCell.textContent = row.total ? fmt(row.total) : plural(num(row.item.pages), "{count} page", "{count} pages");
    if (row.total > 0) {
      const label = folderName(live, path);
      if (slot.bar) {
        slot.bar.el.setAttribute("aria-label", label);
        slot.bar.set(row.parts);
      } else {
        slot.bar = live.chart(w.segmentBar(slot.detailCell, { parts: row.parts, focusable: false, label }));
      }
      slot.bar.el.style.width = `${Math.max(2, (row.total / top) * 100)}%`;
    } else if (slot.bar) {
      slot.bar.destroy();
      slot.bar.el.remove();
      slot.bar = null;
    }
  }
  function ensureSlot(index, row, top) {
    let slot = pool[index];
    if (!slot) {
      const slotRef = { path: "", line: null, nameCell: null, prefixEl: null, leafEl: null, countCell: null, detailCell: null, bar: null };
      slotRef.line = kit.row(list, opens ? { onOpen: () => { if (slotRef.path) live.openFolder(slotRef.path); } } : {});
      slotRef.nameCell = kit.cell(slotRef.line, "mod-title");
      slotRef.leafEl = kit.el(slotRef.nameCell, "span", "");
      slotRef.countCell = kit.cell(slotRef.line, "mod-num");
      slotRef.detailCell = kit.cell(slotRef.line, "mod-detail");
      slot = slotRef;
      pool.push(slot);
    }
    syncSlot(slot, row, top);
  }
  function renderRows(targetRows, height) {
    const top = Math.max(1, targetRows[0]?.total || 0);
    // Measure row 0 first so we only build the visible `fit` rows instead of all folders.
    ensureSlot(0, targetRows[0], top);
    const rowHeight = pool[0]?.line.offsetHeight || 34;
    const fit = Math.max(3, Math.floor((height - (key ? key.offsetHeight + 8 : 0) + 2) / rowHeight));
    const count = Math.min(targetRows.length, fit);
    for (let i = 1; i < count; i++) ensureSlot(i, targetRows[i], top);
    for (const removed of pool.splice(count)) { removed.bar?.destroy(); removed.line.remove(); }
  }
  renderRows(rows, prevHeight);
  ctx.onUpdate?.(next => {
    const nextHeight = next.height();
    if (next.stats === prevStats && next.scope === prevScope && nextHeight === prevHeight) return true;
    if (next.canOpen() !== opens) return false;
    const nextRows = folderRows(next);
    if (!nextRows.length) return false;
    live = next; prevStats = next.stats; prevScope = next.scope; prevHeight = nextHeight;
    renderRows(nextRows, nextHeight);
    return true;
  });
}
function folderTable(ctx) {
  const sources = ctx.model.sources || [];
  return { columns: [{ id: "path", label: t("Folder"), width: "minmax(0, 2fr)" }, { id: "pages", label: ctx.model.metrics?.pages?.label || t("Pages changed") }, ...sources.map(source => ({ id: source.id, label: source.label }))],
    rows: folderRows(ctx).map(row => ({ path: folderName(ctx, row.item.path), pages: num(row.item.pages), ...Object.fromEntries(row.parts.map(part => [part.id, part.value])) })) };
}

// ---- Keywords, hours ----------------------------------------------------------------------------------------------------
function keywordList(ctx) {
  const source = ctx.day ? ctx.stats.keywords?.days?.[ctx.day] : ctx.stats.keywords;
  return ((ctx.scope ? source?.series?.[ctx.scope] : source?.total) || []).filter(entry => Array.isArray(entry) && entry[1] > 0);
}
function keywords(ctx) {
  let curList = keywordList(ctx);
  const wide4 = ctx.wide >= 4;
  if (!curList.length) { ctx.tile.setEmpty(ctx.day ? t("No words on this day.") : t("No data")); return; }
  const syncCloud = scopedChart(ctx, {
    slotKey: c => (c.day ? "__day__" : `${c.scope || ""}`),
    renderKey: c => `${c.scope || ""}\u0000${c.day || ""}\u0000${c.color()}\u0000${wide4 ? 1 : 0}`,
    create: (parent, s) => charts.wordCloud(parent, s),
    spec: c => ({ words: curList.map(([text, value]) => ({ text, value })), color: c.color(), max: 60, minSize: wide4 ? 13 : 12, maxSize: wide4 ? 38 : 30, label: c.def.title }),
  });
  ctx.onUpdate?.(next => {
    curList = keywordList(next);
    if (!curList.length || (next.wide >= 4) !== wide4) return false;
    syncCloud(next);
    return true;
  });
}
const keywordCaption = ctx => (ctx.day ? ctx.date(ctx.day, "day") : ctx.range());
const keywordTable = ctx => ({ columns: [{ id: "text", label: t("Word"), width: "minmax(0, 2fr)" }, { id: "value", label: t("Pages written on") }], rows: keywordList(ctx).map(([text, value]) => ({ text, value })), sort: { id: "value", dir: "desc" } });

function hourMatrix(ctx) { return (ctx.scope ? ctx.stats.hours?.series?.[ctx.scope] : ctx.stats.hours?.total) || []; }
const hasAnyHour = matrix => matrix.some(row => Array.isArray(row) && row.some(value => value > 0));
// Monday first, as the result's hours are.
const WEEKDAY_DATES = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(2024, 0, 1 + i, 12));
const WEEKDAY_FORMATTERS = new Map();
const WEEKDAY_NAMES = new Map();
function weekdayName(index) {
  const lang = language(), key = `${lang}:${index}`;
  let name = WEEKDAY_NAMES.get(key);
  if (name === undefined) {
    let formatter = WEEKDAY_FORMATTERS.get(lang);
    if (!formatter) { formatter = new Intl.DateTimeFormat(lang, { weekday: "short" }); WEEKDAY_FORMATTERS.set(lang, formatter); }
    name = formatter.format(WEEKDAY_DATES[index] || new Date(2024, 0, 1 + index, 12));
    if (WEEKDAY_NAMES.size >= 128) WEEKDAY_NAMES.clear();
    WEEKDAY_NAMES.set(key, name);
  }
  return name;
}
function hours(ctx) {
  let curMatrix = hourMatrix(ctx);
  if (!hasAnyHour(curMatrix)) { ctx.tile.setEmpty(t("No data")); return; }
  const syncHours = scopedChart(ctx, {
    slotKey: c => `${c.scope || ""}`,
    renderKey: c => `${c.scope || ""}\u0000${c.color()}`,
    create: (parent, s) => charts.punchCard(parent, s),
    spec: c => ({ matrix: curMatrix, color: c.color(), labels: { hours: hour => String(hour) }, format: plain, label: c.def.title }),
  });
  ctx.onUpdate?.(next => {
    curMatrix = hourMatrix(next);
    if (!hasAnyHour(curMatrix)) return false;
    syncHours(next);
    return true;
  });
}
function hoursCaption(ctx) {
  const matrix = hourMatrix(ctx);
  let best = null;
  matrix.forEach((row, day) => (row || []).forEach((value, hour) => { if (value > (best?.value || 0)) best = { day, hour, value }; }));
  return best ? t("Most often {weekday} {hour}:00", { weekday: weekdayName(best.day), hour: best.hour }) : "";
}
function hoursTable(ctx) {
  const rows = [];
  hourMatrix(ctx).forEach((row, day) => (row || []).forEach((value, hour) => { if (value > 0) rows.push({ weekday: day + 1, hour, value }); }));
  return { columns: [{ id: "weekday", label: t("Weekday"), align: "start", format: day => weekdayName(day - 1) }, { id: "hour", label: t("Hour"), align: "start", format: hour => `${String(hour).padStart(2, "0")}:00` }, { id: "value", label: t("Times") }],
    rows, sort: { id: "value", dir: "desc" } };
}

// ---- Sources ------------------------------------------------------------------------------------------------------------
// The model's kinds of writing as stacked columns per day, the legend with the period's totals; the caption gives the first
// kind's share of all words. An action shows the model's rule of where a change came from.
function sourceSeries(ctx) {
  const totals = ctx.metrics();
  return (ctx.model.sources || []).map(source => ({ id: source.id, label: source.label, color: source.color, values: ctx.values(source.words), value: fmt(num(totals[source.words])) }));
}
function sourcesSpec(ctx, liveRef = null) {
  const lang = language();
  const base = sliceMemo(ctx, `sources:${lang}`, () => {
    const days = ctx.stats.days || [], series = sourceSeries(ctx);
    const x = statsMemo(ctx.stats, `short-x:${lang}`, () => days.map(item => ctx.date(item.day, "short")));
    return { days, x, series };
  });
  const target = () => (liveRef ? liveRef.ctx : ctx);
  return { x: base.x, series: base.series, stacked: true, legend: true, selected: ctx.dayIndex() >= 0 ? ctx.dayIndex() : undefined,
    onPick: index => target().setDay(base.days[index]?.day || null), tipTitle: index => target().date(base.days[index]?.day, "long"), format: plain, label: ctx.def.title };
}
function sources(ctx) {
  const liveRef = { ctx };
  const syncSources = scopedChart(ctx, {
    slotKey: c => `${c.scope || ""}`,
    renderKey: c => `${c.scope || ""}\u0000${c.day || ""}`,
    create: (parent, s) => charts.columnChart(parent, s),
    spec: c => sourcesSpec(c, liveRef),
  });
  ctx.onUpdate?.(next => { liveRef.ctx = next; syncSources(next); return true; });
}
function sourcesCaption(ctx) {
  const list = ctx.model.sources || [], totals = ctx.metrics(), all = sum(list.map(source => totals[source.words]));
  return list.length && all > 0 ? `${list[0].label} ${w.formatPercent(num(totals[list[0].words]) / all)}` : "";
}
function sourcesTable(ctx) {
  const list = ctx.model.sources || [];
  return { columns: [{ id: "day", label: t("Day"), format: day => ctx.date(day, "long"), width: "minmax(0, 1.4fr)" }, ...list.map(source => ({ id: source.id, label: source.label })), { id: "total", label: t("Total") }],
    rows: (ctx.stats.days || []).map(item => { const metrics = pick(item, ctx.scope), row = { day: item.day }; for (const source of list) row[source.id] = num(metrics[source.words]); row.total = sum(list.map(source => row[source.id])); return row; }),
    sort: { id: "day", dir: "desc" } };
}
// A tile's rule in a popover: the model's text `<name>` (one paragraph per line) under its title `<name>Title`.
function showRule(ctx, anchor, name) {
  const rule = ctx.text(name);
  if (!rule) return;
  kit.popover(anchor, panel => {
    const section = kit.popSection(panel, ctx.text(`${name}Title`) || ctx.def.title);
    const box = kit.el(section, "div", "orbit-notify-stats-rule");
    for (const paragraph of String(rule).split(/\n+/).filter(Boolean)) kit.el(box, "p", "", paragraph);
  }, { placement: "bottom-end", width: 380 });
}

// ---- Overview -----------------------------------------------------------------------------------------------------------
// The whole now: the model's small figures, the tasks by status as one tall bar with the completion rate, the model's
// notes and an optional line the model names (its text `release`, with the result's `project.release`); four cells wide,
// the tasks take the right half.
function overviewFacts(ctx) {
  return (ctx.model.overview || []).map(item => {
    let value;
    try { value = item.value(ctx.stats); } catch { value = null; }
    const known = value !== null && value !== undefined && value !== "";
    return { label: item.label, value: known ? (typeof value === "number" ? (item.format ? item.format(value) : value) : String(value)) : "–", metric: item.id, title: known ? String(value) : "" };
  });
}
function overview(ctx) {
  const project = ctx.stats.project || {}, tasks = project.tasks || {}, wide4 = ctx.wide >= 4;
  let prevStats = ctx.stats;
  const box = kit.el(ctx.body, "div", `orbit-notify-stats-overview${wide4 ? " mod-wide" : ""}`);
  let factState = factList(box, overviewFacts(ctx));
  const block = kit.el(box, "div", "orbit-notify-stats-tasks");
  const head = kit.el(block, "div", "orbit-notify-stats-tasks-head");
  const titleEl = kit.el(head, "span", "orbit-notify-stats-tasks-title", ctx.text("tasks") || t("Tasks"));
  const statuses = (ctx.model.statuses || []).map(status => ({ ...status, value: num(tasks.byStatus?.[status.id]) })).filter(status => status.value > 0);
  const hasTasks = Boolean(num(tasks.total) > 0 && statuses.length);
  let countEl = null, rateEl = null, bar = null, leg = null, overdueEl = null;
  if (hasTasks) {
    countEl = kit.el(head, "span", "orbit-notify-stats-tasks-count", plain(num(tasks.total)));
    kit.el(head, "span", "orbit-ui-spacer");
    rateEl = kit.el(head, "span", "orbit-notify-stats-tasks-rate", t("{rate} done", { rate: w.formatPercent(num(tasks.rate)) }));
    bar = ctx.chart(w.segmentBar(block, { tall: true, parts: statuses.map(status => ({ id: status.id, label: status.label, value: status.value, color: status.color })), print: "value", format: plain, label: ctx.text("tasks") || t("Tasks") }));
    leg = w.legend(block, { items: statuses.map(status => ({ id: status.id, label: status.label, color: status.color, value: plain(status.value) })) });
    if (num(tasks.overdue) > 0) overdueEl = kit.el(block, "p", "orbit-notify-stats-line is-late", t("{count} overdue", { count: plain(num(tasks.overdue)) }));
  } else kit.el(block, "p", "orbit-notify-stats-line", t("No tasks yet."));
  const notes = ctx.model.overviewNotes?.(ctx.stats) || [], release = ctx.text("release"), hasRelease = Boolean(project.release?.title && release);
  const noteEls = notes.map(line => kit.el(box, "p", "orbit-notify-stats-line orbit-notify-stats-note-line", line));
  if (hasRelease) {
    const at = Date.parse(project.release.at || ""), line = kit.el(box, "p", "orbit-notify-stats-line orbit-notify-stats-release");
    kit.el(line, "span", "orbit-notify-stats-release-label", release);
    kit.el(line, "span", "orbit-notify-stats-release-title", project.release.title);
    if (Number.isFinite(at)) kit.el(line, "span", "", kit.relativeTime(at));
  }
  ctx.onUpdate?.(next => {
    if ((next.wide >= 4) !== wide4) return false;
    if (next.stats === prevStats) return true;
    const nextProject = next.stats.project || {}, nextTasks = nextProject.tasks || {};
    const nextStatuses = (next.model.statuses || []).map(status => ({ ...status, value: num(nextTasks.byStatus?.[status.id]) })).filter(status => status.value > 0);
    const nextHasTasks = Boolean(num(nextTasks.total) > 0 && nextStatuses.length), nextNotes = next.model.overviewNotes?.(next.stats) || [];
    const nextRelease = next.text("release"), nextHasRelease = Boolean(nextProject.release?.title && nextRelease);
    if (nextHasTasks !== hasTasks || nextNotes.length !== noteEls.length || nextHasRelease || hasRelease || Boolean(num(nextTasks.overdue) > 0) !== Boolean(overdueEl)) return false;
    prevStats = next.stats;
    factState = syncFacts(box, factState, overviewFacts(next));
    titleEl.textContent = next.text("tasks") || t("Tasks");
    if (hasTasks) {
      countEl.textContent = plain(num(nextTasks.total));
      rateEl.textContent = t("{rate} done", { rate: w.formatPercent(num(nextTasks.rate)) });
      bar.set(nextStatuses.map(status => ({ id: status.id, label: status.label, value: status.value, color: status.color })));
      leg.set(nextStatuses.map(status => ({ id: status.id, label: status.label, color: status.color, value: plain(status.value) })));
      if (overdueEl) overdueEl.textContent = t("{count} overdue", { count: plain(num(nextTasks.overdue)) });
    }
    nextNotes.forEach((line, i) => { noteEls[i].textContent = line; });
    return true;
  });
}

// ---- Breakdown ----------------------------------------------------------------------------------------------------------
// The open formula. One sentence of how a part scores, built from the score table; then, for a scope (or a suite with one
// series), each part with its weight, what it counts (the table's terms in the model's names), its weekly reference and
// daily cap, this period's amount (with what the caps let count), the weekly rate and the points; without a scope, the
// points of every series by part with the total, the counted series first.
function formulaText(ctx) {
  const table = ctx.stats.scores?.table || {};
  return table.curve === "linear" ? t("Each part scores its weight × (amount per week ÷ weekly reference), at most its weight; a day counts up to its daily cap. The score adds the parts up, from 0 to 100.")
    : t("Each part scores its weight × √(amount per week ÷ weekly reference), at most its weight: half its weight at a quarter of the reference. A day counts up to its daily cap. The score adds the parts up, from 0 to 100.");
}
function termsText(ctx, dimension) {
  return (dimension.terms || []).map(([metric, weight]) => { const name = ctx.model.metrics?.[metric]?.label || metric; return Number(weight) === 1 ? name : `${name} × ${weight}`; }).join(language() === "en" ? ", " : "、");
}
function breakdownRows(ctx) {
  const value = scoreOf(ctx.stats, ctx.scope, ctx.series());
  return partsOf(ctx, value).map(part => ({ id: part.id, label: part.label, color: part.color, weight: part.weight, counts: termsText(ctx, part.dimension), reference: num(part.dimension.reference),
    cap: Number.isFinite(part.dimension.dailyCap) ? part.dimension.dailyCap : null, raw: num(part.found.raw), quantity: num(part.found.quantity), rate: num(part.found.rate), points: round1(part.points) }));
}
const small = value => (Math.abs(num(value)) < 100 ? fmt(round1(value), { compact: false }) : fmt(Math.round(num(value))));
// An amount the daily caps cut, with what counted; in full digits when the short forms would read the same.
function cappedText(raw, counted) {
  const short = [small(raw), small(counted)], full = short[0] === short[1] ? [raw, counted].map(value => fmt(Math.round(num(value)), { compact: false })) : short;
  return t("{raw} ({counted} counted)", { raw: full[0], counted: full[1] });
}
// The columns a table can show in `width` px, each at least its `min`, with the row's padding (16 px) and gaps (8 px):
// columns with a `drop` rank give way, the lowest rank first, until the rest fit.
function fitColumns(columns, width) {
  const need = list => list.reduce((total, column) => total + column.min, 0) + 8 * (list.length - 1) + 16;
  let shown = columns;
  for (const column of columns.filter(item => item.drop).sort((a, b) => a.drop - b.drop)) {
    if (need(shown) <= width) break;
    shown = shown.filter(item => item !== column);
  }
  return shown;
}
function matrixRows(ctx, parts) {
  const scores = ctx.stats.scores?.series || {};
  return ctx.series().map(item => {
    const score = scores[item.id], row = { id: item.id, label: item.label, color: item.color, counted: Boolean(item.counted), total: num(score?.score) };
    for (const part of parts) row[part.id] = round1(num((score?.dimensions || []).find(entry => entry.id === part.id)?.points));
    return row;
  });
}
function breakdown(ctx) {
  let live = ctx, activeMatrix = !ctx.scope && !ctx.stats.scores?.own && (ctx.series().length > 0);
  const width = ctx.width(), initLang = language();
  let prevFormula = formulaText(ctx);
  const formulaEl = kit.el(ctx.body, "p", "orbit-notify-stats-formula", prevFormula);
  let matrixState = null, scopeState = null;

  function buildScopeState(target) {
    const doc = docOf(target.body), titled = text => { const span = doc.createElement("span"); span.textContent = text; span.title = text; return span; };
    const capText = cap => (cap === null ? "–" : small(cap));
    // In a narrow tile "what counts" gives way first, then the weekly reference and the daily cap, then the weekly rate and
    // the weight; a row's tooltip holds what its line leaves out. The part, this period's amount and the points always show.
    const all = [
      { id: "label", label: t("Dimension"), width: "minmax(72px, 0.9fr)", min: 72, format: (label, row) => keyed(live, label, row.color) },
      { id: "weight", label: t("Weight"), width: "52px", min: 52, drop: 5, tip: row => String(row.weight) },
      { id: "counts", label: t("What counts"), width: "minmax(0, 1.9fr)", min: 120, drop: 1, format: titled, tip: row => row.counts },
      { id: "reference", label: t("Weekly reference"), width: "minmax(56px, 0.8fr)", min: 56, drop: 2, format: small, tip: row => small(row.reference) },
      { id: "cap", label: t("Daily cap"), width: "minmax(52px, 0.7fr)", min: 52, drop: 3, align: "end", format: capText, tip: row => capText(row.cap) },
      { id: "quantity", label: t("This period (counted)"), width: "minmax(84px, 1.9fr)", min: 84, format: (quantity, row) => titled(row.raw > quantity + 0.5 ? cappedText(row.raw, quantity) : small(quantity)) },
      { id: "rate", label: t("Per week"), width: "minmax(52px, 0.7fr)", min: 52, drop: 4, format: small, tip: row => small(row.rate) },
      { id: "points", label: t("Points"), width: "minmax(62px, 0.8fr)", min: 62, format: (points, row) => `${fmt(points, { compact: false })} / ${row.weight}` },
    ];
    const columns = fitColumns(all, width), left = all.filter(column => !columns.includes(column));
    const rows = sliceMemo(target, `breakdown:${initLang}`, () => breakdownRows(target));
    const table = w.dataTable(ctx.body, { sticky: false, rows, columns,
      decorate: left.length ? (node, row) => { node.title = left.map(column => `${column.label}: ${column.tip(row)}`).join("\n"); } : undefined });
    return { table, stats: target.stats, scope: target.scope };
  }

  function buildMatrixState(target) {
    const parts = partsOf(target, null), rows = matrixRows(target, parts);
    // A part's column takes what the name and the total leave, between 36 and 44 px, so a narrow tile still shows the total.
    const each = Math.max(36, Math.min(44, Math.floor((width - 16 - 8 * (parts.length + 1) - 72 - 44) / Math.max(1, parts.length))));
    const table = w.dataTable(ctx.body, { sticky: true, rows, sort: { id: "total", dir: "desc" }, onRow: row => live.setScope(row.id || null),
      decorate: (node, row) => { node.dataset.series = row.id; node.classList.toggle("is-muted", !row.counted); },
      columns: [{ id: "label", label: target.text("seriesName") || t("Name"), width: "minmax(72px, 1.6fr)", format: (label, row) => keyed(live, label, row.color) },
        ...parts.map(part => ({ id: part.id, label: `${part.label} ${part.weight}`, width: `minmax(${each}px, 1fr)`, format: points => fmt(points, { compact: false }) })),
        { id: "total", label: target.text("score") || t("Total"), width: "minmax(44px, 0.9fr)" }] });
    return { table, parts, stats: target.stats };
  }

  if (activeMatrix) matrixState = buildMatrixState(ctx);
  else scopeState = buildScopeState(ctx);

  ctx.onUpdate?.(next => {
    if (next.width() !== width || language() !== initLang) return false;
    live = next;
    const nextFormula = formulaText(next);
    if (nextFormula !== prevFormula) { prevFormula = nextFormula; formulaEl.textContent = nextFormula; }
    const nextMatrix = !next.scope && !next.stats.scores?.own && (next.series().length > 0);
    if (nextMatrix) {
      const nextParts = partsOf(next, null);
      if (matrixState) {
        if (nextParts.length !== matrixState.parts.length || nextParts.some((p, i) => p.id !== matrixState.parts[i].id || p.weight !== matrixState.parts[i].weight)) return false;
        if (!activeMatrix) { scopeState?.table.el.remove(); ctx.body.appendChild(matrixState.table.el); activeMatrix = true; }
        if (matrixState.stats !== next.stats) { matrixState.stats = next.stats; matrixState.table.set(matrixRows(next, nextParts)); }
      } else {
        scopeState?.table.el.remove();
        matrixState = buildMatrixState(next);
        activeMatrix = true;
      }
      return true;
    }
    if (scopeState) {
      if (activeMatrix) { matrixState?.table.el.remove(); ctx.body.appendChild(scopeState.table.el); activeMatrix = false; }
      if (scopeState.stats !== next.stats || scopeState.scope !== next.scope) {
        scopeState.stats = next.stats;
        scopeState.scope = next.scope;
        scopeState.table.set(sliceMemo(next, `breakdown:${initLang}`, () => breakdownRows(next)));
      }
    } else {
      matrixState?.table.el.remove();
      scopeState = buildScopeState(next);
      activeMatrix = false;
    }
    return true;
  });
}
function keyed(ctx, label, color) {
  const span = docOf(ctx.body).createElement("span");
  span.className = "orbit-notify-stats-keyed";
  const key = kit.el(span, "span", "orbit-ui-legend-key");
  key.dataset.shape = "square"; key.style.setProperty("--orbit-ui-key", color);
  kit.el(span, "span", "", label);
  return span;
}

// ---- Daily table --------------------------------------------------------------------------------------------------------
// The range's days, newest first: the score of the day and the model's columns, as many as the width holds (the CSV has
// them all). The focused day is marked, a row focuses its day, a day the result calls estimated wears "≈", and a day
// before the first scored day has no score ("–", empty in the CSV).
function dailyColumns(ctx) {
  return (ctx.def.metrics || []).map(id => (id === "score" ? { id, label: ctx.text("score"), format: value => (Number.isFinite(value) ? fastPlain(value) : "–") }
    : { id, label: ctx.model.metrics?.[id]?.short || ctx.model.metrics?.[id]?.label || id, format: fastPlain }));
}
function dailyRows(ctx) {
  return sliceMemo(ctx, `daily:${(ctx.def.metrics || []).join(",")}`, () => {
    const days = ctx.stats.days || [], dailyScores = ctx.scope ? ctx.stats.scores?.daily?.series?.[ctx.scope] : ctx.stats.scores?.daily?.total, from = scoredFrom(ctx);
    return days.map((item, index) => {
      const metrics = pick(item, ctx.scope), row = { day: item.day };
      for (const column of ctx.def.metrics || []) row[column] = column !== "score" ? num(metrics[column]) : from && item.day < from ? null : num(dailyScores?.[index]);
      return row;
    });
  });
}
function daily(ctx) {
  const columns = dailyColumns(ctx), visibleCols = columns.slice(0, Math.max(1, Math.floor((ctx.width() - 112) / 66)));
  const room = visibleCols.length, colIds = visibleCols.map(col => col.id), doc = docOf(ctx.body), initLang = language();
  let live = ctx, prevStats = ctx.stats, prevScope = ctx.scope, prevDay = ctx.day || null, customSorted = false;
  const estimated = new Set(ctx.stats.coverage?.estimated || []);
  const rowMap = new Map();
  let liveRows = dailyRows(ctx).map(row => ({ ...row }));
  const longDates = () => statsMemo(live.stats, `long-dates:${language()}`, () => new Map());
  const formatDay = day => {
    const cache = longDates();
    let label = cache.get(day);
    if (label === undefined) { label = live.date(day, "long"); cache.set(day, label); }
    const span = doc.createElement("span");
    if (estimated.has(day)) { const mark = kit.el(span, "span", "orbit-notify-stats-estimate", "≈"); mark.title = live.text("estimated") || ""; }
    kit.el(span, "span", "", label);
    return span;
  };
  const table = w.dataTable(ctx.body, { rows: liveRows, sort: { id: "day", dir: "desc" }, onSort: () => { customSorted = true; }, onRow: row => live.setDay(row.day),
    decorate: (node, row) => {
      node.dataset.day = row.day;
      rowMap.set(row.day, node);
      if (row.day === live.day) { node.classList.add("is-selected"); node.setAttribute("aria-current", "true"); }
    },
    columns: [{ id: "day", label: t("Day"), width: "minmax(96px, 1.4fr)", format: formatDay }, ...visibleCols] });
  let rowCells = null;
  function rebuildFastCells() {
    const cells = new Array(liveRows.length);
    for (let i = 0; i < liveRows.length; i++) {
      const node = rowMap.get(liveRows[i].day);
      if (!node) { rowCells = null; return; }
      cells[i] = [...node.children].slice(1, 1 + room);
    }
    rowCells = cells;
  }
  rebuildFastCells();
  function syncSelectedDay(nextDay) {
    if (nextDay === prevDay) return;
    if (prevDay) {
      const oldEl = rowMap.get(prevDay);
      if (oldEl) { oldEl.classList.remove("is-selected"); oldEl.removeAttribute("aria-current"); }
    }
    if (nextDay) {
      const newEl = rowMap.get(nextDay);
      if (newEl) { newEl.classList.add("is-selected"); newEl.setAttribute("aria-current", "true"); }
    }
    prevDay = nextDay;
  }
  ctx.onUpdate?.(next => {
    const nextRoom = Math.max(1, Math.floor((next.width() - 112) / 66));
    if (nextRoom !== room || language() !== initLang) return false;
    live = next;
    const nextDay = next.day || null;
    if (next.stats === prevStats) {
      syncSelectedDay(nextDay);
      if (next.scope === prevScope) return true;
      prevScope = next.scope;
      const nextRows = dailyRows(next);
      if (!customSorted && rowCells && nextRows.length === liveRows.length) {
        for (let i = 0; i < liveRows.length; i++) {
          const dst = liveRows[i], src = nextRows[i], cells = rowCells[i];
          for (let c = 0; c < room; c++) {
            const id = colIds[c], v = src[id], prev = dst[id];
            if (v !== prev) {
              dst[id] = v;
              const cell = cells[c];
              cell.textContent = fastPlain(v);
              if ((v === 0) !== (prev === 0)) cell.classList.toggle("is-zero", v === 0);
            }
          }
        }
        return true;
      }
      liveRows = nextRows.map(row => ({ ...row }));
      rowMap.clear();
      table.set(liveRows);
      if (!customSorted) rebuildFastCells();
      return true;
    }
    const nextEstimated = new Set(next.stats.coverage?.estimated || []);
    const sameEstimated = nextEstimated.size === estimated.size && [...nextEstimated].every(d => estimated.has(d));
    if (!sameEstimated) return false;
    prevStats = next.stats;
    prevScope = next.scope;
    prevDay = nextDay;
    liveRows = dailyRows(next).map(row => ({ ...row }));
    rowMap.clear();
    table.set(liveRows);
    if (!customSorted) rebuildFastCells();
    return true;
  });
}
// The CSV has every column; when the range holds estimated days, a column after the day marks them with "≈".
function csvOf(ctx) {
  const estimated = new Set(ctx.stats.coverage?.estimated || []), quote = value => { const text = String(value ?? ""); return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
  const columns = [{ id: "day", label: t("Day") }, ...(estimated.size ? [{ id: "estimated", label: ctx.text("estimated") || "≈" }] : []), ...dailyColumns(ctx)];
  const rows = dailyRows(ctx).map(row => ({ ...row, estimated: estimated.has(row.day) ? "≈" : "" })).sort((a, b) => (a.day < b.day ? 1 : -1));
  return [columns.map(column => quote(column.label)).join(","), ...rows.map(row => columns.map(column => quote(row[column.id])).join(","))].join("\n") + "\n";
}
// "Copied" once the clipboard took the text; without a clipboard, or when it refuses the text, the table was not copied.
function copyCsv(ctx) {
  const text = csvOf(ctx), clipboard = (docOf(ctx.body).defaultView || globalThis).navigator?.clipboard;
  const write = typeof clipboard?.writeText === "function" ? Promise.resolve().then(() => clipboard.writeText(text)) : Promise.reject(new Error("No clipboard"));
  return write.then(() => ctx.notice(t("Copied")), () => ctx.notice(t("The table could not be copied.")));
}

// ---- Network ------------------------------------------------------------------------------------------------------------
// The model's graph ({ nodes, links, kinds }) as the kit's network; a node picks what the model says (pick). The caption
// names the strongest link.
function graphOf(ctx) { try { return ctx.model.graph?.(ctx.stats, ctx.scope) || null; } catch { return null; } }
function network(ctx) {
  let curGraph = graphOf(ctx);
  if (!curGraph?.nodes?.length) { ctx.tile.setEmpty(t("No data")); return; }
  const liveRef = { ctx };
  const syncNetwork = scopedChart(ctx, {
    slotKey: c => `${c.scope || ""}`,
    renderKey: c => `${c.scope || ""}`,
    create: (parent, s) => charts.network(parent, s),
    spec: c => ({ nodes: curGraph.nodes, links: curGraph.links || [], selected: c.scope ?? undefined, onPick: id => liveRef.ctx.model.pick?.(id, liveRef.ctx), format: plain, label: c.def.title }),
  });
  ctx.onUpdate?.(next => {
    curGraph = graphOf(next);
    if (!curGraph?.nodes?.length) return false;
    liveRef.ctx = next;
    syncNetwork(next);
    return true;
  });
}
function networkCaption(ctx) {
  const graph = graphOf(ctx), top = (graph?.links || []).reduce((best, link) => (num(link.value) > num(best?.value) ? link : best), null);
  if (!top) return "";
  const name = id => graph.nodes.find(node => node.id === id)?.label || id;
  return t("Closest: {a} ↔ {b}", { a: name(top.source), b: name(top.target) });
}
function networkTable(ctx) {
  const graph = graphOf(ctx) || { nodes: [], links: [] }, kinds = graph.kinds || [], name = id => graph.nodes.find(node => node.id === id)?.label || id;
  return { columns: [{ id: "pair", label: t("Link"), width: "minmax(0, 2fr)" }, ...kinds.map(kind => ({ id: `k:${kind.id}`, label: kind.label })), { id: "value", label: t("Weight") }],
    rows: (graph.links || []).map(link => ({ pair: `${name(link.source)} ↔ ${name(link.target)}`, value: num(link.value), ...Object.fromEntries(kinds.map(kind => [`k:${kind.id}`, num((link.parts || []).find(part => part.id === kind.id)?.value)])) })),
    sort: { id: "value", dir: "desc" } };
}

// ---- The catalog --------------------------------------------------------------------------------------------------------
// Each kind: the sizes it offers (the first is its default), whether the focused day changes it (days), its draw, caption,
// table twin, metric choices, menu entries and head actions. A model entry { id, kind?, title, icon, describe, sizes?,
// size?, … } takes a kind's parts (kind defaults to the id) and may replace any of them; an entry with its own draw is a
// kind of its own.
const KINDS = {
  // A figure one cell wide leaves the focused day to the host's toolbar: its head has no room for the date.
  figure: { sizes: ["1x1", "2x1"], days: true, draw: figure, table: figureTable, caption: ctx => (ctx.day && ctx.wide >= 2 ? ctx.date(ctx.day, "day") : "") },
  score: { sizes: ["2x2", "4x2"], draw: score, table: scoreTable, caption: scoreCaption, tone: "accent", actions: [{ id: "explain", icon: "help-circle", label: () => t("How it is computed"), run: (ctx, anchor) => ctx.explain(anchor) }] },
  heatmap: { sizes: ["6x2", "4x2"], days: true, fluid: true, draw: heatmap, table: heatTable, caption: heatCaption, choices: ctx => metricChoices(ctx, ctx.def.metrics || ["score"]) },
  trend: { sizes: ["4x2", "6x2", "2x2"], days: true, draw: trend, table: trendTable, caption: trendCaption, choices: ctx => metricChoices(ctx, ctx.def.metrics) },
  folders: { sizes: ["2x2", "2x3"], draw: folders, table: folderTable },
  keywords: { sizes: ["2x2", "4x2"], days: true, draw: keywords, table: keywordTable, caption: keywordCaption, actions: [{ id: "rule", icon: "info", label: ctx => ctx.text("keywordRuleTitle") || t("How it is computed"), run: (ctx, anchor) => showRule(ctx, anchor, "keywordRule") }] },
  hours: { sizes: ["2x2", "4x2"], draw: hours, table: hoursTable, caption: hoursCaption },
  sources: { sizes: ["4x2", "2x2"], days: true, draw: sources, table: sourcesTable, caption: sourcesCaption, actions: [{ id: "rule", icon: "info", label: ctx => ctx.text("writtenRuleTitle") || t("How it is computed"), run: (ctx, anchor) => showRule(ctx, anchor, "writtenRule") }] },
  overview: { sizes: ["2x2", "4x2"], draw: overview },
  // Fluid: its table fits its columns to the tile's width (fitColumns), so it draws again when the grid's columns change.
  breakdown: { sizes: ["4x2", "4x3", "6x2"], fluid: true, draw: breakdown },
  daily: { sizes: ["6x3", "4x3"], days: true, draw: daily, menu: ctx => [{ id: "csv", icon: "clipboard-copy", label: t("Copy as CSV"), run: () => copyCsv(ctx) }] },
  network: { sizes: ["2x2", "3x3", "4x3"], draw: network, table: networkTable, caption: networkCaption },
};
function catalog(model) {
  const out = [];
  for (const entry of Array.isArray(model?.widgets) ? model.widgets : []) {
    if (!entry || typeof entry.id !== "string") continue;
    const def = { ...(KINDS[entry.kind || entry.id] || {}), ...entry };
    if (typeof def.draw !== "function") continue;
    def.sizes = [...new Set((def.sizes || ["2x2"]).filter(size => SIZE.test(size)))];
    if (!def.sizes.length) def.sizes = ["2x2"];
    def.size = def.sizes.includes(entry.size) ? entry.size : def.sizes[0];
    out.push(def);
  }
  return out;
}

module.exports = { catalog, scoreOf, previousScore, countedSeries, partsOf, KINDS };
