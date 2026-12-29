import { memoryModule } from "../../contracts/memory.ts";
import { implement } from "../../kernel/index.ts";
import { besideQuestion } from "./along.ts";
import { forgetting } from "./forget.ts";
import { entryWrites } from "./entries.ts";
import { sourceLooks } from "./looks.ts";
import { entryReads } from "./read.ts";

export default implement(memoryModule, context => {
  const { check, setLook } = sourceLooks(context);
  return {
    operations: { ...entryWrites(context, check), ...entryReads(context, check), ...forgetting, setLook },
    gives: { "memory.along": besideQuestion(context) },
  };
});
