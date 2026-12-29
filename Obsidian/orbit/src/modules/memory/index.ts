import { memoryModule } from "../../contracts/memory.ts";
import { implement } from "../../kernel/index.ts";
import { besideQuestion } from "./along.ts";
import { forgetting } from "./forget.ts";
import { checkedWriter } from "./automatic.ts";
import { entryWrites } from "./entries.ts";
import { sourceLooks } from "./looks.ts";
import { teamEntries } from "./team.ts";
import { entryReads } from "./read.ts";

export default implement(memoryModule, context => {
  const { check, setLook, placeNow } = sourceLooks(context);
  const { operations, publicSources } = teamEntries(context);
  const writes = entryWrites(context, check, publicSources), checked = checkedWriter(context, placeNow);
  return {
    operations: {
      ...writes, ...entryReads(context, check), ...forgetting(context), ...operations, setLook,
      createEntry: checked(writes.createEntry), replaceEntry: checked(writes.replaceEntry),
    },
    gives: { "memory.along": besideQuestion(context) },
  };
});
