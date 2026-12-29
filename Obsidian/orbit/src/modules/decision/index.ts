import { decisionList, decisionModule } from "../../contracts/decision.ts";
import { implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { decisionKindCode, decisionsKindCode } from "./blocks.ts";
import { countedDecisions } from "./counted.ts";
import { datedDecisions } from "./dated.ts";
import { decisionDraftOps, draftAlarms } from "./drafts.ts";
import { finishedVotes } from "./happened.ts";
import { readHistory } from "./history.ts";
import { listView } from "./list.ts";
import { page } from "./page.ts";
import { ProposalReads } from "./proposal.ts";
import { reads, source } from "./read.ts";
import { decisionReferences } from "./reference.ts";
import { alarms, whoOf } from "./poll.ts";
import { progressDecisions, waitingDecisions } from "./waiting.ts";
import { decisionRules, writes } from "./write.ts";

export default implement(decisionModule, context => {
  const receipts = new ProposalReads();
  const who = whoOf(context);
  const pollAlarms = alarms(context, who);
  const watchDrafts = draftAlarms(context);
  return {
    alarms() {
      pollAlarms();
      watchDrafts();
    },
    operations: {
      ...writes(context, receipts, who), ...reads(context, receipts, who), ...readHistory(context, who), ...decisionDraftOps(context),
      async openDecisions(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(decisionList);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "decision.open", text: ["Agent 想打开决策列表", "Your agent wants to show you the decisions"], action: { label: ["打开决策", "Open decisions"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
    },
    gives: {
      ...decisionRules(who),
      "decision.block": decisionKindCode,
      "decision.counted": countedDecisions(context, who), "decision.dated": datedDecisions(context, who), "decision.happened": finishedVotes(context, who),
      "decision.item": page(context, receipts, who), "decision.list": listView(context), "decision.list-block": decisionsKindCode,
      "decision.progress": progressDecisions(context, who), "decision.reference": decisionReferences(context, who), "decision.ties": source(context, who), "decision.waiting": waitingDecisions(context, who),
    },
  };
});
