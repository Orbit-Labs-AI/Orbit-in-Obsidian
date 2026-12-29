import { alphainoModule } from "../../contracts/alphaino.ts";
import { implement } from "../../kernel/index.ts";
import { chatHandlers } from "./chats.ts";
import { chatPage } from "./page/index.ts";
import { Program } from "./program.ts";

export default implement(alphainoModule, async context => {
  const program = await Program.open(context), page = chatPage(context);
  return {
    gives: { "alphaino.driver": program, "alphaino.chat": page.draw },
    operations: { ...chatHandlers(context.me), ...page.operations, sendQuestion: { run: input => program.sendQuestion(input) } },
  };
});
