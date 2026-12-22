"use strict";

const { loginList } = require("./mentions");
const { documentAuthors } = require("./document-metadata");
const { span, plan } = require("./properties");

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PENDING_CALLOUT = Object.freeze({ type: "danger", state: "pending", decisionId: "", line: "" });
const MARKER = "> [!danger] Agent 撰写";
const CALLOUT_TYPES = Object.freeze({ pending: "danger", "changes-requested": "warning", revised: "info", approved: "success" });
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
const replay = (...a) => require("./review-replay").replay(...a);
const roundAt = (...a) => require("./review-replay").roundAt(...a);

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

function findCallout(raw) {
  if (typeof raw !== "string") return null;
  const { calloutOf, bodyCallouts } = require("./review-callout");
  const { start, lead, first } = bodyLead(raw), top = calloutOf(first, true);
  return top ? { ...top, at: start + lead.length } : bodyCallouts(raw, start).next().value || null;
}

function readCallout(raw) {
  const found = findCallout(raw);
  return found && { type: found.type, state: found.state, decisionId: found.decisionId, line: found.line };
}
function calloutRow(raw) {
  const found = findCallout(raw);
  return found ? raw.slice(0, found.at).split("\n").length - 1 : undefined;
}

function reviewState(fm, { decision = null, ballots = [], callout = null, held = 0 } = {}) {
  if (!fm) return null;
  const reviewers = reviewersOf(fm);
  if (!reviewers.length) return null;
  const authors = documentAuthors(fm).filter(login => login !== "agent");
  if (legacyReview(fm)) {
    const declared = STATES.includes(fm.orbit_review) ? fm.orbit_review : "", open = fm.status === "review";
    if (!open && !declared) return null;
    const state = open ? (declared && declared !== "approved" ? declared : "pending") : "approved";
    const decisionId = typeof fm.orbit_review_decision === "string" && UUID.test(fm.orbit_review_decision) ? fm.orbit_review_decision : "";
    const round = Number.isSafeInteger(fm.orbit_review_round) && fm.orbit_review_round > 0 ? fm.orbit_review_round : 1;
    return { state, reviewers, decisionId, round, authors };
  }
  if (decision) {
    const { state, round, start, since, by } = replay(decision, ballots);
    const begun = round > 1 && typeof since === "string" && since ? { since } : {};
    const base = { reviewers, decisionId: decision.id, round, ...begun, authors };
    return held > 0 ? { state: start, ...base, incomplete: true, held } : { state, ...base, by };
  }
  return callout?.state ? { state: callout.state, reviewers, decisionId: callout.decisionId || "", round: 1, authors } : null;
}

function reviewRequester(info, decision, ballot) {
  if (!info || !decision?.values || decision.archived) return "";
  const owner = decision.values.owner;
  if (typeof owner !== "string" || !owner) return "";
  const tagged = /\s·\s@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)$/.exec(String(decision.values.rationale || "").trim())?.[1] || "";
  if (tagged) return tagged;
  if (!info.reviewers.includes(owner)) return owner;
  const created = Date.parse(decision.history?.[0]?.at || ""), voted = Date.parse(ballot?.history?.[0]?.at || "");
  return Number.isFinite(created) && (!Number.isFinite(voted) || voted - created > 60000) ? owner : "";
}

function missingReviewer(eligible, reviewers, actor) {
  return reviewers.includes(actor) && Array.isArray(eligible) && eligible.length > 0 && !eligible.includes(actor);
}

const waitsFor = (info, actor, requester = "") => require("./review-waits").waitsFor(info, actor, requester);

function unboundReview(info) { return { ...info, state: "pending", decisionId: "", round: 1 }; }

function canRequestReview(info, actor, { requester = "", canEditPage = false } = {}) {
  return Boolean(actor) && (info.reviewers.includes(actor) || info.authors.includes(actor)
    || (!info.authors.length && requester === actor) || Boolean(canEditPage));
}

function canStepReview(info, to, actor, { requester = "", canEditPage = false } = {}) {
  if (!info || !actor || !MOVES[info.state]?.includes(to)) return false;
  if (to === "pending") return canRequestReview(info, actor, { requester, canEditPage });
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

function staleBanner(row, callout, actor) {
  if (!actor || row?.by !== actor || row.incomplete || !row.decisionId || !callout?.line || callout.decisionId !== row.decisionId || callout.state === row.state) return false;
  const line = callout.line.replace(/\][+-]/, "]");
  return ["", ...row.reviewers].some(by => bannerLine(callout.state, row.reviewers, by, row.decisionId) === line);
}

function reviewAttachment(fm, { state, by = "" }, id, restart = false) {
  const legacy = legacyReview(fm);
  if (legacy && !restart) return { patch: { orbit_review_decision: id } };
  const banner = bannerLine(state, reviewersOf(fm), by, id, { legacy });
  return legacy ? { banner, patch: legacyPatch("pending", 0, id) } : { banner };
}

function withBanner(raw, line) {
  const found = findCallout(raw);
  if (found) return raw.slice(0, found.at) + line.replace(/^(> \[![^\]]*\])/, `$1${found.fold}`) + raw.slice(found.at + found.line.length);
  const { front, eol, afterClose, start, lead, rest } = bodyLead(raw);
  return `${raw.slice(0, start)}${front && afterClose === 0 ? eol + eol : (lead || eol)}${line}${eol}${eol}${rest}`;
}

function planReview(raw, path, { banner, patch }) {
  const { text, refused } = plan(raw, { path, patch });
  if (refused) return { refused };
  const base = patch ? text : raw;
  return { text: banner === undefined ? base : withBanner(base, banner) };
}

function recolor(raw, state, decisionId) {
  const callout = readCallout(raw);
  if (!callout || !CALLOUT_TYPES[state]) return raw;
  return withBanner(raw, callout.line.replace(/^ {0,3}>[ \t]?\[![^\]]*\][+-]?/, calloutHeader(state, decisionId)));
}

module.exports = {
  HELD_VERDICT_TEXT, reviewState, reviewersOf, legacyReview, readCallout, calloutRow, replay, roundAt,
  reviewRequester, missingReviewer, unboundReview, canRequestReview, waitsFor, canStepReview, reviewAttachment, staleBanner, bannerLine, withBanner, planReview, legacyPatch, recolor,
  STATES, MOVES, VERDICTS, MARKER, CALLOUT_TYPES, PENDING_CALLOUT, OPTIONS,
};
