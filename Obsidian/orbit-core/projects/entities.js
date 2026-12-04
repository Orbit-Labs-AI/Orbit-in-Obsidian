"use strict";

const FAILED_CONCLUSIONS = Object.freeze(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale", "error"]);
const SKIPPED_CONCLUSIONS = Object.freeze(["skipped", "neutral"]);
const REVIEW_STATES = Object.freeze(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"]);
const OPINION_STATES = Object.freeze(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);
const PULL_STATE_BATCH = 50;
const MAX_REVIEWERS = 20;
const RUN_FAILED = Object.freeze(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE", "ERROR"]);
const ROLLUP_STATES = Object.freeze({ SUCCESS: "success", FAILURE: "failure", ERROR: "failure", PENDING: "pending", EXPECTED: "pending" });
const DECISIONS = Object.freeze({ APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", REVIEW_REQUIRED: "review_required" });
const COUNTS_FIELDS = "contexts(first:1){checkRunCountsByState{state count}statusContextCountsByState{state count}}";
const REACTION_GROUPS = Object.freeze(["THUMBS_UP", "THUMBS_DOWN", "LAUGH", "HOORAY", "CONFUSED", "HEART", "ROCKET", "EYES"]);
const REACTION_REST = Object.freeze({ THUMBS_UP: "+1", THUMBS_DOWN: "-1", LAUGH: "laugh", HOORAY: "hooray", CONFUSED: "confused", HEART: "heart", ROCKET: "rocket", EYES: "eyes" });
const KEEP_FIELDS = Object.freeze(["review", "checks", "merge", "comments", "head", "base", "requested", "requestedTeams", "additions", "deletions", "changedFiles", "locked", "lockReason"]);

const str = v => (typeof v === "string" ? v : "");
const repoKey = r => String(r || "").toLowerCase();
const itemKey = (r, n) => `${repoKey(r)}#${n}`;
const loginsOf = list => (Array.isArray(list) ? list : []).map(u => str(u?.login)).filter(Boolean).slice(0, 20);
const labelsOf = list => (Array.isArray(list) ? list : []).map(l => (typeof l === "string" ? { name: l, color: "" } : { name: str(l?.name), color: /^[0-9a-f]{6}$/i.test(str(l?.color)) ? l.color.toLowerCase() : "" })).filter(l => l.name).slice(0, 20);

function slimItem(raw, repo) {
  if (!raw || typeof raw !== "object" || !Number.isInteger(raw.number) || raw.number < 1) return null;
  const pull = Boolean(raw.pull_request) || /\/pull\/\d+$/.test(str(raw.html_url)) || Boolean(raw.head?.ref);
  const mergedAt = str(raw.merged_at) || str(raw.pull_request?.merged_at);
  const merged = Boolean(mergedAt) || raw.merged === true;
  const e = {
    repo: String(repo), number: raw.number, kind: pull ? "pull" : "issue", title: str(raw.title),
    state: merged ? "merged" : raw.state === "closed" ? "closed" : "open", stateReason: str(raw.state_reason) || null,
    draft: Boolean(raw.draft), author: str(raw.user?.login), authorType: str(raw.user?.type) || "User",
    assignees: loginsOf(raw.assignees), labels: labelsOf(raw.labels),
    createdAt: str(raw.created_at), updatedAt: str(raw.updated_at), closedAt: str(raw.closed_at) || null, mergedAt: mergedAt || null, url: str(raw.html_url),
  };
  if (Number.isInteger(raw.comments)) e.comments = raw.comments;
  if (raw.head && typeof raw.head === "object") e.head = { ref: str(raw.head.ref), sha: str(raw.head.sha) };
  if (raw.base && typeof raw.base === "object") e.base = { ref: str(raw.base.ref) };
  if (Array.isArray(raw.requested_reviewers)) e.requested = loginsOf(raw.requested_reviewers);
  if (Array.isArray(raw.requested_teams)) e.requestedTeams = raw.requested_teams.map(t => str(t?.slug)).filter(Boolean).slice(0, 20);
  if (Number.isInteger(raw.additions)) e.additions = raw.additions;
  if (Number.isInteger(raw.deletions)) e.deletions = raw.deletions;
  if (Number.isInteger(raw.changed_files)) e.changedFiles = raw.changed_files;
  if (raw.locked === true) { e.locked = true; if (str(raw.active_lock_reason)) e.lockReason = str(raw.active_lock_reason); }
  if (typeof raw.mergeable_state === "string" || typeof raw.mergeable === "boolean") {
    e.merge = { mergeable: raw.mergeable === true ? "MERGEABLE" : raw.mergeable === false ? "CONFLICTING" : "UNKNOWN", behind: raw.mergeable_state === "behind", state: str(raw.mergeable_state) || null };
  }
  return e;
}

function mergeEntity(prev, next) {
  if (!prev) return next;
  const out = { ...prev, ...next };
  for (const k of KEEP_FIELDS) if (next[k] === undefined && prev[k] !== undefined) out[k] = prev[k];
  if (out.checks && out.head?.sha && out.checks.sha && out.checks.sha !== out.head.sha) out.checks = { ...out.checks, stale: true };
  return out;
}

function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

const slimComment = r => (!r || typeof r !== "object" || r.id === undefined ? null : {
  id: `c${r.id}`, kind: "comment", author: str(r.user?.login), authorType: str(r.user?.type) || "User",
  at: str(r.created_at), updatedAt: str(r.updated_at), url: str(r.html_url),
  ...(typeof r.body_html === "string" ? { bodyHtml: r.body_html } : {}), ...(typeof r.body === "string" ? { body: r.body } : {}),
});

const slimReview = r => (!r || typeof r !== "object" || r.id === undefined ? null : {
  id: `r${r.id}`, kind: "review", author: str(r.user?.login), state: REVIEW_STATES.includes(r.state) ? r.state : "COMMENTED",
  at: str(r.submitted_at), url: str(r.html_url),
  ...(typeof r.body_html === "string" && r.body_html ? { bodyHtml: r.body_html } : {}), ...(typeof r.body === "string" && r.body ? { body: r.body } : {}),
});

const slimFile = r => (!r || typeof r !== "object" || typeof r.filename !== "string" ? null : {
  path: r.filename, previous: str(r.previous_filename) || null, status: str(r.status) || "modified",
  additions: Number(r.additions) || 0, deletions: Number(r.deletions) || 0, ...(typeof r.patch === "string" ? { patch: r.patch } : {}),
});

const slimCheckRun = r => (!r || typeof r !== "object" ? null : {
  id: `run${r.id}`, name: str(r.name), app: str(r.app?.name), status: str(r.status) || "completed",
  conclusion: str(r.conclusion) || null, startedAt: str(r.started_at) || null, completedAt: str(r.completed_at) || null, url: str(r.html_url) || str(r.details_url),
});

const slimStatus = r => {
  if (!r || typeof r !== "object" || typeof r.context !== "string") return null;
  const s = str(r.state);
  return {
    id: `status:${r.context}`, name: r.context, app: "", status: s === "pending" ? "in_progress" : "completed",
    conclusion: s === "pending" ? null : s === "success" ? "success" : "failure",
    startedAt: str(r.created_at) || null, completedAt: s === "pending" ? null : str(r.updated_at) || null, url: str(r.target_url),
  };
};

function checksSummary(runs, sha = "", at = 0) {
  const c = { passed: 0, failed: 0, running: 0, skipped: 0 };
  for (const r of Array.isArray(runs) ? runs : []) {
    if (!r) continue;
    if (r.status !== "completed") c.running++;
    else if (FAILED_CONCLUSIONS.includes(r.conclusion)) c.failed++;
    else if (SKIPPED_CONCLUSIONS.includes(r.conclusion)) c.skipped++;
    else c.passed++;
  }
  const total = c.passed + c.failed + c.running + c.skipped;
  return { state: !total ? null : c.failed ? "failure" : c.running ? "pending" : "success", ...c, total, sha, at };
}

function reviewSummary(reviews, { requested = [], requestedTeams = [], decision = undefined, at = 0 } = {}) {
  const latest = {};
  for (const r of Array.isArray(reviews) ? reviews : []) {
    const l = str(r?.author).toLowerCase();
    if (l && OPINION_STATES.includes(r.state)) latest[l] = r.state;
  }
  for (const [l, s] of Object.entries(latest)) if (s === "DISMISSED") delete latest[l];
  const st = Object.values(latest);
  const derived = st.includes("CHANGES_REQUESTED") ? "changes_requested" : st.includes("APPROVED") ? "approved" : (requested.length || requestedTeams.length ? "review_required" : null);
  return { decision: decision === undefined ? derived : decision, latest, requested: [...requested], requestedTeams: [...requestedTeams], at };
}

const cardOf = e => (e ? { repo: e.repo, number: e.number, kind: e.kind, title: e.title, state: e.state, draft: e.draft, author: e.author, updated: e.updatedAt } : null);

function inboxRowOf(r) {
  const m = /\/repos\/([^/]+)\/([^/]+)\/?$/.exec(str(r?.repository_url));
  if (!r || !m || !Number.isInteger(r.number)) return null;
  const repo = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
  return { id: itemKey(repo, r.number), repo, number: r.number, title: str(r.title), url: str(r.html_url), author: str(r.user?.login), draft: Boolean(r.draft), createdAt: str(r.created_at), updatedAt: str(r.updated_at) };
}

function pullStateQuery(repo, numbers, variant = "counts") {
  const [owner, name] = String(repo).split("/");
  const wanted = [...new Set(numbers)].filter(n => Number.isInteger(n) && n > 0).slice(0, PULL_STATE_BATCH);
  const fields = wanted.map(n => `p${n}: pullRequest(number: ${n}){...S}`).join(" ");
  return {
    numbers: wanted,
    query: `query($owner:String!,$name:String!){rateLimit{cost remaining resetAt}repository(owner:$owner,name:$name){${fields}}}fragment S on PullRequest{number isDraft state merged mergedAt closedAt updatedAt reviewDecision mergeable headRefOid additions deletions changedFiles comments{totalCount}reviewRequests(first:${MAX_REVIEWERS}){nodes{requestedReviewer{__typename ...on User{login}...on Mannequin{login}...on Team{slug}}}}latestOpinionatedReviews(first:${MAX_REVIEWERS}){nodes{state author{login}}}commits(last:1){nodes{commit{oid statusCheckRollup{state ${variant === "counts" ? COUNTS_FIELDS : ""}}}}}}`,
    variables: { owner, name },
  };
}

function checksOf(rollup, sha, at) {
  if (!rollup) return checksSummary([], sha, at);
  const ctx = rollup.contexts;
  if (ctx && (Array.isArray(ctx.checkRunCountsByState) || Array.isArray(ctx.statusContextCountsByState))) {
    const c = { passed: 0, failed: 0, running: 0, skipped: 0 };
    const add = (list, failed, skipped) => {
      for (const e of Array.isArray(list) ? list : []) {
        const n = Number(e?.count) || 0, s = String(e?.state || "");
        if (s === "SUCCESS") c.passed += n;
        else if (skipped.includes(s)) c.skipped += n;
        else if (failed.includes(s)) c.failed += n;
        else c.running += n;
      }
    };
    add(ctx.checkRunCountsByState, RUN_FAILED, ["SKIPPED", "NEUTRAL"]);
    add(ctx.statusContextCountsByState, ["FAILURE", "ERROR"], []);
    const total = c.passed + c.failed + c.running + c.skipped;
    return { state: !total ? ROLLUP_STATES[rollup.state] || null : c.failed ? "failure" : c.running ? "pending" : "success", ...c, total, sha, at };
  }
  return { state: ROLLUP_STATES[rollup.state] || null, passed: 0, failed: 0, running: 0, skipped: 0, total: 0, sha, at, countsUnknown: true };
}

function parsePullStates(data, numbers, at) {
  const states = new Map(), repo = data?.repository;
  if (!repo || typeof repo !== "object") return states;
  for (const n of numbers) {
    const node = repo[`p${n}`];
    if (!node || typeof node !== "object") { states.set(n, null); continue; }
    const requested = [], requestedTeams = [], latest = {};
    for (const r of node.reviewRequests?.nodes || []) {
      const u = r?.requestedReviewer;
      if (u?.__typename === "Team" && u.slug) requestedTeams.push(String(u.slug));
      else if (u?.login) requested.push(String(u.login));
    }
    for (const r of node.latestOpinionatedReviews?.nodes || []) {
      const l = str(r?.author?.login).toLowerCase();
      if (l && r.state && r.state !== "DISMISSED") latest[l] = String(r.state);
    }
    const commit = node.commits?.nodes?.[0]?.commit || null, sha = String(commit?.oid || node.headRefOid || "");
    const next = {
      draft: Boolean(node.isDraft), state: node.merged || node.state === "MERGED" ? "merged" : node.state === "CLOSED" ? "closed" : "open",
      updatedAt: str(node.updatedAt), mergedAt: str(node.mergedAt) || null, closedAt: str(node.closedAt) || null,
      comments: Number.isInteger(node.comments?.totalCount) ? node.comments.totalCount : undefined, headSha: sha,
      review: { decision: DECISIONS[node.reviewDecision] || null, latest, requested, requestedTeams, at },
      checks: checksOf(commit?.statusCheckRollup || null, sha, at),
      merge: { mergeable: ["MERGEABLE", "CONFLICTING", "UNKNOWN"].includes(node.mergeable) ? node.mergeable : "UNKNOWN", behind: null, state: null },
    };
    if (Number.isInteger(node.additions)) next.additions = node.additions;
    if (Number.isInteger(node.deletions)) next.deletions = node.deletions;
    if (Number.isInteger(node.changedFiles)) next.changedFiles = node.changedFiles;
    states.set(n, next);
  }
  return states;
}

function pullThreadsQuery(repo, number) {
  const [owner, name] = String(repo).split("/");
  return {
    query: "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id reactionGroups{content viewerHasReacted reactors{totalCount}}reviewThreads(first:40){nodes{id isResolved isOutdated path line originalLine comments(first:20){nodes{id body bodyHTML createdAt url author{login}}}}}commits(last:30){nodes{commit{oid messageHeadline committedDate author{name user{login}}statusCheckRollup{state}}}}}}}",
    variables: { owner, name, number },
  };
}

function parsePullExtras(data) {
  const pr = data?.repository?.pullRequest;
  if (!pr || typeof pr !== "object") return null;
  const reactions = (pr.reactionGroups || []).filter(g => REACTION_GROUPS.includes(g?.content)).map(g => ({ content: g.content, rest: REACTION_REST[g.content], count: Number(g.reactors?.totalCount) || 0, reacted: Boolean(g.viewerHasReacted) }));
  const threads = (pr.reviewThreads?.nodes || []).filter(Boolean).map(th => ({
    id: str(th.id), resolved: Boolean(th.isResolved), outdated: Boolean(th.isOutdated), path: str(th.path), line: Number(th.line || th.originalLine) || 0,
    comments: (th.comments?.nodes || []).filter(Boolean).map(c => ({ id: str(c.id), author: str(c.author?.login), body: str(c.body), bodyHtml: str(c.bodyHTML), at: str(c.createdAt), url: str(c.url) })),
  }));
  const commits = (pr.commits?.nodes || []).map(n => n?.commit).filter(Boolean).map(c => ({ sha: str(c.oid), message: str(c.messageHeadline), at: str(c.committedDate), author: str(c.author?.user?.login) || str(c.author?.name), checks: ROLLUP_STATES[c.statusCheckRollup?.state] || null }));
  return { nodeId: str(pr.id), reactions, threads, commits };
}

const isSchemaError = errors => (Array.isArray(errors) ? errors : []).some(e => /undefinedField|FIELD_ERROR|argumentLiteralsIncompatible|undefinedType/i.test(String(e?.type || "")));

module.exports = {
  FAILED_CONCLUSIONS, SKIPPED_CONCLUSIONS, PULL_STATE_BATCH, MAX_REVIEWERS, REACTION_GROUPS, REACTION_REST,
  repoKey, itemKey, slimItem, mergeEntity, sameEntity: sameValue, sameValue, slimComment, slimReview, slimFile,
  slimCheckRun, slimStatus, checksSummary, reviewSummary, cardOf, inboxRowOf, pullStateQuery, parsePullStates,
  pullThreadsQuery, parsePullExtras, isSchemaError,
};
