import { alphainoModule } from "../../contracts/alphaino.ts";
import { implement } from "../../kernel/index.ts";
import { chatHandlers } from "./chats.ts";
import { createAlphainoChatDependents, createAlphainoEraseCopy, createAlphainoTurnDependents } from "./erase-copy.ts";
import { Program } from "./program.ts";

export default implement(alphainoModule, async context => {
  const program = await Program.open(context);
  return {
    gives: {
      "alphaino.driver": program,
      "alphaino.erase-chat-dependents": createAlphainoChatDependents(context),
      "alphaino.erase-copies": createAlphainoEraseCopy(context),
      "alphaino.erase-turn-dependents": createAlphainoTurnDependents(context),
    },
    operations: { ...chatHandlers(context.me), sendQuestion: { run: (input, from) => program.sendQuestion(input, from.by) } },
  };
});
