import {
  byPerson, collection, command, contract, dialog, digest, each, either, event, flag, give, json, key, list, maybe, named, one, operation, point, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { Key, Look, Name, Of, Rec, Stamp, Draw, Gesture, Stay, Stop } from "../kernel/index.ts";
import { createAnchor, evidence, notSelected, passages, selection as passage, type AnchorKey, type Shown } from "./anchor.ts";
import { registeredFiles, type FileKey } from "./document.ts";
import { waiting } from "./inbox.ts";
import { parts } from "./detail.ts";
import { tasks } from "./task.ts";
import { counted, units, type Metric } from "./metrics.ts";

export type ThreadKey = Key<"thread">;
export type CommentKey = Key<"comment">;
export type SelectionKey = Key<"selection">;

export const longest = 20_000;
export const mostPassages = 20;

const names = list(
  shape({ from: whole(0, longest), to: whole(0, longest), target: json(2_000) }),
  100,
  { zh: "文字中点到的人、Agent、笔记和条目；粘贴的名字不算", en: "Who and what the words name, as it was picked; a pasted name is only text" },
);

const wording = text(longest, { zh: "评论的内容，Markdown", en: "The words, in Markdown" });

export const said = shape({ text: wording, names });
export type Said = Of<typeof said>;

const splits = (text: string, at: number) => /[\uD800-\uDBFF]/.test(text[at - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[at] ?? "");
export const namesFit = ({ text, names }: Said): boolean => names.every(({ from, to }) =>
  Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from < to && to <= text.length && !splits(text, from) && !splits(text, to));

export const sourceOf = <K extends string>(kind: K, sending: string): Key<K> =>
  `${kind}:${digest(JSON.stringify([sending, kind]))}` as Key<K>;

export const commentOf = (sending: string): CommentKey => sourceOf("comment", sending);

export const threadOf = (first: CommentKey): ThreadKey => `thread:${digest(first)}`;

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
  name: { zh: "评论", en: "Comments" },
  key: { comment: key("comment") },
  fields: {
    thread: maybe(key("thread")),
    after: maybe(key("comment")),
    about: maybe(key("anchor")),
    said,
    reactions: byPerson(one(["like", "dislike"])),
  },
});

export const selections = collection({
  id: "comment.selections",
  feature: "comment.drafts",
  name: { zh: "尚未发出的评论所选的原文", en: "Passages of comments that aren’t sent yet" },
  key: { selection: key("selection") },
  place: "device",
  fields: { file: maybe(key("file")), reads: list(evidence, mostPassages) },
});

export type Thread = Rec<typeof threads>;
export type Comment = Rec<typeof comments>;

const compareStamp = (a: Stamp, b: Stamp): number =>
  a.n - b.n || (a.act < b.act ? -1 : a.act > b.act ? 1 : 0);

export const orderByMade = (a: Comment, b: Comment): number =>
  compareStamp(a.$.made, b.$.made) || (a.comment < b.comment ? -1 : a.comment > b.comment ? 1 : 0);

export type CommentRead = Pick<Look, "get" | "all" | "deletedOf" | "wrote">;

export function readThread(look: CommentRead, threadId: ThreadKey) {
  const row = look.get(threads, threadId);
  const here = (one: Comment) => one.thread === threadId;
  return projectThread(look, row, [...look.all(comments)].filter(here), [...look.deletedOf(comments)].filter(here));
}

function hiddenBy(row: Thread, live: Iterable<Comment>): boolean {
  const covered = new Set(Object.values(row.covered).flat());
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
export type SelectionRow = Rec<typeof selections>;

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

export const commentRefusals = {
  empty: { zh: "还没有写内容", en: "Nothing is written yet" },
  taken: { zh: "这个编号下已有另一条评论，这次没有写入；你的文字还在", en: "Another comment stands under this key. Nothing was written, and your words are still here" },
  "no-passage": { zh: "所选的原文已不在这台设备上，请重新选择", en: "The passage that was chosen isn’t on this device any more; choose it again" },
  ...notSelected,
  "other-note": { zh: "一段讨论里的原文都要在同一篇笔记里", en: "All passages of a thread stand in one note" },
  "other-passage": { zh: "这段讨论没有指向这处原文", en: "This thread doesn’t point at that passage" },
  "person-only": { zh: "窗口中的选择只由人来定", en: "Only a person chooses in the window" },
  "too-many": { zh: "一段讨论最多指向 20 处原文", en: "A thread points at 20 passages at most" },
  private: { zh: "无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。", en: "Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again." },
  privatePassage: { zh: "私密笔记暂不支持标注原文。可以改为评论整篇笔记。", en: "Passages are not available on private notes yet. You can comment on the whole note." },
  "other-thread": { zh: "这条评论不在这段讨论里", en: "That comment isn’t in this thread" },
  "not-yours": { zh: "只有写评论的人或其 Agent 的主人可以删除或恢复", en: "Only the author or the owner of the agent that wrote it can delete or restore this" },
  "old-record": { zh: "旧版本的评论记录目前还不能删除或恢复", en: "Comments from older Orbit versions cannot be deleted or restored yet" },
  "unknown-author": { zh: "作者不明的评论目前还不能删除或恢复", en: "Comments without a known author cannot be deleted or restored yet" },
  "not-deleted": { zh: "这条评论没有被删除", en: "This comment is not deleted" },
  "thread-not-deleted": { zh: "这段讨论没有被删除", en: "This thread is not deleted" },
} as const satisfies Record<string, Name>;

const deleteRefuses = {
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
    en: "Answers in a thread; a resolved one is open again. To answer nothing that you haven’t read, give the revision of comment.get back as expect.",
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
  refuses: { empty: commentRefusals.empty, taken: commentRefusals.taken, private: commentRefusals.private, "other-thread": commentRefusals["other-thread"], "other-passage": commentRefusals["other-passage"] },
  says: ({ text: body }, language) => language === "zh" ? `回复：“${start(body)}”` : `Reply: "${start(body)}"`,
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

export const setSelection = operation({
  id: "comment.set-selection",
  feature: "comment.drafts",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "记住所选的原文", en: "Remember the passages that were chosen" },
  what: { zh: "由 Orbit 自己调用，只留在本机，重启后草稿仍指向当时读到的文字。", en: "Called by Orbit itself; stays on this device, so that a draft still points at the words that were read after a restart." },
  input: shape({ selection: maybe(key("selection")), file: key("file"), reads: list(evidence, mostPassages) }),
  output: shape({ selection: key("selection") }),
  writes: [writes(selections, { create: true, fields: ["file", "reads"] })],
  refuses: { "no-passage": commentRefusals["no-passage"], "other-note": commentRefusals["other-note"], "person-only": commentRefusals["person-only"], private: commentRefusals.private },
});

export const forgetSelection = operation({
  id: "comment.forget-selection",
  feature: "comment.drafts",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "放下未使用的选区", en: "Release an unused selection" },
  what: { zh: "只移除本机上没有草稿的选区。", en: "Remove a selection on this device only if no draft uses it." },
  input: shape({ selection: key("selection") }),
  writes: [writes(selections, { delete: true })],
  refuses: { "person-only": commentRefusals["person-only"] },
});

export const resolveThread = operation({
  id: "comment.resolve",
  feature: "comment.resolve",
  does: "write",
  agent: "may",
  name: { zh: "解决讨论", en: "Resolve a thread" },
  what: { zh: "把读过的讨论关上；你没看到的回复会让它重新打开。", en: "Closes a thread as you read it; a reply that you hadn’t seen opens it again." },
  input: shape({ thread: threadKey }),
  writes: [writes(threads, { fields: ["resolved"], only: { resolved: [true] } })],
  refuses: { private: commentRefusals.private },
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
  refuses: { private: commentRefusals.private },
  says: (_, language) => language === "zh" ? "重新打开讨论" : "Reopen the thread",
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const deleteComment = operation({
  id: "comment.delete",
  feature: "comment.delete",
  does: "write",
  agent: "asks",
  name: { zh: "删除评论", en: "Delete a comment" },
  what: deleteSays,
  input: shape({ comment: commentKey }),
  writes: [writes(comments, { delete: true }), writes(threads, { fields: ["last", "covered"] })],
  refuses: deleteRefuses,
  says: (_, language) => language === "zh" ? "删除这条评论" : "Delete this comment",
  example: { input: { comment: "comment:k7m2q9xd4p" } },
});

export const restoreComment = operation({
  id: "comment.restore",
  feature: "comment.delete",
  does: "write",
  agent: "asks",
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
  agent: "asks",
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
  agent: "asks",
  name: { zh: "恢复整段讨论", en: "Restore a whole thread" },
  what: { zh: "让删除的讨论和其中的回复回来。", en: "Brings a deleted thread back with its replies." },
  input: shape({ thread: threadKey }),
  writes: [writes(threads, { fields: ["covered"] })],
  refuses: { private: commentRefusals.private },
  says: (_, language) => language === "zh" ? "恢复整段讨论" : "Restore the whole thread",
  example: { input: { thread: "thread:k7m2q9xd4p" } },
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
  }),
  output: shape({ shown: one(["here", "offered"]) }),
  refuses: { "no-note": { zh: "先打开一篇笔记", en: "Open a note first" } },
  replaces: ["team/orbit-identity/operation/comment.capture", "personal/orbit-personal/operation/comment.capture"],
  example: { input: { on: "file:k7m2q9xd4p" } },
});

export const openThread = operation({
  id: "comment.open",
  feature: "comment.jump",
  does: "read",
  agent: "may",
  name: { zh: "打开讨论", en: "Open a thread" },
  what: { zh: "打开讨论所在的笔记或条目，停在这段讨论或其中一条评论。", en: "Shows the note or item of a thread and stops at the thread or at one comment in it." },
  input: shape({ thread: threadKey, comment: maybe(commentKey) }),
  output: shape({ shown: one(["here", "offered"]) }),
  refuses: { "other-thread": commentRefusals["other-thread"] },
  replaces: ["team/orbit-identity/operation/comment.open", "personal/orbit-personal/operation/comment.open"],
  example: { input: { thread: "thread:k7m2q9xd4p" } },
});

export const commentWindowDialog = dialog({
  id: "comment.window",
  feature: "comment.write",
  name: { zh: "评论", en: "Comments" },
  icon: "message-square",
  size: "medium",
  input: shape({
    on: maybe(text(400)),
    selected: maybe(flag()),
    selection: maybe(key("selection")),
    thread: maybe(key("thread")),
    comment: maybe(key("comment")),
    anchor: maybe(key("anchor")),
  }),
});

export interface BelowComment { readonly on: CommentKey }
/** What one can do with a comment, shown beside its name. */
export interface CommentAct { readonly id: string; readonly icon: string; readonly name: Name; run(press: Gesture | undefined): Promise<void> }
export interface BelowCode {
  readonly draw: Draw;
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

const metrics: readonly Metric[] = [
  { id: "comment.written", name: { zh: "评论", en: "Comments" }, unit: units.comments, how: { zh: "发出的评论和回复，算在发出的那一天和写它的人名下。删除的不算。", en: "Comments and replies that were sent, on that day and for whoever wrote them. Deleted ones don’t count." } },
  { id: "comment.resolved", name: { zh: "解决的讨论", en: "Threads resolved" }, unit: units.threads, how: { zh: "现在是“已解决”的讨论，算在标为已解决的那一天。之后又有回复的不再算。", en: "Threads that are resolved now, on the day they were. One with a later reply no longer counts." } },
];

export const commentModule = contract({
  id: "comment",
  name: { zh: "评论", en: "Comments" },
  what: { zh: "保存对笔记、块、原文或多篇笔记的讨论。", en: "Keeps threads on a note, block, passage or several notes." },
  collections: [comments, selections, threads],
  reads: [passages, registeredFiles, tasks],
  operations: { addPassage, createComment, deleteComment, deleteThread, forgetSelection, openThread, openNew, reopenThread, replyTo, resolveThread, restoreComment, restoreThread, setSelection },
  points: [below, commentPassages],
  events: [deleted, restored],
  gives: [
    give(counted, { id: "comment.counted", feature: "metrics.comment-count", data: { metrics } }),
    command(openNew, {
      icon: "message-square-plus",
      needs: "note",
      hotkey: "Mod+Shift+M",
      replaces: [
        "team/orbit-comments/command/comment-document",
        "team/orbit-comments/command/comment-selection",
        "team/orbit-comments/command/comment-structure",
        "personal/orbit-personal/command/comment-document",
        "personal/orbit-personal/command/comment-selection",
        "personal/orbit-personal/command/comment-structure",
      ],
    }),
    give(commentPassages, { id: "comment.passages", feature: "comment.marks", data: {} }),
    give(waiting, { id: "comment.waiting", feature: "inbox.comment-relevance", data: {} }),
    commentWindowDialog,
    give(parts, { id: "comments", feature: "comment.in-item", data: { on: ["task"], name: { zh: "评论", en: "Comments" }, place: "main", order: 300, as: "own" } }),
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
    "beside-lost": { zh: "未找到原文 {n} 段", en: "{n|passage|passages} not found" },
    "other-place": { zh: "正在别处写这条评论", en: "You are writing this in another place" },
  },
  skill: {
    zh: "回答写进原来的讨论：comment.reply，并把读到的 revision 作为 expect；被拒绝为 changed 时先读新回复。回答请求时用 <请求>/reply 作为键，重试也用同一个键；提示 reused 或 taken 说明已经答过，不要换键再写。comment.resolve 必须带 expect，只在事情确实说清楚时用。",
    en: "Answer in the same thread with comment.reply and give the revision that you read as expect; when it is refused with changed, read the new replies first. For the answer to a request use <request>/reply as the key, also when you try again; reused or taken means that it was answered already, so never write it under another key. comment.resolve needs expect; use it only when the matter is settled.",
  },
});
