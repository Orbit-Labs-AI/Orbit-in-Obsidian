import { memoryModule } from "../../contracts/memory.ts";
import { implement } from "../../kernel/index.ts";
import { entryWrites } from "./entries.ts";
import { entryReads } from "./read.ts";

export default implement(memoryModule, context => ({
  operations: {
    ...entryWrites(context),
    ...entryReads(context),
  },
}));
