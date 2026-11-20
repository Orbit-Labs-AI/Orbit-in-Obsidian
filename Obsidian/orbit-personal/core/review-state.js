"use strict";
// The review state of a page, from its properties alone. The review service, the reminders, Board, Notify and Split View
// read a page through these rules, so they agree on every page.
//
//   status   orbit_review                   state              meaning
//   review   absent or pending              pending            waits for the person's review
//   review   changes-requested              changes-requested  the person asked for changes; waits for the writer
//   review   revised                        revised            revised; waits for the person's review again
//   not set  approved                       approved           approved on orbit_reviewed (YYYY-MM-DD)
//
// Any other page is not under review. A status other than review on an approved page (set by hand later) keeps it
// approved.

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
// The states in which a page waits for the person's review.
const WAITING = Object.freeze(["pending", "revised"]);
// The steps the review service takes from each state: while a page waits, the person approves it or asks for changes;
// after a request for changes the writer reports a revision (or the person approves after all); a new request for
// review reopens an approved page.
const MOVES = Object.freeze({
  pending: Object.freeze(["approved", "changes-requested"]),
  revised: Object.freeze(["approved", "changes-requested"]),
  "changes-requested": Object.freeze(["revised", "approved"]),
  approved: Object.freeze(["pending"]),
});
// The person's verdicts: the steps offered as buttons while a page waits for review.
const VERDICTS = Object.freeze(["approved", "changes-requested"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The date of an approval as written in orbit_reviewed (YYYY-MM-DD), or "" when it holds none.
function reviewedDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
  return DATE.test(text) ? text : "";
}
// { state, reviewed } of a page from its properties, or null when the page is not under review. `reviewed` is the date
// of the approval, "" in every other state.
function reviewState(frontmatter) {
  if (!frontmatter || typeof frontmatter !== "object") return null;
  const step = frontmatter.orbit_review;
  if (frontmatter.status === "review") {
    if (step === undefined || step === null || step === "" || step === "pending") return { state: "pending", reviewed: "" };
    return step === "changes-requested" || step === "revised" ? { state: step, reviewed: "" } : null;
  }
  return step === "approved" ? { state: "approved", reviewed: reviewedDate(frontmatter.orbit_reviewed) } : null;
}
// Whether a page waits for the person's review: pending or revised. The second and third parameters are ignored.
function waitsFor(info) {
  return Boolean(info) && WAITING.includes(info.state);
}
// The steps the person can take on a page now, in button order: the verdicts while it waits for review, else none.
function nextSteps(state) {
  return WAITING.includes(state) ? [...VERDICTS] : [];
}

module.exports = { reviewState, waitsFor, nextSteps, reviewedDate, STATES, WAITING, MOVES, VERDICTS };
