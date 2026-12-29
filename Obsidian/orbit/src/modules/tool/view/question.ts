import {
  approvals, canGoAhead, chooseSteps, createApproval, declineSteps, deleteApproval, plans,
  type Approval, type Plan,
} from "../../../contracts/tool.ts";
import {
  agree, type AnyOperation, type Context, type Draw, type Gesture, type ModuleState, type Stay,
} from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, derived, Disclosure, EmptyState, fill, h, menu, mount, Native, PlainField,
  screens, sentence, state, toast, UnfoldingAction,
  type Child, type From, type Line, type Live, type State, type Surface, type Words,
} from "../../../ui/index.ts";
import { drawAskSteps, drawPlanReportBody, drawWorkingPlan, errorWords, operationsMap, type StayedKey, type StayedReason } from "./list.ts";
import {
  agentLabel, both, canAllowNow, collectReasons, countChangesTitle, GUARD_MS,
  hasAlwaysAskReason, hasDestructiveReason, placeOfStep, questionFingerprint, reasonsLine,
  summarizeSteps, toggleSelection, words,
} from "./words.ts";

export interface QuestionCardOptions {
  readonly plan: Live<Plan | undefined>;
  readonly approvals: Live<readonly Approval[]>;
  readonly operations: Live<ReadonlyMap<string, AnyOperation>>;
  readonly inline?: boolean;
}

export function renderQuestionCard(surface: Surface<any, Stay>, options: QuestionCardOptions): () => Child {
  const { stay, screen, life, ground } = surface;
  const { clock } = ground.host;

  const detailsOpen = state(false);
  const showWhy = state(false);
  const declining = state(false);
  const declineNote = state("");
  const trouble = state<Words | null>(null);
  const guardTick = state(0);
  const toggling = state(false);
  const stayed = state<ReadonlyMap<StayedKey, StayedReason>>(new Map());
  const undoSummary = state<Words | null>(null);
  const boxes = new Map<number, State<boolean>>();

  let lastFingerprint = "";
  let readyAt = 0;
  let initializedOpen = false;
  let hadAlwaysAsk = false;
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

  life.effect(() => {
    const plan = options.plan.value;
    if (!plan || plan.state !== "waits") {
      cancelGuard?.();
      cancelGuard = null;
      return;
    }
    const ops = options.operations.value;
    const waitingSteps = plan.steps.filter(step => step.state === "next");
    const alwaysOpen = hasAlwaysAskReason(waitingSteps, ops);
    if (!initializedOpen) {
      detailsOpen.value = alwaysOpen;
      initializedOpen = true;
      hadAlwaysAsk = alwaysOpen;
    } else if (alwaysOpen && !hadAlwaysAsk) {
      detailsOpen.value = true;
      hadAlwaysAsk = true;
    }
    const fingerprint = questionFingerprint(plan);
    if (fingerprint !== lastFingerprint) armGuard(fingerprint);
    for (const [stepNumber, box] of boxes.entries()) {
      const want = plan.chosen.includes(stepNumber);
      if (box.peek() !== want) box.value = want;
    }
  });

  const checkboxFor = (stepNumber: number, checked: boolean): State<boolean> => {
    let box = boxes.get(stepNumber);
    if (!box) {
      box = state(checked);
      boxes.set(stepNumber, box);
    }
    return box;
  };

  const headline = derived((): Words => {
    const plan = options.plan.value;
    if (!plan) return words.noPlan;
    const ops = options.operations.value;
    const active = plan.chosen
      .map(n => plan.steps[n - 1])
      .filter((step): step is Plan["steps"][number] => !!step && step.state === "next");
    return summarizeSteps(agentLabel(plan.agent.id), active, ops);
  });

  const reasonText = derived((): Words | null => {
    const plan = options.plan.value;
    if (!plan || plan.state !== "waits") return null;
    const pending = plan.chosen.length
      ? plan.chosen.map(n => plan.steps[n - 1]).filter((step): step is Plan["steps"][number] => !!step && step.state === "next")
      : plan.steps.filter(step => step.state === "next");
    return reasonsLine(collectReasons(pending));
  });

  const onToggleStep = (stepNumber: number, next: boolean) => {
    const plan = options.plan.peek();
    if (!plan || plan.state !== "waits") return;
    const updated = toggleSelection(plan.steps, plan.chosen, stepNumber, next);
    const press = recentPress;
    recentPress = undefined;
    trouble.value = null;
    toggling.value = true;
    void Promise.resolve(stay.call(chooseSteps, { plan: plan.plan, steps: updated }, { ...press && { press } }))
      .catch(error => {
        trouble.value = errorWords(error);
        const latest = options.plan.peek();
        if (latest) {
          for (const [n, box] of boxes.entries()) box.value = latest.chosen.includes(n);
        }
      })
      .finally(() => {
        toggling.value = false;
      });
  };

  const onAllow = async (from: From) => {
    const plan = options.plan.peek();
    if (!plan) return;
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
    const lines: Line[] = [];

    lines.push({
      id: "tool.decline-note",
      label: words.declineWithNote,
      icon: "message-square",
      section: "other",
      order: 10,
      onPress: () => {
        declining.value = !declining.peek();
      },
    });

    if (plan.why) {
      lines.push({
        id: "tool.why",
        label: showWhy.peek() ? words.hideWhy : words.showWhy,
        icon: "info",
        section: "other",
        order: 20,
        onPress: () => {
          showWhy.value = !showWhy.peek();
        },
      });
    }

    const seenOps = new Set<string>();
    const waitingSteps = plan.steps.filter(step => step.state === "next");
    for (const step of waitingSteps) {
      const op = ops.get(step.operation);
      if (!op || seenOps.has(op.id)) continue;
      seenOps.add(op.id);

      if (canGoAhead(op)) {
        const askRule = rules.find(rule =>
          rule.decision.agent === plan.agent.id
          && rule.decision.rule.kind === "ask"
          && rule.decision.rule.operation === op.id);
        if (askRule) {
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
      }

      for (const kind of ["rights", "limits"] as const) {
        if (!step.because.includes(kind)) continue;
        const place = placeOfStep(step);
        if (!place) continue;
        const exists = rules.some(rule =>
          rule.decision.agent === plan.agent.id
          && rule.decision.rule.kind === kind
          && rule.decision.rule.operation === op.id
          && rule.decision.rule.place === place);
        if (exists) continue;
        lines.push({
          id: `tool.remember.${kind}.${op.id}`,
          label: fill(words.rememberPlace, { name: both(op.name) }),
          icon: "shield-check",
          section: "change",
          order: 20,
          onPress: async from => {
            trouble.value = null;
            try {
              const press = screen.pressed(from.event) as Gesture | undefined;
              await stay.call(
                createApproval,
                { agent: plan.agent.id, rule: { kind, operation: op.id, place } },
                { ...press && { press } },
              );
              toast(ground, { key: `tool-pref-${kind}-${op.id}`, text: words.savedPreference });
            } catch (error) {
              trouble.value = errorWords(error);
            }
          },
        });
      }
    }

    return lines;
  };

  return () => {
    void guardTick.value;
    const plan = options.plan.value;
    if (!plan) return h(EmptyState, { reason: words.noPlan, icon: "list-checks" });

    if (plan.state === "working") {
      return [
        trouble.value && h(AlertBar, {
          key: "working-trouble",
          tone: "warn",
          text: trouble.value,
          onDismiss: () => { trouble.value = null; },
        }),
        drawWorkingPlan(plan, stay, trouble),
      ];
    }

    if (plan.state !== "waits") {
      return [
        trouble.value && h(AlertBar, {
          key: "report-trouble",
          tone: "warn",
          text: trouble.value,
          onDismiss: () => { trouble.value = null; },
        }),
        drawPlanReportBody(surface, plan, options.operations.value, options.approvals.value, stayed, undoSummary, trouble),
      ];
    }

    const ops = options.operations.value;
    const waitingSteps = plan.steps.filter(step => step.state === "next");
    const activeSteps = plan.chosen
      .map(n => plan.steps[n - 1])
      .filter((step): step is Plan["steps"][number] => !!step && step.state === "next");
    const allowCheck = canAllowNow(plan, clock.now(), readyAt);
    const allowBlocked = allowCheck.ok
      ? undefined
      : allowCheck.reason === "empty"
        ? words.selectAtLeastOne
        : allowCheck.reason === "syncing"
          ? words.syncingQuestion
          : undefined;
    const allowTone = hasDestructiveReason(activeSteps) ? "danger" : "main";

    return [
      h(Native, {
        key: `headline-${plan.plan}`,
        mount: (element, own) => {
          const p = element.ownerDocument.createElement("p");
          p.className = "orbit orbit-tool-headline";
          element.append(p);
          own.effect(() => {
            const text = headline.value;
            p.textContent = ground.host.language.value === "zh" ? text[0] : text[1];
          });
        },
      }),
      reasonText.value && h(Native, {
        key: `reason-${plan.plan}`,
        mount: (element, own) => {
          const p = element.ownerDocument.createElement("p");
          p.className = "orbit orbit-tool-reason";
          element.append(p);
          own.effect(() => {
            const text = reasonText.value;
            p.textContent = text ? (ground.host.language.value === "zh" ? text[0] : text[1]) : "";
          });
        },
      }),
      showWhy.value && Boolean(plan.why) && sentence(fill(words.agentReason, { why: [plan.why!, plan.why!] }), {}, "side"),
      trouble.value && h(AlertBar, {
        key: "question-trouble",
        tone: "warn",
        text: trouble.value,
        onDismiss: () => { trouble.value = null; },
      }),
      h(ActionRow, { key: `acts-${plan.plan}`, label: words.actions }, [
        h(Button, {
          key: "allow",
          tone: allowTone,
          label: words.allow,
          blocked: allowBlocked,
          onPress: onAllow,
        }),
        h(Button, {
          key: "dont",
          tone: "quiet",
          label: words.dont,
          onPress: from => onDecline(from),
        }),
        h(UnfoldingAction, {
          key: "more",
          icon: "ellipsis",
          words: "icon",
          label: words.more,
          onPress: menu(moreLines, { label: words.more }),
        }),
      ]),
      declining.value && [
        h(PlainField, {
          key: `decline-field-${plan.plan}`,
          label: words.declineNoteLabel,
          placeholder: words.declineNoteHint,
          kind: "words",
          place: "dialog",
          value: declineNote,
          first: true,
        }),
        h(ActionRow, { key: `decline-acts-${plan.plan}`, label: words.declineNoteLabel }, [
          h(Button, {
            key: "send-decline",
            tone: "quiet",
            label: words.declineSend,
            onPress: from => onDecline(from, declineNote.peek()),
          }),
          h(Button, {
            key: "cancel-decline",
            tone: "quiet",
            label: words.cancel,
            onPress: () => {
              declining.value = false;
              declineNote.value = "";
            },
          }),
        ]),
      ],
      h(Disclosure, {
        key: `steps-${plan.plan}`,
        title: countChangesTitle(waitingSteps.length),
        open: detailsOpen,
      }, [
        Boolean(plan.why) && !showWhy.value && sentence(fill(words.agentReason, { why: [plan.why!, plan.why!] }), {}, "side"),
        drawAskSteps({
          plan,
          operations: ops,
          nameOf: key => stay.nameOf(key),
          checkboxFor,
          onToggle: onToggleStep,
          busy: toggling.value,
        }),
      ]),
    ];
  };
}

export function drawPlanDialog(
  context: Context,
  initialOperations?: () => ReadonlyMap<string, AnyOperation>,
): Draw {
  return (screen, stay) => {
    const host = screen.host ?? (context.has(screens) ? context.use(screens).host : undefined);
    if (!host) return;
    mount(host, screen, stay, surface => {
      const { plan: planKey } = screen.input as { readonly plan: Plan["plan"] };
      const { life, ground } = surface;
      const el = screen.el;
      el.classList.add("orbit-tool-card");
      el.setAttribute("role", "region");
      life.effect(() => {
        const lang = ground.host.language.value;
        el.setAttribute("aria-label", lang === "zh" ? words.region[0] : words.region[1]);
      });

      const rows = surface.live<Plan>(plans, { where: (row: Plan) => row.plan === planKey });
      const rules = surface.live<Approval>(approvals, {});
      const modules = surface.modules<ModuleState>();
      const ops = derived(() => modules.value.length ? operationsMap(modules.value) : (initialOperations?.() ?? new Map<string, AnyOperation>()));
      const current = derived(() => rows.value[0]);

      surface.title(words.dialogTitle);

      const drawCard = renderQuestionCard(surface, {
        plan: current,
        approvals: rules,
        operations: ops,
      });

      return () => drawCard();
    });
  };
}
