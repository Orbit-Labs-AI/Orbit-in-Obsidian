import { taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { taskReferences } from "./reference.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context);
  return {
    gives: { "task.item": page(work), "task.reference": taskReferences(context) },
    operations: { ...reads(work), ...writes(work) },
  };
});
