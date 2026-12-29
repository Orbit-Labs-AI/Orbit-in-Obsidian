import { openPlan, planDialog, plans, toolModule } from "../../contracts/tool.ts";
import { implement, Refusal, type AnyOperation } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { approvalOperations } from "./approvals.ts";
import { Plans } from "./plans.ts";
import { Changes } from "./steps.ts";
import { drawBelowAnswer } from "./view/list.ts";
import { drawPlanDialog } from "./view/question.ts";
import { waitingPlans } from "./view/waiting.ts";

export default implement(toolModule, async context => {
  const book = new Plans(context);
  const changes = await Changes.open(context, book);
  let operations = new Map<string, AnyOperation>();
  context.defer(context.modules(parts => {
    const next = new Map<string, AnyOperation>();
    for (const { of } of parts) {
      for (const op of Object.values(of.operations ?? {})) next.set(op.id, op);
    }
    operations = next;
  }));
  return {
    operations: {
      ...approvalOperations,
      ...book.operations,
      openPlan: async ({ plan }, eye) => {
        const row = eye.get(plans, plan);
        if (!row) throw new Refusal("no-plan", openPlan.refuses["no-plan"]);
        if (eye.by.agent || !context.has(screens)) return { shown: "none" as const };
        await context.use(screens).open(planDialog, { plan });
        return { shown: "dialog" as const };
      },
      runSteps: { run: (input, run) => changes.run({ ...input, run, key: run.key, on: null }, run.signal) },
    },
    gives: {
      "tool.steps-here": changes,
      "tool.waiting": waitingPlans(context, () => operations),
      [planDialog.id]: drawPlanDialog(context, () => operations),
      "tool.changes": { draw: drawBelowAnswer(context, () => operations) },
    },
  };
});
