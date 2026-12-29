import { alphainoModule } from "../../contracts/alphaino.ts";
import { implement } from "../../kernel/index.ts";
import { chatHandlers } from "./chats.ts";
import { Program } from "./program.ts";

export default implement(alphainoModule, async context => {
  const program = await Program.open(context);
  return { gives: { "alphaino.driver": program }, operations: { ...chatHandlers(context.me), sendQuestion: { run: (input, from) => program.sendQuestion(input, from.by) } } };
});
