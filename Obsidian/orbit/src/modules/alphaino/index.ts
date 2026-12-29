import { alphainoModule } from "../../contracts/alphaino.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { chatHandlers } from "./chats.ts";
import { createKeptPassage } from "./kept-passage.ts";
import { drawAlong } from "./page/attach.ts";
import { chatPage } from "./page/index.ts";
import { drawList } from "./page/list.ts";
import { Program } from "./program.ts";

export default implement(alphainoModule, async context => {
  const kept = createKeptPassage(() => context.has(screens) ? context.use(screens) : null);
  context.defer(() => kept.dispose());
  const program = await Program.open(context), page = chatPage(context, { list: drawList, along: drawAlong, passages: kept.passages });
  return {
    gives: { "alphaino.driver": program, "alphaino.chat": page.draw, "alphaino.asked-about": kept.marks },
    operations: { ...chatHandlers(context.me), ...page.operations, sendQuestion: { run: input => program.sendQuestion(input) } },
  };
});
