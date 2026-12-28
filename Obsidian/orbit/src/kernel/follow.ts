import type { Act, By } from "./store/act.ts";
import type { Changed, Collection, Follow } from "./declare.ts";
import type { Speaker } from "./orbit.ts";
import { previous } from "./own.ts";
import type { Part } from "./part.ts";
import { IMAGES, type Store } from "./store/store.ts";
import type { Work } from "./work.ts";

interface Todo { readonly act: Act; readonly at: number; tries: number }
export interface KeptFollows { readonly todo: [string, [Act, number][]][]; readonly known: string[] }
const TRIES = 5;

// What has to follow an act is done at least once; a call made here carries a key, so that its act is made once.
export class Follows {
  readonly #store: Store;
  readonly #work: Work;
  readonly #speak: (by: By, via: string, cause: Act) => Speaker;
  readonly #report: (where: string, error: unknown) => void;
  readonly #all = new Map<string, { part: Part; follow: Follow<any>; name: string }>();
  readonly #todo = new Map<string, Todo[]>();
  #known: readonly string[] | undefined;

  constructor(store: Store, work: Work, speak: (by: By, via: string, cause: Act) => Speaker, report: (where: string, error: unknown) => void) {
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
    if ((follow.from === "here" && act.device !== this.#store.device) || act.via === `follow:${name}`) return;
    for (const [at, change] of act.do.entries()) {
      if (change.in !== follow.fact.of.name) continue;
      try { if (!follow.fact.when(changed(follow.fact.of, change))) continue; } catch (error) { this.#report(name, error); continue; }
      const todo = this.#todo.get(name) ?? [];
      this.#todo.set(name, todo);
      if (!todo.some(one => one.act.act === act.act && one.at === at)) todo.push({ act, at, tries: 0 });
      this.#wake(name);
    }
  }

  #wake(name: string): void { void this.#work.once(`follow:${name}`, "soon", () => this.#drain(name)); }

  async #drain(name: string): Promise<void> {
    const { part, follow, name: key } = this.#all.get(name)!;
    const todo = this.#todo.get(name);
    while (todo?.length && part.on) {
      const item = todo[0]!, { act, at } = item, change = act.do[at]!;
      const alive = await part.start().catch(() => undefined);
      if (!alive) return;
      let steps = 0;
      const speaker = this.#speak(act.by, `follow:${name}`, act);
      const keyed: Speaker = { ...speaker, call: (operation, input, options) => speaker.call(operation, input, { key: `${name}/${act.act}/${at}/${steps++}`, ...options }) };
      try {
        await alive.handlers.follows![key]!({ ...changed(follow.fact.of, change), act, was: path => previous(this.#store, change, path) }, keyed);
      } catch (error) {
        if (alive.signal.aborted) return;
        if (++item.tries < TRIES) return this.#work.after(1000 * 4 ** item.tries, `follow:${name}`, () => this.#wake(name));
        this.#report(name, error);
      }
      todo.shift();
      await this.#work.breathe();
    }
    this.#store.keep();
  }

}

function changed(of: Collection<any>, change: Act["do"][number]): Changed<any> {
  const needed = Object.keys(of.fields).filter(name => !of.fields[name]!.optional && !of.fields[name]!.each);
  return { id: change.id, made: needed.every(name => change.set[name] != null) && !change.over, set: change.set as Changed<any>["set"] };
}
