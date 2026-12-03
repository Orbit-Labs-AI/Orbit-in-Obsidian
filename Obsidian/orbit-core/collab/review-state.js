"use strict";
const { loginList } = require("./mentions");
const { documentAuthors } = require("./document-metadata");
const { span } = require("./properties");

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MARKER = "> [!danger] Agent 撰写";
const CALLOUT = /^> \[!(danger|warning|info|success)(?:\|orbit-review-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}))?\][ \t]*Agent 撰写/;
const CALLOUT_TYPES = Object.freeze({ pending: "danger", "changes-requested": "warning", revised: "info", approved: "success" });
const TYPE_STATES = Object.freeze({ danger: "pending", warning: "changes-requested", info: "revised", success: "approved" });
const BANNERS = Object.freeze({
  pending: who => `待 ${who} 审阅`, "changes-requested": who => `${who} 要求修改`,
  revised: who => `已修改，待 ${who} 复审`, approved: who => `${who} 已审阅通过`,
});
const OPTIONS = Object.freeze([{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }]);
const HELD_VERDICT_TEXT = "One verdict cannot be read on this device; the review waits for it.";
const MOVES = Object.freeze({ pending: ["approved", "changes-requested"], revised: ["approved", "changes-requested"],
  "changes-requested": ["revised", "approved"], approved: ["pending"] });
const VERDICTS = ["approved", "changes-requested", "pending"];
const CLOSED_STATES = Object.freeze({ approve: "approved", revise: "changes-requested" });

function legacyReview(frontmatter) {
  return Boolean(frontmatter) && frontmatter.origin === "agent" && Object.hasOwn(frontmatter, "orbit_reviewers");
}
function reviewersOf(frontmatter) {
  if (!frontmatter) return [];
  const own = Object.hasOwn(frontmatter, "Reviewer") ? loginList(frontmatter.Reviewer) : [];
  return (own.length ? own : loginList(frontmatter.orbit_reviewers)).filter(login => login !== "agent");
}
function bodyStart(raw) {
  const front = span(raw);
  const eol = front?.eol || (raw.includes("\r\n") ? "\r\n" : "\n");
  const afterClose = front ? (raw.slice(front.to).match(/^\r?\n/)?.[0]?.length || 0) : 0;
  return { front, eol, afterClose, start: front ? front.to + afterClose : 0 };
}
function readCallout(raw) {
  if (typeof raw !== "string") return null;
  const { start } = bodyStart(raw), body = raw.slice(start), lead = /^(?:[ \t]*\r?\n)*/.exec(body)[0], rest = body.slice(lead.length);
  const end = rest.search(/\r?\n/), first = end < 0 ? rest : rest.slice(0, end);
  const match = CALLOUT.exec(first);
  return match ? { type: match[1], state: TYPE_STATES[match[1]], decisionId: match[2] || "", line: first } : null;
}
function replay(decision, ballots = []) {
  const steps = [];
  for (const event of decision?.history || []) {
    const patch = event.patch || {};
    if (!event.parents?.length) steps.push({ at: event.at, kind: "created" });
    else if (patch.status === "closed") steps.push({ at: event.at, kind: "closed", outcome: patch.outcome || "" });
    else if (patch.status === "open") steps.push({ at: event.at, kind: "opened" });
  }
  for (const ballot of ballots) {
    for (const event of ballot.history || []) {
      if (!Object.hasOwn(event.patch || {}, "choices")) continue;
      const choice = (event.patch.choices || [])[0] || "";
      if (choice) steps.push({ at: event.at, kind: "ballot", choice });
    }
  }
  steps.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  let state = "pending", round = 1, start = "pending", since = "";
  for (const step of steps) {
    if (step.kind === "ballot" && step.choice === "revise" && state !== "approved") state = "changes-requested";
    else if (step.kind === "closed") state = CLOSED_STATES[step.outcome] || state;
    else if (step.kind === "opened") {
      if (state === "approved") { state = "pending"; round += 1; since = step.at; }
      else if (state === "changes-requested") { state = "revised"; round += 1; since = step.at; }
      start = state;
    }
  }
  if (decision?.values?.status === "closed" && decision.values.outcome === "approve") state = "approved";
  return { state, round, start, since };
}
function roundAt(decision, ballots = [], at = Infinity) {
  const limit = typeof at === "number" ? at : Date.parse(at), early = event => !(Date.parse(event?.at) > limit);
  return replay({ ...decision, values: {}, history: (decision?.history || []).filter(early) },
    (ballots || []).map(ballot => ({ ...ballot, history: (ballot?.history || []).filter(early) }))).round;
}
function reviewState(frontmatter, { decision = null, ballots = [], callout = null, held = 0 } = {}) {
  if (!frontmatter) return null;
  const reviewers = reviewersOf(frontmatter);
  if (!reviewers.length) return null;
  if (legacyReview(frontmatter)) {
    const declared = STATES.includes(frontmatter.orbit_review) ? frontmatter.orbit_review : "";
    const open = frontmatter.status === "review";
    if (!open && !declared) return null;
    let state = "approved";
    if (open) state = declared && declared !== "approved" ? declared : "pending";
    const decisionId = typeof frontmatter.orbit_review_decision === "string" && UUID.test(frontmatter.orbit_review_decision) ? frontmatter.orbit_review_decision : "";
    const round = Number.isSafeInteger(frontmatter.orbit_review_round) && frontmatter.orbit_review_round > 0 ? frontmatter.orbit_review_round : 1;
    return { state, reviewers, decisionId, round, authors: documentAuthors(frontmatter) };
  }
  if (decision) {
    const { state, round, start, since } = replay(decision, ballots), begun = round > 1 && typeof since === "string" && since ? { since } : {};
    if (held > 0) return { state: start, reviewers, decisionId: decision.id, round, ...begun, authors: documentAuthors(frontmatter), incomplete: true, held };
    return { state, reviewers, decisionId: decision.id, round, ...begun, authors: documentAuthors(frontmatter) };
  }
  if (callout?.state) return { state: callout.state, reviewers, decisionId: callout.decisionId || "", round: 1, authors: documentAuthors(frontmatter) };
  return null;
}
function reviewRequester(info, decision, ballot) {
  if (!info || !decision?.values || decision.archived || Object.keys(decision.conflicts || {}).length) return "";
  const owner = decision.values.owner;
  if (typeof owner !== "string" || !owner) return "";
  const tagged = /\s·\s@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)$/.exec(String(decision.values.rationale || "").trim())?.[1] || "";
  if (tagged && tagged === owner) return owner;
  if (!info.reviewers.includes(owner)) return owner;
  const created = Date.parse(decision.history?.[0]?.at || ""), voted = Date.parse(ballot?.history?.[0]?.at || "");
  return Number.isFinite(created) && (!Number.isFinite(voted) || voted - created > 60000) ? owner : "";
}
function waitsFor(info, actor, requester = "") {
  return require("./review-waits").waitsFor(info, actor, requester);
}
function canStepReview(info, to, actor, { requester = "", canEditPage = false } = {}) {
  if (!info || !actor || !MOVES[info.state]?.includes(to)) return false;
  if (to === "pending" && info.state === "approved") {
    return info.reviewers.includes(actor)
      || info.authors.includes(actor)
      || (!info.authors.length && Boolean(requester) && requester === actor)
      || Boolean(canEditPage);
  }
  if (to === "revised" && info.state === "changes-requested") {
    return info.authors.includes(actor)
      || (!info.authors.length && (requester ? requester === actor : Boolean(canEditPage)));
  }
  return info.reviewers.includes(actor);
}
function bannerLine(state, reviewers, actor = "", decisionId = "", { legacy = false } = {}) {
  const who = ["pending", "revised"].includes(state) || !actor ? reviewers.join("、") : actor;
  if (legacy) return `${MARKER} · ${BANNERS[state](who)}`;
  const hook = UUID.test(decisionId || "") ? `|orbit-review-${decisionId}` : "";
  return `> [!${CALLOUT_TYPES[state] || "danger"}${hook}] Agent 撰写 · ${BANNERS[state](who)}`;
}
function legacyPatch(state, round, decisionId) {
  return { orbit_review: state, ...(state === "revised" || state === "pending" ? { orbit_review_round: round + 1 } : {}),
    ...(UUID.test(decisionId || "") ? { orbit_review_decision: decisionId } : {}), status: state === "approved" ? undefined : "review" };
}
function recolor(raw, state, decisionId) {
  const callout = readCallout(raw);
  if (!callout || !CALLOUT_TYPES[state]) return raw;
  const hook = UUID.test(decisionId || "") ? `|orbit-review-${decisionId}` : "";
  return withBanner(raw, callout.line.replace(/^> \[![^\]]*\]/, `> [!${CALLOUT_TYPES[state]}${hook}]`));
}
function withBanner(raw, line) {
  const { front, eol, afterClose, start } = bodyStart(raw);
  const body = raw.slice(start), lead = /^(?:[ \t]*\r?\n)*/.exec(body)[0], rest = body.slice(lead.length);
  const end = rest.search(/\r?\n/), first = end < 0 ? rest : rest.slice(0, end);
  if (CALLOUT.test(first)) return raw.slice(0, start) + lead + line + rest.slice(first.length);
  const gap = front && afterClose === 0 ? eol + eol : (lead || eol);
  return `${raw.slice(0, start)}${gap}${line}${eol}${eol}${rest}`;
}

module.exports = { HELD_VERDICT_TEXT, reviewState, reviewersOf, legacyReview, readCallout, replay, roundAt, reviewRequester, waitsFor, canStepReview, bannerLine, withBanner, legacyPatch, recolor,
  STATES, MOVES, VERDICTS, MARKER, CALLOUT, CALLOUT_TYPES, OPTIONS };
