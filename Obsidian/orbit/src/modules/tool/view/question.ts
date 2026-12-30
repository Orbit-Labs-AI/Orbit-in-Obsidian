import {
  approvals, canGoAhead, chooseSteps, declineSteps, deleteApproval, plans,
  type Approval, type Plan,
} from "../../../contracts/tool.ts";
import {
  agree, type AnyOperation, type Context, type Draw, type Gesture, type ModuleState, type Screen, type Stay,
} from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, derived, EmptyState, fill, h, menu, mount, screens, state, toast, UnfoldingAction,
  WritingField, type Child, type From, type Line, type Live, type PersonNames, type State, type Surface, type Words,
} from "../../../ui/index.ts";
import { questionTitle, type Operations, type Reader } from "./fields.ts";
import { liveReports } from "./history.ts";
import { aside, drawAskSteps, drawPlanReportBody, drawWorkingPlan, errorWords, labelRegion, operationsMap, readerFor, textNode, undoFeedback } from "./shared.ts";
import {
  agentLabel, both, canAllowNow, collectReasons, GUARD_MS,
  hasDestructiveReason, isForGood, questionFingerprint, reasonsLine,
  toggleSelection, words,
} from "./words.ts";

export interface QuestionCardOptions {
  readonly plan: Live<Plan | undefined>;
  readonly approvals: Live<readonly Approval[]>;
  readonly operations: Live<Operations>;
  readonly reader: Reader;
  /** In a window of its own what is asked is the title of the window. */
  readonly titled?: boolean;
}

const next = (plan: Plan) => plan.steps.filter(step => step.state === "next");

/** What an agent wants to change, for the person to allow: what is asked, why, every change open, and the decision at the foot. */
export function renderQuestionCard(surface: Surface<Screen, Stay>, options: QuestionCardOptions): () => Child {
  const { stay, screen, life, ground } = surface;
  const { clock } = ground.host;

  const declining = state(false);
  const declineNote = state("");
  const trouble = state<Words | null>(null);
  const guardTick = state(0);
  const all = state(false);
  const feedback = undoFeedback(surface, () => options.plan.value ? [options.plan.value] : []);
  const boxes = new Map<number, State<boolean>>();
  /** What the person has ticked, until the plan holds it. */
  let wanted: readonly number[] | null = null;

  let lastFingerprint = "";
  let readyAt = 0;
  let cancelGuard: (() => void) | null = null;
  let recentPress: Gesture | undefined;

  const rememberPress = (event: Event) => {
    const press = screen.pressed(event) as Gesture | undefined;
    if (press) recentPress = press;
  };
  life.on(screen.el, "click", rememberPress, { capture: true });
  life.on(screen.el, "keydown", rememberPress, { capture: true });

  const armGuard = (fingerprint: string) => {
    lastFingerprint = fingerprint;
    readyAt = clock.now() + GUARD_MS;
    cancelGuard?.();
    cancelGuard = life.after(GUARD_MS, () => {
      cancelGuard = null;
      guardTick.value += 1;
    });
  };

  const boxFor = (stepNumber: number, checked: boolean): State<boolean> => {
    let box = boxes.get(stepNumber);
    if (!box) boxes.set(stepNumber, box = state(checked));
    return box;
  };
  const tick = (plan: Plan, chosen: readonly number[]) => {
    for (const index of plan.steps.keys()) {
      const box = boxFor(index + 1, chosen.includes(index + 1));
      if (box.peek() !== chosen.includes(index + 1)) box.value = chosen.includes(index + 1);
    }
  };

  life.effect(() => {
    const plan = options.plan.value;
    if (!plan || plan.state !== "waits") {
      cancelGuard?.();
      cancelGuard = null;
      return;
    }
    const fingerprint = questionFingerprint(plan);
    if (fingerprint !== lastFingerprint) armGuard(fingerprint);
    tick(plan, wanted ?? plan.chosen);
  });

  const headline = derived((): Words => {
    const plan = options.plan.value;
    return plan ? questionTitle(agentLabel(plan.agent.id), next(plan), options.operations.value, options.reader) : words.noPlan;
  });
  if (options.titled) surface.title(derived((): Words => options.plan.value?.state === "waits" ? headline.value : words.dialogTitle));

  const onToggleStep = (stepNumber: number, on: boolean) => {
    const plan = options.plan.peek();
    if (!plan || plan.state !== "waits") return;
    const mine = toggleSelection(plan.steps, wanted ?? plan.chosen, stepNumber, on), press = recentPress;
    recentPress = undefined;
    trouble.value = null;
    wanted = mine;
    tick(plan, mine);
    void Promise.resolve(stay.call(chooseSteps, { plan: plan.plan, steps: mine }, { ...press && { press } }))
      .catch(error => { trouble.value = errorWords(error); })
      .finally(() => {
        if (wanted !== mine) return;
        wanted = null;
        if (trouble.peek() === words.syncingQuestion) trouble.value = null;
        const latest = options.plan.peek();
        if (latest) tick(latest, latest.chosen);
      });
  };

  const onAllow = async (from: From) => {
    const plan = options.plan.peek();
    if (!plan) return;
    if (wanted) { trouble.value = words.syncingQuestion; return; }
    const check = canAllowNow(plan, clock.now(), readyAt);
    if (!check.ok) {
      if (check.reason === "empty") trouble.value = words.selectAtLeastOne;
      else if (check.reason === "syncing") trouble.value = words.syncingQuestion;
      return;
    }
    trouble.value = null;
    try {
      const press = screen.pressed(from.event) as Gesture | undefined;
      const { out } = await stay.call(agree, { questions: check.questions }, { ...press && { press } });
      if (out.answers.some(answer => answer.status === "plan-changed")) {
        trouble.value = words.changedSinceLooked;
        armGuard(questionFingerprint(options.plan.peek() ?? plan));
      }
    } catch (error) {
      trouble.value = errorWords(error);
      armGuard(questionFingerprint(options.plan.peek() ?? plan));
    }
  };

  const onDecline = async (from: From, said?: string) => {
    const plan = options.plan.peek();
    if (!plan || plan.state !== "waits") return;
    trouble.value = null;
    try {
      const press = screen.pressed(from.event) as Gesture | undefined;
      const trimmed = said?.trim();
      await stay.call(
        declineSteps,
        trimmed ? { plan: plan.plan, said: trimmed } : { plan: plan.plan },
        { ...press && { press } },
      );
      declining.value = false;
      declineNote.value = "";
    } catch (error) {
      trouble.value = errorWords(error);
    }
  };

  const moreLines = (): readonly Line[] => {
    const plan = options.plan.peek();
    if (!plan || plan.state !== "waits") return [];
    const ops = options.operations.peek();
    const rules = options.approvals.peek();
    const lines: Line[] = [{
      id: "tool.decline-note",
      label: words.declineWithNote,
      icon: "message-square",
      section: "other",
      order: 10,
      onPress: () => {
        declining.value = true;
        life.frame(() => screen.el.querySelector<HTMLElement>(".orbit-writing-field [contenteditable], .orbit-writing-field textarea")?.focus());
      },
    }];

    const seenOps = new Set<string>();
    for (const step of next(plan)) {
      const op = ops.get(step.operation);
      if (!op || seenOps.has(op.id)) continue;
      seenOps.add(op.id);
      const askRule = canGoAhead(op) && rules.find(rule =>
        rule.decision.agent === plan.agent.id
        && rule.decision.rule.kind === "ask"
        && rule.decision.rule.operation === op.id);
      if (!askRule) continue;
      lines.push({
        id: `tool.without-asking.${op.id}`,
        label: fill(words.withoutAsking, { name: both(op.name) }),
        icon: "check-check",
        section: "change",
        order: 10,
        onPress: async from => {
          trouble.value = null;
          try {
            const press = screen.pressed(from.event) as Gesture | undefined;
            await stay.call(deleteApproval, { approval: askRule.approval }, { expect: askRule.$.revision, ...press && { press } });
            toast(ground, { key: `tool-pref-${op.id}`, text: words.savedPreference });
          } catch (error) {
            trouble.value = errorWords(error);
          }
        },
      });
    }
    return lines;
  };

  const troubleBar = (key: string): Child => trouble.value && h(AlertBar, {
    key,
    tone: "warn",
    text: trouble.value,
    onDismiss: () => { trouble.value = null; },
  });

  return () => {
    void guardTick.value;
    const plan = options.plan.value;
    if (!plan) return h(EmptyState, { reason: words.noPlan, icon: "list-checks" });
    if (plan.state === "working") return [troubleBar("working-trouble"), drawWorkingPlan(plan, stay, trouble)];
    if (plan.state !== "waits") return [
      troubleBar("report-trouble"),
      drawPlanReportBody(surface, plan, options.operations.value, options.approvals.value, feedback, trouble),
    ];

    const waiting = next(plan), chosen = waiting.filter(step => plan.chosen.includes(plan.steps.indexOf(step) + 1));
    const reasons = collectReasons(waiting), mild = reasonsLine(reasons.filter(reason => !isForGood(reason))), grave = reasonsLine(reasons.filter(isForGood));
    const allowCheck = canAllowNow(plan, clock.now(), readyAt);
    const allowBlocked = allowCheck.ok || allowCheck.reason === "guard" || allowCheck.reason === "over"
      ? undefined
      : allowCheck.reason === "empty" ? words.selectAtLeastOne : words.syncingQuestion;

    return [
      !options.titled && textNode(`headline-${plan.plan}`, "p", "orbit orbit-tool-headline", ground, () => headline.value),
      Boolean(plan.why) && aside(fill(words.agentReason, { why: [plan.why!, plan.why!] })),
      mild && aside(mild),
      grave && textNode(`reason-${plan.plan}`, "p", "orbit orbit-tool-reason", ground, () => reasonsLine(collectReasons(next(options.plan.value ?? plan)).filter(isForGood))),
      drawAskSteps({
        plan,
        ground,
        said: reasonsLine(reasons),
        operations: options.operations.value,
        reader: options.reader,
        all: all.value,
        onAll: () => { all.value = true; },
        checkboxFor: boxFor,
        onToggle: onToggleStep,
      }),
      troubleBar("question-trouble"),
      declining.value && h(WritingField, {
        key: `decline-field-${plan.plan}`,
        label: words.declineNoteLabel,
        placeholder: words.declineNoteHint,
        value: declineNote,
        first: true,
      }),
      declining.value
        ? h(ActionRow, { key: `acts-${plan.plan}`, label: words.declineNoteLabel }, [
          h(Button, { key: "send-decline", tone: "main", label: words.declineSend, onPress: from => onDecline(from, declineNote.peek()) }),
          h(Button, { key: "cancel-decline", label: words.cancel, onPress: () => { declining.value = false; declineNote.value = ""; } }),
        ])
        : h(ActionRow, {
          key: `acts-${plan.plan}`,
          label: words.actions,
          end: h(UnfoldingAction, { key: "more", icon: "ellipsis", words: "icon", label: words.more, onPress: menu(moreLines, { label: words.more }) }),
        }, [
          h(Button, {
            key: "allow",
            tone: hasDestructiveReason(chosen) ? "danger" : "main",
            label: !chosen.length || chosen.length === waiting.length ? words.allow : chosen.length === 1 ? words.allowOne : fill(words.allowSome, { n: chosen.length }),
            blocked: allowBlocked,
            onPress: onAllow,
          }),
          h(Button, { key: "dont", label: words.dont, onPress: from => onDecline(from) }),
        ]),
    ];
  };
}

export function drawPlanDialog(
  context: Context,
  initialOperations?: () => Operations,
  people?: PersonNames,
): Draw {
  return (screen, stay) => {
    const host = screen.host ?? (context.has(screens) ? context.use(screens).host : undefined);
    if (!host) return;
    mount(host, screen, stay, surface => {
      const { plan: planKey } = screen.input as { readonly plan: Plan["plan"] };
      const { life, ground } = surface;
      const el = screen.el;
      el.classList.add("orbit-tool-card");
      labelRegion(el, life, ground, words.region);

      const rows = surface.live<Plan>(plans, { where: (row: Plan) => row.plan === planKey });
      const rules = surface.live<Approval>(approvals, {});
      const modules = surface.modules<ModuleState>();
      const ops = derived((): Operations => modules.value.length ? operationsMap(modules.value) : (initialOperations?.() ?? new Map<string, AnyOperation>()));
      const reports = liveReports(surface, rows, modules);
      const current = derived(() => reports.value[0]);

      const drawCard = renderQuestionCard(surface, {
        plan: current,
        approvals: rules,
        operations: ops,
        reader: readerFor(stay, people),
        titled: true,
      });

      return () => drawCard();
    });
  };
}
