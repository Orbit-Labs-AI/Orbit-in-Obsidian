import { isActive, requests, type RunKey } from "../../contracts/agent.ts";
import {
  atOnce, crewCannot, crewLimits, listParts, startPart, stopPart, swarmParts, updatePart,
  type Assignment, type Branch, type CostRecord, type Crew, type PartKey, type PartWorker, type SwarmPartRow,
} from "../../contracts/crew.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { digest, Refusal, same, type Context, type Eye, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { addCost, totalCost } from "./cost.ts";

type Start = Of<typeof startPart.input>;
type Update = Of<typeof updatePart.input>;
type Part = Of<typeof startPart.output>;
interface Job extends Part {
  readonly input: Start;
  readonly worker: PartWorker;
  readonly stop: AbortController;
  running: boolean;
}

const keyOf = (root: RequestKey, slot: number): PartKey => `part:${digest(JSON.stringify([root, slot]))}`;
export function rowsOf(look: Pick<Eye, "get">, root: RequestKey): SwarmPartRow[] {
  const rows: SwarmPartRow[] = [];
  for (let slot = 0; slot < crewLimits.maxParts; slot++) {
    const row = look.get(swarmParts, keyOf(root, slot));
    if (!row || row.root !== root) break;
    rows.push(row);
  }
  return rows;
}
const running = (row: SwarmPartRow) => isActive(row.state);

export class Swarm {
  readonly #context: Context;
  readonly #jobs = new Map<PartKey, Job>();
  readonly #pending = new Map<PartKey, Update>();
  #live: undefined | { root: RequestKey; run: RunKey; from: Speaker; signal: AbortSignal; workers: ReadonlyMap<string, PartWorker> };
  #joined: PromiseWithResolvers<string> | undefined;
  #running = 0;

  constructor(context: Context) { this.#context = context; }

  open(root: RequestKey, run: RunKey, from: Speaker, signal: AbortSignal, workers: ReadonlyMap<string, PartWorker>): Crew {
    const live = this.#live = { root, run, from, signal, workers };
    const answer = Promise.withResolvers<string>();
    const close = () => {
      if (this.#live !== live) return;
      for (const job of this.#jobs.values()) job.stop.abort();
      this.#jobs.clear();
      this.#running = 0;
      this.#live = undefined;
      this.#joined = undefined;
      answer.resolve("");
    };
    AbortSignal.any([signal]).onabort = close;
    return {
      ...this.#branch(root),
      join: async text => {
        if (this.#live !== live || signal.aborted) throw crewCannot("not-running");
        this.#joined = answer;
        this.#finish();
        return [text, await answer.promise].filter(Boolean).join("\n\n");
      },
    };
  }

  #branch(parent: RequestKey): Branch {
    const live = this.#live!;
    return { start: async (input: Assignment, key: string) => {
      if (live !== this.#live || live.signal.aborted) throw crewCannot("not-running");
      const id = digest(JSON.stringify([live.root, parent, key]));
      return (await live.from.call(startPart, { ...input, root: live.root, parent }, { key: id, signal: live.signal })).out;
    } };
  }

  #finish(): void {
    if (!this.#joined || !this.#live || this.#jobs.size) return;
    this.#joined.resolve(rowsOf(this.#context.own, this.#live.root).flatMap(row => row.state === "answered" && row.result ? [row.result] : []).join("\n\n"));
  }

  #next(): void {
    const live = this.#live;
    if (!live || live.signal.aborted) return;
    const max = Math.min(crewLimits.maxAtOnce, this.#context.setting(atOnce));
    for (const job of this.#jobs.values()) {
      if (this.#running >= max) break;
      if (job.running || job.stop.signal.aborted) continue;
      job.running = true;
      this.#running++;
      void this.#execute(job).catch(error => {
        if (!this.#context.signal.aborted) this.#context.work.once("swarm-error", "now", () => { throw error; });
      }).finally(() => {
        if (live !== this.#live) return;
        this.#jobs.delete(job.part);
        this.#running--;
        this.#next();
      });
    }
    this.#finish();
  }

  async #save(input: Update): Promise<void> {
    this.#pending.set(input.part, input);
    try {
      await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => { await caller.call(updatePart, input); });
    } finally { this.#pending.delete(input.part); }
  }

  async #execute(job: Job): Promise<void> {
    const { part, request, depth, stop: { signal }, worker, input: { root, parent: _, ...input } } = job;
    const run: RunKey = `run:${digest(part)}`;
    const record = (fields: Omit<Update, "part" | "run">) => this.#save({ part, run, ...fields });
    let updates = Promise.resolve();
    const progress = (activity: string, cost?: CostRecord) => updates = updates.then(async () => {
      if (!signal.aborted) await record({ activity, ...cost && { cost } });
    });
    let end: Omit<Update, "part" | "run">;
    try {
      await progress(input.title);
      if (signal.aborted) return;
      if (!worker.permits(input)) throw crewCannot("not-trusted");
      const result = await worker.work({ ...input, root, request, depth, signal, progress, ...this.#branch(request) });
      await updates;
      if (!result.text.trim() || result.text.length > 200_000) throw crewCannot("unbounded");
      end = { state: "answered", result: result.text, ...result.cost && { cost: result.cost } };
    } catch (error) {
      if (signal.aborted || this.#context.signal.aborted) return;
      end = { state: "failed", why: error instanceof Refusal ? "rule" : "provider" };
    }
    if (!signal.aborted) await record(end);
  }

  ended(tx: Tx, root: RequestKey, retired: readonly RequestKey[]): void {
    const pending = rowsOf(tx, root).find(running);
    const updates: Update[] = pending ? [{ part: pending.part, state: "stopped" }] : [];
    for (const request of retired) {
      const part = keyOf(request, 0);
      if (tx.get(swarmParts, part)) updates.push({ part });
    }
    if (updates.length) tx.onSaved(() => {
      this.#context.work.once(`end-parts:${root}`, "now", async () => {
        for (const update of updates) await this.#save(update);
      });
    });
  }

  #stop(tx: Tx, root: RequestKey, only?: PartKey): void {
    const rows = rowsOf(tx, root);
    const targets = new Set<RequestKey>(only ? [] : [root]);
    for (const row of rows) {
      if (row.part !== only && !targets.has(row.parent)) continue;
      targets.add(row.request);
      if (!running(row)) continue;
      tx.change(swarmParts, row.part, { state: "stopped", endedAt: tx.now });
      tx.onSaved(() => {
        const job = this.#jobs.get(row.part);
        if (!job) return;
        job.stop.abort();
        if (!job.running) this.#jobs.delete(row.part);
      });
    }
    tx.onSaved(() => this.#finish());
  }

  readonly operations = {
    startPart: (tx: Tx, input: Start): Part => {
      const { root, parent, title, agent, model, thinking } = input;
      const live = this.#live, row = tx.get(requests, root);
      if (tx.by.person !== this.#context.me || row?.from) throw crewCannot("cross-person");
      if (!live || live.root !== root || live.signal.aborted || row?.run !== live.run || row.state !== "working") throw crewCannot("not-running");
      if (tx.by.agent && tx.by.agent.session !== live.run) throw crewCannot("not-trusted");
      const worker = live.workers.get(agent);
      if (!worker) throw crewCannot("program-missing");
      if (worker.owner !== tx.by.person || !worker.permits(input)) throw crewCannot("not-trusted");
      const rows = rowsOf(tx, root), above = rows.find(r => r.request === parent);
      if (parent !== root && (!above || !running(above) || !above.run)) throw crewCannot("not-running");
      if (parent === root && this.#joined) throw crewCannot("not-running");
      const depth = (above?.depth ?? 0) + 1;
      if (depth > crewLimits.maxDepth) throw crewCannot("depth-limit");
      if (rows.length >= crewLimits.maxParts) throw crewCannot("parts-limit");
      const request: RequestKey = `request:${digest(JSON.stringify([root, parent, rows.length]))}`;
      const part = tx.create(swarmParts, {
        root, request, parent, agent, title, depth, state: "waiting", activity: "", startedAt: tx.now, session: row.session,
        ...model && { model }, ...thinking && { thinking },
      }, { key: keyOf(root, rows.length) });
      tx.onSaved(() => {
        if (this.#live !== live || live.signal.aborted) return;
        this.#jobs.set(part, { part, request, depth, worker, input, running: false, stop: new AbortController() });
        this.#next();
      });
      return { part, request, depth };
    },
    updatePart: (tx: Tx, input: Update) => {
      const { part, run, cost, state, activity, result, why } = input, row = tx.get(swarmParts, part);
      if (!row || !same(input, this.#pending.get(part))) throw crewCannot("not-running");
      if (!run) {
        if (state === "stopped") this.#stop(tx, row.root);
        else for (const old of rowsOf(tx, row.root)) tx.change(swarmParts, old.part, { title: "", activity: "", model: null, thinking: null, result: null, cost: null });
        return;
      }
      if (row.run && row.run !== run) throw crewCannot("not-running");
      if (!running(row)) return;
      tx.change(swarmParts, part, {
        run, state: state ?? "working", ...state && { endedAt: tx.now }, ...why && { why }, ...result && { result }, ...activity && { activity },
        ...cost && { cost: cost.cumulative ? cost : addCost(row.cost ?? null, cost) },
      });
    },
    stopPart: (tx: Tx, { part }: Of<typeof stopPart.input>) => {
      const row = tx.get(swarmParts, part);
      if (tx.by.person !== this.#context.me || tx.by.agent && tx.by.agent.session !== this.#live?.run) throw crewCannot("not-trusted");
      if (!row || !running(row)) throw crewCannot("not-running");
      this.#stop(tx, row.root, part);
    },
    listParts: ({ root }: Of<typeof listParts.input>, eye: Eye): Of<typeof listParts.output> => {
      if (eye.by.person !== this.#context.me || eye.by.agent && eye.by.agent.session !== this.#live?.run) throw crewCannot("not-trusted");
      const rows = rowsOf(eye, root);
      return {
        parts: rows.map(({ part, root, parent, request, depth, agent, title, model, thinking, state, activity, why, cost, startedAt, endedAt }) => ({
          part, root, parent, request, depth, agent, title, state, activity, startedAt,
          model: model ?? null, thinking: thinking ?? null, why: why ?? null, cost: cost ?? null, endedAt: endedAt ?? null,
        })),
        active: rows.filter(running).length, totalCost: totalCost(rows),
      };
    },
  };
}
