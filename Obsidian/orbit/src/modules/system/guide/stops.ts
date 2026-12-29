import { openBoard } from "../../../contracts/board.ts";
import { openNew } from "../../../contracts/comment.ts";
import { openDecisions } from "../../../contracts/decision.ts";
import { openInbox } from "../../../contracts/inbox.ts";
import type { AnyOperation, Name } from "../../../kernel/index.ts";
import { commentOnNote, type Doing } from "./commenting.ts";

export interface Stop {
  readonly id: string;
  readonly name: Name;
  readonly says: Name;
  /** Said instead where others work in the same vault. */
  readonly team?: Name;
  /** What one can try there. Where it can't be done here, the stop is passed over: its module is missing or off, or belongs to a team. */
  readonly by: AnyOperation;
  /** Where the operation alone is not enough: what is said on the button, and what it does. */
  readonly tries?: { readonly name: Name; readonly act: (doing: Doing) => PromiseLike<unknown> };
}

export const stops: readonly Stop[] = [
  {
    id: "board", by: openBoard, name: { zh: "看板", en: "The board" },
    says: { zh: "打开后先看到现在可以开始的任务。上方的标签可以换成列表、表格等布局，查看全部任务。", en: "It opens on what you can begin now. The tabs above it show every task as a list, a table and more." },
  },
  {
    id: "inbox", by: openInbox, name: { zh: "收件箱", en: "The inbox" },
    says: { zh: "等你处理的事都会出现在这里，例如快到期的任务和要回复的评论。", en: "Whatever waits for you appears here, such as tasks that are due and comments to answer." },
  },
  {
    id: "comments", by: openNew, tries: { name: { zh: "写一条评论", en: "Write a comment" }, act: commentOnNote }, name: { zh: "评论", en: "Comments" },
    says: { zh: "在笔记里选中文字就能评论。评论显示在正文旁边，不会改动笔记。", en: "Select words in a note to comment on them. Comments stand beside the text and never change the note." },
  },
  {
    id: "decisions", by: openDecisions, name: { zh: "决策", en: "Decisions" },
    says: { zh: "写下问题、选项和理由，以后还能查到当初为什么这样决定。", en: "Write down a question, its options and your reasons, and look up later why you chose." },
    team: { zh: "写下问题和选项，由大家投票。结论和理由都留在这里。", en: "Write down a question and its options, and let everybody vote. The outcome and its reasons stay here." },
  },
];
