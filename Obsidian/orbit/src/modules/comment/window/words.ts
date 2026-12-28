import { commentModule } from "../../../contracts/comment.ts";
import { Refusal, type Name } from "../../../kernel/index.ts";
import type { Words } from "../../../ui/index.ts";

const both = ({ zh, en }: Name): Words => [zh, en], { labels } = commentModule;

export const words = {
  placeholder: both(labels.placeholder),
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
  taskBack: ["全部讨论", "All threads"],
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
  myAgent: ["你的 Agent", "Your agent"],
  agent: ["Agent", "Agent"],
  unasked: ["还没有请求 {agents}。", "{agents}: not asked yet."],
  unaskedWhy: ["还没有请求 {agents}：{reason}。", "{agents}: not asked yet. {reason}."],
  request: ["给 Agent 的请求", "Request to an agent"],
  checking: ["正在确认 Agent 有没有收到请求。", "Checking whether the agent has the request."],
  askNow: ["现在请求", "Ask now"],
  discard: ["放弃", "Discard"],
  somebody: ["作者未知", "Author unknown"],
} satisfies Record<string, Words>;

export function reasonOf(error: unknown): Name {
  if (error instanceof Refusal) return error.says;
  const text = error instanceof Error ? error.message : String(error);
  return { zh: text, en: text };
}
