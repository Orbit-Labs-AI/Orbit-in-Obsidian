"use strict";

// Errors of Decisions: message keys for people (translated, record IDs masked), codes for agents, and why End voting is
// refused.
const { Notice } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { personName } = require("./ui");

// Errors carry an English message key; `values` fill its placeholders in the reader's language.
function errorMessage(error) {
  return t(error instanceof Error ? error.message : String(error || "Unknown error"), error?.values || {})
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, t("[record reference]"))
    .replace(/\b[0-9a-f]{64}\b/gi, t("[revision]"))
    .replace(/\b[0-9a-f]{40}\b/gi, t("[revision]"))
    .slice(0, 500);
}

// A refusal with a code for agents (decision.end and the other request operations) and a message key for people.
function coded(code, message, values = {}, extra = {}) { return Object.assign(new Error(message), { code, values, ...extra }); }
// Agents read the English message with its placeholders filled and the code in error.code; the CLI bridge prints it as
// "[code] message".
function agentError(error) {
  if (!(error instanceof Error)) return new Error(String(error || "Unknown error"));
  error.message = error.message.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(error.values || {}, key) ? String(error.values[key]) : match);
  return error;
}

// Why End voting is refused, as message keys: a short line beside the button, and a sentence for errors.
const END_REASONS = Object.freeze({ empty: "No votes yet", "below-quorum": "Quorum not reached", tie: "Tied: {name} decides", counting: "Counting votes" });
const END_ERRORS = Object.freeze({
  conflict: "Resolve the decision's conflicts first.", archived: "This decision is archived. Unarchive it before ending the vote.",
  review: "A review decision ends through its page's review.", "not-owner": "Only the decision owner can end the vote.", "not-open": "Only an open vote can end.",
  empty: "No one has voted yet, so the vote cannot end.", "below-quorum": "Fewer people voted than the quorum, so the vote cannot end.",
  tie: "The vote is tied; {name} breaks the tie.", choose: "The vote is tied. Choose one of the tied options: {options}.", choice: "Choose one of the tied options: {options}.",
  ended: "Voting has ended at its deadline: the votes decide the result, so there is nothing to end.",
  running: "Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.",
  // Decision format 2: the grace period after the deadline, and a single-choice vote that "Other" leads.
  counting: "The deadline has passed and the votes are being counted until {time}; then they decide the result.",
  "other-choose": "Other leads, and its answers differ. Choose the result among the options: {options}.", "other-choice": "Choose one of the options: {options}.",
});
function endRefusal(plan, api) {
  const key = plan.other && ["choose", "choice"].includes(plan.code) ? `other-${plan.code}` : plan.code;
  return coded(plan.code, END_ERRORS[key] || "The vote cannot end now.", { name: personName(api, plan.decider), options: (plan.tied || []).join(", "), time: plan.readyAt || "" },
    { tied: plan.tied || [], decider: plan.decider || "" });
}

function notifyError(error) {
  new Notice(t("Orbit Decisions: {message}", { message: errorMessage(error) }));
}

module.exports = { errorMessage, coded, agentError, END_REASONS, endRefusal, notifyError };
