"use strict";
const {
  rankTerms, pathKey, dayKey, addDays, dayRange, weekdayOf,
  emptyMetrics, addMetrics, scoreOf, dayScoreOf, linkWeight, capOf, curveOf, shareOf,
} = require("../../orbit-core/stats/stats");
const { agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-core/collab/person-style");
const { mentionSpans } = require("../../orbit-core/collab/mentions");
const { validLogin } = require("../../orbit-core/runtime/login");
const {
  METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS,
  CREATED, DELETED, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, FLAGS,
  TERMS_RANGE, DAY_KEY, MENTION_BROADCAST_KEY, num, mapGet, mentionKeyOf, isMentionKey,
} = require("./stats-records");

const FOLDERS_MAX = 12, COEDIT_MAX = 5, measuredRecords = new WeakMap(), PAGE_KEYS = ["pages", "agentPages", "bulkPages"], isArr = Array.isArray;
const FACT_MAP = {
  thread: ["comments"], reply: ["comments", "reply", "reply"], resolved: ["resolved"],
  decision: ["decisionsStarted", "vote"], vote: ["votes", "", "vote"], closed: ["decisionsClosed"],
  review: ["reviewRequests", "review", "review"], approved: ["reviews", "verdict", "review"],
  changes: ["reviews", "verdict", "review"], assigned: ["assigned", "assignment", "assign"], completed: ["tasksDone"],
};
const folderOf = p => String(p || "").split("/").slice(0, -1).slice(0, 2).join("/");
const pairKey = (a, b) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);
const mean = vals => (vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0);
const minDay = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const maxDay = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const memo = (fn, fb) => { const m = new Map(); return p => mapGet(m, p, () => { try { return fn(p); } catch { return fb(p); } }); };
const zeroNotices = () => Object.fromEntries(NOTICE_KINDS.map(n => [n, 0]));
const zeroHours = () => Array.from({ length: 7 }, () => new Array(24).fill(0));
const defineLazy = (obj, prop, compute) => { let c = null; Object.defineProperty(obj, prop, { enumerable: true, configurable: true, get() { return (c ||= compute()); } }); };

function nameTerms(roster) {
  const out = new Set();
  for (const item of roster || []) {
    for (const text of [item?.id, item?.label]) {
      if (typeof text !== "string" || !text) continue;
      const v = text.toLowerCase();
      out.add(v);
      for (const p of v.split(/[^\p{L}\p{N}]+/u)) if (p) out.add(p);
    }
  }
  return out;
}
function memberSinceDay(item) {
  const s = item?.since, j = item?.joinedAt;
  if (typeof s === "string" && DAY_KEY.test(s)) return s;
  if (Number.isFinite(j) && j > 0) return dayKey(j);
  if (typeof j === "string" && j) {
    if (DAY_KEY.test(j)) return j;
    const p = Date.parse(j);
    if (Number.isFinite(p) && p > 0) return dayKey(p);
  }
  return "";
}
const hasHistory = (day, rec) => DAY_KEY.test(day) && Boolean(rec) && typeof rec === "object"
  && (num(rec.commits) > 0 || (typeof rec.key === "string" && rec.key !== "" && rec.key !== "0:")
    || (rec.series && typeof rec.series === "object" && Object.keys(rec.series).length > 0)
    || (isArr(rec.rounds) && rec.rounds.length > 0));
function mentionResolver(rosterList, inRoster) {
  const targets = new Map();
  let names = null;
  const buildNames = () => {
    const map = new Map();
    for (const m of rosterList) {
      const login = String(m?.id || m?.login || "").toLowerCase();
      if (!validLogin(login)) continue;
      for (const n of [login, m.label, m.alias, ...(isArr(m.aliases) ? m.aliases : [])]) {
        if (typeof n === "string" && n.trim()) mapGet(map, mentionKeyOf(n.trim().normalize("NFKC").toLowerCase()), () => new Set()).add(login);
      }
    }
    return map;
  };
  return key => mapGet(targets, key, () => {
    if (key === MENTION_BROADCAST_KEY) return MENTION_BROADCAST_KEY;
    if (isMentionKey(key)) {
      const choices = (names ||= buildNames()).get(key), login = choices?.size === 1 ? [...choices][0] : "";
      return login && inRoster.has(login) ? login : "";
    }
    if (typeof key === "string" && key && !/[{}\r\n]/.test(key)) {
      const span = mentionSpans(`@{${key}}`, rosterList)[0];
      return span?.all ? MENTION_BROADCAST_KEY : span?.login && inRoster.has(span.login) ? span.login : "";
    }
    return "";
  });
}

function buildStats({ records = {}, history = null, facts = [], roster = [], range = {}, now = Date.now(), marks = {}, project = null, head = "", tz = 0, note = "", measureStamp = "" } = {}) {
  const isMap = records instanceof Map, getRec = day => (isMap ? records.get(day) : records?.[day]), known = day => Boolean(getRec(day)?.series);
  const span = Math.max(1, Math.min(400, Math.trunc(Number(range?.days)) || 30));
  const to = typeof range?.to === "string" && DAY_KEY.test(range.to) ? range.to : dayKey(now);
  const from = addDays(to, -(span - 1)), previousTo = addDays(from, -1), previousFrom = addDays(from, -span);
  const rangeDays = dayRange(from, to), previousDays = dayRange(previousFrom, previousTo), yearFrom = addDays(to, -370);
  const told = typeof history === "string", pastCounted = !told || dayRange(maxDay(history, yearFrom), from).every(known);

  const rosterList = [], seenRoster = new Set();
  for (const raw of roster || []) {
    const item = typeof raw === "string" ? { id: raw, label: raw } : raw;
    if (validLogin(item?.id) && !seenRoster.has(item.id)) { seenRoster.add(item.id); rosterList.push(item); }
  }
  const rosterIds = rosterList.map(i => i.id), inRoster = new Set(rosterIds), agentAccountIds = new Set(rosterList.filter(i => i.agent === true).map(i => i.id));
  const sinceMap = new Map(rosterList.map(i => [i.id, memberSinceDay(i)]));
  const agentPage = memo(p => Boolean(marks?.agentPage?.(p)), () => false), kept = memo(p => Boolean(marks?.kept?.(p)), () => false);
  const placeOf = memo(p => { const f = marks?.place?.(p); return typeof f === "string" && f ? f : p; }, p => p);
  const resolveMention = mentionResolver(rosterList, inRoster);

  const factsByDay = new Map(), firstSeen = new Map(), keyMap = new Map(), measured = new Map();
  let firstKnown = "";
  const noteFirst = (day, id = "") => { if (DAY_KEY.test(day)) { firstKnown = minDay(firstKnown, day); if (validLogin(id)) firstSeen.set(id, minDay(firstSeen.get(id) || "", day)); } };
  for (const [day, rec] of isMap ? records : Object.entries(records || {})) {
    if (told ? DAY_KEY.test(day) && known(day) : hasHistory(day, rec)) firstKnown = minDay(firstKnown, day);
    if (!hasHistory(day, rec)) continue;
    for (const [id, data] of Object.entries(rec?.series || {})) {
      if (validLogin(id) && data && (num(data.commits) > 0 || num(data.files) > 0 || Object.keys(data.pages || {}).length > 0 || (isArr(data.mentions) && data.mentions.length > 0))) noteFirst(day, id);
    }
  }
  if (told) firstKnown = maxDay(firstKnown, history);
  for (const fact of facts || []) {
    if (!Number.isFinite(fact?.at)) continue;
    const day = dayKey(fact.at);
    mapGet(factsByDay, day, () => []).push(fact);
    noteFirst(day, fact.login);
  }
  const linkInto = (links, a, b, kind, count = 1) => {
    if (!validLogin(a) || !validLogin(b) || a === b || agentAccountIds.has(a) || agentAccountIds.has(b)) return;
    const kinds = mapGet(links, pairKey(a, b), () => ({}));
    kinds[kind] = (kinds[kind] || 0) + count;
  };
  const noticeInto = (notices, metricsOf, id, kind, count = 1) => {
    if (!validLogin(id)) return;
    metricsOf(id).notices += count;
    mapGet(notices, id, zeroNotices)[kind] += count;
  };

  function measureRecord(rec) {
    const pageSets = [new Map(), new Map(), new Map()], editors = new Map();
    const out = { series: new Map(), pageSets, folders: new Map(), links: new Map(), notices: new Map(), hours: new Map(), terms: new Map(), aliases: new Map() };
    const metricsOf = id => mapGet(out.series, id, () => emptyMetrics(METRICS)), setOf = (m, id) => mapGet(m, id, () => new Set());
    const noteAlias = raw => { if (typeof raw === "string" && raw) { const moved = placeOf(raw); if (moved !== raw) out.aliases.set(pathKey(raw), pathKey(moved)); } };
    for (const [id, data] of Object.entries(rec?.series || {})) {
      const m = metricsOf(id);
      m.commits += num(data?.commits);
      m.files += num(data?.files);
      if (isArr(data?.hours)) out.hours.set(id, data.hours.slice(0, 24).map(num));
      if (isArr(data?.terms) && data.terms.length) out.terms.set(id, data.terms);
      const pageFlags = new Map();
      for (const [recorded, entry] of Object.entries(data?.pages || {})) {
        noteAlias(recorded);
        const path = placeOf(recorded);
        if (!isArr(entry) || entry.length !== FLAGS + 1 || kept(path)) continue;
        const [ta, tr, sa, sr, ba, br, aa, ar, flags] = entry.map(num);
        const agent = flags & AGENT_KNOWN ? Boolean(flags & AGENT_PAGE) || agentFolderOf(recorded) !== null || agentFolderOf(path) !== null : agentPage(path);
        pageFlags.set(recorded, agent);
        const words = ta + (agent ? 0 : sa), agentWords = aa + (agent ? sa + ba : 0), bulkWords = agent ? 0 : ba;
        m.words += words;
        m.removed += tr + (agent ? 0 : sr);
        m.agentWords += agentWords;
        m.agentRemoved += ar + (agent ? sr + br : 0);
        m.bulkWords += bulkWords;
        m.bulkRemoved += agent ? 0 : br;
        if (flags & CREATED) m.created++;
        if (flags & DELETED) m.deleted++;
        const member = Boolean(flags & TYPED) || (!agent && Boolean(flags & SMALL));
        const byAgent = Boolean(flags & ASSISTED) || (agent && Boolean(flags & (SMALL | BULK)));
        const bulk = !agent && Boolean(flags & BULK);
        if (member || byAgent || bulk) setOf(pageSets[0], id).add(path);
        if (byAgent) setOf(pageSets[1], id).add(path);
        if (bulk) setOf(pageSets[2], id).add(path);
        if (member && validLogin(id) && !agentAccountIds.has(id)) setOf(editors, path).add(id);
        if (member || byAgent || bulk || (flags & (CREATED | DELETED))) {
          const item = mapGet(mapGet(out.folders, id, () => new Map()), folderOf(path), () => ({ pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 }));
          item.pages.add(path);
          item.words += words;
          item.agentWords += agentWords;
          item.bulkWords += bulkWords;
          item.changes++;
        }
      }
      for (const entry of isArr(data?.mentions) ? data.mentions : []) {
        if (!isArr(entry) || entry.length < 5 || typeof entry[0] !== "string" || typeof entry[1] !== "string") continue;
        noteAlias(entry[0]);
        const path = placeOf(entry[0]), target = resolveMention(entry[1]), typed = num(entry[2]), small = num(entry[3]), every = typed + small + num(entry[4]);
        if (!every || !target || target === id || kept(path)) continue;
        const isAgent = pageFlags.has(entry[0]) ? pageFlags.get(entry[0]) : agentPage(path), human = typed + (isAgent ? 0 : small);
        m.mentions += human;
        const reached = target === "all" ? rosterIds.filter(o => o !== id && !agentAccountIds.has(o)) : [target];
        for (const o of reached) { metricsOf(o).mentioned += every; noticeInto(out.notices, metricsOf, o, "mention", every); }
        if (target !== "all" && human > 0) linkInto(out.links, id, target, "mention", human);
      }
    }
    const together = new Map();
    for (const [path, ids] of editors) {
      if (agentFolderOf(path) !== null) continue;
      const list = [...ids].sort();
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) { const k = pairKey(list[a], list[b]); together.set(k, Math.min(COEDIT_MAX, (together.get(k) || 0) + 1)); }
      }
    }
    for (const [k, c] of together) { const [a, b] = k.split("\0"); linkInto(out.links, a, b, "coedit", c); }
    const union = map => { const s = new Set(); for (const set of map.values()) for (const p of set) s.add(p); return s; };
    return { ...out, allSets: pageSets.map(union) };
  }

  const EMPTY_PART = measureRecord(null);
  function recordPart(rec) {
    if (typeof measureStamp === "string" && measureStamp) {
      const hit = measuredRecords.get(rec);
      if (hit?.stamp === measureStamp) return hit.part;
      const part = measureRecord(rec);
      measuredRecords.set(rec, { stamp: measureStamp, part });
      return part;
    }
    return measureRecord(rec);
  }
  const measure = day => mapGet(measured, day, () => {
    const part = known(day) ? recordPart(getRec(day)) : EMPTY_PART;
    for (const [f, t] of part.aliases) keyMap.set(f, t);
    const out = {
      day, series: new Map(), pageSets: part.pageSets, allSets: part.allSets, folders: part.folders,
      links: new Map(), notices: new Map(), hours: part.hours, terms: part.terms,
    };
    for (const [id, m] of part.series) out.series.set(id, { ...m });
    for (const [k, v] of part.links) out.links.set(k, { ...v });
    for (const [id, v] of part.notices) out.notices.set(id, { ...v });
    const metricsOf = id => mapGet(out.series, id, () => emptyMetrics(METRICS));
    for (const fact of factsByDay.get(day) || []) {
      const m = metricsOf(fact.login), to = isArr(fact.to) ? fact.to : [];
      const fan = (nKind, lKind) => { for (const o of to) { if (nKind) noticeInto(out.notices, metricsOf, o, nKind); if (lKind) linkInto(out.links, fact.login, o, lKind); } };
      if (fact.type === "mention") {
        m.mentions += num(fact.n) || to.length;
        for (const o of to) { metricsOf(o).mentioned++; noticeInto(out.notices, metricsOf, o, "mention"); }
        for (const o of isArr(fact.named) ? fact.named : to) linkInto(out.links, fact.login, o, "mention");
      } else if (fact.type === "task") { m.tasksCreated++; if (to.length) m.assigned++; fan("assignment", "assign"); }
      else if (FACT_MAP[fact.type]) { const [metric, nKind, lKind] = FACT_MAP[fact.type]; m[metric]++; if (nKind || lKind) fan(nKind, lKind); }
    }
    const total = emptyMetrics(METRICS);
    let anyActive = false;
    for (const [id, m] of out.series) {
      PAGE_KEYS.forEach((k, i) => { m[k] = out.pageSets[i].get(id)?.size || 0; });
      m.decisions = m.decisionsStarted + m.votes + m.decisionsClosed;
      m.activeDays = ACTIVE.some(k => m[k] > 0) ? 1 : 0;
      if (m.activeDays) anyActive = true;
      addMetrics(total, m);
    }
    PAGE_KEYS.forEach((k, i) => { total[k] = part.allSets[i].size; });
    total.activeDays = anyActive ? 1 : 0;
    out.total = total;
    return out;
  });

  const totalsOf = list => {
    const series = new Map(), sets = PAGE_KEYS.map(() => new Map()), totals = PAGE_KEYS.map(() => new Set()), total = emptyMetrics(METRICS);
    for (const day of list) {
      const data = measure(day);
      for (const [id, m] of data.series) addMetrics(mapGet(series, id, () => emptyMetrics(METRICS)), m);
      addMetrics(total, data.total);
      data.pageSets.forEach((src, i) => { for (const [id, s] of src) { const dst = mapGet(sets[i], id, () => new Set()); for (const p of s) dst.add(p); } });
      data.allSets.forEach((s, i) => { for (const p of s) totals[i].add(p); });
    }
    for (const [id, m] of series) PAGE_KEYS.forEach((k, i) => { m[k] = sets[i].get(id)?.size || 0; });
    PAGE_KEYS.forEach((k, i) => { total[k] = totals[i].size; });
    return { total, series };
  };

  const current = totalsOf(rangeDays), metricsOf = (d, id) => d.series.get(id) || emptyMetrics(METRICS), daysOf = (list, id) => list.map(day => metricsOf(measure(day), id));
  const ids = new Set(rosterIds);
  for (const [id, m] of current.series) if (METRICS.some(k => m[k] > 0)) ids.add(id);
  const startDay = id => {
    const since = sinceMap.get(id) || "", seen = firstSeen.get(id) || "", start = minDay(since, seen);
    return pastCounted || start === since ? start : firstKnown;
  };
  const memberWindow = (id, wFrom, wTo) => {
    const base = firstKnown ? maxDay(wFrom, firstKnown) : wFrom, mStart = startDay(id), start = mStart ? maxDay(base, mStart) : base;
    return start > wTo ? [] : dayRange(start, wTo);
  };
  const scores = new Map([...ids].map(id => [id, scoreOf(daysOf(memberWindow(id, from, to), id), SCORE)]));
  const rosterById = new Map(rosterList.map(i => [i.id, i]));
  const labelOf = id => { const l = rosterById.get(id)?.label; return typeof l === "string" && l.trim() ? l.trim() : id; };
  const order = (a, b) => scores.get(b).score - scores.get(a).score || labelOf(a).localeCompare(labelOf(b));
  const seriesIds = [...rosterIds.filter(id => ids.has(id)).sort(order), ...[...ids].filter(id => !inRoster.has(id)).sort(order)];
  const bySeries = fill => Object.fromEntries(seriesIds.map(id => [id, fill(id)])), averaged = list => Math.round(mean(list));
  const humanRosterIds = rosterIds.filter(id => !agentAccountIds.has(id));
  const basePool = humanRosterIds.length ? humanRosterIds : seriesIds.filter(id => id !== "" && !agentAccountIds.has(id));
  const anyStartKnown = basePool.some(id => Boolean(startDay(id)));
  const activePool = (day, fallbackEmpty) => {
    if (!basePool.length || (firstKnown && day < firstKnown)) return [];
    const active = basePool.filter(id => { const s = startDay(id); return s ? s <= day : !anyStartKnown; });
    return active.length ? active : (fallbackEmpty && firstKnown ? [] : basePool);
  };

  const counted = new Set(activePool(to, false));
  const series = seriesIds.map(id => {
    const item = rosterById.get(id);
    return { id, label: labelOf(id), hue: inRoster.has(id) ? num(item?.hue) : personColor(id, rosterList), roster: inRoster.has(id), counted: counted.has(id), ...(item?.agent === true ? { agent: true } : {}) };
  });
  const days = rangeDays.map(day => { const d = measure(day); return { day, total: d.total, series: bySeries(id => metricsOf(d, id)) }; });
  const totals = { total: current.total, series: bySeries(id => current.series.get(id) || emptyMetrics(METRICS)) };
  let previous = null, previousScores = null;
  if (previousDays.every(known) && firstKnown && previousTo >= firstKnown) {
    const before = totalsOf(previousDays), scored = bySeries(id => scoreOf(daysOf(memberWindow(id, previousFrom, previousTo), id), SCORE).score);
    previous = { total: before.total, series: bySeries(id => before.series.get(id) || emptyMetrics(METRICS)) };
    previousScores = { total: averaged(activePool(previousTo, false).map(id => scored[id] ?? 0)), series: scored };
  }

  const dims = SCORE.dimensions, curve = curveOf(SCORE), week = SCORE.week > 0 ? SCORE.week : 7, rollFrom = addDays(from, -6), rollDays = dayRange(rollFrom, to);
  const daily = bySeries(id => rangeDays.map(day => ((firstKnown && day < firstKnown) || (startDay(id) && day < startDay(id)) ? 0 : dayScoreOf(metricsOf(measure(day), id), SCORE))));
  const rolling = bySeries(id => {
    const out = new Array(rangeDays.length).fill(0);
    if (!firstKnown || to < firstKnown) return out;
    const effStart = startDay(id) ? maxDay(maxDay(rollFrom, firstKnown), startDay(id)) : maxDay(rollFrom, firstKnown);
    const startIdx = effStart <= to ? rollDays.findIndex(day => day >= effStart) : -1;
    if (startIdx < 0) return out;
    const sums = new Array(dims.length).fill(0), vecs = new Array(rollDays.length);
    for (let i = startIdx; i < rollDays.length; i++) {
      const m = metricsOf(measure(rollDays[i]), id);
      vecs[i] = dims.map((dim, d) => {
        const amt = (dim.terms || []).reduce((s, [k, w]) => s + (Number(w) || 0) * num(m[k]), 0), cap = capOf(dim), v = cap === null ? amt : Math.min(cap, amt);
        sums[d] += v;
        return v;
      });
      if (i - 7 >= startIdx) for (let d = 0; d < dims.length; d++) sums[d] = Math.max(0, sums[d] - vecs[i - 7][d]);
      if (i >= 6) {
        const win = Math.min(7, i - startIdx + 1);
        let pts = 0;
        for (let d = 0; d < dims.length; d++) pts += (Number(dims[d].weight) || 0) * shareOf(curve, (sums[d] * week) / win, Number(dims[d].reference));
        out[i - 6] = Math.round(pts);
      }
    }
    return out;
  });
  const avgSeries = src => rangeDays.map((day, idx) => averaged(activePool(day, true).map(id => (src[id] || [])[idx] || 0)));

  const folderTotals = new Map(), folderSeries = new Map(), termsTotal = [], termsSeries = new Map(), dayTermMaps = new Map();
  const hoursTotal = zeroHours(), hoursSeries = new Map(), linkKinds = new Map(), notices = new Map(), names = nameTerms(rosterList);
  const rank = list => rankTerms(list, { max: TERMS_RANGE, exclude: names, keyMap });
  const addFolder = (map, place, item) => {
    const f = mapGet(map, place, () => ({ pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 }));
    for (const p of item.pages) f.pages.add(p);
    f.words += item.words;
    f.agentWords += item.agentWords;
    f.bulkWords += item.bulkWords;
    f.changes += item.changes;
  };
  for (const day of rangeDays) {
    const data = measure(day), wd = weekdayOf(day);
    for (const [id, folders] of data.folders) { const target = mapGet(folderSeries, id, () => new Map()); for (const [place, item] of folders) { addFolder(target, place, item); addFolder(folderTotals, place, item); } }
    if (data.terms.size) { for (const [id, list] of data.terms) { termsTotal.push(list); mapGet(termsSeries, id, () => []).push(list); } dayTermMaps.set(day, data.terms); }
    for (const [id, hrs] of data.hours) { const s = mapGet(hoursSeries, id, zeroHours); hrs.forEach((c, h) => { hoursTotal[wd][h] += c; s[wd][h] += c; }); }
    for (const [k, kinds] of data.links) { const f = mapGet(linkKinds, k, () => ({})); for (const [kind, c] of Object.entries(kinds)) f[kind] = (f[kind] || 0) + c; }
    for (const [id, kinds] of data.notices) { const f = mapGet(notices, id, zeroNotices); for (const n of NOTICE_KINDS) f[n] += kinds[n]; }
  }
  const keywordDays = {}, seriesKeywords = {};
  for (const [day, terms] of dayTermMaps) defineLazy(keywordDays, day, () => ({ total: rank([...terms.values()]), series: Object.fromEntries([...terms].map(([id, list]) => [id, rank([list])])) }));
  for (const id of seriesIds) defineLazy(seriesKeywords, id, () => rank(termsSeries.get(id) || []));
  const topFolders = map => [...map]
    .map(([path, i]) => ({ path, pages: i.pages.size, words: i.words, agentWords: i.agentWords, bulkWords: i.bulkWords, changes: i.changes }))
    .sort((a, b) => b.changes - a.changes || b.pages - a.pages || (b.words + b.agentWords + b.bulkWords) - (a.words + a.agentWords + a.bulkWords) || a.path.localeCompare(b.path))
    .slice(0, FOLDERS_MAX);
  const links = [...linkKinds].map(([key, kinds]) => { const [a, b] = key.split("\0"); return { a, b, weight: linkWeight(kinds, LINK_WEIGHTS), kinds }; })
    .sort((x, y) => y.weight - x.weight || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));

  const heat = [];
  if (firstKnown) {
    for (const day of dayRange(maxDay(firstKnown, yearFrom), to)) {
      if (!known(day)) continue;
      const data = measure(day), scored = {};
      for (const [id, m] of data.series) scored[id] = dayScoreOf(m, SCORE);
      const pool = activePool(day, true), dayPool = pool.length ? pool : Object.keys(scored).filter(id => id !== "" && !agentAccountIds.has(id));
      heat.push({
        day, total: averaged(dayPool.map(id => scored[id] || 0)), series: scored,
        active: { total: data.total.activeDays > 0, series: Object.fromEntries([...data.series].map(([id, m]) => [id, m.activeDays > 0])) },
      });
    }
  }

  const taskInfo = project?.tasks || {}, done = num(taskInfo.done), canceled = num(taskInfo.canceled), taskTotal = num(taskInfo.total);
  return {
    version: 1, generatedAt: now, tz, head: String(head || ""), range: { days: span, from, to, previousFrom, previousTo },
    series, metrics: [...METRICS], days, totals, previous,
    scores: {
      table: SCORE, total: averaged([...counted].map(id => scores.get(id).score)),
      series: Object.fromEntries(seriesIds.map(id => [id, scores.get(id)])), own: null, previous: previousScores,
      daily: { total: avgSeries(daily), series: daily }, rolling: { total: avgSeries(rolling), series: rolling },
    },
    folders: { total: topFolders(folderTotals), series: bySeries(id => topFolders(folderSeries.get(id) || new Map())) },
    keywords: { total: rank(termsTotal), series: seriesKeywords, days: keywordDays },
    hours: { total: hoursTotal, series: bySeries(id => hoursSeries.get(id) || zeroHours()) },
    links, notices: { series: bySeries(id => notices.get(id) || zeroNotices()) },
    project: {
      build: String(project?.build || ""), pages: num(project?.pages), commits: current.total.commits,
      contributors: seriesIds.filter(id => id !== "" && totals.series[id].activeDays > 0).length,
      tasks: {
        total: taskTotal, open: num(taskInfo.open), done, canceled, byStatus: { ...taskInfo.byStatus },
        created: current.total.tasksCreated, completed: current.total.tasksDone, overdue: num(taskInfo.overdue),
        rate: taskTotal - canceled > 0 ? done / (taskTotal - canceled) : 0,
      },
      reviews: { waiting: num(project?.reviews?.waiting) }, decisions: { open: num(project?.decisions?.open) },
      release: project?.release && typeof project.release === "object" ? { title: String(project.release.title || ""), at: project.release.at ?? "" } : null,
    },
    coverage: { from: firstKnown, missing: rangeDays.filter(day => !known(day)), estimated: [], note: String(note || "") },
    heat,
  };
}

function statsView(result, { series = null, keywords = true } = {}) {
  const emptyKw = { total: [], series: {}, days: {} };
  if (typeof series !== "string") return keywords === false ? { ...result, keywords: emptyKw } : result;
  const pick = map => (map && Object.hasOwn(map, series) ? { [series]: map[series] } : {});
  const scope = obj => (obj ? { ...obj, series: pick(obj.series) } : null);
  const scopedDays = {};
  if (keywords !== false && result.keywords?.days) {
    for (const day of Object.keys(result.keywords.days)) defineLazy(scopedDays, day, () => scope(result.keywords.days[day]));
  }
  return {
    ...result,
    series: result.series.filter(item => item.id === series),
    days: result.days.map(scope), totals: scope(result.totals), previous: scope(result.previous),
    scores: { ...scope(result.scores), previous: scope(result.scores.previous), daily: scope(result.scores.daily), rolling: scope(result.scores.rolling) },
    folders: scope(result.folders), keywords: keywords === false ? emptyKw : { ...scope(result.keywords), days: scopedDays },
    hours: scope(result.hours), links: result.links.filter(item => item.a === series || item.b === series),
    notices: { series: pick(result.notices.series) },
    heat: result.heat.map(item => ({ ...scope(item), active: scope(item.active) })),
  };
}
module.exports = { buildStats, statsView };
