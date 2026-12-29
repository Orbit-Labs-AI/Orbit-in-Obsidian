import {
  allowSteps, chooseSteps, declineSteps, forgetPlan, getSteps, keepPlan, limits, plans,
  type Became, type Change, type FromStep, type Plan, type Step,
} from "../../contracts/tool.ts";
import { eraseRequestKeys, eraseRows, stepReferences } from "../../contracts/erase.ts";
import { approvalOperations } from "./approvals.ts";
import { Refusal, type Context, type Eye, type Json, type Of, type Revision, type Tx } from "../../kernel/index.ts";

type Earlier = Pick<Step, "state" | "out">;
type Resolved = { readonly is: "ready"; readonly input: Json } | { readonly is: "waits" } | { readonly is: "left-out" };
type Resolve = (earlier: readonly Earlier[]) => Resolved;

const invalid = (): never => { throw new Refusal("invalid", {
  zh: "请引用前面一项修改实际返回的字段，并检查替换后的输入长度。",
  en: "Use a field returned by an earlier change and check the size of the resulting input.",
}); };
const encoder = new TextEncoder();
const size = (text: string) => encoder.encode(text).byteLength;
const reference = (value: unknown): value is FromStep => typeof value === "object" && value !== null && Object.hasOwn(value, "$step");

export function inputsFor(changes: readonly Change[]): readonly Resolve[] {
  return changes.map(({ input }, index) => {
    const source = JSON.stringify(input, (_, value: unknown) => {
      if (reference(value) && (Object.keys(value).length !== 2 || !Object.hasOwn(value, "get") || !Number.isInteger(value.$step)
        || value.$step < 1 || value.$step > index || typeof value.get !== "string" || !value.get)) invalid();
      return value;
    });
    const bytes = size(source);
    if (bytes > limits.input) invalid();
    return earlier => {
      let waits = false, omitted = false, total = bytes;
      const resolved: Json = JSON.parse(source, (_, value: unknown) => {
        if (!reference(value)) return value;
        const step = earlier[value.$step - 1] ?? invalid();
        if (step.state !== "done") {
          if (step.state === "next" || step.state === "doing") waits = true;
          else omitted = true;
          return null;
        }
        const { out } = step;
        if (!out || typeof out !== "object" || !Object.hasOwn(out, value.get)) return invalid();
        const field = (out as Record<string, Json>)[value.get];
        total += size(JSON.stringify(field)) - size(JSON.stringify(value));
        if (total > limits.input) return invalid();
        return field;
      });
      return omitted ? { is: "left-out" } : waits ? { is: "waits" } : { is: "ready", input: resolved };
    };
  });
}

export type PlanKey = Plan["plan"];
export type Saved = Of<typeof keepPlan.input>["as"];
type Allow = Of<typeof allowSteps.input>;

export function report({ plan, state, steps, said }: Plan, canReadPrivate: boolean): Became {
  return { plan, state, steps: steps.map(({ state, out, why, privateResult }) => ({
    state, out: privateResult && !canReadPrivate ? null : out, why: why?.en ?? null,
  })), said };
}

export class Plans {
  readonly session = crypto.randomUUID();
  readonly #context: Context;
  readonly #writing = new Map<PlanKey, Saved | null>();
  readonly #asking = new Map<PlanKey, { readonly input: Allow; readonly conversation?: string | undefined }>();

  constructor(context: Context) {
    this.#context = context;
  }

  get(plan: PlanKey): Plan | undefined { return this.#context.own.get(plans, plan); }
  all(): readonly Plan[] { return [...this.#context.own.all(plans)]; }

  async save(plan: PlanKey, as: Saved, expect?: Revision): Promise<Plan> {
    if (this.#writing.has(plan)) throw new Refusal("changed", allowSteps.refuses.changed);
    this.#writing.set(plan, as);
    try {
      await this.#context.own.call(keepPlan, { plan, as }, expect ? { expect } : {});
      return this.get(plan)!;
    } finally { this.#writing.delete(plan); }
  }

  async #forget(row: Plan): Promise<void> {
    if (this.#writing.has(row.plan)) throw new Refusal("changed", allowSteps.refuses.changed);
    this.#writing.set(row.plan, null);
    try { await this.#context.own.call(forgetPlan, { plan: row.plan }, { expect: row.$.revision }); }
    finally { this.#writing.delete(row.plan); }
  }

  eraseCopies() {
    return eraseRows<Plan>(this.#context, {
      all: () => this.all(),
      current: row => this.get(row.plan),
      matches: targets => {
        const { exact: keys } = eraseRequestKeys(targets);
        return row => !!row.on && (keys.has(row.on) || !!row.agent.session && keys.has(row.agent.session))
          || stepReferences(keys, row.steps);
      },
      remove: (_, row) => this.#forget(row),
    });
  }

  async trim(): Promise<void> {
    const old = this.all().filter(row => row.state !== "working" && row.state !== "waits")
      .sort((a, b) => b.$.made.n - a.$.made.n).slice(limits.kept);
    for (const row of old) {
      if (this.#writing.has(row.plan)) continue;
      await this.#forget(row);
    }
  }

  asking(input: Allow, conversation: string | undefined): () => void {
    this.#asking.set(input.plan, { input, conversation });
    return () => { this.#asking.delete(input.plan); };
  }

  #waiting(tx: Tx, plan: PlanKey): Plan {
    const row = tx.get(plans, plan);
    if (!row || row.state !== "waits" || row.session !== this.session || Date.parse(row.until) <= Date.parse(tx.now)) {
      throw new Refusal("over", allowSteps.refuses.over);
    }
    return row;
  }

  readonly operations = {
    getSteps: async ({ plan }: Of<typeof getSteps.input>, eye: Eye): Promise<Became> => {
      const row = eye.get(plans, plan), agent = eye.by.agent;
      if (!row || eye.by.person !== this.#context.me || agent && (agent.id !== row.agent.id || (agent.session ?? null) !== row.agent.session)) {
        throw new Refusal("no-plan", getSteps.refuses["no-plan"]);
      }
      return report(row, !agent);
    },
    keepPlan: (tx: Tx, { plan }: Of<typeof keepPlan.input>) => {
      const writing = this.#writing.get(plan);
      if (!writing || tx.by.agent) throw new Refusal("not-allowed", keepPlan.refuses["not-allowed"]);
      const current = tx.get(plans, plan);
      if (!current) { tx.create(plans, writing, { key: plan }); return; }
      if (current.state === "declined") return;
      const { state, steps, chosen, asked, question } = writing;
      tx.change(plans, plan, { state, steps, chosen, asked, question });
    },
    forgetPlan: (tx: Tx, { plan }: Of<typeof forgetPlan.input>) => {
      if (this.#writing.get(plan) !== null || tx.by.agent) throw new Refusal("not-allowed", forgetPlan.refuses["not-allowed"]);
      tx.delete(plans, plan);
    },
    allowSteps: (tx: Tx, input: Allow) => {
      const wanted = this.#asking.get(input.plan);
      if (!wanted || wanted.input.of !== input.of) throw new Refusal("not-allowed", allowSteps.refuses["not-allowed"]);
      const row = this.#waiting(tx, input.plan);
      if (!tx.by.agent || tx.by.agent.id !== row.agent.id || (tx.by.agent.session ?? null) !== row.agent.session) throw new Refusal("not-allowed", allowSteps.refuses["not-allowed"]);
      if (!input.steps.length || input.steps.join() !== wanted.input.steps.join() || input.steps.join() !== row.chosen.join()) {
        throw new Refusal("changed", allowSteps.refuses.changed);
      }
      if (wanted.conversation) {
        approvalOperations.createApproval(tx, { agent: row.agent.id, rule: { kind: "private", conversation: wanted.conversation } });
      }
    },
    chooseSteps: (tx: Tx, { plan, steps }: Of<typeof chooseSteps.input>) => {
      const row = this.#waiting(tx, plan);
      if (steps.some(index => row.steps[index - 1]?.state !== "next")) throw new Refusal("over", chooseSteps.refuses.over);
      tx.change(plans, plan, { chosen: [...new Set(steps)].sort((a, b) => a - b) });
    },
    declineSteps: (tx: Tx, { plan, said }: Of<typeof declineSteps.input>) => {
      this.#waiting(tx, plan);
      tx.change(plans, plan, { state: "declined", said: said ?? null });
    },
  };
}
