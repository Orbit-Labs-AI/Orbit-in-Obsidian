import type { Lines, Line } from "../../kernel/index.ts";

const local: Line = { kind: "row", id: "agent.only-answers", name: { zh: "Agent 的工作范围", en: "What agents may do" }, what: {
  zh: "开启工具后，本机 Agent 可以直接做可撤销的修改，包括可以恢复的删除。做无法撤销的修改、把数据发到设备外，或读过私密笔记后修改共享内容，都要先由我确认。投票、批准和结论始终由人决定。",
  en: "With tools enabled, my local agents can make changes that can be undone right away, including deletions. They ask before making changes that can’t be undone, sending data off this device or editing shared content after reading private notes. Votes, approvals and conclusions stay with people.",
} };
const team: Line = { kind: "row", id: "agent.team-requests", name: { zh: "来自队友的请求", en: "Requests from teammates" }, what: {
  zh: "只有我允许后，队友才能从那台设备在共享评论中请求这台电脑的 AlphainO 回答。请求受每日上限限制，费用由我的账号支付。",
  en: "Only after I allow their device can teammates ask this computer’s AlphainO in shared comments. The daily limit applies, and my account pays.",
} };

export const drawBounds: Lines = (stay, show) => { show(stay.workspace.kind === "team" ? [local, team] : [local]); };
