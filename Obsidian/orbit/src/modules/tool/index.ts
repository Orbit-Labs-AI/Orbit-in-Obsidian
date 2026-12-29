import { toolModule } from "../../contracts/tool.ts";
import { implement } from "../../kernel/index.ts";
import { approvalOperations } from "./approvals.ts";
import { Plans } from "./plans.ts";
import { Changes } from "./steps.ts";

export default implement(toolModule, async context => {
  const plans = new Plans(context);
  const changes = await Changes.open(context, plans);
  return {
    operations: {
      ...approvalOperations, ...plans.operations,
      runSteps: { run: (input, run) => changes.run({ ...input, run, key: run.key, on: null }, run.signal) },
    },
    gives: { "tool.steps-here": changes },
  };
});
