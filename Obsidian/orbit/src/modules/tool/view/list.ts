import { stopRequest, type AnswerShown } from "../../../contracts/agent.ts";
import { openThread } from "../../../contracts/comment.ts";
import { openItem, openNote } from "../../../contracts/detail.ts";
import {
  approvals, canGoAhead, createApproval, deleteApproval, plans, staysBecause, undoSteps,
  type Approval, type Plan, type Step,
} from "../../../contracts/tool.ts";
import {
  Refusal, type AnyOperation, type Context, type Draw, type Gesture, type Key, type ModuleState, type Stay,
} from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Checkbox, derived, Diff, Disclosure, fill, h, ItemLink, mount, Native, PropertyList,
  screens, sentence, state, StateMark, toast, UnfoldingAction,
  type Child, type From, type KernelScreen, type Live, type Opened, type Property, type State, type Surface, type Words,
} from "../../../ui/index.ts";
import {
  both, collectReasons, countChangesTitle, directDependencies, fieldsOfStep, planStateWords,
  reasonsLine, rewriteMark, stayedReasonWords, stepStateWords, targetOfStep, words,
} from "./words.ts";

export type StayedKey = `${Plan["plan"]}:${number}`;
export type StayedReason = keyof typeof staysBecause;
export interface CardDrawerOptions {
  readonly plan: Live<Plan | undefined>;
  readonly approvals: Live<readonly Approval[]>;
  readonly operations: Live<ReadonlyMap<string, AnyOperation>>;
  readonly inline?: boolean;
}
export type CardDrawer = (surface: Surface<KernelScreen, Stay>, options: CardDrawerOptions) => () => Child;

export function drawTextEl(
  key: string,
  tag: "h2" | "p",
  className: string,
  ground: Surface<KernelScreen, Stay>["ground"],
  read: () => Words | null | undefined,
  attrs?: Readonly<Record<string, string>>,
): Child {
  return h(Native, {
    key,
    mount: (element, own) => {
      const node = element.ownerDocument.createElement(tag);
      node.className = className;
      if (attrs) for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
      element.append(node);
      own.effect(() => {
        const text = read();
        node.textContent = text ? (ground.host.language.value === "zh" ? text[0] : text[1]) : "";
      });
    },
  });
}

export function operationsMap(parts: readonly ModuleState[]): ReadonlyMap<string, AnyOperation> {
  const map = new Map<string, AnyOperation>();
  for (const { of } of parts) {
    for (const op of Object.values(of.operations ?? {})) map.set(op.id, op);
  }
  return map;
}

const STEP_MARK: Readonly<Record<Step["state"], "todo" | "running" | "done" | "canceled" | "failed">> = {
  next: "todo",
  doing: "running",
  done: "done",
  "left-out": "canceled",
  failed: "failed",
  unclear: "failed",
  "taken-back": "canceled",
};

export function openTarget(
  stay: Stay,
  target: NonNullable<ReturnType<typeof targetOfStep>>,
  beside: boolean,
  onError: (error: unknown) => void,
): void {
  const run = target.openKind === "note"
    ? stay.call(openNote, { file: target.key as Key<"file">, ...beside && { beside: true } })
    : target.openKind === "thread"
      ? stay.call(openThread, { thread: target.key as Key<"thread"> })
      : stay.call(openItem, { item: target.key });
  void Promise.resolve(run).catch(onError);
}

export function labelRegion(
  el: HTMLElement,
  life: Surface<KernelScreen, Stay>["life"],
  ground: Surface<KernelScreen, Stay>["ground"],
  label: Words,
  active?: () => boolean,
): void {
  const id = `orbit-tool-region-${crypto.randomUUID().slice(0, 8)}`;
  const hiddenLabel = el.ownerDocument.createElement("span");
  hiddenLabel.className = "orbit";
  hiddenLabel.id = id;
  hiddenLabel.hidden = true;
  life.effect(() => {
    const shown = active ? active() : true;
    const lang = ground.host.language.value;
    if (shown) {
      hiddenLabel.textContent = lang === "zh" ? label[0] : label[1];
      if (!hiddenLabel.isConnected) el.append(hiddenLabel);
      el.setAttribute("role", "region");
      el.setAttribute("aria-labelledby", id);
    } else {
      hiddenLabel.remove();
      el.removeAttribute("role");
      el.removeAttribute("aria-labelledby");
    }
  });
  life.own(() => {
    hiddenLabel.remove();
    el.removeAttribute("role");
    el.removeAttribute("aria-labelledby");
  });
}

export function errorWords(error: unknown): Words {
  if (error instanceof Refusal) return both(error.says);
  const text = error instanceof Error ? error.message : String(error);
  return fill(words.failedGeneric, { why: [text, text] });
}

export interface AskListOptions {
  readonly plan: Plan;
  readonly operations: ReadonlyMap<string, AnyOperation>;
  readonly nameOf?: (key: Key) => string;
  readonly checkboxFor: (stepNumber: number, checked: boolean) => State<boolean>;
  readonly onToggle: (stepNumber: number, next: boolean) => void;
  readonly busy: boolean;
}

export function drawAskSteps({ plan, operations, nameOf, checkboxFor, onToggle, busy }: AskListOptions): Child {
  const deps = directDependencies(plan.steps);
  const doneBefore = plan.steps.filter(step => step.state === "done").length;
  const rows: Child[] = [];

  if (doneBefore > 0) {
    rows.push(sentence(
      doneBefore === 1 ? words.priorDoneOne : fill(words.priorDone, { n: doneBefore }),
      {},
      "side",
    ));
  }

  for (let index = 0; index < plan.steps.length; index += 1) {
    const step = plan.steps[index]!;
    if (step.state !== "next") continue;
    const stepNumber = index + 1;
    const isChecked = plan.chosen.includes(stepNumber);
    const box = checkboxFor(stepNumber, isChecked);
    const reqs = deps.get(stepNumber);
    const reason = reasonsLine(step.because);
    const fields = fieldsOfStep(step, operations, nameOf);
    const properties: readonly Property[] = fields.map(field => ({
      id: field.id,
      name: field.label,
      draw: field.value,
    }));

    const noteParts: Words[] = [];
    if (reqs?.length) {
      const joined = reqs.join(", ");
      const joinedZh = reqs.join("、");
      noteParts.push(fill(words.dependsOn, { steps: [joinedZh, joined] }));
    }
    if (reason) noteParts.push(reason);
    const note: Words | undefined = noteParts.length
      ? [noteParts.map(([zh]) => zh).join(" "), noteParts.map(([, en]) => en).join(" ")]
      : undefined;

    rows.push(h(Checkbox, {
      key: `step-${stepNumber}`,
      label: both(step.says),
      checked: box,
      note,
      blocked: busy ? words.syncingQuestion : undefined,
      onChange: next => onToggle(stepNumber, next),
    }));

    if (step.rewrites) {
      rows.push(sentence(rewriteMark(step.rewrites), {}, "side"));
    }

    if (properties.length > 0) {
      rows.push(h(PropertyList, {
        key: `fields-${stepNumber}`,
        label: words.stepFields,
        properties,
      }));
    }

    if (step.texts) {
      rows.push(h(Diff, {
        key: `diff-${stepNumber}`,
        before: step.texts.before,
        after: step.texts.after,
      }));
    }
  }

  return rows;
}

export interface ReportListOptions {
  readonly plans: readonly Plan[];
  readonly operations: ReadonlyMap<string, AnyOperation>;
  readonly approvals: readonly Approval[];
  readonly stay: Stay;
  readonly language: "zh" | "en";
  readonly stayed: ReadonlyMap<StayedKey, StayedReason>;
  readonly onError: (error: unknown) => void;
  readonly onToggleAsk: (plan: Plan, step: Step, existing: Approval | undefined, from: From) => Promise<void>;
}

export function drawReportSteps({
  plans: rows,
  operations,
  approvals: rules,
  stay,
  language,
  stayed,
  onError,
  onToggleAsk,
}: ReportListOptions): Child {
  const children: Child[] = [];
  for (const plan of rows) {
    for (let index = 0; index < plan.steps.length; index += 1) {
      const step = plan.steps[index]!;
      const stepNumber = index + 1;
      const keyPrefix = `${plan.plan}-${stepNumber}`;
      const target = step.state === "done" || step.state === "taken-back"
        ? targetOfStep(step, key => stay.nameOf(key), language)
        : null;
      const op = operations.get(step.operation);
      const canAskPref = op ? canGoAhead(op) : false;
      const existingAsk = canAskPref
        ? rules.find(rule => rule.decision.agent === plan.agent.id
          && rule.decision.rule.kind === "ask"
          && rule.decision.rule.operation === step.operation)
        : undefined;
      const stayReason = stayed.get(`${plan.plan}:${stepNumber}`);
      const showMark = step.state !== "done" || !target;

      children.push(h(ActionRow, {
        key: `row-${keyPrefix}`,
        label: both(step.says),
      }, [
        showMark && h(StateMark, {
          key: `mark-${keyPrefix}`,
          state: STEP_MARK[step.state],
          label: stepStateWords(step.state),
        }),
        target
          ? h(ItemLink, {
            key: `link-${keyPrefix}`,
            title: target.title,
            to: target.to,
            hang: true,
            onOpen: beside => openTarget(stay, target, beside, onError),
          })
          : sentence(["{says}", "{says}"], { says: both(step.says) }),
        canAskPref && op && h(UnfoldingAction, {
          key: `pref-${keyPrefix}`,
          icon: existingAsk ? "bell-off" : "bell",
          words: "unfold",
          label: existingAsk
            ? fill(words.withoutAsking, { name: both(op.name) })
            : fill(words.askFirstKind, { name: both(op.name) }),
          onPress: from => onToggleAsk(plan, step, existingAsk, from),
        }),
      ]));

      if (step.rewrites) {
        children.push(sentence(rewriteMark(step.rewrites, target?.title), {}, "side"));
      }
      if (step.why) {
        children.push(sentence(["{why}", "{why}"], { why: both(step.why) }, "side"));
      }
      if (stayReason) {
        children.push(sentence(stayedReasonWords(stayReason), {}, "side"));
      }
      if (step.texts) {
        const diffTitle = step.rewrites ? words.seeRewriteDiff : words.seeNoteDiff;
        const texts = step.texts;
        children.push(h(Disclosure, {
          key: `diff-${keyPrefix}`,
          label: diffTitle,
          place: `tool.diff.${keyPrefix}`,
          folds: [{
            id: "diff",
            says: diffTitle,
            draw: () => h(Diff, { before: texts.before, after: texts.after }),
          }],
        }));
      }
    }
  }
  return children;
}

export function drawUndoControls(
  surface: Surface<KernelScreen, Stay>,
  rows: readonly Plan[],
  target: { readonly request: Plan["on"] & string; readonly plans?: readonly Plan["plan"][] } | { readonly plan: Plan["plan"] },
  stayed: State<ReadonlyMap<StayedKey, StayedReason>>,
  summary: State<Words | null>,
  trouble: State<Words | null>,
): Child {
  const { stay, screen } = surface;
  if (!surface.may(undoSteps as AnyOperation, target).yes) return null;
  const allSteps = rows.flatMap(plan => plan.steps);
  const doneCount = allSteps.filter(step => step.state === "done").length;
  const takenBackCount = allSteps.filter(step => step.state === "taken-back").length;
  if (doneCount === 0 && takenBackCount === 0) return null;

  const runUndo = async (again: boolean, from: From) => {
    trouble.value = null;
    try {
      const press = screen.pressed(from.event) as Gesture | undefined;
      const input = again ? { ...target, again: true } : target;
      const { out } = await stay.call(undoSteps, input, { ...press && { press } });
      const nextStayed = new Map<StayedKey, StayedReason>();
      for (const item of out.stayed) nextStayed.set(`${item.plan}:${item.step}`, item.why);
      stayed.value = nextStayed;
      if (again) {
        summary.value = out.back === 1 ? words.broughtBackOne : fill(words.broughtBackAll, { back: out.back });
      } else if (out.back === 0 && out.stayed.length > 0) {
        summary.value = words.allStayed;
      } else if (out.stayed.length > 0) {
        summary.value = fill(words.takenBackSummary, { back: out.back, stayed: out.stayed.length });
      } else if (out.back > 0) {
        summary.value = out.back === 1 ? words.takenBackOne : fill(words.takenBackAll, { back: out.back });
      }
    } catch (error) {
      trouble.value = errorWords(error);
    }
  };

  return h(ActionRow, { key: "undo-controls", label: words.actions }, [
    doneCount > 0
      ? h(Button, {
        key: "take-back",
        icon: "undo-2",
        tone: "quiet",
        label: doneCount === 1 ? words.takeBackOne : fill(words.takeBackAll, { n: doneCount }),
        onPress: from => runUndo(false, from),
      })
      : h(Button, {
        key: "bring-back",
        icon: "redo-2",
        tone: "quiet",
        label: takenBackCount === 1 ? words.bringBackOne : fill(words.bringBackAll, { n: takenBackCount }),
        onPress: from => runUndo(true, from),
      }),
  ]);
}

function foldedTitleOf(rows: readonly Plan[]): Words {
  const allSteps = rows.flatMap(plan => plan.steps);
  const done = allSteps.filter(step => step.state === "done").length;
  const takenBack = allSteps.filter(step => step.state === "taken-back").length;
  const total = allSteps.length;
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

export function drawWorkingPlan(
  plan: Plan,
  stay: Stay,
  trouble: State<Words | null>,
): Child {
  const total = plan.steps.length;
  const done = plan.steps.filter(step => step.state === "done").length;
  const active = plan.steps.find(step => step.state === "doing");
  const failed = plan.steps.find(step => step.state === "failed" || step.state === "unclear");
  const currentSays = active ? both(active.says) : words.workingFallback;

  return [
    h(ActionRow, {
      key: `working-${plan.plan}`,
      label: words.region,
      end: plan.on
        ? h(Button, {
          key: "stop",
          icon: "circle-stop",
          tone: "quiet",
          label: words.stop,
          onPress: async () => {
            trouble.value = null;
            try { await stay.call(stopRequest, { request: plan.on! }); }
            catch (error) { trouble.value = errorWords(error); }
          },
        })
        : undefined,
    }, [
      h(StateMark, { key: "mark", state: "running", label: currentSays }),
    ]),
    sentence(fill(words.progress, { done, total }), {}, "side"),
    failed?.why && sentence(["{why}", "{why}"], { why: both(failed.why) }, "side"),
  ];
}

export function drawBelowAnswer(
  context: Context,
  renderCard: CardDrawer,
  initialOperations?: () => ReadonlyMap<string, AnyOperation>,
): Draw {
  return (screen, stay) => {
    const host = screen.host ?? (context.has(screens) ? context.use(screens).host : undefined);
    if (!host) return;
    mount(host, screen, stay, surface => {
      const { request } = screen.input as AnswerShown;
      const { life, ground } = surface;
      const el = screen.el;
      const myPlans = surface.live<Plan>(plans, { where: (row: Plan) => row.on === request });
      el.classList.add("orbit-tool-card");
      labelRegion(el, life, ground, words.region, () => myPlans.value.length > 0);
      const myApprovals = surface.live<Approval>(approvals, {});
      const modules = surface.modules<ModuleState>();
      const ops = derived(() => modules.value.length ? operationsMap(modules.value) : (initialOperations?.() ?? new Map<string, AnyOperation>()));
      const open = state<Opened>(null);
      const stayed = state<ReadonlyMap<StayedKey, StayedReason>>(new Map());
      const undoSummary = state<Words | null>(null);
      const trouble = state<Words | null>(null);
      const questionCards = new Map<Plan["plan"], () => Child>();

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
          draw = renderCard(surface, {
            plan: livePlan,
            approvals: myApprovals,
            operations: ops,
            inline: true,
          });
          questionCards.set(planKey, draw);
        }
        return draw;
      };

      return () => {
        const sorted = [...myPlans.value].sort((a, b) => a.$.made.n - b.$.made.n);
        if (!sorted.length) return null;

        const waitingRows = sorted.filter(row => row.state === "waits");
        const workingRows = sorted.filter(row => row.state === "working");
        const finishedRows = sorted.filter(row => row.state !== "waits" && row.state !== "working");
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
          const note = undoSummary.value ?? rewriteNote;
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
                  ? [sentence(fill(words.declinedWithNote, { said: [plan.said, plan.said] }), {}, "side")]
                  : []),
                drawReportSteps({
                  plans: finishedRows,
                  operations: ops.value,
                  approvals: myApprovals.value,
                  stay,
                  language,
                  stayed: stayed.value,
                  onError: error => { trouble.value = errorWords(error); },
                  onToggleAsk: toggleAsk,
                }),
                drawUndoControls(surface, finishedRows, { request, plans: finishedRows.map(row => row.plan) }, stayed, undoSummary, trouble),
              ],
            }],
          }));
          if (note) blocks.push(sentence(note, {}, "side"));
        }

        return blocks;
      };
    });
  };
}

export function drawPlanReportBody(
  surface: Surface<KernelScreen, Stay>,
  plan: Plan,
  operations: ReadonlyMap<string, AnyOperation>,
  rules: readonly Approval[],
  stayed: State<ReadonlyMap<StayedKey, StayedReason>>,
  undoSummary: State<Words | null>,
  trouble: State<Words | null>,
): Child {
  const { stay, ground, screen } = surface;
  const language = ground.host.language.value;
  const toggleAsk = async (row: Plan, step: Step, existing: Approval | undefined, from: From) => {
    trouble.value = null;
    try {
      const press = screen.pressed(from.event) as Gesture | undefined;
      if (existing) {
        await stay.call(deleteApproval, { approval: existing.approval }, { expect: existing.$.revision, ...press && { press } });
      } else {
        await stay.call(createApproval, { agent: row.agent.id, rule: { kind: "ask", operation: step.operation } }, { ...press && { press } });
      }
      toast(ground, { key: `tool-pref-${step.operation}`, text: words.savedPreference });
    } catch (error) {
      trouble.value = errorWords(error);
    }
  };
  const reasons = reasonsLine(collectReasons(plan.steps));
  return [
    drawTextEl(`report-headline-${plan.plan}`, "p", "orbit orbit-tool-headline", ground, () => planStateWords(plan.state)),
    Boolean(plan.said) && sentence(fill(words.declinedWithNote, { said: [plan.said!, plan.said!] }), {}, "side"),
    undoSummary.value && sentence(["{summary}", "{summary}"], { summary: undoSummary.value }, "side"),
    plan.state === "over" && reasons && sentence(["{reason}", "{reason}"], { reason: reasons }, "side"),
    drawReportSteps({
      plans: [plan],
      operations,
      approvals: rules,
      stay,
      language,
      stayed: stayed.value,
      onError: error => { trouble.value = errorWords(error); },
      onToggleAsk: toggleAsk,
    }),
    drawUndoControls(surface, [plan], { plan: plan.plan }, stayed, undoSummary, trouble),
  ];
}
