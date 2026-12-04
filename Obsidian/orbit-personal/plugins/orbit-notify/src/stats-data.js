"use strict";

const { t } = require("../../../../orbit-core/runtime/i18n");
const { dayKey, addDays, dayRange, weekdayOf, emptyMetrics, addMetrics, scoreOf, dayScoreOf, rankTerms, linkWeight
} = require("../../../../orbit-core/stats/stats");
const { STATUSES } = require("../../../core/constants");

const METRICS = Object.freeze(["pages", "created", "deleted", "words", "removed", "agentPages", "agentWords", "agentRemoved", "changes", "files",
  "tasksCreated", "tasksDone", "reviewRequests", "reviews", "activeDays"]);
const SCORE = Object.freeze({
  curve: "sqrt", week: 7,
  dimensions: Object.freeze([
    { id: "writing", weight: 40, reference: 5000, dailyCap: 3000, terms: [["words", 1]] },
    { id: "agent", weight: 10, reference: 30000, dailyCap: 10000, terms: [["agentWords", 1]] },
    { id: "reviews", weight: 15, reference: 5, terms: [["reviews", 1]] },
    { id: "tasks", weight: 20, reference: 8, terms: [["tasksDone", 1], ["tasksCreated", 0.5]] },
    { id: "rhythm", weight: 15, reference: 5, terms: [["activeDays", 1]] },
  ]),
});
const LINK_WEIGHTS = Object.freeze({ together: 1 }), PERIODS = Object.freeze([7, 30, 90, 365]);
const DAY_KEY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const okD = s => DAY_KEY.test(s || ""), num = v => (Number.isFinite(v) && v > 0 ? v : 0), byT = (a, b) => (a < b ? -1 : a > b ? 1 : 0), wrap = total => ({ total, series: {} });
const emptyTasks = () => ({ total: 0, open: 0, done: 0, canceled: 0, byStatus: Object.fromEntries(STATUSES.map(s => [s, 0])), created: 0, completed: 0, overdue: 0, rate: 0 });
const eachPage = (r, fn) => {
  for (const [p, a] of Object.entries(r?.pages || {})) if (Array.isArray(a) && a.length === 5) fn(p, num(a[0]), num(a[1]), num(a[2]), num(a[3]), num(a[4]));
  };

function dayMetrics(r) {
  const m = emptyMetrics(METRICS);
  if (!r) return m;
  eachPage(r, (_p, w0, w1, w2, w3, f) => { m.words += w0; m.removed += w1; m.agentWords += w2; m.agentRemoved += w3; if (w0 || w1
    || f & 4) m.pages++; if (w2 || w3 || f & 8) m.agentPages++; });
  for (const s of ["local", "outside"]) {
    m.changes += num(r[s]?.changes);
    m.created += num(r[s]?.created);
    m.deleted += num(r[s]?.deleted);
    }
  m.files = num(r.files); m.tasksCreated = num(r.tasks?.created); m.tasksDone = num(r.tasks?.completed);
  m.reviewRequests = num(r.reviews?.requested); m.reviews = num(r.reviews?.approved) + num(r.reviews?.changes);
  m.activeDays = r.estimated !== true && (num(r.local?.changes) || num(r.local?.steps)) ? 1 : 0;
  return m;
}

function rollingOf(keys, scored) {
  if (!keys.length) return [];
  const span = [...dayRange(addDays(keys[0], -6), addDays(keys[0], -1)), ...keys], out = new Array(keys.length);
  const dims = SCORE.dimensions.map(d => [d.weight, d.reference, d.dailyCap ?? null, d.terms, new Array(span.length), 0]);
  for (let i = 0; i < span.length; i++) {
    const m = scored(span[i]); let tot = 0;
    for (const d of dims) {
      let a = 0; for (const [k, w] of d[3]) a += w * (m?.[k] || 0);
      const c = d[2] === null ? a : Math.min(d[2], a);
      d[4][i] = c; d[5] += c;
      if (i >= 7) d[5] -= d[4][i - 7];
      if (i >= 6) tot += d[0] * Math.min(1, Math.sqrt(Math.max(0, d[5]) / d[1]));
    }
    if (i >= 6) out[i - 6] = Math.round(tot);
  }
  return out;
}

function buildStats({ records = [], range = {}, now = Date.now(), tz = -new Date(now).getTimezoneOffset(), project = {}, known = {} } = {}) {
  const days = Math.max(1, Math.min(4000, Math.floor(Number(range.days) || 30))), to = okD(range.to) ? range.to : dayKey(now), from = addDays(to, 1 - days);
  const pTo = addDays(from, -1), pFrom = addDays(pTo, 1 - days), byDay = new Map((records || []).filter(r => okD(r?.day)).map(r => [r.day, r]));
  const first = okD(known.from) ? known.from : [...byDay.keys()].sort(byT)[0] || "", wf = okD(known.wordsFrom) ? known.wordsFrom : first;
  const cache = new Map(), mOf = k => (cache.has(k) ? cache.get(k) : cache.set(k, dayMetrics(byDay.get(k))).get(k));
  const emp = emptyMetrics(METRICS), est = k => byDay.get(k)?.estimated === true, real = k => Boolean(wf) && k >= wf && !est(k), scored = k => (real(k) ? mOf(k) : emp);
  const totOf = ks => {
    const tot = emptyMetrics(METRICS), lo = new Set(), ou = new Set();
    for (const k of ks) {
      addMetrics(tot, mOf(k));
      eachPage(byDay.get(k), (p, w0, w1, w2, w3, f) => { if (w0 || w1 || f & 4) lo.add(p); if (w2 || w3 || f & 8) ou.add(p); });
      }
    tot.pages = lo.size; tot.agentPages = ou.size; return tot;
  };
  const keys = dayRange(from, to), kept = keys.filter(k => !est(k)), totals = totOf(kept);
  const hours = Array.from({ length: 7 }, () => new Array(24).fill(0)), dayTerms = {}, dtc = new Map(), fMap = new Map(), pMap = new Map();
  for (const k of kept) {
    const r = byDay.get(k), tops = new Set();
    r?.hours?.slice(0, 24).forEach((v, h) => { hours[weekdayOf(k)][h] += num(v); });
    if (r?.terms?.length) Object.defineProperty(dayTerms, k, { enumerable: true, configurable: true, get: () => (dtc.has(k) ? dtc.get(k) : dtc.set(k,
      wrap(rankTerms([r.terms], { max: 40, allowNamed: true }))).get(k)) });
    eachPage(r, (p, w0, _w1, w2) => {
      const s1 = p.indexOf("/"), s2 = s1 < 0 ? -1 : p.indexOf("/", s1 + 1), dir = s1 < 0 ? "" : s2 < 0 ? p.slice(0, s1) : p.slice(0, s2);
      const it = fMap.get(dir) || fMap.set(dir, { path: dir, pages: new Set(), words: 0, agentWords: 0, changes: 0 }).get(dir);
      it.pages.add(p); it.words += w0; it.agentWords += w2; it.changes++;
      if (s1 > 0) tops.add(p.slice(0, s1));
    });
    const ls = [...tops].sort(byT);
    for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
      const id = `${ls[i]}\0${ls[j]}`; pMap.set(id, (pMap.get(id) || 0) + 1); }
  }
  const previous = first && pFrom >= first ? wrap(totOf(dayRange(pFrom, pTo).filter(k => !est(k)))) : null;
  const cnt = Math.min(days, Math.max(7, wf && wf <= to ? dayRange(wf > from ? wf : from, to).length : 0)), cntFrom = addDays(to, 1 - cnt);
  const own = scoreOf(dayRange(cntFrom, to).map(scored), SCORE), prevScore = wf && pFrom >= wf ? wrap(scoreOf(dayRange(pFrom, pTo).map(scored), SCORE).score) : null;
  const folders = [...fMap.values()].map(it => ({ ...it, pages: it.pages.size })).sort((a, b) => b.changes - a.changes
    || b.words + b.agentWords - a.words - a.agentWords || byT(a.path, b.path)).slice(0, 12);
  const links = [...pMap].map(([id, c]) => { const [a, b] = id.split("\0"), kinds = { together: c }; return { a, b, weight: linkWeight(kinds,
    LINK_WEIGHTS), kinds }; }).sort((x, y) => y.weight - x.weight || byT(x.a, y.a)).slice(0, 200);
  const hMin = addDays(to, -370), heatFrom = (first || to) > hMin ? (first || to) : hMin;
  return {
    version: 1, generatedAt: now, tz, range: { days, from, to, previousFrom: pFrom, previousTo: pTo }, series: [], metrics: [...METRICS],
    days: keys.map(k => ({ day: k, ...wrap({ ...mOf(k) }) })), totals: wrap(totals), previous,
    scores: { table: SCORE, ...wrap(own.score), own, previous: prevScore, daily: wrap(keys.map(k => (real(k) ? dayScoreOf(mOf(k), SCORE) : 0))),
      rolling: wrap(rollingOf(keys, scored)) },
    folders: wrap(folders), keywords: {
      ...wrap(rankTerms(kept.map(k => byDay.get(k)?.terms), { max: 60, allowNamed: true })), days: dayTerms },
    hours: wrap(hours), links, notices: { series: {} },
    heat: dayRange(heatFrom, to).map(k => ({ day: k, ...(real(k) ? { total: dayScoreOf(mOf(k), SCORE),
      basis: "score" } : { total: Object.keys(byDay.get(k)?.pages || {}).length, basis: "pages" }), series: {}, active: wrap(mOf(k).activeDays === 1) })),
    project: { build: String(project.build || ""), pages: num(project.pages), words: num(project.words), changes: totals.changes, tasks: {
      ...emptyTasks(), ...project.tasks }, reviews: { waiting: num(project.reviews?.waiting)
    } },
    coverage: { from: first, missing: first ? keys.filter(k => k < first) : keys, estimated: keys.filter(est), note: String(known.note || ""),
      wordsFrom: wf, ready: known.ready !== false, counted: { from: cntFrom, days: cnt
    } },
  };
}

function taskFacts(list, { from, to, today }) {
  const f = emptyTasks(), inR = at => {
    const tm = Date.parse(at || "");
    return Number.isFinite(tm) && dayKey(tm) >= from && dayKey(tm) <= to;
    };
  for (const r of list || []) {
    if (r?.nativeKind !== "task") continue;
    const v = r.values || {}, s = v.status;
    if (inR(v.createdAt)) f.created++;
    if (s === "done" && inR(v.updatedAt)) f.completed++;
    if (v.archived === true || !STATUSES.includes(s)) continue;
    f.total++; f.byStatus[s]++;
    if (v.due && v.due < today && s !== "done" && s !== "canceled") f.overdue++;
  }
  f.done = f.byStatus.done; f.canceled = f.byStatus.canceled; f.open = f.total - f.done - f.canceled;
  f.rate = f.done + f.open ? f.done / (f.done + f.open) : 0;
  return f;
}

class Stats {
  async statsData({ days = 30, keywords = true, fresh = false, signal = null, onProgress = null } = {}) {
    const stage = done => {
      if (signal?.aborted) throw signal.reason ?? new Error(t("Statistics are unavailable."));
      onProgress?.({ phase: "load", done, total: 4 });
      };
    const log = await this.startedLog(), col = this.changeStats;
    stage(1);
    if (!col) throw new Error(this.changeStatsError?.message || t("The change log starts once Obsidian has loaded the vault."));
    await log.opened(); stage(2); await col.start(); stage(3); if (fresh) await col.settle(); stage(4);
    const now = Date.now(), to = dayKey(now), span = Number.isSafeInteger(days) && days > 0 ? Math.min(days, 1000) : 30, from = addDays(to, 1 - span);
    const known = col.coverage(), vault = col.totals(), api = this.provider(), live = this.current(api);
    const wsRev = live ? api?.workspace?.revision ?? null : null, revSig = live && api?.reviews?.revision ? api.reviews.revision() : null;
    let waiting = 0;
    if (live) {
      if (!fresh && revSig !== null && this._revMemo?.rev === revSig) waiting = this._revMemo.waiting;
      else { try {
        waiting = (api.reviews?.list() || []).filter(r => r?.waiting === true).length;
      } catch {
      } if (revSig !== null) this._revMemo = {
        rev: revSig, waiting };
        }
    }
    const build = this.manifest?.version || "", mKey = !fresh && Number.isFinite(col.revision) && (!live || Number.isFinite(wsRev))
      ? JSON.stringify([span, to, col.revision, this.epoch || 0, wsRev, revSig, waiting, known, vault, build]) : "";
    let res = mKey && this.statsMemo?.get(mKey);
    if (!res) {
      let tasks = emptyTasks();
      if (live) try { tasks = taskFacts(api.list("task"), { from, to, today: to }); } catch {}
      const rr = { from: addDays(to, -Math.max(2 * span + 6, 371)), to };
      res = buildStats({ records: col.readView ? col.readView(rr) : col.read(rr), range: { days: span, to }, now, known, project: { build,
        pages: vault.notes, words: vault.words, tasks, reviews: { waiting } } });
      if (mKey) { const m = (this.statsMemo ||= new Map()); if (m.size >= 8) m.delete(m.keys().next().value); m.set(mKey, res); }
    }
    return keywords ? res : { ...res, keywords: { ...wrap([]), days: {} } };
  }
  async statsRequest(x) {
    const days = x.days === undefined ? 30 : x.days;
    if (!PERIODS.includes(days) || (x.keywords !== undefined && typeof x.keywords !== "boolean")) throw new Error("Invalid stats request.");
    return this.statsData({ days, keywords: x.keywords !== false });
  }
}

module.exports = { SCORE, LINK_WEIGHTS, buildStats, dayMetrics, Stats, t };
