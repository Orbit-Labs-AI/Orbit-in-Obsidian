"use strict";

const FAILED_CONCLUSIONS = Object.freeze(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"]);
const SKIPPED_CONCLUSIONS = Object.freeze(["skipped", "neutral"]);
const REVIEW_STATES = Object.freeze(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"]);
const OPINION_STATES = Object.freeze(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);
const MAX_LABELS = 20;
const MAX_PEOPLE = 20;

const text = value => (typeof value === "string" ? value : "");
const repoKey = repo => String(repo || "").toLowerCase();
const itemKey = (repo, number) => `${repoKey(repo)}#${number}`;
const loginsOf = list => (Array.isArray(list) ? list : []).map(user => text(user?.login)).filter(Boolean).slice(0, MAX_PEOPLE);
const labelsOf = list => (Array.isArray(list) ? list : []).map(label => (typeof label === "string" ? { name: label, color: "" } : { name: text(label?.name), color: /^[0-9a-f]{6}$/i.test(text(label?.color)) ? label.color.toLowerCase() : "" }))
  .filter(label => label.name).slice(0, MAX_LABELS);
const isPullAnswer = raw => Boolean(raw.pull_request) || /\/pull\/\d+$/.test(text(raw.html_url)) || Boolean(raw.head?.ref);

function slimItem(raw, repo) {
  if (!raw || typeof raw !== "object" || !Number.isInteger(raw.number) || raw.number < 1) return null;
  const pull = isPullAnswer(raw);
  const mergedAt = text(raw.merged_at) || text(raw.pull_request?.merged_at);
  const merged = Boolean(mergedAt) || raw.merged === true;
  const entity = {
    repo: String(repo),
    number: raw.number,
    kind: pull ? "pull" : "issue",
    title: text(raw.title),
    state: merged ? "merged" : raw.state === "closed" ? "closed" : "open",
    stateReason: text(raw.state_reason) || null,
    draft: Boolean(raw.draft),
    author: text(raw.user?.login),
    authorType: text(raw.user?.type) || "User",
    assignees: loginsOf(raw.assignees),
    labels: labelsOf(raw.labels),
    createdAt: text(raw.created_at),
    updatedAt: text(raw.updated_at),
    closedAt: text(raw.closed_at) || null,
    mergedAt: mergedAt || null,
    url: text(raw.html_url),
  };
  if (Number.isInteger(raw.comments)) entity.comments = raw.comments;
  if (raw.head && typeof raw.head === "object") entity.head = { ref: text(raw.head.ref), sha: text(raw.head.sha) };
  if (raw.base && typeof raw.base === "object") entity.base = { ref: text(raw.base.ref) };
  if (Array.isArray(raw.requested_reviewers)) entity.requested = loginsOf(raw.requested_reviewers);
  if (Array.isArray(raw.requested_teams)) entity.requestedTeams = raw.requested_teams.map(team => text(team?.slug)).filter(Boolean).slice(0, MAX_PEOPLE);
  if (Number.isInteger(raw.additions)) entity.additions = raw.additions;
  if (Number.isInteger(raw.deletions)) entity.deletions = raw.deletions;
  if (Number.isInteger(raw.changed_files)) entity.changedFiles = raw.changed_files;
  if (typeof raw.mergeable_state === "string" || typeof raw.mergeable === "boolean") {
    entity.merge = { mergeable: raw.mergeable === true ? "MERGEABLE" : raw.mergeable === false ? "CONFLICTING" : "UNKNOWN", behind: raw.mergeable_state === "behind", state: text(raw.mergeable_state) || null };
  }
  return entity;
}

function mergeEntity(previous, next) {
  if (!previous) return next;
  const merged = { ...previous, ...next };
  for (const field of ["review", "checks", "merge", "comments", "head", "base", "requested", "requestedTeams", "additions", "deletions", "changedFiles"]) {
    if (next[field] === undefined && previous[field] !== undefined) merged[field] = previous[field];
  }
  if (merged.checks && merged.head?.sha && merged.checks.sha && merged.checks.sha !== merged.head.sha) merged.checks = { ...merged.checks, stale: true };
  return merged;
}

function sameEntity(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function slimComment(raw) {
  if (!raw || typeof raw !== "object" || raw.id === undefined) return null;
  return {
    id: `c${raw.id}`,
    kind: "comment",
    author: text(raw.user?.login),
    authorType: text(raw.user?.type) || "User",
    at: text(raw.created_at),
    updatedAt: text(raw.updated_at),
    ...(typeof raw.body_html === "string" ? { bodyHtml: raw.body_html } : {}),
    ...(typeof raw.body === "string" ? { body: raw.body } : {}),
    url: text(raw.html_url),
  };
}

function slimReview(raw) {
  if (!raw || typeof raw !== "object" || raw.id === undefined) return null;
  const state = REVIEW_STATES.includes(raw.state) ? raw.state : "COMMENTED";
  return {
    id: `r${raw.id}`,
    kind: "review",
    author: text(raw.user?.login),
    state,
    at: text(raw.submitted_at),
    ...(typeof raw.body_html === "string" && raw.body_html ? { bodyHtml: raw.body_html } : {}),
    ...(typeof raw.body === "string" && raw.body ? { body: raw.body } : {}),
    url: text(raw.html_url),
  };
}

function slimFile(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.filename !== "string") return null;
  return {
    path: raw.filename,
    previous: text(raw.previous_filename) || null,
    status: text(raw.status) || "modified",
    additions: Number(raw.additions) || 0,
    deletions: Number(raw.deletions) || 0,
    ...(typeof raw.patch === "string" ? { patch: raw.patch } : {}),
  };
}

function slimCheckRun(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    id: `run${raw.id}`,
    name: text(raw.name),
    app: text(raw.app?.name),
    status: text(raw.status) || "completed",
    conclusion: text(raw.conclusion) || null,
    startedAt: text(raw.started_at) || null,
    completedAt: text(raw.completed_at) || null,
    url: text(raw.html_url) || text(raw.details_url),
  };
}

function slimStatus(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.context !== "string") return null;
  const state = text(raw.state);
  return {
    id: `status:${raw.context}`,
    name: raw.context,
    app: "",
    status: state === "pending" ? "in_progress" : "completed",
    conclusion: state === "pending" ? null : state === "success" ? "success" : "failure",
    startedAt: text(raw.created_at) || null,
    completedAt: state === "pending" ? null : text(raw.updated_at) || null,
    url: text(raw.target_url),
  };
}

function checksSummary(runs, sha = "", at = 0) {
  const counts = { passed: 0, failed: 0, running: 0, skipped: 0 };
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!run) continue;
    if (run.status !== "completed") counts.running++;
    else if (FAILED_CONCLUSIONS.includes(run.conclusion)) counts.failed++;
    else if (SKIPPED_CONCLUSIONS.includes(run.conclusion)) counts.skipped++;
    else counts.passed++;
  }
  const total = counts.passed + counts.failed + counts.running + counts.skipped;
  const state = !total ? null : counts.failed ? "failure" : counts.running ? "pending" : "success";
  return { state, ...counts, total, sha, at };
}

function reviewSummary(reviews, { requested = [], requestedTeams = [], decision = undefined, at = 0 } = {}) {
  const latest = {};
  for (const review of Array.isArray(reviews) ? reviews : []) {
    const login = text(review?.author).toLowerCase();
    if (login && OPINION_STATES.includes(review.state)) latest[login] = review.state;
  }
  for (const [login, state] of Object.entries(latest)) if (state === "DISMISSED") delete latest[login];
  const states = Object.values(latest);
  const derived = states.includes("CHANGES_REQUESTED") ? "changes_requested" : states.includes("APPROVED") ? "approved" : requested.length || requestedTeams.length ? "review_required" : null;
  return { decision: decision === undefined ? derived : decision, latest, requested: [...requested], requestedTeams: [...requestedTeams], at };
}

function legacyReviewState(review) {
  if (!review) return null;
  if (review.decision === "changes_requested") return "changes requested";
  if (review.decision === "approved") return "approved";
  const states = Object.values(review.latest || {});
  return states.includes("CHANGES_REQUESTED") ? "changes requested" : states.includes("APPROVED") ? "approved" : null;
}

function cardOf(entity) {
  if (!entity) return null;
  return { repo: entity.repo, number: entity.number, kind: entity.kind, title: entity.title, state: entity.state, draft: entity.draft, author: entity.author, updated: entity.updatedAt };
}

function inboxRowOf(raw) {
  const match = /\/repos\/([^/]+)\/([^/]+)\/?$/.exec(text(raw?.repository_url));
  if (!raw || !match || !Number.isInteger(raw.number)) return null;
  const repo = `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`;
  return {
    id: itemKey(repo, raw.number),
    repo,
    number: raw.number,
    title: text(raw.title),
    url: text(raw.html_url),
    author: text(raw.user?.login),
    draft: Boolean(raw.draft),
    createdAt: text(raw.created_at),
    updatedAt: text(raw.updated_at),
  };
}

module.exports = {
  FAILED_CONCLUSIONS,
  MAX_LABELS,
  MAX_PEOPLE,
  repoKey,
  itemKey,
  slimItem,
  mergeEntity,
  sameEntity,
  slimComment,
  slimReview,
  slimFile,
  slimCheckRun,
  slimStatus,
  checksSummary,
  reviewSummary,
  legacyReviewState,
  cardOf,
  inboxRowOf,
};
