import type { Lines, Line } from "../../kernel/index.ts";

const only: Line = { kind: "says", id: "agent.only-answers", places: {}, says: {
  zh: "我的 Agent 只在我提问的地方写出回答，别的什么都不改。投票、批准和结论始终由人决定。",
  en: "My agents write an answer where I asked and change nothing else. Votes, approvals and conclusions stay with people.",
} };
const mine: Line = { kind: "says", id: "agent.only-mine", places: {}, says: {
  zh: "只有我能向它们提问，费用由我的账号支付。团队里别人的提问用他们自己的 Agent 和账号。",
  en: "Only I can ask them, and my account pays. What others in the team ask runs on their own agents and accounts.",
} };

export const drawBounds: Lines = (stay, show) => { show(stay.workspace.kind === "team" ? [only, mine] : [only]); };
