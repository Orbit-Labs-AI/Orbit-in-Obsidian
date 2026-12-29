import { commentModule, commentRefusals } from "../../../contracts/comment.ts";
import { Refusal, type Name } from "../../../kernel/index.ts";
import type { Words } from "../../../ui/index.ts";

const both = ({ zh, en }: Name): Words => [zh, en], { labels } = commentModule;

export const words = {
  placeholder: both(labels.placeholder),
  unknown: both(commentRefusals.private),
  privateHere: ["这段讨论和你的私密笔记保存在一起。", "This discussion is kept with your private notes."],
  privateStart: ["新讨论会和你的私密笔记保存在一起。", "New discussions are kept with your private notes."],
  formerlyShared: ["这段讨论早于笔记转为私密，仍在仓库的公共记录里，只能阅读。新讨论会和你的私密笔记保存在一起。", "This discussion began before the note was private. It stays in the vault's common records and can only be read. New discussions are kept with your private notes."],
  formerlyPrivate: ["这段讨论仍是私密的，只能阅读。新讨论会写入共享记录。", "This discussion is still private and is now read-only. New discussions go in the shared log."],
  startPrivate: ["新建私密讨论", "Start a private discussion"],
  startShared: ["新建共享讨论", "Start a shared discussion"],
  answer: both(labels.answer),
  send: both(labels.send),
  reply: both(labels["send-reply"]),
  replyReopen: both(labels["send-reopen"]),
  resolve: both(labels.resolve),
  reopen: both(labels.reopen),
  resolveAnyway: both(labels["resolve-again"]),
  bare: both(commentModule.name),
  about: ["评论“{name}”", "Comment on {name}"],
  thread: ["关于“{name}”的讨论", "Thread on {name}"],
  back: ["回到这篇笔记的全部讨论", "All threads on this note"],
  doable: ["可以做的事", "What one can do"],
  open: ["未解决的讨论", "Open threads"],
  resolved: ["已解决的讨论", "Resolved threads"],
  isResolved: ["这段讨论已解决，回复会重新打开它。", "This thread is resolved; a reply opens it again."],
  unseen: ["标为已解决时，最后的回复还没有读到。", "It was resolved before the last reply had been read."],
  selected: ["现在只能评论整篇笔记，选中的文字不会随评论记下。", "For now a comment is about the whole note; the words you selected are not kept with it."],
  whole: ["评论整篇笔记", "Comment on the whole note"],
  failed: ["没有完成：{reason}", "Not done: {reason}"],
  absent: ["这段讨论还没有到这台设备", "This thread is not on this device yet"],
  wordless: ["这段讨论的评论还没有到这台设备", "The comments of this thread are not on this device yet"],
  deleted: ["这段讨论已删除", "This thread was deleted"],
  picture: ["图片", "Picture"],
  formula: ["公式", "Formula"],
  me: ["我", "Me"],
  somebody: ["作者未知", "Author unknown"],
} satisfies Record<string, Words>;

export function reasonOf(error: unknown): Name {
  if (error instanceof Refusal) return error.says;
  const text = error instanceof Error ? error.message : String(error);
  return { zh: text, en: text };
}
