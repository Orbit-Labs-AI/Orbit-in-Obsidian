import { approvalsPart, connectDialog, openPlan, planDialog, plans, programsPart, toolModule } from "../../contracts/tool.ts";
import { implement, Refusal, type AnyOperation, type ModuleState } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { approvalOperations } from "./approvals.ts";
import { Plans } from "./plans.ts";
import { Changes } from "./steps.ts";
import { drawApprovalsPart } from "./view/approvals.ts";
import { drawConnectDialog } from "./view/connect.ts";
import { drawBelowAnswer } from "./view/list.ts";
import { drawProgramsPart, saveSkillHandler } from "./view/programs.ts";
import { drawPlanDialog } from "./view/question.ts";
import { waitingPlans } from "./view/waiting.ts";

export default implement(toolModule, async context => {
  const book = new Plans(context);
  const changes = await Changes.open(context, book);
  let operations = new Map<string, AnyOperation>();
  let moduleStates: readonly ModuleState[] = [];
  context.defer(context.modules(parts => {
    moduleStates = parts;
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
      saveSkill: saveSkillHandler(context),
    },
    gives: {
      [approvalsPart.id]: drawApprovalsPart(() => operations),
      "tool.changes": { draw: drawBelowAnswer(context, () => operations) },
      [connectDialog.id]: drawConnectDialog(context, () => moduleStates),
      [planDialog.id]: drawPlanDialog(context, () => operations),
      [programsPart.id]: drawProgramsPart(context),
      "tool.steps-here": changes,
      "tool.waiting": waitingPlans(context, () => operations),
    },
  };
});
