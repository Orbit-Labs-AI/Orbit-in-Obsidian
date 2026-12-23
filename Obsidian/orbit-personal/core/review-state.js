"use strict";
const STATES = Object.freeze(["pending", "changes-requested", "revised", "approved"]);
const WAITING = Object.freeze(["pending", "revised"]);
const VERDICTS = Object.freeze(["approved", "changes-requested"]);
const MOVES = Object.freeze({ pending: VERDICTS, revised: VERDICTS, "changes-requested": Object.freeze(["revised", "approved"]), approved: Object.freeze(["pending"]) });
const PROPERTIES = /^\uFEFF?---[ \t]*\r?\n(?!---)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
function reviewedDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
  return DATE.test(text) ? text : "";
}
function reviewState(fm) {
  if (!fm || typeof fm !== "object") return null;
  const step = fm.orbit_review;
  if (fm.status === "review") {
    if (!step || step === "pending" || step === "approved") return { state: "pending", reviewed: "" };
    return step === "changes-requested" || step === "revised" ? { state: step, reviewed: "" } : null;
  }
  return step === "approved" ? { state: "approved", reviewed: reviewedDate(fm.orbit_reviewed) } : null;
}
const isUnreadable = (text, properties) => !properties && Boolean(PROPERTIES.exec(String(text || ""))?.[1].trim());
const waitsFor = info => Boolean(info) && WAITING.includes(info.state);
const nextSteps = state => WAITING.includes(state) ? [...VERDICTS] : [];
module.exports = { reviewState, isUnreadable, waitsFor, nextSteps, reviewedDate, STATES, WAITING, MOVES, VERDICTS };
