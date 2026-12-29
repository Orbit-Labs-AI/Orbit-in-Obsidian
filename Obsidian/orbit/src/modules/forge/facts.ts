import { facts, reactions, type Facts, type Reaction } from "../../contracts/forge-act.ts";
import type { Reply } from "./once.ts";
import type { Item, Problem } from "../../contracts/forge.ts";
import { Failure } from "./line.ts";

type RecordOf = Record<string, unknown>;
type Pull = NonNullable<Facts["pull"]>;
const emojis: Record<string, Reaction> = {
  THUMBS_UP: "+1", THUMBS_DOWN: "-1", LAUGH: "laugh", HOORAY: "hooray",
  CONFUSED: "confused", HEART: "heart", ROCKET: "rocket", EYES: "eyes",
};
export const query = `query($ids:[ID!]!) {
  nodes(ids:$ids) { id ... on PullRequest {
    commits(last:1) { nodes { commit { statusCheckRollup { state } } } }
    isDraft headRefOid headRefName isCrossRepository baseRefName mergeable mergeStateStatus
    reviewDecision additions deletions changedFiles
    reviewRequests(first:100) { totalCount nodes { requestedReviewer {
      ... on User { login } ... on Team { slug } ... on Mannequin { login }
    } } }
    latestReviews(first:100) { totalCount nodes { state author { login } } }
    reactionGroups { content viewerHasReacted reactors { totalCount } }
  } }
}`;

export const fields = (raw: unknown): RecordOf =>
  raw !== null && typeof raw === "object" ? raw as RecordOf : {};

export const isObj = (raw: unknown): raw is RecordOf =>
  raw !== null && typeof raw === "object" && !Array.isArray(raw);

export const object = (raw: unknown): RecordOf => {
  if (!isObj(raw)) throw new Failure();
  return raw;
};

export const textOf = (value: unknown): string => typeof value === "string" ? value : "";

export const encodeRef = (ref: string) => ref.split("/").map(encodeURIComponent).join("/");

export function repositoryAccess(info: RecordOf) {
  const perms = fields(info.permissions);
  const writes = perms.push === true || perms.maintain === true || perms.admin === true;
  return { writes, branch: textOf(info.default_branch).slice(0, 255) || null };
}

export const positiveInt = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : 0;

export const sameLogin = (a: unknown, b: string): boolean => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

export const toProblem = (reply: Reply): { readonly problem: Problem; readonly until?: number } => {
  if (reply.is !== "refused") return { problem: "failed" };
  const { why, until } = reply;
  const problem = why === "account" ? "signed-out" :
    why === "offline" || why === "limited" || why === "denied" || why === "missing" || why === "gone" ? why : "failed";
  return { problem, ...(until ? { until } : {}) };
};

export const string = (raw: unknown, max = 65536): string => {
  if (typeof raw !== "string" || raw.length > max) throw new Failure();
  return raw;
};

const entries = (raw: unknown) => {
  if (!Array.isArray(raw)) throw new Failure();
  return raw.map(object);
};
const people = (raw: unknown) => {
  const { nodes, totalCount } = object(raw);
  const rows = entries(nodes);
  if (rows.length !== totalCount) throw new Failure();
  return rows;
};
const involves = (viewer: string, names: string[]) => !!viewer && names.some(name => sameLogin(name, viewer));

export function basic(raw: RecordOf, author: string, viewer: string): Facts {
  const assignees = entries(raw.assignees).map(person => string(person.login, 100));
  const labels = entries(raw.labels).map(label => {
    if (!/^[0-9a-f]{6}$/i.test(string(label.color, 6))) throw new Failure();
    return { name: label.name, color: label.color };
  });
  const counts = object(raw.reactions);
  const present = (Object.keys(reactions) as Reaction[]).flatMap(reaction => {
    const count = counts[reaction];
    return typeof count === "number" && count > 0 ? [{ reaction, count }] : [];
  });
  if (present.reduce((sum, entry) => sum + entry.count, 0) !== counts.total_count || !Number.isFinite(Date.parse(string(raw.created_at, 40)))) throw new Failure();
  return facts.check({ created: raw.created_at, locked: raw.locked, mine: involves(viewer, [author, ...assignees]), assignees, labels, reactions: present }, "item.facts");
}

function mergeState(raw: RecordOf): Pull["merges"] {
  if (raw.mergeable === "CONFLICTING" || raw.mergeStateStatus === "DIRTY") return "conflicts";
  switch (raw.mergeStateStatus) {
    case "CLEAN": return raw.mergeable === "MERGEABLE" ? "clean" : "unknown";
    case "BEHIND": return "behind";
    case "BLOCKED": case "UNSTABLE": case "DRAFT": return "blocked";
    default: return "unknown";
  }
}
function decision(value: unknown, waiting: boolean): Pull["decision"] {
  switch (value) {
    case "APPROVED": return "approved";
    case "CHANGES_REQUESTED": return "changes";
    case "REVIEW_REQUIRED": return "waiting";
    case null: return waiting ? "waiting" : "none";
    default: return "unknown";
  }
}

export function more(base: Facts, node: unknown, viewer: string): Facts {
  const raw = object(node);
  const asked = people(raw.reviewRequests).map(row => {
    const person = object(row.requestedReviewer);
    return string(person.login ?? person.slug, 100);
  });
  const reviews = people(raw.latestReviews).flatMap(review => {
    const login = string(object(review.author).login, 100);
    switch (review.state) {
      case "APPROVED": return [{ login, verdict: "approved" }];
      case "CHANGES_REQUESTED": return [{ login, verdict: "changes" }];
      case "COMMENTED": return [{ login, verdict: "commented" }];
      case "PENDING": case "DISMISSED": return [];
      default: throw new Failure();
    }
  });
  const reactions = entries(raw.reactionGroups).flatMap(group => {
    const reaction = emojis[string(group.content, 32)], count = object(group.reactors).totalCount;
    if (!reaction || typeof group.viewerHasReacted !== "boolean") throw new Failure();
    return count === 0 ? [] : [{ reaction, count, mine: group.viewerHasReacted }];
  });
  return facts.check({
    ...base, mine: base.mine || involves(viewer, [...asked, ...reviews.map(review => review.login)]), reactions,
    pull: {
      draft: raw.isDraft, head: raw.headRefOid, branch: raw.headRefName, fork: raw.isCrossRepository, base: raw.baseRefName,
      merges: mergeState(raw), decision: decision(raw.reviewDecision, asked.length > 0), asked, reviews,
      added: raw.additions, removed: raw.deletions, files: raw.changedFiles,
    },
  }, "item.facts");
}

export function checks(node: unknown, id: string): Item["checks"] {
  const result = object(node);
  const commits = object(result.commits).nodes;
  if (result.id !== id || !Array.isArray(commits) || commits.length !== 1) throw new Failure();
  const rollup = object(object(commits[0]).commit).statusCheckRollup;
  if (rollup === null) return "none";
  switch (object(rollup).state) {
    case "SUCCESS": return "success";
    case "ERROR": case "FAILURE": return "failure";
    case "EXPECTED": case "PENDING": return "pending";
    default: throw new Failure();
  }
}
