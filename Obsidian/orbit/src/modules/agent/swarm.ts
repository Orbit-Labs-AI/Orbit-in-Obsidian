import { isActive, requests, type RunKey, type Why } from "../../contracts/agent.ts";
import { reasons } from "../../contracts/agent-state.ts";
import {
  atOnce, crewCannot, crewLimits, listParts, maxMinutes, startPart, stopPart, swarmParts, updatePart,
  type Assignment, type Branch, type CostRecord, type Crew, type PartKey, type PartPlace, type PartWorker, type SwarmPartRow,
} from "../../contracts/crew.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, Refusal, same, type Context, type Eye, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { holdsSecret } from "../../shared/secret.ts";
import { addCost, totalCost } from "./cost.ts";

type Start = Of<typeof startPart.input>;
type Update = Of<typeof updatePart.input>;
type Part = Of<typeof startPart.output>;
type Place = Key | "own-chat" | undefined;

const keyOf = (root: RequestKey, slot: number): PartKey => `part:${digest(JSON.stringify([root, slot]))}`;
const runOf = (part: PartKey): RunKey => `run:${digest(part)}`;
const running = (row: SwarmPartRow) => isActive(row.state);
const isWhy = (code: string): code is Why => Object.hasOwn(reasons, code);
/** Why a part ended without an answer: what its worker was refused with, where that is a reason of a request. */
const whyOf = (error: unknown): Why => error instanceof Refusal ? isWhy(error.code) ? error.code : "rule" : "provider";

export function rowsOf(look: Pick<Eye, "get">, root: RequestKey): SwarmPartRow[] {
  const rows: SwarmPartRow[] = [];
  for (let slot = 0; slot < crewLimits.maxParts; slot++) {
    const row = look.get(swarmParts, keyOf(root, slot));
    if (!row || row.root !== root) break;
    rows.push(row);
  }
  return rows;
}

interface Job extends Part {
  readonly root: RequestKey;
  readonly session: string;
  readonly input: Start;
  readonly shared: boolean;
  readonly worker: PartWorker;
  readonly stop: AbortController;
  running: boolean;
  late: boolean;
}
interface Live {
  readonly root: RequestKey;
  readonly run: RunKey;
  readonly from: Speaker;
  readonly signal: AbortSignal;
  readonly workers: ReadonlyMap<string, PartWorker>;
  readonly place: Place;
  readonly shared: boolean;
  joined?: PromiseWithResolvers<string>;
}

export class Swarm {
  readonly #context: Context;
  readonly #session: string;
  readonly #jobs = new Map<PartKey, Job>();
  readonly #lives = new Map<RequestKey, Live>();
  readonly #pending = new Map<PartKey, Update>();

  constructor(context: Context, session: string) { this.#context = context; this.#session = session; }

  open(root: RequestKey, run: RunKey, from: Speaker, signal: AbortSignal, workers: ReadonlyMap<string, PartWorker>, place: Place): Crew {
    const live: Live = { root, run, from, signal, workers, place, shared: this.#shared(from) };
    this.#lives.set(root, live);
    const answer = Promise.withResolvers<string>();
    const close = () => {
      if (this.#lives.get(root) !== live) return;
      this.#lives.delete(root);
      for (const job of this.#jobs.values()) if (job.root === root && job.session === this.#session) { job.stop.abort(); this.#jobs.delete(job.part); }
      answer.resolve("");
    };
    AbortSignal.any([signal]).onabort = close;
    return {
      ...this.#branch(root, root),
      join: async text => {
        if (this.#lives.get(root) !== live || signal.aborted) throw crewCannot("not-running");
        live.joined = answer;
        this.#finish(live);
        return [text, await answer.promise].filter(Boolean).join("\n\n");
      },
    };
  }

  /** After a restart: what was at work is closed as interrupted, and what was waiting goes on. */
  async resume(crew: () => Promise<ReadonlyMap<string, PartWorker>>): Promise<void> {
    const rows = [...this.#context.all(swarmParts)];
    if (!rows.length) return;
    let workers: ReadonlyMap<string, PartWorker> | undefined;
    const jobs = new Map<PartKey, Job>();
    for (const row of rows) {
      if (row.state === "working" || row.state === "publishing") {
        await this.#save({ part: row.part, run: runOf(row.part), state: "failed", why: "interrupted" });
      } else if (row.state === "waiting") {
        workers ??= await crew();
        const worker = workers.get(row.agent);
        if (!worker || !row.prompt.trim() || !this.#context.get(requests, row.root)) {
          await this.#save({ part: row.part, run: runOf(row.part), state: "stopped" });
        } else {
          const stop = new AbortController();
          jobs.set(row.part, {
            part: row.part, request: row.request, depth: row.depth, root: row.root, session: row.session, worker, stop, running: false, late: false,
            shared: await this.#sharedAt(row.agent, row.part, row.place ?? undefined, stop.signal),
            input: { root: row.root, parent: row.parent, agent: row.agent, title: row.title, prompt: row.prompt, ...row.model != null && { model: row.model }, ...row.thinking != null && { thinking: row.thinking } },
          });
        }
      }
    }
    for (const [part, job] of jobs) this.#jobs.set(part, job);
    this.#next();
  }

  /** Only the crew of a live root and the workers of its parts hold this. The row is written by the module itself, so that a run which has read something private may still hand out a part; `listParts` and `stopPart` keep other runs from it. */
  #branch(root: RequestKey, parent: RequestKey): Branch {
    return { start: async (input: Assignment, key: string) => {
      const live = this.#lives.get(root);
      if (!live || live.signal.aborted) throw crewCannot("not-running");
      const name = digest(JSON.stringify([root, parent, key]));
      return (await this.#context.work.run({ lane: "now", from: this.#context.own, signal: live.signal }, caller => caller.call(startPart, { ...input, root, parent, name }, { signal: live.signal }))).out;
    } };
  }

  /** Whether others may read what a voice is told: in a team, wherever its answer stands, unless that is the person's own. */
  #shared(voice: Speaker): boolean { return this.#context.workspace.kind === "team" && this.#context.look(voice).sharedAnswer; }

  /** Whether others may read what a part that goes on after a restart is told: its answer would stand where the root's did. */
  #sharedAt(agent: string, part: PartKey, place: Place, signal: AbortSignal): Promise<boolean> {
    return this.#context.work.run({ lane: "now", signal }, from => {
      const voice = this.#context.use(agentEntry).open({
        agent: { id: agent, session: runOf(part) }, from, signal, ...place && { answer: { at: place } },
        bounds: () => ({ yes: false, code: "not-allowed", says: { zh: "Swarm 子任务不能自己操作任何内容。", en: "A Swarm part can’t do anything on its own." } }),
      });
      return this.#shared(voice);
    });
  }

  #finish(live: Live): void {
    if (!live.joined || [...this.#jobs.values()].some(job => job.root === live.root)) return;
    live.joined.resolve(rowsOf(this.#context.own, live.root).flatMap(row => row.state === "answered" && row.result ? [row.result] : []).join("\n\n"));
  }

  #next(): void {
    if (this.#context.signal.aborted) return;
    const most = Math.min(crewLimits.maxAtOnce, this.#context.setting(atOnce)), longest = this.#context.setting(maxMinutes) * 60_000;
    const busy = (root?: RequestKey) => [...this.#jobs.values()].filter(job => job.running && (root === undefined || job.root === root)).length;
    for (const job of this.#jobs.values()) {
      if (busy() >= crewLimits.maxAtOnce) break;
      if (job.running || job.stop.signal.aborted || busy(job.root) >= most) continue;
      job.running = true;
      const key = `part:${job.part}`;
      this.#context.work.after(longest, key, () => { job.late = true; job.stop.abort(); });
      void this.#execute(job).catch(error => {
        if (!this.#context.signal.aborted) this.#context.work.once("swarm-error", "now", () => { throw error; });
      }).finally(() => {
        this.#context.work.forget(key);
        this.#jobs.delete(job.part);
        this.#next();
      });
    }
    for (const live of this.#lives.values()) this.#finish(live);
  }

  async #save(input: Update): Promise<void> {
    this.#pending.set(input.part, input);
    try {
      await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => { await caller.call(updatePart, input); });
    } finally { this.#pending.delete(input.part); }
  }

  async #execute(job: Job): Promise<void> {
    const { part, request, depth, root, stop: { signal }, worker, input } = job;
    const run = runOf(part);
    const record = (fields: Omit<Update, "part" | "run">) => this.#save({ part, run, ...fields });
    let updates = Promise.resolve();
    const progress = (activity: string, cost?: CostRecord) => updates = updates.then(async () => {
      if (!signal.aborted) await record({ activity, ...cost && { cost } });
    });
    let end: Omit<Update, "part" | "run">;
    try {
      await progress(input.title);
      signal.throwIfAborted();
      const live = this.#lives.get(root), place: PartPlace = { shared: job.shared };
      if (!worker.permits(input, place)) throw crewCannot("not-trusted");
      const result = await worker.work({ ...input, root, request, run, depth, place, signal, progress, ...this.#branch(root, request) });
      await updates;
      if (!result.text.trim() || result.text.length > 200_000) throw crewCannot("unbounded");
      end = { state: "answered", result: result.text, ...result.cost && { cost: result.cost } };
    } catch (error) {
      if (this.#context.signal.aborted || signal.aborted && !job.late) return;
      end = { state: "failed", why: signal.aborted ? "time" : whyOf(error) };
    }
    await record(end);
  }

  /** The parts of a root of this session end with it; those that went on after a restart belong to no run and stay. */
  ended(tx: Tx, root: RequestKey, retired: readonly RequestKey[]): void {
    const pending = rowsOf(tx, root).find(row => running(row) && row.session === this.#session);
    const updates: Update[] = pending ? [{ part: pending.part, state: "stopped" }] : [];
    for (const request of retired) {
      const part = keyOf(request, 0);
      if (tx.get(swarmParts, part)) updates.push({ part });
    }
    if (updates.length) tx.onSaved(() => {
      this.#context.work.once(`end-parts:${root}`, "now", async () => {
        for (const update of updates) await this.#save(update);
        for (const job of this.#jobs.values()) if (retired.includes(job.root)) { job.stop.abort(); this.#jobs.delete(job.part); }
      });
    });
  }

  #stop(tx: Tx, root: RequestKey, keeps: (row: SwarmPartRow) => boolean, only?: PartKey): void {
    const rows = rowsOf(tx, root);
    const targets = new Set<RequestKey>(only ? [] : [root]);
    for (const row of rows) {
      if (row.part !== only && !targets.has(row.parent)) continue;
      targets.add(row.request);
      if (!running(row) || !keeps(row)) continue;
      tx.change(swarmParts, row.part, { state: "stopped", endedAt: tx.now });
      tx.onSaved(() => {
        const job = this.#jobs.get(row.part);
        if (!job) return;
        job.stop.abort();
        if (!job.running) this.#jobs.delete(job.part);
      });
    }
    tx.onSaved(() => { for (const live of this.#lives.values()) this.#finish(live); });
  }

  readonly operations = {
    startPart: (tx: Tx, input: Start): Part => {
      const { root, parent, title, agent, model, thinking, prompt, name } = input;
      const live = this.#lives.get(root), row = tx.get(requests, root);
      if (tx.by.person !== this.#context.me || row?.from) throw crewCannot("cross-person");
      if (!live || live.root !== root || live.signal.aborted || row?.run !== live.run || row.state !== "working") throw crewCannot("not-running");
      if (tx.by.agent && tx.by.agent.session !== live.run) throw crewCannot("not-trusted");
      const rows = rowsOf(tx, root), named = name ? rows.find(one => one.name === name && one.parent === parent) : undefined;
      if (named) return { part: named.part, request: named.request, depth: named.depth };
      if (holdsSecret(title) || holdsSecret(prompt)) throw crewCannot("secret");
      const worker = live.workers.get(agent);
      if (!worker) throw crewCannot("program-missing");
      if (worker.owner !== tx.by.person || !worker.permits(input, { shared: live.shared })) throw crewCannot("not-trusted");
      const above = rows.find(r => r.request === parent);
      if (parent !== root && (!above || !running(above) || !above.run)) throw crewCannot("not-running");
      if (parent === root && live.joined) throw crewCannot("not-running");
      const depth = (above?.depth ?? 0) + 1;
      if (depth > crewLimits.maxDepth) throw crewCannot("depth-limit");
      if (rows.length >= crewLimits.maxParts) throw crewCannot("parts-limit");
      const request: RequestKey = `request:${digest(JSON.stringify([root, parent, rows.length]))}`;
      const part = tx.create(swarmParts, {
        root, request, parent, agent, title, prompt, depth, state: "waiting", activity: "", startedAt: tx.now, session: row.session, place: live.place ?? null,
        ...name && { name }, ...model && { model }, ...thinking && { thinking },
      }, { key: keyOf(root, rows.length) });
      tx.onSaved(() => {
        if (this.#lives.get(root) !== live || live.signal.aborted) return;
        this.#jobs.set(part, { part, request, depth, root, session: this.#session, worker, input, shared: live.shared, running: false, late: false, stop: new AbortController() });
        this.#next();
      });
      return { part, request, depth };
    },
    updatePart: (tx: Tx, input: Update) => {
      const { part, run, cost, state, activity, result, why } = input, row = tx.get(swarmParts, part);
      if (!row || !same(input, this.#pending.get(part))) throw crewCannot("not-running");
      if (!run) {
        if (state === "stopped") this.#stop(tx, row.root, own => own.session === this.#session);
        else for (const old of rowsOf(tx, row.root)) tx.change(swarmParts, old.part, { title: "", activity: "", prompt: "", model: null, thinking: null, result: null, cost: null });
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
      const row = tx.get(swarmParts, part), live = row && this.#lives.get(row.root);
      if (tx.by.person !== this.#context.me || tx.by.agent && tx.by.agent.session !== live?.run) throw crewCannot("not-trusted");
      if (!row || !running(row)) throw crewCannot("not-running");
      this.#stop(tx, row.root, () => true, part);
    },
    listParts: ({ root }: Of<typeof listParts.input>, eye: Eye): Of<typeof listParts.output> => {
      if (eye.by.person !== this.#context.me || eye.by.agent && eye.by.agent.session !== this.#lives.get(root)?.run) throw crewCannot("not-trusted");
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
