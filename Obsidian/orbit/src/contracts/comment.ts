import {
  byPerson, collection, command, contract, dialog, digest, either, event, flag, give, json, key, list, maybe, one, operation, point, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { Draw, Gesture, Key, Name, Of, Rec, Stay, Stop } from "../kernel/index.ts";
import { parts } from "./detail.ts";
import { tasks } from "./task.ts";

export type ThreadKey = Key<"thread">;
export type CommentKey = Key<"comment">;
export type SelectionKey = Key<"selection">;

export const longest = 20_000;

const names = list(
  shape({ from: whole(0, longest), to: whole(0, longest), target: json(2_000) }),
  100,
  { zh: "文字中点到的人、Agent、笔记和条目；粘贴的名字不算", en: "Who and what the words name, as it was picked; a pasted name is only text" },
);

const wording = text(longest, { zh: "评论的内容，Markdown", en: "The words, in Markdown" });

export const said = shape({ text: wording, names });
export type Said = Of<typeof said>;

export const sourceOf = <K extends string>(kind: K, sending: string): Key<K> =>
  `${kind}:${digest(JSON.stringify([sending, kind]))}` as Key<K>;

export const commentOf = (sending: string): CommentKey => sourceOf("comment", sending);

export const threadOf = (first: CommentKey): ThreadKey => `thread:${digest(first)}`;

export const draftOf = (
  person: string,
  at: { readonly new: string } | { readonly on: string } | { readonly reply: string } | { readonly edit: string },
): readonly ["comment", string, string, string] => {
  const [kind, id] = Object.entries(at)[0]!;
  return ["comment", person, kind, id];
};

export const threads = collection({
  id: "comment.threads",
  feature: "comment.write",
  name: { zh: "讨论", en: "Threads" },
  key: { thread: key("thread") },
  fields: {
    on: text<Key>(400),
    anchor: maybe(key("anchor")),
    resolved: maybe(flag()),
    last: maybe(key("comment")),
  },
  countsFor: { resolved: ["last"] },
  quiet: ["last"],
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
    said,
    reactions: byPerson(one(["like", "dislike"])),
  },
});

export type Thread = Rec<typeof threads>;
export type Comment = Rec<typeof comments>;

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
  stale: { zh: "笔记已变，请重新读取", en: "The note has changed; read it again" },
  unsure: { zh: "有几处可能是这段原文，请写得更明确", en: "Several places could be this passage; name it more exactly" },
  gone: { zh: "找不到这段原文", en: "This passage can’t be found" },
  private: { zh: "私密笔记暂时不能写评论，以免内容离开这台设备", en: "Private notes can’t have comments yet, so that nothing leaves this device" },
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

export const createComment = operation({
  id: "comment.create",
  feature: "comment.write",
  does: "write",
  agent: "may",
  name: { zh: "写评论", en: "Write a comment" },
  what: { zh: "对一段原文、整篇笔记或一个条目开始一段讨论。", en: "Starts a thread on a passage, a whole note or an item." },
  input: shape({
    on: either(
      shape({ item: text<Key>(400, { zh: "整篇笔记或条目，例如 file:… 或 task:…", en: "The whole note or an item, such as file:… or task:…" }) }),
      shape(
        {
          at: text(400, { zh: "原文的位置", en: "The place of the passage" }),
          since: text(80, { zh: "读取时的版本", en: "The version that was read" }),
        },
        { zh: "原文的位置和读取时的版本，来自 docmodel.get", en: "The place of the passage and the version that was read, from docmodel.get" },
      ),
      shape({ selection: key("selection") }, { zh: "窗口中选好的原文", en: "What was chosen in the window" }),
    ),
    ...words,
    comment: itsKey,
  }),
  output: shape({ thread: threadKey, comment: commentKey }),
  writes: [writes(threads, { create: true }), writes(comments, { create: true })],
  refuses: {
    empty: commentRefusals.empty,
    taken: commentRefusals.taken,
    "no-passage": commentRefusals["no-passage"],
    stale: commentRefusals.stale,
    unsure: commentRefusals.unsure,
    gone: commentRefusals.gone,
    private: commentRefusals.private,
  },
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
    ...words,
    comment: itsKey,
  }),
  output: shape({ comment: commentKey }),
  writes: [writes(comments, { create: true }), writes(threads, { fields: ["last", "resolved"], only: { resolved: [null] } })],
  refuses: { empty: commentRefusals.empty, taken: commentRefusals.taken, private: commentRefusals.private, "other-thread": commentRefusals["other-thread"] },
  says: ({ text: body }, language) => language === "zh" ? `回复：“${start(body)}”` : `Reply: "${start(body)}"`,
  replaces: ["team/orbit-identity/operation/comment.reply", "personal/orbit-personal/operation/comment.reply"],
  example: { input: { thread: "thread:k7m2q9xd4p", text: "Confirmed against the latest sheet." } },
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
  what: { zh: "在所有设备上隐藏一条评论，回复会留下；文字仍在记录文件和 Git 历史中。", en: "Hides a comment on all devices and keeps its replies; its words stay in the files of the log and in Git’s history." },
  input: shape({ comment: commentKey }),
  writes: [writes(comments, { delete: true }), writes(threads, { fields: ["last"] })],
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
  writes: [writes(comments, { delete: true }), writes(threads, { fields: ["last"] })],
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
  what: { zh: "在所有设备上隐藏一段讨论和其中全部回复，可以恢复。", en: "Hides a thread with all its replies on all devices; it can be restored." },
  input: shape({ thread: threadKey }),
  writes: [writes(threads, { delete: true })],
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
  writes: [writes(threads, { delete: true })],
  refuses: deleteRefuses,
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
    thread: maybe(key("thread")),
    comment: maybe(key("comment")),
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

export const commentModule = contract({
  id: "comment",
  name: { zh: "评论", en: "Comments" },
  what: { zh: "保存对笔记、块、原文或多篇笔记的讨论。", en: "Keeps threads on a note, block, passage or several notes." },
  collections: [comments, threads], reads: [tasks],
  operations: { createComment, deleteComment, deleteThread, openThread, openNew, reopenThread, replyTo, resolveThread, restoreComment, restoreThread },
  events: [deleted, restored],
  points: [below],
  gives: [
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
    "delete-says": { zh: "所有设备上都会隐藏；文字仍留在记录文件和 Git 历史中。", en: "It is hidden on all devices; its words stay in the files of the log and in Git’s history." },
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
