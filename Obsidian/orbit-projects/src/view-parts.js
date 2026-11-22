"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const { httpsUrl } = require("./safe-html");
const { isGitHubCom } = require("./github");

const STALE_AFTER_MS = 5 * 60 * 1000;
const MAX_ROW_LABELS = 3;
const MAX_ROW_PEOPLE = 3;
const GITHUB_WEB = "https://github.com";

const PULL_KINDS = Object.freeze({
  open: Object.freeze({ icon: "git-pull-request", tone: "green" }),
  draft: Object.freeze({ icon: "git-pull-request-draft", tone: "gray" }),
  merged: Object.freeze({ icon: "git-merge", tone: "purple" }),
  closed: Object.freeze({ icon: "git-pull-request-closed", tone: "red" }),
});
const ISSUE_KINDS = Object.freeze({
  open: Object.freeze({ icon: "circle-dot", tone: "green" }),
  closed: Object.freeze({ icon: "circle-check", tone: "purple" }),
  "not-planned": Object.freeze({ icon: "circle-slash", tone: "gray" }),
});
const CHECK_KINDS = Object.freeze({
  success: Object.freeze({ icon: "circle-check", tone: "green", label: "Checks passed" }),
  failure: Object.freeze({ icon: "circle-x", tone: "red", label: "Checks failed" }),
  pending: Object.freeze({ icon: "circle-dot", tone: "yellow", label: "Checks running" }),
});
const RUN_KINDS = Object.freeze({
  success: Object.freeze({ icon: "circle-check", tone: "green", label: "Passed" }),
  failure: Object.freeze({ icon: "circle-x", tone: "red", label: "Failed" }),
  pending: Object.freeze({ icon: "circle-dot", tone: "yellow", label: "Running" }),
  skipped: Object.freeze({ icon: "circle-slash", tone: "gray", label: "Skipped" }),
});
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale", "error"]);
const SKIPPED_CONCLUSIONS = new Set(["skipped", "neutral"]);
const STATE_KEY_PREFIX = "GitHub state: ";
const STATE_WORDS = Object.freeze({
  Open: () => t("GitHub state: Open"),
  Closed: () => t("GitHub state: Closed"),
});

const lower = value => String(value || "").toLowerCase();
const searchTexts = new WeakMap();
const rowSignatures = new WeakMap();

function stateWord(word) {
  const text = STATE_WORDS[word]?.() ?? word;
  return text.startsWith(STATE_KEY_PREFIX) ? word : text;
}

function stateOf(entity) {
  if (!entity) return "open";
  if (entity.kind === "pull") {
    if (entity.state === "merged") return "merged";
    if (entity.state === "closed") return "closed";
    return entity.draft ? "draft" : "open";
  }
  if (entity.state === "closed" || entity.state === "merged") return entity.stateReason === "not_planned" ? "not-planned" : "closed";
  return "open";
}

function stateLabel(state) {
  if (state === "merged") return t("Merged");
  if (state === "draft") return t("Draft");
  if (state === "not-planned") return t("Not planned");
  return stateWord(state === "open" ? "Open" : "Closed");
}

function stateKindOf(entity) {
  const state = stateOf(entity);
  const preset = (entity?.kind === "pull" ? PULL_KINDS[state] : ISSUE_KINDS[state]) || ISSUE_KINDS.open;
  return { icon: preset.icon, tone: preset.tone, label: stateLabel(state) };
}

function reviewDecisionOf(review) {
  if (!review) return null;
  if (review.decision) return review.decision;
  const states = Object.values(review.latest || {});
  if (states.includes("CHANGES_REQUESTED")) return "changes_requested";
  if (states.includes("APPROVED")) return "approved";
  return (review.requested || []).length || (review.requestedTeams || []).length ? "review_required" : null;
}

function reviewChipOf(entity, viewer) {
  if (entity?.kind !== "pull" || entity.state !== "open") return null;
  const me = lower(viewer);
  if (me && (entity.requested || []).some(login => lower(login) === me)) return { text: t("Review requested"), tone: "orange" };
  const decision = entity.review ? reviewDecisionOf(entity.review) : (entity.requested || []).length || (entity.requestedTeams || []).length ? "review_required" : null;
  if (decision === "changes_requested") return { text: t("Changes requested"), tone: "red" };
  if (decision === "approved") return { text: t("Approved"), tone: "green" };
  if (decision === "review_required") return { text: t("Awaiting review"), tone: "gray" };
  return null;
}

function checksKindOf(checks) {
  const preset = checks ? CHECK_KINDS[checks.state] : null;
  if (!preset) return null;
  return { icon: preset.icon, tone: checks.stale ? "gray" : preset.tone, label: t(preset.label) };
}

function checksNote(checks) {
  if (!checks || !checks.total) return "";
  return t("{passed} passed · {failed} failed · {running} running", { passed: checks.passed || 0, failed: checks.failed || 0, running: checks.running || 0 });
}

function runStateOf(run) {
  if (run?.status !== "completed") return "pending";
  if (FAILED_CONCLUSIONS.has(run.conclusion)) return "failure";
  if (SKIPPED_CONCLUSIONS.has(run.conclusion)) return "skipped";
  return "success";
}

function runKindOf(run) {
  const preset = RUN_KINDS[runStateOf(run)];
  return { icon: preset.icon, tone: preset.tone, label: t(preset.label) };
}

function involves(entity, viewer) {
  const me = lower(viewer);
  if (!me || !entity) return false;
  if (lower(entity.author) === me) return true;
  for (const list of [entity.assignees, entity.requested]) if ((list || []).some(login => lower(login) === me)) return true;
  return Boolean(entity.review?.latest && Object.hasOwn(entity.review.latest, me));
}

function searchTextOf(entity) {
  let text = searchTexts.get(entity);
  if (text === undefined) {
    text = lower(`#${entity.number} ${entity.title} ${entity.author} ${(entity.labels || []).map(label => label.name).join(" ")}`);
    searchTexts.set(entity, text);
  }
  return text;
}

function filterWords(filter) {
  const text = lower(filter).trim();
  return text ? text.split(/\s+/) : [];
}

function matchesWords(text, words) {
  for (const word of words) if (!text.includes(word)) return false;
  return true;
}

function peopleOf(entity) {
  const seen = new Set(), people = [];
  for (const login of [entity?.author, ...(entity?.assignees || [])]) {
    const key = lower(login);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    people.push(login);
    if (people.length >= MAX_ROW_PEOPLE) break;
  }
  return people;
}

function rowSignature(entity) {
  let signature = rowSignatures.get(entity);
  if (signature === undefined) {
    const review = entity.review ? `${entity.review.decision || ""}:${Object.entries(entity.review.latest || {}).map(([login, state]) => `${login}=${state}`).join(",")}` : "";
    const checks = entity.checks ? `${entity.checks.state || ""}:${entity.checks.passed}/${entity.checks.failed}/${entity.checks.running}:${entity.checks.stale ? 1 : 0}` : "";
    signature = [entity.number, entity.title, entity.state, entity.stateReason || "", entity.draft ? 1 : 0, entity.updatedAt, entity.comments ?? "", entity.author,
      (entity.assignees || []).join(","), (entity.requested || []).join(","), (entity.requestedTeams || []).join(","),
      (entity.labels || []).map(label => `${label.name}#${label.color}`).join(","), review, checks].join("\u0001");
    rowSignatures.set(entity, signature);
  }
  return signature;
}

function webBase(apiBase) {
  try { return isGitHubCom(apiBase) ? GITHUB_WEB : new URL(apiBase).origin; } catch { return GITHUB_WEB; }
}

function itemUrl(entity, apiBase) {
  if (httpsUrl(entity?.url)) return entity.url;
  if (!entity?.repo || !entity.number) return "";
  return `${webBase(apiBase)}/${entity.repo}/${entity.kind === "pull" ? "pull" : "issues"}/${entity.number}`;
}

function person(plugin, parent, login) {
  const id = lower(login);
  try {
    const api = plugin.identity?.();
    if (id && typeof api?.renderPerson === "function") {
      const drawn = api.renderPerson(parent, id);
      if (drawn) return drawn;
    }
  } catch (error) {
    plugin.logger?.warn?.("projects.person-failed", { code: error?.code || error?.name || "error" });
  }
  return kit.el(parent, "span", "orbit-projects-login", `@${login}`);
}

function openExternal(win, href) {
  const url = httpsUrl(href);
  if (!url) return false;
  (win || globalThis.window)?.open?.(url, "_blank");
  return true;
}

function copyText(win, text) {
  const clipboard = (win || globalThis.window)?.navigator?.clipboard || globalThis.navigator?.clipboard;
  if (typeof clipboard?.writeText !== "function") return Promise.resolve(false);
  return clipboard.writeText(String(text)).then(() => true, () => false);
}

function errorText(error) {
  if (error?.code === "rate" && Number.isFinite(error.reset) && error.reset > 0) {
    return t("GitHub's rate limit is reached until {time}.", { time: new Date(error.reset).toLocaleTimeString() });
  }
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  return message || t("GitHub could not be reached.");
}

module.exports = {
  STALE_AFTER_MS,
  MAX_ROW_LABELS,
  MAX_ROW_PEOPLE,
  stateWord,
  stateOf,
  stateKindOf,
  reviewDecisionOf,
  reviewChipOf,
  checksKindOf,
  checksNote,
  runStateOf,
  runKindOf,
  involves,
  searchTextOf,
  filterWords,
  matchesWords,
  peopleOf,
  rowSignature,
  webBase,
  itemUrl,
  person,
  openExternal,
  copyText,
  errorText,
};
