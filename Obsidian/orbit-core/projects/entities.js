"use strict";

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const FAILED_CONCLUSIONS = Object.freeze(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale", "error"]);
const SKIPPED_CONCLUSIONS = Object.freeze(["skipped", "neutral"]);
const REVIEW_STATES = new Set(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"]);
const OPINION_STATES = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);
const PULL_STATE_BATCH = 50;
const ROLLUP_STATES = { SUCCESS: "success", FAILURE: "failure", ERROR: "failure", PENDING: "pending", EXPECTED: "pending" };
const DECISIONS = { APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", REVIEW_REQUIRED: "review_required" };
const COUNTS_FIELDS = "contexts(first:1){checkRunCountsByState{state count}statusContextCountsByState{state count}}";
const REACTION_REST = Object.freeze({
  THUMBS_UP: "+1", THUMBS_DOWN: "-1", LAUGH: "laugh", HOORAY: "hooray",
  CONFUSED: "confused", HEART: "heart", ROCKET: "rocket", EYES: "eyes",
});
const KEEP_FIELDS = [
  "review", "checks", "merge", "comments", "head", "base",
  "requested", "requestedTeams", "additions", "deletions", "changedFiles", "locked", "lockReason",
];

const str = v => (typeof v === "string" ? v : "");
const arr = v => (Array.isArray(v) ? v : []);
const obj = v => Boolean(v && typeof v === "object");
const repoKey = r => String(r || "").toLowerCase();
const itemKey = (r, n) => `${repoKey(r)}#${n}`;
const loginsOf = list => arr(list).map(u => str(u?.login)).filter(Boolean).slice(0, 20);
const labelsOf = list => arr(list).map(l => (
  typeof l === "string"
    ? { name: l, color: "" }
    : { name: str(l?.name), color: /^[0-9a-f]{6}$/i.test(str(l?.color)) ? l.color.toLowerCase() : "" }
)).filter(l => l.name).slice(0, 20);

function slimItem(r, repo) {
  if (!obj(r) || !Number.isInteger(r.number) || r.number < 1) return null;
  const pull = Boolean(r.pull_request || r.head?.ref) || /\/pull\/\d+$/.test(str(r.html_url));
  const mergedAt = str(r.merged_at) || str(r.pull_request?.merged_at);
  const e = {
    repo: String(repo),
    number: r.number,
    kind: pull ? "pull" : "issue",
    title: str(r.title),
    state: mergedAt || r.merged === true ? "merged" : r.state === "closed" ? "closed" : "open",
    stateReason: str(r.state_reason) || null,
    draft: Boolean(r.draft),
    author: str(r.user?.login),
    authorType: str(r.user?.type) || "User",
    assignees: loginsOf(r.assignees),
    labels: labelsOf(r.labels),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    closedAt: str(r.closed_at) || null,
    mergedAt: mergedAt || null,
    url: str(r.html_url),
  };
  if (Number.isInteger(r.comments)) e.comments = r.comments;
  if (obj(r.head)) e.head = { ref: str(r.head.ref), sha: str(r.head.sha) };
  if (obj(r.base)) e.base = { ref: str(r.base.ref), sha: str(r.base.sha) };
  if (Array.isArray(r.requested_reviewers)) e.requested = loginsOf(r.requested_reviewers);
  if (Array.isArray(r.requested_teams)) e.requestedTeams = r.requested_teams.map(t => str(t?.slug)).filter(Boolean).slice(0, 20);
  if (Number.isInteger(r.additions)) e.additions = r.additions;
  if (Number.isInteger(r.deletions)) e.deletions = r.deletions;
  if (Number.isInteger(r.changed_files)) e.changedFiles = r.changed_files;
  if (typeof r.locked === "boolean") {
    e.locked = r.locked;
    e.lockReason = r.locked && str(r.active_lock_reason) || null;
  }
  if (typeof r.mergeable_state === "string" || typeof r.mergeable === "boolean") {
    e.merge = {
      mergeable: r.mergeable === true ? "MERGEABLE" : r.mergeable === false ? "CONFLICTING" : "UNKNOWN",
      behind: r.mergeable_state === "behind",
      state: str(r.mergeable_state) || null,
    };
  }
  return e;
}

function revisionKey(e) {
  return e?.head?.sha ? `${e.head.sha}:${e.base?.sha || ""}:${e.base?.ref || ""}` : "";
}

function mergeEntity(prev, next, cachedReviews) {
  const out = { ...prev, ...next };
  if (prev) {
    for (const k of KEEP_FIELDS) if (next[k] === undefined && prev[k] !== undefined) out[k] = prev[k];
    if (prev.review?.reviewedBy && out.review && !out.review.reviewedBy) {
      out.review = { ...out.review, reviewedBy: prev.review.reviewedBy };
    }
    if (revisionKey(prev) !== revisionKey(out)) {
      for (const k of ["merge", "additions", "deletions", "changedFiles"]) if (next[k] === undefined) delete out[k];
    }
  }
  if (out.kind === "pull" && !out.review?.reviewedBy && Array.isArray(cachedReviews)) {
    const saved = reviewSummary(cachedReviews, { requested: arr(out.requested), requestedTeams: arr(out.requestedTeams) });
    out.review = { ...saved, ...out.review };
  }
  if (out.checks && (out.checks.stale || !out.head?.sha || out.checks.sha !== out.head.sha)) delete out.checks;
  return out;
}

function sameValue(a, b) {
  if (a === b) return true;
  if (!obj(a) || !obj(b)) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every(k => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

const slimComment = r => (!obj(r) || r.id === undefined ? null : {
  id: `c${r.id}`, kind: "comment", author: str(r.user?.login), authorType: str(r.user?.type) || "User",
  at: str(r.created_at), updatedAt: str(r.updated_at), url: str(r.html_url),
  ...(typeof r.body_html === "string" ? { bodyHtml: r.body_html } : {}),
  ...(typeof r.body === "string" ? { body: r.body } : {}),
});

const slimReview = r => (!obj(r) || r.id === undefined ? null : {
  id: `r${r.id}`, kind: "review", author: str(r.user?.login),
  state: REVIEW_STATES.has(r.state) ? r.state : "COMMENTED",
  at: str(r.submitted_at), url: str(r.html_url),
  ...(str(r.body_html) ? { bodyHtml: r.body_html } : {}),
  ...(str(r.body) ? { body: r.body } : {}),
});

const slimFile = r => (!obj(r) || typeof r.filename !== "string" ? null : {
  path: r.filename, previous: str(r.previous_filename) || null, status: str(r.status) || "modified",
  additions: +r.additions || 0, deletions: +r.deletions || 0,
  ...(typeof r.patch === "string" ? { patch: r.patch } : {}),
});

const slimCheckRun = r => (!obj(r) ? null : {
  id: `run${r.id}`, name: str(r.name), app: str(r.app?.name),
  status: str(r.status) || "completed", conclusion: str(r.conclusion) || null,
  startedAt: str(r.started_at) || null, completedAt: str(r.completed_at) || null,
  url: str(r.html_url) || str(r.details_url),
});

function slimStatus(r) {
  if (!obj(r) || typeof r.context !== "string") return null;
  const pending = str(r.state) === "pending";
  return {
    id: `status:${r.context}`, name: r.context, app: "",
    status: pending ? "in_progress" : "completed",
    conclusion: pending ? null : str(r.state) === "success" ? "success" : "failure",
    startedAt: str(r.created_at) || null, completedAt: pending ? null : str(r.updated_at) || null,
    url: str(r.target_url),
  };
}

function summarizeChecks(c, sha, at, fb = null) {
  const total = c.passed + c.failed + c.running + c.skipped;
  return { state: !total ? fb : c.failed ? "failure" : c.running ? "pending" : "success", ...c, total, sha, at };
}

function checksSummary(runs, sha = "", at = 0) {
  const c = { passed: 0, failed: 0, running: 0, skipped: 0 };
  for (const r of arr(runs)) {
    if (!r) continue;
    if (r.status !== "completed") c.running++;
    else if (FAILED_CONCLUSIONS.includes(r.conclusion)) c.failed++;
    else if (SKIPPED_CONCLUSIONS.includes(r.conclusion)) c.skipped++;
    else c.passed++;
  }
  return summarizeChecks(c, sha, at);
}

function reviewSummary(reviews, { requested = [], requestedTeams = [], decision, at = 0, participants = [] } = {}) {
  const latest = {};
  const reviewedBy = new Set(participants);
  for (const r of arr(reviews)) {
    const l = str(r?.author).toLowerCase();
    if (l) reviewedBy.add(l);
    if (l && OPINION_STATES.has(r.state)) latest[l] = r.state;
  }
  for (const [l, s] of Object.entries(latest)) if (s === "DISMISSED") delete latest[l];
  const st = Object.values(latest);
  const derived = st.includes("CHANGES_REQUESTED") ? "changes_requested"
    : st.includes("APPROVED") ? "approved"
    : (requested.length || requestedTeams.length ? "review_required" : null);
  return { decision: decision === undefined ? derived : decision, latest, reviewedBy: [...reviewedBy], requested: [...requested], requestedTeams: [...requestedTeams], at };
}

function reviewedBy(e, login, session) {
  return Boolean(login && (session?.has(itemKey(e.repo, e.number))
    || arr(e.review?.reviewedBy).includes(login) || Object.hasOwn(e.review?.latest || {}, login)));
}

const cardOf = e => (e ? {
  repo: e.repo, number: e.number, kind: e.kind, title: e.title,
  state: e.state, draft: e.draft, author: e.author, updated: e.updatedAt,
} : null);

function inboxRowOf(r) {
  const m = /\/repos\/([^/]+)\/([^/]+)\/?$/.exec(str(r?.repository_url));
  if (!r || !m || !Number.isInteger(r.number)) return null;
  const repo = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
  return {
    id: itemKey(repo, r.number), repo, number: r.number, title: str(r.title), url: str(r.html_url),
    author: str(r.user?.login), draft: Boolean(r.draft), createdAt: str(r.created_at), updatedAt: str(r.updated_at),
  };
}

function pullStateQuery(repo, numbers, variant = "counts") {
  const [owner, name] = String(repo).split("/");
  const wanted = [...new Set(numbers)].filter(n => Number.isInteger(n) && n > 0).slice(0, PULL_STATE_BATCH);
  const fields = wanted.map(n => `p${n}: pullRequest(number: ${n}){...S}`).join(" ");
  return {
    numbers: wanted,
    query: `query($owner:String!,$name:String!){rateLimit{cost remaining resetAt}repository(owner:$owner,name:$name){${fields}}}fragment S on PullRequest{number isDraft state merged mergedAt closedAt updatedAt reviewDecision mergeable headRefOid baseRefName baseRefOid additions deletions changedFiles comments{totalCount}reviewRequests(first:20){nodes{requestedReviewer{__typename ...on User{login}...on Mannequin{login}...on Team{slug}}}}latestOpinionatedReviews(first:20){nodes{state author{login}}}commits(last:1){nodes{commit{oid statusCheckRollup{state ${variant === "counts" ? COUNTS_FIELDS : ""}}}}}}`,
    variables: { owner, name },
  };
}

function checksOf(rollup, sha, at) {
  if (!rollup) return checksSummary([], sha, at);
  const ctx = rollup.contexts;
  const fb = ROLLUP_STATES[rollup.state] || null;
  const c = { passed: 0, failed: 0, running: 0, skipped: 0 };
  if (!ctx || (!Array.isArray(ctx.checkRunCountsByState) && !Array.isArray(ctx.statusContextCountsByState))) {
    return { ...summarizeChecks(c, sha, at, fb), countsUnknown: true };
  }
  for (const e of [...arr(ctx.checkRunCountsByState), ...arr(ctx.statusContextCountsByState)]) {
    const n = +e?.count || 0;
    const s = str(e?.state).toLowerCase();
    if (s === "success") c.passed += n;
    else if (SKIPPED_CONCLUSIONS.includes(s)) c.skipped += n;
    else if (FAILED_CONCLUSIONS.includes(s)) c.failed += n;
    else c.running += n;
  }
  return summarizeChecks(c, sha, at, fb);
}

function parsePullStates(data, numbers, at) {
  const states = new Map();
  const repo = data?.repository;
  if (!obj(repo)) return states;
  for (const n of numbers) {
    const node = repo[`p${n}`];
    if (!obj(node)) { states.set(n, null); continue; }
    const requested = [];
    const requestedTeams = [];
    const latest = {};
    for (const r of arr(node.reviewRequests?.nodes)) {
      const u = r?.requestedReviewer;
      if (u?.__typename === "Team" && u.slug) requestedTeams.push(String(u.slug));
      else if (u?.login) requested.push(String(u.login));
    }
    for (const r of arr(node.latestOpinionatedReviews?.nodes)) {
      const l = str(r?.author?.login).toLowerCase();
      if (l && r.state && r.state !== "DISMISSED") latest[l] = String(r.state);
    }
    const commit = node.commits?.nodes?.[0]?.commit || null;
    if (node.headRefOid && commit?.oid && node.headRefOid !== commit.oid) { states.set(n, null); continue; }
    const sha = String(node.headRefOid || commit?.oid || "");
    const next = {
      draft: Boolean(node.isDraft),
      state: node.merged || node.state === "MERGED" ? "merged" : node.state === "CLOSED" ? "closed" : "open",
      updatedAt: str(node.updatedAt),
      mergedAt: str(node.mergedAt) || null,
      closedAt: str(node.closedAt) || null,
      comments: Number.isInteger(node.comments?.totalCount) ? node.comments.totalCount : undefined,
      headSha: sha,
      ...(node.baseRefName ? { base: { ref: str(node.baseRefName), sha: str(node.baseRefOid) } } : {}),
      review: { decision: DECISIONS[node.reviewDecision] || null, latest, requested, requestedTeams, at },
      checks: checksOf(commit?.statusCheckRollup || null, sha, at),
      merge: { mergeable: ["MERGEABLE", "CONFLICTING", "UNKNOWN"].includes(node.mergeable) ? node.mergeable : "UNKNOWN" },
    };
    for (const k of ["additions", "deletions", "changedFiles"]) if (Number.isInteger(node[k])) next[k] = node[k];
    states.set(n, next);
  }
  return states;
}

function pullThreadsQuery(repo, number) {
  const [owner, name] = String(repo).split("/");
  const rx = "reactionGroups{content viewerHasReacted reactors{totalCount}}";
  const th = "reviewThreads(first:40){nodes{id isResolved isOutdated path line originalLine comments(first:20){nodes{id body bodyHTML createdAt url author{login}}}}}";
  const cm = "commits(last:30){nodes{commit{oid messageHeadline committedDate author{name user{login}}statusCheckRollup{state}}}}";
  return {
    query: `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issueOrPullRequest(number:$number){__typename ...on Issue{id ${rx}}...on PullRequest{id headRefOid baseRefName baseRefOid ${rx} ${th} ${cm}}}}}`,
    variables: { owner, name, number },
  };
}

function parsePullExtras(data) {
  const pr = data?.repository?.issueOrPullRequest || data?.repository?.pullRequest;
  if (!obj(pr)) return null;
  return {
    nodeId: str(pr.id),
    headSha: str(pr.headRefOid),
    baseSha: str(pr.baseRefOid),
    baseRef: str(pr.baseRefName),
    reactions: arr(pr.reactionGroups)
      .filter(g => Object.hasOwn(REACTION_REST, g?.content))
      .map(g => ({ content: g.content, rest: REACTION_REST[g.content], count: +g.reactors?.totalCount || 0, reacted: Boolean(g.viewerHasReacted) })),
    threads: arr(pr.reviewThreads?.nodes).filter(Boolean).map(th => ({
      id: str(th.id), resolved: Boolean(th.isResolved), outdated: Boolean(th.isOutdated),
      path: str(th.path), line: +(th.line || th.originalLine) || 0,
      comments: arr(th.comments?.nodes).filter(Boolean).map(c => ({
        id: str(c.id), author: str(c.author?.login), body: str(c.body), bodyHtml: str(c.bodyHTML), at: str(c.createdAt), url: str(c.url),
      })),
    })),
    commits: arr(pr.commits?.nodes).map(n => n?.commit).filter(Boolean).map(c => ({
      sha: str(c.oid), message: str(c.messageHeadline), at: str(c.committedDate),
      author: str(c.author?.user?.login) || str(c.author?.name), checks: ROLLUP_STATES[c.statusCheckRollup?.state] || null,
    })),
  };
}

const isSchemaError = errors => arr(errors).some(e => /undefinedField|FIELD_ERROR|argumentLiteralsIncompatible|undefinedType/i.test(str(e?.type)));

module.exports = {
  REPO_RE, FAILED_CONCLUSIONS, SKIPPED_CONCLUSIONS, PULL_STATE_BATCH, REACTION_REST,
  repoKey, itemKey, slimItem, revisionKey, mergeEntity, sameValue, slimComment, slimReview, slimFile,
  slimCheckRun, slimStatus, checksSummary, reviewSummary, reviewedBy, cardOf, inboxRowOf,
  pullStateQuery, parsePullStates, pullThreadsQuery, parsePullExtras, isSchemaError,
};
