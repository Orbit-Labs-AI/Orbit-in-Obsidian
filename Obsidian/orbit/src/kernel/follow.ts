import type { Act } from "./store/act.ts";
import { Seen } from "./store/seen.ts";
import { writeWhole, type Host } from "./store/host.ts";
import type { Event, Follow } from "./declare.ts";
import type { Speaker } from "./orbit.ts";
import { Refusal } from "./store/schema.ts";
import type { Part } from "./part.ts";
import { IMAGES, type Store } from "./store/store.ts";
import type { Work } from "./work.ts";
import { freeze, same } from "./store/table.ts";

interface Todo { readonly act: Act; readonly at: number; tries: number; until: number; readonly skipped: Set<string> }
export interface KeptFollows { readonly todo: [string, [Act, number][]][]; readonly known: string[] }
const TRIES = 5, RECEIPTS = "kernel/delivered.json";
interface Delivered { readonly seen: string; readonly known: string[]; readonly pending: string[] }
const identity = (name: string, { act, at }: Pick<Todo, "act" | "at">) => JSON.stringify([name, act.act, at]);

export class Follows {
  readonly #store: Store;
  readonly #host: Host;
  #noted?: { seen: Seen; known: Set<string>; pending: Set<string> };
  #dirty = false;
  #held?: string[];
  readonly #work: Work;
  readonly #speak: (owner: AbortSignal, here: boolean, cause: Act, signal: AbortSignal, key: string, skipped: Set<string>) => Speaker;
  readonly #report: (where: string, error: unknown) => void;
  readonly #all = new Map<string, { part: Part; follow: Follow<any>; name: string }>();
  readonly #todo = new Map<string, Todo[]>();
  #known: readonly string[] | undefined;

  constructor(host: Host, store: Store, work: Work, speak: (owner: AbortSignal, here: boolean, cause: Act, signal: AbortSignal, key: string, skipped: Set<string>) => Speaker, report: (where: string, error: unknown) => void) {
    this.#host = host;
    this.#store = store;
    this.#work = work;
    this.#speak = speak;
    this.#report = report;
  }

  add(part: Part): void { for (const [name, follow] of Object.entries(part.of.follows ?? {})) this.#all.set(`${part.id}.${name}`, { part, follow, name }); }
  async restore(kept: KeptFollows | undefined): Promise<void> {
    this.#known = kept?.known;
    const saved = await this.#host.local.read(RECEIPTS);
    if (saved) {
      const { seen, known, pending } = JSON.parse(saved) as Delivered;
      this.#noted = { seen: Seen.from(seen), known: new Set(known), pending: new Set(pending) };
    }
    for (const [name, todo] of kept?.todo ?? []) if (this.#all.has(name)) for (const [act, at] of todo) this.#queue(name, act, at);
  }
  #enabled(): string[] { return this.#held ?? [...this.#all].filter(([, { part }]) => part.on).map(([name]) => name); }
  hold(): void { this.#held = this.#enabled(); }
  keep(): KeptFollows { return { todo: [...this.#todo].map(([name, todo]) => [name, todo.map(({ act, at }) => [act, at])]), known: this.#enabled() }; }
  #noteDelivery(): void {
    if (this.#dirty) return;
    this.#dirty = true;
    this.#work.after(500, RECEIPTS, () => this.#work.once(RECEIPTS, "now", async () => {
      this.#dirty = false;
      const pending = [...this.#todo].flatMap(([name, list]) => list.map(item => identity(name, item)));
      await writeWhole(this.#host.local, RECEIPTS, JSON.stringify({ seen: this.#store.known, known: this.#enabled(), pending }));
    }, ["kernel:look"]));
  }
  get open(): number { return [...this.#todo.values()].reduce((sum, todo) => sum + todo.length, 0); }
  begin(): void { for (const name of this.#todo.keys()) this.#wake(name); }
  forget(part: Part): void { for (const [name, one] of this.#all) if (one.part === part) { this.#todo.delete(name); this.#work.forget(`follow:${name}`); } }

  catchUp(part: Part): void {
    for (const [name, one] of this.#all) {
      if (one.part !== part || !one.follow.past || this.#known?.includes(name)) continue;
      void this.#work.do([IMAGES], "soon", async () => {
        for await (const acts of this.#store.log.all()) for (const act of acts) if (this.#store.knows(act.act)) this.#note(name, act);
      });
    }
  }

  news(act: Act, past: boolean): void {
    for (const [name, { part, follow }] of this.#all) if (part.on && !(past && !follow.past)) this.#note(name, act);
  }

  #note(name: string, act: Act): void {
    const { follow } = this.#all.get(name)!;
    if (follow.runs === "once" && !this.#origin(act)) return;
    for (const [at, change] of act.do.entries()) {
      if (!matches(follow.event, change)) continue;
      this.#queue(name, act, at);
      if (this.#store.ready) this.#wake(name);
    }
  }

  #queue(name: string, act: Act, at: number): void {
    const noted = this.#noted;
    if (noted?.known.has(name) && noted.seen.has(act.act) && !noted.pending.has(identity(name, { act, at }))) return;
    const todo = this.#todo.get(name) ?? [];
    this.#todo.set(name, todo);
    if (!todo.some(one => one.act.act === act.act && one.at === at)) todo.push({ act, at, tries: 0, until: 0, skipped: new Set() });
  }

  #origin(act: Act): boolean { return act.device === this.#store.device && this.#store.origin(act); }

  #wake(name: string): void { void this.#work.once(`follow:${name}`, "now", () => this.#drain(name)); }

  async #drain(name: string): Promise<void> {
    const { part, follow, name: key } = this.#all.get(name)!;
    const todo = this.#todo.get(name);
    while (todo?.length && part.on) {
      const item = todo[0]!, { act, at } = item, change = act.do[at]!;
      if (item.until > this.#host.clock.now()) return;
      try {
        if (follow.runs === "once" && !this.#origin(act)) { todo.shift(); this.#noteDelivery(); continue; }
        const alive = await part.start();
        await this.#work.limit(60_000, alive.signal, signal => {
          const effect = identity(name, item);
          const speaker = this.#speak(alive.signal, this.#origin(act), act, signal, effect, item.skipped);
          const { of } = follow.event;
          return alive.handlers.follows![key]!(freeze({
            id: change.id, made: !!change.made, set: change.set, act, n: act.n, by: act.by, device: act.device, at: act.at, record: change.id, operation: act.op,
            here: this.#origin(act), private: this.#store.privateEvent(act), via: act.via, key: effect, ...(act.undoes ? { undoes: act.undoes } : {}),
            was: (path: string) => previous(this.#store, change, path), now: () => this.#store.lookUp.get(of, change.id),
            asOf: () => this.#store.archive.asOf(of, change.id, act.act),
          }), speaker);
        });
      } catch (error) {
        if (!part.on || todo !== this.#todo.get(name)) return;
        if (++item.tries < TRIES) {
          const wait = 1000 * 4 ** item.tries;
          item.until = this.#host.clock.now() + wait;
          return this.#work.after(wait, `follow:${name}`, () => this.#wake(name));
        }
        this.#report(name, error);
      }
      todo.shift();
      this.#noteDelivery();
      await this.#work.breathe();
    }
    this.#store.keep();
  }
}

async function previous(store: Store, change: Act["do"][number], path: string): Promise<unknown> {
  const ids = Object.hasOwn(change.over ?? {}, path) ? change.over![path]! : [];
  let value: unknown = null;
  for (const id of ids) {
    const act = await store.log.find(id);
    const before = act?.do.find(c => c.in === change.in && c.id === change.id && Object.hasOwn(c.set, path));
    if (!before) throw new Refusal("on-its-way", "the original is not here");
    if (id === ids[0]) value = before.set[path] ?? null;
  }
  return value;
}

export function matches(event: Event<any>, change: Act["do"][number]): boolean {
  if (change.in !== event.of.id) return false;
  const what = change.made ? "created" : !("$gone" in change.set) ? "changed" : change.set.$gone ? "deleted" : "restored";
  const paths = Object.keys(change.set);
  return event.is === what && (!event.fields || paths.some(path => event.fields!.includes(path.split("/")[0]!)))
    && Object.entries(event.to ?? {}).every(([name, values]) => Object.hasOwn(change.set, name) && values?.some(value => same(value, change.set[name])));
}
