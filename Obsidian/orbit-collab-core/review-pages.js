"use strict";

const COMMIT_DELAY_MS = 60000, SECOND = 1000;
const linkedPath = r => { const m = /\[\[([^\]|#]+)/.exec(String(r || ""))?.[1]?.trim(); return m ? (/\.md$/i.test(m) ? m : `${m}.md`) : ""; };
const startedAt = rec => String(rec?.history?.[0]?.at || "");
const beganAt = rec => Date.parse(startedAt(rec)) || 0;
const samePath = (a, b) => String(a || "").normalize("NFC") === String(b || "").normalize("NFC");

function historyOf({ moves, lifecycle }) {
  const ask = (owner, name, unknown) => (...values) => { try { return owner[name](...values) ?? unknown(...values); } catch { return unknown(...values); } };
  return {
    isRead: ask(moves, "ready", () => false), trail: ask(moves, "trail", path => [path]), stepsTo: ask(moves, "history", () => []), moves: ask(moves, "list", () => []),
    eventsOf: ask(lifecycle, "history", () => []), deletionsAt: ask(lifecycle, "deletionsAt", () => []),
  };
}

const cameIn = (events, path, commit) => events.some(e => e.commit === commit && e.event !== "deleted" && samePath(e.to || e.path, path));

function birthOf(events, path) {
  const last = events.at(-1);
  if (!last || !cameIn(events, path, last.commit)) return null;
  return events.findLast(e => e.event === "created" || e.event === "restored") || events[0];
}

function placeSince(named, began, { history, locate }) {
  const places = history.trail(named, { since: began }), isRecorded = steps => steps.length > 0 && steps.every(step => step.sha);
  return places.find(path => locate(path) || isRecorded(history.stepsTo(path))) || places[0];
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

function pageOfReview(decision, holders, { locate = path => path, reviewAt = () => null, lastStepAt = beganAt, isApproved = () => true, ...sources } = {}) {
  const history = historyOf(sources), linked = linkedPath(decision?.values?.rationale), asked = beganAt(decision), outlives = end => !isApproved(decision) || end.at < lastStepAt(decision);
  const follow = (named, began) => {
    const since = began - began % SECOND, own = placeSince(named, began, { history, locate }), page = locate(own), isShared = step => step.sha || began === asked || !history.eventsOf(own).length;
    const left = history.stepsTo(own).find(step => samePath(step.from, named) && step.at >= since && isShared(step)), ends = history.deletionsAt(own, since), isAtName = Boolean(page) && samePath(own, named);
    if (page && (left || (isAtName && !ends.length))) return { page: successorOf({ named, own, began, left }, holders, { history, reviewAt }) || page, began };
    const heirs = heirsOf({ named, own, began, ends }, holders, history);
    if (heirs.length) return { page: heirs.length === 1 ? heirs[0] : "", began };
    const next = ends.length && outlives(ends[0]) ? follow(own, ends[0].at + SECOND) : null;
    return next?.page && (!holders.length || holders.includes(next.page)) ? next : { page: "", began, mayGuess: isAtName || !ends.length };
  };
  const { page, began, mayGuess } = linked ? follow(linked, asked) : { page: holders.length === 1 ? holders[0] : "", began: asked };
  const unread = mayGuess ? holders.filter(path => !birthOf(history.eventsOf(path), path)) : [];
  return unread.length === 1 ? { page: unread[0], isSure: false, began } : { page, isSure: history.isRead(), began };
}

function vacatedAt(path, sources) {
  const history = historyOf(sources), left = history.moves().filter(move => samePath(move.from, path));
  return Math.max(0, ...[...left, ...history.deletionsAt(path)].map(({ at }) => at + SECOND));
}

module.exports = { linkedPath, startedAt, pageOfReview, vacatedAt };
