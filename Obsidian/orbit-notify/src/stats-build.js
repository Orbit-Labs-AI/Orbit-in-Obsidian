"use strict";

const {
  rankTerms, pathKey, dayKey, addDays, dayRange, weekdayOf, emptyMetrics, addMetrics,
  scoreOf, dayScoreOf, linkWeight, capOf, curveOf, shareOf,
} = require("../../orbit-collab-core/stats");
const { agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-collab-core/person-style");
const { mentionSpans } = require("../../orbit-core/collab/mentions");
const { validLogin } = require("../../orbit-core/runtime/login");
const {
  METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS,
  CREATED, DELETED, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, FLAGS,
  TERMS_RANGE, DAY_KEY, MENTION_BROADCAST_KEY, num, mentionKeyOf, isMentionKey,
} = require("./stats-records");

const FOLDERS_MAX = 12;
const COEDIT_MAX = 5;
const measuredRecords = new WeakMap();

function nameTerms(roster) {
  const out = new Set();
  for (const item of roster || []) {
    for (const text of [item?.id, item?.label]) {
      if (typeof text !== "string" || !text) continue;
      const value = text.toLowerCase();
      out.add(value);
      for (const part of value.split(/[^\p{L}\p{N}]+/u)) if (part) out.add(part);
    }
  }
  return out;
}

const folderOf = path => {
  const parts = String(path || "").split("/").slice(0, -1);
  return parts.slice(0, 2).join("/");
};
const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
const mean = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
const memo = fn => {
  const seen = new Map();
  return path => {
    if (!seen.has(path)) {
      let value = false;
      try { value = Boolean(fn?.(path)); } catch { value = false; }
      seen.set(path, value);
    }
    return seen.get(path);
  };
};
const memoPath = fn => {
  const seen = new Map();
  return path => {
    if (!seen.has(path)) {
      let value = path;
      try { const found = fn?.(path); if (typeof found === "string" && found) value = found; } catch { value = path; }
      seen.set(path, value);
    }
    return seen.get(path);
  };
};


function memberSinceDay(item) {
  if (typeof item?.since === "string" && DAY_KEY.test(item.since)) return item.since;
  if (Number.isFinite(item?.joinedAt) && item.joinedAt > 0) return dayKey(item.joinedAt);
  if (typeof item?.joinedAt === "string" && item.joinedAt) {
    if (DAY_KEY.test(item.joinedAt)) return item.joinedAt;
    const parsed = Date.parse(item.joinedAt);
    if (Number.isFinite(parsed) && parsed > 0) return dayKey(parsed);
  }
  return "";
}

const minDay = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const maxDay = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

function hasRecordHistory(day, record) {
  if (!DAY_KEY.test(day) || !record || typeof record !== "object") return false;
  if (num(record.commits) > 0) return true;
  if (typeof record.key === "string" && record.key && record.key !== "0:") return true;
  const series = record.series;
  if (series && typeof series === "object" && Object.keys(series).length > 0) return true;
  return Array.isArray(record.rounds) && record.rounds.length > 0;
}

function lazyKeywordDays(dayTermMaps, exclude, keyMap) {
  const out = {};
  for (const [day, terms] of dayTermMaps) {
    let ranked = null;
    Object.defineProperty(out, day, {
      enumerable: true,
      configurable: true,
      get() {
        ranked ||= {
          total: rankTerms([...terms.values()], { max: TERMS_RANGE, exclude, keyMap }),
          series: Object.fromEntries([...terms].map(([id, list]) => [id, rankTerms([list], { max: TERMS_RANGE, exclude, keyMap })])),
        };
        return ranked;
      },
    });
  }
  return out;
}

function lazySeriesKeywords(ids, listsOf, exclude, keyMap) {
  const out = {};
  for (const id of ids) {
    let ranked = null;
    Object.defineProperty(out, id, {
      enumerable: true,
      configurable: true,
      get() {
        ranked ||= rankTerms(listsOf(id), { max: TERMS_RANGE, exclude, keyMap });
        return ranked;
      },
    });
  }
  return out;
}

function memberNameKeys(rosterList) {
  const names = new Map();
  for (const member of rosterList) {
    const login = String(member?.id || member?.login || "").toLowerCase();
    if (!validLogin(login)) continue;
    for (const name of [login, member.label, member.alias, ...(Array.isArray(member.aliases) ? member.aliases : [])]) {
      if (typeof name !== "string" || !name.trim()) continue;
      const key = mentionKeyOf(name.trim().normalize("NFKC").toLowerCase());
      if (!names.has(key)) names.set(key, new Set());
      names.get(key).add(login);
    }
  }
  return names;
}

function mentionResolver(rosterList, inRoster) {
  const targets = new Map();
  let names = null;
  return key => {
    let target = targets.get(key);
    if (target === undefined) {
      target = "";
      if (key === MENTION_BROADCAST_KEY) target = MENTION_BROADCAST_KEY;
      else if (isMentionKey(key)) {
        const choices = (names ||= memberNameKeys(rosterList)).get(key);
        const login = choices?.size === 1 ? [...choices][0] : "";
        target = login && inRoster.has(login) ? login : "";
      } else if (typeof key === "string" && key && !/[{}\r\n]/.test(key)) {
        const span = mentionSpans(`@{${key}}`, rosterList)[0];
        target = span?.all ? MENTION_BROADCAST_KEY : span?.login && inRoster.has(span.login) ? span.login : "";
      }
      targets.set(key, target);
    }
    return target;
  };
}

function buildStats({
  records = {}, facts = [], roster = [], range = {},
  now = Date.now(), marks = {}, project = null, head = "", tz = 0, note = "", measureStamp = "",
} = {}) {
  const span = Math.max(1, Math.min(400, Math.trunc(Number(range?.days)) || 30));
  const to = typeof range?.to === "string" && DAY_KEY.test(range.to) ? range.to : dayKey(now);
  const from = addDays(to, -(span - 1));
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(from, -span);
  const rangeDays = dayRange(from, to);
  const previousDays = dayRange(previousFrom, previousTo);
  const known = day => Boolean(records?.[day]?.series);

  const normalizedRoster = (roster || []).map(item => (
    typeof item === "string" ? { id: item, label: item } : item
  )).filter(item => validLogin(item?.id));
  const rosterList = [];
  const seenRoster = new Set();
  for (const item of normalizedRoster) {
    if (seenRoster.has(item.id)) continue;
    seenRoster.add(item.id);
    rosterList.push(item);
  }
  const rosterIds = rosterList.map(item => item.id);
  const inRoster = new Set(rosterIds);
  const agentAccountIds = new Set(rosterList.filter(item => item.agent === true).map(item => item.id));
  const sinceMap = new Map(rosterList.map(item => [item.id, memberSinceDay(item)]));

  const agentPage = memo(marks?.agentPage);
  const kept = memo(marks?.kept);
  const placeOf = memoPath(marks?.place);
  const resolveMention = mentionResolver(rosterList, inRoster);

  const factsByDay = new Map();
  const firstSeen = new Map();
  let firstKnown = "";

  const noteFirst = (day, id = "") => {
    if (!DAY_KEY.test(day)) return;
    firstKnown = minDay(firstKnown, day);
    if (validLogin(id)) firstSeen.set(id, minDay(firstSeen.get(id) || "", day));
  };

  for (const [day, record] of Object.entries(records || {})) {
    if (!hasRecordHistory(day, record)) continue;
    firstKnown = minDay(firstKnown, day);
    for (const [id, data] of Object.entries(record?.series || {})) {
      if (!validLogin(id) || !data) continue;
      if (num(data.commits) > 0 || num(data.files) > 0 || Object.keys(data.pages || {}).length > 0 || (Array.isArray(data.mentions) && data.mentions.length > 0)) {
        noteFirst(day, id);
      }
    }
  }
  for (const fact of facts || []) {
    if (!Number.isFinite(fact?.at)) continue;
    const day = dayKey(fact.at);
    if (!factsByDay.has(day)) factsByDay.set(day, []);
    factsByDay.get(day).push(fact);
    noteFirst(day, fact.login);
  }

  const keyMap = new Map();

  const measured = new Map();
  const measure = day => {
    if (!measured.has(day)) measured.set(day, measureDay(day));
    return measured.get(day);
  };

  const linkInto = (links, a, b, kind, count = 1) => {
    if (!validLogin(a) || !validLogin(b) || a === b) return;
    if (agentAccountIds.has(a) || agentAccountIds.has(b)) return;
    const key = pairKey(a, b);
    const kinds = links.get(key) || {};
    kinds[kind] = (kinds[kind] || 0) + count;
    links.set(key, kinds);
  };
  const noticeInto = (notices, metricsOf, id, kind, count = 1) => {
    if (!validLogin(id)) return;
    metricsOf(id).notices += count;
    let kinds = notices.get(id);
    if (!kinds) notices.set(id, kinds = Object.fromEntries(NOTICE_KINDS.map(name => [name, 0])));
    kinds[kind] += count;
  };

  function recordPart(record) {
    if (typeof measureStamp === "string" && measureStamp) {
      const kept = measuredRecords.get(record);
      if (kept?.stamp === measureStamp) return kept.part;
      const part = measureRecord(record);
      measuredRecords.set(record, { stamp: measureStamp, part });
      return part;
    }
    return measureRecord(record);
  }

  function measureRecord(record) {
    const out = {
      series: new Map(), pages: new Map(), agentPages: new Map(), bulkPages: new Map(),
      folders: new Map(), links: new Map(), notices: new Map(), hours: new Map(), terms: new Map(), aliases: new Map(),
    };
    const metricsOf = id => {
      let value = out.series.get(id);
      if (!value) out.series.set(id, value = emptyMetrics(METRICS));
      return value;
    };
    const setOf = (map, id) => {
      let value = map.get(id);
      if (!value) map.set(id, value = new Set());
      return value;
    };
    const link = (a, b, kind, count = 1) => linkInto(out.links, a, b, kind, count);
    const notice = (id, kind, count = 1) => noticeInto(out.notices, metricsOf, id, kind, count);
    const noteKeyAlias = recorded => {
      if (typeof recorded !== "string" || !recorded) return;
      const moved = placeOf(recorded);
      if (moved !== recorded) out.aliases.set(pathKey(recorded), pathKey(moved));
    };

    const editors = new Map();
    for (const [id, data] of Object.entries(record?.series || {})) {
      const metrics = metricsOf(id);
      metrics.commits += num(data?.commits);
      metrics.files += num(data?.files);
      if (Array.isArray(data?.hours)) out.hours.set(id, data.hours.slice(0, 24).map(num));
      if (Array.isArray(data?.terms) && data.terms.length) out.terms.set(id, data.terms);

      const pageFlags = new Map();
      for (const [recorded, entry] of Object.entries(data?.pages || {})) {
        noteKeyAlias(recorded);
        const path = placeOf(recorded);
        if (!Array.isArray(entry) || entry.length !== FLAGS + 1 || kept(path)) continue;
        const [typedAdded, typedRemoved, smallAdded, smallRemoved, bulkAdded, bulkRemoved, assistedAdded, assistedRemoved, flags] = entry.map(num);
        const agentKnown = Boolean(flags & AGENT_KNOWN);
        const agent = agentKnown
          ? Boolean(flags & AGENT_PAGE) || agentFolderOf(recorded) !== null || agentFolderOf(path) !== null
          : agentPage(path);
        pageFlags.set(recorded, { agent, agentKnown });

        const words = typedAdded + (agent ? 0 : smallAdded);
        const removed = typedRemoved + (agent ? 0 : smallRemoved);
        const agentWords = assistedAdded + (agent ? smallAdded + bulkAdded : 0);
        const agentRemoved = assistedRemoved + (agent ? smallRemoved + bulkRemoved : 0);
        const bulkWords = agent ? 0 : bulkAdded;
        const bulkGone = agent ? 0 : bulkRemoved;

        metrics.words += words;
        metrics.removed += removed;
        metrics.agentWords += agentWords;
        metrics.agentRemoved += agentRemoved;
        metrics.bulkWords += bulkWords;
        metrics.bulkRemoved += bulkGone;

        if (flags & CREATED) metrics.created++;
        if (flags & DELETED) metrics.deleted++;

        const member = Boolean(flags & TYPED) || (!agent && Boolean(flags & SMALL));
        const byAgent = Boolean(flags & ASSISTED) || (agent && Boolean(flags & (SMALL | BULK)));
        const bulk = !agent && Boolean(flags & BULK);
        if (member || byAgent || bulk) setOf(out.pages, id).add(path);
        if (byAgent) setOf(out.agentPages, id).add(path);
        if (bulk) setOf(out.bulkPages, id).add(path);
        if (member && validLogin(id) && !agentAccountIds.has(id)) setOf(editors, path).add(id);
        if (member || byAgent || bulk || (flags & (CREATED | DELETED))) {
          const folders = out.folders.get(id) || new Map();
          const place = folderOf(path);
          const item = folders.get(place) || { pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 };
          item.pages.add(path);
          item.words += words;
          item.agentWords += agentWords;
          item.bulkWords += bulkWords;
          item.changes++;
          folders.set(place, item);
          out.folders.set(id, folders);
        }
      }

      for (const entry of Array.isArray(data?.mentions) ? data.mentions : []) {
        if (!Array.isArray(entry) || entry.length < 5 || typeof entry[0] !== "string" || typeof entry[1] !== "string") continue;
        noteKeyAlias(entry[0]);
        const path = placeOf(entry[0]), target = resolveMention(entry[1]), typed = num(entry[2]), small = num(entry[3]), every = typed + small + num(entry[4]);
        if (!every || !target || target === id || kept(path)) continue;
        const info = pageFlags.get(entry[0]);
        const isAgentPage = info ? info.agent : agentPage(path);
        const humanMentions = typed + (isAgentPage ? 0 : small);
        metrics.mentions += humanMentions;
        const reached = target === "all" ? rosterIds.filter(other => other !== id && !agentAccountIds.has(other)) : [target];
        for (const other of reached) {
          metricsOf(other).mentioned += every;
          notice(other, "mention", every);
        }
        if (target !== "all" && humanMentions > 0) link(id, target, "mention", humanMentions);
      }
    }

    const together = new Map();
    for (const [path, ids] of editors) {
      if (agentFolderOf(path) !== null) continue;
      const list = [...ids].sort();
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          const key = pairKey(list[a], list[b]);
          together.set(key, Math.min(COEDIT_MAX, (together.get(key) || 0) + 1));
        }
      }
    }
    for (const [key, count] of together) {
      const [a, b] = key.split("\u0000");
      link(a, b, "coedit", count);
    }
    const allPages = new Set(), allAgentPages = new Set(), allBulkPages = new Set();
    for (const [map, target] of [[out.pages, allPages], [out.agentPages, allAgentPages], [out.bulkPages, allBulkPages]]) {
      for (const set of map.values()) for (const path of set) target.add(path);
    }
    return { ...out, allPages, allAgentPages, allBulkPages };
  }

  const EMPTY_PART = measureRecord(null);

  function measureDay(day) {
    const part = known(day) ? recordPart(records[day]) : EMPTY_PART;
    for (const [from, to] of part.aliases) keyMap.set(from, to);
    const out = {
      day, series: new Map(), pages: part.pages, agentPages: part.agentPages, bulkPages: part.bulkPages,
      folders: part.folders, links: new Map(), notices: new Map(), hours: part.hours, terms: part.terms,
    };
    for (const [id, metrics] of part.series) out.series.set(id, { ...metrics });
    for (const [key, kinds] of part.links) out.links.set(key, { ...kinds });
    for (const [id, kinds] of part.notices) out.notices.set(id, { ...kinds });
    const metricsOf = id => {
      let value = out.series.get(id);
      if (!value) out.series.set(id, value = emptyMetrics(METRICS));
      return value;
    };
    const link = (a, b, kind, count = 1) => linkInto(out.links, a, b, kind, count);
    const notice = (id, kind, count = 1) => noticeInto(out.notices, metricsOf, id, kind, count);

    for (const fact of factsByDay.get(day) || []) {
      const metrics = metricsOf(fact.login);
      const recipients = Array.isArray(fact.to) ? fact.to : [];
      switch (fact.type) {
        case "thread": metrics.comments++; break;
        case "reply": metrics.comments++; for (const other of recipients) { notice(other, "reply"); link(fact.login, other, "reply"); } break;
        case "resolved": metrics.resolved++; break;
        case "mention":
          metrics.mentions += num(fact.n) || recipients.length;
          for (const other of recipients) { metricsOf(other).mentioned++; notice(other, "mention"); }
          for (const other of Array.isArray(fact.named) ? fact.named : recipients) link(fact.login, other, "mention");
          break;
        case "decision": metrics.decisionsStarted++; for (const other of recipients) notice(other, "vote"); break;
        case "vote": metrics.votes++; for (const other of recipients) link(fact.login, other, "vote"); break;
        case "closed": metrics.decisionsClosed++; break;
        case "review": metrics.reviewRequests++; for (const other of recipients) { notice(other, "review"); link(fact.login, other, "review"); } break;
        case "approved": case "changes": metrics.reviews++; for (const other of recipients) { notice(other, "verdict"); link(fact.login, other, "review"); } break;
        case "task": metrics.tasksCreated++; if (recipients.length) metrics.assigned++; for (const other of recipients) { notice(other, "assignment"); link(fact.login, other, "assign"); } break;
        case "assigned": metrics.assigned++; for (const other of recipients) { notice(other, "assignment"); link(fact.login, other, "assign"); } break;
        case "completed": metrics.tasksDone++; break;
        default: break;
      }
    }

    for (const [id, metrics] of out.series) {
      metrics.pages = out.pages.get(id)?.size || 0;
      metrics.agentPages = out.agentPages.get(id)?.size || 0;
      metrics.bulkPages = out.bulkPages.get(id)?.size || 0;
      metrics.decisions = metrics.decisionsStarted + metrics.votes + metrics.decisionsClosed;
      metrics.activeDays = ACTIVE.some(key => metrics[key] > 0) ? 1 : 0;
    }

    const total = emptyMetrics(METRICS);
    for (const metrics of out.series.values()) addMetrics(total, metrics);
    total.pages = part.allPages.size;
    total.agentPages = part.allAgentPages.size;
    total.bulkPages = part.allBulkPages.size;
    total.activeDays = [...out.series.values()].some(metrics => metrics.activeDays) ? 1 : 0;
    out.total = total;
    out.allPages = part.allPages;
    out.allAgentPages = part.allAgentPages;
    out.allBulkPages = part.allBulkPages;
    return out;
  }

  const totalsOf = days => {
    const series = new Map(), pages = new Map(), agentPages = new Map(), bulkPages = new Map();
    const total = emptyMetrics(METRICS), allPages = new Set(), allAgentPages = new Set(), allBulkPages = new Set();
    for (const day of days) {
      const data = measure(day);
      for (const [id, metrics] of data.series) {
        if (!series.has(id)) series.set(id, emptyMetrics(METRICS));
        addMetrics(series.get(id), metrics);
      }
      for (const [map, target] of [[data.pages, pages], [data.agentPages, agentPages], [data.bulkPages, bulkPages]]) {
        for (const [id, set] of map) {
          if (!target.has(id)) target.set(id, new Set());
          for (const path of set) target.get(id).add(path);
        }
      }
      addMetrics(total, data.total);
      for (const [set, target] of [[data.allPages, allPages], [data.allAgentPages, allAgentPages], [data.allBulkPages, allBulkPages]]) {
        for (const path of set) target.add(path);
      }
    }
    for (const [id, metrics] of series) {
      metrics.pages = pages.get(id)?.size || 0;
      metrics.agentPages = agentPages.get(id)?.size || 0;
      metrics.bulkPages = bulkPages.get(id)?.size || 0;
    }
    total.pages = allPages.size;
    total.agentPages = allAgentPages.size;
    total.bulkPages = allBulkPages.size;
    return { total, series };
  };

  const current = totalsOf(rangeDays);
  const metricsOf = (data, id) => data.series.get(id) || emptyMetrics(METRICS);
  const daysOf = (list, id) => list.map(day => metricsOf(measure(day), id));

  const ids = new Set(rosterIds);
  for (const [id, metrics] of current.series) if (METRICS.some(key => metrics[key] > 0)) ids.add(id);

  const startDay = id => minDay(sinceMap.get(id) || "", firstSeen.get(id) || "");
  const effectiveFrom = maxDay(from, firstKnown || from);
  const memberWindow = (id, winFrom, winTo) => {
    const baseFrom = firstKnown ? maxDay(winFrom, firstKnown) : winFrom;
    if (baseFrom > winTo) return [];
    const mStart = startDay(id);
    const start = mStart ? maxDay(baseFrom, mStart) : baseFrom;
    return start > winTo ? [] : dayRange(start, winTo);
  };

  const scores = new Map([...ids].map(id => [id, scoreOf(daysOf(memberWindow(id, from, to), id), SCORE)]));
  const rosterById = new Map(rosterList.map(item => [item.id, item]));
  const labelOf = id => {
    const label = rosterById.get(id)?.label;
    return typeof label === "string" && label.trim() ? label.trim() : id;
  };
  const order = (a, b) => scores.get(b).score - scores.get(a).score || labelOf(a).localeCompare(labelOf(b));
  const seriesIds = [
    ...rosterIds.filter(id => ids.has(id)).sort(order),
    ...[...ids].filter(id => !inRoster.has(id)).sort(order),
  ];
  const series = seriesIds.map(id => {
    const item = rosterById.get(id);
    return {
      id,
      label: labelOf(id),
      hue: inRoster.has(id) ? num(item?.hue) : personColor(id, rosterList),
      roster: inRoster.has(id),
      ...(item?.agent === true ? { agent: true } : {}),
    };
  });
  const bySeries = fill => Object.fromEntries(seriesIds.map(id => [id, fill(id)]));
  const averaged = list => Math.round(mean(list));

  const humanRosterIds = rosterIds.filter(id => !agentAccountIds.has(id));
  const basePool = humanRosterIds.length ? humanRosterIds : seriesIds.filter(id => id !== "" && !agentAccountIds.has(id));
  const anyStartKnown = basePool.some(id => Boolean(startDay(id)));
  const activeOnDay = day => {
    if (!basePool.length) return [];
    if (firstKnown && day < firstKnown) return [];
    const active = basePool.filter(id => {
      const s = startDay(id);
      return s ? s <= day : !anyStartKnown;
    });
    return active.length ? active : (firstKnown ? [] : basePool);
  };
  const activeUpTo = limitDay => {
    if (!basePool.length) return [];
    if (firstKnown && limitDay < firstKnown) return [];
    const active = basePool.filter(id => {
      const s = startDay(id);
      return s ? s <= limitDay : !anyStartKnown;
    });
    return active.length ? active : basePool;
  };

  const days = rangeDays.map(day => {
    const data = measure(day);
    return { day, total: data.total, series: bySeries(id => metricsOf(data, id)) };
  });
  const totals = { total: current.total, series: bySeries(id => current.series.get(id) || emptyMetrics(METRICS)) };

  let previous = null, previousScores = null;
  if (previousDays.every(known) && firstKnown && previousTo >= firstKnown) {
    const before = totalsOf(previousDays);
    const scored = bySeries(id => scoreOf(daysOf(memberWindow(id, previousFrom, previousTo), id), SCORE).score);
    const prevPool = activeUpTo(previousTo);
    previous = { total: before.total, series: bySeries(id => before.series.get(id) || emptyMetrics(METRICS)) };
    previousScores = { total: averaged(prevPool.map(id => scored[id] ?? 0)), series: scored };
  }

  const dims = SCORE.dimensions;
  const curve = curveOf(SCORE);
  const week = SCORE.week > 0 ? SCORE.week : 7;
  const rollFrom = addDays(from, -6);
  const rollDays = dayRange(rollFrom, to);
  const dailyOf = id => rangeDays.map(day => {
    if (firstKnown && day < firstKnown) return 0;
    const mStart = startDay(id);
    if (mStart && day < mStart) return 0;
    return dayScoreOf(metricsOf(measure(day), id), SCORE);
  });
  const rollingOf = id => {
    const out = new Array(rangeDays.length).fill(0);
    if (!firstKnown || to < firstKnown) return out;
    const effBase = maxDay(rollFrom, firstKnown);
    const mStart = startDay(id);
    const effStart = mStart ? maxDay(effBase, mStart) : effBase;
    if (effStart > to) return out;
    const startIdx = rollDays.findIndex(day => day >= effStart);
    if (startIdx < 0) return out;
    const sums = new Array(dims.length).fill(0);
    const vecs = new Array(rollDays.length);
    for (let i = startIdx; i < rollDays.length; i++) {
      const metrics = metricsOf(measure(rollDays[i]), id);
      const vec = dims.map((dim, d) => {
        const amt = (dim.terms || []).reduce((sum, [metric, w]) => sum + (Number(w) || 0) * num(metrics[metric]), 0);
        const cap = capOf(dim);
        const capped = cap === null ? amt : Math.min(cap, amt);
        sums[d] += capped;
        return capped;
      });
      vecs[i] = vec;
      if (i - 7 >= startIdx) {
        const dropped = vecs[i - 7];
        for (let d = 0; d < dims.length; d++) sums[d] = Math.max(0, sums[d] - dropped[d]);
      }
      const outIdx = i - 6;
      if (outIdx >= 0) {
        const spanWin = Math.min(7, i - startIdx + 1);
        let points = 0;
        for (let d = 0; d < dims.length; d++) {
          const dim = dims[d];
          const rate = (sums[d] * week) / spanWin;
          points += (Number(dim.weight) || 0) * shareOf(curve, rate, Number(dim.reference));
        }
        out[outIdx] = Math.round(points);
      }
    }
    return out;
  };

  const daily = bySeries(dailyOf);
  const rolling = bySeries(rollingOf);
  const periodPool = activeUpTo(to);
  const scoreBlock = {
    table: SCORE,
    total: averaged(periodPool.map(id => scores.get(id).score)),
    series: Object.fromEntries(seriesIds.map(id => [id, scores.get(id)])),
    own: null,
    previous: previousScores,
    daily: {
      total: rangeDays.map((day, index) => {
        const pool = activeOnDay(day);
        return averaged(pool.map(id => (daily[id] || [])[index] || 0));
      }),
      series: daily,
    },
    rolling: {
      total: rangeDays.map((day, index) => {
        const pool = activeOnDay(day);
        return averaged(pool.map(id => (rolling[id] || [])[index] || 0));
      }),
      series: rolling,
    },
  };

  const folderTotals = new Map(), folderSeries = new Map();
  const addFolder = (map, place, item) => {
    const found = map.get(place) || { pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 };
    for (const path of item.pages) found.pages.add(path);
    found.words += item.words;
    found.agentWords += item.agentWords;
    found.bulkWords += item.bulkWords;
    found.changes += item.changes;
    map.set(place, found);
  };
  const names = nameTerms(rosterList);
  const termsTotal = [], termsSeries = new Map(), dayTermMaps = new Map();
  const hoursTotal = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const hoursSeries = new Map(), linkKinds = new Map(), notices = new Map();

  for (const day of rangeDays) {
    const data = measure(day), weekday = weekdayOf(day);
    for (const [id, folders] of data.folders) {
      if (!folderSeries.has(id)) folderSeries.set(id, new Map());
      for (const [place, item] of folders) {
        addFolder(folderSeries.get(id), place, item);
        addFolder(folderTotals, place, item);
      }
    }
    if (data.terms.size) {
      const lists = [...data.terms.values()];
      termsTotal.push(...lists);
      for (const [id, list] of data.terms) {
        if (!termsSeries.has(id)) termsSeries.set(id, []);
        termsSeries.get(id).push(list);
      }
      dayTermMaps.set(day, data.terms);
    }
    for (const [id, hours] of data.hours) {
      if (!hoursSeries.has(id)) hoursSeries.set(id, Array.from({ length: 7 }, () => new Array(24).fill(0)));
      hours.forEach((count, hour) => {
        hoursTotal[weekday][hour] += count;
        hoursSeries.get(id)[weekday][hour] += count;
      });
    }
    for (const [key, kinds] of data.links) {
      const found = linkKinds.get(key) || {};
      for (const [kind, count] of Object.entries(kinds)) found[kind] = (found[kind] || 0) + count;
      linkKinds.set(key, found);
    }
    for (const [id, kinds] of data.notices) {
      const found = notices.get(id) || Object.fromEntries(NOTICE_KINDS.map(name => [name, 0]));
      for (const name of NOTICE_KINDS) found[name] += kinds[name];
      notices.set(id, found);
    }
  }

  const keywordDays = lazyKeywordDays(dayTermMaps, names, keyMap);

  const topFolders = map => [...map]
    .map(([path, item]) => ({ path, pages: item.pages.size, words: item.words, agentWords: item.agentWords, bulkWords: item.bulkWords, changes: item.changes }))
    .sort((a, b) => b.changes - a.changes || b.pages - a.pages || (b.words + b.agentWords + b.bulkWords) - (a.words + a.agentWords + a.bulkWords) || a.path.localeCompare(b.path))
    .slice(0, FOLDERS_MAX);

  const links = [...linkKinds]
    .map(([key, kinds]) => { const [a, b] = key.split("\u0000"); return { a, b, weight: linkWeight(kinds, LINK_WEIGHTS), kinds }; })
    .sort((x, y) => y.weight - x.weight || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));

  const heatFrom = addDays(to, -370), heat = [];
  if (firstKnown) {
    for (const day of dayRange(firstKnown > heatFrom ? firstKnown : heatFrom, to)) {
      if (!known(day)) continue;
      const data = measure(day), scored = {};
      for (const [id, metrics] of data.series) scored[id] = dayScoreOf(metrics, SCORE);
      const active = {
        total: data.total.activeDays > 0,
        series: Object.fromEntries([...data.series].map(([id, metrics]) => [id, metrics.activeDays > 0])),
      };
      const pool = activeOnDay(day);
      const dayPool = pool.length ? pool : Object.keys(scored).filter(id => id !== "" && !agentAccountIds.has(id));
      heat.push({ day, total: averaged(dayPool.map(id => scored[id] || 0)), series: scored, active });
    }
  }

  const taskInfo = project?.tasks || {};
  const done = num(taskInfo.done), canceled = num(taskInfo.canceled), taskTotal = num(taskInfo.total);
  const projectBlock = {
    build: String(project?.build || ""),
    pages: num(project?.pages),
    commits: current.total.commits,
    contributors: seriesIds.filter(id => id !== "" && totals.series[id].activeDays > 0).length,
    tasks: {
      total: taskTotal,
      open: num(taskInfo.open),
      done,
      canceled,
      byStatus: { ...(taskInfo.byStatus || {}) },
      created: current.total.tasksCreated,
      completed: current.total.tasksDone,
      overdue: num(taskInfo.overdue),
      rate: taskTotal - canceled > 0 ? done / (taskTotal - canceled) : 0,
    },
    reviews: { waiting: num(project?.reviews?.waiting) },
    decisions: { open: num(project?.decisions?.open) },
    release: project?.release && typeof project.release === "object"
      ? { title: String(project.release.title || ""), at: project.release.at ?? "" }
      : null,
  };

  return {
    version: 1,
    generatedAt: now,
    tz,
    head: String(head || ""),
    range: { days: span, from, to, previousFrom, previousTo },
    series,
    metrics: [...METRICS],
    days,
    totals,
    previous,
    scores: scoreBlock,
    folders: {
      total: topFolders(folderTotals),
      series: bySeries(id => topFolders(folderSeries.get(id) || new Map())),
    },
    keywords: {
      total: rankTerms(termsTotal, { max: TERMS_RANGE, exclude: names, keyMap }),
      series: lazySeriesKeywords(seriesIds, id => termsSeries.get(id) || [], names, keyMap),
      days: keywordDays,
    },
    hours: {
      total: hoursTotal,
      series: bySeries(id => hoursSeries.get(id) || Array.from({ length: 7 }, () => new Array(24).fill(0))),
    },
    links,
    notices: {
      series: bySeries(id => notices.get(id) || Object.fromEntries(NOTICE_KINDS.map(name => [name, 0]))),
    },
    heat,
    project: projectBlock,
    coverage: {
      from: firstKnown,
      missing: rangeDays.filter(day => !known(day)),
      estimated: [],
      note: String(note || ""),
    },
  };
}

function statsView(result, { series = null, keywords = true } = {}) {
  let out = result;
  if (typeof series === "string") {
    const pick = map => (map && Object.hasOwn(map, series) ? { [series]: map[series] } : {});
    let scopedDays = {};
    if (keywords !== false && out.keywords?.days) {
      for (const day of Object.keys(out.keywords.days)) {
        let cached = null;
        Object.defineProperty(scopedDays, day, {
          enumerable: true,
          configurable: true,
          get() {
            if (!cached) {
              const item = out.keywords.days[day];
              cached = { ...item, series: pick(item?.series) };
            }
            return cached;
          },
        });
      }
    }
    out = {
      ...out,
      series: out.series.filter(item => item.id === series),
      days: out.days.map(day => ({ ...day, series: pick(day.series) })),
      totals: { ...out.totals, series: pick(out.totals.series) },
      previous: out.previous ? { ...out.previous, series: pick(out.previous.series) } : null,
      scores: {
        ...out.scores,
        series: pick(out.scores.series),
        previous: out.scores.previous ? { ...out.scores.previous, series: pick(out.scores.previous.series) } : null,
        daily: { ...out.scores.daily, series: pick(out.scores.daily.series) },
        rolling: { ...out.scores.rolling, series: pick(out.scores.rolling.series) },
      },
      folders: { ...out.folders, series: pick(out.folders.series) },
      keywords: keywords === false ? { total: [], series: {}, days: {} } : { ...out.keywords, series: pick(out.keywords.series), days: scopedDays },
      hours: { ...out.hours, series: pick(out.hours.series) },
      links: out.links.filter(item => item.a === series || item.b === series),
      notices: { series: pick(out.notices.series) },
      heat: out.heat.map(item => ({ ...item, series: pick(item.series), active: { ...item.active, series: pick(item.active?.series) } })),
    };
  } else if (keywords === false) {
    out = { ...out, keywords: { total: [], series: {}, days: {} } };
  }
  return out;
}

module.exports = { buildStats, statsView };
