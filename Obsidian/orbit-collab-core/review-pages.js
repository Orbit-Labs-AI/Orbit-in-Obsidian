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
    eventsOf: ask(lifecycle, "history", () => []), deletions: ask(lifecycle, "deletions", () => []),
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

function heirsOf(decision, { named, ends }, holders, history) {
  const isKnown = ends.length > 0 || history.eventsOf(named).some(e => samePath(e.path, named) || samePath(e.to, named)), sinceRequest = ({ at }) => at + SECOND > beganAt(decision) && at - beganAt(decision) <= COMMIT_DELAY_MS;
  return holders.filter(path => {
    const events = history.eventsOf(path);
    return isKnown ? ends.includes(birthOf(events, path)?.commit) : events.some(sinceRequest);
  });
}

function successorOf(decision, { named, own, left }, holders, { history, reviewAt }) {
  if (!left?.sha || holders.some(path => samePath(path, own))) return "";
  const other = reviewAt(own), began = beganAt(decision), isLater = left.at - began <= COMMIT_DELAY_MS || Boolean(other && beganAt(other) < began);
  return (isLater && holders.find(path => cameIn(history.eventsOf(path), named, left.sha))) || "";
}

function pageOfReview(decision, holders, { locate = path => path, reviewAt = () => null, ...sources } = {}) {
  const history = historyOf(sources), isRead = history.isRead(), named = linkedPath(decision?.values?.rationale);
  if (!named) return { page: holders.length === 1 ? holders[0] : "", isSure: isRead };
  const began = beganAt(decision), since = began - began % SECOND, own = placeSince(named, began, { history, locate });
  const isMoved = !samePath(own, named), left = isMoved && history.stepsTo(own).find(step => samePath(step.from, named) && step.at >= since);
  const ends = history.deletions(own, since).map(({ commit }) => commit);
  if (locate(own) && (isMoved ? left : !ends.length)) return { page: successorOf(decision, { named, own, left }, holders, { history, reviewAt }) || locate(own), isSure: isRead };
  const heirs = heirsOf(decision, { named, ends }, holders, history), unread = holders.filter(path => !birthOf(history.eventsOf(path), path));
  if (heirs.length || ends.length || unread.length !== 1) return { page: heirs.length === 1 ? heirs[0] : "", isSure: isRead };
  return { page: unread[0], isSure: false };
}

function vacatedAt(path, sources) {
  const history = historyOf(sources), left = history.moves().filter(move => samePath(move.from, path));
  return Math.max(0, ...[...left, ...history.deletions(path)].map(({ at }) => at + SECOND));
}

module.exports = { linkedPath, startedAt, pageOfReview, vacatedAt };
