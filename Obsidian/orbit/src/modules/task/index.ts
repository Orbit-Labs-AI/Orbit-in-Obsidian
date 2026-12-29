import { foundTasks } from "./found.ts";
import { oldTaskWriter, taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { taskKindCode, taskTagNamesSource } from "./blocks.ts";
import { countedTasks } from "./counted.ts";
import { oldTasks } from "./old/import.ts";
import { datedTasks } from "./dated.ts";
import { taskReferences } from "./reference.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { progressTasks, waitingTasks } from "./waiting.ts";
import { taskMoves } from "./follow-move.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const moving = taskMoves();
  const work = new Work(context), item = page(work);
  return {
    gives: { "task.block": taskKindCode, "task.block-tags": taskTagNamesSource(context), "task.counted": countedTasks, "task.dated": datedTasks(work), "task.follow-move": moving.follow, "task.found": foundTasks(context), "task.item": item, "task.old": oldTasks(context), "task.progress": progressTasks(work), "task.reference": taskReferences(context, work), "task.waiting": waitingTasks(work, item) },
    operations: { ...reads(work), ...writes(work), followTask: moving.write, importTeamTasks: oldTaskWriter.take, importSoloTasks: oldTaskWriter.take },
  };
});
