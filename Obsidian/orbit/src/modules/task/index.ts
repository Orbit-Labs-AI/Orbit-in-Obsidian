import { taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { notes } from "./notes.ts";
import { marked } from "./readable.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context), notebook = notes(work);
  return {
    gives: { "task.item": page(work), "task.notes": notebook.receive, "task.readable": marked },
    operations: { ...reads(work), ...writes(work), ...notebook.operations },
  };
});
