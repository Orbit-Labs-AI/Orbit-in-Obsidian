import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { identityReads, members, type IdentityReads } from "../../contracts/identity.ts";
import { messageBoard, messageModule, oldMessageWriter } from "../../contracts/message.ts";
import { implement } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { screens, toast } from "../../ui/index.ts";
import { messageAnswers } from "./answers.ts";
import { followWithdrawnRequests } from "./asking.ts";
import { messagesKindCode } from "./blocks.ts";
import { boardView } from "./board.ts";
import { composeDialog } from "./compose.ts";
import { messageItemCode, messageProofPart } from "./item.ts";
import { oldMessages } from "./old.ts";
import { readOps } from "./read.ts";
import { waitingMessages } from "./waiting.ts";
import { words } from "./words.ts";
import { writeOps } from "./write.ts";

export default implement(messageModule, context => {
  let registerNow: FileRegister | undefined;
  let identityNow: IdentityReads | undefined;
  context.defer(context.items(fileRegister, items => {
    const item = items[0];
    if (!item) { registerNow = undefined; return; }
    if (item.code) { registerNow = item.code; return; }
    void item.load().then(code => { if (!context.signal.aborted) registerNow = code; }, () => {});
  }));
  context.defer(context.items(identityReads, items => {
    const item = items[0];
    if (!item) { identityNow = undefined; return; }
    if (item.code) { identityNow = item.code; return; }
    void item.load().then(code => { if (!context.signal.aborted) identityNow = code; }, () => {});
  }));
  const directory = context.workspace.kind === "team" ? watchPoint(context, members) : undefined;
  const deps = { context, register: () => registerNow, identity: () => identityNow, members: () => directory?.now?.list() };
  followWithdrawnRequests(context);
  return {
    operations: {
      ...writeOps(deps),
      ...readOps(deps),
      importTeamMessages: oldMessageWriter.take, importSoloMessages: oldMessageWriter.take,
      async openMessages(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(messageBoard);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "message.open", text: words.openOffer, action: { label: words.openAction, onPress: open }, lasting: true, arrives: true });
        return { shown: "offered" };
      },
    },
    gives: {
      "message.answers": messageAnswers(deps),
      "message.block": messagesKindCode,
      "message.old": oldMessages(context),
      "message.board": boardView(deps),
      "message.item": messageItemCode(deps),
      "message.proof": messageProofPart(deps),
      "message.new": composeDialog(deps),
      "message.waiting": waitingMessages(deps),
    },
  };
});
