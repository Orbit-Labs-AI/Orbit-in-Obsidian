import type { EditorView } from "@codemirror/view";
import type { Keep } from "../draft.ts";
import { forcedOf, lapsedOf, picksOf } from "./picks.ts";
import type { DraftStore, FieldClock } from "./ports.ts";
import type { Base, Draft, DraftKey, Picked, SendingQuestion } from "./types.ts";

type Checkpoint = { readonly keep: Keep; readonly person: string };

class Checkpoints {
  readonly #keep: Keep;
  readonly #name: string;

  constructor({ keep, person }: Checkpoint) {
    this.#keep = keep;
    this.#name = "ime:" + JSON.stringify(person);
  }

  #read(): Record<string, Draft> | undefined {
    const entries = this.#keep.read(this.#name);
    if (entries === null) return {};
    return entries && typeof entries === "object" && !Array.isArray(entries) ? entries as Record<string, Draft> : undefined;
  }

  get(key: DraftKey): Draft | undefined {
    return this.#read()?.[JSON.stringify(key)];
  }

  write(key: DraftKey, draft: Draft | null): boolean {
    const entries = this.#read();
    if (!entries) return false;
    const id = JSON.stringify(key);
    if (draft) entries[id] = draft;
    else if (Object.hasOwn(entries, id)) delete entries[id];
    else return true;
    return this.#keep.write(this.#name, Object.keys(entries).length ? entries : null);
  }

  list(): readonly Draft[] {
    const entries = this.#read();
    if (!entries) throw new Error("Cannot read draft checkpoints");
    return Object.values(entries);
  }

  remove(key: DraftKey): void {
    if (!this.write(key, null)) throw new Error("Cannot remove draft checkpoint");
  }
}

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
  failed: { readonly action: string; readonly message: string } | undefined;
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
  #editedAt: string | undefined;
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

  readonly #checkpoints: Checkpoints | undefined;
  #pending = false;
  #composing = false;

  constructor(store: DraftStore, key: DraftKey, clock: FieldClock, checkpoint?: Checkpoint, hold?: () => () => void) {
    this.#hold = hold;
    this.#checkpoints = checkpoint && new Checkpoints(checkpoint);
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
        if (this.#unread || forgotten) return;
        const pending = this.#checkpoints?.get(this.key);
        if (pending) {
          this.#pending = true;
          if (typeof pending.text !== "string" || !pending.at || pending.sending
            || found && (found.at > pending.at || found.at === pending.at && found.sending)) this.#clear();
          else found = pending;
        }
        if (!found) return;
        this.#loadVersion++;
        this.#join?.(found);
        if (found === pending) {
          this.#confirmed = undefined;
          this.kept = "only here";
        }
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
    this.#editedAt = this.#now();
    this.#confirmed = undefined;
    if (this.kept === "kept") this.kept = "nothing";
    if (!this.away) {
      this.sending = undefined;
      this.sendingQuestion = undefined;
      this.restoredSending = undefined;
    }
    this.mergedNotice = false;
    this.mine = true;
    if (this.#checkpoints) {
      const composing = [...this.views].some(view => view.composing);
      if (this.#isLoaded && !this.#unread && !this.away && (composing || this.#composing || this.#pending)) {
        this.read();
        if (this.#checkpoints.write(this.key, this.#draft())) this.#pending = true;
        else this.#clear();
      }
      this.#composing = composing;
    }
    this.save();
  }

  #clear(needed = this.#pending): void {
    if (needed && this.#checkpoints?.write(this.key, null)) this.#pending = false;
  }

  #now(): string {
    return new Date(this.#clock.now()).toISOString();
  }

  #draft(): Draft {
    const { key, text, picks, lapsed, base, sending, sendingQuestion } = this;
    return {
      key: [...key] as DraftKey,
      text,
      at: this.#editedAt ?? this.#now(),
      ...(picks.length && { picks }),
      ...(lapsed.length && { lapsed }),
      ...(base && { base }),
      ...(sending && { sending }),
      ...(sending && sendingQuestion && { question: sendingQuestion }),
    };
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
      const { key, text, base, sending, sendingQuestion } = this;
      const own = !isForget && this.mine && (Boolean(sending) || (base ? text !== base.text : Boolean(text.trim())));
      const previous = this.#confirmed;
      if (!isForget && previous && previous.text === text && previous.base === base
        && previous.sending === sending && previous.question === sendingQuestion) return;
      const edit = this.#edit;
      const draft = own ? this.#draft() : undefined;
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
        this.#clear();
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
    await this.#settle(base, false);
    return false;
  }

  forget(base?: Base, options?: ForgetOptions): Promise<void> {
    if (options?.withdraw) this.withdrawCurrent();
    else this.#forgetGen++;
    this.#composing = false;
    this.#clear(true);
    this.settled++;
    this.#editedAt = undefined;
    this.#saved = ++this.#edit;
    this.#confirmed = undefined;
    this.kept = "nothing";
    this.text = "";
    this.picks = [];
    this.lapsed = [];
    this.forced = new Set();
    return this.#settle(base, true);
  }

  #settle(base: Base | undefined, forget: boolean): Promise<void> {
    this.base = base;
    this.mine = !forget;
    this.sending = undefined;
    this.sendingQuestion = undefined;
    this.slowSend = undefined;
    this.failed = undefined;
    this.theirs = undefined;
    this.restored = undefined;
    this.restoredSending = undefined;
    this.mergedNotice = false;
    this.#due = false;
    return this.#enqueueSave(this.#forgetGen, forget);
  }
}

export class Writings {
  readonly store: DraftStore;
  readonly clock: FieldClock;
  readonly #open = new Map<string, { writing: Writing; users: number }>();
  readonly #hold: (() => () => void) | undefined;

  readonly #checkpoint: Checkpoint | undefined;

  constructor(store: DraftStore, clock: FieldClock, checkpoint?: Checkpoint, hold?: () => () => void) {
    this.#hold = hold;
    this.#checkpoint = checkpoint;
    if (checkpoint) store.attachCheckpoints?.(new Checkpoints(checkpoint));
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
    const known = this.#open.get(name) ?? { writing: new Writing(this.store, key, this.clock, this.#checkpoint, this.#hold), users: 0 };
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
