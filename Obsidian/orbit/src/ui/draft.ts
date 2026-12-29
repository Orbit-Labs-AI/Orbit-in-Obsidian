import { Signal, batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import type { Words } from "./words.ts";

/** What survives being kept as text. */
export type Plain = string | number | boolean | null | readonly Plain[] | { readonly [key: string]: Plain };
export type Values = { readonly [key: string]: Plain };
/** The memory of this device. `write` says whether the value is really there now; null takes it away. */
export type Keep = {
  read(key: string): unknown;
  write(key: string, value: unknown): boolean;
  readonly receipt?: { readonly state: ReadonlySignal<"waiting" | "failed" | "kept">; wait(): Promise<void>; retry(): void } | undefined;
};
export type Clock = { now(): number; after(ms: number, run: () => void): () => void };
export type Saved = "stored" | "stored, but newer input waits" | "busy" | "failed" | "overtaken";

type Name<V> = keyof V & string;
/** Words that the member has typed over what is stored. */
type Edit<T = Plain> = {
  readonly value: T;
  /** What was stored when he began, or what he has decided to replace since. */
  readonly since: T;
  /** Words of his own that went out, in this order, and were not seen as stored yet. */
  readonly sent: readonly T[];
};
export type Held = { readonly values: Record<string, Plain>; readonly since: Record<string, Plain>; readonly sent: Record<string, Plain> };
export const isDraftField = (value: unknown): value is Field<Plain> => value instanceof Field;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameEdit = (a: Edit | null | undefined, b: Edit | null | undefined) => same(a ? [a.value, a.since, a.sent] : null, b ? [b.value, b.since, b.sent] : null);
const isIn = (values: readonly unknown[], one: unknown) => values.some(value => same(value, one));
const isRecord = (value: unknown): value is Record<string, Plain> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * One field: what is stored, as far as we know, and the member's words over it. Its value is his words, else what is stored.
 *
 * His words go only when a write took exactly these, when he gives them up, or when he types what is stored while nothing
 * of his is on its way. That somebody else has stored the same words is no reason: the next news may bring others.
 */
export class Field<T extends Plain> extends Signal<T> {
  readonly stored: Signal<T>;
  readonly edit: Signal<Edit<T> | null>;
  /** Somebody else has written since the member began, and something else than he. */
  readonly overtaken: ReadonlySignal<boolean>;
  /** What the member sees it called: the label of the first control that writes into it. */
  readonly called = signal<Words | null>(null);
  readonly #shown: ReadonlySignal<T>;
  readonly #touched: () => void;
  #sent: readonly T[] = [];
  #heard: T;
  /** The words that a write is taking away now, what they stand on, and whether news came since it began. */
  #out: { readonly value: T; readonly since: T; news: boolean } | null = null;

  constructor(start: T, found: Edit<T> | null, touched: () => void) {
    super();
    this.stored = signal(start);
    this.#heard = start;
    this.edit = signal(!found || same(found.value, start) ? null : { value: found.value, since: isIn(found.sent, start) ? start : found.since, sent: [] });
    this.#shown = computed(() => { const edit = this.edit.value; return edit ? edit.value : this.stored.value; });
    this.overtaken = computed(() => {
      const edit = this.edit.value, stored = this.stored.value;
      return edit !== null && !isIn([edit.value, edit.since, ...edit.sent], stored);
    });
    this.#touched = touched;
  }

  override get value(): T { return this.#shown.value; }
  override set value(value: T) { const edit = this.edit.peek(); this.#hold(value, edit ? edit.since : this.stored.peek()); this.#touched(); }
  override peek(): T { return this.#shown.peek(); }

  /** What somebody has stored, perhaps we ourselves. */
  hear(next: T) {
    const own = same(next, this.#heard) ? -1 : this.#sent.findIndex(sent => same(sent, next)), edit = this.edit.peek();
    this.#heard = next;
    if (this.#out && !same(next, this.stored.peek())) this.#out.news = true;
    this.stored.value = next;
    if (own < 0) return;
    this.#sent = this.#sent.slice(own + 1);
    if (!edit) return;
    this.#hold(edit.value, next);
    this.#touched();
  }

  /** The member has seen what others wrote and stays with his words. */
  insist() {
    const edit = this.edit.peek();
    if (!edit) return;
    this.#hold(edit.value, this.stored.peek());
    this.#touched();
  }

  /** The member gives up his words for what is stored. If others of his are on their way, this is his newer wish. */
  yield() {
    if (!this.edit.peek()) return;
    this.#hold(this.stored.peek(), this.stored.peek());
    this.#touched();
  }

  /** The member gives up his words and wants nothing written in their place. What is on its way still counts. */
  drop() {
    if (!this.edit.peek()) return;
    this.edit.value = null;
    this.#touched();
  }

  leave() {
    const edit = this.edit.peek();
    if (!edit) return;
    this.#out = { value: edit.value, since: edit.since, news: false };
    this.#sent = [...this.#sent, edit.value];
    this.#hold(edit.value, edit.since);
  }

  /** The write has ended. Without news since it began, its words are what is stored; with news nobody knows the order. */
  arrive(taken: boolean) {
    const out = this.#out, edit = this.edit.peek(), stored = this.stored.peek();
    this.#out = null;
    if (!out) return;
    if (taken && !out.news) { this.stored.value = out.value; this.#sent = [out.value]; }
    if (!taken && same(this.#sent.at(-1), out.value)) this.#sent = this.#sent.slice(0, -1);
    if (!edit) return;
    const own = same(edit.value, out.value);
    if (!taken) {
      if (own || out.news) this.edit.value = { ...edit, sent: this.#sent }; else this.#hold(edit.value, edit.since);
      return;
    }
    /** He has seen meanwhile what others wrote, and stayed with his words. */
    const decided = same(edit.since, stored) && !same(stored, out.since) && !same(stored, out.value);
    if (own) this.edit.value = null; else this.#hold(edit.value, decided ? edit.since : out.value);
  }

  #hold(value: T, since: T) {
    const stored = this.stored.peek(), settled = !this.#out && [value, since, ...this.#sent].every(one => same(one, stored));
    this.edit.value = settled ? null : { value, since, sent: this.#sent };
  }
}

/**
 * What a member has typed and not saved. It outlives the dialog, the window and the program, holds only the fields he
 * typed into, and treats each by itself, so it never brings back what others have changed.
 */
export class Draft<V extends Values> {
  readonly fields: { readonly [K in keyof V]: Field<V[K]> };
  readonly values: ReadonlySignal<V>;
  readonly changed: ReadonlySignal<boolean>;
  /** Fields that the member and somebody else have both written. */
  readonly overtaken: ReadonlySignal<readonly Name<V>[]>;
  readonly busy = signal(false);
  /** What the last write was refused with. */
  readonly failure = signal<{ readonly error: unknown } | null>(null);
  /** The device did not take what was typed: it is only here, until the program ends. */
  readonly unkept: ReadonlySignal<boolean>;
  readonly restored: boolean;
  readonly #names: readonly Name<V>[];
  readonly #key: string;
  readonly #keep: Keep;
  readonly #refused = signal(false);
  /** What the device holds of each field, as far as this draft has read or written it. */
  readonly #known = new Map<string, Edit>();

  constructor(key: string, start: V, keep: Keep, _clock: Clock) {
    this.#key = `draft:${key}`;
    this.#keep = keep;
    this.#names = Object.keys(start);
    const held = this.#read(), all = () => this.#names.map(name => [name, this.fields[name]] as const);
    this.fields = Object.fromEntries(this.#names.map(name => {
      const found = editIn(held, name);
      if (found) this.#known.set(name, found);
      return [name, new Field(start[name] as Plain, found, () => this.#touch())];
    })) as unknown as { [K in keyof V]: Field<V[K]> };
    this.values = computed(() => Object.fromEntries(all().map(([name, field]) => [name, field.value])) as unknown as V);
    this.changed = computed(() => all().some(([, field]) => field.edit.value !== null));
    let last: readonly Name<V>[] = [];
    this.overtaken = computed(() => {
      const now = all().filter(([, field]) => field.overtaken.value).map(([name]) => name);
      return same(now, last) ? last : last = now;
    });
    this.unkept = computed(() => (this.#refused.value || this.#keep.receipt?.state.value === "failed") && this.changed.value);
    this.restored = this.changed.peek();
    if (this.#names.some(name => this.#known.has(name) && !this.fields[name].edit.peek())) this.#touch();
  }

  /** Only what the member has typed. */
  changes(): Partial<V> {
    return Object.fromEntries(this.#names.filter(name => this.fields[name].edit.peek()).map(name => [name, this.fields[name].peek()])) as Partial<V>;
  }

  /** What is stored now, as somebody has just heard. */
  follow(next: V) {
    batch(() => { for (const name of this.#names) this.fields[name].hear(next[name]); });
  }

  /** The member's words with what they began from, so that giving them up can be taken back. */
  typed(): Held {
    const held: Held = { values: {}, since: {}, sent: {} };
    for (const name of this.#names) put(held, name, this.fields[name].edit.peek());
    return held;
  }

  /** Takes back that he gave them up. What others have stored since is a conflict, as after any other pause. */
  retype(held: Held) {
    batch(() => { for (const name of this.#names) { const edit = editIn(held, name); if (edit) (this.fields[name].edit as Signal<Edit | null>).value = edit; } });
    this.flush();
  }

  discard() {
    batch(() => { for (const name of this.#names) this.fields[name].yield(); });
    this.flush();
  }

  /** One write at a time, and none over the words of others before the member has decided. */
  async save(write: (values: V, changes: Partial<V>) => Promise<unknown>): Promise<Saved> {
    if (this.busy.peek()) return "busy";
    if (this.overtaken.peek().length) return "overtaken";
    const values = this.values.peek(), changes = this.changes();
    batch(() => {
      this.busy.value = true;
      this.failure.value = null;
      for (const name of this.#names) this.fields[name].leave();
    });
    let taken = false;
    try {
      this.flush();
      await write(values, changes);
      taken = true;
    } catch (error) {
      this.failure.value = { error };
    }
    batch(() => {
      for (const name of this.#names) this.fields[name].arrive(taken);
      this.busy.value = false;
    });
    this.flush();
    return !taken ? "failed" : this.changed.peek() ? "stored, but newer input waits" : "stored";
  }

  /**
   * Brings the device up to date now. Another window may have written since, so a field is written only if the member has
   * typed new words into it here, or if the device still holds what this draft put there.
   */
  flush() {
    const changed = this.#names.map(name => ({ name, edit: this.fields[name].edit.peek(), known: this.#known.get(name) ?? null })).filter(({ edit, known }) => !sameEdit(edit, known));
    if (!changed.length) {
      this.#keep.receipt?.retry();
      return;
    }
    const held = this.#read();
    for (const { name, edit, known } of changed) if (edit && !same(edit.value, known?.value) || sameEdit(editIn(held, name), known)) put(held, name, edit);
    this.#refused.value = !this.#keep.write(this.#key, Object.keys(held.values).length ? held : null);
    if (!this.#refused.peek()) for (const { name, edit } of changed) if (edit) this.#known.set(name, edit); else this.#known.delete(name);
  }

  /** Whether the device still holds what this draft put there. */
  get receipt() { return this.#keep.receipt; }

  kept() {
    const held = this.#read();
    return this.#names.every(name => sameEdit(editIn(held, name), this.#known.get(name)));
  }

  #touch() {
    try { this.flush(); }
    catch (error) { this.#refused.value = true; this.failure.value = { error }; }
  }

  #read(): Held {
    const found = this.#keep.read(this.#key), part = (name: keyof Held) => isRecord(found) && isRecord(found[name]) ? { ...found[name] } : {};
    return { values: part("values"), since: part("since"), sent: part("sent") };
  }
}

function editIn(held: Held, name: string): Edit | null {
  if (!Object.hasOwn(held.values, name) || !Object.hasOwn(held.since, name)) return null;
  const sent = Object.hasOwn(held.sent, name) ? held.sent[name] : [];
  return { value: held.values[name]!, since: held.since[name]!, sent: Array.isArray(sent) ? sent : [] };
}

function put(held: Held, name: string, edit: Edit | null) {
  for (const [part, value] of [[held.values, edit?.value], [held.since, edit?.since], [held.sent, edit?.sent.length ? edit.sent : undefined]] as const)
    if (value === undefined) delete part[name]; else part[name] = value;
}
