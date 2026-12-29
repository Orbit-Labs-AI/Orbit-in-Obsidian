import { flag, key, list, moment, one, operation, orNull, shape, text } from "../kernel/index.ts";
import type { Name } from "../kernel/index.ts";

const decisionKey = key("decision");

export const decisionHistoryStates = {
  draft: { zh: "草稿", en: "Draft" },
  open: { zh: "待决定", en: "To decide" },
  counting: { zh: "计票中", en: "Counting votes" },
  tie: { zh: "平票", en: "Tied" },
  unanswered: { zh: "票数不足", en: "Not enough votes" },
  incomplete: { zh: "记录不完整", en: "Incomplete" },
  decided: { zh: "已决定", en: "Decided" },
  applied: { zh: "已落实", en: "Carried out" },
  replaced: { zh: "已被取代", en: "Replaced" },
} as const satisfies Record<string, Name>;

export const decisionHistoryKinds = {
  created: { zh: "新建决策", en: "Created" },
  started: { zh: "开始投票", en: "Vote started" },
  reworded: { zh: "修改措辞", en: "Wording changed" },
  changed: { zh: "修改内容", en: "Changed" },
  vote: { zh: "投票", en: "Vote" },
  withdrawn: { zh: "撤回选票", en: "Vote withdrawn" },
  comment: { zh: "评论", en: "Comment" },
  objection: { zh: "提出异议", en: "Objection" },
  extended: { zh: "自动延长", en: "Extended" },
  ended: { zh: "投票结束", en: "Vote ended" },
  tie: { zh: "平票待拍板", en: "Tie" },
  unanswered: { zh: "票数不足待决定", en: "Unanswered" },
  outcome: { zh: "作出决定", en: "Decided" },
  applied: { zh: "落实结果", en: "Carried out" },
  archived: { zh: "归档决策", en: "Archived" },
  deleted: { zh: "删除决策", en: "Deleted" },
} as const satisfies Record<string, Name>;

const historyEntry = shape({
  id: text(160),
  kind: one(decisionHistoryKinds),
  at: orNull(moment()),
  by: shape({
    person: orNull(text(80)),
    agent: orNull(text(80)),
    name: text(200),
  }),
  rule: flag({ zh: "是否由投票规则自动产生", en: "Whether this step follows from the rules" }),
  summary: text(1_000),
});

export const decisionHistory = operation({
  id: "decision.history",
  feature: "decision.history",
  does: "read",
  agent: "may",
  name: { zh: "查看决策历史", en: "Read decision history" },
  what: {
    zh: "按时间顺序列出这项决策的修改、投票、异议、讨论评论以及按规则产生的节点（开始投票、自动延长、投票结束、平票、结果与落实），每条带作者与 Agent 标注。",
    en: "Lists every change, vote, objection, comment and rule-derived step (vote start, extensions, deadline, tie, outcome and carry-out) for a decision in chronological order, with author and agent attribution.",
  },
  input: shape({ decision: decisionKey }),
  output: shape({
    decision: decisionKey,
    question: text(300),
    state: one(decisionHistoryStates),
    archived: flag(),
    entries: list(historyEntry, 500),
  }),
  refuses: { missing: { zh: "找不到这条决策。", en: "This decision cannot be found." } },
  example: { input: { decision: "decision:7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4" } },
});
