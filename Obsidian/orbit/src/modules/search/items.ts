import { fileKinds, find, itemSources, type Answer, type FindInput, type ItemSource } from "../../contracts/search.ts";
import { Refusal, type Context, type Eye, type Item, type Name, type Stop } from "../../kernel/index.ts";
import { atOnce, batches, type ToIndex } from "../../shared/search/types.ts";
import { onStop } from "./line.ts";

type Packet = Extract<ToIndex, { do: "items" }>;
type Row = NonNullable<Packet["items"]>[number];
type Source = Item<{ readonly kind: string; readonly name: Name }, ItemSource>;
type Run = (set: string | null) => AsyncGenerator<Answer, Answer>;
interface Destination {
  sendItems(message: Packet): void;
  closed(path: string): boolean;
  /** Whether items are found by meaning too, so that the index has to know when a set holds all of them. */
  isMeant(): boolean;
  changed(): void;
}

class Upload {
  readonly set: string;
  readonly tag: string;
  readonly stop = new AbortController();
  readonly ready = Promise.withResolvers<void>();
  readonly finished = Promise.withResolvers<void>();
  readonly off = new Set<string>();
  packets = 0;
  complete = false;
  failure?: { error: unknown };

  constructor(set: string, tag: string) {
    this.set = set;
    this.tag = tag;
  }

  check() {
    if (this.failure) throw this.failure.error;
  }

  answer(value: Answer, all: boolean): Answer {
    const left = [...value.left];
    if (!all && !left.some(entry => entry.why === "private")) left.push({ why: "private", count: null, what: null });
    for (const what of this.off) {
      if (!left.some(entry => entry.why === "off" && entry.what === what)) left.push({ why: "off", count: null, what });
    }
    return { ...value, left, complete: value.complete && this.complete };
  }
}

export class SearchItems {
  readonly #home: Context;
  readonly #to: Destination;
  readonly #ready = Promise.withResolvers<void>();
  readonly #watches = new Map<ItemSource, Stop>();
  readonly #views = new Map<AbortSignal, Eye>();
  readonly #sets = new Map<string, Upload>();
  #sources: readonly Source[] = [];
  #starting: Upload | undefined;
  #serial = 0;
  #version = 0;

  constructor(context: Context, to: Destination) {
    this.#home = context;
    this.#to = to;
    context.defer(context.items(itemSources, sources => {
      const previous = this.#sources;
      this.#sources = sources.map(source => ({ ...source }));
      if (previous.length !== sources.length || previous.some((before, i) => {
        const now = sources[i]!;
        return before.id !== now.id || before.module !== now.module || before.data.kind !== now.data.kind ||
          before.code !== undefined && before.code !== now.code;
      })) {
        for (const [source, stop] of this.#watches) {
          if (sources.some(item => item.code === source)) continue;
          stop();
          this.#watches.delete(source);
        }
        this.#invalidate();
      }
      this.#ready.resolve();
    }));
    context.defer(context.rights(() => this.#invalidate()));
    onStop(context.signal, () => {
      this.#ready.resolve();
      this.#views.clear();
      this.#forget();
    });
  }

  #drop(upload: Upload) {
    if (upload.stop.signal.aborted) return;
    this.#sets.delete(upload.tag);
    upload.stop.abort();
    if (upload.packets && !this.#home.signal.aborted) this.#to.sendItems({ do: "items", set: upload.set, items: null, begins: true });
  }

  /** Whether what came in this set may still be found. */
  holds(set: string) { for (const upload of this.#sets.values()) if (upload.set === set) return !upload.stop.signal.aborted; return false; }

  reset() {
    for (const upload of this.#sets.values()) if (upload !== this.#starting) this.#drop(upload);
  }

  /** Another number after every change of what may be found among the items. */
  get version() { return this.#version; }

  #invalidate() {
    this.#version++;
    const visible = this.#views.size && this.#sets.size;
    for (const upload of this.#sets.values()) this.#drop(upload);
    if (visible && !this.#home.signal.aborted) this.#to.changed();
  }

  #forget() {
    for (const stop of this.#watches.values()) stop();
    this.#watches.clear();
    this.#invalidate();
  }

  open(signal: AbortSignal, viewer: Eye) {
    if (signal.aborted || viewer.signal.aborted || viewer.by.agent || viewer.by.person !== this.#home.me) return;
    this.#views.set(signal, viewer);
    onStop(AbortSignal.any([signal, viewer.signal]), () => {
      const first = this.#views.keys().next().value === signal;
      this.#views.delete(signal);
      if (!this.#views.size) this.#forget();
      else if (first) this.#invalidate();
    });
  }

  async #read(upload: Upload, item: Source, eye: Eye, all: boolean, reuse: boolean) {
    const timer = upload.set + "/" + item.id;
    const timeout = new AbortController();
    const signal = AbortSignal.any([timeout.signal, upload.stop.signal, eye.signal]);
    const stopped = Promise.withResolvers<null>();
    const cancel = () => stopped.resolve(null);
    const unwatch = onStop(signal, cancel);
    const collect = async () => {
      const source = item.code ?? await item.load();
      if (signal.aborted) {
        if (reuse && timeout.signal.aborted && !upload.stop.signal.aborted) this.#invalidate();
        return null;
      }
      if (reuse && !this.#watches.has(source)) this.#watches.set(source, source.watch(() => this.#invalidate()));
      const { by, all: list, get, fate, wrote, deleted, deletedOf, nameOf, readPrivate, text, texts, travel, asOf, said, past, recordHistory, may } = eye;
      const reader: Eye = { by, all: list, get, fate, wrote, deleted, deletedOf, nameOf, readPrivate, text, texts, travel, asOf, said, past, recordHistory, may, signal };
      const rows: Row[] = [];
      for await (const row of source.entries(reader, all ? "all" : "shared", path => this.#to.closed(path))) {
        if (signal.aborted) return null;
        rows.push({ ...row, kind: item.data.kind });
        if (rows.length % atOnce === 0) await this.#home.work.breathe();
      }
      return rows;
    };
    this.#home.work.after(1500, timer, () => timeout.abort());
    let rows: Row[] | null;
    try {
      rows = await Promise.race([collect(), stopped.promise]);
    } catch {
      rows = null;
    } finally {
      unwatch();
      this.#home.work.forget(timer);
    }
    if (upload.stop.signal.aborted || eye.signal.aborted) return;
    if (!rows) {
      upload.off.add(this.#home.say(item.data.name).slice(0, 200));
      return;
    }
    for (const items of batches(rows)) {
      if (upload.stop.signal.aborted || eye.signal.aborted) return;
      const begins = !upload.packets;
      if (begins) this.#starting = upload;
      try {
        this.#to.sendItems({ do: "items", set: upload.set, begins, items, ...(!all && { shared: true }) });
        upload.packets++;
      } finally {
        this.#starting = undefined;
      }
      if (items.length === atOnce) await this.#home.work.breathe();
    }
  }

  #start(tag: string | undefined, sources: readonly Source[], eye: Eye, all: boolean) {
    const set = "items:" + ++this.#serial;
    const upload = new Upload(set, tag ?? set);
    this.#sets.set(upload.tag, upload);
    this.#home.work.after(100, set, () => upload.ready.resolve());
    void Promise.all(sources.map(item => this.#read(upload, item, eye, all, !!tag))).catch(error => {
      upload.failure = { error };
    }).finally(() => {
      this.#home.work.forget(set);
      // An agent may see less than the person, so only his own set can say which items there are.
      if (tag && !all && !upload.failure && !upload.off.size && !upload.stop.signal.aborted && sources.length === this.#sources.length && upload.packets && this.#to.isMeant()) {
        this.#to.sendItems({ do: "items", set, begins: false, items: [], shared: true, whole: true });
      }
      upload.complete = true;
      upload.ready.resolve();
      upload.finished.resolve();
    });
    return upload;
  }

  async *#answers(upload: Upload, run: Run, all: boolean, signal: AbortSignal): AsyncGenerator<Answer, Answer | undefined> {
    await upload.ready.promise;
    while (!signal.aborted && !upload.stop.signal.aborted) {
      upload.check();
      const sent = upload.packets;
      const pages = run(sent ? upload.set : null);
      let page = await pages.next();
      try {
        while (!signal.aborted && !upload.stop.signal.aborted) {
          if (page.done) {
            if (!upload.complete) {
              yield upload.answer(page.value, all);
              await upload.finished.promise;
            }
            upload.check();
            if (sent !== upload.packets || signal.aborted || upload.stop.signal.aborted) break;
            return upload.answer(page.value, all);
          }
          yield upload.answer(page.value, all);
          page = await pages.next();
        }
      } finally {
        await pages.return(page.value);
      }
    }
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
      const viewer = !eye.by.agent && eye.by.person === this.#home.me ? this.#views.values().next().value : undefined;
      const tag = viewer && JSON.stringify([all, sources.map(s => s.id)]);
      const upload = (tag && this.#sets.get(tag)) || this.#start(tag, sources, viewer ?? eye, all);
      try {
        const answer = yield* this.#answers(upload, run, all, eye.signal);
        if (answer) return answer;
      } finally {
        if (!viewer || upload.failure) this.#drop(upload);
      }
    }
    throw new Refusal("stopped", { zh: "搜索已停止。", en: "Search stopped." });
  }
}
