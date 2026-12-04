"use strict";

const { validLogin } = require("../runtime/login");
const { fencedBlocks } = require("../markdown/fences");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);
const {
  FLAGS_OF, DECISION_FORMAT, TIEBREAK_IGNORED, UUID,
  DEFINITION, RECHECK_FIELDS, TALLY_FIELDS, EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, DAY,
  has, plain, ensure, stable, validateFields, teamOf, causalOrder,
} = require("./core-constants");

const HELD_VOTE_TEXT = "One vote cannot be read on this device; the result waits for it.";
const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const historyChangeCache = new WeakMap(), ballotsIndexCache = new WeakMap(), validBallotValuesCache = new WeakMap();
const tallyCache = new Map(), stateCache = new Map();
const CACHE_MAX = 256;

const heldOf = (settings, id) => { try { return Number(settings?.heldBallots?.(id)) || 0; } catch { return 0; } };
const heldBallotsOf = (held, decisionId) => (Array.isArray(held?.records) ? held.records : []).filter(e => (e.kind === "ballot" && String(e.id).startsWith(`${decisionId}--`)) || (e.kind === "decision" && e.id === decisionId)).length;
const fieldsKey = f => (f === RECHECK_FIELDS ? "R" : f === TALLY_FIELDS ? "T" : f === DEFINITION ? "D" : f.join(","));

function validateBallot(decision, ballot, actor, at, deadline = decision.values.closesAt) {
  const v = decision.values;
  ensure(!Object.keys(decision.conflicts).length, "Decision has unresolved conflicts.");
  ensure(!v.eligible.length || v.eligible.includes(actor), "This identity is not eligible for this decision.");
  ensure(!deadline || (Number.isFinite(Date.parse(at)) && Date.parse(at) <= Date.parse(deadline)), "The decision deadline has passed.");
  ensure(ballot.decisionId === decision.id, "Ballot references another decision.");
  if (ballot.withdrawn) { ensure(ballot.choices.length === 0 && ballot.otherText === "", "A withdrawn ballot must have no choices or input."); return; }
  ensure(ballot.choices.length > 0 && (v.mode === "multiple" || ballot.choices.length === 1), "Choose the required number of options.");
  const allowed = new Set([...v.options.map(i => i.id), ...(v.allowOther ? ["other"] : [])]);
  ensure(ballot.choices.every(i => allowed.has(i)), "Unknown ballot option.");
  ensure(ballot.choices.includes("other") ? ballot.otherText.trim().length > 0 : ballot.otherText === "", "Other requires your own text; remove it when not selected.");
}

function definitionChangedAt(decision, fields = RECHECK_FIELDS) {
  const events = decision?.history || [];
  if (events.length < 2) return "";
  const lastEv = events[events.length - 1], fKey = fieldsKey(fields);
  let bucket = historyChangeCache.get(events);
  if (bucket && bucket.len === events.length && bucket.lastId === lastEv?.id && bucket.lastAt === lastEv?.at) {
    if (bucket.map.has(fKey)) return bucket.map.get(fKey);
  } else {
    bucket = { len: events.length, lastId: lastEv?.id, lastAt: lastEv?.at, map: new Map() };
    historyChangeCache.set(events, bucket);
  }
  const states = new Map(), CONFLICT = {};
  let latest = "";
  for (const ev of causalOrder(events)) {
    const parents = ev.parents.map(id => states.get(id)).filter(Boolean), state = {};
    let changed = false;
    for (const f of fields) {
      const before = !parents.length ? undefined : parents.every(p => p[f] === parents[0][f]) ? parents[0][f] : CONFLICT;
      state[f] = has(ev.patch, f) ? stable(ev.patch[f]) : before;
      if (parents.length && has(ev.patch, f) && state[f] !== before) changed = true;
    }
    states.set(ev.id, state);
    if (changed && (!latest || compareIsoTime(ev.at, latest) > 0)) latest = ev.at;
  }
  bucket.map.set(fKey, latest);
  return latest;
}

function getBallotsForDecision(ballots, decisionId) {
  if (!Array.isArray(ballots) || !ballots.length) return [];
  const len = ballots.length, frozen = Object.isFrozen(ballots);
  let cached = ballotsIndexCache.get(ballots), valid = Boolean(cached) && cached.len === len;
  if (valid && !frozen) for (let i = 0; i < len; i++) if (cached.refs[i] !== ballots[i]) { valid = false; break; }
  if (!valid) {
    const byDecision = new Map(), push = (k, b) => { let l = byDecision.get(k); if (!l) byDecision.set(k, (l = [])); l.push(b); };
    for (let i = 0; i < len; i++) {
      const b = ballots[i];
      if (!b) continue;
      const prefix = typeof b.id === "string" && b.id.includes("--") ? b.id.slice(0, b.id.indexOf("--")) : "";
      const dId = b.values?.decisionId || prefix;
      if (dId) push(dId, b);
      if (prefix && prefix !== dId) push(prefix, b);
    }
    cached = { len, refs: frozen ? null : ballots.slice(), byDecision };
    ballotsIndexCache.set(ballots, cached);
  }
  return cached.byDecision.get(decisionId) || [];
}

function checkBallotFieldsCached(values) {
  if (!values || typeof values !== "object") { validateFields("ballot", values, true); return; }
  const hit = validBallotValuesCache.get(values), choices = values.choices;
  if (hit && hit.decisionId === values.decisionId && hit.owner === values.owner && hit.withdrawn === values.withdrawn
    && hit.otherText === values.otherText && hit.choicesRef === choices && Array.isArray(choices)
    && hit.choicesStr === JSON.stringify(choices) && hit.keyCount === Object.keys(values).length) return;
  validateFields("ballot", values, true);
  validBallotValuesCache.set(values, {
    decisionId: values.decisionId, owner: values.owner, withdrawn: values.withdrawn, otherText: values.otherText,
    choicesRef: choices, choicesStr: Array.isArray(choices) ? JSON.stringify(choices) : "", keyCount: Object.keys(values).length,
  });
}

function latestBallotAt(history) {
  if (!Array.isArray(history) || !history.length) return "";
  let latest = "";
  for (let i = 0; i < history.length; i++) {
    const at = history[i].at;
    if (typeof at === "string" && (!latest || compareIsoTime(at, latest) > 0)) latest = at;
  }
  return latest;
}

function decisionSignatureKey(d) {
  const v = d.values || {}, hist = d.history || [], lastEv = hist.at(-1);
  return JSON.stringify([
    d.id, d.heads || [], d.conflicts ? Object.keys(d.conflicts).sort() : [], hist.length, lastEv?.id || "", lastEv?.at || "",
    v.status || "", v.outcome || "", v.mode || "", Boolean(v.allowOther), v.quorum ?? null, v.closesAt || "", v.owner || "",
    Array.isArray(v.options) ? v.options.map(o => [o?.id || "", o?.label || ""]) : [],
    Array.isArray(v.eligible) ? v.eligible : [],
    d.tiebreak ? [d.tiebreak.choice, d.tiebreak.actor, d.tiebreak.at, d.tiebreak.flag] : null,
    d.extension ? [d.extension.extensions, d.extension.deadline, d.extension.since, d.extension.reason] : null,
  ]);
}

function ballotBucketSignature(bucket) {
  if (!bucket.length) return "[]";
  return JSON.stringify(bucket.map(b => {
    const v = b.values || {}, h = b.history || [];
    return [b.id, b.heads || [], b.conflicts ? Object.keys(b.conflicts).length : 0, v.owner || "", v.decisionId || "", Boolean(v.withdrawn), Array.isArray(v.choices) ? v.choices : [], v.otherText || "", h.length, latestBallotAt(h)];
  }));
}

const cloneTally = t => ({
  counts: { ...t.counts }, voters: t.voters, quorumMet: t.quorumMet,
  ballots: t.ballots.map(b => ({ ...b, choices: [...b.choices] })), excluded: t.excluded, closed: t.closed,
  void: t.void.map(v => ({ ...v, choices: [...v.choices] })), editedAt: t.editedAt,
  result: { ...t.result, ...(t.result.tied ? { tied: [...t.result.tied] } : {}) },
});
const cloneDecisionState = s => { const tally = s.tally ? cloneTally(s.tally) : null; return { ...s, tally, result: tally ? tally.result : null }; };
const lruGet = (map, key, clone) => { const hit = map.get(key); if (!hit) return null; map.delete(key); map.set(key, hit); return clone(hit); };
const lruSet = (map, key, value, clone) => { map.set(key, value); if (map.size > CACHE_MAX) map.delete(map.keys().next().value); return clone(value); };

function tallyDecision(decision, ballots, now = Date.now(), { deadline, format = 1, held = 0, _bucket = null, _decSig = "", _balSig = "" } = {}) {
  const values = decision.values, ends = deadline === undefined ? values?.closesAt : deadline;
  const endsMs = ends ? Date.parse(ends) : NaN, nowNum = now instanceof Date ? now.getTime() : Number(now);
  const closedFlag = values?.status !== "open" || Boolean(ends && Number.isFinite(endsMs) && nowNum >= endsMs);
  const bucket = _bucket || getBallotsForDecision(ballots, decision.id);
  const cacheKey = (!ends || Number.isFinite(endsMs)) && !(held > 0)
    ? JSON.stringify([_decSig || decisionSignatureKey(decision), _balSig || ballotBucketSignature(bucket), ends || "", closedFlag, format]) : "";
  if (cacheKey) { const hit = lruGet(tallyCache, cacheKey, cloneTally); if (hit) return hit; }

  const tally = { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [], editedAt: "",
    result: { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false } };
  if (Object.keys(decision.conflicts).length) return tally;
  const allowedSet = new Set();
  for (const item of values.options) { tally.counts[item.id] = 0; allowedSet.add(item.id); }
  if (values.allowOther) tally.counts.other = 0;
  tally.closed = closedFlag;
  tally.editedAt = definitionChangedAt(decision);
  const eligibleSet = values.eligible.length ? new Set(values.eligible) : null, seen = new Set();

  for (const ballot of bucket) {
    if (ballot.values.decisionId !== decision.id && !ballot.id.startsWith(`${decision.id}--`)) continue;
    let actor, at;
    try {
      ensure(!Object.keys(ballot.conflicts).length, "Conflicting ballot.");
      actor = ballot.values.owner;
      ensure(validLogin(actor) && ballot.id === `${decision.id}--${actor}` && !seen.has(actor), "Invalid ballot owner.");
      checkBallotFieldsCached(ballot.values);
      ensure(ballot.values.decisionId === decision.id, "Ballot references another decision.");
      at = latestBallotAt(ballot.history);
    } catch { tally.excluded++; continue; }
    seen.add(actor);
    const { choices, otherText, withdrawn } = ballot.values;
    if (withdrawn || !choices.length || (choices.includes("other") ? !otherText.trim() : otherText !== "")) { tally.excluded++; continue; }
    const atMs = Date.parse(at);
    let reason = "";
    if (eligibleSet && !eligibleSet.has(actor)) reason = "eligibility";
    else if (ends && Number.isFinite(endsMs) && (!Number.isFinite(atMs) || atMs > endsMs)) reason = "deadline";
    else if (choices.some(c => c !== "other" && !allowedSet.has(c))) reason = "option-removed";
    else if (choices.includes("other") && !values.allowOther) reason = "other-disabled";
    else if (values.mode !== "multiple" && choices.length > 1) reason = "mode";
    if (reason) { tally.excluded++; tally.void.push({ actor, choices: [...choices], otherText, at, reason }); continue; }
    tally.voters++;
    for (const c of choices) tally.counts[c]++;
    tally.ballots.push({ actor, choices: [...choices], otherText, at, preEdit: Boolean(tally.editedAt) && compareIsoTime(at, tally.editedAt) < 0 });
  }
  tally.ballots.sort((a, b) => a.actor.localeCompare(b.actor));
  tally.void.sort((a, b) => a.actor.localeCompare(b.actor));
  tally.quorumMet = tally.voters >= values.quorum;
  const result = tally.result;
  result.empty = tally.voters === 0;
  result.belowQuorum = tally.voters < values.quorum;
  if (result.kind === "single" && !result.empty && !result.belowQuorum) {
    const order = [...values.options.map(i => i.id), ...(values.allowOther ? ["other"] : [])];
    const top = Math.max(...order.map(id => tally.counts[id])), leaders = order.filter(id => tally.counts[id] === top);
    const otherAnswers = leaders.includes("other")
      ? new Set(tally.ballots.filter(b => b.choices.includes("other")).map(b => b.otherText.trim().replace(/\s+/g, " ")))
      : null;
    if (leaders.length === 1 && leaders[0] === "other") {
      if (otherAnswers.size === 1) { result.winner = "other"; result.otherText = [...otherAnswers][0]; }
      else result.other = true;
    } else if (leaders.length === 1) result.winner = leaders[0];
    else {
      result.tied = leaders;
      if (otherAnswers && otherAnswers.size > 1) result.other = true;
      else if (otherAnswers && otherAnswers.size === 1) result.otherText = [...otherAnswers][0];
    }
  }
  if (held > 0) {
    tally.held = held; tally.quorumMet = false;
    delete result.winner; delete result.tied; delete result.other; delete result.otherText;
    result.incomplete = true;
  }
  return cacheKey ? lruSet(tallyCache, cacheKey, tally, cloneTally) : tally;
}

const laterIso = (a, b) => (!a ? b : !b ? a : compareIsoTime(a, b) >= 0 ? a : b);
function openedAt(record) {
  let latest = "";
  for (const ev of record.history || []) if (ev.patch.status === "open" && (!latest || compareIsoTime(ev.at, latest) > 0)) latest = ev.at;
  return latest;
}
const extensionSince = record => laterIso(openedAt(record), definitionChangedAt(record, TALLY_FIELDS));
const tiebreakSince = record => laterIso(openedAt(record), definitionChangedAt(record, DEFINITION));

function extensionOf(record, flags = []) {
  if (!record || record.kind !== "decision" || !record.values?.closesAt) return null;
  const since = extensionSince(record);
  let best = null;
  for (const f of flags) {
    if (f.flag !== "extension" || (f.since || "") !== since) continue;
    if (!best || f.extensions > best.extensions || (f.extensions === best.extensions && compareIsoTime(f.at, best.at) < 0)) {
      best = { extensions: f.extensions, deadline: f.deadline, reason: f.reason, since, at: f.at, actor: f.actor, flag: f.id };
    }
  }
  return best;
}

function voteDeadline(record, ballots, format, now, _bucket = null, _decSig = "", _balSig = "") {
  const values = record.values, closesAt = values.closesAt;
  if (!closesAt || format < DECISION_FORMAT) return { deadline: closesAt || "", extensions: 0, unanswered: "" };
  const bucket = _bucket || getBallotsForDecision(ballots, record.id);
  const times = tallyDecision(record, bucket, now, { deadline: "", _bucket: bucket, _decSig, _balSig }).ballots.map(b => Date.parse(b.at)).filter(Number.isFinite).sort((a, b) => a - b);
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS)), last = times.length ? times.at(-1) : -Infinity, length = EXTENSION_DAYS * DAY;
  const startAt = Date.parse(closesAt);
  let at = startAt, extensions = 0, unanswered = "", counted = 0;
  const persisted = record.extension && record.extension.since === extensionSince(record) ? record.extension : null;
  if (persisted && persisted.extensions > 0 && Number.isFinite(Date.parse(persisted.deadline)) && startAt + VOTE_GRACE_MS <= now) {
    const capped = Math.min(persisted.extensions, MAX_EXTENSIONS), floorAt = Math.max(startAt + capped * length, Date.parse(persisted.deadline));
    if (floorAt > at) {
      at = floorAt; extensions = capped;
      const priorWindowEnd = startAt + (extensions - 1) * length;
      while (counted < times.length && times[counted] <= priorWindowEnd) counted++;
      unanswered = persisted.reason || (counted ? "quorum" : "empty");
    }
  }
  while (at + VOTE_GRACE_MS <= now) {
    while (counted < times.length && times[counted] <= at) counted++;
    if (counted > 0 && counted >= values.quorum) break;
    unanswered = counted ? "quorum" : "empty";
    if (extensions >= MAX_EXTENSIONS) break;
    const steps = Math.min(MAX_EXTENSIONS - extensions, at >= last ? Math.floor((now - VOTE_GRACE_MS - at) / length) + 1 : 1);
    at += steps * length; extensions += steps;
  }
  return { deadline: new Date(changed > at ? changed : at).toISOString(), extensions, unanswered };
}

function f2PhaseBucket(record, format, tMs) {
  const closesAt = record.values?.closesAt;
  if (!closesAt) return "none";
  const startAt = Date.parse(closesAt);
  if (!Number.isFinite(startAt)) return null;
  if (format < DECISION_FORMAT) return tMs >= startAt ? "f1:1" : "f1:0";
  const length = EXTENSION_DAYS * DAY;
  let mask = 0, bit = 1;
  const mark = base => { if (tMs >= base) mask |= bit; bit <<= 1; if (tMs >= base + VOTE_GRACE_MS) mask |= bit; bit <<= 1; };
  for (let k = 0; k <= MAX_EXTENSIONS; k++) mark(startAt + k * length);
  const pAt = record.extension?.deadline ? Date.parse(record.extension.deadline) : NaN;
  if (Number.isFinite(pAt)) for (let j = 0; j <= MAX_EXTENSIONS; j++) mark(pAt + j * length);
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS));
  if (Number.isFinite(changed)) mark(changed);
  return `f2:${mask}`;
}

function latestWith(history, field) {
  const list = history || [], byEvent = new Map(list.map(e => [e.id, e])), depth = new Map();
  for (const ev of causalOrder(list)) depth.set(ev.id, Math.max(-1, ...ev.parents.map(p => (byEvent.has(p) ? depth.get(p) ?? -1 : -1))) + 1);
  let latest = null;
  for (const ev of list) {
    if (!has(ev.patch || {}, field)) continue;
    const order = (depth.get(ev.id) ?? 0) - (latest ? depth.get(latest.id) ?? 0 : 0);
    if (!latest || order > 0 || (order === 0 && (compareIsoTime(ev.at, latest.at) > 0 || (compareIsoTime(ev.at, latest.at) === 0 && ev.id > latest.id)))) latest = ev;
  }
  return latest;
}

function stateTimeBucket(record, settings, time) {
  if (!Number.isFinite(time)) return null;
  const v = record.values || {};
  if (Object.keys(record.conflicts || {}).length > 0 || v.status === "draft") {
    if (!v.closesAt) return "cd:none";
    const endsMs = Date.parse(v.closesAt);
    return Number.isFinite(endsMs) ? (time >= endsMs ? "cd:1" : "cd:0") : null;
  }
  if (v.status === "closed") {
    const closedAt = Date.parse(latestWith(record.history, "status")?.at || "");
    if (Number.isFinite(closedAt) && closedAt < time) return "closed:after";
    const sub = f2PhaseBucket(record, settings.decisionFormat, time);
    return sub === null ? null : `closed:${sub}`;
  }
  return f2PhaseBucket(record, settings.decisionFormat, time);
}

function decisionState(record, ballots = [], { team = null, now = Date.now(), heldBallots = null } = {}) {
  const settings = { ...teamOf(team), heldBallots }, time = now instanceof Date ? now.getTime() : Number(now), values = record.values;
  const held = heldOf(settings, record.id), bucket = getBallotsForDecision(ballots, record.id);
  const tBucket = stateTimeBucket(record, settings, time), decSig = decisionSignatureKey(record), balSig = ballotBucketSignature(bucket);
  const cacheKey = tBucket !== null && !(held > 0) ? JSON.stringify([decSig, balSig, settings.decisionFormat, settings.tieBreaker || "", tBucket]) : "";
  if (cacheKey) { const hit = lruGet(stateCache, cacheKey, cloneDecisionState); if (hit) return hit; }

  const state = { phase: "voting", deadline: typeof values.closesAt === "string" ? values.closesAt : "", extensions: 0, unanswered: "", tally: null, result: null,
    outcome: "", decidedBy: "", waiting: "", counting: false, conflicted: Object.keys(record.conflicts || {}).length > 0 };
  if (state.conflicted || values.status === "draft") {
    state.tally = tallyDecision(record, bucket, time, { held, _bucket: bucket, _decSig: decSig, _balSig: balSig });
    state.result = state.tally.result;
    if (values.status === "draft") state.phase = "draft";
    else if (values.status === "closed") state.phase = "closed";
    else if (state.deadline && time >= Date.parse(state.deadline)) state.phase = "ended";
    if (state.conflicted) state.waiting = "owner";
    return cacheKey ? lruSet(stateCache, cacheKey, state, cloneDecisionState) : state;
  }
  const closedAt = values.status === "closed" ? Date.parse(latestWith(record.history, "status")?.at || "") : NaN;
  Object.assign(state, voteDeadline(record, bucket, settings.decisionFormat, closedAt < time ? closedAt : time, bucket, decSig, balSig));
  state.tally = tallyDecision(record, bucket, time, { deadline: state.deadline, format: settings.decisionFormat, held, _bucket: bucket, _decSig: decSig, _balSig: balSig });
  const result = state.result = state.tally.result;
  if (values.status === "closed") Object.assign(state, { phase: "closed", outcome: values.outcome || "", decidedBy: "owner" });
  else if (settings.decisionFormat >= DECISION_FORMAT && state.deadline && time >= Date.parse(state.deadline) && time < Date.parse(state.deadline) + VOTE_GRACE_MS) state.counting = true;
  else if (state.deadline && time >= Date.parse(state.deadline)) {
    state.phase = "ended";
    if (result.empty || result.belowQuorum) state.waiting = "owner";
    else if (result.kind === "multiple") state.decidedBy = "votes";
    else if (result.winner) Object.assign(state, { outcome: result.winner, decidedBy: "votes" });
    else if (result.other) state.waiting = "owner";
    else if (record.tiebreak && (result.tied || []).includes(record.tiebreak.choice)) Object.assign(state, { outcome: record.tiebreak.choice, decidedBy: "tiebreak" });
    else state.waiting = "tiebreak";
  }
  return cacheKey ? lruSet(stateCache, cacheKey, state, cloneDecisionState) : state;
}

function tiedAt(record, ballots, team, time) {
  const { deadline } = voteDeadline(record, ballots, teamOf(team).decisionFormat, time);
  if (!deadline || time < Date.parse(deadline)) return [];
  const res = tallyDecision(record, ballots, time, { deadline, format: teamOf(team).decisionFormat }).result;
  return res.other ? [] : res.tied || [];
}

function tiebreakOf(record, flags, team, notes, ballots = []) {
  if (record.kind !== "decision") return null;
  const breaker = team.tieBreaker || record.values.owner, since = tiebreakSince(record);
  let found = null;
  for (const f of flags) {
    if (f.flag !== "tiebreak" || compareIsoTime(f.at, since) <= 0) continue;
    if (f.actor !== breaker) { if (record.values.status === "open") notes.push({ path: `${FLAGS_OF()}/${f.id}.json`, message: TIEBREAK_IGNORED }); continue; }
    if (tiedAt(record, ballots, team, Date.parse(f.at)).includes(f.choice)) found = { choice: f.choice, actor: f.actor, at: f.at, flag: f.id };
  }
  return found;
}

function parseDecisionBlock(source) {
  ensure(typeof source === "string" && source.length <= 1024, "Decision reference is too large.");
  const value = JSON.parse(source);
  ensure(plain(value) && Object.keys(value).length === 1 && UUID.test(value.id), "Expected JSON containing only a UUID id.");
  return value;
}

const isDecisionFence = info => String(info || "").split(/\s+/)[0] === "orbit-decision";
function decisionBlocks(text) {
  const found = [];
  for (const block of fencedBlocks(text)) {
    if (!isDecisionFence(block.info)) continue;
    try { const id = JSON.parse(block.body.trim())?.id; if (typeof id === "string" && DECISION_UUID.test(id)) found.push({ line: block.line, id: id.toLowerCase() }); } catch {}
  }
  return found;
}

module.exports = {
  HELD_VOTE_TEXT, heldBallotsOf, validateBallot, definitionChangedAt, tallyDecision, voteDeadline, extensionSince,
  extensionOf, latestWith, decisionState, tiedAt, openedAt, tiebreakSince, tiebreakOf, parseDecisionBlock,
  isDecisionFence, decisionBlocks,
};
