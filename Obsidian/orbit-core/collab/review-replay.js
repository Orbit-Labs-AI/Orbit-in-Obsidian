"use strict";

let _core = null;
const core = () => (_core ||= require("./core-constants"));
const inOrder = events => core().causalOrder(events);

const CLOSED_STATES = Object.freeze({ approve: "approved", revise: "changes-requested" });
const WEIGHT = Object.freeze({ pending: 0, revised: 1, approved: 2, "changes-requested": 3 });
const ONE_STEP_MS = 5 * 60000, RETHINK_MS = 60000;
const FIRST = Object.freeze({ state: "pending", start: "pending", round: 1, version: 1, since: "", by: "", at: 0, id: "", after: Object.freeze([]) });

const timeOf = v => Date.parse(v) || 0;
const personOf = e => e.by || e.actor || "";
const waits = step => step.state === "pending" || step.state === "revised";

const MARKS = /(\]\])(?: · round:(\d+):(pending|revised):(\S*))?(?: · changes:([a-z0-9-]+))?(?= · @[a-z0-9-]+$|$)/;
function standingMarks({ round, since = "", state, by = "" }, decision, ballots) {
  const isAsked = state === "changes-requested", start = isAsked ? replay(decision, ballots).start : state;
  return (round > 1 ? ` · round:${round}:${start}:${since}` : "") + (isAsked && by ? ` · changes:${by}` : "");
}
const shownRationale = values => (core().isReviewDecision(values) ? String(values.rationale || "").replace(MARKS, "$1") : values?.rationale || "");

function firstStep(event) {
  const [, , number, start, since, asker] = MARKS.exec(event.patch?.rationale || "") || [], round = Number(number);
  const isMarked = Number.isSafeInteger(round) && round > 1 && (!since || core().iso(since)), step = isMarked ? { ...FIRST, round, start, state: start, since } : FIRST;
  return asker ? { ...step, state: "changes-requested", by: asker } : { ...step, by: personOf(event) };
}

function votesOf(ballots, until) {
  const votes = [];
  for (const b of ballots || []) for (const e of b?.history || []) {
    const p = e.patch || {}, at = timeOf(e.at);
    if (at > until || !(Object.hasOwn(p, "choices") || p.withdrawn === true)) continue;
    votes.push({ voter: e.actor || "", at, id: e.id || "", choice: p.withdrawn ? "" : (p.choices || [])[0] || "" });
  }
  return votes.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

function writtenAfter(step, other) {
  const seen = new Set(), queue = [...step.after];
  while (queue.length) {
    const s = queue.pop();
    if (s === other) return true;
    if (seen.has(s)) continue;
    seen.add(s);
    queue.push(...s.after);
  }
  return false;
}
function newestOf(steps) {
  const own = [...new Set(steps)];
  return own.length < 2 ? own : own.filter(s => !own.some(o => o !== s && writtenAfter(o, s)));
}
const compareStates = (a, b) => WEIGHT[a] - WEIGHT[b];
const outweighs = (a, b) => (a.version - b.version || compareStates(a.state, b.state) || a.round - b.round || a.at - b.at || (a.id > b.id ? 1 : -1)) > 0;
function standing(steps) {
  if (steps.length < 2) return steps[0] || FIRST;
  const top = steps.reduce((a, b) => (outweighs(b, a) ? b : a));
  return { ...top, round: Math.max(...steps.map(s => s.round)) };
}

function reader(history, ballots, until) {
  const reviewers = new Set(history.flatMap(e => e.patch?.eligible || []));
  const votes = votesOf(ballots, until).filter(v => !reviewers.size || reviewers.has(v.voter));
  const closings = history.filter(e => e.patch?.status === "closed" && CLOSED_STATES[e.patch.outcome]);
  const inRound = (v, step) => step.round === 1 || v.at >= timeOf(step.since);
  const lastVotes = at => [...new Map(votes.filter(v => v.at <= at).map(v => [v.voter, v])).values()].sort((a, b) => a.at - b.at);
  const voteOf = (e, choice) => {
    const at = timeOf(e.at), gap = v => Math.abs(at - v.at);
    const own = votes.filter(v => v.voter === personOf(e)).sort((a, b) => gap(a) - gap(b))[0];
    return own?.choice === choice ? { ...own, close: gap(own) <= ONE_STEP_MS } : null;
  };
  const supporter = (e, step, choice) => {
    const own = voteOf(e, choice);
    return own && (own.close || inRound(own, step)) ? own : lastVotes(timeOf(e.at)).filter(v => v.choice === choice && inRound(v, step)).at(-1) || null;
  };
  const closed = v => closings.some(e => personOf(e) === v.voter && e.patch.outcome === v.choice && Math.abs(timeOf(e.at) - v.at) <= ONE_STEP_MS);
  const asked = (step, at) => (waits(step) ? lastVotes(at).filter(v => v.choice === "revise" && inRound(v, step) && !closed(v)).at(-1) || null : null);
  const rethought = e => closings.some(c => c.parents?.includes(e.id) && personOf(c) === personOf(e)
    && votes.some(v => v.voter === personOf(c) && v.choice === c.patch.outcome && v.at >= timeOf(e.at) && v.at <= timeOf(c.at) && v.at - timeOf(e.at) <= RETHINK_MS));

  const stepOf = (e, base) => {
    const { status, outcome } = e.patch || {}, by = personOf(e);
    if (!e.parents?.length) return firstStep(e);
    if (status === "closed" && outcome === "approve") {
      const vote = supporter(e, base, "approve");
      return vote && { ...base, state: "approved", by: vote.voter };
    }
    if (status === "closed" && outcome === "revise") return { ...base, state: "changes-requested", by: supporter(e, base, "revise")?.voter || by };
    if (status !== "open") return null;
    const changes = base.state === "changes-requested" || Boolean(asked(base, timeOf(e.at)));
    if (!changes && base.state !== "approved") return null;
    const state = changes ? "revised" : "pending";
    return { state, start: state, round: base.round + 1, version: base.version + (changes && rethought(e) ? 0 : 1), since: e.at, by };
  };
  return { asked, stepOf };
}

function replay(decision, ballots = [], until = Infinity) {
  const history = decision?.history || [], pick = ({ state, round, start, since, by }) => ({ state, round, start, since, by });
  if (!history.length) return pick({ ...FIRST, state: (decision?.values?.status === "closed" && CLOSED_STATES[decision.values.outcome]) || FIRST.state });
  const { asked, stepOf } = reader(history, ballots, until), steps = new Map(), followed = new Set();
  const nodes = history.map(e => ({ id: e.id, parents: e.parents || [], event: e }));
  for (const { id, parents, event } of inOrder(nodes)) {
    const before = newestOf(parents.flatMap(p => { followed.add(p); return steps.get(p) || []; }));
    const step = timeOf(event.at) > until ? null : stepOf(event, standing(before));
    steps.set(id, step ? [{ ...step, at: timeOf(event.at), id: id || "", after: before }] : before);
  }
  const last = standing(newestOf(history.filter(e => !followed.has(e.id)).flatMap(e => steps.get(e.id))));
  const vote = asked(last, until);
  return pick(vote ? { ...last, state: "changes-requested", by: vote.voter } : last);
}

function roundAt(decision, ballots = [], at = Infinity) {
  const limit = typeof at === "number" ? at : Date.parse(at);
  return replay(decision, ballots, Number.isNaN(limit) ? Infinity : limit).round;
}

module.exports = { replay, roundAt, standingMarks, shownRationale, CLOSED_STATES, compareStates };
