import { taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { countedTasks } from "./counted.ts";
import { datedTasks } from "./dated.ts";
import { taskReferences } from "./reference.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { waitingTasks } from "./waiting.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context), item = page(work);
  return {
    gives: { "task.counted": countedTasks, "task.dated": datedTasks(work), "task.item": item, "task.reference": taskReferences(context), "task.waiting": waitingTasks(work, item) },
    operations: { ...reads(work), ...writes(work) },
  };
});
