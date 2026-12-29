import { oldTaskWriter, taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { notes } from "./notes.ts";
import { marked } from "./readable.ts";
import { countedTasks } from "./counted.ts";
import { oldTasks } from "./old/import.ts";
import { datedTasks } from "./dated.ts";
import { taskReferences } from "./reference.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { progressTasks, waitingTasks } from "./waiting.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context), notebook = notes(work), item = page(work);
  return {
    gives: { "task.counted": countedTasks, "task.dated": datedTasks(work), "task.item": item, "task.notes": notebook.receive, "task.old": oldTasks(context), "task.progress": progressTasks(work), "task.readable": marked, "task.reference": taskReferences(context, work), "task.waiting": waitingTasks(work, item) },
    follows: notebook.follows,
    operations: { ...reads(work), ...writes(work), ...notebook.operations, importTeamTasks: oldTaskWriter.take, importSoloTasks: oldTaskWriter.take },
  };
});
