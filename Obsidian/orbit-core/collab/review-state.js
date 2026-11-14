"use strict";
// Pure review-state rules shared by reminders and the review service: front matter in, state and banner text out.
const { loginList } = require("./mentions");
const { documentAuthors } = require("./document-metadata");
const { span } = require("./properties");

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MARKER = "> [!danger] Agent 撰写";
// Text written into shared pages and journal records is fixed Chinese, never the reader's interface language.
const BANNERS = Object.freeze({
  pending: who => `待 ${who} 审阅`, "changes-requested": who => `${who} 要求修改`,
  revised: who => `已修改，待 ${who} 复审`, approved: who => `${who} 已审阅通过`,
});
const OPTIONS = Object.freeze([{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }]);
// Allowed steps. Reviewers give verdicts (approved, changes-requested) and may reopen an approved page; anyone who may
// edit the page reports a revision.
const MOVES = Object.freeze({ pending: ["approved", "changes-requested"], revised: ["approved", "changes-requested"],
  "changes-requested": ["revised", "approved"], approved: ["pending"] });
const VERDICTS = ["approved", "changes-requested", "pending"];

// Review state of one page from its front matter, or null when the page is not an agent page under review.
// A page set back to status: review by hand is pending again in the same round (only Orbit moves the round on); a page
// whose status a person cleared counts as approved while orbit_review has a value, and is not under review otherwise.
function reviewState(frontmatter) {
  if (!frontmatter || frontmatter.origin !== "agent" || !Object.hasOwn(frontmatter, "orbit_reviewers")) return null;
  const reviewers = loginList(frontmatter.orbit_reviewers);
  if (!reviewers.length) return null;
  const declared = STATES.includes(frontmatter.orbit_review) ? frontmatter.orbit_review : "";
  const open = frontmatter.status === "review";
  const state = open ? (declared && declared !== "approved" ? declared : "pending") : declared ? "approved" : "";
  if (!state) return null;
  const decisionId = typeof frontmatter.orbit_review_decision === "string" && UUID.test(frontmatter.orbit_review_decision) ? frontmatter.orbit_review_decision : "";
  // Each reported revision starts a new round, so a re-review is a new to-do and a new banner.
  const round = Number.isSafeInteger(frontmatter.orbit_review_round) && frontmatter.orbit_review_round > 0 ? frontmatter.orbit_review_round : 1;
  return { state, reviewers, decisionId, round, authors: documentAuthors(frontmatter) };
}
// The member whose agent asked for a page's review: the owner of its review decision (`decision`, a clean journal
// record, with the owner's own `ballot` when there is one). A reviewer who owns the decision asked for the review only
// when the decision existed before their first verdict: a verdict on a page without a decision creates it together with
// that ballot (review.js decisionFor), owned by the reviewer.
function reviewRequester(info, decision, ballot) {
  if (!info || !decision?.values || decision.archived || Object.keys(decision.conflicts || {}).length) return "";
  const owner = decision.values.owner;
  if (typeof owner !== "string" || !owner) return "";
  // Explicit proposer marker ("... · @login") written by review.request removes the 60s heuristic blind spot
  // when a reviewer also asks for review or votes right after creating the request decision.
  const tagged = /\s·\s@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)$/.exec(String(decision.values.rationale || "").trim())?.[1] || "";
  if (tagged && tagged === owner) return owner;
  if (!info.reviewers.includes(owner)) return owner;
  const created = Date.parse(decision.history?.[0]?.at || ""), voted = Date.parse(ballot?.history?.[0]?.at || "");
  return Number.isFinite(created) && (!Number.isFinite(voted) || voted - created > 60000) ? owner : "";
}
// Whom a page under review waits for, the suite's one rule (Board's 审阅 tab, Split View's 待审阅 list and Notify's review
// to-dos all use it, so their counts agree): its reviewers while it is pending or revised; after a request for changes
// its authors, or, when it names no member author (an agent page keeps `Author: []`), the member who asked for the
// review, so that a request for changes is never nobody's. Nobody once it is approved.
function waitsFor(info, actor, requester = "") {
  if (!info || !actor) return false;
  if (info.state === "pending" || info.state === "revised") return info.reviewers.includes(actor);
  return info.state === "changes-requested" && (info.authors.includes(actor) || (!info.authors.length && requester === actor));
}
// Unified review-step permission check shared by ReviewService, waitsFor, and Orbit Sync access-guard.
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
// Replaces the first body line when it is the agent banner, else inserts the banner there. Uses span() so empty
// front matter (`---\n---`) never breaks YAML boundaries.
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
