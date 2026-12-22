"use strict";

const COMMIT_DELAY_MS = 60000, SECOND = 1000, CLEARLY = 0.2;
const linkedPath = r => { const m = /\[\[([^\]|#]+)/.exec(String(r || ""))?.[1]?.trim(); return m ? (/\.md$/i.test(m) ? m : `${m}.md`) : ""; };
const startedAt = rec => String(rec?.history?.[0]?.at || "");
const beganAt = rec => Date.parse(startedAt(rec)) || 0;
const samePath = (a, b) => String(a || "").normalize("NFC") === String(b || "").normalize("NFC");

function historyOf({ moves, lifecycle }) {
  const ask = (owner, name, unknown) => (...values) => { try { return owner[name](...values) ?? unknown(...values); } catch { return unknown(...values); } };
  return {
    isRead: ask(moves, "ready", () => false), wasRead: path => ask(moves, "leftFrom", () => null)(path) !== null, trail: ask(moves, "trail", path => [path]), stepsTo: ask(moves, "history", () => []), moves: ask(moves, "list", () => []),
    isLater: ask(moves, "isLater", ({ at }, { since }) => at >= since - since % SECOND),
    eventsOf: ask(lifecycle, "history", () => []), deletionsAt: ask(lifecycle, "deletionsAt", () => []),
  };
}

const cameIn = (events, path, commit) => events.some(e => e.commit === commit && e.event !== "deleted" && samePath(e.to || e.path, path));

function birthOf(events, path) {
  const last = events.at(-1);
  if (!last || !cameIn(events, path, last.commit)) return null;
  return events.findLast(e => e.event === "created" || e.event === "restored") || events[0];
}

function placeSince(named, when, { history, locate }) {
  const places = history.trail(named, when), isRecorded = steps => steps.length > 0 && steps.every(step => step.sha);
  const wayFrom = path => { const steps = history.stepsTo(path), at = steps.findLastIndex(step => samePath(step.from, named)); return at < 0 ? [] : steps.slice(at); };
  const known = places.filter(path => !history.eventsOf(path).length || wayFrom(path).every(step => step.sha));
  return known.find(path => locate(path) || isRecorded(history.stepsTo(path))) || known[0] || places[0];
}

function heirsOf({ named, own, began, ends }, holders, history) {
  if (ends.length) return holders.filter(path => { const birth = birthOf(history.eventsOf(path), path); return ends.some(end => end.commit === birth?.commit); });
  if (!samePath(own, named)) return [];
  const leavers = holders.filter(path => history.stepsTo(path).some(step => samePath(step.from, named)));
  if (leavers.length) return leavers;
  const isKnown = history.eventsOf(named).some(e => samePath(e.path, named) || samePath(e.to, named)), sinceRequest = ({ at }) => at + SECOND > began && at - began <= COMMIT_DELAY_MS;
  return isKnown ? [] : holders.filter(path => history.eventsOf(path).some(sinceRequest));
}

function successorOf({ named, own, began, left }, holders, { history, reviewAt }) {
  if (!left?.sha || holders.some(path => samePath(path, own))) return "";
  const other = reviewAt(own), isLater = left.at - began <= COMMIT_DELAY_MS || Boolean(other && beganAt(other) < began);
  return (isLater && holders.find(path => cameIn(history.eventsOf(path), named, left.sha))) || "";
}

const rowsIn = words => words.split("\n").filter(Boolean);
function shareOf(was, words) {
  const rows = rowsIn(words), before = rowsIn(was), left = new Map();
  for (const row of rows) left.set(row, (left.get(row) || 0) + 1);
  const kept = before.filter(row => left.get(row) > 0 && left.set(row, left.get(row) - 1));
  return kept.length / Math.max(rows.length, before.length, 1);
}
function heirOf({ was, is, there }) {
  if (!was.hasLine || was.words === is.words) return "old";
  if (!is.hasLine) return "new";
  const gain = shareOf(was.words, there.words) - shareOf(was.words, is.words);
  return gain > CLEARLY ? "new" : gain < -CLEARLY ? "old" : "neither";
}

function movedOn({ own, page, isNew }, holders, { history, wentOn, isApproved }) {
  const births = holders.filter(path => !samePath(path, own)).map(path => ({ path, birth: birthOf(history.eventsOf(path), path) })).filter(({ birth }) => birth?.event === "created" && isNew(birth));
  const answers = births.map(({ path, birth }) => wentOn(own, birth.commit, path)), heirs = births.filter((_, at) => answers[at] === "new"), isNobody = answers.includes("neither") && isApproved;
  return { page: heirs.length === 1 ? heirs[0].path : isNobody ? "" : page, isSure: !answers.includes(null), isPending: answers.includes(null) };
}

function pageOfReview(decision, holders, { locate = path => path, reviewAt = () => null, lastStepAt = beganAt, lastEvent = () => "", isApproved = () => true, isReviewed = () => true, wentOn = () => "old", ...sources } = {}) {
  const history = historyOf(sources), linked = linkedPath(decision?.values?.rationale), asked = { since: beganAt(decision), event: String(decision?.history?.[0]?.id || "") }, isPassed = isApproved(decision);
  const outlives = end => !isPassed || !history.isLater({ at: end.at, sha: end.commit }, { since: lastStepAt(decision), event: lastEvent(decision) });
  const bornAfter = when => path => { const birth = birthOf(history.eventsOf(path), path); return !birth || history.isLater({ at: birth.at, sha: birth.commit }, when); };
  const follow = (named, when) => {
    const began = when.since, isNew = ({ at, commit, sha = commit }) => history.isLater({ at, sha }, when), own = placeSince(named, when, { history, locate }), page = locate(own), isShared = step => step.sha || when === asked || !history.eventsOf(own).length;
    const left = history.stepsTo(own).find(step => samePath(step.from, named) && isNew(step) && isShared(step)), ends = history.deletionsAt(own).filter(isNew), isAtName = Boolean(page) && samePath(own, named), hasLine = holders.some(path => samePath(path, own));
    if (page && (left || ((isAtName || hasLine) && !ends.length))) {
      const next = successorOf({ named, own, began, left }, holders, { history, reviewAt });
      return next ? { page: next, isSure: true, began } : { ...movedOn({ own, page, isNew }, holders, { history, wentOn, isApproved: isPassed }), began };
    }
    const heirs = heirsOf({ named, own, began, ends }, holders, history), [end] = ends;
    if (heirs.length) return { page: heirs.length === 1 ? heirs[0] : "", isSure: true, began };
    const after = end && outlives(end) ? { since: end.at + SECOND, gone: end.commit || null } : null, next = after && follow(own, after), later = after ? holders.filter(bornAfter(after)) : [];
    if (next?.page && (later.length ? later.includes(next.page) : isReviewed(next.page))) return next;
    const isCommitted = later.length === 1 && Boolean(birthOf(history.eventsOf(later[0]), later[0]));
    if (later.length === 1 && !next.end && (isCommitted || !isAtName)) return { page: later[0], isSure: isCommitted, began: after.since, isElsewhere: true };
    return { page: "", isSure: true, began, mayGuess: isAtName || !ends.length, isUnclear: isAtName, end: next?.end || (ends.length ? { path: own, ...ends.at(-1) } : null) };
  };
  const { page, isSure, began, isPending = false, isElsewhere = false, isUnclear = false, mayGuess, end = null } = linked ? follow(linked, asked) : { page: holders.length === 1 ? holders[0] : "", isSure: true, began: asked.since };
  const unread = mayGuess ? holders.filter(path => !birthOf(history.eventsOf(path), path)) : [], named = [linked, ...holders].filter(Boolean), isRead = named.every(path => history.isRead(path)), wasRead = named.every(path => history.wasRead(path));
  const candidates = isRead && !isPending ? [] : [...new Set([linked && locate(linked), ...holders])].filter(Boolean), guesses = candidates.length > 1 ? candidates : [];
  if (!isRead && !wasRead && holders.length === 1) return { page: holders[0], isSure: false, began, guesses, end: null };
  if (unread.length === 1) return { page: unread[0], isSure: false, began, guesses, isUnclear: isRead && isUnclear };
  return { page, isSure: isSure && isRead, began, guesses, isElsewhere, end: end && (isRead || history.wasRead(end.path)) ? end : null };
}

function vacatedAt(path, sources) {
  const history = historyOf(sources), left = history.moves().filter(move => samePath(move.from, path));
  return Math.max(0, ...[...left, ...history.deletionsAt(path)].map(({ at }) => at + SECOND));
}

module.exports = { heirOf, linkedPath, startedAt, pageOfReview, vacatedAt };
