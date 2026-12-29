import { detailModule, itemKind, items } from "./detail.ts";
import { documentModule, ensureFile, fileKey, registeredFiles, type FileKey } from "./document.ts";
import { waiting as waitingPoint } from "./inbox.ts";
import { counted, units, type Metric } from "./metrics.ts";
import {
  collection, command, contract, digest, each, event, files, flag, give, key, list, long, maybe, moment, one, operation, orNull, shape, text, way, whole, writes,
} from "../kernel/index.ts";
import type { Key, Language, Name, Of, Rec, Revision } from "../kernel/index.ts";

export type ReviewKey = Key<"review">;
export const reviewLimits = { path: 1_000, title: 300, reason: 4_000, note: 2_000, entries: 200, supersedes: 50, snapshot: 2_000_000, atOnce: 500 } as const;
const limits = reviewLimits;

const review = key("review", { zh: "审阅编号（review:…）", en: "Review key (review:…)" });
const versionDigest = text(64, { zh: "笔记全文的版本摘要", en: "Digest of the whole note text" });
const entryId = text(64), notePath = text(limits.path, { zh: "仓库内的笔记路径", en: "Vault-relative note path" });

export const reviewStates = {
  waiting: { zh: "待审阅", en: "Needs review" },
  "sent-back": { zh: "已退回", en: "Sent back" },
  revised: { zh: "已修改，待复审", en: "Revised, ready for re-review" },
  approved: { zh: "已通过", en: "Approved" },
  changed: { zh: "已通过，之后有修改", en: "Approved, changed since" },
} as const satisfies Record<string, Name>;
export type ReviewState = keyof typeof reviewStates;

export const reviewFileStates = {
  here: { zh: "在仓库中", en: "In the vault" }, "on-its-way": { zh: "同步中", en: "On its way" },
  deleted: { zh: "已删除", en: "Deleted" }, unknown: { zh: "未登记", en: "Unknown" },
} as const satisfies Record<string, Name>;
export type ReviewFileState = keyof typeof reviewFileStates;

const requestKind = one(["submit", "revise", "reopen"]), decisionKind = one(["approve", "send-back"]);

export const reviewRequest = shape({
  id: entryId, round: whole(1, 100_000), kind: requestKind, version: versionDigest,
  versionAt: whole(0, 10_000_000_000_000), note: text(limits.note), by: text(120), agent: orNull(text(120)), at: moment(),
});
export type ReviewRequest = Of<typeof reviewRequest>;

export const reviewDecision = shape({
  id: entryId, round: whole(1, 100_000), kind: decisionKind, version: versionDigest,
  versionAt: whole(0, 10_000_000_000_000), reason: text(limits.reason), by: text(120), at: moment(),
  supersedes: list(entryId, limits.supersedes),
});
export type ReviewDecision = Of<typeof reviewDecision>;

export const reviews = collection({
  id: "review.reviews", feature: "review.flow", name: { zh: "审阅记录", en: "Reviews" },
  key: { review }, shownAs: "file",
  fields: {
    file: maybe(fileKey),
    requests: each(reviewRequest, limits.entries, one => one.id, { zh: "发起、修改与重新打开记录", en: "Submit, revision and reopen steps" }),
    decisions: each(reviewDecision, limits.entries, one => one.id, { zh: "本人的通过与退回结论", en: "Personal approval and send-back decisions" }),
    snapshot: long(limits.snapshot, { zh: "通过时的整篇笔记原文", en: "Whole note text as it stood when approved" }),
    snapshotVersion: versionDigest,
  },
});
export type Review = Rec<typeof reviews>;

export const reviewFields = {
  title: { zh: "笔记", en: "Note" }, path: { zh: "路径", en: "Path" }, round: { zh: "轮次", en: "Round" }, reason: { zh: "理由", en: "Reason" },
} as const satisfies Record<string, Name>;

/** Exact version digest of a note's full text including properties and line endings. */
export const versionOf = (raw: string): string => digest(raw);

/** Canonical deterministic review key for a registered file key. */
export const reviewKeyOf = (file: FileKey): ReviewKey => `review:${file.slice(5)}` as ReviewKey;

/**
 * Total order over concurrent decisions: negative means `a` holds over `b`.
 * Higher round wins; within a round, the decision about the newer version holds; on the exact same
 * version, send-back stands over sign-off so an uninformed sign-off never hides a send-back.
 */
export function compareDecisions(a: ReviewDecision, b: ReviewDecision, currentVersion?: string | null): number {
  if (a.round !== b.round) return b.round - a.round;
  if (currentVersion) {
    const aNow = a.version === currentVersion ? 1 : 0, bNow = b.version === currentVersion ? 1 : 0;
    if (aNow !== bNow) return bNow - aNow;
  }
  if (a.versionAt !== b.versionAt) return b.versionAt - a.versionAt;
  if (a.version !== b.version) return a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.id.localeCompare(b.id);
  if (a.kind !== b.kind) return a.kind === "send-back" ? -1 : 1;
  return a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.id.localeCompare(b.id);
}

export interface ReviewEvaluation {
  readonly round: number; readonly state: ReviewState; readonly holding: ReviewDecision | null;
  readonly others: readonly ReviewDecision[]; readonly latestRequest: ReviewRequest | null;
  readonly approvedVersion: string | null; readonly reason: string; readonly note: string;
  readonly waiting: boolean; readonly since: string | null;
}

export function evaluateReview(row: Pick<Review, "requests" | "decisions">, currentVersion?: string | null): ReviewEvaluation {
  let round = 1;
  for (const one of row.requests) if (one.round > round) round = one.round;
  for (const one of row.decisions) if (one.round > round) round = one.round;
  const roundRequests = row.requests.filter(one => one.round === round)
    .toSorted((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1));
  const latestRequest = roundRequests[0] ?? null;
  const roundDecisions = row.decisions.filter(one => one.round === round);
  const superseded = new Set<string>();
  for (const one of roundDecisions) for (const old of one.supersedes) superseded.add(old);
  const active = roundDecisions.filter(one => !superseded.has(one.id)).toSorted((a, b) => compareDecisions(a, b, currentVersion));
  const holding = active[0] ?? null, others = active.slice(1);
  const state: ReviewState = !holding ? (latestRequest?.kind === "revise" ? "revised" : "waiting")
    : holding.kind === "send-back" ? "sent-back"
      : currentVersion && holding.version !== currentVersion ? "changed" : "approved";
  const approvedVersion = holding?.kind === "approve" ? holding.version : null;
  const waiting = state === "waiting" || state === "revised" || state === "changed";
  const since = waiting ? (state === "changed" ? holding?.at ?? latestRequest?.at ?? null : latestRequest?.at ?? holding?.at ?? null) : null;
  return { round, state, holding, others, latestRequest, approvedVersion, reason: holding?.reason ?? "", note: latestRequest?.note ?? "", waiting, since };
}

export const reviewRefusals = {
  "no-target": { zh: "请指明哪篇笔记或哪条审阅。", en: "Name a note path, file key or review key." },
  "no-note": { zh: "找不到这篇笔记。", en: "This note cannot be found." },
  "no-review": { zh: "这篇笔记还没有审阅记录。", en: "This note has no review yet." },
  "no-reason": { zh: "退回修改时请写明理由。", en: "Write a reason when sending a note back." },
  changed: { zh: "你查看之后这篇笔记又改过了，请先看修改内容再决定。", en: "This note changed since you looked at it. Check what changed before deciding." },
  "already-approved": { zh: "当前版本已经通过，无需重复发起；如需再次审阅请由本人重新打开。", en: "This version is already approved. Only a person can reopen an unchanged note." },
  "not-sent-back": { zh: "只有已退回的笔记才能标为已修改。", en: "Only a sent-back note can be marked as revised." },
  "not-approved": { zh: "只有已通过的笔记才能重新打开。", en: "Only an approved note can be reopened." },
  deleted: { zh: "这篇笔记已删除，无法继续审阅。", en: "This note has been deleted." },
  "on-its-way": { zh: "这篇笔记还在同步中，请稍后再试。", en: "This note is still syncing. Try again in a moment." },
  folder: { zh: "只能审阅笔记文件，不能审阅文件夹。", en: "Only notes can be reviewed, not folders." },
} as const satisfies Record<string, Name>;
const refuses = <const K extends keyof typeof reviewRefusals>(...codes: K[]) =>
  Object.fromEntries(codes.map(code => [code, reviewRefusals[code]])) as Pick<typeof reviewRefusals, K>;

const targetFields = { review: maybe(review), file: maybe(fileKey), path: maybe(notePath) };
const saysNote = (verb: Name) => (input: { readonly review?: ReviewKey; readonly file?: FileKey; readonly path?: string }, language: Language, nameOf: (key: string) => string): string => {
  const label = input.path ?? (input.file ? nameOf(input.file) : input.review ? nameOf(input.review) : "");
  return label ? `${verb[language]}${language === "zh" ? "：" : ": "}${label}` : verb[language];
};

const writtenReview = shape({ review, file: fileKey, round: whole(1, 100_000), state: one(reviewStates), version: versionDigest });
const decisionSummary = shape({
  id: entryId, round: whole(1, 100_000), kind: decisionKind, version: versionDigest,
  versionAt: whole(0, 10_000_000_000_000), reason: text(limits.reason), by: text(120), at: moment(),
});

export const reviewRow = shape({
  review, file: fileKey, path: orNull(notePath), title: text(limits.title), fileState: one(reviewFileStates),
  state: one(reviewStates), round: whole(1, 100_000), version: orNull(versionDigest), approvedVersion: orNull(versionDigest),
  reason: text(limits.reason), note: text(limits.note), waiting: flag(), since: orNull(moment()),
  others: list(decisionSummary, limits.entries), revision: text<Revision>(20_000),
});
export type ReviewRow = Of<typeof reviewRow>;

export const reviewCheckOutput = shape({
  exists: flag(), approved: flag(), review: orNull(review), file: orNull(fileKey), path: orNull(notePath),
  title: text(limits.title), fileState: one(reviewFileStates), state: orNull(one(reviewStates)), round: orNull(whole(1, 100_000)),
  currentVersion: orNull(versionDigest), approvedVersion: orNull(versionDigest), reason: text(limits.reason), note: text(limits.note),
  waiting: flag(), since: orNull(moment()), holding: orNull(decisionSummary), others: list(decisionSummary, limits.entries),
  approvedText: maybe(orNull(text(limits.snapshot))), currentText: maybe(orNull(text(limits.snapshot))), revision: orNull(text<Revision>(20_000)),
});
export type ReviewCheckOutput = Of<typeof reviewCheckOutput>;

export const approveReview = operation({
  id: "review.approve", feature: "review.approve", does: "write", agent: "never", uses: [files],
  name: { zh: "通过", en: "Approve" },
  what: { zh: "由本人通过当前版本的笔记，并记录该版本快照；之后正文若有修改会自动标出。只能由人操作。", en: "Approves the current version of a note and keeps its snapshot so later edits show up automatically. Only a person can do this." },
  input: shape({ ...targetFields, version: maybe(versionDigest), reason: maybe(text(limits.reason, { zh: "附注理由（可选）", en: "Optional note" })) }),
  output: writtenReview, writes: [writes(reviews, { create: true, fields: ["file", "decisions", "snapshot", "snapshotVersion"] })], with: [ensureFile],
  refuses: refuses("no-target", "no-note", "changed", "deleted", "on-its-way", "folder"),
  says: saysNote({ zh: "通过", en: "Approve" }), replaces: ["personal/orbit-personal/operation/review.approve"],
  example: { input: { path: "Notes/Plan.md" } },
});

export const checkReview = operation({
  id: "review.check", feature: "review.check", does: "read", agent: "may", uses: [files],
  name: { zh: "核验审阅状态", en: "Check review status" },
  what: { zh: "返回一篇笔记当前的审阅状态、轮次、理由、并发结论与版本核验结果，不依赖 Git。", en: "Returns the current review state, round, reason, any competing decision and version verification for a note, without Git." },
  input: shape({ ...targetFields, withText: maybe(flag({ zh: "同时返回通过时的快照与当前全文用于对比", en: "Include the approved snapshot and current text for comparison" })) }),
  output: reviewCheckOutput, refuses: refuses("no-target"), example: { input: { path: "Notes/Plan.md" } },
});

export const listReviews = operation({
  id: "review.list", feature: "review.list", does: "read", agent: "may", uses: [files],
  name: { zh: "查询审阅列表", en: "List reviews" },
  what: { zh: "列出正在审阅或已审阅的笔记，默认将等待处理的排在前面。", en: "Lists reviewed notes with their current state, round, reason and whether they wait for you, waiting ones first." },
  input: shape({
    states: maybe(list(one(reviewStates), 10)), waitingOnly: maybe(flag({ zh: "只列出等待你处理的笔记", en: "Only notes waiting for your action" })),
    search: maybe(text(200, { zh: "按路径、标题、理由或说明筛选", en: "Filter by path, title, reason or note" })),
    limit: maybe(whole(1, limits.atOnce)), after: maybe(review),
  }),
  output: shape({ reviews: list(reviewRow, limits.atOnce), more: orNull(review) }),
  replaces: ["team/orbit-identity/operation/review.list", "personal/orbit-personal/operation/review.list"],
  example: { input: { waitingOnly: true } },
});

export const openReview = operation({
  id: "review.open", feature: "review.copy-link", does: "read", agent: "may", uses: [files],
  name: { zh: "打开待审阅的笔记", en: "Open note for review" },
  what: { zh: "在新标签页中打开这篇待审阅的笔记；不打开私密或系统路径。", en: "Opens the reviewed note in its own tab without opening private or system paths." },
  input: shape({ path: notePath }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: refuses("no-note", "folder"),
  example: { input: { path: "Notes/Plan.md" }, output: { shown: "here" } },
});
export const reviewLink = way("link", openReview, { id: "review.link" });

export const reopenReview = operation({
  id: "review.reopen", feature: "review.reopen", does: "write", agent: "never", uses: [files],
  name: { zh: "重新打开审阅", en: "Reopen review" },
  what: { zh: "由本人将已通过的笔记重新放回待审阅，开启新一轮。", en: "Places an approved note back into review for a new round. Only a person can do this." },
  input: shape({ ...targetFields }), output: writtenReview, writes: [writes(reviews, { fields: ["requests"] })],
  refuses: refuses("no-target", "no-note", "no-review", "not-approved", "deleted", "on-its-way", "folder"),
  says: saysNote({ zh: "重新打开审阅", en: "Reopen review" }), example: { input: { path: "Notes/Plan.md" } },
});

export const reviseReview = operation({
  id: "review.revise", feature: "review.revised", does: "write", agent: "may", uses: [files],
  name: { zh: "标为已修改", en: "Mark revised" },
  what: { zh: "作者或 Agent 在按退回理由改完笔记后，标记已修改并进入下一轮等待复审。", en: "Marks a sent-back note as revised after edits so the next round waits for re-review." },
  input: shape({ ...targetFields, note: maybe(text(limits.note, { zh: "说明改了什么（可选）", en: "Optional summary of what changed" })) }),
  output: writtenReview, writes: [writes(reviews, { fields: ["requests"] })],
  refuses: refuses("no-target", "no-note", "no-review", "not-sent-back", "deleted", "on-its-way", "folder"),
  says: saysNote({ zh: "标为已修改", en: "Mark revised" }),
  replaces: ["team/orbit-identity/operation/review.revised", "personal/orbit-personal/operation/review.revised"],
  example: { input: { path: "Notes/Plan.md", note: "Added the missing table" } },
});

export const sendBackReview = operation({
  id: "review.send-back", feature: "review.changes", does: "write", agent: "never", uses: [files],
  name: { zh: "退回修改", en: "Send back" },
  what: { zh: "由本人退回当前版本的笔记并写明理由，以便继续修改。只能由人操作。", en: "Sends the current version of a note back with a reason so it can be revised. Only a person can do this." },
  input: shape({ ...targetFields, version: maybe(versionDigest), reason: text(limits.reason, { zh: "退回修改的理由", en: "Why this note needs changes" }) }),
  output: writtenReview, writes: [writes(reviews, { create: true, fields: ["file", "decisions"] })], with: [ensureFile],
  refuses: refuses("no-target", "no-note", "no-reason", "changed", "deleted", "on-its-way", "folder"),
  says: saysNote({ zh: "退回修改", en: "Send back" }), replaces: ["personal/orbit-personal/operation/review.changes"],
  example: { input: { path: "Notes/Plan.md", reason: "Clarify section 2" } },
});

export const submitReview = operation({
  id: "review.submit", feature: "review.request", does: "write", agent: "may", uses: [files],
  name: { zh: "提交审阅", en: "Submit for review" },
  what: { zh: "将一篇笔记提交审阅；Agent 修改笔记后调用它，让你在页首和列表中看到待审阅状态。", en: "Submits a note for review so it waits for you at the top of the page and in review lists." },
  input: shape({ ...targetFields, note: maybe(text(limits.note, { zh: "修改说明（可选）", en: "Optional note on what changed" })) }),
  output: writtenReview, writes: [writes(reviews, { create: true, fields: ["file", "requests"] })], with: [ensureFile],
  refuses: refuses("no-target", "no-note", "already-approved", "deleted", "on-its-way", "folder"),
  says: saysNote({ zh: "提交审阅", en: "Submit for review" }),
  replaces: ["team/orbit-identity/operation/review.request", "personal/orbit-personal/operation/review.request"],
  example: { input: { path: "Notes/Plan.md", note: "Drafted the rollout section" } },
});

const of = { of: reviews } as const;
export const reviewChanged = event({
  id: "review.changed", feature: "review.flow", name: { zh: "审阅状态已更新", en: "Review updated" },
  ...of, is: "changed", fields: ["requests", "decisions"], replaces: ["team/orbit-identity/event/orbit-reviews:changed"],
});
export const reviewCreated = event({ id: "review.created", feature: "review.request", name: { zh: "新建审阅", en: "Review started" }, ...of, is: "created" });

const on = itemKind("review");
export const reviewItem = on.item({
  name: { zh: "审阅", en: "Review" }, icon: "file-check",
  fields: {
    title: on.field(text(limits.title), { name: reviewFields.title, in: "title" }),
    path: on.field(notePath, { name: reviewFields.path, in: "facts" }),
    round: on.field(whole(1, 100_000), { name: reviewFields.round, in: "facts" }),
    reason: on.field(text(limits.reason), { name: reviewFields.reason, in: "facts", shown: "set" }),
  },
  sentences: [{ words: { zh: "{state}。", en: "{state}." } }],
  parts: {
    actions: on.part({ name: { zh: "处理与对比", en: "Actions and changes" }, place: "main", order: 100, as: "own" }),
    history: on.part({ name: { zh: "历史", en: "History" }, place: "main", order: 200, as: "rows", empty: { zh: "还没有记录", en: "No steps yet" } }),
  },
});

const metrics: readonly Metric[] = [
  { id: "review.requested", name: { zh: "提交审阅", en: "Review requests" }, unit: units.reviews, how: { zh: "提交审阅的次数，修改后再次提交的也算。", en: "How often a note was submitted for review, also again after changes." } },
  { id: "review.approved", name: { zh: "审阅通过", en: "Approved" }, unit: units.reviews, how: { zh: "通过的审阅，算在通过的那一天。被后来的结论取代的不算。", en: "Reviews that ended with Approve, on that day. One that a later verdict replaced doesn’t count." } },
  { id: "review.sent-back", name: { zh: "退回修改", en: "Sent back" }, unit: units.reviews, how: { zh: "附理由退回的审阅，算在退回的那一天。被后来的结论取代的不算。", en: "Reviews that ended with Send back, on that day. One that a later verdict replaced doesn’t count." } },
  { id: "review.waiting", name: { zh: "待审阅的笔记", en: "Waiting for review" }, unit: units.notes, now: true, how: { zh: "现在等待审阅的笔记，包括修改后等待复审的。", en: "Notes that wait for a review now, also those that wait for another one after changes." } },
];

export const reviewModule = contract({
  id: "review", name: { zh: "审阅", en: "Reviews" },
  what: { zh: "跟踪 Agent 或你修改后的笔记审阅状态，按版本通过、退回修改并自动发现通过后的变动。", en: "Tracks review rounds on a note by its lasting file key, approves one version snapshot, sends back with a reason, and flags later edits without Git." },
  when: { workspace: "solo" }, needs: [detailModule, documentModule], uses: [files], collections: [reviews], reads: [registeredFiles],
  operations: { approveReview, checkReview, listReviews, openReview, reopenReview, reviseReview, sendBackReview, submitReview },
  events: [reviewChanged, reviewCreated],
  gives: [
    command(approveReview, { needs: "note", icon: "check-circle" }),
    give(counted, { id: "review.counted", feature: "metrics.personal-reviews", data: { metrics } }),
    give(items, { id: "review.item", feature: "detail.item", data: reviewItem }),
    reviewLink,
    command(reopenReview, { needs: "note", icon: "rotate-ccw" }),
    command(submitReview, { needs: "note", icon: "file-check" }),
    way("menu", submitReview, { at: "file", group: "change", icon: "file-check" }),
    give(waitingPoint, { id: "review.waiting", feature: "inbox.review-actions", data: {} }),
  ],
  labels: { ...reviewFields, ...reviewStates },
  skill: {
    zh: "修改完笔记请用户审阅时调用 review.submit；若被退回，用 review.check 读取退回理由，修改后再调用 review.revise。用 review.list 查看所有审阅状态。绝不替用户调用 review.approve、review.send-back 或 review.reopen。",
    en: "After editing a note for the user to check, call review.submit. If it is sent back, read the reason with review.check, edit the note, and call review.revise. Use review.list to inspect open reviews. Never attempt review.approve, review.send-back or review.reopen.",
  },
});
