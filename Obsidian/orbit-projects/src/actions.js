"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { GitHubError } = require("./github");

const ONE_STEP_ACTIONS = Object.freeze(["assign-me", "request-review", "ready", "close", "reopen", "add-label", "remove-label"]);
const MAX_REQUESTED_REVIEWERS = 15;
const MAX_LABEL_LENGTH = 50;
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO_RE = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;

const ACTION_LABELS = {
  "assign-me": () => t("Assign to me"),
  "request-review": () => t("Request review"),
  ready: () => t("Mark ready for review"),
  close: k => (k === "pull" ? t("Close pull request") : t("Close issue")),
  reopen: k => (k === "pull" ? t("Reopen pull request") : t("Reopen issue")),
  "add-label": () => t("Add label"),
  "remove-label": () => t("Remove label"),
};

const MUT_SPECS = {
  "assign-me": ["addAssigneesToAssignable", "assignableId", ", $users: [ID!]!", ", assigneeIds: $users"],
  "request-review": ["requestReviews", "pullRequestId", ", $users: [ID!]!", ", userIds: $users, union: true"],
  ready: ["markPullRequestReadyForReview", "pullRequestId", "", ""],
  "close-issue": ["closeIssue", "issueId", "", ""],
  "close-pull": ["closePullRequest", "pullRequestId", "", ""],
  "reopen-issue": ["reopenIssue", "issueId", "", ""],
  "reopen-pull": ["reopenPullRequest", "pullRequestId", "", ""],
  "add-label": ["addLabelsToLabelable", "labelableId", ", $labels: [ID!]!", ", labelIds: $labels"],
  "remove-label": ["removeLabelsFromLabelable", "labelableId", ", $labels: [ID!]!", ", labelIds: $labels"],
};

const actionLabel = (action, kind = null) => ACTION_LABELS[action]?.(kind) || action;

function lookupQuery({ logins, label }) {
  const vars = [
    "$owner: String!", "$name: String!", "$number: Int!",
    ...(label ? ["$label: String!"] : []),
    ...logins.map((_, i) => `$u${i}: String!`),
  ];
  const users = logins.map((_, i) => ` u${i}: user(login: $u${i}) { id }`).join("");
  const target = "issueOrPullRequest(number: $number) { __typename ... on Issue { id state } ... on PullRequest { id state isDraft } }";
  return `query(${vars.join(", ")}) { viewer { id login } repository(owner: $owner, name: $name) { ${target}${label ? " label(name: $label) { id }" : ""} }${users} }`;
}

function failureOf(errors) {
  const types = (errors || []).map(e => String(e?.type || "").toUpperCase());
  if (types.includes("RATE_LIMITED")) return new GitHubError("rate", 429);
  if (types.includes("FORBIDDEN")) return new GitHubError("permissions", 403);
  if (types.includes("NOT_FOUND")) return new GitHubError("access", 404);
  return new GitHubError("invalid", 422);
}

function reviewerLogins(logins) {
  if (!Array.isArray(logins) || !logins.length) throw new Error(t("Choose who should review."));
  const names = new Set();
  for (const value of logins) {
    const login = typeof value === "string" ? value.trim().replace(/^@/, "") : "";
    if (!LOGIN_RE.test(login)) throw new Error(t("Check the GitHub logins before requesting review; no requests were sent."));
    names.add(login.toLowerCase());
    if (names.size > MAX_REQUESTED_REVIEWERS) throw new Error(t("Choose at most {max} reviewers; no requests were sent.", { max: MAX_REQUESTED_REVIEWERS }));
  }
  return [...names];
}

function actionGuard(plugin) {
  const session = plugin.sessionKey(), login = plugin.githubLogin().toLowerCase();
  return (viewer = login) => {
    if (!login || session !== plugin.sessionKey() || login !== plugin.githubLogin().toLowerCase() || typeof viewer !== "string" || login !== viewer.toLowerCase()) {
      throw Object.assign(new Error(t("The GitHub connection changed. Check the account and try again.")), { code: "session-changed" });
    }
    return true;
  };
}

async function runAction(plugin, { project, number, action, logins = [], label = "", anchor = null, confirmed = false }) {
  if (!ONE_STEP_ACTIONS.includes(action)) throw new Error(t("Unknown action."));
  const repo = REPO_RE.exec(String(project?.repo || ""));
  if (!repo || !Number.isInteger(number) || number < 1) throw new GitHubError("invalid");
  const wanted = action === "request-review" ? reviewerLogins(logins) : [];
  const labelName = action === "add-label" || action === "remove-label" ? String(label || "").trim().slice(0, MAX_LABEL_LENGTH) : "";
  if ((action === "add-label" || action === "remove-label") && !labelName) throw new Error(t("Choose a label."));
  const check = actionGuard(plugin);
  const known = plugin.data.item({ repo: project.repo, number });
  if (!confirmed && !(await plugin.confirmGitHub({ anchor, label: actionLabel(action, known?.kind || null) }))) return false;
  check();
  const gh = await plugin.data.client();
  check();
  if (!gh) throw new Error(t("Connect GitHub first."));
  const lookup = await gh.graphql(lookupQuery({ logins: wanted, label: labelName }), {
    owner: repo[1],
    name: repo[2],
    number,
    ...(labelName ? { label: labelName } : {}),
    ...Object.fromEntries(wanted.map((l, i) => [`u${i}`, l])),
  });
  const target = lookup.data?.repository?.issueOrPullRequest;
  if (!target?.id) throw failureOf(lookup.errors);
  check(lookup.data?.viewer?.login || "");
  const isPull = target.__typename === "PullRequest";
  if ((action === "request-review" || action === "ready") && !isPull) throw new Error(t("Only a pull request can do this."));
  if (action === "ready" && !target.isDraft) return true;
  const vars = { id: target.id };
  if (action === "assign-me") vars.users = [lookup.data?.viewer?.id].filter(Boolean);
  if (action === "request-review") {
    vars.users = wanted.map((_, i) => lookup.data?.[`u${i}`]?.id);
    const missing = wanted.filter((_, i) => !vars.users[i]);
    if (missing.length) throw new Error(t("GitHub user not found: {names}; no review requests were sent.", { names: missing.join(", ") }));
    if (lookup.errors?.length) throw failureOf(lookup.errors);
  }
  if (labelName) {
    vars.labels = [lookup.data?.repository?.label?.id].filter(Boolean);
    if (!vars.labels.length) throw new Error(t("Label not found in this repository."));
  }
  if (vars.users && !vars.users.length) throw failureOf(lookup.errors);
  const key = action === "close" || action === "reopen" ? `${action}-${isPull ? "pull" : "issue"}` : action;
  const [field, inKey, extraDecl, extraArg] = MUT_SPECS[key];
  const answer = await gh.graphql(`mutation($id: ID!${extraDecl}) { ${field}(input: { ${inKey}: $id${extraArg} }) { clientMutationId } }`, vars);
  if (!answer.data?.[field] || answer.errors?.length) throw failureOf(answer.errors);
  plugin.data.invalidateItem?.(project.repo, number);
  plugin.afterOwnAction(project, number, isPull ? "pull" : "issue");
  return true;
}

async function mergePull(plugin, { project, number, method = "squash", revision, anchor = null, confirmed = false }) {
  const check = actionGuard(plugin), repo = project.repo;
  if (!confirmed && !(await plugin.confirmGitHub({ anchor, label: t("Merge pull request") }))) return false;
  check();
  await plugin.data.mergePull({ repo, number, method, revision });
  plugin.data.invalidateItem?.(repo, number);
  plugin.afterOwnAction(project, number, "pull");
  return true;
}

async function toggleReaction(plugin, { project, number, content, rest = "", reacted = false, nodeId = "" }) {
  const gh = await plugin.data.client();
  if (!gh) return false;
  if (nodeId && content && typeof gh.graphql === "function") {
    const op = reacted ? "removeReaction" : "addReaction";
    const ans = await gh.graphql(`mutation($id:ID!,$c:ReactionContent!){${op}(input:{subjectId:$id,content:$c}){reaction{content}}}`, { id: nodeId, c: content });
    if (!ans.data?.[op]) throw failureOf(ans.errors);
  } else if (rest && !reacted && typeof gh.addReaction === "function") {
    await gh.addReaction(project.repo, number, rest);
  } else {
    return false;
  }
  await plugin.data.loadExtras?.({ repo: project.repo, number });
  return true;
}

async function resolveThread(plugin, { project, number, threadId, resolved }) {
  const gh = await plugin.data.client();
  if (!gh || typeof gh.graphql !== "function" || !threadId) return false;
  const op = resolved ? "unresolveReviewThread" : "resolveReviewThread";
  const ans = await gh.graphql(`mutation($id: ID!) { ${op}(input: { threadId: $id }) { thread { isResolved } } }`, { id: threadId });
  if (!ans.data?.[op]) throw failureOf(ans.errors);
  await plugin.data.loadExtras?.({ repo: project.repo, number });
  return true;
}

module.exports = {
  ONE_STEP_ACTIONS, MAX_REQUESTED_REVIEWERS, MAX_LABEL_LENGTH,
  actionLabel, actionGuard, lookupQuery, runAction, mergePull, toggleReaction, resolveThread,
};
