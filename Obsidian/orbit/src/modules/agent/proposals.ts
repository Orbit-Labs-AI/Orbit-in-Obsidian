import {
  applyProposal, cannot, dismissProposal, drivers, proposals, recordProposal,
  type AgentChangeOutcome, type AgentChangeRequest, type AnswerShown, type DriverData, type Permit, type ProposalRow, type ProposedStep, type RunKey,
} from "../../contracts/agent.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import {
  agentEntry, digest, Refusal, undo, type AnyOperation, type Context, type Draw, type Gesture, type Key, type Of, type Revision, type Speaker, type Stay, type Tx,
} from "../../kernel/index.ts";
import {
  ActionRow, Button, fill, h, mount, sentence, state, StateMark, toast,
  type Child, type From, type Host, type KernelScreen, type Surface, type Words,
} from "../../ui/index.ts";

export interface ProposeRun {
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly agent: string;
  readonly outer: Speaker;
  readonly permit?: Permit | undefined;
  readonly signal: AbortSignal;
}

const proposalWords = {
  ready: ["建议的修改", "Proposed changes"],
  applied: ["已采纳建议的修改", "Proposed changes applied"],
  apply: ["采纳修改", "Apply changes"],
  dismiss: ["忽略", "Dismiss"],
  undo: ["撤销", "Undo"],
  undone: ["已撤销修改", "Changes undone"],
  appliedToast: ["已采纳 {n} 项修改", "Applied {n} changes"],
  dismissed: ["已忽略建议", "Proposal dismissed"],
} as const satisfies Record<string, Words>;

export class ProposalManager {
  readonly #context: Context;
  readonly #operations = new Map<string, AnyOperation>();
  readonly #recording = new Set<Key<"proposal">>();
  readonly #applying = new Set<Key<"proposal">>();

  constructor(context: Context) {
    this.#context = context;
    context.defer(context.modules(parts => {
      this.#operations.clear();
      const sends = new Set(parts.flatMap(({ of }) => (of.gives ?? []).flatMap(gift =>
        gift.to === drivers && "data" in gift ? [(gift.data as DriverData).sends] : [])));
      for (const { of } of parts) {
        for (const op of Object.values(of.operations ?? {})) {
          if (!sends.has(op)) this.#operations.set(op.id, op);
        }
      }
    }));
  }

  async propose(runInfo: ProposeRun, input: AgentChangeRequest): Promise<AgentChangeOutcome> {
    if (!input.steps.length || input.steps.length > 50) {
      throw new Refusal("invalid", { zh: "至少需要一项建议修改，且最多 50 项", en: "At least one proposed change is required, and at most 50" });
    }
    if (runInfo.signal.aborted) throw cannot("over");

    const entry = this.#context.use(agentEntry);
    const prepared: ProposedStep[] = [];
    for (const step of input.steps) {
      const op = this.#operations.get(step.operation);
      if (!op || op.does === "read" || ("silent" in op && op.silent)) {
        throw new Refusal("not-a-change", { zh: "这个操作不能作为建议修改", en: "This operation cannot be proposed as a change" });
      }
      if (op.agent === "never") {
        throw new Refusal("person-only", { zh: "这个操作只能由本人亲自完成，不能作为修改建议", en: "This operation can only be done directly by the person and cannot be proposed" });
      }
      const checked = op.input.check(step.input, "input");
      let says: { readonly zh: string; readonly en: string } = op.name;
      try {
        const preview = await runInfo.outer.call(op, checked, {
          dry: true,
          ...(step.expect ? { expect: step.expect.map(v => v as Revision) } : {}),
          signal: runInfo.signal,
        });
        if (runInfo.permit && (preview.plan?.private || entry.drew(runInfo.outer))) {
          throw new Refusal("not-allowed", { zh: "建议修改不能引用私密来源", en: "A proposed change cannot expose private sources" });
        }
        if (preview.plan?.says) says = preview.plan.says;
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (runInfo.permit && (error.code === "not-allowed" || entry.drew(runInfo.outer))) {
          throw new Refusal("not-allowed", { zh: "建议修改不能引用私密来源", en: "A proposed change cannot expose private sources" });
        }
        if (error.code !== "person-only" && error.code !== "not-allowed") throw error;
        const nameOf = (k: string) => k;
        if (op.says) {
          const zh = op.says(checked, "zh", nameOf);
          const en = op.says(checked, "en", nameOf);
          says = { zh: typeof zh === "string" ? zh : op.name.zh, en: typeof en === "string" ? en : op.name.en };
        }
      }
      prepared.push({
        operation: op.id,
        input: step.input,
        ...(step.expect && { expect: [...step.expect] }),
        says,
      });
    }

    const proposal = `proposal:${digest(JSON.stringify([runInfo.request, runInfo.run, input.key]))}` as Key<"proposal">;
    const existing = this.#context.get(proposals, proposal);
    if (!existing) {
      this.#recording.add(proposal);
      try {
        await this.#context.work.run({ lane: "now", from: this.#context.own, signal: runInfo.signal }, async caller => {
          await caller.call(recordProposal, {
            proposal,
            request: runInfo.request,
            run: runInfo.run,
            agent: runInfo.agent,
            ...(input.why && { why: input.why }),
            steps: prepared,
          });
        });
      } finally {
        this.#recording.delete(proposal);
      }
    }

    return {
      plan: proposal,
      state: "proposed",
      proposal,
      steps: prepared.map(() => ({ state: "next", out: null, why: null })),
      said: null,
    };
  }

  get operations() {
    return {
      recordProposal: (tx: Tx, input: Of<typeof recordProposal.input>): void => {
        if (!this.#recording.has(input.proposal)) throw cannot("over");
        const existing = tx.get(proposals, input.proposal);
        if (existing) {
          if (input.appliedActs) tx.change(proposals, input.proposal, { state: "applied", appliedActs: [...input.appliedActs] });
          return;
        }
        if (!input.request || !input.agent || !input.steps) throw cannot("over");
        tx.create(proposals, {
          request: input.request,
          ...(input.run && { run: input.run }),
          agent: input.agent,
          ...(input.why && { why: input.why }),
          steps: [...input.steps],
          state: "open",
        }, { key: input.proposal });
      },
      dismissProposal: (tx: Tx, { proposal }: Of<typeof dismissProposal.input>): void => {
        if (tx.by.agent || tx.by.person !== this.#context.me) {
          throw new Refusal("not-trusted", dismissProposal.refuses["not-trusted"]);
        }
        const row = tx.get(proposals, proposal);
        if (!row || row.state !== "open") throw new Refusal("already-applied", dismissProposal.refuses["already-applied"]);
        tx.change(proposals, proposal, { state: "dismissed" });
      },
      applyProposal: {
        run: async ({ proposal }: Of<typeof applyProposal.input>, speaker: Speaker): Promise<Of<typeof applyProposal.output>> => {
          if (speaker.by.agent || speaker.by.person !== this.#context.me) {
            throw new Refusal("not-trusted", applyProposal.refuses["not-trusted"]);
          }
          const row = this.#context.get(proposals, proposal);
          if (!row) throw new Refusal("not-found", applyProposal.refuses["not-found"]);
          if (row.state !== "open" || this.#applying.has(proposal)) {
            throw new Refusal("already-applied", applyProposal.refuses["already-applied"]);
          }
          this.#applying.add(proposal);
          const acts: string[] = [];
          try {
            for (const [index, step] of row.steps.entries()) {
              const op = this.#operations.get(step.operation);
              if (!op || op.does === "read" || ("silent" in op && op.silent) || op.agent === "never") {
                throw new Refusal("not-allowed", { zh: "当前无法执行这项建议修改", en: "This proposed change cannot be applied now" });
              }
              const res = await speaker.call(op, step.input, {
                key: `${proposal}/${index + 1}`,
                ...(step.expect ? { expect: step.expect.map(v => v as Revision) } : {}),
                signal: speaker.signal,
              });
              if (res.act) acts.push(res.act);
            }
            this.#recording.add(proposal);
            try {
              await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => {
                await caller.call(recordProposal, { proposal, appliedActs: acts });
              });
            } finally {
              this.#recording.delete(proposal);
            }
            return { proposal, applied: row.steps.length, acts };
          } finally {
            this.#applying.delete(proposal);
          }
        },
      },
    };
  }
}

export function drawProposals(around: () => { readonly host: Host }): Draw {
  return (screen, stay) => {
    const { host } = around();
    mount(host, screen, stay, surface => proposalsView(surface));
  };
}

function proposalsView({ screen, stay, live, ground }: Surface<KernelScreen, Stay>): () => Child {
  const { request } = screen.input as AnswerShown;
  const rows = live<ProposalRow>(proposals, () => ({ where: (row: ProposalRow) => row.request === request && row.state !== "dismissed" }));
  const trouble = state<Words | null>(null);
  const busy = state<string | null>(null);

  const run = (key: string, fn: (press: Gesture | undefined) => PromiseLike<unknown>) => async ({ event }: From): Promise<void> => {
    if ((event as UIEvent).detail > 1 || busy.peek() === key) return;
    trouble.value = null;
    busy.value = key;
    try {
      await fn(screen.pressed(event) as Gesture | undefined);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      trouble.value = [error.says.zh, error.says.en];
    } finally {
      if (busy.peek() === key) busy.value = null;
    }
  };

  return () => rows.value.flatMap(row => {
    const isOpen = row.state === "open";
    const summary = row.steps.map(step => ground.host.language.value === "zh" ? step.says.zh : step.says.en).join("; ");
    const acts = row.appliedActs ?? [];
    return [
      h(ActionRow, { key: row.proposal, label: isOpen ? proposalWords.ready : proposalWords.applied },
        h(StateMark, { state: isOpen ? "waiting" : "done", label: isOpen ? proposalWords.ready : proposalWords.applied }),
        sentence(["{text}", "{text}"], { text: [summary, summary] }, "side"),
        isOpen && h(Button, {
          key: "apply",
          tone: "main",
          label: proposalWords.apply,
          onPress: run(row.proposal, async press => {
            const { out } = await stay.call(applyProposal, { proposal: row.proposal }, { press });
            toast(ground, { key: `apply ${row.proposal}`, text: fill(proposalWords.appliedToast, { n: out.applied }) });
          }),
        }),
        isOpen && h(Button, {
          key: "dismiss",
          label: proposalWords.dismiss,
          onPress: run(`dismiss:${row.proposal}`, async press => {
            await stay.call(dismissProposal, { proposal: row.proposal }, { expect: row.$.revision, press });
            toast(ground, { key: `dismiss ${row.proposal}`, text: proposalWords.dismissed });
          }),
        }),
        !isOpen && acts.length > 0 && h(Button, {
          key: "undo",
          icon: "undo-2",
          label: proposalWords.undo,
          onPress: run(`undo:${row.proposal}`, async press => {
            for (const act of [...acts].reverse()) {
              await stay.call(undo, { act }, { key: `back/${act}`, press });
            }
            toast(ground, { key: `undo ${row.proposal}`, text: proposalWords.undone });
          }),
        }),
      ),
      trouble.value && sentence(["{why}", "{why}"], { why: trouble.value }, "side"),
    ];
  });
}
