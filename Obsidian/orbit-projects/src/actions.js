"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { GitHubError } = require("./github");

const ONE_STEP_ACTIONS = Object.freeze(["assign-me", "request-review", "ready", "close", "reopen", "add-label", "remove-label"]);
const MAX_REQUESTED_REVIEWERS = 15;
const MAX_LABEL_LENGTH = 50;
const LOGIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO_PATTERN = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;

const ACTION_LABELS = Object.freeze({
  "assign-me": () => t("Assign to me"),
  "request-review": () => t("Request review"),
  ready: () => t("Mark ready for review"),
  close: kind => (kind === "pull" ? t("Close pull request") : t("Close issue")),
  reopen: kind => (kind === "pull" ? t("Reopen pull request") : t("Reopen issue")),
  "add-label": () => t("Add label"),
  "remove-label": () => t("Remove label"),
});

const MUTATIONS = Object.freeze({
  "assign-me": { field: "addAssigneesToAssignable", text: "mutation($id: ID!, $users: [ID!]!) { addAssigneesToAssignable(input: { assignableId: $id, assigneeIds: $users }) { clientMutationId } }" },
  "request-review": { field: "requestReviews", text: "mutation($id: ID!, $users: [ID!]!) { requestReviews(input: { pullRequestId: $id, userIds: $users, union: true }) { clientMutationId } }" },
  ready: { field: "markPullRequestReadyForReview", text: "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }" },
  "close-issue": { field: "closeIssue", text: "mutation($id: ID!) { closeIssue(input: { issueId: $id }) { clientMutationId } }" },
  "close-pull": { field: "closePullRequest", text: "mutation($id: ID!) { closePullRequest(input: { pullRequestId: $id }) { clientMutationId } }" },
  "reopen-issue": { field: "reopenIssue", text: "mutation($id: ID!) { reopenIssue(input: { issueId: $id }) { clientMutationId } }" },
  "reopen-pull": { field: "reopenPullRequest", text: "mutation($id: ID!) { reopenPullRequest(input: { pullRequestId: $id }) { clientMutationId } }" },
  "add-label": { field: "addLabelsToLabelable", text: "mutation($id: ID!, $labels: [ID!]!) { addLabelsToLabelable(input: { labelableId: $id, labelIds: $labels }) { clientMutationId } }" },
  "remove-label": { field: "removeLabelsFromLabelable", text: "mutation($id: ID!, $labels: [ID!]!) { removeLabelsFromLabelable(input: { labelableId: $id, labelIds: $labels }) { clientMutationId } }" },
});

function actionLabel(action, kind = null) {
  return ACTION_LABELS[action]?.(kind) || action;
}

function lookupQuery({ logins, label }) {
  const variables = ["$owner: String!", "$name: String!", "$number: Int!", ...(label ? ["$label: String!"] : []), ...logins.map((_, index) => `$u${index}: String!`)];
  const users = logins.map((_, index) => ` u${index}: user(login: $u${index}) { id }`).join("");
  const labelField = label ? " label(name: $label) { id }" : "";
  return `query(${variables.join(", ")}) { viewer { id login } repository(owner: $owner, name: $name) { issueOrPullRequest(number: $number) { __typename ... on Issue { id state } ... on PullRequest { id state isDraft } }${labelField} }${users} }`;
}

function failureOf(errors) {
  const types = (errors || []).map(error => String(error?.type || "").toUpperCase());
  if (types.includes("FORBIDDEN")) return new GitHubError("permissions", 403);
  if (types.includes("NOT_FOUND")) return new GitHubError("access", 404);
  return new GitHubError("invalid", 422);
}

function mutationKeyOf(action, typename) {
  if (action === "close" || action === "reopen") return `${action}-${typename === "PullRequest" ? "pull" : "issue"}`;
  return action;
}

function checkRequest({ project, number, action, logins, label }) {
  if (!ONE_STEP_ACTIONS.includes(action)) throw new Error(t("Unknown action."));
  const repo = REPO_PATTERN.exec(String(project?.repo || ""));
  if (!repo || !Number.isInteger(number) || number < 1) throw new GitHubError("invalid");
  const wanted = action === "request-review" ? [...new Set((Array.isArray(logins) ? logins : []).map(String).filter(login => LOGIN_PATTERN.test(login)))].slice(0, MAX_REQUESTED_REVIEWERS) : [];
  if (action === "request-review" && !wanted.length) throw new Error(t("Choose who should review."));
  const labelName = action === "add-label" || action === "remove-label" ? String(label || "").trim().slice(0, MAX_LABEL_LENGTH) : "";
  if ((action === "add-label" || action === "remove-label") && !labelName) throw new Error(t("Choose a label."));
  return { owner: repo[1], name: repo[2], logins: wanted, label: labelName };
}

async function runAction(plugin, { project, number, action, logins = [], label = "", anchor = null }) {
  const request = checkRequest({ project, number, action, logins, label });
  const known = plugin.data.item({ repo: project.repo, number });
  if (!(await plugin.confirmGitHub({ anchor, label: actionLabel(action, known?.kind || null) }))) return false;
  const gh = await plugin.data.client();
  if (!gh) throw new Error(t("Connect GitHub first."));
  const lookup = await gh.graphql(lookupQuery(request), {
    owner: request.owner, name: request.name, number,
    ...(request.label ? { label: request.label } : {}),
    ...Object.fromEntries(request.logins.map((login, index) => [`u${index}`, login])),
  });
  const target = lookup.data?.repository?.issueOrPullRequest;
  if (!target?.id) throw failureOf(lookup.errors);
  const isPull = target.__typename === "PullRequest";
  if ((action === "request-review" || action === "ready") && !isPull) throw new Error(t("Only a pull request can do this."));
  if (action === "ready" && !target.isDraft) return true;
  const variables = { id: target.id };
  if (action === "assign-me") variables.users = [lookup.data?.viewer?.id].filter(Boolean);
  if (action === "request-review") variables.users = request.logins.map((_, index) => lookup.data?.[`u${index}`]?.id).filter(Boolean);
  if (request.label) variables.labels = [lookup.data?.repository?.label?.id].filter(Boolean);
  if ((variables.users && !variables.users.length) || (variables.labels && !variables.labels.length)) throw failureOf(lookup.errors.length ? lookup.errors : [{ type: "NOT_FOUND" }]);
  const mutation = MUTATIONS[mutationKeyOf(action, target.__typename)];
  const answer = await gh.graphql(mutation.text, variables);
  if (!answer.data?.[mutation.field]) throw failureOf(answer.errors);
  plugin.afterOwnAction(project, number, isPull ? "pull" : "issue");
  return true;
}

module.exports = { ONE_STEP_ACTIONS, MAX_REQUESTED_REVIEWERS, MAX_LABEL_LENGTH, actionLabel, lookupQuery, runAction };
