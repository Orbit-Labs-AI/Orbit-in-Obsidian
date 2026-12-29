import { anchorModule } from "../../../contracts/anchor.ts";
import { commentModule, commentRefusals } from "../../../contracts/comment.ts";
import { Refusal, type Name } from "../../../kernel/index.ts";
import type { Words } from "../../../ui/index.ts";

const both = ({ zh, en }: Name): Words => [zh, en], { labels } = commentModule, passage = anchorModule.labels;

export const onDevice = {
  privateHere: ["这段讨论只保存在这台设备上。", "This discussion stays on this device."],
  privateStart: ["新讨论只保存在这台设备上。", "New discussions stay on this device."],
  formerlyShared: ["这段讨论仍在共享记录里，只能阅读。新讨论会保存在这台设备上。", "This discussion is still in the shared log and is now read-only. New discussions stay on this device."],
} as const;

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
  back: ["回到这篇笔记的全部讨论", "All threads on this note"],
  doable: ["可以做的事", "What one can do"],
  open: ["未解决的讨论", "Open threads"],
  resolved: ["已解决的讨论", "Resolved threads"],
  isResolved: ["这段讨论已解决，回复会重新打开它。", "This thread is resolved; a reply opens it again."],
  unseen: ["标为已解决时，最后的回复还没有读到。", "It was resolved before the last reply had been read."],
  selected: ["不能确定选中的文字在笔记里的位置，所以没有记下。可以在编辑视图里重新选择，或评论整篇笔记。", "Where the selected words stand in the note isn’t certain, so they were not kept. Select them again in the editor, or comment on the whole note."],
  passages: ["关于“{name}”中的原文", "On passages of {name}"],
  unsent: ["还没有发出的评论", "Comments not sent yet"],
  pointed: ["评论会指向上面的原文。", "The comment will point at what stands above."],
  another: ["补充另一处原文", "Add another passage"],
  chosen: ["刚选中：“{words}”", "Just selected: “{words}”"],
  addHere: ["加进这段讨论", "Add it to this thread"],
  thisOne: both(passage["this-one"]),
  separate: ["另开一段讨论", "Start another thread"],
  select: ["在笔记里选中原文，再点“就是这处”。", "Select the passage in the note, then press “It’s this one”."],
  nothing: ["还没有选中文字", "Nothing is selected yet"],
  choose: both(passage.choose),
  unknown: both(commentRefusals.private),
  privatePassage: both(commentRefusals.privatePassage),
  privateHere: ["这段讨论和你的私密笔记保存在一起。", "This discussion is kept with your private notes."],
  privateStart: ["新讨论会和你的私密笔记保存在一起。", "New discussions are kept with your private notes."],
  formerlyShared: ["这段讨论早于笔记转为私密，仍在仓库的公共记录里，只能阅读。新讨论会和你的私密笔记保存在一起。", "This discussion began before the note was private. It stays in the vault's common records and can only be read. New discussions are kept with your private notes."],
  formerlyPrivate: ["这段讨论仍是私密的，只能阅读。新讨论会写入共享记录。", "This discussion is still private and is now read-only. New discussions go in the shared log."],
  startPrivate: ["新建私密讨论", "Start a private discussion"],
  startShared: ["新建共享讨论", "Start a shared discussion"],
  dropped: both(commentRefusals["no-passage"]),
  changed: both(passage.changed),
  aroundChanged: both(passage["around-changed"]),
  rewritten: both(passage.rewritten),
  alike: both(passage.alike),
  twoChoices: both(passage["two-choices"]),
  lost: both(passage["not-found-so-far"]),
  looking: both(passage.looking),
  noteDeleted: both(passage.deleted),
  noteComing: both(passage["on-its-way"]),
  noteUnknown: both(passage.unknown),
  whileWriting: both(passage["while-writing"]),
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
