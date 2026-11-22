"use strict";
const { loginList } = require("./mentions");
const { documentAuthors } = require("./document-metadata");
const { span } = require("./properties");

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MARKER = "> [!danger] Agent 撰写";
const BANNERS = Object.freeze({
  pending: who => `待 ${who} 审阅`, "changes-requested": who => `${who} 要求修改`,
  revised: who => `已修改，待 ${who} 复审`, approved: who => `${who} 已审阅通过`,
});
const OPTIONS = Object.freeze([{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }]);
const MOVES = Object.freeze({ pending: ["approved", "changes-requested"], revised: ["approved", "changes-requested"],
  "changes-requested": ["revised", "approved"], approved: ["pending"] });
const VERDICTS = ["approved", "changes-requested", "pending"];

function reviewState(frontmatter) {
  if (!frontmatter || frontmatter.origin !== "agent" || !Object.hasOwn(frontmatter, "orbit_reviewers")) return null;
  const reviewers = loginList(frontmatter.orbit_reviewers);
  if (!reviewers.length) return null;
  const declared = STATES.includes(frontmatter.orbit_review) ? frontmatter.orbit_review : "";
  const open = frontmatter.status === "review";
  const state = open ? (declared && declared !== "approved" ? declared : "pending") : declared ? "approved" : "";
  if (!state) return null;
  const decisionId = typeof frontmatter.orbit_review_decision === "string" && UUID.test(frontmatter.orbit_review_decision) ? frontmatter.orbit_review_decision : "";
  const round = Number.isSafeInteger(frontmatter.orbit_review_round) && frontmatter.orbit_review_round > 0 ? frontmatter.orbit_review_round : 1;
  return { state, reviewers, decisionId, round, authors: documentAuthors(frontmatter) };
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
  if (!info || !actor) return false;
  if (info.state === "pending" || info.state === "revised") return info.reviewers.includes(actor);
  return info.state === "changes-requested" && (info.authors.includes(actor) || (!info.authors.length && requester === actor));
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
  if (VERDICTS.includes(to)) return info.reviewers.includes(actor);
  return waitsFor(info, actor, requester);
}
function bannerLine(state, reviewers, actor = "") {
  const who = ["pending", "revised"].includes(state) || !actor ? reviewers.join("、") : actor;
  return `${MARKER} · ${BANNERS[state](who)}`;
}
function withBanner(raw, line) {
  const front = span(raw);
  const eol = front?.eol || (raw.includes("\r\n") ? "\r\n" : "\n");
  const afterClose = front ? (raw.slice(front.to).match(/^\r?\n/)?.[0]?.length || 0) : 0;
  const start = front ? front.to + afterClose : 0;
  const body = raw.slice(start), lead = /^(?:[ \t]*\r?\n)*/.exec(body)[0], rest = body.slice(lead.length);
  const end = rest.search(/\r?\n/), first = end < 0 ? rest : rest.slice(0, end);
  if (first.startsWith(MARKER)) return raw.slice(0, start) + lead + line + rest.slice(first.length);
  const gap = front && afterClose === 0 ? eol + eol : (lead || eol);
  return `${raw.slice(0, start)}${gap}${line}${eol}${eol}${rest}`;
}

module.exports = { reviewState, reviewRequester, waitsFor, canStepReview, bannerLine, withBanner, STATES, MOVES, VERDICTS, MARKER, OPTIONS };
