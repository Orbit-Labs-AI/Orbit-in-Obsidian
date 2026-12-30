import { alphainoModule } from "../../contracts/alphaino.ts";
import { undoSteps } from "../../contracts/tool.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { chatHandlers } from "./chats.ts";
import { createAlphainoChatDependents, createAlphainoEraseCopy, createAlphainoTurnDependents } from "./erase-copy.ts";
import { createKeptPassage } from "./kept-passage.ts";
import { drawAlong } from "./page/attach.ts";
import { chatPage } from "./page/index.ts";
import { drawList } from "./page/list.ts";
import { drawSources } from "./page/sources.ts";
import { usesOf } from "./page/use.ts";
import { Program } from "./program.ts";
import { sourceHandlers } from "./sources.ts";

export default implement(alphainoModule, async (context, caller) => {
  const kept = createKeptPassage(() => context.has(screens) ? context.use(screens) : null);
  context.defer(() => kept.dispose());
  const program = await Program.open(context, caller), page = chatPage(context, { list: drawList, along: drawAlong, passages: kept.passages, uses: usesOf });
  return {
    gives: {
      "alphaino.driver": program, "alphaino.chat": page.draw, "alphaino.asked-about": kept.marks, "alphaino.sources": drawSources(context),
      "alphaino.erase-chat-dependents": createAlphainoChatDependents(context),
      "alphaino.erase-copies": createAlphainoEraseCopy(context),
      "alphaino.erase-turn-dependents": createAlphainoTurnDependents(context),
    },
    operations: {
      ...chatHandlers(context.me, context.workspace.kind === "team"),
      ...page.operations,
      ...sourceHandlers(context),
      sendQuestion: { run: (input, from) => program.sendQuestion(input, from) },
      undoRun: { run: async (input, from) => (await from.call(undoSteps, input)).out },
    },
  };
});
