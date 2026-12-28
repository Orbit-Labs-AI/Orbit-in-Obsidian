import type { EditorView } from "@codemirror/view";
import { picksOf } from "./picks.ts";
import type { DraftStore } from "./ports.ts";
import type { Base, Draft, DraftKey, Picked } from "./types.ts";

const PAUSE = 250;
const DAYS = 90;

export type Kept = "nothing" | "kept" | "only here";

export interface Question {
  late: boolean;
  failed?: string;
  without(): void;
  back(): void;
}

export interface UnheardEntry {
  readonly id: string;
  readonly reason: string;
  again(): void;
}

export interface WritingClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

const DEFAULT_CLOCK: WritingClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
  clearTimeout: id => globalThis.clearTimeout(id),
};

export function standInMergeThree(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs) return mine;
  if (mine === base) return theirs;
  if (theirs === base) return mine;
  const change = (text: string) => {
    let from = 0;
    let to = 0;
    while (from < base.length && from < text.length && base[from] === text[from]) from++;
    while (
      to < base.length - from
      && to < text.length - from
      && base[base.length - 1 - to] === text[text.length - 1 - to]
    ) {
      to++;
    }
    return { from, to: base.length - to, insert: text.slice(from, text.length - to) };
  };
  const [first, second] = [change(mine), change(theirs)].sort((a, b) => a.from - b.from || a.to - b.to);
  if (!first || !second || first.to > second.from) return null;
  if (first.to === second.from && first.from === first.to && second.from === second.to) return null;
  return (
    base.slice(0, first.from)
    + first.insert
    + base.slice(first.to, second.from)
    + second.insert
    + base.slice(second.to)
  );
}

export class Writing {
  readonly key: DraftKey;
  readonly #store: DraftStore;
  readonly #clock: WritingClock;
  readonly #tell = new Set<() => void>();
  readonly views = new Set<EditorView>();
  text = "";
  picks: readonly Picked[] = [];
  base: Base | undefined;
  mine = false;
  sending: string | undefined;
  failed: string | undefined;
  question: Question | undefined;
  unheard: readonly UnheardEntry[] = [];
  theirs: Base | undefined;
  meanwhile: readonly Base[] = [];
  restored: string | undefined;
  kept: Kept = "nothing";
  away: Promise<void> | undefined;
  settled = 0;
  #due = false;
  #running: Promise<void> | undefined;
  #loaded: Promise<void> | undefined;
  #saveQueue: Promise<void> = Promise.resolve();
  #generation = 0;
  #unread = false;

  constructor(store: DraftStore, key: DraftKey, clock: WritingClock = DEFAULT_CLOCK) {
    this.#store = store;
    this.key = key;
    this.#clock = clock;
  }

  read(): string {
    const [view] = this.views;
    if (view) {
      this.text = view.state.doc.toString();
      this.picks = picksOf(view.state);
    }
    return this.text;
  }

  watch(tell: () => void): () => void {
    this.#tell.add(tell);
    return () => this.#tell.delete(tell);
  }

  tell(): void {
    for (const tell of [...this.#tell]) tell();
  }

  get loaded(): Promise<void> {
    return this.#loaded ?? Promise.resolve();
  }

  load(join: (found: Draft) => void): Promise<void> {
    return (this.#loaded ??= this.#store.get(this.key).then(
      found => {
        if (found) join(found);
      },
      () => {
        this.#unread = true;
      },
    ));
  }

  adopt({ text, picks = [], base, sending, at }: Draft): void {
    Object.assign(this, {
      text,
      picks,
      base: base ?? this.base,
      sending,
      restored: at,
      mine: true,
      kept: "kept" as Kept,
    });
  }

  touch(): void {
    if (!this.away) this.sending = undefined;
    this.mine = true;
    this.#generation++;
    this.#due = true;
    this.#running ??= this.#write();
  }

  async #write(): Promise<void> {
    while (this.#due) {
      this.#due = false;
      await this.#enqueueSave();
      if (this.#due) {
        await new Promise<void>(resolve => {
          this.#clock.setTimeout(resolve, PAUSE);
        });
      }
    }
    this.#running = undefined;
  }

  #enqueueSave(): Promise<void> {
    const generation = this.#generation;
    const next = this.#saveQueue.then(() => this.#save(generation));
    this.#saveQueue = next.catch(() => {});
    return next;
  }

  async #save(generation: number): Promise<void> {
    await this.#loaded;
    if (generation !== this.#generation) return;
    if (this.mine) this.read();
    const { key, text, picks, base, sending, kept } = this;
    const own = this.mine && (base ? text !== base.text : Boolean(text.trim()));
    try {
      if (this.#unread) {
        if (!own) {
          this.kept = "nothing";
          if (kept !== this.kept) this.tell();
          return;
        }
        throw new Error("unread");
      }
      if (own) {
        await this.#store.put({
          key,
          text,
          at: new Date(this.#clock.now()).toISOString(),
          ...(picks.length ? { picks } : {}),
          ...(base ? { base } : {}),
          ...(sending ? { sending } : {}),
        });
      } else {
        await this.#store.delete(key);
      }
      if (generation === this.#generation) {
        this.kept = own ? "kept" : "nothing";
      }
    } catch {
      if (generation === this.#generation) {
        this.kept = own ? "only here" : "nothing";
      }
    }
    if (kept !== this.kept) this.tell();
  }

  async flush(): Promise<void> {
    await this.#loaded;
    if (!this.mine) return;
    this.#due = false;
    this.read();
    await this.#enqueueSave();
  }

  async forget(base?: Base): Promise<void> {
    Object.assign(this, {
      text: "",
      picks: [],
      base,
      mine: false,
      sending: undefined,
      failed: undefined,
      theirs: undefined,
      restored: undefined,
    });
    this.settled++;
    this.#generation++;
    this.#due = false;
    await this.#enqueueSave();
  }
}

export class Writings {
  readonly store: DraftStore;
  readonly #clock: WritingClock;
  readonly #open = new Map<string, { readonly writing: Writing; users: number }>();

  constructor(store: DraftStore, clock: WritingClock = DEFAULT_CLOCK) {
    this.store = store;
    this.#clock = clock;
  }

  async flush(): Promise<void> {
    await Promise.all([...this.#open.values()].map(({ writing }) => writing.flush()));
  }

  take(key: DraftKey): { readonly writing: Writing; readonly first: boolean; readonly leave: () => Promise<void> } {
    const name = JSON.stringify(key);
    const known = this.#open.get(name) ?? { writing: new Writing(this.store, key, this.#clock), users: 0 };
    const first = known.users === 0;
    this.#open.set(name, known);
    known.users++;
    const leave = async (): Promise<void> => {
      await known.writing.flush();
      await known.writing.away;
      if (!--known.users) this.#open.delete(name);
    };
    return { writing: known.writing, first, leave };
  }

  async tidy(now = this.#clock.now()): Promise<void> {
    for (const { key, at } of await this.store.list()) {
      if (Date.parse(at) < now - DAYS * 864e5) await this.store.delete(key);
    }
  }
}
