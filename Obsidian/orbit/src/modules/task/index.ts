import { taskModule } from "../../contracts/task.ts";
import { implement } from "../../kernel/index.ts";
import { reads } from "./read.ts";
import { Work } from "./work.ts";
import { writes } from "./write.ts";

export default implement(taskModule, context => {
  const work = new Work(context);
  return {
    operations: { ...reads(work), ...writes(work) },
  };
});
