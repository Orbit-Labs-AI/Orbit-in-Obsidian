import { itemSources } from "./search.ts";
import { followers, followWords } from "./compose-follow.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import {
  byPerson, collection, command, contract, dialog, digest, each, either, event, flag, give, key, list, maybe, moment, named, one, operation, orNull, point, setting, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import { sightRule } from "./access.ts";
import { itemRules, longest, names, namesFit, said, sourceOf, wording, type Said } from "./comment-items.ts";
import { messages, replyWaits, seesMessage, waitOf, type MessageKey } from "./message-records.ts";
import { beside, tasks } from "./task.ts";
import type { Draw, Gesture, Json, Key, Look, Name, Of, Rec, Stamp, Stay, Stop } from "../kernel/index.ts";
import { createAnchor, followAnchor, notSelected, passageReport, passages, seen, selection as passage, type AnchorKey, type Shown } from "./anchor.ts";
import { mentionLinks } from "./mention-links.ts";
import { registeredFiles, type FileKey } from "./document.ts";
import { draftPlaces, drafts, noteMarks } from "./editor.ts";
import { eraseDependents } from "./erase.ts";
import { versionMarks } from "./history.ts";
import { waiting } from "./inbox.ts";
import { reference } from "./reference.ts";
import { parts } from "./detail.ts";
import { counted, units, type Metric } from "./metrics.ts";

export type ThreadKey = Key<"thread">;
export type CommentKey = Key<"comment">;
export type SelectionKey = Key<"selection">;

export { longest, namesFit, said, sourceOf, type Said };
export const mostPassages = 20;

export const commentOf = (sending: string): CommentKey => sourceOf("comment", sending);

export const threadOf = (first: CommentKey): ThreadKey => `thread:${digest(first)}`;

export const oldKey = (id: string): CommentKey => `comment:${digest(id)}`;
export const oldAnchor = (id: string): Key<"anchor"> => `anchor:${digest(threadOf(oldKey(id)))}`;

export const draftOf = (
  person: string,
  at: { readonly new: SelectionKey } | { readonly on: string } | { readonly reply: string } | { readonly edit: string },
): readonly ["comment", string, string, string] => {
  const [kind, id] = Object.entries(at)[0]!;
  return ["comment", person, kind, id];
};

export const deleteSays: Name = {
  zh: "所有设备上都会隐藏，文字仍保留在记录中。",
  en: "Hidden on all devices. The words stay in the log.",
};

const coverage = named(list(key("comment"), Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);

export const threads = collection({
  id: "comment.threads",
  feature: "comment.write",
  oldRights: {},
  oldStates: ["resolved"],
  name: { zh: "讨论", en: "Threads" },
  key: { thread: key("thread") },
  fields: {
    on: text<Key>(400),
    anchors: each(key("anchor"), mostPassages),
    resolved: maybe(flag()),
    last: maybe(key("comment")),
    covered: coverage,
  },
  countsFor: { resolved: ["last"], covered: [] },
  quiet: ["last", "covered"],
  replaces: [
    "team/orbit-identity/record/Collaboration/log/events/<uuid>.json",
    "personal/orbit-personal/record/Orbit/data/comments/<YYYY-MM>/<uuid>.json",
  ],
});

export const comments = collection({
  id: "comment.comments",
  feature: "comment.reply",
  oldRights: {},
  name: { zh: "评论", en: "Comments" },
  key: { comment: key("comment") },
  fields: {
    thread: maybe(key("thread")),
    after: maybe(key("comment")),
    about: maybe(key("anchor")),
    message: maybe(key("message")),
    said,
    reactions: byPerson(one(["like", "dislike"])),
  },
  countsFor: { said: [], reactions: ["said"] },
  oldStates: ["reactions"],
});

export type Thread = Rec<typeof threads>;
export type Comment = Rec<typeof comments>;

const compareStamp = (a: Stamp, b: Stamp): number =>
  a.n - b.n || (a.act < b.act ? -1 : a.act > b.act ? 1 : 0);

export const orderByMade = (a: Comment, b: Comment): number =>
  compareStamp(a.$.made, b.$.made) || (a.comment < b.comment ? -1 : a.comment > b.comment ? 1 : 0);

export type CommentRead = Pick<Look, "get" | "all" | "deletedOf" | "wrote">;

/** For several threads: one pass over the records, then each thread from what was found. */
export function readThreads(look: CommentRead): (id: ThreadKey) => ReturnType<typeof projectThread> {
  const live = Map.groupBy(look.all(comments), one => one.thread), gone = Map.groupBy(look.deletedOf(comments), one => one.thread);
  return id => projectThread(look, look.get(threads, id), live.get(id) ?? [], gone.get(id) ?? []);
}
/** For one thread. In a loop it would go through all comments again each time. */
export const readThread = (look: CommentRead, id: ThreadKey) => readThreads(look)(id);

export function hiddenBy(row: Thread, live: Iterable<Comment>): boolean {
  const lists = Object.values(row.covered);
  if (!lists.length) return false;
  const covered = new Set(lists.flat());
  if (!covered.size) return false;
  for (const one of live) if (one.thread === row.thread && !covered.has(one.comment)) return false;
  return true;
}

export function projectThread(look: Pick<Look, "wrote">, row: Thread | undefined, visible: Comment[], deleted: Comment[] = []) {
  visible.sort(orderByMade);
  deleted.sort(orderByMade);
  const hidden = row && hiddenBy(row, visible);
  const last = visible.at(-1)?.comment ?? null;
  const deletion = row && !hidden
    ? Object.entries(row.covered).filter(([, ids]) => ids.length).map(([device]) => look.wrote(threads, row.thread, "covered", device))
      .filter((one): one is Stamp => !!one).sort(compareStamp).at(-1)
    : null;
  return {
    thread: row && !hidden ? { ...row, last } : undefined,
    deletedThread: hidden ? row : undefined,
    deletedBeforeReply: deletion ?? null,
    visible, deleted, last,
  };
}

type CommentLookup = Pick<Look, "get" | "all">;

export function visibleThread(look: CommentLookup, id: ThreadKey): Thread | undefined {
  const row = look.get(threads, id);
  return row && Object.keys(row.covered).length && hiddenBy(row, look.all(comments)) ? undefined : row;
}

export function visibleComment(look: CommentLookup, id: CommentKey): Comment | undefined {
  const row = look.get(comments, id);
  return row?.thread && !visibleThread(look, row.thread) ? undefined : row;
}

const threadKey = key("thread", { zh: "哪段讨论", en: "Which thread" });
const commentKey = key("comment", { zh: "哪条评论", en: "Which comment" });
const itsKey = maybe(key("comment", {
  zh: "新评论的编号：sourceOf(\"comment\", 发送的键或 <请求>/reply)；不写则自动生成",
  en: "The key that it gets: sourceOf(\"comment\", the key of the sending, or <request>/reply); made up without it",
}));
const words = { text: wording, names: maybe(names) };
const start = (value: string): string => {
  const chars = Array.from(value);
  return chars.length > 80 ? chars.slice(0, 79).join("") + "…" : value;
};

export const discussionPrivacy = (path?: string) => ({
  zh: `Orbit 无法确认${path ? `“${path}”` : "这篇笔记"}的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。`,
  en: `Orbit can’t confirm who can see this discussion on ${path ? `“${path}”` : "this note"}. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device.`,
});

export const itemRefusals = {
  missing: { zh: "找不到这个条目。", en: "Item not found." },
  deleted: { zh: "这个条目已删除，只能查看已有讨论。", en: "This item was deleted. You can still read the discussion." },
  closed: { zh: "这个条目的讨论只能查看。", en: "Discussions on this item are read-only." },
} as const;

export const commentRefusals = {
  empty: { zh: "还没有写内容", en: "Nothing is written yet" },
  taken: { zh: "这个编号下已有另一条评论，这次没有写入；你的文字还在", en: "Another comment stands under this key. Nothing was written, and your words are still here" },
  "no-passage": { zh: "所选的原文已不在这台设备上，请重新选择", en: "The passage that was chosen isn’t on this device any more; choose it again" },
  ...notSelected,
  "other-note": { zh: "一段讨论里的原文都要在同一篇笔记里", en: "All passages of a thread stand in one note" },
  "other-passage": { zh: "这段讨论没有指向这处原文", en: "This thread doesn’t point at that passage" },
  "too-many": { zh: "一段讨论最多指向 20 处原文", en: "A thread points at 20 passages at most" },
  private: discussionPrivacy(),
  privatePassage: { zh: "私密笔记暂不支持标注原文。可以改为评论整篇笔记。", en: "Passages are not available on private notes yet. You can comment on the whole note." },
  "other-thread": { zh: "这条评论不在这段讨论里", en: "That comment isn’t in this thread" },
  "not-yours": { zh: "只有写评论的人或其 Agent 的主人可以删除或恢复", en: "Only the author or the owner of the agent that wrote it can delete or restore this" },
  "old-record": { zh: "旧版本的评论记录目前还不能删除或恢复", en: "Comments from older Orbit versions cannot be deleted or restored yet" },
  "unknown-author": { zh: "作者不明的评论目前还不能删除或恢复", en: "Comments without a known author cannot be deleted or restored yet" },
  "not-deleted": { zh: "这条评论没有被删除", en: "This comment is not deleted" },
  "thread-not-deleted": { zh: "这段讨论没有被删除", en: "This thread is not deleted" },
} as const satisfies Record<string, Name>;

const deleteRefuses = {
  ...itemRefusals,
  private: commentRefusals.private,
  "not-yours": commentRefusals["not-yours"],
  "old-record": commentRefusals["old-record"],
  "unknown-author": commentRefusals["unknown-author"],
} as const;

const chosen = [
  shape(
    { passages: list(passage, mostPassages) },
    { zh: "同一篇笔记里的一处或几处原文，位置和版本来自 docmodel.get", en: "One or several passages of one note, with place and version from docmodel.get" },
  ),
  shape({ selection: key("selection") }, { zh: "窗口中选好的原文", en: "What was chosen in the window" }),
] as const;
const notChosen = {
  ...itemRefusals,
  "no-passage": commentRefusals["no-passage"],
  stale: commentRefusals.stale,
  unproven: commentRefusals.unproven,
  "other-note": commentRefusals["other-note"],
  "too-many": commentRefusals["too-many"],
  private: commentRefusals.private,
} as const;

export const createComment = operation({
  id: "comment.create",
  feature: "comment.write",
  does: "write",
  agent: "may",
  name: { zh: "写评论", en: "Write a comment" },
  what: { zh: "对一处或几处原文、整篇笔记或一个条目开始一段讨论。", en: "Starts a thread on one or several passages of a note, on a whole note or on an item." },
  input: shape({
    on: either(
      shape({ item: text<Key>(400, { zh: "整篇笔记或条目，例如 file:… 或 task:…", en: "The whole note or an item, such as file:… or task:…" }) }),
      ...chosen,
    ),
    ...words,
    comment: itsKey,
  }),
  output: shape({ thread: threadKey, comment: commentKey }),
  writes: [writes(threads, { create: true }), writes(comments, { create: true })],
  with: [createAnchor],
  refuses: { empty: commentRefusals.empty, taken: commentRefusals.taken, ...notChosen },
  says: ({ text: body }, language) => language === "zh" ? `评论：“${start(body)}”` : `Comment: "${start(body)}"`,
  saysField: "text",
  replaces: [
    "team/orbit-identity/operation/comment.add",
    "team/orbit-identity/operation/comment.post",
    "personal/orbit-personal/operation/comment.add",
    "personal/orbit-personal/operation/comment.post",
  ],
  example: { input: { on: { item: "file:k7m2q9xd4p" }, text: "Check the fee table before Friday." } },
});

export const replyTo = operation({
  id: "comment.reply",
  feature: "comment.reply",
  does: "write",
  agent: "may",
  name: { zh: "回复", en: "Reply" },
  what: {
    zh: "在讨论中作答；已解决的讨论会重新打开。要避免漏看新回复，把 comment.get 给出的 revision 作为 expect 传入。",
    en: "Answers in a thread; a resolved one is open again. To answer nothing that you haven’t read, give the revision of comment.get back as `expect`.",
  },
  input: shape({
    thread: threadKey,
    after: maybe(key("comment", { zh: "回复哪一条；不写则接在讨论后面", en: "Which comment it answers; without it, the thread" })),
    about: maybe(key("anchor", { zh: "说的是讨论中的哪处原文；不写则是整段讨论", en: "Which passage of the thread it speaks of; without it, the thread" })),
    ...words,
    comment: itsKey,
  }),
  output: shape({ comment: commentKey }),
  writes: [writes(comments, { create: true }), writes(threads, { fields: ["last", "resolved"], only: { resolved: [null] } })],
  refuses: { ...itemRefusals, empty: commentRefusals.empty, taken: commentRefusals.taken, private: commentRefusals.private, "other-thread": commentRefusals["other-thread"], "other-passage": commentRefusals["other-passage"] },
  says: ({ text: body }, language) => language === "zh" ? `回复：“${start(body)}”` : `Reply: "${start(body)}"`,
  saysField: "text",
  replaces: ["team/orbit-identity/operation/comment.reply", "personal/orbit-personal/operation/comment.reply"],
  example: { input: { thread: "thread:k7m2q9xd4p", text: "Confirmed against the latest sheet." } },
});

export const addPassage = operation({
  id: "comment.add-passage",
  feature: "comment.write",
  does: "write",
  agent: "may",
  name: { zh: "补充原文", en: "Add a passage" },
  what: { zh: "让讨论再指向同一篇笔记里的一处或几处原文；已有的原文不变。", en: "Lets a thread point at one or several more passages of the same note; those it has stay as they are." },
  input: shape({ thread: threadKey, on: either(...chosen) }),
  output: shape({ anchors: list(key("anchor"), mostPassages) }),
  writes: [writes(threads, { fields: ["anchors"] })],
  with: [createAnchor],
  refuses: notChosen,
  says: (_, language) => language === "zh" ? "给讨论补充原文" : "Add a passage to the thread",
  example: { input: { thread: "thread:k7m2q9xd4p", on: { passages: [{ at: "file:k7m2q9xd4p/p/k3f9x2ab", since: "a1b2c3d4e5" }] } } },
});

export const resolveThread = operation({
  id: "comment.resolve",
  feature: "comment.resolve",
  does: "write",
  agent: "may",
  name: { zh: "解决讨论", en: "Resolve a thread" },
  what: { zh: "解决读过的讨论。可同时解决同一条目里有权限的其他讨论，请提供每段的版本。没看到的回复会让讨论保持未解决。", en: "Resolve what you read. To include other threads on the same item, give each revision. Unseen replies keep their threads open." },
  input: shape({ thread: threadKey, also: maybe(list(threadKey, 999, { zh: "一起解决的同条目讨论", en: "Other threads of this item to resolve together" })) }),
  writes: [writes(threads, { fields: ["resolved"], only: { resolved: [true] } })],
  refuses: {
    ...itemRefusals, private: commentRefusals.private,
    "other-item": { zh: "只能一起解决同一条目的讨论。", en: "Only threads on the same item can be resolved together." },
    "not-allowed": { zh: "你不能一起解决这些讨论。", en: "You cannot resolve these threads together." },
  },
  says: (_, language) => language === "zh" ? "把讨论标为已解决" : "Resolve the thread",
  replaces: ["team/orbit-identity/operation/comment.resolve", "personal/orbit-personal/operation/comment.resolve"],
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const reopenThread = operation({
  id: "comment.reopen",
  feature: "comment.resolve",
  does: "write",
  agent: "may",
  name: { zh: "重新打开讨论", en: "Reopen a thread" },
  what: { zh: "让已解决的讨论继续。", en: "Lets a resolved thread go on." },
  input: shape({ thread: threadKey }),
  writes: [writes(threads, { fields: ["resolved"], only: { resolved: [null] } })],
  refuses: { ...itemRefusals, private: commentRefusals.private },
  says: (_, language) => language === "zh" ? "重新打开讨论" : "Reopen the thread",
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const deleteComment = operation({
  id: "comment.delete",
  feature: "comment.delete",
  does: "write",
  agent: "may",
  name: { zh: "删除评论", en: "Delete a comment" },
  what: deleteSays,
  input: shape({ comment: commentKey }),
  writes: [writes(comments, { delete: true }), writes(threads, { fields: ["last", "covered"] })],
  refuses: deleteRefuses,
  says: (_, language) => language === "zh" ? "删除这条评论" : "Delete this comment",
  replaces: ["team/orbit-identity/operation/comment.state", "personal/orbit-personal/operation/comment.state"],
  example: { input: { comment: "comment:k7m2q9xd4p" } },
});

export const restoreComment = operation({
  id: "comment.restore",
  feature: "comment.delete",
  does: "write",
  agent: "may",
  name: { zh: "恢复评论", en: "Restore a comment" },
  what: { zh: "让删除的评论回到原来的位置。", en: "Brings a deleted comment back to where it stood." },
  input: shape({ comment: commentKey }),
  writes: [writes(comments, { delete: true })],
  refuses: deleteRefuses,
  says: (_, language) => language === "zh" ? "恢复这条评论" : "Restore this comment",
  example: { input: { comment: "comment:k7m2q9xd4p" } },
});

export const deleteThread = operation({
  id: "comment.delete-thread",
  feature: "comment.delete",
  does: "write",
  agent: "may",
  name: { zh: "删除整段讨论", en: "Delete a whole thread" },
  what: deleteSays,
  input: shape({ thread: threadKey }),
  writes: [writes(threads, { delete: true, fields: ["covered", "last"] })],
  refuses: deleteRefuses,
  says: (_, language) => language === "zh" ? "删除整段讨论" : "Delete the whole thread",
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const restoreThread = operation({
  id: "comment.restore-thread",
  feature: "comment.delete",
  does: "write",
  agent: "may",
  name: { zh: "恢复整段讨论", en: "Restore a whole thread" },
  what: { zh: "让删除的讨论和其中的回复回来。", en: "Brings a deleted thread back with its replies." },
  input: shape({ thread: threadKey }),
  writes: [writes(threads, { fields: ["covered"] })],
  refuses: { private: commentRefusals.private },
  says: (_, language) => language === "zh" ? "恢复整段讨论" : "Restore the whole thread",
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

const created = event({
  id: "comment.created",
  of: comments,
  feature: "comment.agent-read",
  name: { zh: "有新评论", en: "A comment was written" },
  is: "created",
});

const updated = event({
  id: "comment.updated",
  of: comments,
  feature: "comment.agent-read",
  name: { zh: "评论已修改", en: "A comment was changed" },
  is: "changed",
  fields: ["said"],
});

const resolved = event({
  id: "comment.resolved",
  of: threads,
  feature: "comment.agent-read",
  name: { zh: "讨论已解决", en: "A thread was resolved" },
  is: "changed",
  fields: ["resolved"],
  to: { resolved: [true] },
});

const reopened = event({
  id: "comment.reopened",
  of: threads,
  feature: "comment.agent-read",
  name: { zh: "讨论已重新打开", en: "A thread was reopened" },
  is: "changed",
  fields: ["resolved"],
  to: { resolved: [null] },
});

export const deleted = event({
  id: "comment.deleted",
  of: comments,
  feature: "comment.agent-read",
  name: { zh: "评论已删除", en: "A comment was deleted" },
  is: "deleted",
});

export const restored = event({
  id: "comment.restored",
  of: comments,
  feature: "comment.agent-read",
  name: { zh: "评论已恢复", en: "A comment was restored" },
  is: "restored",
});

export const openNew = operation({
  id: "comment.open-new",
  feature: "comment.write",
  does: "read",
  agent: "may",
  name: { zh: "评论选中的文字或整篇笔记", en: "Comment on the selection or the note" },
  what: { zh: "打开撰写框：选中了文字就评论它，否则评论整篇笔记；此时还没有写入任何内容。", en: "Opens the box: on what is selected, else on the whole note. Nothing is written yet." },
  input: shape({
    on: maybe(text<Key>(400, { zh: "整篇笔记或条目；不写则用当前的选择", en: "A whole note or an item; without it, what is selected now" })),
    selection: maybe(key("selection", { zh: "已有选段草稿的编号", en: "A kept passage selection to continue" })),
    path: maybe(text(1_100, { zh: "哪篇笔记；不写则为当前打开的", en: "Which note; the open one without it" })),
  }),
  output: shape({ shown: one(["here", "offered"]) }),
  refuses: {
    "no-note": { zh: "先打开一篇笔记", en: "Open a note first" },
    "needs-key": { zh: "请先以 Agent 自己的身份登记笔记，再打开评论。", en: "Register the note as the agent before opening comments." },
    private: commentRefusals.private,
  },
  replaces: ["team/orbit-identity/operation/comment.capture", "personal/orbit-personal/operation/comment.capture"],
  example: { input: { on: "file:k7m2q9xd4p" } },
});

export const openThread = operation({
  id: "comment.open",
  feature: "comment.jump",
  does: "read",
  agent: "may",
  opens: "note",
  name: { zh: "打开讨论", en: "Open a thread" },
  what: { zh: "打开讨论所在的笔记或条目，停在这段讨论或其中一条评论。", en: "Shows the note or item of a thread and stops at the thread or at one comment in it." },
  input: shape({ thread: threadKey, comment: maybe(commentKey), fromLink: maybe(flag()) }),
  output: shape({ shown: one(["here", "offered"]) }),
  refuses: { "other-thread": commentRefusals["other-thread"], private: commentRefusals.private },
  replaces: ["team/orbit-identity/operation/comment.open", "personal/orbit-personal/operation/comment.open"],
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const commentLink = way("link", openThread, { id: "comment.link", input: { fromLink: true } });

/** What is to be read or written, and about what: the same wherever it is shown. */
const placeInput = shape({
  on: maybe(text(400)),
  selected: maybe(flag()),
  selection: maybe(key("selection")),
  thread: maybe(key("thread")),
  comment: maybe(key("comment")),
  anchor: maybe(key("anchor")),
});

export const commentWindowDialog = dialog({
  id: "comment.window",
  feature: "comment.write",
  name: { zh: "评论", en: "Comments" },
  icon: "message-square",
  size: "medium",
  input: placeInput,
});

export const oldCommentsWriter = oldWriter(comments, "comment.legacy-records");
export const oldThreadsWriter = oldWriter(threads, "comment.legacy-records");

export interface BelowComment { readonly on: CommentKey }
/** What one can do with a comment, shown beside its name. */
export interface CommentAct { readonly id: string; readonly icon: string; readonly name: Name; /** It answers nothing that waits: it stands with the comment's own acts and comes when one points at it. */ readonly quiet?: true; run(press: Gesture | undefined): Promise<void> }
export interface BelowCode {
  readonly draw?: Draw;
  /** `on`: the comments that are shown; it is asked again when others are. */
  acts?(stay: Stay, on: readonly CommentKey[], show: (acts: ReadonlyMap<Key, readonly CommentAct[]>) => void): Stop;
}
export const below = point<Record<never, never>, BelowCode>({
  id: "comment.below", feature: "comment.reply", name: { zh: "评论下方的内容", en: "What stands below a comment" }, eager: true,
});

export interface NotePassage {
  readonly thread: ThreadKey;
  readonly anchor: AnchorKey;
  readonly nth: number;
  readonly of: number;
  readonly resolved: boolean;
  readonly shown: Shown;
}
export interface CommentPassages {
  watch(file: FileKey, show: (all: readonly NotePassage[]) => void): () => void;
}
export const commentPassages = point<Record<string, never>, CommentPassages>({
  id: "comment.passages",
  feature: "comment.marks",
  name: { zh: "笔记中被评论的原文", en: "Passages of a note that have threads" },
  eager: true,
});

export const threadStates = {
  open: { zh: "未解决", en: "Open" },
  resolved: { zh: "已解决", en: "Resolved" },
  all: { zh: "全部", en: "All" },
} as const satisfies Record<string, Name>;
const reactions = {
  like: { zh: "赞同", en: "Like" },
  dislike: { zh: "不赞同", en: "Dislike" },
} as const satisfies Record<string, Name>;

const cursorGone: Name = {
  zh: "翻页位置已失效，请不带 after 从头重新获取。",
  en: "This page cursor is no longer in the list. Request again from the start without after.",
};
const reads = {
  missing: { zh: "找不到这段讨论", en: "This thread can’t be found" },
  deleted: { zh: "已删除", en: "It was deleted" },
  stale: cursorGone,
} as const;
const after = maybe(text(400, { zh: "上一次回答的 more", en: "`more` of the answer before" }));
const more = orNull(text(400, { zh: "还有时，作为 after 再次调用", en: "Where more is left: pass it as `after`" }));
const writer = orNull(shape({
  name: text(300, { zh: "界面上显示的名字", en: "The name that people see" }),
  person: orNull(text(80)),
  agent: orNull(text(80)),
}), { zh: "作者不明时为 null", en: "Null where nobody knows the author" });
const remark = shape({ comment: commentKey, by: writer, at: orNull(moment()), start: text(400, { zh: "开头的文字", en: "How it begins" }) });
const where = {
  on: text<Key>(400, { zh: "笔记或条目的编号", en: "The key of the note or item" }),
  title: text(1_000, { zh: "它现在的名称", en: "What it is called now" }),
  path: orNull(text(1_100, { zh: "笔记现在的路径", en: "Where the note is now" })),
  is: one({
    here: { zh: "在这里", en: "Here" },
    deleted: { zh: "笔记或条目已删除，讨论仍可阅读", en: "The note or item was deleted; the thread can still be read" },
    "on-its-way": { zh: "还没到这台设备", en: "Not on this device yet" },
    unknown: { zh: "找不到", en: "Can’t be found" },
  }),
  state: one({
    open: threadStates.open,
    resolved: threadStates.resolved,
    "resolved-unseen": { zh: "标为已解决时还没读到最后的回复，仍算未解决", en: "Resolved before the last reply had been read; it counts as open" },
  }),
};

/** One filter for the sidebar, the margin and agents. */
const threadFilter = {
  on: maybe(list(text(1_100), 100, { zh: "哪些笔记或条目：笔记的路径或持久编号（file:…），或条目，例如 task:…；改名前的路径也认。不写则为全部", en: "Which notes or items: a note by its path or lasting key (file:…), or an item such as task:…; a path from before a rename counts too. All without it" })),
  state: maybe(one(threadStates, { zh: "哪种状态；不写则为未解决", en: "Which state; open without it" })),
  with: maybe(one({ me: { zh: "我参与的", en: "Mine" }, agents: { zh: "有 Agent 参与的", en: "With agents" } }, { zh: "有谁参与", en: "Who took part" })),
  person: maybe(text(80, { zh: "有哪位成员参与；个人空间里不用", en: "Which member took part; not used alone" })),
  words: maybe(text(200, { zh: "评论、原文或名称里的文字", en: "Letters in the comments, the passage or the name" })),
  lost: maybe(flag({ zh: "只列没有找到原文的", en: "Only those with a passage that wasn’t found" })),
  since: maybe(moment({ zh: "从什么时候起有新的评论", en: "With a comment since then" })),
} as const;
const filter = shape(threadFilter);
export type ThreadFilter = Of<typeof filter>;

export const listThreads = operation({
  id: "comment.list",
  feature: "comment.agent-read",
  does: "read",
  agent: "may",
  name: { zh: "列出讨论", en: "List threads" },
  what: {
    zh: "按笔记或条目、状态、参与者和文字列出讨论，最近有评论的在前；不包括已删除的。每段给出第一条、最后一条和 revision，全文用 comment.get 读取。",
    en: "Lists threads by note or item, state, who took part and words, those with the latest comment first; deleted ones are left out. Each comes with its first and last comment and its revision; read it whole with comment.get.",
  },
  input: shape({ ...threadFilter, after, most: maybe(whole(1, 100, { zh: "最多几段；不写则为 50", en: "How many at most; 50 without it" })) }),
  output: shape({
    threads: list(shape({
      thread: threadKey,
      ...where,
      passages: list(shape({
        anchor: key("anchor"),
        text: text(400, { zh: "评论时读到的文字，只给开头", en: "What was read when it was commented on, only the beginning" }),
        lost: orNull(flag(), { zh: "没有找到原文；这台设备还没核对过时为 null", en: "The passage wasn’t found; null while this device hasn’t looked" }),
      }), mostPassages),
      comments: whole(0, 100_000),
      first: orNull(remark),
      last: orNull(remark),
      revision: text(400, { zh: "写入时作为 expect 传回", en: "Give it back as `expect` when you write" }),
    }), 100),
    all: whole(0, 10_000_000, { zh: "一共多少段", en: "How many there are in all" }),
    more,
  }),
  refuses: { stale: cursorGone },
  replaces: [
    "team/orbit-identity/operation/comment.threads",
    "team/orbit-identity/operation/comment.query",
    "personal/orbit-personal/operation/comment.threads",
    "personal/orbit-personal/operation/comment.query",
  ],
  example: { input: { on: ["Projects/Delta.md"], state: "open" } },
});

export const getThread = operation({
  id: "comment.get",
  feature: "comment.agent-read",
  does: "read",
  agent: "may",
  name: { zh: "读取讨论", en: "Read a thread" },
  what: {
    zh: "给出所指的原文（评论时读到的和现在的）和全部评论：作者、回复了哪一条、说的是哪处原文、revision。读不到的评论会注明原因，不会显示为空。",
    en: "Gives the passages, as they were read when they were commented on and as they stand now, and every comment with its author, what it answers, which passage it speaks of and its revision. A comment that can’t be read says why and never looks empty.",
  },
  input: shape({ thread: threadKey, after, most: maybe(whole(1, 200, { zh: "最多几条评论；不写则为 100", en: "How many comments at most; 100 without it" })) }),
  output: shape({
    thread: threadKey,
    ...where,
    resolved: orNull(shape({ by: writer, at: orNull(moment()) })),
    passages: list(passageReport, mostPassages, { zh: "所指的原文；整篇笔记或条目没有", en: "The passages it points at; none for a whole note or an item" }),
    revision: text(400, { zh: "写入时作为 expect 传回", en: "Give it back as `expect` when you write" }),
    comments: list(shape({
      comment: commentKey,
      after: orNull(commentKey),
      about: orNull(key("anchor")),
      is: one({
        here: { zh: "可以读", en: "Can be read" },
        deleted: { zh: "已删除", en: "Deleted" },
        "on-its-way": { zh: "还没到这台设备", en: "Not on this device yet" },
        unreadable: { zh: "这个版本的 Orbit 读不了", en: "This Orbit can’t read it" },
      }),
      by: writer,
      at: orNull(moment()),
      revision: orNull(text(400)),
      text: orNull(wording),
      names: orNull(names),
      changed: orNull(shape({ by: writer, at: orNull(moment()) }), { zh: "谁最后改过它的文字", en: "Who changed its words last" }),
      others: list(shape({ by: writer, at: orNull(moment()), text: wording }), 8, { zh: "在另一台设备上写成的不同文字，由人选定一版", en: "Other words written on another device; a person chooses one" }),
      reactions: list(shape({ person: text(80), is: one(reactions) }), 500),
    }), 200),
    all: whole(0, 100_000),
    more,
  }),
  refuses: reads,
  replaces: ["team/orbit-identity/operation/comment.thread", "team/orbit-identity/operation/comment.reactions", "personal/orbit-personal/operation/comment.thread"],
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const updateComment = operation({
  id: "comment.update",
  feature: "comment.edit",
  does: "write",
  agent: "may",
  name: { zh: "修改评论", en: "Change a comment" },
  what: {
    zh: "换掉自己评论的文字，以前的每一版仍可查看。把读到的 revision 作为 expect 传入。Agent 只能改自己写的、之后没有人改过的评论。",
    en: "Replaces the words of one’s own comment; every earlier wording can still be read. Give the revision that you read back as `expect`. An agent changes only what it wrote itself and nobody has changed since.",
  },
  input: shape({ comment: commentKey, ...words }),
  writes: [writes(comments, { fields: ["said"] })],
  refuses: {
    empty: commentRefusals.empty,
    private: commentRefusals.private,
    "not-yours": { zh: "只有写评论的人或其 Agent 的主人可以修改它", en: "Only its author, or the owner of the agent that wrote it, can change this" },
    "changed-by-person": { zh: "有人改过这条评论的文字，Agent 不能再改", en: "Somebody has changed the words of this comment, so an agent can’t change them any more" },
    "old-record": { zh: "旧版本的评论不能修改，可以回复它", en: "Comments from older Orbit versions can’t be changed; you can reply" },
    "unknown-author": { zh: "作者不明的评论不能修改，可以回复它", en: "Comments without a known author can’t be changed; you can reply" },
  },
  says: ({ text: body }, language) => language === "zh" ? `把评论改为：“${start(body)}”` : `Change the comment to "${start(body)}"`,
  saysField: "text",
  replaces: ["team/orbit-identity/operation/comment.edit", "personal/orbit-personal/operation/comment.edit"],
  example: { input: { comment: "comment:k7m2q9xd4p", text: "Check the fee table before Thursday." } },
});

export const listWordings = operation({
  id: "comment.list-wordings",
  feature: "comment.edit",
  does: "read",
  agent: "may",
  name: { zh: "查看评论以前的文字", en: "List the earlier wordings of a comment" },
  what: { zh: "一条评论每一版的文字、作者和时间，新的在前。", en: "Every wording of a comment with who wrote it and when, the latest first." },
  input: shape({ comment: commentKey, after, most: maybe(whole(1, 50, { zh: "最多几版；不写则为 20", en: "How many at most; 20 without it" })) }),
  output: shape({ wordings: list(shape({ by: writer, at: orNull(moment()), text: wording }), 50), more }),
  refuses: {
    missing: { zh: "找不到这条评论", en: "This comment can’t be found" }, deleted: reads.deleted,
    private: { zh: "私密评论以前的文字只有你能查看。", en: "Earlier wordings of a private comment are shown to you only." },
  },
  example: { input: { comment: "comment:k7m2q9xd4p" } },
});

export const reactTo = operation({
  id: "comment.react",
  feature: "comment.react",
  does: "write",
  agent: "may",
  name: { zh: "回应评论", en: "React to a comment" },
  what: { zh: "赞同或不赞同一条评论；每人只有一个回应，null 表示撤回自己的。", en: "Likes or dislikes a comment. Each person has one reaction; null withdraws one’s own." },
  input: shape({ comment: commentKey, reaction: orNull(one(reactions), { zh: "哪种回应；null 表示撤回", en: "Which reaction; null withdraws it" }) }),
  writes: [writes(comments, { fields: ["reactions"] })],
  refuses: { private: commentRefusals.private },
  says: ({ reaction }, language) => {
    const [zh, en] = reaction === "like" ? ["赞同这条评论", "Like this comment"] : reaction ? ["不赞同这条评论", "Dislike this comment"] : ["撤回我的回应", "Withdraw my reaction"];
    return language === "zh" ? zh : en;
  },
  replaces: ["team/orbit-identity/operation/comment.react"],
  example: { input: { comment: "comment:k7m2q9xd4p", reaction: "like" } },
});

const shown = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });

/** Without an input: another one would draw it anew and forget filter, place and focus. What it shall show reaches it as a `CommentPlace`. */
export const commentSideView = view({
  id: "comment.side",
  feature: "comment.side-view",
  name: { zh: "评论", en: "Comments" },
  icon: "messages-square",
  place: "side",
  type: "orbit-comments-sidebar",
  replaces: ["team/orbit-comments/view/orbit-comments-sidebar", "personal/orbit-personal/view/orbit-comments-sidebar"],
});

export const openList = operation({
  id: "comment.open-list",
  feature: "comment.side-view",
  does: "read",
  agent: "may",
  name: { zh: "在侧边栏显示评论", en: "Show comments in the sidebar" },
  what: { zh: "在侧边栏列出当前笔记的讨论；给出 path 时先打开那篇笔记，all 为 true 时列出所有笔记和条目的讨论。", en: "Lists the threads of the open note in the sidebar; with path it opens that note first, with all it lists those of every note and item." },
  input: shape({
    all: maybe(flag({ zh: "所有笔记和条目", en: "Of every note and item" })),
    path: maybe(text(1_100, { zh: "哪篇笔记；不写则为当前打开的", en: "Which note; the open one without it" })),
  }),
  output: shown,
  example: { input: {}, output: { shown: "here" } },
});

export const toggleMargin = operation({
  id: "comment.toggle-margin",
  feature: "comment.margin",
  does: "read",
  agent: "may",
  opens: "note",
  name: { zh: "展开或收起页边的评论", en: "Expand or collapse the comments beside the text" },
  what: { zh: "只影响这台设备当前的窗格；正在写的评论不会被收起。", en: "Only in this pane of this device; a comment that is being written stays open." },
  input: shape({}),
  output: shown,
  refuses: { "no-note": openNew.refuses["no-note"] },
  example: { input: {}, output: { shown: "here" } },
});

export const openOnBlock = operation({
  id: "comment.open-on-block",
  feature: "comment.write",
  does: "read",
  agent: "may",
  name: { zh: "选择一个块并评论", en: "Choose a block and comment on it" },
  what: { zh: "在当前笔记里用键盘或指针选定一个或几个相邻的块，然后打开撰写框；此时还没有写入任何内容。", en: "Lets the person choose one block or several in a row with keys or the pointer, then opens the box. Nothing is written yet." },
  input: shape({ path: maybe(text(1_100, { zh: "哪篇笔记；不写则为当前打开的", en: "Which note; the open one without it" })) }),
  output: shown,
  refuses: { "no-note": openNew.refuses["no-note"] },
  example: { input: {}, output: { shown: "here" } },
});

const wasFlag = (...keys: readonly string[]) => keys.map(key => ({ key, read: (was: Json) => typeof was === "boolean" ? was : undefined }));
export const showInMargin = setting({
  id: "comment.show-in-margin", at: "writing/everyday", order: 10,
  feature: "comment.margin",
  type: flag(),
  normal: true,
  for: "device",
  level: "main",
  agent: "may",
  name: { zh: "页边评论", en: "Show comments in the margin" },
  what: { zh: "在笔记正文右侧的空白区域直接显示关联评论；空间不足时折叠为小标记。停用后正文页边保持整洁，仍可在右侧评论栏查看全部讨论。", en: "Displays anchored comments directly in the margin beside note text, collapsing to compact markers when space is tight. When disabled, all threads remain available in the comment sidebar." },
  words: [{ zh: "页边 便签 批注 评论 显示", en: "margin sticky notes annotations comments show" }, { zh: "正文右边的评论太占地方", en: "comments on the right take too much room" }],
  replaces: wasFlag("team/orbit-comments/setting/margin", "personal/orbit-personal/setting/comments.margin"),
  says: {
    on: { zh: "在这台设备上，评论显示在{正文旁边}。", en: "On this device, comments stand {beside the text}." },
    off: { zh: "在这台设备上，评论只在{侧边栏}里。", en: "On this device, comments stand only {in the sidebar}." },
  },
});
export const collapseMargin = setting({
  id: "comment.collapse-margin", at: "writing/comments", order: 10,
  words: [{ zh: "收起 折叠 页边 评论 自动隐藏 边沿标记", en: "collapse fold margin comments edge markers auto hide" }, { zh: "页边评论一直展开占地方", en: "margin comments stay open all the time" }],
  feature: "comment.margin",
  type: flag(),
  normal: true,
  for: "device",
  level: "advanced",
  agent: "may",
  name: { zh: "空闲时自动收起页边评论", en: "Auto-collapse margin comments" },
  what: { zh: "未操作正文旁边的评论时自动收起为小标记，减少阅读干扰。存在未发送草稿或正在操作时不会收起。", en: "Automatically collapses margin comments into compact markers when not in use to reduce reading clutter. Never collapses while a draft or control is active." },
  replaces: wasFlag("team/orbit-comments/setting/marginAutoFold", "personal/orbit-personal/setting/comments.marginAutoFold"),
  says: {
    on: { zh: "在这台设备上，页边评论空闲时{自动收起}。", en: "On this device, idle margin comments {collapse automatically}." },
    off: { zh: "在这台设备上，页边评论空闲时{保持展开}。", en: "On this device, idle margin comments {stay open}." },
  },
});
export const marginWidth = setting({
  id: "comment.margin-width", at: "writing/comments", order: 20,
  words: [{ zh: "页边 宽度 评论 拖动 像素", en: "margin width comments column drag pixels" }, { zh: "评论太窄 评论太宽", en: "comments too narrow too wide" }],
  feature: "comment.margin",
  type: whole(220, 400),
  normal: 280,
  for: "device",
  level: "advanced",
  agent: "may",
  name: { zh: "页边评论宽度", en: "Comment margin width" },
  what: { zh: "设置这台设备上正文右侧页边评论区的默认宽度，范围为 220 至 400 像素。也可以直接拖动页边左缘实时调整。", en: "Sets the default width of the comment margin beside note text on this device, from 220 to 400 px. You can also drag the left edge of the margin directly." },
  replaces: ["team/orbit-comments/setting/marginWidth", "personal/orbit-personal/setting/comments.marginWidth"]
    .map(key => ({ key, read: (was: Json) => typeof was === "number" && Number.isInteger(was) && was >= 220 && was <= 400 ? was : undefined })),
  says: { some: { zh: "在这台设备上，页边的评论宽 {<n> 像素}。", en: "On this device, comments beside the text are {<n> pixels} wide." } },
});
/** Marks, margin and sidebar follow it alike. */
export const showResolved = setting({
  id: "comment.show-resolved", at: "writing/comments", order: 30,
  words: [{ zh: "显示已解决的讨论 评论 隐藏", en: "show resolved threads comments hide" }, { zh: "看不到已解决的讨论", en: "resolved comments missing hidden" }],
  feature: "comment.margin",
  type: flag(),
  normal: false,
  for: "device",
  level: "advanced",
  agent: "may",
  name: { zh: "已解决的讨论", en: "Show resolved threads" },
  what: { zh: "启用后，笔记正文中的标记和页边区域都会同时显示已解决的讨论。停用后仅隐藏，不会删除历史讨论记录。", en: "Shows resolved threads in both note text markers and the comment margin. Disabling hides them without deleting past discussions." },
  replaces: wasFlag("team/orbit-comments/setting/showResolved"),
  says: {
    on: { zh: "这台设备的正文里和页边{也显示}已解决的讨论。", en: "On this device, resolved threads {are shown} in the text and beside it." },
    off: { zh: "这台设备的正文里和页边{不显示}已解决的讨论。", en: "On this device, resolved threads {are left out} of the text and the margin." },
  },
});

const metrics: readonly Metric[] = [
  { id: "comment.written", name: { zh: "评论", en: "Comments" }, unit: units.comments, how: { zh: "发出的评论和回复，算在发出的那一天和写它的人名下。删除的不算。", en: "Comments and replies that were sent, on that day and for whoever wrote them. Deleted ones don’t count." } },
  { id: "comment.resolved", name: { zh: "解决的讨论", en: "Threads resolved" }, unit: units.threads, how: { zh: "现在是“已解决”的讨论，算在标为已解决的那一天。之后又有回复的不再算。", en: "Threads that are resolved now, on the day they were. One with a later reply no longer counts." } },
];

export const followThread = operation({
  ...followWords, id: "comment.follow-move", feature: "comment.write",
  name: { zh: "随原文移动讨论", en: "Move threads with their passage" },
  writes: [writes(threads, { fields: ["on"] })], with: [followAnchor],
});

export const commentModule = contract({
  id: "comment",
  name: { zh: "评论", en: "Comments" },
  what: { zh: "保存对笔记、块、原文或多篇笔记的讨论。", en: "Keeps threads on a note, block, passage or several notes." },
  collections: [comments, threads],
  reads: [drafts, mentionLinks, passages, registeredFiles, seen, tasks],
  operations: {
    addPassage,
    createComment,
    deleteComment,
    deleteThread,
    followThread,
    getThread,
    importTeamComments: oldCommentsWriter.team,
    importSoloComments: oldCommentsWriter.solo,
    importTeamThreads: oldThreadsWriter.team,
    importSoloThreads: oldThreadsWriter.solo,
    listThreads,
    listWordings,
    openThread,
    openList,
    openNew,
    openOnBlock,
    reactTo,
    reopenThread,
    replyTo,
    resolveThread,
    restoreComment,
    restoreThread,
    toggleMargin,
    updateComment,
  },
  points: [below, commentPassages, itemRules],
  events: [created, deleted, reopened, resolved, restored, updated],
  follows: { sameAuthor: { event: updated, runs: "everywhere", feature: "comment.edit" } },
  settings: [collapseMargin, marginWidth, showInMargin, showResolved],
  gives: [
    sightRule(comments, ({ before, other }, by) => {
      if (!before.message) return true;
      const parent = other(messages, before.message)?.before;
      return parent !== undefined && seesMessage(parent, by, person => other(replyWaits, waitOf(parent.message, person)) !== null);
    }, [messages, replyWaits], { solo: true }),
    give(counted, { id: "comment.counted", feature: "metrics.comment-count", data: { metrics } }),
    give(draftPlaces, { id: "comment.draft-place", feature: "editor.find-drafts", data: { module: "comment" } }),
    give(eraseDependents, { id: "comment.erase-dependents", feature: "store.erase-private", data: { of: "*" } }),
    give(followers, { id: "comment.follow-move", feature: "comment.write", data: { kind: "comments" } }),
    give(itemSources, { id: "comment.found", feature: "search.items", data: { kind: "comment", name: { zh: "评论", en: "Comment" }, icon: "message-square" } }),
    commentLink,
    way("menu", openList, { id: "comment.list-here", at: "file", only: ["note"], group: "open", icon: "messages-square", direct: true, menuOrder: 20 }),
    give(noteMarks, { id: "comment.marks", feature: "comment.marks", data: {} }),
    way("menu", openNew, { id: "comment.new-here", at: "editor", group: "open", icon: "message-square-plus" }),
    give(oldKinds, { id: "comment.old-comments", feature: oldCommentsWriter.team.feature, data: { feature: oldCommentsWriter.team.feature } }),
    give(oldKinds, { id: "comment.old-threads", feature: oldThreadsWriter.team.feature, data: { feature: oldThreadsWriter.team.feature } }),
    way("menu", openOnBlock, { id: "comment.on-block-here", at: "editor", group: "open", icon: "text-select" }),
    command(openList, { id: "comment.open-all", name: { zh: "在侧边栏显示全部评论", en: "Show all comments in the sidebar" }, input: { all: true }, icon: "messages-square" }),
    command(openList, { icon: "messages-square", replaces: ["team/orbit-comments/command/show-sidebar", "personal/orbit-personal/command/show-sidebar"] }),
    command(openNew, {
      icon: "message-square-plus",
      needs: "note",
      hotkey: "Mod+Shift+M",
      replaces: [
        "team/orbit-comments/command/comment-document",
        "team/orbit-comments/command/comment-selection",
        "personal/orbit-personal/command/comment-document",
        "personal/orbit-personal/command/comment-selection",
      ],
    }),
    command(openOnBlock, {
      icon: "text-select", needs: "note", hotkey: "Mod+Shift+K",
      replaces: ["team/orbit-comments/command/comment-structure", "personal/orbit-personal/command/comment-structure"],
    }),
    give(commentPassages, { id: "comment.passages", feature: "comment.marks", data: {} }),
    give(reference, { id: "comment.reference", feature: "lifecycle.reference-registry", data: {} }),
    commentSideView,
    give(beside, { id: "comment.task-copy", feature: "comment.task-copy", data: { readable: true } }),
    sightRule(threads, ({ before, other }, by) => {
      if (!before.on.startsWith("message:")) return true;
      const parent = other(messages, before.on as MessageKey)?.before;
      return parent !== undefined && seesMessage(parent, by, person => other(replyWaits, waitOf(parent.message, person)) !== null);
    }, [messages, replyWaits], { solo: true }),
    command(toggleMargin, { needs: "note", icon: "panel-right", replaces: ["team/orbit-comments/command/toggle-margin", "personal/orbit-personal/command/toggle-margin"] }),
    give(versionMarks, { id: "comment.version-marks", feature: "history.comment-versions", data: {} }),
    give(waiting, { id: "comment.waiting", feature: "inbox.comment-relevance", data: {} }),
    commentWindowDialog,
    give(parts, { id: "comments", feature: "comment.in-item", data: { on: ["task", "decision", "project", "review", "message"], name: { zh: "评论", en: "Comments" }, place: "folded", order: 160, as: "own" } }),
  ],
  labels: {
    placeholder: { zh: "写评论", en: "Write a comment" },
    answer: { zh: "写回复", en: "Write a reply" },
    send: { zh: "评论", en: "Comment" },
    "send-reply": { zh: "回复", en: "Reply" },
    "send-reopen": { zh: "回复并重新打开", en: "Reply and reopen" },
    resolve: { zh: "解决", en: "Resolve" },
    reopen: { zh: "重新打开", en: "Reopen" },
    "resolved-by": { zh: "{person} 已解决 · {time}", en: "Resolved by {person} · {time}" },
    "resolved-unseen": { zh: "{person} 标为已解决时还没看到之后的回复", en: "{person} resolved this before the last reply had arrived" },
    "resolve-again": { zh: "仍然解决", en: "Resolve it anyway" },
    "none-open": { zh: "没有未解决的讨论", en: "No open threads" },
    none: { zh: "这篇笔记还没有评论", en: "No comments on this note yet" },
    unidentified: { zh: "还不能确认这是哪篇笔记，所以暂时没有列出评论。", en: "Orbit can't tell yet which note this is, so its comments aren't listed." },
    "show-devices": { zh: "查看设备", en: "Show the devices" },
    "how-to": { zh: "选中一段文字，或直接评论整篇笔记。", en: "Select some words, or comment on the whole note." },
    "show-resolved": { zh: "显示 {n} 段已解决的讨论", en: "Show {n|resolved thread|resolved threads}" },
    edited: { zh: "已修改", en: "changed" },
    "edited-by": { zh: "由 {person} 修改", en: "changed by {person}" },
    gone: { zh: "评论已删除", en: "Comment deleted" },
    "on-its-way": { zh: "这条回复还没到这台设备", en: "This reply isn’t on this device yet" },
    unreadable: { zh: "更新 Orbit 后才能读这条评论", en: "Update Orbit to read this comment" },
    "came-meanwhile": { zh: "你写的时候来了 {n} 条回复", en: "{n|reply|replies} came while you were writing" },
    "two-wordings": { zh: "这条评论在两台设备上写成了不同的内容", en: "This comment was written differently on two devices" },
    keep: { zh: "用这一版", en: "Keep this one" },
    "delete-says": deleteSays,
    "deleted-before-reply": { zh: "{person}曾删除这个讨论。之后有新评论，所以重新显示。", en: "{person} deleted this thread. A comment has come since, so it is shown again." },
    deleted: { zh: "已删除", en: "Deleted" },
    more: { zh: "展开全文", en: "Show all of it" },
    less: { zh: "收起", en: "Show less" },
    copy: { zh: "复制 Markdown", en: "Copy as Markdown" },
    task: { zh: "转为任务", en: "Make a task of it" },
    "whole-note": { zh: "整篇笔记", en: "Whole note" },
    perhaps: { zh: "原文可能在这里", en: "The passage may be here" },
    "several-here": { zh: "这里有几段讨论", en: "Several threads here" },
    "beside-lost": { zh: "未找到原文 {n} 段", en: "{n|passage|passages} not found" },
    "other-place": { zh: "正在别处写这条评论", en: "You are writing this in another place" },
    change: { zh: "修改", en: "Edit" },
    save: { zh: "保存", en: "Save" },
    discarded: { zh: "已放弃这次修改", en: "Your change was discarded" },
    "changed-meanwhile": { zh: "你修改的时候，这条评论有了新的文字。核对后再保存，你写的还在。", en: "This comment got new words while you were changing it. Compare them, then save; yours are still here." },
    "deleted-meanwhile": { zh: "你修改的时候，这条评论被删除了。恢复后才能保存，你写的还在。", en: "This comment was deleted while you were changing it. Restore it to save; your words are still here." },
    wordings: { zh: "以前的文字", en: "Earlier wordings" },
    "take-again": { zh: "改回这一版", en: "Use this wording again" },
    "this-note": { zh: "当前笔记", en: "This note" },
    everywhere: { zh: "全部", en: "Everywhere" },
    mine: { zh: "我参与的", en: "Mine" },
    "with-agents": { zh: "有 Agent 参与的", en: "With agents" },
    "with-member": { zh: "有谁参与", en: "Who took part" },
    lost: { zh: "未找到原文", en: "Passage not found" },
    search: { zh: "搜索评论", en: "Search comments" },
    "no-fit": { zh: "没有符合的讨论", en: "No thread fits" },
    clear: { zh: "清除筛选", en: "Clear the filter" },
    "show-in-note": { zh: "在笔记中查看", en: "Show in the note" },
    "note-deleted": { zh: "笔记已删除，讨论仍可阅读", en: "The note was deleted; its threads can still be read" },
    "comments-of": { zh: "{n} 条评论", en: "{n|comment|comments}" },
    "open-of": { zh: "{n} 段未解决的讨论", en: "{n|open thread|open threads}" },
    "resolve-all": { zh: "全部解决", en: "Resolve all" },
    collapse: { zh: "收起页边", en: "Collapse the margin" },
    expand: { zh: "展开页边", en: "Expand the margin" },
    "pick-block": { zh: "选择要评论的块", en: "Choose the block to comment on" },
    "pick-keys": { zh: "↑ ↓ 换块，← 选外面一层，→ 选里面一层，按住 Shift 连选，回车评论，Esc 取消", en: "↑ ↓ another block, ← larger, → smaller, Shift adds, Enter comments, Esc cancels" },
    then: { zh: "评论时", en: "When it was commented on" },
    now: { zh: "现在", en: "Now" },
    "last-certain": { zh: "最后一次确定时", en: "When it was last certain" },
    "about-which": { zh: "说的是哪处原文", en: "Which passage it speaks of" },
    "whole-thread": { zh: "整段讨论", en: "The whole thread" },
  },
  skill: {
    zh: "用 comment.list 按笔记、条目、状态、参与者或关键词列出讨论（翻页位置失效时去掉 after 从头重查），再用 comment.get 读完整段讨论及其所指原文。回答写进原来的讨论：comment.reply，并把读到的 revision 作为 expect；被拒绝为 changed 时先读新回复。回答请求时用 <请求>/reply 作为键，重试也用同一个键；提示 reused 或 taken 说明已经答过，不要换键再写。comment.resolve 必须带 expect，只在事情确实说清楚时用。",
    en: "Find threads by note, item, state, participant or words with comment.list (if after is stale, request again from the start without it), then read the whole thread and its passages with comment.get first. Answer in the same thread with comment.reply and give the revision that you read as `expect`; when it is refused with changed, read the new replies first. For the answer to a request use <request>/reply as the key, also when you try again; `reused` or taken means that it was answered already, so never write it under another key. comment.resolve needs `expect`; use it only when the matter is settled.",
  },
});

const linked = "It carried news between the plugins; one program has events, operations and points for that.";
export const retired = [
  ...["changed", "changes", "open-thread", "ready", "unload", "views"].flatMap(name => [
    { key: `team/orbit-comments/event/orbit-comments:${name}`, why: linked },
    { key: `personal/orbit-personal/event/orbit-comments:${name}`, why: linked },
  ]),
  { key: "team/orbit-comments/event/orbit-documents:changed", why: linked },
  { key: "team/orbit-comments/event/orbit-history-source:changed", why: linked },
  ...["team/orbit-identity", "personal/orbit-personal"].map(plugin => (
    { key: `${plugin}/operation/comment.select`, why: "A passage is named by a place that was read with docmodel.get, so there is nothing to look up before a comment is written." }
  )),
  { key: "team/orbit-comments/view/settings:orbit-comments", why: "Comment settings live in Orbit’s own settings page under Comments." },
] as const;
