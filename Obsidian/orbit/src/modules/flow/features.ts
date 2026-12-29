import type { Feature } from "../../shared/registry.ts";

export const features = [
  { id: "flow.automation", zh: "发生某件事时自动请 Agent 处理", en: "Ask my agent when something happens", what: "One sentence says what starts it and what the agent is asked, made from a ready example. Only the person turns it on, for the model and account shown; other words, another model or another account turn it off. It stays on the device where it was turned on.", platforms: "all" },
  { id: "flow.run", zh: "同一件事只执行一次", en: "Run once for each event", what: "Each event asks once, also after a crash; what couldn't start within a day is skipped and says why. At most 20 times a day. What agents and automatic steps do, what was undone and what is private starts nothing.", platforms: "all" },
] as const satisfies readonly Feature[];
