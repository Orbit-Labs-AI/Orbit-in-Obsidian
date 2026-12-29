import type { Lines, Line } from "../../kernel/index.ts";

const only: Line = { kind: "says", id: "agent.only-answers", places: {}, says: {
  zh: "我的 Agent 只在我提问的地方写出回答，别的什么都不改。投票、批准和结论始终由人决定。",
  en: "My agents write an answer where I asked and change nothing else. Votes, approvals and conclusions stay with people.",
} };
const team: Line = { kind: "says", id: "agent.team-requests", places: {}, says: {
  zh: "只有我允许后，队友才能从那台设备在共享评论中请求这台电脑的 AlphainO 回答。请求受每日上限限制，费用由我的账号支付。",
  en: "Only after I allow their device can teammates ask this computer’s AlphainO in shared comments. The daily limit applies, and my account pays.",
} };

export const drawBounds: Lines = (stay, show) => { show(stay.workspace.kind === "team" ? [only, team] : [only]); };
