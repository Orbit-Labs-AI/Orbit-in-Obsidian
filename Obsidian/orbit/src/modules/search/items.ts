import { fileKinds, find, itemSources, type Answer, type FindInput, type ItemSource } from "../../contracts/search.ts";
import { Refusal, type Context, type Eye, type Item, type Stop } from "../../kernel/index.ts";
import { atOnce, type ToIndex } from "../../shared/search/types.ts";

type Packet = Extract<ToIndex, { do: "items" }>;
type Source = Item<{ readonly kind: string }, ItemSource>;
type Run = (set: string | null) => AsyncGenerator<Answer, Answer>;
interface Destination {
  sendItems(message: Packet): void;
  closed(path: string): boolean;
  changed(): void;
}

export class SearchItems {
  readonly #home: Context;
  readonly #to: Destination;
  readonly #ready = Promise.withResolvers<void>();
  readonly #watches = new Map<ItemSource, Stop>();
  readonly #kept = new Map<string, string>();
  #sources: readonly Source[] = [];
  #serial = 0;
  #views = 0;
  #version = 0;

  constructor(context: Context, to: Destination) {
    this.#home = context;
    this.#to = to;
    context.defer(context.items(itemSources, sources => {
      this.#sources = sources;
      this.#forget();
      this.#ready.resolve();
    }));
    context.defer(context.rights(() => this.#invalidate()));
    context.signal.addEventListener("abort", () => {
      this.#ready.resolve();
      this.#forget();
    }, { once: true });
  }

  #drop(set: string) {
    if (!this.#home.signal.aborted) this.#to.sendItems({ do: "items", set, items: null, begins: true });
  }

  reset() {
    this.#version++;
    for (const set of this.#kept.values()) this.#drop(set);
    this.#kept.clear();
  }

  #invalidate() {
    const visible = this.#kept.size > 0 && this.#views > 0;
    this.reset();
    if (visible && !this.#home.signal.aborted) this.#to.changed();
  }

  #forget() {
    for (const stop of this.#watches.values()) stop();
    this.#watches.clear();
    this.#invalidate();
  }

  open(signal: AbortSignal) {
    if (signal.aborted) return;
    this.#views++;
    signal.addEventListener("abort", () => { if (!--this.#views) this.#forget(); }, { once: true });
  }

  #watch(source: ItemSource) {
    if (this.#watches.has(source)) return;
    this.#watches.set(source, source.watch(() => this.#invalidate()));
  }

  async #send(set: string, sources: readonly Source[], eye: Eye, all: boolean, reuse: boolean, version: number) {
    let begins = true, rows: NonNullable<Packet["items"]>[number][] = [];
    const flush = () => {
      this.#to.sendItems({ do: "items", set, begins, items: rows });
      begins = false;
      rows = [];
    };
    for (const item of sources) {
      const source = item.code ?? await item.load();
      if (this.#version !== version || eye.signal.aborted) return;
      if (reuse) this.#watch(source);
      for await (const row of source.entries(eye, all ? "all" : "shared", path => this.#to.closed(path))) {
        if (this.#version !== version || eye.signal.aborted) return;
        rows.push({ ...row, kind: item.data.kind });
        if (rows.length === atOnce) {
          flush();
          await this.#home.work.breathe();
        }
      }
    }
    if ((rows.length || begins) && this.#version === version && !eye.signal.aborted) flush();
  }

  async *find(input: FindInput, eye: Eye, run: Run): AsyncGenerator<Answer, Answer> {
    await this.#ready.promise;
    const kinds = input.kinds?.length ? new Set(input.kinds) : null;
    while (!eye.signal.aborted && !this.#home.signal.aborted) {
      const sources = this.#sources.filter(source => !kinds || kinds.has(source.data.kind));
      if (kinds && [...kinds].some(kind => !Object.hasOwn(fileKinds, kind) && !sources.some(s => s.data.kind === kind))) {
        throw new Refusal("unknown-kind", find.refuses["unknown-kind"]);
      }
      if (!sources.length || input.path) return yield* run(null);
      const all = !!input.private && eye.by.person === this.#home.me && eye.readPrivate();
      const reuse = !!this.#views && !eye.by.agent && eye.by.person === this.#home.me;
      const tag = JSON.stringify([all, sources.map(s => s.id)]);
      const version = this.#version;
      const cached = reuse ? this.#kept.get(tag) : undefined;
      const set = cached ?? "items:" + ++this.#serial;
      let transient = !cached;
      try {
        if (!cached) {
          await this.#send(set, sources, eye, all, reuse, version);
          if (version !== this.#version || eye.signal.aborted) continue;
          if (reuse && !this.#kept.has(tag)) { this.#kept.set(tag, set); transient = false; }
        }
        const pages = run(set);
        let page = await pages.next();
        try {
          for (;;) {
            const { value, done } = page;
            if (version !== this.#version || eye.signal.aborted) break;
            const answer: Answer = all ? value : {
              ...value, left: [...value.left, { why: "private", count: null, what: null }],
            };
            if (done) return answer;
            yield answer;
            page = await pages.next();
          }
        } finally { await pages.return(page.value); }
      } finally {
        if (transient) this.#drop(set);
      }
    }
    throw new Refusal("stopped", { zh: "搜索已停止。", en: "Search stopped." });
  }
}
