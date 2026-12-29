import { oldDecisions } from "./old.ts";
import { foundDecisions } from "./found.ts";
import { decisionList, decisionModule } from "../../contracts/decision.ts";
import { implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { decisionKindCode, decisionsKindCode } from "./blocks.ts";
import { decisionBoardCode } from "./board-kind.ts";
import { countedDecisions } from "./counted.ts";
import { datedDecisions } from "./dated.ts";
import { decisionDraftPlace } from "./draft-place.ts";
import { decisionDraftOps, draftAlarms } from "./drafts.ts";
import { finishedVotes } from "./happened.ts";
import { readHistory } from "./history.ts";
import { listView } from "./list.ts";
import { page } from "./page.ts";
import { ProposalReads } from "./proposal.ts";
import { reads, source } from "./read.ts";
import { decisionReferences } from "./reference.ts";
import { alarms } from "./poll.ts";
import { progressDecisions, waitingDecisions } from "./waiting.ts";
import { writes } from "./write.ts";

export default implement(decisionModule, context => {
  const receipts = new ProposalReads();
  const pollAlarms = alarms(context);
  const watchDrafts = draftAlarms(context);
  return {
    alarms() {
      pollAlarms();
      watchDrafts();
    },
    operations: {
      ...writes(context, receipts), ...reads(context, receipts), ...readHistory(context), ...decisionDraftOps(context),
      async openDecisions(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(decisionList);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "decision.open", text: ["Agent 想打开决策列表", "Your agent wants to show you the decisions"], action: { label: ["打开决策", "Open decisions"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
    },
    gives: {
      "decision.block": decisionKindCode,
      "decision.board": decisionBoardCode(context),
      "decision.counted": countedDecisions(context), "decision.dated": datedDecisions(context), "decision.draft-place": decisionDraftPlace(context), "decision.found": foundDecisions(context), "decision.happened": finishedVotes(context),
      "decision.item": page(context, receipts), "decision.list": listView(context), "decision.list-block": decisionsKindCode,
      "decision.old": oldDecisions,
      "decision.progress": progressDecisions(context), "decision.reference": decisionReferences(context), "decision.ties": source(context), "decision.waiting": waitingDecisions(context),
    },
  };
});
