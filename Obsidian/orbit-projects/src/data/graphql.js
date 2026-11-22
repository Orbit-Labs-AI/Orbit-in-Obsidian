"use strict";

const { checksSummary } = require("./entities");

const PULL_STATE_BATCH = 50;
const MAX_REVIEWERS = 20;
const PULL_STATE_VARIANTS = Object.freeze(["counts", "rollup"]);
const RUN_PASSED = Object.freeze(["SUCCESS"]);
const RUN_SKIPPED = Object.freeze(["SKIPPED", "NEUTRAL"]);
const RUN_FAILED = Object.freeze(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE", "ERROR"]);
const ROLLUP_STATES = Object.freeze({ SUCCESS: "success", FAILURE: "failure", ERROR: "failure", PENDING: "pending", EXPECTED: "pending" });
const DECISIONS = Object.freeze({ APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", REVIEW_REQUIRED: "review_required" });

const countsFields = "contexts(first: 1) { checkRunCountsByState { state count } statusContextCountsByState { state count } }";

function pullStateFragment(variant) {
  return `fragment OrbitPullState on PullRequest {
  number isDraft state merged updatedAt reviewDecision mergeable headRefOid
  comments { totalCount }
  reviewRequests(first: ${MAX_REVIEWERS}) { nodes { requestedReviewer { __typename ... on User { login } ... on Mannequin { login } ... on Team { slug } } } }
  latestOpinionatedReviews(first: ${MAX_REVIEWERS}) { nodes { state author { login } } }
  commits(last: 1) { nodes { commit { oid statusCheckRollup { state ${variant === "counts" ? countsFields : ""} } } } }
}`;
}

function pullStateQuery(repo, numbers, variant = "counts") {
  const [owner, name] = String(repo).split("/");
  const wanted = [...new Set(numbers)].filter(number => Number.isInteger(number) && number > 0).slice(0, PULL_STATE_BATCH);
  const fields = wanted.map(number => `p${number}: pullRequest(number: ${number}) { ...OrbitPullState }`).join("\n    ");
  return {
    numbers: wanted,
    query: `query OrbitProjectsPullStates($owner: String!, $name: String!) {
  rateLimit { cost remaining resetAt }
  repository(owner: $owner, name: $name) {
    ${fields}
  }
}
${pullStateFragment(variant)}`,
    variables: { owner, name },
  };
}

function countsOf(list, passed, skipped, failed) {
  const counts = { passed: 0, failed: 0, running: 0, skipped: 0 };
  for (const entry of Array.isArray(list) ? list : []) {
    const count = Number(entry?.count) || 0, state = String(entry?.state || "");
    if (passed.includes(state)) counts.passed += count;
    else if (skipped.includes(state)) counts.skipped += count;
    else if (failed.includes(state)) counts.failed += count;
    else counts.running += count;
  }
  return counts;
}

function checksOf(rollup, sha, at) {
  if (!rollup) return checksSummary([], sha, at);
  const contexts = rollup.contexts;
  if (contexts && (Array.isArray(contexts.checkRunCountsByState) || Array.isArray(contexts.statusContextCountsByState))) {
    const runs = countsOf(contexts.checkRunCountsByState, RUN_PASSED, RUN_SKIPPED, RUN_FAILED);
    const statuses = countsOf(contexts.statusContextCountsByState, ["SUCCESS"], [], ["FAILURE", "ERROR"]);
    const counts = { passed: runs.passed + statuses.passed, failed: runs.failed + statuses.failed, running: runs.running + statuses.running, skipped: runs.skipped + statuses.skipped };
    const total = counts.passed + counts.failed + counts.running + counts.skipped;
    const state = !total ? ROLLUP_STATES[rollup.state] || null : counts.failed ? "failure" : counts.running ? "pending" : "success";
    return { state, ...counts, total, sha, at };
  }
  return { state: ROLLUP_STATES[rollup.state] || null, passed: 0, failed: 0, running: 0, skipped: 0, total: 0, sha, at, countsUnknown: true };
}

function parsePullStates(data, numbers, at) {
  const states = new Map();
  const repository = data?.repository;
  if (!repository || typeof repository !== "object") return states;
  for (const number of numbers) {
    const node = repository[`p${number}`];
    if (!node || typeof node !== "object") { states.set(number, null); continue; }
    const requested = [], requestedTeams = [];
    for (const request of node.reviewRequests?.nodes || []) {
      const reviewer = request?.requestedReviewer;
      if (reviewer?.__typename === "Team" && reviewer.slug) requestedTeams.push(String(reviewer.slug));
      else if (reviewer?.login) requested.push(String(reviewer.login));
    }
    const latest = {};
    for (const review of node.latestOpinionatedReviews?.nodes || []) {
      const login = String(review?.author?.login || "").toLowerCase();
      if (login && review.state && review.state !== "DISMISSED") latest[login] = String(review.state);
    }
    const commit = node.commits?.nodes?.[0]?.commit || null;
    const sha = String(commit?.oid || node.headRefOid || "");
    states.set(number, {
      draft: Boolean(node.isDraft),
      state: node.merged || node.state === "MERGED" ? "merged" : node.state === "CLOSED" ? "closed" : "open",
      updatedAt: String(node.updatedAt || ""),
      comments: Number.isInteger(node.comments?.totalCount) ? node.comments.totalCount : undefined,
      headSha: sha,
      review: { decision: DECISIONS[node.reviewDecision] || null, latest, requested, requestedTeams, at },
      checks: checksOf(commit?.statusCheckRollup || null, sha, at),
      merge: { mergeable: ["MERGEABLE", "CONFLICTING", "UNKNOWN"].includes(node.mergeable) ? node.mergeable : "UNKNOWN", behind: null, state: null },
    });
  }
  return states;
}

const isSchemaError = errors => (Array.isArray(errors) ? errors : []).some(error => /undefinedField|FIELD_ERROR|argumentLiteralsIncompatible|undefinedType/i.test(String(error?.type || "")));

module.exports = { PULL_STATE_BATCH, MAX_REVIEWERS, PULL_STATE_VARIANTS, pullStateQuery, parsePullStates, isSchemaError };
