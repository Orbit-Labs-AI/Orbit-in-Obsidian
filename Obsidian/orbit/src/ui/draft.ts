import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals";

/** What survives being kept as text. */
export type Plain = string | number | boolean | null | readonly Plain[] | { readonly [key: string]: Plain };
export type Values = { readonly [key: string]: Plain };
export type Keep = { read(key: string): unknown; write(key: string, value: unknown): void };
export type Clock = { now(): number; after(ms: number, run: () => void): () => void };
export type Saved = "stored" | "stored, but newer input waits";

type Name<V> = keyof V & string;
type Held = { readonly values: Record<string, Plain>; readonly since: Record<string, Plain> };
const SAVE_AFTER_MS = 400;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isHeld = (value: unknown): value is Held => isRecord(value) && isRecord(value.values) && isRecord(value.since);

/**
 * What a member has typed and not saved. It outlives the dialog, the window and the program: only a write that took
 * exactly these values removes it. It holds the typed fields alone, so it never brings back what others have changed.
 */
export class Draft<V extends Values> {
  readonly fields: { readonly [K in keyof V]: Signal<V[K]> };
  readonly values: ReadonlySignal<V>;
  readonly changed: ReadonlySignal<boolean>;
  /** Fields that the member and somebody else have both written. */
  readonly overtaken: ReadonlySignal<readonly Name<V>[]>;
  readonly busy = signal(false);
  readonly failure = signal<unknown>(null);
  readonly restored: boolean;
  readonly #names: readonly Name<V>[];
  /** What is stored, as far as we know, and what was stored when the member began to type. */
  readonly #base: Signal<V>;
  readonly #since: Signal<Record<string, Plain>>;
  readonly #key: string;
  readonly #keep: Keep;
  readonly #clock: Clock;
  #waiting: (() => void) | null = null;
  #kept: string | null = null;

  constructor(key: string, start: V, keep: Keep, clock: Clock) {
    this.#key = `draft:${key}`;
    this.#keep = keep;
    this.#clock = clock;
    this.#names = Object.keys(start);
    this.#base = signal(start);
    const found = keep.read(this.#key), held: Held = isHeld(found) ? found : { values: {}, since: {} };
    this.#since = signal(held.since);
    this.fields = Object.fromEntries(this.#names.map(name => [name, signal(Object.hasOwn(held.values, name) ? held.values[name] : start[name])])) as unknown as { [K in keyof V]: Signal<V[K]> };
    this.values = computed(() => Object.fromEntries(this.#names.map(name => [name, this.fields[name].value])) as unknown as V);
    this.changed = computed(() => this.#names.some(name => !same(this.fields[name].value, this.#base.value[name])));
    this.overtaken = computed(() => this.#names.filter(name => {
      const base = this.#base.value[name], since = this.#since.value;
      return !same(this.fields[name].value, base) && Object.hasOwn(since, name) && !same(since[name], base);
    }));
    this.restored = this.changed.peek();
    if (isHeld(found)) this.#kept = JSON.stringify(found.values);
  }

  /** Only what the member has changed. */
  changes(): Partial<V> {
    return Object.fromEntries(this.#names.filter(name => !same(this.fields[name].peek(), this.#base.peek()[name])).map(name => [name, this.fields[name].peek()])) as Partial<V>;
  }

  /** Somebody else has written: untouched fields show it, typed ones stay. */
  follow(next: V) {
    batch(() => {
      const since = { ...this.#since.peek() };
      for (const name of this.#names) {
        const base = this.#base.peek()[name];
        if (same(this.fields[name].peek(), base)) { this.fields[name].value = next[name]; delete since[name]; }
        else if (!Object.hasOwn(since, name)) since[name] = base as Plain;
      }
      this.#since.value = since;
      this.#base.value = next;
    });
  }

  /** Called whenever a field changed: writes at most once in a while. */
  touch() {
    this.#waiting ??= this.#clock.after(SAVE_AFTER_MS, () => { this.#waiting = null; this.flush(); });
  }

  /** Writes now what is not kept yet. */
  flush() {
    this.#waiting?.();
    this.#waiting = null;
    const values = this.changes() as Record<string, Plain>, text = JSON.stringify(values), base = this.#base.peek(), since = this.#since.peek();
    if (text === "{}") return this.#forget();
    if (text === this.#kept) return;
    this.#keep.write(this.#key, { at: this.#clock.now(), values, since: Object.fromEntries(Object.keys(values).map(name => [name, Object.hasOwn(since, name) ? since[name] : base[name]])) });
    this.#kept = text;
  }

  discard() {
    batch(() => { for (const name of this.#names) this.fields[name].value = this.#base.peek()[name]; this.#since.value = {}; });
    this.flush();
  }

  /** Runs one write at a time. The draft goes only if nothing was typed since the write began. */
  async save(write: (values: V, changes: Partial<V>) => Promise<unknown>): Promise<Saved | "busy" | "failed"> {
    if (this.busy.peek()) return "busy";
    const sent = this.changes();
    this.flush();
    this.busy.value = true;
    this.failure.value = null;
    try {
      await write(this.values.peek(), sent);
    } catch (error) {
      this.failure.value = error;
      return "failed";
    } finally {
      this.busy.value = false;
    }
    batch(() => {
      this.#base.value = { ...this.#base.peek(), ...sent };
      this.#since.value = Object.fromEntries(Object.entries(this.#since.peek()).filter(([name]) => !Object.hasOwn(sent, name)));
    });
    this.flush();
    return this.changed.peek() ? "stored, but newer input waits" : "stored";
  }

  /** Takes away only what this draft itself has kept: another window may have written since. */
  #forget() {
    if (this.#kept === null) return;
    const found = this.#keep.read(this.#key);
    if (isHeld(found) && JSON.stringify(found.values) === this.#kept) this.#keep.write(this.#key, null);
    this.#kept = null;
  }
}
