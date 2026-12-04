"use strict";

const { Notice } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");

const UNTRANSLATED = "The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.";
const REF_RE = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64}|[0-9a-f]{40})\b/gi;

function errorMessage(error) {
  const source = error instanceof Error ? error.message : String(error || "Unknown error");
  const text = t(source, error?.values || {});
  const shown = text !== source || language() === "en" || /[\u3400-\u9fff]/u.test(text) ? text : t(UNTRANSLATED);
  return shown.replace(REF_RE, hit => t(hit.includes("-") ? "[record reference]" : "[revision]")).slice(0, 500);
}

const coded = (code, message, values = {}, extra = {}) => Object.assign(new Error(message), { code, values, ...extra });

function agentError(error) {
  if (!(error instanceof Error)) return new Error(String(error || "Unknown error"));
  error.message = error.message.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(error.values || {}, k) ? String(error.values[k]) : m));
  return error;
}

const END_REASONS = { empty: "No votes yet", "below-quorum": "Quorum not reached", tie: "Tied: {name} decides", counting: "Counting votes" };
const END_ERRORS = {
  conflict: "Resolve the decision's conflicts first.",
  archived: "This decision is archived. Unarchive it before ending the vote.",
  review: "A review decision ends through its page's review.",
  "not-owner": "Only the decision owner can end the vote.",
  "not-open": "Only an open vote can end.",
  empty: "No one has voted yet, so the vote cannot end.",
  "below-quorum": "Fewer people voted than the quorum, so the vote cannot end.",
  tie: "The vote is tied; {name} breaks the tie.",
  choose: "The vote is tied. Choose one of the tied options: {options}.",
  choice: "Choose one of the tied options: {options}.",
  ended: "Voting has ended at its deadline: the votes decide the result, so there is nothing to end.",
  running: "Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.",
  counting: "The deadline has passed and the votes are being counted until {time}; then they decide the result.",
  "other-choose": "Other leads, and its answers differ. Choose the result among the options: {options}.",
  "other-choice": "Choose one of the options: {options}.",
};

function endRefusal(plan, api) {
  const key = plan.other && (plan.code === "choose" || plan.code === "choice") ? `other-${plan.code}` : plan.code;
  return coded(plan.code, END_ERRORS[key] || "The vote cannot end now.",
    { name: require("./ui").personName(api, plan.decider), options: (plan.tied || []).join(", "), time: plan.readyAt || "" },
    { tied: plan.tied || [], decider: plan.decider || "" });
}

const notifyError = error => new Notice(t("Orbit Decisions: {message}", { message: errorMessage(error) }));

module.exports = { errorMessage, coded, agentError, END_REASONS, endRefusal, notifyError };
