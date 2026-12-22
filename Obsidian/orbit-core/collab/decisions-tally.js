"use strict";

const { validLogin } = require("../runtime/login");
const { wakeDelay } = require("../runtime/schedule");
const { fencedBlocks } = require("../markdown/fences");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);
const {
  FLAGS_OF, DECISION_FORMAT, TIEBREAK_IGNORED, UUID,
  DEFINITION, RECHECK_FIELDS, TALLY_FIELDS, EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, DAY,
  has, plain, ensure, stable, freeze, stampAfter, validateFields, teamOf, causalOrder, causalAncestors, standingWriters, snapshotOf,
} = require("./core-constants");
const { decisionRecords } = require("./journal-listing");

const HELD_VOTE_TEXT = "One vote cannot be read on this device; the result waits for it.";
const heldVoteError = () => Object.assign(new Error(HELD_VOTE_TEXT), { code: "NOT_READY", detail: "held" });
const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const historyCache = new WeakMap(), ballotsIndexCache = new WeakMap(), validBallotValuesCache = new WeakMap();
const tallyWeak = new WeakMap(), stateWeak = new WeakMap();
const tallyCache = new Map(), stateCache = new Map();
const CACHE_MAX = 4096;

const heldOf = (settings, id) => { try { return Number(settings?.heldBallots?.(id)) || 0; } catch { return 0; } };
const heldBallotsOf = (held, decisionId, actor = "") => (Array.isArray(held?.records) ? held.records : [])
  .filter(e => e.kind === "decision" && e.id === decisionId
    || e.kind === "ballot" && (actor ? e.id === `${decisionId}--${actor}` : String(e.id).startsWith(`${decisionId}--`))).length;
function heldBallotsFor(api) {
  let held;
  try { held = api?.held?.(); } catch {}
  return heldBallotsOf.bind(null, held);
}
const fieldsKey = f => (f === RECHECK_FIELDS ? "R" : f === TALLY_FIELDS ? "T" : f === DEFINITION ? "D" : f.join(","));

function validateBallot(decision, ballot, actor, at, deadline = decision.values.closesAt, held = 0) {
  const v = decision.values;
  ensure(!Object.keys(decision.conflicts).length, "Decision has unresolved conflicts.");
  ensure(!v.eligible.length || v.eligible.includes(actor), "This identity is not eligible for this decision.");
  const inTime = !deadline || (Number.isFinite(Date.parse(at)) && Date.parse(at) <= Date.parse(deadline));
  if (!inTime && held) throw heldVoteError();
  ensure(inTime, "The decision deadline has passed.");
  ensure(ballot.decisionId === decision.id, "Ballot references another decision.");
  if (ballot.withdrawn) {
    ensure(ballot.choices.length === 0 && ballot.otherText === "", "A withdrawn ballot must have no choices or input.");
    return;
  }
  ensure(ballot.choices.length > 0 && (v.mode === "multiple" || ballot.choices.length === 1), "Choose the required number of options.");
  const allowed = new Set([...v.options.map(i => i.id), ...(v.allowOther ? ["other"] : [])]);
  ensure(ballot.choices.every(i => allowed.has(i)), "Unknown ballot option.");
  ensure(ballot.choices.includes("other") ? ballot.otherText.trim().length > 0 : ballot.otherText === "", "Other requires your own text; remove it when not selected.");
}

function ofHistory(events, key, compute) {
  const last = events.at(-1);
  let known = historyCache.get(events);
  if (!known || known.length !== events.length || known.lastId !== last?.id || known.lastAt !== last?.at) {
    known = { length: events.length, lastId: last?.id, lastAt: last?.at, values: new Map() };
    historyCache.set(events, known);
  }
  if (!known.values.has(key)) known.values.set(key, compute());
  return known.values.get(key);
}

function definitionChangedAt(decision, fields = RECHECK_FIELDS) {
  const events = decision?.history || [];
  if (events.length < 2) return "";
  return ofHistory(events, fieldsKey(fields), () => {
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
    return latest;
  });
}

function getBallotsForDecision(ballots, decisionId) {
  if (!Array.isArray(ballots) || !ballots.length) return [];
  const len = ballots.length, frozen = Object.isFrozen(ballots);
  let cached = ballotsIndexCache.get(ballots), valid = Boolean(cached) && cached.len === len;
  if (valid && !frozen) for (let i = 0; i < len; i++) if (cached.refs[i] !== ballots[i]) { valid = false; break; }
  if (!valid) {
    const byDecision = new Map(), push = (k, b) => { let l = byDecision.get(k); if (!l) byDecision.set(k, (l = [])); l.push(b); };
    for (const b of ballots) {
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
  let latest = "";
  for (const ev of Array.isArray(history) ? history : []) {
    if (typeof ev.at === "string" && (!latest || compareIsoTime(ev.at, latest) > 0)) latest = ev.at;
  }
  return latest;
}

function ballotAsOf(ballot, endMs) {
  const events = Array.isArray(ballot.history) ? ballot.history : [], timely = events.filter(ev => Date.parse(ev.at) <= endMs);
  if (!timely.length) return null;
  if (timely.length === events.length) return ballot;
  const byEvent = new Map(events.map(ev => [ev.id, ev])), kept = new Set(timely.flatMap(ev => [ev, ...causalAncestors(ev, byEvent)]));
  if (kept.size === events.length) return ballot;
  const history = events.filter(ev => kept.has(ev));
  return { ...ballot, ...snapshotOf("ballot", history), history };
}

const answerOf = ({ values }) => ({ choices: [...(values.choices || [])], otherText: values.otherText || "", withdrawn: values.withdrawn === true });
const sameBallotAnswer = (a, b) => a === b || ((a.withdrawn === true) === (b.withdrawn === true)
  && (a.otherText || "") === (b.otherText || "") && sameRefs(a.choices || [], b.choices || []));

function castIn(decision, ballot) {
  const values = ballot?.values, actor = values?.owner;
  try {
    ensure(!Object.keys(ballot.conflicts).length, "Conflicting ballot.");
    ensure(validLogin(actor) && ballot.id === `${decision.id}--${actor}`, "Invalid ballot owner.");
    checkBallotFieldsCached(values);
    ensure(values.decisionId === decision.id, "Ballot references another decision.");
  } catch { return null; }
  const { choices, otherText, withdrawn } = values;
  if (withdrawn || !choices.length || (choices.includes("other") ? !otherText.trim() : otherText !== "")) return null;
  return { actor, choices: [...choices], otherText, at: latestBallotAt(ballot.history) };
}

function allFrozen(bucket) {
  for (let i = 0; i < bucket.length; i++) if (!Object.isFrozen(bucket[i])) return false;
  return true;
}
function sameRefs(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function weakGet(wmap, rec, key, bucket) {
  const m = wmap.get(rec), hit = m?.get(key);
  return hit && sameRefs(hit.bucket, bucket) ? hit.value : null;
}
function weakSet(wmap, rec, key, bucket, value) {
  let m = wmap.get(rec);
  if (!m) wmap.set(rec, (m = new Map()));
  else if (m.size >= 16) m.clear();
  m.set(key, { bucket: bucket.slice(), value });
  return value;
}

const eventsKey = events => events.map(ev => `${ev.id}@${ev.at}`).join(",");
function decisionSignatureKey(d) {
  const v = d.values || {}, hist = d.history || [];
  const cKeys = d.conflicts ? Object.keys(d.conflicts) : [];
  if (cKeys.length > 1) cKeys.sort();
  let opts = "";
  if (Array.isArray(v.options)) {
    for (let i = 0; i < v.options.length; i++) opts += `${i ? "," : ""}${v.options[i]?.id || ""}:${v.options[i]?.label || ""}`;
  }
  const elig = Array.isArray(v.eligible) ? v.eligible.join(",") : "";
  const tb = d.tiebreak ? `${d.tiebreak.choice}|${d.tiebreak.actor}|${d.tiebreak.at}|${d.tiebreak.flag}` : "";
  const ex = d.extension ? `${d.extension.extensions}|${d.extension.deadline}|${d.extension.since}|${d.extension.reason}` : "";
  const heads = Array.isArray(d.heads) ? d.heads.join(",") : "";
  return `${d.id}\x1f${heads}\x1f${cKeys.join(",")}\x1f${eventsKey(hist)}\x1f`
    + `${v.status || ""}\x1f${v.outcome || ""}\x1f${v.mode || ""}\x1f${v.allowOther ? 1 : 0}\x1f${v.quorum ?? ""}\x1f`
    + `${v.closesAt || ""}\x1f${v.owner || ""}\x1f${opts}\x1f${elig}\x1f${tb}\x1f${ex}`;
}

function ballotBucketSignature(bucket) {
  if (!bucket.length) return "";
  let out = "";
  for (let i = 0; i < bucket.length; i++) {
    const b = bucket[i], v = b.values || {}, h = b.history || [];
    const heads = Array.isArray(b.heads) ? b.heads.join(",") : "";
    const cc = b.conflicts ? Object.keys(b.conflicts).length : 0;
    const ch = Array.isArray(v.choices) ? v.choices.join(",") : "";
    out += `${i ? "\x1d" : ""}${b.id}\x1f${heads}\x1f${cc}\x1f${v.owner || ""}\x1f${v.decisionId || ""}\x1f`
      + `${v.withdrawn ? 1 : 0}\x1f${ch}\x1f${v.otherText || ""}\x1f${eventsKey(h)}`;
  }
  return out;
}

const lruGet = (map, key) => { const hit = map.get(key); if (!hit) return null; map.delete(key); map.set(key, hit); return hit; };
const lruSet = (map, key, value) => { map.set(key, value); if (map.size > CACHE_MAX) map.delete(map.keys().next().value); return value; };

function tallyDecision(decision, ballots, now = Date.now(), { deadline, format = 1, held = 0, _bucket = null, _decSig = "", _balSig = "", _frozen = null } = {}) {
  const values = decision.values, ends = deadline === undefined ? values?.closesAt : deadline;
  const endsMs = ends ? Date.parse(ends) : NaN, nowNum = now instanceof Date ? now.getTime() : Number(now);
  const closedFlag = values?.status !== "open" || Boolean(ends && Number.isFinite(endsMs) && nowNum >= endsMs);
  const bucket = _bucket || getBallotsForDecision(ballots, decision.id);
  const cacheable = (!ends || Number.isFinite(endsMs)) && !(held > 0);
  const useWeak = cacheable && (_frozen !== null ? _frozen : Object.isFrozen(decision) && allFrozen(bucket));
  const weakKey = useWeak ? `${ends || ""}\x1f${closedFlag ? 1 : 0}\x1f${format}` : "";
  if (weakKey) { const hit = weakGet(tallyWeak, decision, weakKey, bucket); if (hit) return hit; }
  const cacheKey = cacheable && !useWeak
    ? `${_decSig || decisionSignatureKey(decision)}\x1e${_balSig || ballotBucketSignature(bucket)}\x1e${ends || ""}\x1e${closedFlag ? 1 : 0}\x1e${format}` : "";
  if (cacheKey) { const hit = lruGet(tallyCache, cacheKey); if (hit) return hit; }

  const tally = {
    counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [], editedAt: "",
    result: { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false },
  };
  if (Object.keys(decision.conflicts).length) return tally;
  const allowedSet = new Set();
  for (const item of values.options) { tally.counts[item.id] = 0; allowedSet.add(item.id); }
  if (values.allowOther) tally.counts.other = 0;
  tally.closed = closedFlag;
  tally.editedAt = definitionChangedAt(decision);
  const eligibleSet = values.eligible.length ? new Set(values.eligible) : null, seen = new Set();
  const refusal = ({ choices }) => (choices.some(c => c !== "other" && !allowedSet.has(c)) ? "option-removed"
    : choices.includes("other") && !values.allowOther ? "other-disabled"
    : values.mode !== "multiple" && choices.length > 1 ? "mode" : "");

  for (const ballot of bucket) {
    if (ballot.values.decisionId !== decision.id && !ballot.id.startsWith(`${decision.id}--`)) continue;
    const timely = ends && Number.isFinite(endsMs) ? ballotAsOf(ballot, endsMs) : ballot, latest = castIn(decision, ballot);
    const inTime = timely === ballot ? latest : castIn(decision, timely), cast = inTime || latest;
    if (!cast || seen.has(cast.actor)) { tally.excluded++; continue; }
    seen.add(cast.actor);
    if (inTime && !sameBallotAnswer(timely.values, ballot.values)) cast.late = { ...answerOf(ballot), at: latestBallotAt(ballot.history) };
    const reason = eligibleSet && !eligibleSet.has(cast.actor) ? "eligibility" : !inTime ? "deadline" : refusal(cast);
    if (reason) { tally.excluded++; tally.void.push({ ...cast, reason }); continue; }
    tally.voters++;
    for (const c of cast.choices) tally.counts[c]++;
    tally.ballots.push({ ...cast, preEdit: Boolean(tally.editedAt) && compareIsoTime(cast.at, tally.editedAt) < 0 });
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
      ? new Set(tally.ballots.filter(b => b.choices.includes("other")).map(b => b.otherText.trim().replace(/\s+/g, " "))) : null;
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
    tally.held = held;
    tally.quorumMet = false;
    delete result.winner;
    delete result.tied;
    delete result.other;
    delete result.otherText;
    result.incomplete = true;
  }
  if (weakKey) return weakSet(tallyWeak, decision, weakKey, bucket, freeze(tally));
  return cacheKey ? lruSet(tallyCache, cacheKey, freeze(tally)) : tally;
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

function voteDeadline(record, ballots, format, now, { held = 0, _bucket = null, _decSig = "", _balSig = "", _frozen = null } = {}) {
  const values = record.values, closesAt = values.closesAt;
  if (!closesAt || format < DECISION_FORMAT) return { deadline: closesAt || "", extensions: 0, unanswered: "" };
  const bucket = _bucket || getBallotsForDecision(ballots, record.id);
  const votersAt = time => tallyDecision(record, bucket, now, { deadline: new Date(time).toISOString(), format, _bucket: bucket, _decSig, _balSig, _frozen }).voters;
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS)), length = EXTENSION_DAYS * DAY, startAt = Date.parse(closesAt);
  let at = startAt, extensions = 0, unanswered = "";
  const persisted = record.extension && record.extension.since === extensionSince(record) ? record.extension : null;
  if (persisted && persisted.extensions > 0 && Number.isFinite(Date.parse(persisted.deadline)) && startAt + VOTE_GRACE_MS <= now) {
    const capped = Math.min(persisted.extensions, MAX_EXTENSIONS), floorAt = Math.max(startAt + capped * length, Date.parse(persisted.deadline));
    if (floorAt > at) {
      at = floorAt;
      extensions = capped;
      unanswered = persisted.reason || (votersAt(startAt + (extensions - 1) * length) ? "quorum" : "empty");
    }
  }
  while (!held && at + VOTE_GRACE_MS <= now) {
    const voters = votersAt(at);
    if (voters > 0 && voters >= values.quorum) break;
    unanswered = voters ? "quorum" : "empty";
    if (extensions >= MAX_EXTENSIONS) break;
    at += length;
    extensions++;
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
  const mark = base => {
    if (tMs >= base) mask |= bit;
    bit <<= 1;
    if (tMs >= base + VOTE_GRACE_MS) mask |= bit;
    bit <<= 1;
  };
  for (let k = 0; k <= MAX_EXTENSIONS; k++) mark(startAt + k * length);
  const pAt = record.extension?.deadline ? Date.parse(record.extension.deadline) : NaN;
  if (Number.isFinite(pAt)) for (let j = 0; j <= MAX_EXTENSIONS; j++) mark(pAt + j * length);
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS));
  if (Number.isFinite(changed)) mark(changed);
  return `f2:${mask}`;
}

function latestWith(history, field) {
  return standingWriters(history || [], field).reduce((a, b) => {
    const order = a ? compareIsoTime(b.at, a.at) : 1;
    return order > 0 || (order === 0 && b.id > a.id) ? b : a;
  }, null);
}

const endsVoting = patch => patch.status === "closed" || (Boolean(patch.closesAt) && Date.parse(patch.closesAt) <= Date.now());
const timesBeforeEnd = (patch, ballots) => (endsVoting(patch) ? ballots.map(ballot => latestBallotAt(ballot.history)) : []);

function afterWrite(record, patch, ballots = []) {
  const parents = record.heads || [], at = stampAfter(...timesBeforeEnd(patch, getBallotsForDecision(ballots, record.id)));
  const event = { id: `after ${parents.join(" ")}`, at, parents, patch };
  return { ...record, heads: [event.id], conflicts: {}, values: { ...record.values, ...patch }, history: [...(record.history || []), event] };
}

function closedSince(record) {
  const events = record.history || [];
  return ofHistory(events, "closed", () => {
    const byEvent = new Map(events.map(ev => [ev.id, ev])), since = new Map();
    const agreed = writers => (writers.length && writers.every(ev => since.get(ev.id)) ? writers.map(ev => since.get(ev.id)).reduce(laterIso) : "");
    for (const ev of causalOrder(events)) if (has(ev.patch || {}, "status")) {
      since.set(ev.id, ev.patch.status === "closed" ? agreed(standingWriters([...causalAncestors(ev, byEvent)], "status")) || ev.at : "");
    }
    return agreed(standingWriters(events, "status"));
  });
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
    const closedAt = Date.parse(closedSince(record));
    if (Number.isFinite(closedAt) && closedAt < time) return "closed:after";
    const sub = f2PhaseBucket(record, settings.decisionFormat, time);
    return sub === null ? null : `closed:${sub}`;
  }
  return f2PhaseBucket(record, settings.decisionFormat, time);
}

function voteTally(record, ballots, time, { format, closing, ...inputs }) {
  const closedAt = Date.parse(closing);
  const info = voteDeadline(record, ballots, format, closedAt < time ? closedAt : time, inputs);
  const deadline = closing && !(info.deadline && compareIsoTime(info.deadline, closing) <= 0) ? closing : info.deadline;
  return { ...info, tally: tallyDecision(record, ballots, time, { deadline, format, ...inputs }) };
}

function decisionState(record, ballots = [], { team = null, now = Date.now(), heldBallots = null } = {}) {
  const settings = { ...teamOf(team), heldBallots }, time = now instanceof Date ? now.getTime() : Number(now), values = record.values;
  const held = heldOf(settings, record.id), bucket = getBallotsForDecision(ballots, record.id);
  const tBucket = stateTimeBucket(record, settings, time), cacheable = tBucket !== null && !(held > 0);
  const useWeak = cacheable && Object.isFrozen(record) && allFrozen(bucket);
  const weakKey = useWeak ? `${settings.decisionFormat}\x1f${settings.tieBreaker || ""}\x1f${tBucket}` : "";
  if (weakKey) { const hit = weakGet(stateWeak, record, weakKey, bucket); if (hit) return hit; }
  const decSig = !useWeak && cacheable ? decisionSignatureKey(record) : "";
  const balSig = !useWeak && cacheable ? ballotBucketSignature(bucket) : "";
  const cacheKey = cacheable && !useWeak ? `${decSig}\x1e${balSig}\x1e${settings.decisionFormat}\x1e${settings.tieBreaker || ""}\x1e${tBucket}` : "";
  if (cacheKey) { const hit = lruGet(stateCache, cacheKey); if (hit) return hit; }
  const store = st => (weakKey ? weakSet(stateWeak, record, weakKey, bucket, freeze(st))
    : cacheKey ? lruSet(stateCache, cacheKey, freeze(st)) : st);

  const state = {
    phase: "voting", deadline: typeof values.closesAt === "string" ? values.closesAt : "", extensions: 0, unanswered: "",
    tally: null, result: null, outcome: "", decidedBy: "", waiting: "", counting: false, conflicted: Object.keys(record.conflicts || {}).length > 0,
  };
  if (state.conflicted || values.status === "draft") {
    state.tally = tallyDecision(record, bucket, time, { held, _bucket: bucket, _decSig: decSig, _balSig: balSig, _frozen: useWeak });
    state.result = state.tally.result;
    if (values.status === "draft") state.phase = "draft";
    else if (values.status === "closed") state.phase = "closed";
    else if (state.deadline && time >= Date.parse(state.deadline)) state.phase = "ended";
    if (state.conflicted) state.waiting = "owner";
    return store(state);
  }
  Object.assign(state, voteTally(record, bucket, time, {
    format: settings.decisionFormat, closing: values.status === "closed" ? closedSince(record) : "",
    held, _bucket: bucket, _decSig: decSig, _balSig: balSig, _frozen: useWeak,
  }));
  const result = state.result = state.tally.result;
  if (values.status === "closed") Object.assign(state, { phase: "closed", outcome: values.outcome || "", decidedBy: "owner" });
  else if (settings.decisionFormat >= DECISION_FORMAT && state.deadline && time >= Date.parse(state.deadline) && time < Date.parse(state.deadline) + VOTE_GRACE_MS) state.counting = true;
  else if (state.deadline && time >= Date.parse(state.deadline)) {
    state.phase = "ended";
    if (result.incomplete) state.waiting = "held";
    else if (result.empty || result.belowQuorum || result.other) state.waiting = "owner";
    else if (result.kind === "multiple") state.decidedBy = "votes";
    else if (result.winner) Object.assign(state, { outcome: result.winner, decidedBy: "votes" });
    else if (record.tiebreak && (result.tied || []).includes(record.tiebreak.choice)) Object.assign(state, { outcome: record.tiebreak.choice, decidedBy: "tiebreak" });
    else state.waiting = "tiebreak";
  }
  return store(state);
}

function voteInputs(api) {
  let team = {};
  try { team = api?.team?.() || team; } catch {}
  return { team, heldBallots: heldBallotsFor(api) };
}

function voteOf(api, record, { now = Date.now(), patch = null, ballot = null } = {}) {
  let ballots = decisionRecords(api, "ballot", record.id);
  if (ballot) ballots = [...ballots.filter(b => b.id !== ballot.id), ballot];
  return decisionState(patch ? afterWrite(record, patch, ballots) : record, ballots, { ...voteInputs(api), now });
}

function voteWakeAt(state) {
  if (state?.phase !== "voting" && state?.phase !== "ended") return Infinity;
  const deadline = Date.parse(state.deadline);
  return Number.isFinite(deadline) ? deadline + (state.counting || state.phase === "ended" ? VOTE_GRACE_MS : 0) : Infinity;
}

function voteWakeDelay(state, now = Date.now()) {
  const at = voteWakeAt(state);
  return at > now ? wakeDelay(at, now) : null;
}

function tiedAt(record, ballots, team, time) {
  const format = teamOf(team).decisionFormat, { deadline } = voteDeadline(record, ballots, format, time);
  if (!deadline || time < Date.parse(deadline)) return [];
  const res = tallyDecision(record, ballots, time, { deadline, format }).result;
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
  HELD_VOTE_TEXT, heldVoteError, heldBallotsOf, heldBallotsFor, validateBallot, definitionChangedAt, tallyDecision, voteDeadline, extensionSince,
  extensionOf, latestWith, timesBeforeEnd, afterWrite, sameBallotAnswer, voteTally, decisionState, voteInputs, voteOf, voteWakeAt, voteWakeDelay, tiedAt, openedAt, tiebreakSince, tiebreakOf, parseDecisionBlock,
  isDecisionFence, decisionBlocks,
};
