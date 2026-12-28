import { computed, signal, type ReadonlySignal, type Signal } from "@preact/signals";

export type Values = Readonly<Record<string, unknown>>;
export type Keep = { read(key: string): unknown; write(key: string, value: unknown): void };
export type Clock = { now(): number; after(ms: number, run: () => void): () => void };
export type Saved = "stored" | "stored, but newer input waits";

const SAVE_AFTER_MS = 400;
const same = (a: Values, b: Values) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a member has typed and not saved. It outlives the dialog, the window and the program:
 * only a write that took exactly these values removes it.
 */
export class Draft<V extends Values> {
  readonly fields: { readonly [K in keyof V]: Signal<V[K]> };
  readonly values: ReadonlySignal<V>;
  readonly changed: ReadonlySignal<boolean>;
  readonly busy = signal(false);
  readonly failure = signal<unknown>(null);
  readonly restored: boolean;
  readonly #base: Signal<V>;
  readonly #key: string;
  readonly #keep: Keep;
  readonly #clock: Clock;
  #waiting: (() => void) | null = null;
  #kept: string | null = null;

  constructor(key: string, start: V, keep: Keep, clock: Clock) {
    this.#key = `draft:${key}`;
    this.#keep = keep;
    this.#clock = clock;
    this.#base = signal(start);
    const found = keep.read(this.#key), held = isHeld(found) ? found.values : {};
    this.restored = isHeld(found);
    const names = Object.keys(start) as (keyof V & string)[];
    this.fields = Object.fromEntries(names.map(name => [name, signal(name in held ? held[name] : start[name])])) as unknown as { [K in keyof V]: Signal<V[K]> };
    this.values = computed(() => Object.fromEntries(names.map(name => [name, this.fields[name].value])) as V);
    this.changed = computed(() => !same(this.values.value, this.#base.value));
    if (this.restored) this.#kept = JSON.stringify(this.values.peek());
  }

  /** Called whenever a field changed: writes at most once in a while. */
  touch() {
    this.#waiting ??= this.#clock.after(SAVE_AFTER_MS, () => { this.#waiting = null; this.flush(); });
  }

  /** Writes now what is not kept yet. */
  flush() {
    this.#waiting?.();
    this.#waiting = null;
    if (!this.changed.peek()) return this.#forget();
    const text = JSON.stringify(this.values.peek());
    if (text === this.#kept) return;
    this.#keep.write(this.#key, { at: this.#clock.now(), values: this.values.peek() });
    this.#kept = text;
  }

  discard() {
    this.#waiting?.();
    this.#waiting = null;
    for (const [name, value] of Object.entries(this.#base.peek())) (this.fields as Record<string, Signal<unknown>>)[name]!.value = value;
    this.#forget();
  }

  /** Runs one write at a time. The draft goes only if nothing was typed since the write began. */
  async save(write: (values: V) => Promise<unknown>): Promise<Saved | "busy" | "failed"> {
    if (this.busy.peek()) return "busy";
    const sent = this.values.peek();
    this.flush();
    this.busy.value = true;
    this.failure.value = null;
    try {
      await write(sent);
    } catch (error) {
      this.failure.value = error;
      return "failed";
    } finally {
      this.busy.value = false;
    }
    this.#base.value = sent;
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

function isHeld(value: unknown): value is { values: Record<string, unknown> } {
  return typeof value === "object" && value !== null && "values" in value && typeof value.values === "object" && value.values !== null;
}
