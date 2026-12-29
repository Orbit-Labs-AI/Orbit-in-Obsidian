import type { EditorView } from "@codemirror/view";
import { forcedOf, lapsedOf, picksOf } from "./picks.ts";
import type { DraftStore, FieldClock } from "./ports.ts";
import type { Base, Draft, DraftKey, Picked, SendingQuestion } from "./types.ts";

export type Kept = "nothing" | "kept" | "only here";

export interface Question {
  late: boolean;
  failed?: string;
  readonly without?: () => void;
  back(): void;
}

export interface UnheardEntry {
  readonly id: string;
  readonly reason: string;
  again(): Promise<void>;
}

export interface RestoredSending {
  readonly key: string;
  readonly question: SendingQuestion | undefined;
}

export interface ForgetOptions {
  readonly withdraw?: boolean;
}

export class Writing {
  readonly key: DraftKey;
  readonly #store: DraftStore;
  readonly #clock: FieldClock;
  readonly #tell = new Set<() => void>();
  readonly views = new Set<EditorView>();
  text = "";
  picks: readonly Picked[] = [];
  lapsed: readonly Picked[] = [];
  forced: ReadonlySet<string> = new Set();
  base: Base | undefined;
  mine = false;
  sending: string | undefined;
  sendingQuestion: SendingQuestion | undefined;
  failed: string | undefined;
  question: Question | undefined;
  slowSend: { readonly back: () => void } | undefined;
  unheard: readonly UnheardEntry[] = [];
  theirs: Base | undefined;
  meanwhile: readonly Base[] = [];
  restored: string | undefined;
  restoredSending: RestoredSending | undefined;
  mergedNotice = false;
  kept: Kept = "nothing";
  away: Promise<void> | undefined;
  onItsWay = false;
  settled = 0;

  #release: (() => void) | undefined;
  readonly #hold: (() => () => void) | undefined;
  #due = false;
  #edit = 0;
  #saved = 0;
  #editedAt: number | string | undefined;
  #confirmed: Draft | undefined;
  #writingLoop: Promise<void> | undefined;
  #queue: Promise<void> = Promise.resolve();
  #forgetGen = 0;
  #loadVersion = 0;
  #loaded: Promise<void> | undefined;
  #reading: Promise<void> | undefined;
  #isLoaded = false;
  #unread = false;
  #join: ((found: Draft) => void) | undefined;
  readonly #withdrawnKeys = new Set<string>();

  constructor(store: DraftStore, key: DraftKey, clock: FieldClock, hold?: () => () => void) {
    this.#hold = hold;
    this.#store = store;
    this.key = key;
    this.#clock = clock;
  }

  get loaded(): boolean {
    return this.#isLoaded;
  }

  get unread(): boolean {
    return this.#unread;
  }

  get loadVersion(): number {
    return this.#loadVersion;
  }

  get forgetGeneration(): number {
    return this.#forgetGen;
  }

  isWithdrawn(sendingKey: string): boolean {
    return this.#withdrawnKeys.has(sendingKey);
  }

  withdrawCurrent(): void {
    if (this.sending) this.#withdrawnKeys.add(this.sending);
    this.#forgetGen++;
  }

  whenLoaded(): Promise<void> {
    return this.#loaded ?? Promise.resolve();
  }

  read(): string {
    const [view] = this.views;
    if (view) {
      this.text = view.state.doc.toString();
      this.picks = picksOf(view.state);
      this.lapsed = lapsedOf(view.state);
      this.forced = forcedOf(view.state);
    }
    return this.text;
  }

  watch(tell: () => void): () => void {
    this.#tell.add(tell);
    return () => {
      this.#tell.delete(tell);
    };
  }

  tell(): void {
    for (const tell of [...this.#tell]) tell();
  }

  load(join: (found: Draft) => void): Promise<void> {
    this.#join = join;
    if (this.#loaded && (!this.#unread || this.onItsWay)) return this.#loaded;
    if (this.#forgetGen > 0 && !this.#unread) {
      this.#isLoaded = true;
      this.#loaded = Promise.resolve();
    } else {
      this.#loaded = this.#look();
    }
    return this.#loaded;
  }

  #look(): Promise<void> {
    const gen = this.#forgetGen, again = this.#unread;
    return this.#reading ??= this.#store.get(this.key).then(
      found => {
        this.#reading = undefined;
        this.#isLoaded = true;
        const forgotten = gen !== this.#forgetGen;
        this.#unread = Boolean(found) && (this.onItsWay || (again && forgotten));
        if (!found || this.#unread || forgotten) return;
        this.#loadVersion++;
        this.#join?.(found);
      },
      () => {
        this.#reading = undefined;
        this.#isLoaded = true;
        this.#unread = true;
      },
    );
  }

  adopt(draft: Draft): void {
    const { text, picks = [], lapsed = [], base, sending, question, at } = draft;
    this.#confirmed = draft;
    this.#saved = ++this.#edit;
    this.#editedAt = at;
    this.text = text;
    this.picks = [...picks];
    this.lapsed = [...lapsed];
    this.forced = new Set();
    this.base = base ?? this.base;
    this.sending = sending;
    this.sendingQuestion = question;
    this.restored = at;
    this.restoredSending = sending ? { key: sending, question } : undefined;
    this.mine = true;
    this.kept = "kept";
  }

  touch(): void {
    this.#edit++;
    this.#editedAt = this.#clock.now();
    this.#confirmed = undefined;
    if (this.kept === "kept") this.kept = "nothing";
    if (!this.away) {
      this.sending = undefined;
      this.sendingQuestion = undefined;
      this.restoredSending = undefined;
    }
    this.mergedNotice = false;
    this.mine = true;
    this.save();
  }

  save(): void {
    if (this.#edit === this.#saved && this.kept !== "only here") return;
    this.#release ??= this.#hold?.();
    this.#due = true;
    this.#writingLoop ??= this.#writeLoop();
  }

  async #writeLoop(): Promise<void> {
    try {
      while (this.#due) {
        this.#due = false;
        await this.#enqueueSave(this.#forgetGen, false);
        if (!this.mine && !this.#due) break;
      }
    } finally {
      this.#writingLoop = undefined;
      if (this.#due) this.#writingLoop = this.#writeLoop();
    }
  }

  #enqueueSave(targetForgetGen: number, isForget: boolean): Promise<void> {
    const task = async (): Promise<void> => {
      if (!isForget) {
        await this.#loaded;
        if (targetForgetGen !== this.#forgetGen) return;
      }
      if (!isForget && this.#unread && !this.onItsWay) {
        await this.#look();
        if (targetForgetGen !== this.#forgetGen) return;
      }
      if (!isForget && this.mine) this.read();
      const { key, text, picks, lapsed, base, sending, sendingQuestion } = this;
      const own = !isForget && this.mine && (Boolean(sending) || (base ? text !== base.text : Boolean(text.trim())));
      const previous = this.#confirmed;
      if (!isForget && previous && previous.text === text && previous.base === base
        && previous.sending === sending && previous.question === sendingQuestion) return;
      const edit = this.#edit;
      const draft: Draft | undefined = own ? {
        key: [...key] as DraftKey,
        text,
        at: typeof this.#editedAt === "string" ? this.#editedAt : new Date(this.#editedAt ?? this.#clock.now()).toISOString(),
        ...(picks.length ? { picks } : {}),
        ...(lapsed.length ? { lapsed } : {}),
        ...(base ? { base } : {}),
        ...(sending ? { sending } : {}),
        ...(sending && sendingQuestion ? { question: sendingQuestion } : {}),
      } : undefined;
      let kept: Kept = "only here";
      try {
        if (!this.#unread) {
          if (draft) await this.#store.put(draft);
          else await this.#store.delete(key);
          kept = draft ? "kept" : "nothing";
        } else if (isForget) kept = "nothing";
      } catch {
        kept = "only here";
      }
      if (targetForgetGen !== this.#forgetGen || edit !== this.#edit) return;
      this.#confirmed = kept === "kept" ? draft : undefined;
      if (kept !== "only here") {
        this.#saved = edit;
        this.#release?.();
        this.#release = undefined;
      }
      if (kept !== this.kept) {
        this.kept = kept;
        this.tell();
      }
    };
    const next = this.#queue.then(task, task);
    this.#queue = next;
    return next;
  }

  async flush(): Promise<Kept> {
    await this.#loaded;
    if (!this.mine) await this.#queue;
    if (this.mine || this.kept === "only here") {
      this.#due = false;
      await this.#enqueueSave(this.#forgetGen, !this.mine);
    }
    return this.#edit === this.#saved ? this.kept : "only here";
  }

  async confirmSent(sentText: string, base?: Base, clearViews?: () => void): Promise<boolean> {
    const current = this.read();
    if (current === sentText) {
      clearViews?.();
      await this.forget(base);
      return true;
    }
    this.base = base;
    this.sending = undefined;
    this.sendingQuestion = undefined;
    this.slowSend = undefined;
    this.failed = undefined;
    this.theirs = undefined;
    this.restored = undefined;
    this.restoredSending = undefined;
    this.mergedNotice = false;
    this.mine = true;
    this.#due = false;
    await this.#enqueueSave(this.#forgetGen, false);
    return false;
  }

  async forget(base?: Base, options?: ForgetOptions): Promise<void> {
    if (options?.withdraw && this.sending) this.#withdrawnKeys.add(this.sending);
    this.#forgetGen++;
    this.settled++;
    this.#editedAt = undefined;
    this.#saved = ++this.#edit;
    this.#confirmed = undefined;
    this.kept = "nothing";
    this.text = "";
    this.picks = [];
    this.lapsed = [];
    this.forced = new Set();
    this.base = base;
    this.mine = false;
    this.sending = undefined;
    this.sendingQuestion = undefined;
    this.slowSend = undefined;
    this.failed = undefined;
    this.theirs = undefined;
    this.restored = undefined;
    this.restoredSending = undefined;
    this.mergedNotice = false;
    this.#due = false;
    await this.#enqueueSave(this.#forgetGen, true);
  }
}

export class Writings {
  readonly store: DraftStore;
  readonly clock: FieldClock;
  readonly #open = new Map<string, { writing: Writing; users: number }>();
  readonly #hold: (() => () => void) | undefined;

  constructor(store: DraftStore, clock: FieldClock, hold?: () => () => void) {
    this.#hold = hold;
    this.store = store;
    this.clock = clock;
  }

  async flush(): Promise<void> {
    const results = await Promise.all([...this.#open].map(async ([name, known]) => {
      const kept = await known.writing.flush();
      if (!known.users && kept !== "only here" && this.#open.get(name) === known) this.#open.delete(name);
      return kept;
    }));
    const unsaved = results.filter(kept => kept === "only here").length;
    if (unsaved) throw new Error(`Unwritten drafts: ${unsaved}`);
  }

  take(key: DraftKey): { readonly writing: Writing; readonly first: boolean; readonly leave: () => Promise<void> } {
    const name = JSON.stringify(key);
    const known = this.#open.get(name) ?? { writing: new Writing(this.store, key, this.clock, this.#hold), users: 0 };
    const first = known.users === 0;
    this.#open.set(name, known);
    known.users++;
    let left = false;
    const leave = async (): Promise<void> => {
      if (left) return;
      left = true;
      while (known.writing.away) await known.writing.away;
      const kept = await known.writing.flush();
      if (!--known.users && kept !== "only here") this.#open.delete(name);
    };
    return { writing: known.writing, first, leave };
  }

  isOpen(key: DraftKey): boolean {
    return this.#open.has(JSON.stringify(key));
  }
}
