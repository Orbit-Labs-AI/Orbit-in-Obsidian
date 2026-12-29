import { alphainoModule } from "../../contracts/alphaino.ts";
import { implement } from "../../kernel/index.ts";
import { chatHandlers } from "./chats.ts";
import { drawSources } from "./page/sources.ts";
import { Program } from "./program.ts";
import { sourceHandlers } from "./sources.ts";

export default implement(alphainoModule, async context => {
  const program = await Program.open(context);
  return {
    gives: {
      "alphaino.driver": program,
      "alphaino.sources": drawSources(context),
    },
    operations: {
      ...chatHandlers(context.me),
      ...sourceHandlers(context),
      sendQuestion: { run: input => program.sendQuestion(input) },
    },
  };
});
