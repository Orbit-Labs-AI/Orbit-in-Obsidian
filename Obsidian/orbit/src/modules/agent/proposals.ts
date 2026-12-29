import {
  applyProposal, cannot, dismissProposal, drivers, proposals, recordProposal, undoProposal,
  type AgentChangeOutcome, type AgentChangeRequest, type AnswerShown, type DriverData, type Permit, type ProposalRow, type ProposedStep, type RunKey,
} from "../../contracts/agent.ts";
import { notePath, patchNote } from "../../contracts/docmodel.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import {
  agentEntry, digest, Refusal, undo, type AnyOperation, type Context, type Draw, type Gesture, type Json, type Key, type Of, type Revision, type Speaker, type Stay, type Tx,
} from "../../kernel/index.ts";
import {
  ActionRow, Button, fill, h, mount, sentence, state, StateMark, toast,
  type Child, type From, type Host, type KernelScreen, type Surface, type Words,
} from "../../ui/index.ts";
import { watchPoint } from "../../shared/points.ts";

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
  partial: ["部分已采纳", "Partially applied"],
  applied: ["已采纳修改", "Changes applied"],
  apply: ["采纳修改", "Apply changes"],
  dismiss: ["忽略", "Dismiss"],
  undo: ["撤销", "Undo"],
  undone: ["已撤销修改", "Changes undone"],
  appliedToast: ["已采纳 {n} 项修改", "Applied {n} changes"],
  dismissed: ["已忽略建议", "Proposal dismissed"],
} as const satisfies Record<string, Words>;
const PRIVATE_ERR = { zh: "建议修改不能引用私密来源", en: "A proposed change cannot expose private sources" };
const NO_CHANGE_ERR = { zh: "这个操作不能作为建议修改", en: "This operation cannot be proposed as a change" };
const PERSON_ERR = { zh: "只能由本人亲自完成，不能作为修改建议", en: "Only the person can do this directly" };
const expectOpt = (expect?: readonly string[] | null) => expect ? { expect: expect.map(v => v as Revision) } : {};
type ChangeOp = Exclude<AnyOperation, { readonly does: "read" }>;
const isChangeOp = (op: AnyOperation | undefined): op is ChangeOp => Boolean(op && op.does !== "read" && !("silent" in op && op.silent));

export class ProposalManager {
  readonly #context: Context;
  readonly #operations = new Map<string, AnyOperation>();
  readonly #recording = new Map<Key<"proposal">, () => boolean>();
  readonly #applying = new Set<Key<"proposal">>();
  readonly #register: { readonly now: FileRegister | undefined };

  constructor(context: Context) {
    this.#context = context;
    this.#register = watchPoint(context, fileRegister);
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
    if (!input.steps.length || input.steps.length > 50) throw new Refusal("invalid", NO_CHANGE_ERR);
    if (runInfo.signal.aborted) throw cannot("over");
    const entry = this.#context.use(agentEntry), prepared: ProposedStep[] = [];
    let staysPrivate = true;
    const drewPrivate = (): boolean => {
      if (!entry.drew(runInfo.outer)) return false;
      if (runInfo.permit || this.#inTeam && !staysPrivate) throw new Refusal("not-allowed", PRIVATE_ERR);
      return true;
    };
    for (const step of input.steps) {
      const op = this.#operations.get(step.operation);
      if (!isChangeOp(op)) throw new Refusal("not-a-change", NO_CHANGE_ERR);
      if (op.agent === "never") throw new Refusal("person-only", PERSON_ERR);
      const checked = op.input.check(step.input, "input");
      let says: { readonly zh: string; readonly en: string } = op.name, isPrivate: boolean;
      try {
        const { plan } = await runInfo.outer.call(op, checked, { dry: true, ...expectOpt(step.expect), signal: runInfo.signal });
        if (runInfo.permit && plan?.private) throw new Refusal("not-allowed", PRIVATE_ERR);
        isPrivate = this.#isPrivate(op, checked, plan);
        if (plan?.says) says = plan.says;
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (runInfo.permit && (error.code === "not-allowed" || entry.drew(runInfo.outer))) throw new Refusal("not-allowed", PRIVATE_ERR);
        if (error.code !== "person-only" && error.code !== "not-allowed") throw error;
        isPrivate = this.#inTeam && await this.#ownerKeepsPrivate(op, checked, step.expect, runInfo.signal);
        const nameOf = (k: string) => k;
        if (op.says) {
          const zh = op.says(checked, "zh", nameOf);
          const en = op.says(checked, "en", nameOf);
          says = { zh: typeof zh === "string" ? zh : op.name.zh, en: typeof en === "string" ? en : op.name.en };
        }
      }
      staysPrivate &&= isPrivate;
      drewPrivate();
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
      this.#recording.set(proposal, drewPrivate);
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
      recordProposal: (tx: Tx, { proposal, request, run, agent, why, steps, state: st, appliedActs }: Of<typeof recordProposal.input>): void => {
        const drewPrivate = this.#recording.get(proposal);
        if (!drewPrivate) throw cannot("over");
        if (tx.get(proposals, proposal)) {
          if (appliedActs !== undefined || st !== undefined) tx.change(proposals, proposal, { state: st ?? "applied", ...(appliedActs !== undefined && { appliedActs: [...appliedActs] }) });
          return;
        }
        if (!request || !agent || !steps) throw cannot("over");
        tx.create(proposals, { request, ...(run && { run }), agent, ...(why && { why }), steps: [...steps], state: "open", ...(drewPrivate() && { fromPrivate: true }) }, { key: proposal });
      },
      dismissProposal: (tx: Tx, { proposal }: Of<typeof dismissProposal.input>): void => {
        this.#onlyMe(tx.by, dismissProposal.refuses["not-trusted"]);
        const row = tx.get(proposals, proposal);
        if (!row || row.state !== "open") throw new Refusal("already-applied", dismissProposal.refuses["already-applied"]);
        tx.change(proposals, proposal, { state: "dismissed" });
      },
      applyProposal: {
        run: async ({ proposal }: Of<typeof applyProposal.input>, speaker: Speaker): Promise<Of<typeof applyProposal.output>> => {
          this.#onlyMe(speaker.by, applyProposal.refuses["not-trusted"]);
          const row = this.#context.get(proposals, proposal);
          if (!row) throw new Refusal("not-found", applyProposal.refuses["not-found"]);
          if (row.state !== "open" || this.#applying.has(proposal)) throw new Refusal("already-applied", applyProposal.refuses["already-applied"]);
          this.#applying.add(proposal);
          const acts: string[] = [];
          const ops: ChangeOp[] = [];
          try {
            for (const step of row.steps) {
              const op = this.#operations.get(step.operation);
              if (!isChangeOp(op) || op.agent === "never") throw new Refusal("not-allowed", NO_CHANGE_ERR);
              ops.push(op);
              await this.#check(row, op, step, speaker);
            }
            for (const [index, step] of row.steps.entries()) {
              if (row.fromPrivate) await this.#check(row, ops[index]!, step, speaker);
              const res = await speaker.call(ops[index]!, step.input, { key: `${proposal}/${index + 1}`, ...expectOpt(step.expect), signal: speaker.signal });
              if (res.act) acts.push(res.act);
            }
            await this.#persist(proposal, "applied", acts);
            return { proposal, applied: row.steps.length, acts };
          } catch (error) {
            if (acts.length > 0) await this.#persist(proposal, "partial", acts);
            throw error;
          } finally {
            this.#applying.delete(proposal);
          }
        },
      },
      undoProposal: {
        run: async ({ proposal }: Of<typeof undoProposal.input>, speaker: Speaker): Promise<Of<typeof undoProposal.output>> => {
          this.#onlyMe(speaker.by, undoProposal.refuses["not-trusted"]);
          const row = this.#context.get(proposals, proposal);
          if (!row) throw new Refusal("not-found", undoProposal.refuses["not-found"]);
          const acts = row.appliedActs ?? [];
          if (!acts.length || this.#applying.has(proposal)) throw new Refusal("nothing-to-undo", undoProposal.refuses["nothing-to-undo"]);
          this.#applying.add(proposal);
          let undone = 0;
          const stayedActs: string[] = [];
          try {
            for (const act of [...acts].reverse()) {
              try {
                const { out } = await speaker.call(undo, { act }, { key: `back/${act}`, signal: speaker.signal });
                if (out.undone > 0) undone++;
                else stayedActs.push(act);
              } catch (error) {
                if (!(error instanceof Refusal)) throw error;
                stayedActs.push(act);
              }
            }
            const remaining = stayedActs.reverse();
            await this.#persist(proposal, remaining.length ? (row.state === "partial" ? "partial" : "applied") : "undone", remaining);
            return { proposal, undone, stayed: remaining.length };
          } finally {
            this.#applying.delete(proposal);
          }
        },
      },
    };
  }

  get #inTeam(): boolean { return this.#context.workspace.kind === "team"; }

  #isPrivate(op: ChangeOp, input: unknown, plan: { readonly private?: true } | undefined): boolean {
    if (plan?.private) return true;
    const register = this.#register.now;
    if (op !== patchNote || !register) return false;
    const { file } = input as Of<typeof patchNote.input>;
    if (!file.startsWith("file:")) return register.privacy(notePath(file), this.#context) === "private";
    const state = register.about(file as FileKey, this.#context);
    return state.is === "here" && register.privacy(state.path, this.#context) === "private";
  }

  async #ownerKeepsPrivate(op: ChangeOp, input: Json, expect: readonly string[] | undefined, signal: AbortSignal): Promise<boolean> {
    try {
      const { plan } = await this.#context.work.run({ lane: "now", signal }, async owner =>
        await owner.call(op, input, { dry: true, ...expectOpt(expect), signal }));
      return this.#isPrivate(op, input, plan);
    } catch (error) {
      if (error instanceof Refusal) return false;
      throw error;
    }
  }

  async #check(row: ProposalRow, op: ChangeOp, step: ProposedStep, speaker: Speaker): Promise<void> {
    const { plan } = await speaker.call(op, step.input, { dry: true, ...expectOpt(step.expect), signal: speaker.signal });
    if (row.fromPrivate && this.#inTeam && !this.#isPrivate(op, step.input, plan)) throw new Refusal("not-allowed", PRIVATE_ERR);
  }

  #onlyMe(by: Tx["by"], says: { readonly zh: string; readonly en: string }): void {
    if (by.agent || by.person !== this.#context.me) throw new Refusal("not-trusted", says);
  }

  async #persist(proposal: Key<"proposal">, state: "partial" | "applied" | "undone", appliedActs: readonly string[]): Promise<void> {
    this.#recording.set(proposal, () => false);
    try {
      await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => {
        await caller.call(recordProposal, { proposal, state, appliedActs: [...appliedActs] });
      });
    } finally {
      this.#recording.delete(proposal);
    }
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
    const label = isOpen ? proposalWords.ready : row.state === "partial" ? proposalWords.partial : row.state === "undone" ? proposalWords.undone : proposalWords.applied;
    const markState = isOpen ? "waiting" : row.state === "partial" ? "failed" : row.state === "undone" ? "canceled" : "done";
    const summary = row.steps.map(step => ground.host.language.value === "zh" ? step.says.zh : step.says.en).join("; ");
    const acts = row.appliedActs ?? [];
    return [
      h(ActionRow, { key: row.proposal, label },
        h(StateMark, { state: markState, label }),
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
            await stay.call(undoProposal, { proposal: row.proposal }, { press });
            toast(ground, { key: `undo ${row.proposal}`, text: proposalWords.undone });
          }),
        }),
      ),
      trouble.value && sentence(["{why}", "{why}"], { why: trouble.value }, "side"),
    ];
  });
}
