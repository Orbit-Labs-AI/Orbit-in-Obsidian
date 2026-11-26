"use strict";

const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const WAITING = Object.freeze(["pending", "revised"]);
const MOVES = Object.freeze({
  pending: Object.freeze(["approved", "changes-requested"]),
  revised: Object.freeze(["approved", "changes-requested"]),
  "changes-requested": Object.freeze(["revised", "approved"]),
  approved: Object.freeze(["pending"]),
});
const VERDICTS = Object.freeze(["approved", "changes-requested"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function reviewedDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
  return DATE.test(text) ? text : "";
}
function reviewState(frontmatter) {
  if (!frontmatter || typeof frontmatter !== "object") return null;
  const step = frontmatter.orbit_review;
  if (frontmatter.status === "review") {
    if (step === undefined || step === null || step === "" || step === "pending") return { state: "pending", reviewed: "" };
    return step === "changes-requested" || step === "revised" ? { state: step, reviewed: "" } : null;
  }
  return step === "approved" ? { state: "approved", reviewed: reviewedDate(frontmatter.orbit_reviewed) } : null;
}
function waitsFor(info) {
  return Boolean(info) && WAITING.includes(info.state);
}
function nextSteps(state) {
  return WAITING.includes(state) ? [...VERDICTS] : [];
}

module.exports = { reviewState, waitsFor, nextSteps, reviewedDate, STATES, WAITING, MOVES, VERDICTS };
