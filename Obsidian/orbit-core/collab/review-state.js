"use strict";

const { loginList } = require("./mentions");
const { documentAuthors } = require("./document-metadata");
const { span } = require("./properties");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MARKER = "> [!danger] Agent 撰写", HOOK = "|orbit-review-", OPENING_LINES = 20;
const HOOKED_CALLOUT = /^ {0,3}>[ \t]?\[!([a-z][a-z0-9-]*)\|orbit-review-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]([+-]?)/i;
const PLAIN_CALLOUT = /^> \[!(danger|warning|info|success)\]([+-]?)[ \t]*Agent 撰写/;
const CALLOUT_TYPES = Object.freeze({ pending: "danger", "changes-requested": "warning", revised: "info", approved: "success" });
const TYPE_STATES = Object.freeze({ danger: "pending", warning: "changes-requested", info: "revised", success: "approved" });
const BANNERS = Object.freeze({
  pending: w => `待 ${w} 审阅`, "changes-requested": w => `${w} 要求修改`,
  revised: w => `已修改，待 ${w} 复审`, approved: w => `${w} 已审阅通过`,
});
const OPTIONS = Object.freeze([{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }]);
const HELD_VERDICT_TEXT = "One verdict cannot be read on this device; the review waits for it.";
const MOVES = Object.freeze({
  pending: ["approved", "changes-requested"], revised: ["approved", "changes-requested"],
  "changes-requested": ["revised", "approved"], approved: ["pending"],
});
const VERDICTS = ["approved", "changes-requested", "pending"];
const CLOSED_STATES = Object.freeze({ approve: "approved", revise: "changes-requested" });

const legacyReview = fm => Boolean(fm) && fm.origin === "agent" && Object.hasOwn(fm, "orbit_reviewers");
const calloutHeader = (state, id) =>
  `> [!${CALLOUT_TYPES[state] || "danger"}${UUID.test(id || "") ? `|orbit-review-${id}` : ""}]`;

function reviewersOf(fm) {
  if (!fm) return [];
  const own = Object.hasOwn(fm, "Reviewer") ? loginList(fm.Reviewer) : [];
  return (own.length ? own : loginList(fm.orbit_reviewers)).filter(l => l !== "agent");
}

function bodyLead(raw) {
  const front = span(raw), eol = front?.eol || (raw.includes("\r\n") ? "\r\n" : "\n");
  const afterClose = front ? (raw.slice(front.to).match(/^\r?\n/)?.[0]?.length || 0) : 0;
  const start = front ? front.to + afterClose : 0, body = raw.slice(start);
  const lead = /^(?:[ \t]*\r?\n)*/.exec(body)[0], rest = body.slice(lead.length);
  const end = rest.search(/\r?\n/), first = end < 0 ? rest : rest.slice(0, end);
  return { front, eol, afterClose, start, lead, rest, first };
}

function calloutOf(line, opening) {
  const hooked = HOOKED_CALLOUT.exec(line), plain = !hooked && opening ? PLAIN_CALLOUT.exec(line) : null;
  if (!hooked && !plain) return null;
  const type = (hooked || plain)[1].toLowerCase();
  return { type, state: TYPE_STATES[type] || "pending", decisionId: hooked ? hooked[2].toLowerCase() : "", fold: hooked ? hooked[3] : plain[2], line };
}
function findCallout(raw) {
  if (typeof raw !== "string") return null;
  const { start, lead, first } = bodyLead(raw), top = calloutOf(first, true);
  if (top) return { ...top, at: start + lead.length };
  if (!raw.includes(HOOK, start) && !raw.includes("Agent 撰写", start)) return null;
  const lines = raw.split("\n"), { blocked, body } = require("./placement").layout(lines.map(l => l.replace(/\r$/, "")));
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    const found = i >= body && !blocked[i] ? calloutOf(lines[i].replace(/\r$/, ""), i - body < OPENING_LINES) : null;
    if (found) return { ...found, at };
    at += lines[i].length + 1;
  }
  return null;
}

function readCallout(raw) {
  const found = findCallout(raw);
  return found && { type: found.type, state: found.state, decisionId: found.decisionId, line: found.line };
}
function calloutRow(raw) {
  const found = findCallout(raw);
  return found ? raw.slice(0, found.at).split("\n").length - 1 : undefined;
}

function replay(decision, ballots = []) {
  const steps = [];
  for (const e of decision?.history || []) {
    const p = e.patch || {};
    if (!e.parents?.length) steps.push({ at: e.at, kind: "created" });
    else if (p.status === "closed") steps.push({ at: e.at, kind: "closed", outcome: p.outcome || "" });
    else if (p.status === "open") steps.push({ at: e.at, kind: "opened" });
  }
  for (const b of ballots) for (const e of b.history || []) {
    if (!Object.hasOwn(e.patch || {}, "choices")) continue;
    const choice = (e.patch.choices || [])[0] || "";
    if (choice) steps.push({ at: e.at, kind: "ballot", choice });
  }
  steps.sort((a, b) => compareIsoTime(a.at, b.at));
  let state = "pending", round = 1, start = "pending", since = "";
  for (const s of steps) {
    if (s.kind === "ballot" && s.choice === "revise" && state !== "approved") state = "changes-requested";
    else if (s.kind === "closed") state = CLOSED_STATES[s.outcome] || state;
    else if (s.kind === "opened") {
      if (state === "approved") { state = "pending"; round += 1; since = s.at; }
      else if (state === "changes-requested") { state = "revised"; round += 1; since = s.at; }
      start = state;
    }
  }
  if (decision?.values?.status === "closed" && decision.values.outcome === "approve") state = "approved";
  return { state, round, start, since };
}

function roundAt(decision, ballots = [], at = Infinity) {
  const limit = typeof at === "number" ? at : Date.parse(at);
  const early = e => !(Date.parse(e?.at) > limit);
  const d = { ...decision, values: {}, history: (decision?.history || []).filter(early) };
  const bs = (ballots || []).map(b => ({ ...b, history: (b?.history || []).filter(early) }));
  return replay(d, bs).round;
}

function reviewState(fm, { decision = null, ballots = [], callout = null, held = 0 } = {}) {
  if (!fm) return null;
  const reviewers = reviewersOf(fm);
  if (!reviewers.length) return null;
  const authors = documentAuthors(fm);
  if (legacyReview(fm)) {
    const declared = STATES.includes(fm.orbit_review) ? fm.orbit_review : "", open = fm.status === "review";
    if (!open && !declared) return null;
    const state = open ? (declared && declared !== "approved" ? declared : "pending") : "approved";
    const decisionId = typeof fm.orbit_review_decision === "string" && UUID.test(fm.orbit_review_decision) ? fm.orbit_review_decision : "";
    const round = Number.isSafeInteger(fm.orbit_review_round) && fm.orbit_review_round > 0 ? fm.orbit_review_round : 1;
    return { state, reviewers, decisionId, round, authors };
  }
  if (decision) {
    const { state, round, start, since } = replay(decision, ballots);
    const begun = round > 1 && typeof since === "string" && since ? { since } : {};
    const base = { reviewers, decisionId: decision.id, round, ...begun, authors };
    return held > 0 ? { state: start, ...base, incomplete: true, held } : { state, ...base };
  }
  return callout?.state ? { state: callout.state, reviewers, decisionId: callout.decisionId || "", round: 1, authors } : null;
}

function reviewRequester(info, decision, ballot) {
  if (!info || !decision?.values || decision.archived || Object.keys(decision.conflicts || {}).length) return "";
  const owner = decision.values.owner;
  if (typeof owner !== "string" || !owner) return "";
  const tagged = /\s·\s@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)$/.exec(String(decision.values.rationale || "").trim())?.[1] || "";
  if ((tagged && tagged === owner) || !info.reviewers.includes(owner)) return owner;
  const created = Date.parse(decision.history?.[0]?.at || ""), voted = Date.parse(ballot?.history?.[0]?.at || "");
  return Number.isFinite(created) && (!Number.isFinite(voted) || voted - created > 60000) ? owner : "";
}

const waitsFor = (info, actor, requester = "") => require("./review-waits").waitsFor(info, actor, requester);

function canStepReview(info, to, actor, { requester = "", canEditPage = false } = {}) {
  if (!info || !actor || !MOVES[info.state]?.includes(to)) return false;
  if (to === "pending" && info.state === "approved") {
    return info.reviewers.includes(actor) || info.authors.includes(actor)
      || (!info.authors.length && Boolean(requester) && requester === actor) || Boolean(canEditPage);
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
  return `${calloutHeader(state, decisionId)} Agent 撰写 · ${BANNERS[state](who)}`;
}

const legacyPatch = (state, round, decisionId) => ({
  orbit_review: state,
  ...(state === "revised" || state === "pending" ? { orbit_review_round: round + 1 } : {}),
  ...(UUID.test(decisionId || "") ? { orbit_review_decision: decisionId } : {}),
  status: state === "approved" ? undefined : "review",
});

function withBanner(raw, line) {
  const found = findCallout(raw);
  if (found) return raw.slice(0, found.at) + line.replace(/^(> \[![^\]]*\])/, `$1${found.fold}`) + raw.slice(found.at + found.line.length);
  const { front, eol, afterClose, start, lead, rest } = bodyLead(raw);
  return `${raw.slice(0, start)}${front && afterClose === 0 ? eol + eol : (lead || eol)}${line}${eol}${eol}${rest}`;
}

function recolor(raw, state, decisionId) {
  const callout = readCallout(raw);
  if (!callout || !CALLOUT_TYPES[state]) return raw;
  return withBanner(raw, callout.line.replace(/^ {0,3}>[ \t]?\[![^\]]*\][+-]?/, calloutHeader(state, decisionId)));
}

module.exports = {
  HELD_VERDICT_TEXT, reviewState, reviewersOf, legacyReview, readCallout, calloutRow, replay, roundAt,
  reviewRequester, waitsFor, canStepReview, bannerLine, withBanner, legacyPatch, recolor,
  STATES, MOVES, VERDICTS, MARKER, CALLOUT_TYPES, OPTIONS,
};
