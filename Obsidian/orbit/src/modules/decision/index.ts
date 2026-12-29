import { talk } from "./talk.ts";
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
import { ofProject } from "./of-project.ts";
import { page } from "./page.ts";
import { ProposalReads } from "./proposal.ts";
import { reads, source } from "./read.ts";
import { decisionReferences } from "./reference.ts";
import { alarms } from "./poll.ts";
import { progressDecisions, waitingDecisions } from "./waiting.ts";
import { writes } from "./write.ts";

import { DecisionNotes } from "./places.ts";
import { noteActions } from "./notes.ts";
import { slash } from "./quick.ts";

export default implement(decisionModule, context => {
  const receipts = new ProposalReads(), notes = new DecisionNotes(context);
  const pollAlarms = alarms(context);
  const watchDrafts = draftAlarms(context);
  return {
    alarms() {
      pollAlarms();
      watchDrafts();
    },
    operations: {
      ...writes(context, receipts), ...reads(context, receipts, notes),
      ...noteActions(context, notes), ...readHistory(context), ...decisionDraftOps(context),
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
      "decision.item": page(context, receipts, notes), "decision.list": listView(context), "decision.list-block": decisionsKindCode,
      "decision.notes": door => notes.attach(door), "decision.of-project": ofProject(context), "decision.old": oldDecisions,
      "decision.progress": progressDecisions(context, notes), "decision.reference": decisionReferences(context), "decision.slash": slash(context, notes), "decision.talk": talk, "decision.ties": source(context, notes), "decision.waiting": waitingDecisions(context, notes),
    },
  };
});
