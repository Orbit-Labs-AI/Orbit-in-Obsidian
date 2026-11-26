"use strict";
const { t } = require("../../../../orbit-core/runtime/i18n");
const { dayKey, addDays, dayRange, weekdayOf, emptyMetrics, addMetrics, scoreOf, dayScoreOf, rankTerms, linkWeight } = require("../../../../orbit-core/stats/stats");
const { STATUSES } = require("../../../core/constants");

const METRICS = Object.freeze(["pages", "created", "deleted", "words", "removed", "agentPages", "agentWords", "agentRemoved", "changes", "files", "tasksCreated", "tasksDone",
  "reviewRequests", "reviews", "activeDays"]);
const deepFreeze = value => { if (value && typeof value === "object") { for (const item of Object.values(value)) deepFreeze(item); Object.freeze(value); } return value; };
const SCORE = deepFreeze({ curve: "sqrt", week: 7, dimensions: [
  { id: "writing", weight: 40, reference: 5000, dailyCap: 3000, terms: [["words", 1]] },
  { id: "agent", weight: 10, reference: 30000, dailyCap: 10000, terms: [["agentWords", 1]] },
  { id: "reviews", weight: 15, reference: 5, terms: [["reviews", 1]] },
  { id: "tasks", weight: 20, reference: 8, terms: [["tasksDone", 1], ["tasksCreated", 0.5]] },
  { id: "rhythm", weight: 15, reference: 5, terms: [["activeDays", 1]] },
] });
const LINK_WEIGHTS = Object.freeze({ together: 1 });
const SCORE_DAYS = 7;
const PERIODS = Object.freeze([7, 30, 90, 365]), TERMS = 60, DAY_TERMS = 40, FOLDERS = 12, LINKS = 200, HEAT_DAYS = 371;
const BY_LOCAL = 4, BY_OUTSIDE = 8;
const DAY_KEY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const number = value => (Number.isFinite(value) && value > 0 ? value : 0);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function eachPage(record, visit) {
  const pages = record?.pages;
  if (!pages || typeof pages !== "object") return;
  for (const path in pages) {
    if (!Object.prototype.hasOwnProperty.call(pages, path)) continue;
    const row = pages[path];
    if (!Array.isArray(row) || row.length !== 5) continue;
    visit(path, number(row[0]), number(row[1]), number(row[2]), number(row[3]), number(row[4]));
  }
}
const isLocal = (w0, w1, flags) => Boolean(w0 || w1 || flags & BY_LOCAL);
const isOutside = (w2, w3, flags) => Boolean(w2 || w3 || flags & BY_OUTSIDE);
function dayMetrics(record) {
  const metrics = emptyMetrics(METRICS);
  if (!record) return metrics;
  eachPage(record, (_path, w0, w1, w2, w3, flags) => {
    metrics.words += w0; metrics.removed += w1; metrics.agentWords += w2; metrics.agentRemoved += w3;
    if (isLocal(w0, w1, flags)) metrics.pages++;
    if (isOutside(w2, w3, flags)) metrics.agentPages++;
  });
  for (const side of ["local", "outside"]) { metrics.changes += number(record[side]?.changes); metrics.created += number(record[side]?.created); metrics.deleted += number(record[side]?.deleted); }
  metrics.files = number(record.files);
  metrics.tasksCreated = number(record.tasks?.created); metrics.tasksDone = number(record.tasks?.completed);
  metrics.reviewRequests = number(record.reviews?.requested); metrics.reviews = number(record.reviews?.approved) + number(record.reviews?.changes);
  metrics.activeDays = record.estimated !== true && (number(record.local?.changes) || number(record.local?.steps)) ? 1 : 0;
  return metrics;
}
function totalsOf(keys, records, metricsOf) {
  const total = emptyMetrics(METRICS), local = new Set(), outside = new Set();
  for (const key of keys) {
    addMetrics(total, metricsOf(key));
    eachPage(records.get(key), (path, w0, w1, w2, w3, flags) => {
      if (isLocal(w0, w1, flags)) local.add(path);
      if (isOutside(w2, w3, flags)) outside.add(path);
    });
  }
  total.pages = local.size; total.agentPages = outside.size;
  return total;
}
function folderOf(path) {
  const s1 = path.indexOf("/");
  if (s1 < 0) return "";
  const s2 = path.indexOf("/", s1 + 1);
  return s2 < 0 ? path.slice(0, s1) : path.slice(0, s2);
}
function foldersOf(keys, records) {
  const folders = new Map();
  for (const key of keys) {
    eachPage(records.get(key), (path, w0, _w1, w2) => {
      const folder = folderOf(path);
      let item = folders.get(folder);
      if (!item) folders.set(folder, (item = { path: folder, pages: new Set(), words: 0, agentWords: 0, changes: 0 }));
      item.pages.add(path); item.words += w0; item.agentWords += w2; item.changes++;
    });
  }
  return [...folders.values()].map(item => ({ ...item, pages: item.pages.size }))
    .sort((a, b) => b.changes - a.changes || b.words + b.agentWords - a.words - a.agentWords || byText(a.path, b.path)).slice(0, FOLDERS);
}
function linksOf(keys, records) {
  const pairs = new Map();
  for (const key of keys) {
    const tops = new Set();
    eachPage(records.get(key), path => { const at = path.indexOf("/"); if (at > 0) tops.add(path.slice(0, at)); });
    const list = [...tops].sort(byText);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const id = `${list[i]}\u0000${list[j]}`; pairs.set(id, (pairs.get(id) || 0) + 1); }
  }
  return [...pairs].map(([id, count]) => { const [a, b] = id.split("\u0000"), kinds = { together: count }; return { a, b, weight: linkWeight(kinds, LINK_WEIGHTS), kinds }; })
    .sort((x, y) => y.weight - x.weight || byText(x.a, y.a) || byText(x.b, y.b)).slice(0, LINKS);
}
function emptyTasks() { return { total: 0, open: 0, done: 0, canceled: 0, byStatus: Object.fromEntries(STATUSES.map(status => [status, 0])), created: 0, completed: 0, overdue: 0, rate: 0 }; }

function rollingOf(keys, scored) {
  if (!keys.length) return [];
  const lead = dayRange(addDays(keys[0], -6), addDays(keys[0], -1));
  const span = [...lead, ...keys];
  const dims = SCORE.dimensions.map(dim => ({
    weight: dim.weight,
    reference: dim.reference,
    cap: Number.isFinite(dim.dailyCap) && dim.dailyCap >= 0 ? dim.dailyCap : null,
    terms: dim.terms || [],
    window: new Array(span.length),
    sum: 0,
  }));
  const out = new Array(keys.length);
  for (let i = 0; i < span.length; i++) {
    const metrics = scored(span[i]);
    let total = 0;
    for (const d of dims) {
      let amount = 0;
      for (const [metric, w] of d.terms) amount += w * (Number.isFinite(metrics?.[metric]) ? metrics[metric] : 0);
      const contrib = d.cap === null ? amount : Math.min(d.cap, amount);
      d.window[i] = contrib;
      d.sum += contrib;
      if (i >= 7) d.sum -= d.window[i - 7];
      if (i >= 6) {
        const rate = Math.max(0, d.sum);
        const share = d.reference > 0 ? Math.min(1, Math.sqrt(rate / d.reference)) : rate > 0 ? 1 : 0;
        total += d.weight * share;
      }
    }
    if (i >= 6) out[i - 6] = Math.round(total);
  }
  return out;
}

function buildStats({ records = [], range = {}, now = Date.now(), tz = -new Date(now).getTimezoneOffset(), project = {}, known = {} } = {}) {
  const days = Math.max(1, Math.min(4000, Math.floor(Number(range.days) || 30))), to = DAY_KEY.test(range.to || "") ? range.to : dayKey(now), from = addDays(to, 1 - days);
  const previousTo = addDays(from, -1), previousFrom = addDays(previousTo, 1 - days);
  const byDay = new Map();
  for (const record of Array.isArray(records) ? records : []) if (DAY_KEY.test(record?.day || "")) byDay.set(record.day, record);
  const first = DAY_KEY.test(known.from || "") ? known.from : [...byDay.keys()].sort(byText)[0] || "";
  const wordsFrom = DAY_KEY.test(known.wordsFrom || "") ? known.wordsFrom : first;
  const cache = new Map(), metricsOf = key => { if (!cache.has(key)) cache.set(key, dayMetrics(byDay.get(key))); return cache.get(key); };
  const empty = emptyMetrics(METRICS), real = key => Boolean(wordsFrom) && key >= wordsFrom && byDay.get(key)?.estimated !== true, scored = key => (real(key) ? metricsOf(key) : empty);
  const recorded = key => byDay.get(key)?.estimated !== true;
  const keys = dayRange(from, to), kept = keys.filter(recorded), totals = totalsOf(kept, byDay, metricsOf);
  const previous = first && previousFrom >= first ? { total: totalsOf(dayRange(previousFrom, previousTo).filter(recorded), byDay, metricsOf), series: {} } : null;
  const reach = wordsFrom && wordsFrom <= to ? dayRange(wordsFrom > from ? wordsFrom : from, to).length : 0;
  const counted = Math.min(days, Math.max(SCORE_DAYS, reach)), countedFrom = addDays(to, 1 - counted);
  const own = scoreOf(dayRange(countedFrom, to).map(scored), SCORE);
  const previousScore = wordsFrom && previousFrom >= wordsFrom ? { total: scoreOf(dayRange(previousFrom, previousTo).map(scored), SCORE).score, series: {} } : null;
  const rolling = rollingOf(keys, scored);
  const hours = Array.from({ length: 7 }, () => new Array(24).fill(0)), dayTerms = {}, dayTermsCache = new Map();
  for (const key of kept) {
    const record = byDay.get(key);
    if (Array.isArray(record?.hours)) { const row = hours[weekdayOf(key)]; record.hours.slice(0, 24).forEach((value, hour) => { row[hour] += number(value); }); }
    const rawTerms = record?.terms;
    if (Array.isArray(rawTerms) && rawTerms.length) {
      Object.defineProperty(dayTerms, key, {
        enumerable: true,
        configurable: true,
        get() {
          if (!dayTermsCache.has(key)) dayTermsCache.set(key, { total: rankTerms([rawTerms], { max: DAY_TERMS, allowNamed: true }), series: {} });
          return dayTermsCache.get(key);
        },
      });
    }
  }
  const heatFrom = [addDays(to, 1 - HEAT_DAYS), first || to].sort(byText).at(-1);
  const tasks = { ...emptyTasks(), ...(project.tasks || {}) };
  return {
    version: 1, generatedAt: now, tz,
    range: { days, from, to, previousFrom, previousTo },
    series: [], metrics: [...METRICS],
    days: keys.map(key => ({ day: key, total: { ...metricsOf(key) }, series: {} })),
    totals: { total: totals, series: {} }, previous,
    scores: { table: SCORE, total: own.score, series: {}, own, previous: previousScore,
      daily: { total: keys.map(key => (real(key) ? dayScoreOf(metricsOf(key), SCORE) : 0)), series: {} }, rolling: { total: rolling, series: {} } },
    folders: { total: foldersOf(kept, byDay), series: {} },
    keywords: { total: rankTerms(kept.map(key => byDay.get(key)?.terms), { max: TERMS, allowNamed: true }), series: {}, days: dayTerms },
    hours: { total: hours, series: {} },
    links: linksOf(kept, byDay),
    notices: { series: {} },
    heat: dayRange(heatFrom, to).map(key => ({ day: key, ...(real(key) ? { total: dayScoreOf(metricsOf(key), SCORE), basis: "score" } : { total: Object.keys(byDay.get(key)?.pages || {}).length, basis: "pages" }),
      series: {}, active: { total: metricsOf(key).activeDays === 1, series: {} } })),
    project: { build: String(project.build || ""), pages: number(project.pages), words: number(project.words), changes: totals.changes, tasks, reviews: { waiting: number(project.reviews?.waiting) } },
    coverage: { from: first, missing: first ? keys.filter(key => key < first) : keys, estimated: keys.filter(key => byDay.get(key)?.estimated === true), note: String(known.note || ""),
      wordsFrom, ready: known.ready !== false, counted: { from: countedFrom, days: counted } },
  };
}

function taskFacts(list, { from, to, today }) {
  const facts = emptyTasks(), within = at => { const time = Date.parse(at || ""); if (!Number.isFinite(time)) return false; const key = dayKey(time); return key >= from && key <= to; };
  for (const record of Array.isArray(list) ? list : []) {
    if (record?.nativeKind !== "task") continue;
    const values = record.values || {};
    if (within(values.createdAt)) facts.created++;
    if (values.status === "done" && within(values.updatedAt)) facts.completed++;
    if (values.archived === true || !STATUSES.includes(values.status)) continue;
    facts.total++; facts.byStatus[values.status]++;
    if (values.due && values.due < today && values.status !== "done" && values.status !== "canceled") facts.overdue++;
  }
  facts.done = facts.byStatus.done; facts.canceled = facts.byStatus.canceled; facts.open = facts.total - facts.done - facts.canceled;
  facts.rate = facts.done + facts.open ? facts.done / (facts.done + facts.open) : 0;
  return facts;
}

const STATS_STAGES = 4;

class Stats {
  async statsData({ days = 30, keywords = true, fresh = false, signal = null, onProgress = null } = {}) {
    const stage = (done, total = STATS_STAGES) => {
      if (signal?.aborted) throw signal.reason ?? new Error(t("Statistics are unavailable."));
      if (typeof onProgress === "function") onProgress({ phase: "load", done, total });
    };
    const log = await this.startedLog(), collector = this.changeStats;
    stage(1);
    if (!collector) throw new Error(this.changeStatsError?.message || t("The change log starts once Obsidian has loaded the vault."));
    await log.opened();
    stage(2);
    await collector.start();
    stage(3);
    if (fresh) await collector.settle();
    stage(STATS_STAGES);
    const now = Date.now(), to = dayKey(now), span = Number.isSafeInteger(days) && days > 0 ? Math.min(days, 1000) : 30, from = addDays(to, 1 - span);
    const known = collector.coverage(), vault = collector.totals(), api = this.provider();
    let tasks = emptyTasks(), waiting = 0;
    if (this.current(api)) {
      const wsRev = api?.workspace?.revision;
      const taskKey = !fresh && Number.isFinite(wsRev) ? `${wsRev}:${from}:${to}` : "";
      if (taskKey && this._taskFactsMemo?.get(taskKey)) {
        ({ tasks, waiting } = this._taskFactsMemo.get(taskKey));
      } else {
        try { tasks = taskFacts(api.list("task"), { from, to, today: to }); } catch { tasks = emptyTasks(); }
        try { waiting = (api.reviews?.list() || []).filter(row => row?.waiting === true).length; } catch { waiting = 0; }
        if (taskKey) {
          const tc = this._taskFactsMemo ||= new Map();
          if (tc.size >= 8) tc.delete(tc.keys().next().value);
          tc.set(taskKey, { tasks, waiting });
        }
      }
    }
    const build = this.manifest?.version || "";
    const canMemo = !fresh && Number.isFinite(collector.revision) && (!api || Number.isFinite(api?.workspace?.revision));
    const memoKey = canMemo ? JSON.stringify([span, to, collector.revision, this.epoch || 0, api?.workspace?.revision ?? null, known, vault, tasks, waiting, build]) : "";
    let result = null;
    if (memoKey && this.statsMemo?.get(memoKey)) {
      result = this.statsMemo.get(memoKey);
    } else {
      const readRange = { from: addDays(to, -Math.max(2 * span + 6, HEAT_DAYS)), to };
      const records = collector.readView ? collector.readView(readRange) : collector.read(readRange);
      result = buildStats({ records, range: { days: span, to }, now, known, project: { build, pages: vault.notes, words: vault.words, tasks, reviews: { waiting } } });
      if (memoKey) {
        const cache = this.statsMemo ||= new Map();
        if (cache.size >= 8) cache.delete(cache.keys().next().value);
        cache.set(memoKey, result);
      }
    }
    if (!keywords) return { ...result, keywords: { total: [], series: {}, days: {} } };
    return result;
  }
  async statsRequest(input) {
    const days = input.days === undefined ? 30 : input.days;
    if (!PERIODS.includes(days)) throw new Error(`days must be one of ${PERIODS.join(", ")}.`);
    if (input.keywords !== undefined && typeof input.keywords !== "boolean") throw new Error("keywords must be true or false.");
    return this.statsData({ days, keywords: input.keywords !== false });
  }
}

module.exports = { METRICS, SCORE, LINK_WEIGHTS, PERIODS, buildStats, dayMetrics, taskFacts, Stats };
