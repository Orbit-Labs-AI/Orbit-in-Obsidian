import type { AnswerShown } from "../../../contracts/agent.ts";
import {
  approvals, createApproval, deleteApproval, plans,
  type Approval, type Plan, type Step,
} from "../../../contracts/tool.ts";
import {
  type AnyOperation, type Context, type Draw, type Gesture, type ModuleState, type Stay,
} from "../../../kernel/index.ts";
import {
  AlertBar, derived, Disclosure, fill, h, mount, screens, state, toast,
  type Child, type From, type Opened, type PersonNames, type Words,
} from "../../../ui/index.ts";
import type { Operations } from "./fields.ts";
import { liveReports } from "./history.ts";
import { renderQuestionCard } from "./question.ts";
import { countChangesTitle, rewriteMark, targetOfStep, words } from "./words.ts";
import {
  aside, drawReportSteps, drawUndoControls, drawWorkingPlan, errorWords, labelRegion, operationsMap,
  changeCounts, readerFor, undoFeedback,
} from "./shared.ts";

export { drawAskSteps, drawPlanReportBody, drawReportSteps, drawUndoControls, drawWorkingPlan, errorWords, labelRegion, operationsMap, openTarget } from "./shared.ts";
export type { AskListOptions, ReportListOptions, StayedKey, StayedReason } from "./shared.ts";

function foldedTitleOf(rows: readonly Plan[]): Words {
  const { done, takenBack, total } = changeCounts(rows);
  if (done > 0 && done === total) return countChangesTitle(done);
  if (takenBack > 0 && done === 0) {
    return takenBack === 1 ? words.oneChangeTakenBack : fill(words.changesTakenBack, { n: takenBack });
  }
  if (rows.every(plan => plan.state === "declined")) {
    return total === 1 ? words.oneChangeDeclined : fill(words.changesDeclined, { n: total });
  }
  if (rows.every(plan => plan.state === "over")) return words.changesOver;
  if (done > 0 || rows.some(plan => plan.state === "stopped")) {
    return fill(words.changesPartial, { done, total });
  }
  return countChangesTitle(total);
}

function rewriteSummaryOf(rows: readonly Plan[], stay: Stay, language: "zh" | "en"): Words | undefined {
  for (const plan of rows) {
    for (const step of plan.steps) {
      if (step.rewrites && (step.state === "done" || step.state === "taken-back")) {
        const target = targetOfStep(step, key => stay.nameOf(key), language);
        return rewriteMark(step.rewrites, target?.title);
      }
    }
  }
  return undefined;
}

export function drawBelowAnswer(
  context: Context,
  initialOperations?: () => Operations,
  people?: PersonNames,
): Draw {
  return (screen, stay) => {
    const host = screen.host ?? (context.has(screens) ? context.use(screens).host : undefined);
    if (!host) return;
    mount(host, screen, stay, surface => {
      const { request } = screen.input as AnswerShown;
      const { life, ground } = surface;
      const el = screen.el;
      const saved = surface.live<Plan>(plans, { where: (row: Plan) => row.on === request });
      const modules = surface.modules<ModuleState>();
      const myPlans = liveReports(surface, saved, modules);
      el.classList.add("orbit-tool-card");
      labelRegion(el, life, ground, words.region, () => myPlans.value.length > 0);
      const myApprovals = surface.live<Approval>(approvals, {});
      const ops = derived((): Operations => modules.value.length ? operationsMap(modules.value) : (initialOperations?.() ?? new Map<string, AnyOperation>()));
      const open = state<Opened>(null);
      const sorted = derived(() => [...myPlans.value].sort((a, b) => a.$.made.n - b.$.made.n));
      const finished = derived(() => sorted.value.filter(row => row.state !== "waits" && row.state !== "working"));
      const feedback = undoFeedback(surface, () => finished.value);
      const trouble = state<Words | null>(null);
      const questionCards = new Map<Plan["plan"], () => Child>(), reader = readerFor(stay, people);

      const toggleAsk = async (plan: Plan, step: Step, existing: Approval | undefined, from: From) => {
        trouble.value = null;
        try {
          const press = screen.pressed(from.event) as Gesture | undefined;
          if (existing) {
            await stay.call(deleteApproval, { approval: existing.approval }, { expect: existing.$.revision, ...press && { press } });
          } else {
            await stay.call(createApproval, { agent: plan.agent.id, rule: { kind: "ask", operation: step.operation } }, { ...press && { press } });
          }
          toast(ground, { key: `tool-pref-${step.operation}`, text: words.savedPreference });
        } catch (error) {
          trouble.value = errorWords(error);
        }
      };

      const cardFor = (planKey: Plan["plan"]) => {
        let draw = questionCards.get(planKey);
        if (!draw) {
          const livePlan = derived(() => myPlans.value.find(row => row.plan === planKey));
          draw = renderQuestionCard(surface, {
            plan: livePlan,
            approvals: myApprovals,
            operations: ops,
            reader,
          });
          questionCards.set(planKey, draw);
        }
        return draw;
      };

      return () => {
        if (!sorted.value.length) return null;

        const waitingRows = sorted.value.filter(row => row.state === "waits");
        const workingRows = sorted.value.filter(row => row.state === "working");
        const finishedRows = finished.value;
        const language = ground.host.language.value;
        const blocks: Child[] = [];

        if (trouble.value) {
          blocks.push(h(AlertBar, {
            key: "below-trouble",
            tone: "warn",
            text: trouble.value,
            onDismiss: () => { trouble.value = null; },
          }));
        }

        for (const row of waitingRows) {
          blocks.push(cardFor(row.plan)());
        }

        for (const row of workingRows) {
          blocks.push(drawWorkingPlan(row, stay, trouble));
        }

        if (finishedRows.length > 0) {
          const rewriteNote = rewriteSummaryOf(finishedRows, stay, language);
          const note = feedback.value?.summary ?? rewriteNote;
          blocks.push(h(Disclosure, {
            key: `changes-${request}`,
            label: words.region,
            place: `tool.changes.${request}`,
            open,
            folds: [{
              id: "changes",
              says: foldedTitleOf(finishedRows),
              draw: () => [
                ...finishedRows.flatMap(plan => plan.said
                  ? [aside(fill(words.declinedWithNote, { said: [plan.said, plan.said] }))]
                  : []),
                drawReportSteps({
                  plans: finishedRows,
                  operations: ops.value,
                  approvals: myApprovals.value,
                  stay,
                  language,
                  stayed: feedback.value?.stayed,
                  onError: error => { trouble.value = errorWords(error); },
                  onToggleAsk: toggleAsk,
                }),
                drawUndoControls(surface, finishedRows, { request, plans: finishedRows.map(row => row.plan) }, feedback, trouble),
              ],
            }],
          }));
          if (note) blocks.push(aside(note));
        }

        return blocks;
      };
    });
  };
}
