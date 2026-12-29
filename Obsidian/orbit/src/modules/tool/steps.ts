import { drivers, type DriverData } from "../../contracts/agent.ts";
import { getBlocks, keepIntent, patchNote, type NoteEdit } from "../../contracts/docmodel.ts";
import { riskOf } from "../../shared/rewrite.ts";
import {
  allowSteps, change, limits, plans, runSteps, type Became, type Change, type Plan, type Proposal, type Reason, type Step, type Steps,
} from "../../contracts/tool.ts";
import {
  agentEntry, digest, questions, Refusal, type AnyCollection, type AnyOperation, type Context, type Json, type Options, type Plan as Preview, type Revision, type Speaker, type Words,
} from "../../kernel/index.ts";
import { reasonsFor } from "./approvals.ts";
import { OperationNames } from "./catalogue.ts";
import { inputsFor, Plans, report, type PlanKey, type Saved } from "./plans.ts";

interface SeenRecord { readonly of: AnyCollection; readonly id: string; readonly revision: Revision }

interface Prepared {
  readonly targets: readonly SeenRecord[];
  readonly actor: Speaker;
  readonly operation: AnyOperation;
  readonly input: Json;
  readonly options: Options;
  readonly preview: Preview;
  readonly reversible: boolean;
}
interface Work {
  readonly plan: PlanKey;
  readonly proposal: Proposal;
  readonly inputs: ReturnType<typeof inputsFor>;
  readonly steps: Step[];
  readonly actions: Map<number, Prepared>;
  readonly advanced: Map<Revision, Revision>;
  readonly until: string;
  readonly signal: AbortSignal;
  readonly lifetime: AbortSignal;
  privateRead: boolean;
  recorded: boolean;
}

const changed = () => new Refusal("changed", allowSteps.refuses.changed);
const notAChange = () => new Refusal("not-a-change", runSteps.refuses["not-a-change"]);
const denied = () => new Refusal("not-allowed", { zh: "请求者不能执行这项修改。", en: "The requester cannot make this change." });
const finished = (row: Plan) => row.state !== "working" && row.state !== "waits";
const keyOf = (plan: PlanKey, index: number) => `${plan}/${index + 1}`;
export const reversibleWrite = (operation: AnyOperation): boolean => operation.does === "write"
  && operation.writes.every(rule => rule.place !== "device")
  && (operation.with ?? []).every(reversibleWrite);
const choice = (steps: readonly Step[]) => steps.flatMap((step, n) => step.state === "next" ? [n + 1] : []);
const waiting = (step: Change, name: Words): Step => ({
  ...step, state: "next", says: name, texts: null, because: [], question: null, shown: "", why: null, act: null, out: null,
});
const same = (a: readonly number[], b: readonly number[]) => a.join() === b.join();

const textOf = (edits: readonly NoteEdit[]) => edits.flatMap(edit => edit.text === undefined ? [] : [edit.text]).join("\n\n");

async function readNoteText(actor: Speaker, file: string, hasGetBlocks: boolean): Promise<string | null> {
  if (!hasGetBlocks) return null;
  try {
    const parts: string[] = [];
    let after: string | undefined;
    for (let page = 0; page < 20; page++) {
      const { out } = await actor.call(getBlocks, { file, budget: 100_000, ...(after ? { after } : {}) });
      for (const block of out.blocks) parts.push(block.text);
      if (!out.next) break;
      after = out.next;
    }
    return parts.join("\n\n");
  } catch {
    return null;
  }
}

async function previewNote(actor: Speaker, input: Json, key: string, hasGetBlocks: boolean) {
  const { file, edits, since, dryRun, key: supplied } = patchNote.input.check(input, "input");
  if (dryRun || supplied !== undefined) throw new Refusal("invalid", {
    zh: "只需提供笔记和修改内容，预演和防止重复写入由 Orbit 负责。",
    en: "Provide the note and edits only. Orbit handles the preview and prevents repeated writes.",
  });
  const { out } = await actor.call(patchNote, { file, edits, ...since !== undefined && { since }, key, dryRun: true });
  if (out.already) throw changed();
  change.fields.input.check(out, "out");
  const goes = out.back.flatMap(edit => edit.text === undefined ? [] : [edit.text]);
  const comes = edits.flatMap(edit => edit.text === undefined ? [] : [edit.text]);
  const before = textOf(out.back), after = textOf(edits);
  const fullNote = (await readNoteText(actor, file, hasGetBlocks)) ?? before;
  const rewrites = riskOf({ note: fullNote, goes, comes });
  return {
    input: change.fields.input.check({ file, edits, since: out.version, key }, "input"),
    since: out.version,
    back: out.back.length > 0,
    texts: { before, after },
    rewrites,
  };
}

function completed(step: Step, act: string | null, output: unknown): Step {
  const done: Step = { ...step, state: "done", act };
  const result = change.fields.input.check(output ?? null);
  return result.ok ? { ...done, out: result.value } : { ...done, out: null, why: {
    zh: "已完成修改，但结果过大，无法保存。", en: "The change was made, but its result is too large to keep.",
  } };
}

export class Changes implements Steps {
  readonly #context: Context;
  readonly #book: Plans;
  readonly #operations = new Map<string, AnyOperation>();
  #names = new OperationNames([]);
  readonly #collections = new Map<string, AnyCollection>();
  readonly #privateReaders = new WeakSet<Speaker>();
  readonly #running = new Map<PlanKey, { stamp: string; result: Promise<Plan> }>();

  private constructor(context: Context, book: Plans) {
    this.#context = context;
    this.#book = book;
  }

  static async open(context: Context, book: Plans): Promise<Changes> {
    const changes = new Changes(context, book);
    await new Promise<void>(ready => context.modules(modules => {
      changes.#operations.clear();
      changes.#collections.clear();
      for (const { of } of modules) for (const table of of.collections ?? []) changes.#collections.set(table.id, table);
      const sends = new Set(modules.flatMap(({ of }) => (of.gives ?? []).flatMap(gift =>
        gift.to === drivers && "data" in gift ? [(gift.data as DriverData).sends] : [])));
      for (const { of } of modules) for (const operation of Object.values(of.operations ?? {})) {
        if (!sends.has(operation)) changes.#operations.set(operation.id, operation);
      }
      changes.#names = new OperationNames(changes.#operations.values());
      ready();
    }));
    context.work.once("recover-changes", "soon", async () => {
      for (const row of book.all()) if (!finished(row) && row.session !== book.session) await changes.#recover(row);
      await book.trim();
    });
    return changes;
  }

  #operation(id: string): AnyOperation {
    const hit = this.#names.find(id);
    const operation = hit.kind === "found" ? hit.operation : undefined;
    if (!operation || !this.#operations.has(operation.id) || operation.id.startsWith("tool.") || operation.id.startsWith("ops.")
      || operation.agent === "never" || operation.does === "read" || operation.does === "write" && operation.silent) throw notAChange();
    return operation;
  }

  async run(given: Proposal, signal: AbortSignal): Promise<Became> {
    const { run, key, on, origin, conversation, rests } = given, { person, agent } = run.by;
    if (!agent || person !== this.#context.me || !key.trim() || run.signal.aborted || signal.aborted) throw denied();
    const checked = runSteps.input.check({ steps: given.steps, ...given.why !== undefined && { why: given.why } }, "input");
    if (!checked.steps.length) throw new Refusal("empty", runSteps.refuses.empty);
    const input = { ...checked, steps: checked.steps.map(step => ({ ...step, operation: this.#operation(step.operation).id })) };
    const proposal: Proposal = { ...input, run, key, on, ...origin && { origin }, ...conversation && { conversation }, ...rests && { rests } };
    const plan: PlanKey = `plan:${digest(JSON.stringify([person, agent.id, key]))}`;
    const stamp = digest(JSON.stringify([agent.session, on, input, origin, conversation]));
    const answer = (row: Plan) => report(row, !run.signal.aborted && this.#privateReaders.has(run));
    const active = this.#running.get(plan);
    if (active) {
      if (active.stamp !== stamp) throw changed();
      return answer(await active.result);
    }
    const old = this.#book.get(plan);
    if (old) {
      if (old.agent.id !== agent.id || old.agent.session !== (agent.session ?? null) || old.on !== on || (old.why ?? null) !== (input.why ?? null)
        || JSON.stringify(old.steps.map(({ operation, input, expect }) => ({ operation, input, expect }))) !== JSON.stringify(input.steps)) throw changed();
      return report(old, false);
    }
    const result = this.#start(plan, proposal, AbortSignal.any([signal, run.signal, this.#context.signal]));
    this.#running.set(plan, { stamp, result });
    try { return answer(await result); } finally { this.#running.delete(plan); }
  }

  async #actor(proposal: Proposal, signal: AbortSignal): Promise<Speaker> {
    const { run } = proposal, shared = this.#context.look(proposal.run).sharedAnswer;
    return this.#context.work.run({ lane: "now", signal }, async from => this.#context.use(agentEntry).open({
      from, signal, agent: run.by.agent!, ...!shared && { answer: { at: "own-chat" as const } },
      bounds: ({ operation, input }) => operation === allowSteps ? { yes: true } : operation === keepIntent ? run.may(patchNote) : run.may(operation, input),
    }));
  }

  async #start(plan: PlanKey, proposal: Proposal, signal: AbortSignal): Promise<Plan> {
    const inputs = inputsFor(proposal.steps);
    const steps = proposal.steps.map(item => {
      const op = this.#operation(item.operation);
      const may = proposal.run.may(op);
      if (!may.yes) throw new Refusal(may.code, may.says);
      return waiting(item, op.name);
    });
    const life = new AbortController();
    const until = new Date(this.#context.now() + limits.waits).toISOString();
    const work: Work = { plan, proposal, inputs, steps, actions: new Map(), advanced: new Map(), until, signal, lifetime: life.signal, privateRead: false, recorded: false };
    try {
      for (const [n, input] of inputs.entries()) {
        const resolved = input(steps);
        if (resolved.is === "ready") await this.#prepare(work, n, resolved.input);
        if (signal.aborted) throw new Refusal("over", allowSteps.refuses.over);
      }
      await this.#save(work, "working");
      const first = await this.#perform(work);
      if (first) return first;
      return await this.#decide(work);
    } finally {
      life.abort();
      this.#context.work.once("trim-plans", "idle", () => this.#book.trim());
    }
  }

  #save(work: Work, state: Plan["state"], waiting?: Pick<Saved, "asked" | "chosen" | "question">, expect?: Revision): Promise<Plan> {
    const { plan, steps, until, proposal: { on, why, run } } = work, { id, model, session } = run.by.agent!;
    if (work.recorded && !this.#book.get(plan)) throw new Refusal("over", allowSteps.refuses.over);
    work.recorded = true;
    return this.#book.save(plan, {
      state, steps: steps.slice(), session: this.#book.session, agent: { id, model: model ?? null, session: session ?? null },
      until, on, ...why !== undefined && { why }, ...waiting ?? { asked: [], chosen: [], question: null },
    }, expect);
  }

  #reasons(work: Work, { operation, preview, reversible }: Pick<Prepared, "operation" | "reversible"> & { preview?: Preview }): Reason[] {
    const { run, origin, conversation } = work.proposal, required: Reason[] = [];
    if (operation.agent === "asks") required.push("kind");
    if (operation.does === "reach" && operation !== patchNote) required.push("leaves");
    else if (!reversible) required.push(preview?.destroys ? "deletes" : "irreversible");
    if (this.#context.workspace.kind === "team" && !preview?.private && (work.privateRead || this.#context.use(agentEntry).drew(run))) required.push("private");
    return reasonsFor(this.#context.own, { agent: run.by.agent!.id, operation: operation.id, origin, conversation }, required);
  }

  #markRead(work: Work, preview: Preview): void {
    if (!preview.private) return;
    work.privateRead = true;
    const entry = this.#context.use(agentEntry), { run } = work.proposal, already = entry.drew(run);
    for (const record of preview.records) {
      const of = this.#collections.get(record.in);
      if (!of) continue;
      const seen = entry.get(run, of, record.id);
      if (entry.drew(run) && (!already || seen?.$.private)) this.#privateReaders.add(run);
    }
  }

  #latest(work: Work, revision: Revision): Revision {
    let next = revision;
    while (work.advanced.has(next)) next = work.advanced.get(next)!;
    return next;
  }

  #remember(work: Work, { actor, targets }: Prepared, act: string | undefined) {
    if (!act) return;
    const entry = this.#context.use(agentEntry);
    for (const { of, id, revision } of targets) {
      const now = entry.get(actor, of, id)?.$;
      if (now && now.last.act === act && !now.open.length && now.revision !== revision) work.advanced.set(revision, now.revision);
    }
  }

  async #prepare(work: Work, n: number, input: Json, lifetime = work.lifetime): Promise<void> {
    const step = work.steps[n]!, operation = this.#operation(step.operation), key = keyOf(work.plan, n);
    const may = work.proposal.run.may(operation, input);
    if (!may.yes) throw new Refusal(may.code, may.says);
    const options: Options = { key, ...step.expect && { expect: step.expect.map(value => this.#latest(work, value as Revision)) } };
    const actor = await this.#actor(work.proposal, lifetime);
    const note = operation === patchNote ? await previewNote(actor, input, key, this.#operations.has(getBlocks.id)) : null;
    const used = note?.input ?? input;
    const { plan: preview, out } = await actor.call(operation, used, { ...options, dry: true });
    if (!preview) throw changed();
    if (out !== undefined) change.fields.input.check(out, "out");
    const reversible = note?.back ?? reversibleWrite(operation);
    this.#markRead(work, preview);
    const entry = this.#context.use(agentEntry);
    const targets = preview.records.flatMap(({ in: name, id, made }): SeenRecord[] => {
      const of = this.#collections.get(name);
      if (made || !of) return [];
      const row = entry.get(actor, of, id);
      return row ? [{ of, id, revision: row.$.revision }] : [];
    });
    const prepared = { actor, targets, operation, input: used, options: { ...options, plan: preview.seal }, preview, reversible };
    work.actions.set(n, prepared);
    const shown = digest(JSON.stringify([preview.says, preview.changes, used, note?.texts]));
    work.steps[n] = { ...step, says: preview.says, texts: note?.texts ?? null, ...note && { noteSince: note.since }, ...note?.rewrites && { rewrites: note.rewrites }, ...preview.private && { privateResult: true }, because: this.#reasons(work, prepared), shown };
  }

  async #perform(work: Work, allowed?: readonly number[]): Promise<Plan | undefined> {
    const { steps, inputs, actions } = work;
    for (const [n, step] of steps.entries()) {
      if (step.state !== "next") continue;
      if (work.signal.aborted) return this.#save(work, "stopped");
      if (allowed && !allowed.includes(n + 1)) { steps[n] = { ...step, state: "left-out" }; continue; }
      try {
        const resolved = inputs[n]!(steps);
        if (resolved.is === "left-out") { steps[n] = { ...step, state: "left-out" }; continue; }
        if (resolved.is === "waits") continue;
        const original = actions.get(n);
        if (!original || original.targets.some(target => work.advanced.has(target.revision))) {
          await this.#prepare(work, n, resolved.input);
          const updated = actions.get(n)!;
          if (original) {
            for (const { of, id, revision } of original.targets) {
              const current = this.#context.use(agentEntry).get(updated.actor, of, id);
              if (current?.$.revision !== this.#latest(work, revision)) throw changed();
            }
          }
          const now = steps[n]!;
          const different = original ? now.shown !== step.shown
            : now.says.zh !== step.says.zh || now.says.en !== step.says.en || now.texts !== null;
          if (allowed && (updated.operation.agent === "asks" || different && now.because.length)) continue;
        }
        const prepared = actions.get(n)!;
        const reasons = this.#reasons(work, prepared);
        if (reasons.length && (!allowed || reasons.some(reason => !step.because.includes(reason)))) {
          steps[n] = { ...steps[n]!, because: reasons };
          continue;
        }
        steps[n] = { ...steps[n]!, state: "doing" };
        await this.#save(work, "working");
        if (work.signal.aborted) {
          steps[n] = { ...steps[n]!, state: "next" };
          return this.#save(work, "stopped");
        }
        const current = this.#reasons(work, prepared);
        if (current.some(why => !steps[n]!.because.includes(why))) {
          steps[n] = { ...steps[n]!, state: "next", because: current };
          continue;
        }
        const { operation, input, options } = prepared;
        const { out, act } = await prepared.actor.call(operation, input, options);
        steps[n] = completed(steps[n]!, act ?? null, out);
        this.#markRead(work, prepared.preview);
        this.#remember(work, prepared, act);
        if (steps[n]!.why) return this.#save(work, "stopped");
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (step.operation === patchNote.id && steps[n]!.state === "doing" && (work.signal.aborted || error.code === "uncertain")) {
          const receipt = await this.#receipt(work.plan, this.#book.get(work.plan)!.agent, steps, n);
          if (receipt.state === "done") {
            steps[n] = receipt;
            return this.#save(work, steps.every(one => one.state === "done") ? "done" : "stopped");
          }
        }
        const state = steps[n]!.state === "done" ? "done" : error.code === "uncertain" ? "unclear" : "failed";
        steps[n] = { ...steps[n]!, state, why: error.says };
        return this.#save(work, "stopped");
      }
      await this.#save(work, "working");
    }
    if (!choice(steps).length) return this.#save(work, "done");
  }

  async #ask(actor: Speaker, operation: AnyOperation, input: Json, options: Options): Promise<NonNullable<Step["question"]>> {
    if (operation.agent !== "asks" || !options.plan) throw changed();
    try { await actor.call(operation, input, options); }
    catch (error) {
      if (!(error instanceof Refusal && error.code === "ask-first")) throw error;
      for (const row of this.#context.all(questions)) if (row.plan.seal === options.plan) return row.key;
    }
    throw changed();
  }

  async #watch(work: Work, row: Plan): Promise<Plan> {
    const ready = Promise.withResolvers<void>(), finish = () => ready.resolve();
    const check = () => {
      const current = this.#book.get(work.plan);
      if (!current || current.state !== "waits" || !same(current.chosen, row.chosen)) return finish();
      if (row.question && !this.#context.get(questions, row.question) && !row.steps.some(one => one.question && this.#context.get(questions, one.question))) finish();
    };
    const alarm = `question:${work.plan}`;
    const off = this.#context.live(plans, { where: plan => plan.plan === work.plan }, check);
    const answered = this.#context.live(questions, {}, check);
    this.#context.work.after(Math.max(0, Date.parse(work.until) - this.#context.now()), alarm, finish);
    const stopped = AbortSignal.any([work.signal]);
    stopped.onabort = finish;
    try {
      if (!stopped.aborted) { check(); await ready.promise; }
      const current = this.#book.get(work.plan);
      if (!current) throw new Refusal("over", allowSteps.refuses.over);
      return current;
    } finally {
      off();
      answered();
      stopped.onabort = null;
      this.#context.work.forget(alarm);
    }
  }

  async #decide(work: Work): Promise<Plan> {
    const { steps, proposal, signal } = work;
    const chosen = choice(steps);
    let row = await this.#save(work, "waits", { chosen, asked: [], question: null });
    const over = () => signal.aborted || this.#context.now() >= Date.parse(work.until);
    let resting = true;
    const resume = () => { if (resting) { resting = false; proposal.rests?.(false); } };
    proposal.rests?.(true);
    try {
      while (!over() && row.state === "waits") {
        const selected = row.chosen;
        const scope = new AbortController();
        let done: (() => void) | undefined;
        try {
          const lifetime = AbortSignal.any([work.lifetime, scope.signal]);
          const group = await this.#actor(proposal, lifetime);
          for (const [n, step] of steps.entries()) {
            steps[n] = { ...step, question: null };
            if (step.state !== "next" || !selected.includes(n + 1)) continue;
            const resolved = work.inputs[n]!(steps);
            if (resolved.is !== "ready") {
              work.actions.delete(n);
              const operation = this.#operation(step.operation);
              const because = this.#reasons(work, { operation, reversible: operation === patchNote || reversibleWrite(operation) });
              steps[n] = { ...steps[n]!, because, shown: digest(JSON.stringify([step.operation, step.input, step.says])) };
              continue;
            }
            await this.#prepare(work, n, resolved.input, lifetime);
            const { actor, operation, input: value, options } = work.actions.get(n)!;
            if (operation.agent === "asks") steps[n] = { ...steps[n]!, question: await this.#ask(actor, operation, value, options) };
          }
          const remember = selected.some(i => steps[i - 1]!.because.includes("private")) ? proposal.conversation : undefined;
          const visible = selected.map(i => [i, steps[i - 1]!.shown, steps[i - 1]!.because]);
          const input = { plan: work.plan, steps: selected, of: digest(JSON.stringify([visible, remember])) };
          const key = `${work.plan}/allow/${input.of}`;
          done = this.#book.asking(input, remember);
          const full = steps.filter(one => one.question).length === limits.steps;
          const preview = !full && selected.length ? (await group.call(allowSteps, input, { key, dry: true })).plan : undefined;
          const question = full ? steps[0]!.question : preview ? await this.#ask(group, allowSteps, input, { key, plan: preview.seal }) : null;
          if (full) steps[0] = { ...steps[0]!, question: null };
          row = await this.#save(work, "waits", { chosen: selected, asked: selected, question }, row.$.revision);
          row = await this.#watch(work, row);
          if (row.state !== "waits") return row;
          if (over()) break;
          if (!same(row.chosen, selected)) continue;
          if (preview) await group.call(allowSteps, input, { key, plan: preview.seal });
          else if (!full) throw changed();
          if (over()) break;
          const claimed = await this.#save(work, "working", undefined, row.$.revision);
          if (claimed.state !== "working") return claimed;
          resume();
          const finished = await this.#perform(work, selected);
          if (finished) return finished;
          row = await this.#save(work, "waits", { chosen: choice(steps), asked: [], question: null });
          resting = true;
          proposal.rests?.(true);
        } catch (error) {
          const latest = this.#book.get(work.plan);
          if (!latest) throw error;
          if (latest.state === "declined") return latest;
          if (over()) break;
          if (latest.state === "waits" && !same(latest.chosen, selected)) { row = latest; continue; }
          if (!(error instanceof Refusal)) throw error;
          const n = selected[0];
          if (n) steps[n - 1] = { ...steps[n - 1]!, state: "failed", why: error.says };
          return this.#save(work, "stopped");
        } finally {
          scope.abort();
          done?.();
        }
      }
      return this.#save(work, "over");
    } finally { resume(); }
  }

  async #receipt(plan: PlanKey, agent: Plan["agent"], steps: readonly Step[], n: number): Promise<Step> {
    const step = steps[n]!, { id, model, session } = agent;
    const stop = new AbortController();
    try {
      const result = await this.#context.work.run({ lane: "now" }, async from => {
        const caller = this.#context.use(agentEntry).open({ from, agent: { id, ...model && { model }, ...session && { session } },
          signal: stop.signal, bounds: ({ operation }) => operation.id === step.operation || (step.operation === patchNote.id && operation === keepIntent) ? { yes: true } : { yes: false, code: "not-allowed", says: denied().says } });
        const operation = this.#operation(step.operation), key = keyOf(plan, n);
        const known = await caller.became(operation, key);
        if (operation !== patchNote || known.is === "done") return known;
        const input = inputsFor(steps)[n]!(steps);
        if (input.is !== "ready") return known;
        const patch = patchNote.input.check(input.input, "input");
        const { out } = await caller.call(patchNote, { ...patch, ...step.noteSince && { since: step.noteSince }, key, dryRun: true });
        return out.already && out.saved ? { is: "done" as const, act: null, out } : known;
      });
      return result.is === "done" ? completed(step, result.act, result.out)
        : { ...step, state: result.is === "never" ? "next" : "unclear" };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return { ...step, state: "unclear", why: error.says };
    } finally { stop.abort(); }
  }

  async #recover(row: Plan): Promise<void> {
    const { plan, on, until, why, steps } = row;
    const recovered = steps.slice();
    for (const [n, step] of steps.entries()) {
      if (step.state === "doing") recovered[n] = await this.#receipt(plan, row.agent, recovered, n);
    }
    const state = row.state === "waits" ? "over" : recovered.every(step => step.state === "done") ? "done" : "stopped";
    await this.#book.save(plan, { state, agent: row.agent, session: row.session, on, until, steps: recovered, asked: [], chosen: [], question: null, ...why && { why } }, row.$.revision);
  }
}
