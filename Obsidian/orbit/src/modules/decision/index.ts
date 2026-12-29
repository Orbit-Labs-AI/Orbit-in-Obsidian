import { decisionList, decisionModule } from "../../contracts/decision.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { countedDecisions } from "./counted.ts";
import { datedDecisions } from "./dated.ts";
import { listView } from "./list.ts";
import { page } from "./page.ts";
import { ProposalReads } from "./proposal.ts";
import { reads, source } from "./read.ts";
import { alarms } from "./poll.ts";
import { waitingDecisions } from "./waiting.ts";
import { writes } from "./write.ts";

const unavailable = (): never => { throw new Refusal("off", { en: "Decision blocks are not available here.", zh: "这里暂时无法使用决策块。" }); };
export default implement(decisionModule, context => {
  const receipts = new ProposalReads();
  return {
    alarms: alarms(context),
    operations: {
      ...writes(context, receipts), ...reads(context, receipts),
      placeDecision: { run: unavailable }, copyDecision: { run: unavailable }, decisionPlaces: unavailable,
      quickDecision: { run: unavailable }, requestDecision: { run: unavailable }, undoPlacement: { run: unavailable },
      async openDecisions(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(decisionList);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "decision.open", text: ["Agent 想打开决策列表", "Your agent wants to show you the decisions"], action: { label: ["打开决策", "Open decisions"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
    },
    gives: {
      "decision.counted": countedDecisions(context), "decision.dated": datedDecisions(context), "decision.item": page(context, receipts), "decision.list": listView,
      "decision.ties": source(context), "decision.waiting": waitingDecisions(context),
    },
  };
});
