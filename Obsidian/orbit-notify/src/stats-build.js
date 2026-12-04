"use strict";
const { rankTerms, pathKey, dayKey, addDays, dayRange, weekdayOf, emptyMetrics, addMetrics, scoreOf, dayScoreOf, linkWeight, capOf, curveOf, shareOf } = require("../../orbit-collab-core/stats");
const { agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-collab-core/person-style");
const { mentionSpans } = require("../../orbit-core/collab/mentions");
const { validLogin } = require("../../orbit-core/runtime/login");
const { METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS, CREATED, DELETED, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, FLAGS, TERMS_RANGE, DAY_KEY, MENTION_BROADCAST_KEY, num, mentionKeyOf, isMentionKey } = require("./stats-records");

const FOLDERS_MAX = 12, COEDIT_MAX = 5, measuredRecords = new WeakMap();
const folderOf = path => String(path || "").split("/").slice(0, -1).slice(0, 2).join("/");
const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
const mean = vals => (vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0);
const minDay = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const maxDay = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const mapGet = (map, key, create) => { let v = map.get(key); if (v === undefined) map.set(key, v = create()); return v; };
const memoBool = fn => { const seen = new Map(); return p => mapGet(seen, p, () => { try { return Boolean(fn?.(p)); } catch { return false; } }); };
const memoPath = fn => { const seen = new Map(); return p => mapGet(seen, p, () => { try { const f = fn?.(p); return typeof f === "string" && f ? f : p; } catch { return p; } }); };
const zeroNotices = () => Object.fromEntries(NOTICE_KINDS.map(n => [n, 0]));
const zeroHours = () => Array.from({ length: 7 }, () => new Array(24).fill(0));
const defineLazy = (obj, prop, compute) => {
  let cached = null;
  Object.defineProperty(obj, prop, { enumerable: true, configurable: true, get() { return (cached ||= compute()); } });
};

function nameTerms(roster) {
  const out = new Set();
  for (const item of roster || []) {
    for (const text of [item?.id, item?.label]) {
      if (typeof text !== "string" || !text) continue;
      const v = text.toLowerCase(); out.add(v);
      for (const p of v.split(/[^\p{L}\p{N}]+/u)) if (p) out.add(p);
    }
  }
  return out;
}
function memberSinceDay(item) {
  if (typeof item?.since === "string" && DAY_KEY.test(item.since)) return item.since;
  if (Number.isFinite(item?.joinedAt) && item.joinedAt > 0) return dayKey(item.joinedAt);
  if (typeof item?.joinedAt === "string" && item.joinedAt) {
    if (DAY_KEY.test(item.joinedAt)) return item.joinedAt;
    const p = Date.parse(item.joinedAt);
    if (Number.isFinite(p) && p > 0) return dayKey(p);
  }
  return "";
}
function hasHistory(day, rec) {
  if (!DAY_KEY.test(day) || !rec || typeof rec !== "object") return false;
  return num(rec.commits) > 0 || (typeof rec.key === "string" && rec.key !== "" && rec.key !== "0:") || (rec.series && typeof rec.series === "object" && Object.keys(rec.series).length > 0) || (Array.isArray(rec.rounds) && rec.rounds.length > 0);
}
function mentionResolver(rosterList, inRoster) {
  const targets = new Map();
  let names = null;
  const buildNames = () => {
    const map = new Map();
    for (const m of rosterList) {
      const login = String(m?.id || m?.login || "").toLowerCase();
      if (!validLogin(login)) continue;
      for (const n of [login, m.label, m.alias, ...(Array.isArray(m.aliases) ? m.aliases : [])]) {
        if (typeof n === "string" && n.trim()) mapGet(map, mentionKeyOf(n.trim().normalize("NFKC").toLowerCase()), () => new Set()).add(login);
      }
    }
    return map;
  };
  return key => mapGet(targets, key, () => {
    if (key === MENTION_BROADCAST_KEY) return MENTION_BROADCAST_KEY;
    if (isMentionKey(key)) {
      const choices = (names ||= buildNames()).get(key);
      const login = choices?.size === 1 ? [...choices][0] : "";
      return login && inRoster.has(login) ? login : "";
    }
    if (typeof key === "string" && key && !/[{}\r\n]/.test(key)) {
      const span = mentionSpans(`@{${key}}`, rosterList)[0];
      return span?.all ? MENTION_BROADCAST_KEY : span?.login && inRoster.has(span.login) ? span.login : "";
    }
    return "";
  });
}

function buildStats({ records = {}, facts = [], roster = [], range = {}, now = Date.now(), marks = {}, project = null, head = "", tz = 0, note = "", measureStamp = "" } = {}) {
  const isMap = records instanceof Map;
  const getRec = day => (isMap ? records.get(day) : records?.[day]);
  const known = day => Boolean(getRec(day)?.series);
  const span = Math.max(1, Math.min(400, Math.trunc(Number(range?.days)) || 30));
  const to = typeof range?.to === "string" && DAY_KEY.test(range.to) ? range.to : dayKey(now);
  const from = addDays(to, -(span - 1)), previousTo = addDays(from, -1), previousFrom = addDays(from, -span);
  const rangeDays = dayRange(from, to), previousDays = dayRange(previousFrom, previousTo);

  const rosterList = [], seenRoster = new Set();
  for (const raw of roster || []) {
    const item = typeof raw === "string" ? { id: raw, label: raw } : raw;
    if (validLogin(item?.id) && !seenRoster.has(item.id)) { seenRoster.add(item.id); rosterList.push(item); }
  }
  const rosterIds = rosterList.map(i => i.id), inRoster = new Set(rosterIds);
  const agentAccountIds = new Set(rosterList.filter(i => i.agent === true).map(i => i.id));
  const sinceMap = new Map(rosterList.map(i => [i.id, memberSinceDay(i)]));
  const agentPage = memoBool(marks?.agentPage), kept = memoBool(marks?.kept), placeOf = memoPath(marks?.place);
  const resolveMention = mentionResolver(rosterList, inRoster);

  const factsByDay = new Map(), firstSeen = new Map(), keyMap = new Map(), measured = new Map();
  let firstKnown = "";
  const noteFirst = (day, id = "") => {
    if (!DAY_KEY.test(day)) return;
    firstKnown = minDay(firstKnown, day);
    if (validLogin(id)) firstSeen.set(id, minDay(firstSeen.get(id) || "", day));
  };
  for (const [day, rec] of isMap ? records : Object.entries(records || {})) {
    if (!hasHistory(day, rec)) continue;
    firstKnown = minDay(firstKnown, day);
    for (const [id, data] of Object.entries(rec?.series || {})) {
      if (validLogin(id) && data && (num(data.commits) > 0 || num(data.files) > 0 || Object.keys(data.pages || {}).length > 0 || (Array.isArray(data.mentions) && data.mentions.length > 0))) noteFirst(day, id);
    }
  }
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
    const out = { series: new Map(), pages: new Map(), agentPages: new Map(), bulkPages: new Map(), folders: new Map(), links: new Map(), notices: new Map(), hours: new Map(), terms: new Map(), aliases: new Map() };
    const metricsOf = id => mapGet(out.series, id, () => emptyMetrics(METRICS));
    const setOf = (map, id) => mapGet(map, id, () => new Set());
    const noteAlias = raw => { if (typeof raw === "string" && raw) { const moved = placeOf(raw); if (moved !== raw) out.aliases.set(pathKey(raw), pathKey(moved)); } };
    const editors = new Map();
    for (const [id, data] of Object.entries(rec?.series || {})) {
      const m = metricsOf(id);
      m.commits += num(data?.commits); m.files += num(data?.files);
      if (Array.isArray(data?.hours)) out.hours.set(id, data.hours.slice(0, 24).map(num));
      if (Array.isArray(data?.terms) && data.terms.length) out.terms.set(id, data.terms);
      const pageFlags = new Map();
      for (const [recorded, entry] of Object.entries(data?.pages || {})) {
        noteAlias(recorded);
        const path = placeOf(recorded);
        if (!Array.isArray(entry) || entry.length !== FLAGS + 1 || kept(path)) continue;
        const [ta, tr, sa, sr, ba, br, aa, ar, flags] = entry.map(num);
        const agent = flags & AGENT_KNOWN ? Boolean(flags & AGENT_PAGE) || agentFolderOf(recorded) !== null || agentFolderOf(path) !== null : agentPage(path);
        pageFlags.set(recorded, agent);
        const words = ta + (agent ? 0 : sa), removed = tr + (agent ? 0 : sr), agentWords = aa + (agent ? sa + ba : 0), agentRemoved = ar + (agent ? sr + br : 0), bulkWords = agent ? 0 : ba;
        m.words += words; m.removed += removed; m.agentWords += agentWords; m.agentRemoved += agentRemoved; m.bulkWords += bulkWords; m.bulkRemoved += agent ? 0 : br;
        if (flags & CREATED) m.created++;
        if (flags & DELETED) m.deleted++;
        const member = Boolean(flags & TYPED) || (!agent && Boolean(flags & SMALL));
        const byAgent = Boolean(flags & ASSISTED) || (agent && Boolean(flags & (SMALL | BULK)));
        const bulk = !agent && Boolean(flags & BULK);
        if (member || byAgent || bulk) setOf(out.pages, id).add(path);
        if (byAgent) setOf(out.agentPages, id).add(path);
        if (bulk) setOf(out.bulkPages, id).add(path);
        if (member && validLogin(id) && !agentAccountIds.has(id)) setOf(editors, path).add(id);
        if (member || byAgent || bulk || (flags & (CREATED | DELETED))) {
          const item = mapGet(mapGet(out.folders, id, () => new Map()), folderOf(path), () => ({ pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 }));
          item.pages.add(path); item.words += words; item.agentWords += agentWords; item.bulkWords += bulkWords; item.changes++;
        }
      }
      for (const entry of Array.isArray(data?.mentions) ? data.mentions : []) {
        if (!Array.isArray(entry) || entry.length < 5 || typeof entry[0] !== "string" || typeof entry[1] !== "string") continue;
        noteAlias(entry[0]);
        const path = placeOf(entry[0]), target = resolveMention(entry[1]), typed = num(entry[2]), small = num(entry[3]), every = typed + small + num(entry[4]);
        if (!every || !target || target === id || kept(path)) continue;
        const isAgent = pageFlags.has(entry[0]) ? pageFlags.get(entry[0]) : agentPage(path);
        const human = typed + (isAgent ? 0 : small);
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
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) { const k = pairKey(list[a], list[b]); together.set(k, Math.min(COEDIT_MAX, (together.get(k) || 0) + 1)); }
    }
    for (const [k, c] of together) { const [a, b] = k.split("\u0000"); linkInto(out.links, a, b, "coedit", c); }
    const union = map => { const s = new Set(); for (const set of map.values()) for (const p of set) s.add(p); return s; };
    return { ...out, allPages: union(out.pages), allAgentPages: union(out.agentPages), allBulkPages: union(out.bulkPages) };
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
    const out = { day, series: new Map(), pages: part.pages, agentPages: part.agentPages, bulkPages: part.bulkPages, folders: part.folders, links: new Map(), notices: new Map(), hours: part.hours, terms: part.terms, allPages: part.allPages, allAgentPages: part.allAgentPages, allBulkPages: part.allBulkPages };
    for (const [id, m] of part.series) out.series.set(id, { ...m });
    for (const [k, v] of part.links) out.links.set(k, { ...v });
    for (const [id, v] of part.notices) out.notices.set(id, { ...v });
    const metricsOf = id => mapGet(out.series, id, () => emptyMetrics(METRICS));
    for (const fact of factsByDay.get(day) || []) {
      const m = metricsOf(fact.login), to = Array.isArray(fact.to) ? fact.to : [];
      const fan = (nKind, lKind) => { for (const o of to) { if (nKind) noticeInto(out.notices, metricsOf, o, nKind); if (lKind) linkInto(out.links, fact.login, o, lKind); } };
      switch (fact.type) {
        case "thread": m.comments++; break;
        case "reply": m.comments++; fan("reply", "reply"); break;
        case "resolved": m.resolved++; break;
        case "mention":
          m.mentions += num(fact.n) || to.length;
          for (const o of to) { metricsOf(o).mentioned++; noticeInto(out.notices, metricsOf, o, "mention"); }
          for (const o of Array.isArray(fact.named) ? fact.named : to) linkInto(out.links, fact.login, o, "mention");
          break;
        case "decision": m.decisionsStarted++; fan("vote", ""); break;
        case "vote": m.votes++; fan("", "vote"); break;
        case "closed": m.decisionsClosed++; break;
        case "review": m.reviewRequests++; fan("review", "review"); break;
        case "approved": case "changes": m.reviews++; fan("verdict", "review"); break;
        case "task": m.tasksCreated++; if (to.length) m.assigned++; fan("assignment", "assign"); break;
        case "assigned": m.assigned++; fan("assignment", "assign"); break;
        case "completed": m.tasksDone++; break;
      }
    }
    const total = emptyMetrics(METRICS);
    let anyActive = false;
    for (const [id, m] of out.series) {
      m.pages = out.pages.get(id)?.size || 0; m.agentPages = out.agentPages.get(id)?.size || 0; m.bulkPages = out.bulkPages.get(id)?.size || 0;
      m.decisions = m.decisionsStarted + m.votes + m.decisionsClosed;
      m.activeDays = ACTIVE.some(k => m[k] > 0) ? 1 : 0;
      if (m.activeDays) anyActive = true;
      addMetrics(total, m);
    }
    total.pages = part.allPages.size; total.agentPages = part.allAgentPages.size; total.bulkPages = part.allBulkPages.size; total.activeDays = anyActive ? 1 : 0;
    out.total = total;
    return out;
  });

  const totalsOf = list => {
    const series = new Map(), sets = [new Map(), new Map(), new Map()], totals = [new Set(), new Set(), new Set()], total = emptyMetrics(METRICS);
    for (const day of list) {
      const data = measure(day);
      for (const [id, m] of data.series) addMetrics(mapGet(series, id, () => emptyMetrics(METRICS)), m);
      [data.pages, data.agentPages, data.bulkPages].forEach((src, i) => { for (const [id, s] of src) { const dst = mapGet(sets[i], id, () => new Set()); for (const p of s) dst.add(p); } });
      addMetrics(total, data.total);
      [data.allPages, data.allAgentPages, data.allBulkPages].forEach((s, i) => { for (const p of s) totals[i].add(p); });
    }
    for (const [id, m] of series) { m.pages = sets[0].get(id)?.size || 0; m.agentPages = sets[1].get(id)?.size || 0; m.bulkPages = sets[2].get(id)?.size || 0; }
    total.pages = totals[0].size; total.agentPages = totals[1].size; total.bulkPages = totals[2].size;
    return { total, series };
  };

  const current = totalsOf(rangeDays), metricsOf = (d, id) => d.series.get(id) || emptyMetrics(METRICS), daysOf = (list, id) => list.map(day => metricsOf(measure(day), id));
  const ids = new Set(rosterIds);
  for (const [id, m] of current.series) if (METRICS.some(k => m[k] > 0)) ids.add(id);
  const startDay = id => minDay(sinceMap.get(id) || "", firstSeen.get(id) || "");
  const memberWindow = (id, wFrom, wTo) => {
    const base = firstKnown ? maxDay(wFrom, firstKnown) : wFrom, mStart = startDay(id), start = mStart ? maxDay(base, mStart) : base;
    return start > wTo ? [] : dayRange(start, wTo);
  };
  const scores = new Map([...ids].map(id => [id, scoreOf(daysOf(memberWindow(id, from, to), id), SCORE)]));
  const rosterById = new Map(rosterList.map(i => [i.id, i]));
  const labelOf = id => { const l = rosterById.get(id)?.label; return typeof l === "string" && l.trim() ? l.trim() : id; };
  const order = (a, b) => scores.get(b).score - scores.get(a).score || labelOf(a).localeCompare(labelOf(b));
  const seriesIds = [...rosterIds.filter(id => ids.has(id)).sort(order), ...[...ids].filter(id => !inRoster.has(id)).sort(order)];
  const series = seriesIds.map(id => { const item = rosterById.get(id); return { id, label: labelOf(id), hue: inRoster.has(id) ? num(item?.hue) : personColor(id, rosterList), roster: inRoster.has(id), ...(item?.agent === true ? { agent: true } : {}) }; });
  const bySeries = fill => Object.fromEntries(seriesIds.map(id => [id, fill(id)]));
  const averaged = list => Math.round(mean(list));
  const humanRosterIds = rosterIds.filter(id => !agentAccountIds.has(id));
  const basePool = humanRosterIds.length ? humanRosterIds : seriesIds.filter(id => id !== "" && !agentAccountIds.has(id));
  const anyStartKnown = basePool.some(id => Boolean(startDay(id)));
  const activePool = (day, fallbackEmpty) => {
    if (!basePool.length || (firstKnown && day < firstKnown)) return [];
    const active = basePool.filter(id => { const s = startDay(id); return s ? s <= day : !anyStartKnown; });
    return active.length ? active : (fallbackEmpty && firstKnown ? [] : basePool);
  };

  const days = rangeDays.map(day => { const d = measure(day); return { day, total: d.total, series: bySeries(id => metricsOf(d, id)) }; });
  const totals = { total: current.total, series: bySeries(id => current.series.get(id) || emptyMetrics(METRICS)) };
  let previous = null, previousScores = null;
  if (previousDays.every(known) && firstKnown && previousTo >= firstKnown) {
    const before = totalsOf(previousDays), scored = bySeries(id => scoreOf(daysOf(memberWindow(id, previousFrom, previousTo), id), SCORE).score);
    previous = { total: before.total, series: bySeries(id => before.series.get(id) || emptyMetrics(METRICS)) };
    previousScores = { total: averaged(activePool(previousTo, false).map(id => scored[id] ?? 0)), series: scored };
  }

  const dims = SCORE.dimensions, curve = curveOf(SCORE), week = SCORE.week > 0 ? SCORE.week : 7, rollFrom = addDays(from, -6), rollDays = dayRange(rollFrom, to);
  const daily = bySeries(id => rangeDays.map(day => (firstKnown && day < firstKnown) || (startDay(id) && day < startDay(id)) ? 0 : dayScoreOf(metricsOf(measure(day), id), SCORE)));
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
        sums[d] += v; return v;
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

  const folderTotals = new Map(), folderSeries = new Map(), termsTotal = [], termsSeries = new Map(), dayTermMaps = new Map();
  const hoursTotal = zeroHours(), hoursSeries = new Map(), linkKinds = new Map(), notices = new Map(), names = nameTerms(rosterList);
  const addFolder = (map, place, item) => {
    const f = mapGet(map, place, () => ({ pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 }));
    for (const p of item.pages) f.pages.add(p);
    f.words += item.words; f.agentWords += item.agentWords; f.bulkWords += item.bulkWords; f.changes += item.changes;
  };
  for (const day of rangeDays) {
    const data = measure(day), wd = weekdayOf(day);
    for (const [id, folders] of data.folders) {
      const target = mapGet(folderSeries, id, () => new Map());
      for (const [place, item] of folders) { addFolder(target, place, item); addFolder(folderTotals, place, item); }
    }
    if (data.terms.size) {
      for (const [id, list] of data.terms) { termsTotal.push(list); mapGet(termsSeries, id, () => []).push(list); }
      dayTermMaps.set(day, data.terms);
    }
    for (const [id, hrs] of data.hours) {
      const s = mapGet(hoursSeries, id, zeroHours);
      hrs.forEach((c, h) => { hoursTotal[wd][h] += c; s[wd][h] += c; });
    }
    for (const [k, kinds] of data.links) { const f = mapGet(linkKinds, k, () => ({})); for (const [kind, c] of Object.entries(kinds)) f[kind] = (f[kind] || 0) + c; }
    for (const [id, kinds] of data.notices) { const f = mapGet(notices, id, zeroNotices); for (const n of NOTICE_KINDS) f[n] += kinds[n]; }
  }
  const keywordDays = {}, seriesKeywords = {};
  for (const [day, terms] of dayTermMaps) defineLazy(keywordDays, day, () => ({ total: rankTerms([...terms.values()], { max: TERMS_RANGE, exclude: names, keyMap }), series: Object.fromEntries([...terms].map(([id, list]) => [id, rankTerms([list], { max: TERMS_RANGE, exclude: names, keyMap })])) }));
  for (const id of seriesIds) defineLazy(seriesKeywords, id, () => rankTerms(termsSeries.get(id) || [], { max: TERMS_RANGE, exclude: names, keyMap }));
  const topFolders = map => [...map].map(([path, i]) => ({ path, pages: i.pages.size, words: i.words, agentWords: i.agentWords, bulkWords: i.bulkWords, changes: i.changes }))
    .sort((a, b) => b.changes - a.changes || b.pages - a.pages || (b.words + b.agentWords + b.bulkWords) - (a.words + a.agentWords + a.bulkWords) || a.path.localeCompare(b.path)).slice(0, FOLDERS_MAX);
  const links = [...linkKinds].map(([key, kinds]) => { const [a, b] = key.split("\u0000"); return { a, b, weight: linkWeight(kinds, LINK_WEIGHTS), kinds }; }).sort((x, y) => y.weight - x.weight || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));

  const buildHeat = () => {
    const heatFrom = addDays(to, -370), heat = [];
    if (!firstKnown) return heat;
    for (const day of dayRange(firstKnown > heatFrom ? firstKnown : heatFrom, to)) {
      if (!known(day)) continue;
      const data = measure(day), scored = {};
      for (const [id, m] of data.series) scored[id] = dayScoreOf(m, SCORE);
      const pool = activePool(day, true), dayPool = pool.length ? pool : Object.keys(scored).filter(id => id !== "" && !agentAccountIds.has(id));
      heat.push({ day, total: averaged(dayPool.map(id => scored[id] || 0)), series: scored, active: { total: data.total.activeDays > 0, series: Object.fromEntries([...data.series].map(([id, m]) => [id, m.activeDays > 0])) } });
    }
    return heat;
  };

  const taskInfo = project?.tasks || {}, done = num(taskInfo.done), canceled = num(taskInfo.canceled), taskTotal = num(taskInfo.total);
  const result = {
    version: 1, generatedAt: now, tz, head: String(head || ""), range: { days: span, from, to, previousFrom, previousTo },
    series, metrics: [...METRICS], days, totals, previous,
    scores: {
      table: SCORE, total: averaged(activePool(to, false).map(id => scores.get(id).score)),
      series: Object.fromEntries(seriesIds.map(id => [id, scores.get(id)])), own: null, previous: previousScores,
      daily: { total: rangeDays.map((day, idx) => averaged(activePool(day, true).map(id => (daily[id] || [])[idx] || 0))), series: daily },
      rolling: { total: rangeDays.map((day, idx) => averaged(activePool(day, true).map(id => (rolling[id] || [])[idx] || 0))), series: rolling },
    },
    folders: { total: topFolders(folderTotals), series: bySeries(id => topFolders(folderSeries.get(id) || new Map())) },
    keywords: { total: rankTerms(termsTotal, { max: TERMS_RANGE, exclude: names, keyMap }), series: seriesKeywords, days: keywordDays },
    hours: { total: hoursTotal, series: bySeries(id => hoursSeries.get(id) || zeroHours()) },
    links, notices: { series: bySeries(id => notices.get(id) || zeroNotices()) },
    project: {
      build: String(project?.build || ""), pages: num(project?.pages), commits: current.total.commits,
      contributors: seriesIds.filter(id => id !== "" && totals.series[id].activeDays > 0).length,
      tasks: { total: taskTotal, open: num(taskInfo.open), done, canceled, byStatus: { ...taskInfo.byStatus }, created: current.total.tasksCreated, completed: current.total.tasksDone, overdue: num(taskInfo.overdue), rate: taskTotal - canceled > 0 ? done / (taskTotal - canceled) : 0 },
      reviews: { waiting: num(project?.reviews?.waiting) }, decisions: { open: num(project?.decisions?.open) },
      release: project?.release && typeof project.release === "object" ? { title: String(project.release.title || ""), at: project.release.at ?? "" } : null,
    },
    coverage: { from: firstKnown, missing: rangeDays.filter(day => !known(day)), estimated: [], note: String(note || "") },
    heat: buildHeat(),
  };
  return result;
}

function statsView(result, { series = null, keywords = true } = {}) {
  if (typeof series !== "string") return keywords === false ? { ...result, keywords: { total: [], series: {}, days: {} } } : result;
  const pick = map => (map && Object.hasOwn(map, series) ? { [series]: map[series] } : {}), scopedDays = {};
  if (keywords !== false && result.keywords?.days) {
    for (const day of Object.keys(result.keywords.days)) defineLazy(scopedDays, day, () => { const item = result.keywords.days[day]; return { ...item, series: pick(item?.series) }; });
  }
  return {
    ...result,
    series: result.series.filter(item => item.id === series),
    days: result.days.map(day => ({ ...day, series: pick(day.series) })),
    totals: { ...result.totals, series: pick(result.totals.series) },
    previous: result.previous ? { ...result.previous, series: pick(result.previous.series) } : null,
    scores: {
      ...result.scores, series: pick(result.scores.series),
      previous: result.scores.previous ? { ...result.scores.previous, series: pick(result.scores.previous.series) } : null,
      daily: { ...result.scores.daily, series: pick(result.scores.daily.series) },
      rolling: { ...result.scores.rolling, series: pick(result.scores.rolling.series) },
    },
    folders: { ...result.folders, series: pick(result.folders.series) },
    keywords: keywords === false ? { total: [], series: {}, days: {} } : { ...result.keywords, series: pick(result.keywords.series), days: scopedDays },
    hours: { ...result.hours, series: pick(result.hours.series) },
    links: result.links.filter(item => item.a === series || item.b === series),
    notices: { series: pick(result.notices.series) },
    heat: result.heat.map(item => ({ ...item, series: pick(item.series), active: { ...item.active, series: pick(item.active?.series) } })),
  };
}
module.exports = { buildStats, statsView };
