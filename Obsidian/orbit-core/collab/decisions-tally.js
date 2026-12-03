"use strict";

const { validLogin } = require("../runtime/login");
const { fencedBlocks } = require("../markdown/fences");
const {
  FLAGS_OF, DECISION_FORMAT, TIEBREAK_IGNORED, UUID,
  DEFINITION, RECHECK_FIELDS, TALLY_FIELDS, EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, DAY,
  has, plain, ensure, stable, validateFields, teamOf, causalOrder,
} = require("./core-constants");

function validateBallot(decision, ballot, actor, at, deadline = decision.values.closesAt) {
  const values = decision.values;
  ensure(!Object.keys(decision.conflicts).length, "Decision has unresolved conflicts.");
  ensure(!values.eligible.length || values.eligible.includes(actor), "This identity is not eligible for this decision.");
  ensure(!deadline || Date.parse(at) <= Date.parse(deadline), "The decision deadline has passed.");
  ensure(ballot.decisionId === decision.id, "Ballot references another decision.");
  if (ballot.withdrawn) {
    ensure(ballot.choices.length === 0 && ballot.otherText === "", "A withdrawn ballot must have no choices or input.");
    return;
  }
  ensure(ballot.choices.length > 0 && (values.mode === "multiple" || ballot.choices.length === 1), "Choose the required number of options.");
  const allowed = new Set([...values.options.map((item) => item.id), ...(values.allowOther ? ["other"] : [])]);
  ensure(ballot.choices.every((item) => allowed.has(item)), "Unknown ballot option.");
  ensure(ballot.choices.includes("other") ? ballot.otherText.trim().length > 0 : ballot.otherText === "", "Other requires your own text; remove it when not selected.");
}

const historyChangeCache = new WeakMap();
function fieldsKey(fields) {
  if (fields === RECHECK_FIELDS) return "R";
  if (fields === TALLY_FIELDS) return "T";
  if (fields === DEFINITION) return "D";
  return fields.join(",");
}

function definitionChangedAt(decision, fields = RECHECK_FIELDS) {
  const events = decision?.history || [];
  if (events.length < 2) return "";
  const lastEv = events[events.length - 1];
  const fKey = fieldsKey(fields);
  let hBucket = historyChangeCache.get(events);
  if (hBucket && hBucket.len === events.length && hBucket.lastId === lastEv?.id && hBucket.lastAt === lastEv?.at) {
    if (hBucket.map.has(fKey)) return hBucket.map.get(fKey);
  } else {
    hBucket = { len: events.length, lastId: lastEv?.id, lastAt: lastEv?.at, map: new Map() };
    historyChangeCache.set(events, hBucket);
  }
  const states = new Map(), CONFLICT = {};
  let latest = "";
  for (const event of causalOrder(events)) {
    const parents = event.parents.map((id) => states.get(id)).filter(Boolean), state = {};
    let changed = false;
    for (const field of fields) {
      const before = !parents.length ? undefined : parents.every((parent) => parent[field] === parents[0][field]) ? parents[0][field] : CONFLICT;
      state[field] = has(event.patch, field) ? stable(event.patch[field]) : before;
      if (parents.length && has(event.patch, field) && state[field] !== before) changed = true;
    }
    states.set(event.id, state);
    if (changed && event.at > latest) latest = event.at;
  }
  hBucket.map.set(fKey, latest);
  return latest;
}

const ballotsIndexCache = new WeakMap();
const validBallotValuesCache = new WeakMap();

function getBallotsForDecision(ballots, decisionId) {
  if (!Array.isArray(ballots) || !ballots.length) return [];
  const len = ballots.length, frozen = Object.isFrozen(ballots);
  let cached = ballotsIndexCache.get(ballots);
  let valid = Boolean(cached) && cached.len === len;
  if (valid && !frozen) {
    for (let i = 0; i < len; i++) {
      if (cached.refs[i] !== ballots[i]) { valid = false; break; }
    }
  }
  if (!valid) {
    const byDecision = new Map();
    for (let i = 0; i < len; i++) {
      const b = ballots[i];
      if (!b) continue;
      const dId = b.values?.decisionId || (typeof b.id === "string" && b.id.includes("--") ? b.id.slice(0, b.id.indexOf("--")) : "");
      if (!dId) continue;
      let list = byDecision.get(dId);
      if (!list) { list = []; byDecision.set(dId, list); }
      list.push(b);
      if (typeof b.id === "string" && b.id.includes("--")) {
        const prefixId = b.id.slice(0, b.id.indexOf("--"));
        if (prefixId && prefixId !== dId) {
          let alt = byDecision.get(prefixId);
          if (!alt) { alt = []; byDecision.set(prefixId, alt); }
          alt.push(b);
        }
      }
    }
    cached = {
      len,
      refs: frozen ? null : ballots.slice(),
      byDecision,
    };
    ballotsIndexCache.set(ballots, cached);
  }
  return cached.byDecision.get(decisionId) || [];
}

function checkBallotFieldsCached(values) {
  if (!values || typeof values !== "object") {
    validateFields("ballot", values, true);
    return;
  }
  const hit = validBallotValuesCache.get(values);
  const choices = values.choices;
  if (hit && hit.decisionId === values.decisionId && hit.owner === values.owner
    && hit.withdrawn === values.withdrawn && hit.otherText === values.otherText
    && hit.choicesRef === choices && Array.isArray(choices) && hit.choicesStr === choices.join("\0")
    && hit.keyCount === Object.keys(values).length) {
    return;
  }
  validateFields("ballot", values, true);
  validBallotValuesCache.set(values, {
    decisionId: values.decisionId,
    owner: values.owner,
    withdrawn: values.withdrawn,
    otherText: values.otherText,
    choicesRef: choices,
    choicesStr: Array.isArray(choices) ? choices.join("\0") : "",
    keyCount: Object.keys(values).length,
  });
}

function latestBallotAt(history) {
  if (!Array.isArray(history) || !history.length) return "";
  let latest = "";
  for (let i = 0; i < history.length; i++) {
    const at = history[i].at;
    if (at > latest) latest = at;
  }
  return latest;
}

function decisionSignatureKey(decision) {
  const v = decision.values || {};
  const conflictKeys = decision.conflicts ? Object.keys(decision.conflicts) : [];
  const hist = decision.history || [];
  const lastEv = hist.length ? hist[hist.length - 1] : null;
  let optsSig = "";
  if (Array.isArray(v.options)) {
    for (let i = 0; i < v.options.length; i++) optsSig += `${v.options[i]?.id || ""}:${v.options[i]?.label || ""},`;
  }
  const eligSig = Array.isArray(v.eligible) ? v.eligible.join(",") : "";
  const tb = decision.tiebreak ? `${decision.tiebreak.choice}:${decision.tiebreak.actor}:${decision.tiebreak.at}:${decision.tiebreak.flag}` : "";
  const ext = decision.extension ? `${decision.extension.extensions}:${decision.extension.deadline}:${decision.extension.since}:${decision.extension.reason}` : "";
  return `${decision.id}|${(decision.heads || []).join(",")}|${conflictKeys.join(",")}|${hist.length}:${lastEv?.id || ""}:${lastEv?.at || ""}|${v.status || ""}|${v.outcome || ""}|${v.mode || ""}|${v.allowOther ? 1 : 0}|${v.quorum ?? ""}|${v.closesAt || ""}|${v.owner || ""}|${optsSig}|${eligSig}|${tb}|${ext}`;
}

function ballotBucketSignature(bucket) {
  if (!bucket.length) return "0";
  let out = `${bucket.length}:`;
  for (let i = 0; i < bucket.length; i++) {
    const b = bucket[i];
    const v = b.values || {};
    const hist = b.history || [];
    const cLen = b.conflicts ? Object.keys(b.conflicts).length : 0;
    out += `${b.id}|${(b.heads || []).join(",")}|${cLen}|${v.owner || ""}|${v.decisionId || ""}|${v.withdrawn ? 1 : 0}|${Array.isArray(v.choices) ? v.choices.join(",") : ""}|${v.otherText || ""}|${hist.length}:${latestBallotAt(hist)};`;
  }
  return out;
}

function cloneTally(t) {
  return {
    counts: { ...t.counts },
    voters: t.voters,
    quorumMet: t.quorumMet,
    ballots: t.ballots.map(b => ({ ...b, choices: [...b.choices] })),
    excluded: t.excluded,
    closed: t.closed,
    void: t.void.map(v => ({ ...v, choices: [...v.choices] })),
    editedAt: t.editedAt,
    result: { ...t.result, ...(t.result.tied ? { tied: [...t.result.tied] } : {}) },
  };
}

function cloneDecisionState(s) {
  const tally = s.tally ? cloneTally(s.tally) : null;
  return {
    ...s,
    tally,
    result: tally ? tally.result : null,
  };
}

const tallyCache = new Map();
const stateCache = new Map();
const TALLY_CACHE_MAX = 256;
const STATE_CACHE_MAX = 256;


const HELD_VOTE_TEXT = "One vote cannot be read on this device; the result waits for it.";
const heldOf = (settings, id) => { try { return Number(settings?.heldBallots?.(id)) || 0; } catch { return 0; } };

function heldBallotsOf(held, decisionId) {
  const records = Array.isArray(held?.records) ? held.records : [];
  return records.filter((entry) => (entry.kind === "ballot" && String(entry.id).startsWith(`${decisionId}--`)) || (entry.kind === "decision" && entry.id === decisionId)).length;
}

function tallyDecision(decision, ballots, now = Date.now(), { deadline, format = 1, held = 0, _bucket = null, _decSig = "", _balSig = "" } = {}) {
  const values = decision.values;
  const ends = deadline === undefined ? values?.closesAt : deadline;
  const endsMs = ends ? Date.parse(ends) : NaN;
  const nowNum = now instanceof Date ? now.getTime() : Number(now);
  const deadlinePassed = Boolean(ends && Number.isFinite(endsMs) && nowNum >= endsMs);
  const closedFlag = values?.status !== "open" || deadlinePassed;

  const bucket = _bucket || getBallotsForDecision(ballots, decision.id);
  const canCache = (!ends || Number.isFinite(endsMs)) && !(held > 0);
  const cacheKey = canCache
    ? `${_decSig || decisionSignatureKey(decision)}||${_balSig || ballotBucketSignature(bucket)}||${ends || ""}||${closedFlag ? 1 : 0}||${format}`
    : "";
  if (cacheKey) {
    const hit = tallyCache.get(cacheKey);
    if (hit) {
      tallyCache.delete(cacheKey);
      tallyCache.set(cacheKey, hit);
      return cloneTally(hit);
    }
  }

  const tally = { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [], editedAt: "",
    result: { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false } };
  if (Object.keys(decision.conflicts).length) return tally;
  const allowedSet = new Set();
  for (const item of values.options) {
    tally.counts[item.id] = 0;
    allowedSet.add(item.id);
  }
  if (values.allowOther) tally.counts.other = 0;
  tally.closed = closedFlag;
  tally.editedAt = definitionChangedAt(decision);
  const eligibleSet = values.eligible.length ? new Set(values.eligible) : null;
  const seen = new Set();
  for (let i = 0; i < bucket.length; i++) {
    const ballot = bucket[i];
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
    let reason = "";
    if (eligibleSet && !eligibleSet.has(actor)) reason = "eligibility";
    else if (ends && Date.parse(at) > endsMs) reason = "deadline";
    else if (choices.some((choice) => choice !== "other" && !allowedSet.has(choice))) reason = "option-removed";
    else if (choices.includes("other") && !values.allowOther) reason = "other-disabled";
    else if (values.mode !== "multiple" && choices.length > 1) reason = "mode";
    if (reason) { tally.excluded++; tally.void.push({ actor, choices: [...choices], otherText, at, reason }); continue; }
    tally.voters++;
    for (const choice of choices) tally.counts[choice]++;
    tally.ballots.push({ actor, choices: [...choices], otherText, at, preEdit: Boolean(tally.editedAt) && at < tally.editedAt });
  }
  tally.ballots.sort((a, b) => a.actor.localeCompare(b.actor));
  tally.void.sort((a, b) => a.actor.localeCompare(b.actor));
  tally.quorumMet = tally.voters >= values.quorum;
  const result = tally.result;
  result.empty = tally.voters === 0; result.belowQuorum = tally.voters < values.quorum;
  if (result.kind === "single" && !result.empty && !result.belowQuorum) {
    const order = [...values.options.map((item) => item.id), ...(values.allowOther ? ["other"] : [])];
    const top = Math.max(...order.map((id) => tally.counts[id])), leaders = order.filter((id) => tally.counts[id] === top);
    if (format >= DECISION_FORMAT && leaders.length === 1 && leaders[0] === "other") {
      const answers = new Set(tally.ballots.filter((ballot) => ballot.choices.includes("other")).map((ballot) => ballot.otherText.trim().replace(/\s+/g, " ")));
      if (answers.size === 1) {
        result.winner = "other";
        result.otherText = [...answers][0];
      } else {
        result.other = true;
      }
    } else if (leaders.length === 1) result.winner = leaders[0];
    else result.tied = leaders;
  }
  if (held > 0) {
    tally.held = held;
    tally.quorumMet = false;
    delete result.winner; delete result.tied; delete result.other; delete result.otherText;
    result.incomplete = true;
  }
  if (cacheKey) {
    tallyCache.set(cacheKey, tally);
    if (tallyCache.size > TALLY_CACHE_MAX) tallyCache.delete(tallyCache.keys().next().value);
    return cloneTally(tally);
  }
  return tally;
}

function extensionSince(record) {
  const opened = openedAt(record), changed = definitionChangedAt(record, TALLY_FIELDS);
  return opened > changed ? opened : changed;
}

function extensionOf(record, flags = []) {
  if (!record || record.kind !== "decision" || !record.values?.closesAt) return null;
  const since = extensionSince(record);
  let best = null;
  for (const flag of flags) {
    if (flag.flag !== "extension" || (flag.since || "") !== since) continue;
    if (!best || flag.extensions > best.extensions || (flag.extensions === best.extensions && flag.at < best.at)) {
      best = { extensions: flag.extensions, deadline: flag.deadline, reason: flag.reason, since, at: flag.at, actor: flag.actor, flag: flag.id };
    }
  }
  return best;
}

function voteDeadline(record, ballots, format, now, _bucket = null, _decSig = "", _balSig = "") {
  const values = record.values, closesAt = values.closesAt;
  if (!closesAt || format < DECISION_FORMAT) return { deadline: closesAt || "", extensions: 0, unanswered: "" };
  const bucket = _bucket || getBallotsForDecision(ballots, record.id);
  const times = tallyDecision(record, bucket, now, { deadline: "", _bucket: bucket, _decSig, _balSig }).ballots.map((ballot) => Date.parse(ballot.at)).sort((a, b) => a - b);
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS)), last = times.length ? times[times.length - 1] : -Infinity, length = EXTENSION_DAYS * DAY;
  const startAt = Date.parse(closesAt);
  let at = startAt, extensions = 0, unanswered = "", counted = 0;
  const persisted = record.extension && record.extension.since === extensionSince(record) ? record.extension : null;
  if (persisted && persisted.extensions > 0 && Number.isFinite(Date.parse(persisted.deadline)) && startAt + VOTE_GRACE_MS <= now) {
    const capped = Math.min(persisted.extensions, MAX_EXTENSIONS);
    const floorAt = Math.max(startAt + capped * length, Date.parse(persisted.deadline));
    if (floorAt > at) {
      at = floorAt;
      extensions = capped;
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
  for (let k = 0; k <= MAX_EXTENSIONS; k++) {
    const base = startAt + k * length;
    if (tMs >= base) mask |= bit;
    bit <<= 1;
    if (tMs >= base + VOTE_GRACE_MS) mask |= bit;
    bit <<= 1;
  }
  const pAt = record.extension?.deadline ? Date.parse(record.extension.deadline) : NaN;
  if (Number.isFinite(pAt)) {
    for (let j = 0; j <= MAX_EXTENSIONS; j++) {
      const base = pAt + j * length;
      if (tMs >= base) mask |= bit;
      bit <<= 1;
      if (tMs >= base + VOTE_GRACE_MS) mask |= bit;
      bit <<= 1;
    }
  }
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS));
  if (Number.isFinite(changed)) {
    if (tMs >= changed) mask |= bit;
    bit <<= 1;
    if (tMs >= changed + VOTE_GRACE_MS) mask |= bit;
  }
  return `f2:${mask}`;
}

function stateTimeBucket(record, settings, time) {
  if (!Number.isFinite(time)) return null;
  const values = record.values || {};
  if (Object.keys(record.conflicts || {}).length > 0 || values.status === "draft") {
    if (!values.closesAt) return "cd:none";
    const endsMs = Date.parse(values.closesAt);
    return Number.isFinite(endsMs) ? (time >= endsMs ? "cd:1" : "cd:0") : null;
  }
  if (values.status === "closed") {
    const closedAt = Date.parse(latestWith(record.history, "status")?.at || "");
    if (Number.isFinite(closedAt) && closedAt < time) return "closed:after";
    const sub = f2PhaseBucket(record, settings.decisionFormat, time);
    return sub === null ? null : `closed:${sub}`;
  }
  return f2PhaseBucket(record, settings.decisionFormat, time);
}

function latestWith(history, field) {
  const byEvent = new Map((history || []).map((event) => [event.id, event])), depth = new Map();
  for (const event of causalOrder(history || [])) depth.set(event.id, Math.max(-1, ...event.parents.map((parent) => byEvent.has(parent) ? depth.get(parent) ?? -1 : -1)) + 1);
  let latest = null;
  for (const event of history || []) {
    if (!has(event.patch || {}, field)) continue;
    const order = (depth.get(event.id) ?? 0) - (latest ? depth.get(latest.id) ?? 0 : 0);
    if (!latest || order > 0 || (order === 0 && (event.at > latest.at || (event.at === latest.at && event.id > latest.id)))) latest = event;
  }
  return latest;
}

function decisionState(record, ballots = [], { team = null, now = Date.now(), heldBallots = null } = {}) {
  const settings = { ...teamOf(team), heldBallots }, time = now instanceof Date ? now.getTime() : Number(now), values = record.values;
  const held = heldOf(settings, record.id);
  const bucket = getBallotsForDecision(ballots, record.id);
  const tBucket = stateTimeBucket(record, settings, time);
  const decSig = decisionSignatureKey(record);
  const balSig = ballotBucketSignature(bucket);
  const cacheKey = tBucket !== null && !(held > 0) ? `${decSig}||${balSig}||${settings.decisionFormat}:${settings.tieBreaker || ""}||${tBucket}` : "";
  if (cacheKey) {
    const hit = stateCache.get(cacheKey);
    if (hit) {
      stateCache.delete(cacheKey);
      stateCache.set(cacheKey, hit);
      return cloneDecisionState(hit);
    }
  }

  const state = { phase: "voting", deadline: typeof values.closesAt === "string" ? values.closesAt : "", extensions: 0, unanswered: "", tally: null, result: null,
    outcome: "", decidedBy: "", waiting: "", counting: false, conflicted: Object.keys(record.conflicts || {}).length > 0 };
  if (state.conflicted || values.status === "draft") {
    state.tally = tallyDecision(record, bucket, time, { held, _bucket: bucket, _decSig: decSig, _balSig: balSig }); state.result = state.tally.result;
    if (values.status === "draft") state.phase = "draft";
    else if (values.status === "closed") state.phase = "closed";
    else if (state.deadline && time >= Date.parse(state.deadline)) state.phase = "ended";
    if (state.conflicted) state.waiting = "owner";
    if (cacheKey) {
      stateCache.set(cacheKey, state);
      if (stateCache.size > STATE_CACHE_MAX) stateCache.delete(stateCache.keys().next().value);
      return cloneDecisionState(state);
    }
    return state;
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
  if (cacheKey) {
    stateCache.set(cacheKey, state);
    if (stateCache.size > STATE_CACHE_MAX) stateCache.delete(stateCache.keys().next().value);
    return cloneDecisionState(state);
  }
  return state;
}

function tiedAt(record, ballots, team, time) {
  const { deadline } = voteDeadline(record, ballots, teamOf(team).decisionFormat, time);
  if (!deadline || time < Date.parse(deadline)) return [];
  return tallyDecision(record, ballots, time, { deadline, format: teamOf(team).decisionFormat }).result.tied || [];
}

function openedAt(record) {
  let latest = "";
  for (const event of record.history || []) if (event.patch.status === "open" && event.at > latest) latest = event.at;
  return latest;
}

function tiebreakSince(record) {
  const opened = openedAt(record), changed = definitionChangedAt(record, DEFINITION);
  return opened > changed ? opened : changed;
}

function tiebreakOf(record, flags, team, notes, ballots = []) {
  if (record.kind !== "decision") return null;
  const breaker = team.tieBreaker || record.values.owner, since = tiebreakSince(record);
  let found = null;
  for (const flag of flags) {
    if (flag.flag !== "tiebreak" || flag.at <= since) continue;
    if (flag.actor !== breaker) { if (record.values.status === "open") notes.push({ path: `${FLAGS_OF()}/${flag.id}.json`, message: TIEBREAK_IGNORED }); continue; }
    if (tiedAt(record, ballots, team, Date.parse(flag.at)).includes(flag.choice)) found = { choice: flag.choice, actor: flag.actor, at: flag.at, flag: flag.id };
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
const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function decisionBlocks(text) {
  const found = [];
  for (const block of fencedBlocks(text)) {
    if (!isDecisionFence(block.info)) continue;
    try { const id = JSON.parse(block.body.trim())?.id; if (typeof id === "string" && DECISION_UUID.test(id)) found.push({ line: block.line, id: id.toLowerCase() }); } catch {}
  }
  return found;
}

module.exports = { HELD_VOTE_TEXT, heldBallotsOf,
  validateBallot,
  definitionChangedAt,
  tallyDecision,
  voteDeadline,
  extensionSince,
  extensionOf,
  latestWith,
  decisionState,
  tiedAt,
  openedAt,
  tiebreakSince,
  tiebreakOf,
  parseDecisionBlock,
  isDecisionFence,
  decisionBlocks,
};
