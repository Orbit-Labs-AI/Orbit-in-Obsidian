import { oldTaskWriter, taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { oldTasks } from "./old/import.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context);
  return {
    gives: { "task.item": page(work), "task.old": oldTasks(context) },
    operations: { ...reads(work), ...writes(work), importTeamTasks: oldTaskWriter.take, importSoloTasks: oldTaskWriter.take },
  };
});
