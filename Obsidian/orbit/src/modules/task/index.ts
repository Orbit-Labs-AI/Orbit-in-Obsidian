import { oldTaskWriter, taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { countedTasks } from "./counted.ts";
import { oldTasks } from "./old/import.ts";
import { datedTasks } from "./dated.ts";
import { ofProject } from "./of-project.ts";
import { page, sourcesOf } from "./page.ts";
import { taskReferences } from "./reference.ts";
import { reads } from "./read.ts";
import { progressTasks, waitingTasks } from "./waiting.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context), sources = sourcesOf(work), item = page(work, sources);
  return {
    gives: { "task.counted": countedTasks, "task.dated": datedTasks(work), "task.item": item, "task.of-project": ofProject(sources.of), "task.old": oldTasks(context), "task.progress": progressTasks(work), "task.reference": taskReferences(context, work), "task.waiting": waitingTasks(work, item) },
    operations: { ...reads(work), ...writes(work), importTeamTasks: oldTaskWriter.take, importSoloTasks: oldTaskWriter.take },
  };
});
