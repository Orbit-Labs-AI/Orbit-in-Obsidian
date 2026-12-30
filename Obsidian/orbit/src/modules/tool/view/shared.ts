import {
  canGoAhead, createApproval, deleteApproval, plans, staysBecause, undoSteps,
  type Approval, type Plan, type Step,
} from "../../../contracts/tool.ts";
import { openThread } from "../../../contracts/comment.ts";
import { openItem, openNote } from "../../../contracts/detail.ts";
import { stopRequest } from "../../../contracts/agent.ts";
import {
  Refusal, type AnyOperation, type Gesture, type Key, type ModuleState, type Screen, type Stay,
} from "../../../kernel/index.ts";
import {
  ActionRow, Button, Checkbox, Diff, Disclosure, fill, h, ItemLink, Native, pair, PropertyList, sentence, state,
  StateMark, toast, UnfoldingAction,
  type Child, type From, type PersonNames, type State, type Surface, type Words,
} from "../../../ui/index.ts";
import { fitsTitle, readChange, type KnownOperation, type Operations, type Reader } from "./fields.ts";
import {
  both, collectReasons, isForGood, planStateWords,
  reasonsLine, rewriteMark, stayedReasonWords, stepStateWords, targetOfStep, words,
} from "./words.ts";

export type StayedKey = `${Plan["plan"]}:${number}`;
export type StayedReason = keyof typeof staysBecause;

/** Every operation of the modules, with the names that its module gives to the fields of its records. */
export function operationsMap(parts: readonly ModuleState[]): Operations {
  const map = new Map<string, KnownOperation>();
  for (const { of } of parts) {
    for (const op of Object.values(of.operations ?? {})) map.set(op.id, of.labels ? { ...op, labels: of.labels } : op);
  }
  return map;
}

export const readerFor = (stay: Stay, people?: PersonNames): Reader => ({
  nameOf: key => stay.nameOf(key),
  person: people && (id => pair(people.listed(id, stay))),
  team: stay.workspace?.kind === "team",
});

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

const nextRegionId = (() => {
  let seq = 0;
  return (): string => `orbit-tool-region-${++seq}`;
})();

export function labelRegion(
  el: HTMLElement,
  life: Surface<Screen, Stay>["life"],
  ground: Surface<Screen, Stay>["ground"],
  label: Words,
  active?: () => boolean,
): void {
  const id = nextRegionId();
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

export function textNode(
  key: string,
  tag: "h2" | "p",
  className: string,
  ground: Surface<Screen, Stay>["ground"],
  text: () => Words | null | undefined,
  attrs: readonly (readonly [string, string])[] = [],
): Child {
  return h(Native, {
    key,
    mount: (element, own) => {
      const node = element.ownerDocument.createElement(tag);
      node.className = className;
      for (const [name, value] of attrs) node.setAttribute(name, value);
      element.append(node);
      own.effect(() => {
        const shown = text();
        node.textContent = shown ? (ground.host.language.value === "zh" ? shown[0] : shown[1]) : "";
      });
    },
  });
}

/** A quiet line. What people and agents have written goes in as a value, so a brace in it stays a brace. */
export const aside = (text: Words): Child => sentence(["{text}", "{text}"], { text }, "side");

const LISTED = 8;

export interface AskListOptions {
  readonly plan: Plan;
  readonly ground: Surface<Screen, Stay>["ground"];
  /** The reason that stands above all changes. Only where every one of them waits for just that reason does a change leave it out. */
  readonly said: Words | null;
  readonly operations: Operations;
  readonly reader?: Reader | undefined;
  /** Whether the changes after the first eight are drawn too. */
  readonly all?: boolean | undefined;
  readonly onAll?: (() => void) | undefined;
  readonly checkboxFor: (stepNumber: number, checked: boolean) => State<boolean>;
  readonly onToggle: (stepNumber: number, next: boolean) => void;
}

/** The changes that a person decides about, open and in their order. What nobody can take back is among the first, wherever it stands. */
export function drawAskSteps({ plan, ground, said, operations, reader = {}, all = true, onAll, checkboxFor, onToggle }: AskListOptions): Child {
  const doneBefore = plan.steps.filter(step => step.state === "done").length;
  const waiting = plan.steps.flatMap((step, index) => step.state === "next" ? [{ step, number: index + 1 }] : []);
  const isShared = waiting.every(({ step }) => reasonsLine(collectReasons([step]))?.[1] === said?.[1]), alone = waiting.length === 1;
  const known: Reader = { ...reader, change: number => { const step = plan.steps[number - 1]; return step && readChange(step, operations, reader).head; } };
  const shown = all || waiting.length <= LISTED + 1 ? waiting : waiting.filter(({ step }, index) => index < LISTED || step.because.some(isForGood));
  const rows: Child[] = [];

  if (doneBefore > 0) rows.push(aside(doneBefore === 1 ? words.priorDoneOne : fill(words.priorDone, { n: doneBefore })));

  for (const { step, number } of shown) {
    const { head, fields, also } = readChange(step, operations, known);
    const reasons = isShared ? [] : step.because.filter(reason => reason !== "kind"), mild = reasonsLine(reasons.filter(reason => !isForGood(reason))), grave = reasonsLine(reasons.filter(isForGood));
    if (!alone) rows.push(h(Checkbox, {
      key: `step-${number}`,
      label: head,
      checked: checkboxFor(number, plan.chosen.includes(number)),
      note: mild ?? undefined,
      first: number === shown[0]!.number,
      onChange: next => onToggle(number, next),
    }));
    else if (!fitsTitle(head)) rows.push(sentence(["{what}", "{what}"], { what: head }));
    if (grave) rows.push(textNode(`grave-${number}`, "p", "orbit orbit-tool-reason", ground, () => grave));
    rows.push(...also.map(aside));
    if (step.rewrites) rows.push(aside(rewriteMark(step.rewrites)));
    if (fields.length > 0) rows.push(h(PropertyList, {
      key: `fields-${number}`,
      label: head,
      properties: fields.map(({ id, label, value }) => ({ id, name: label, draw: value })),
    }));
    if (step.texts) {
      const { before, after } = step.texts, says = step.rewrites ? words.seeRewriteDiff : words.seeNoteDiff;
      rows.push(alone ? h(Diff, { key: `diff-${number}`, before, after }) : h(Disclosure, {
        key: `diff-${number}`, label: head, place: `tool.diff.${plan.plan}-${number}`,
        folds: [{ id: "diff", says, draw: () => h(Diff, { before, after }) }],
      }));
    }
  }

  if (shown.length < waiting.length) rows.push(h(Button, { key: "all", icon: "chevron-down", label: fill(words.showMore, { n: waiting.length - shown.length }), onPress: () => onAll?.() }));
  return rows;
}

export interface ReportListOptions {
  readonly plans: readonly Plan[];
  readonly operations: Operations;
  readonly approvals: readonly Approval[];
  readonly stay: Stay;
  readonly language: "zh" | "en";
  readonly stayed: ReadonlyMap<StayedKey, StayedReason> | undefined;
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
      const stayReason = stayed?.get(`${plan.plan}:${stepNumber}`);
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
        children.push(aside(rewriteMark(step.rewrites, target?.title)));
      }
      if (step.why) {
        children.push(aside(both(step.why)));
      }
      if (stayReason) {
        children.push(aside(stayedReasonWords(stayReason)));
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

export function changeCounts(rows: readonly Plan[]) {
  const steps = rows.flatMap(row => row.steps);
  return {
    total: steps.length,
    done: steps.filter(step => step.state === "done").length,
    takenBack: steps.filter(step => step.state === "taken-back").length,
  };
}

interface UndoFeedback {
  readonly after: ReadonlyMap<Plan["plan"], Plan | undefined>;
  readonly stayed: ReadonlyMap<StayedKey, StayedReason>;
  readonly summary: Words;
}

export function undoFeedback(surface: Surface<Screen, Stay>, visible: () => readonly Plan[]) {
  const feedback = state<UndoFeedback | null>(null);
  surface.life.effect(() => {
    const reports = visible();
    const result = feedback.peek();
    if (!result) return;
    const changed = reports.some(row => {
      const saved = result.after.get(row.plan);
      return !saved || saved.$.revision !== row.$.revision || row.steps.some((step, i) => step.state !== saved.steps[i]?.state);
    });
    if (changed || reports.length !== result.after.size) feedback.value = null;
  });
  return feedback;
}

export function drawUndoControls(
  surface: Surface<Screen, Stay>,
  rows: readonly Plan[],
  target: { readonly request: Plan["on"] & string; readonly plans: readonly Plan["plan"][] } | { readonly plan: Plan["plan"] },
  feedback: State<UndoFeedback | null>,
  trouble: State<Words | null>,
): Child {
  const { stay, screen } = surface;
  if (!surface.may(undoSteps as AnyOperation, target).yes) return null;
  const { done: doneCount, takenBack: takenBackCount } = changeCounts(rows);
  if (doneCount === 0 && takenBackCount === 0) return null;

  const runUndo = async (again: boolean, from: From) => {
    trouble.value = null;
    try {
      const press = screen.pressed(from.event) as Gesture | undefined;
      const input = again ? { ...target, again: true } : target;
      const { out } = await stay.call(undoSteps, input, { ...press && { press } });
      const stayed = new Map<StayedKey, StayedReason>();
      for (const item of out.stayed) stayed.set(`${item.plan}:${item.step}`, item.why);
      let summary: Words | null = null;
      if (again && out.back > 0) {
        summary = out.back === 1 ? words.broughtBackOne : fill(words.broughtBackAll, { back: out.back });
      } else if (out.back === 0 && out.stayed.length > 0) {
        summary = words.allStayed;
      } else if (out.stayed.length > 0) {
        summary = fill(words.takenBackSummary, { back: out.back, stayed: out.stayed.length });
      } else if (out.back > 0) {
        summary = out.back === 1 ? words.takenBackOne : fill(words.takenBackAll, { back: out.back });
      }
      const after = new Map(rows.map(row => [row.plan, stay.get(plans, row.plan)]));
      feedback.value = summary ? { after, stayed, summary } : null;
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
    failed?.why && aside(both(failed.why)),
  ];
}

export function drawPlanReportBody(
  surface: Surface<Screen, Stay>,
  plan: Plan,
  operations: Operations,
  rules: readonly Approval[],
  feedback: State<UndoFeedback | null>,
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
    textNode(`report-headline-${plan.plan}`, "p", "orbit orbit-tool-headline", ground, () => planStateWords(plan.state)),
    Boolean(plan.said) && aside(fill(words.declinedWithNote, { said: [plan.said!, plan.said!] })),
    feedback.value && aside(feedback.value.summary),
    plan.state === "over" && reasons && aside(reasons),
    drawReportSteps({
      plans: [plan],
      operations,
      approvals: rules,
      stay,
      language,
      stayed: feedback.value?.stayed,
      onError: error => { trouble.value = errorWords(error); },
      onToggleAsk: toggleAsk,
    }),
    drawUndoControls(surface, [plan], { plan: plan.plan }, feedback, trouble),
  ];
}
