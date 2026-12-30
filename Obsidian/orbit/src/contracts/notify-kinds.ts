import { flag, setting, type Json } from "../kernel/index.ts";

const oldKind = (kind: string, ...editions: readonly ("team" | "personal")[]) =>
  editions.map(edition => ({ key: `${edition}/orbit-notify/setting/kinds.${kind}`, read: (old: Json) => typeof old === "boolean" ? old : undefined }));
export const mentions = setting({
  id: "notify.mentions", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 20, when: { workspace: "team" },
  name: { zh: "提及通知", en: "Mentions" }, what: { zh: "仅在团队工作空间中，当其他成员在笔记、评论或任务中通过 @ 提及你时发送通知。", en: "Notifies you in team workspaces when another member mentions you in a note, comment, or task." },
  says: { on: { zh: "有人提到我时，{通知我}。", en: "When somebody mentions me, {tell me}." }, off: { zh: "有人提到我时，{不通知我}。", en: "When somebody mentions me, {don't tell me}." } },
  words: [{ zh: "通知 提及 被@ 点名", en: "notification mention named at me" }, { zh: "被 @ 了没有通知", en: "mentioned but not notified" }],
  replaces: oldKind("mention", "team"),
});
export const tasks = setting({
  id: "notify.tasks", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 30,
  name: { zh: "任务变化通知", en: "Task updates" }, what: { zh: "当有新任务分配给你，或你负责的任务发生状态、截止日期或内容变化时发送通知。", en: "Notifies you when a task is assigned to you or when one of your tasks changes status, due date, or content." },
  says: { on: { zh: "我的任务有变化时，{通知我}。", en: "When one of my tasks changes, {tell me}." }, off: { zh: "我的任务有变化时，{不通知我}。", en: "When one of my tasks changes, {don't tell me}." } },
  words: [{ zh: "通知 任务 指派 分配 变更", en: "notification task assigned changed" }, { zh: "任务改了没有通知", en: "task changed without notice" }],
  replaces: oldKind("task", "team"),
});
export const comments = setting({
  id: "notify.comments", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 40,
  name: { zh: "新评论通知", en: "New comments" }, what: { zh: "当你的笔记、任务或参与的讨论中出现新评论与回复时发送通知。", en: "Notifies you when a new comment or reply is posted on your notes, tasks, or threads you participate in." },
  says: { on: { zh: "有新评论时，{通知我}。", en: "When there is a new comment, {tell me}." }, off: { zh: "有新评论时，{不通知我}。", en: "When there is a new comment, {don't tell me}." } },
  words: [{ zh: "通知 评论 回复 讨论", en: "notification comment reply discussion" }, { zh: "有人评论了我不知道", en: "missed a comment" }],
  replaces: oldKind("comment", "team"),
});
export const reviews = setting({
  id: "notify.reviews", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 50,
  name: { zh: "待审阅通知", en: "Review requests" }, what: { zh: "当有人请求你审阅笔记，或某篇笔记到达设定的定期审阅日期时发送通知。", en: "Notifies you when someone requests your review on a note or when a note reaches its scheduled review date." },
  says: { on: { zh: "有笔记等我审阅时，{通知我}。", en: "When a note waits for my review, {tell me}." }, off: { zh: "有笔记等我审阅时，{不通知我}。", en: "When a note waits for my review, {don't tell me}." } },
  words: [{ zh: "通知 审阅 复查 审核", en: "notification review approve recheck" }, { zh: "错过了审阅", en: "missed a review" }],
  replaces: oldKind("review", "team", "personal"),
});
export const decisions = setting({
  id: "notify.decisions", feature: "notify.vote-end", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 60, when: { workspace: "team" },
  name: { zh: "决策与投票通知", en: "Decisions and votes" }, what: { zh: "仅在团队工作空间中，当有投票等待你参与或决策需要你答复时发送通知。", en: "Notifies you in team workspaces when a team vote awaits your ballot or a decision needs your response." },
  says: { on: { zh: "有决策或投票等我时，{通知我}。", en: "When a decision or a vote waits for me, {tell me}." }, off: { zh: "有决策或投票等我时，{不通知我}。", en: "When a decision or a vote waits for me, {don't tell me}." } },
  words: [{ zh: "通知 决策 投票 表决", en: "notification decision vote ballot" }, { zh: "错过了投票", en: "missed a vote" }],
  replaces: oldKind("decision", "team"),
});
export const edits = setting({
  id: "notify.edits", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 70, when: { workspace: "team" },
  name: { zh: "笔记修改通知", en: "Note edits by others" }, what: { zh: "仅在团队工作空间中，当你撰写或关注的笔记被其他成员修改时发送通知，并按合并间隔汇总连续修改。", en: "Notifies you in team workspaces when another member edits a note you authored or follow, grouping rapid consecutive edits by the grouping interval." },
  says: { on: { zh: "别人修改了我的笔记时，{通知我}。", en: "When somebody edits one of my notes, {tell me}." }, off: { zh: "别人修改了我的笔记时，{不通知我}。", en: "When somebody edits one of my notes, {don't tell me}." } },
  words: [{ zh: "通知 笔记修改 编辑 变动 关注", en: "notification note edited changed followed" }, { zh: "笔记被改了没有通知", en: "note changed without notice" }],
  replaces: oldKind("edit", "team"),
});
export const agents = setting({
  id: "notify.agents", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 80,
  name: { zh: "Agent 状态通知", en: "Agent status alerts" }, what: { zh: "当 Agent 完成请求、提出问题或等待操作批准时发送通知。", en: "Notifies you when an agent completes a request, asks a follow-up question, or waits for your approval." },
  says: { on: { zh: "Agent 做完了或需要我时，{通知我}。", en: "When an agent has finished or needs me, {tell me}." }, off: { zh: "Agent 做完了或需要我时，{不通知我}。", en: "When an agent has finished or needs me, {don't tell me}." } },
  words: [{ zh: "通知 Agent AI 完成 批准 进度", en: "notification agent ai finished approval progress" }, { zh: "Agent 做完了没有通知", en: "agent finished without notice" }],
  replaces: oldKind("agent", "team", "personal"),
});
