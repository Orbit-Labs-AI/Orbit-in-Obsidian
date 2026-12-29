import { alphainoModule } from "../../contracts/alphaino.ts";
import { implement } from "../../kernel/index.ts";
import { Program } from "./program.ts";

export default implement(alphainoModule, async context => {
  const program = await Program.open(context);
  return { gives: { "alphaino.driver": program }, operations: { sendQuestion: { run: input => program.sendQuestion(input) } } };
});
