import type { Act } from "./store/act.ts";
import type { Changed, Event, Follow } from "./declare.ts";
import type { Speaker } from "./orbit.ts";
import { previous } from "./own.ts";
import type { Part } from "./part.ts";
import { IMAGES, type Store } from "./store/store.ts";
import type { Work } from "./work.ts";
import { same } from "./store/table.ts";

interface Todo { readonly act: Act; readonly at: number; tries: number }
export interface KeptFollows { readonly todo: [string, [Act, number][]][]; readonly known: string[] }
const TRIES = 5;

// What has to follow an act is done at least once; a call made here carries a key, so that its act is made once.
export class Follows {
  readonly #store: Store;
  readonly #work: Work;
  readonly #speak: (owner: AbortSignal, here: boolean, cause: Act, signal: AbortSignal, key: string) => Speaker;
  readonly #report: (where: string, error: unknown) => void;
  readonly #all = new Map<string, { part: Part; follow: Follow<any>; name: string }>();
  readonly #todo = new Map<string, Todo[]>();
  #known: readonly string[] | undefined;

  constructor(store: Store, work: Work, speak: (owner: AbortSignal, here: boolean, cause: Act, signal: AbortSignal, key: string) => Speaker, report: (where: string, error: unknown) => void) {
    this.#store = store;
    this.#work = work;
    this.#speak = speak;
    this.#report = report;
  }

  add(part: Part): void { for (const [name, follow] of Object.entries(part.of.follows ?? {})) this.#all.set(`${part.id}.${name}`, { part, follow, name }); }
  restore(kept: KeptFollows | undefined): void {
    this.#known = kept?.known;
    for (const [name, todo] of kept?.todo ?? []) if (this.#all.has(name)) this.#todo.set(name, todo.map(([act, at]) => ({ act, at, tries: 0 })));
  }
  keep(): KeptFollows { return { todo: [...this.#todo].map(([name, todo]) => [name, todo.map(({ act, at }) => [act, at])]), known: [...this.#all].filter(([, { part }]) => part.on).map(([name]) => name) }; }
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
    if (local(follow) && !this.#origin(act)) return;
    for (const [at, change] of act.do.entries()) {
      const declaration = "event" in follow ? follow.event : follow.fact;
      if (change.in !== declaration.of.name || ("event" in follow && !matches(follow.event, change))) continue;
      const todo = this.#todo.get(name) ?? [];
      this.#todo.set(name, todo);
      if (!todo.some(one => one.act.act === act.act && one.at === at)) todo.push({ act, at, tries: 0 });
      this.#wake(name);
    }
  }

  #origin(act: Act): boolean { return act.device === this.#store.device && this.#store.origin(act); }

  #wake(name: string): void { void this.#work.once(`follow:${name}`, "soon", () => this.#drain(name)); }

  async #drain(name: string): Promise<void> {
    const { part, follow, name: key } = this.#all.get(name)!;
    const todo = this.#todo.get(name);
    while (todo?.length && part.on) {
      const item = todo[0]!, { act, at } = item, change = act.do[at]!;
      try {
        if ((local(follow) && !this.#origin(act)) || ("fact" in follow && !follow.fact.when(changed(change)))) { todo.shift(); continue; }
        const alive = await part.start();
        await this.#work.limit(60_000, alive.signal, signal => {
          const effect = JSON.stringify([name, act.act, at]);
          const speaker = this.#speak(alive.signal, local(follow), act, signal, effect);
          const of = "event" in follow ? follow.event.of : follow.fact.of;
          return alive.handlers.follows![key]!({
            ...changed(change), act, n: act.n, by: act.by, device: act.device, at: act.at, record: change.id, operation: act.op,
            here: this.#origin(act), via: act.via, key: effect, ...(act.undoes ? { undoes: act.undoes } : {}),
            was: path => previous(this.#store, change, path), now: () => this.#store.lookUp.get(of, change.id),
          }, speaker);
        });
      } catch (error) {
        if (!part.on || todo !== this.#todo.get(name)) return;
        if (++item.tries < TRIES) return this.#work.after(1000 * 4 ** item.tries, `follow:${name}`, () => this.#wake(name));
        this.#report(name, error);
      }
      todo.shift();
      await this.#work.breathe();
    }
    this.#store.keep();
  }

}

const local = (follow: Follow<any>) => "event" in follow ? follow.runs === "once" : follow.from === "here";
function matches(event: Event<any>, change: Act["do"][number]): boolean {
  const what = change.made ? "created" : "$gone" in change.set ? "deleted" : change.off?.includes("$gone") ? "restored" : "changed";
  const paths = [...Object.keys(change.set), ...change.off ?? []];
  return event.is === what && (!event.fields || paths.some(path => event.fields!.includes(path.split("/")[0]!)))
    && Object.entries(event.to ?? {}).every(([name, values]) => Object.hasOwn(change.set, name) && values?.some(value => same(value, change.set[name])));
}

function changed(change: Act["do"][number]): Changed<any> {
  return { id: change.id, made: !!change.made, set: change.set as Changed<any>["set"] };
}
