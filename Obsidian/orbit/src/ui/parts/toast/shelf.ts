import { derived, state, type Ground, type State } from "../../component.ts";
import type { End, Life } from "../../life.ts";
import type { From } from "../../press.ts";
import { fill, type Words } from "../../words.ts";

export type ToastSpec = {
  /** What it is about, such as `task:T-42`. A newer message about the same takes the place of the older one. */
  readonly key?: string | undefined;
  /** One sentence that says what has happened. */
  readonly text: Words;
  readonly detail?: Words | undefined;
  readonly note?: { readonly title: string; readonly onOpen: () => Promise<void> };
  readonly tone?: "ink" | "warn" | "crit" | undefined;
  /** The one way to go on from here, such as Undo. While its work is under way the message waits, and if it fails it stays. */
  readonly action?: { readonly label: Words; readonly onPress: (from: From) => unknown } | undefined;
  /** Stays until somebody closes it: only where something would be lost otherwise. */
  readonly lasting?: boolean | undefined;
  /** Arrived by itself — a message, a reminder or an offer — not as the answer to a press. */
  readonly arrives?: boolean | undefined;
  /** Called once for a person's dismissal, never for expiry, replacement, withdrawal or the action. */
  readonly closed?: ((event: Event) => void) | undefined;
};
/** One message, with all that belongs to it wherever it stands: how much of its time is left, and the work of its action. */
export type Note = {
  readonly spec: ToastSpec; readonly id: number; readonly times: number; readonly failed: State<boolean>;
  /** Its action is under way. */
  readonly busy: State<boolean>;
  work: Promise<void>;
  /** Whether a screen reader has heard it. */
  told: boolean;
  /** Where it stands now; null when it is gone. */
  shelf: Shelf | null;
  left: number; since: number; end: End | null;
};

/** Where messages stand: a corner of the window, or the last line of a view. */
export type Stand = {
  readonly fits: State<boolean>;
  /** Shows the place; its life counts the time of the messages. */
  open(): Life | null;
  /** Nothing is left to show. */
  close(): void;
};

/** Said aloud once; after SAID_MS it would only stand in the page a second time for a screen reader. */
const SHORT_MS = 4_000, LONG_MS = 10_000, READ_MS = 70, SAID_MS = 3_000;
const FAILED: Words = ["“{what}”没有完成，可以再试一次。", "“{what}” did not work. You can try again."];
let serial = 0;

/** What the message says now, and how. */
export const saying = ({ spec: { action, text, tone = "ink" }, failed }: Note) => failed.value ? { text: fill(FAILED, { what: action!.label }), tone: "crit" } as const : { text, tone };

const timeOf = ({ text, action, tone, lasting }: ToastSpec) => lasting || tone === "crit" ? Infinity : Math.max(action ? LONG_MS : SHORT_MS, Math.max(...text.map(words => words.length)) * READ_MS);
/** What it says is gone for good once the message is gone. */
export const undoes = ({ action }: ToastSpec) => action?.label[1].startsWith("Undo") ?? false;
/** Arrived by itself — a message, a reminder or an offer — not as the answer to a press. */
export const arrived = (spec: ToastSpec) => Boolean(spec.arrives || spec.note);
const same = (a: Words, b: Words) => a[0] === b[0] && a[1] === b[1];

/** Does what the message offers, once: whoever asks again, wherever the message stands by then, gets the same work. */
export function act(note: Note, run: () => unknown, report: (error: unknown) => void): Promise<void> {
  if (note.busy.peek()) return note.work;
  const work = async () => {
    try { await run(); note.shelf?.close(note); } catch (error) { note.left = Infinity; note.failed.value = true; note.told = false; report(error); } finally { note.busy.value = false; note.shelf?.settle(); }
  };
  note.busy.value = true;
  note.shelf?.settle();
  return note.work = work();
}

/** The messages of one place. A note counts down only while it can be used, its action rests, nobody points at it and nothing in it has the focus. */
export class Shelf {
  readonly notes = state<readonly Note[]>([]);
  readonly current = derived(() => {
    const notes = this.notes.value;
    return notes.findLast(note => note.failed.value || note.spec.tone === "crit")
      ?? notes.findLast(note => note.spec.tone === "warn")
      ?? notes.findLast(note => !arrived(note.spec))
      ?? notes.at(-1);
  });
  /** What a screen reader is told now. */
  readonly said = state<readonly ReturnType<typeof saying>[]>([]);
  readonly stand: Stand;
  readonly #ground: Ground;
  readonly #held = new Set<string>();
  #life: Life | null = null;
  #silence: End = () => {};

  constructor(ground: Ground, stand: (shelf: Shelf) => Stand) {
    this.#ground = ground;
    this.stand = stand(this);
  }

  add(spec: ToastSpec): Note {
    const notes = this.notes.peek(), other = notes.find(note => spec.key !== undefined ? note.spec.key === spec.key : note.spec.key === undefined && !spec.action && !note.spec.action && same(note.spec.text, spec.text));
    const note: Note = { spec, id: ++serial, times: other && spec.key === undefined ? other.times + 1 : 1, failed: state(false), busy: state(false), work: Promise.resolve(), told: false, shelf: null, left: timeOf(spec), since: 0, end: null };
    this.#put(note, other);
    return note;
  }

  /** A message whose place is gone goes on here as it was, in the order in which things happened. A newer one about the same matter is the one that counts. */
  take(note: Note) {
    const other = note.spec.key === undefined ? undefined : this.notes.peek().find(({ spec }) => spec.key === note.spec.key);
    if (!other || other.id < note.id) this.#put(note, other);
  }

  #put(note: Note, other: Note | undefined) {
    if (other) this.#drop(other);
    note.shelf = this;
    const next = [...this.notes.peek().filter(one => one !== other), note].sort((a, b) => a.id - b.id);
    const newest = next.at(-1)!;
    for (const previous of next) {
      if (previous !== newest && !previous.busy.peek() && previous.left !== Infinity && (undoes(newest.spec) || !undoes(previous.spec)) && (!arrived(newest.spec) || arrived(previous.spec))) this.#drop(previous);
    }
    this.notes.value = next.filter(one => one.shelf === this);
    this.#life = this.stand.open();
    this.settle();
  }

  close(note: Note) {
    if (!this.notes.peek().includes(note)) return;
    this.#drop(note);
    this.notes.value = this.notes.peek().filter(one => one !== note);
    if (this.notes.peek().length) return this.settle();
    this.#say([]);
    this.stand.close();
  }

  /** The place is gone. What still stood there goes with whoever has another one for it. */
  leave(): readonly Note[] {
    const left = this.notes.peek();
    for (const note of left) this.#drop(note);
    this.#held.clear();
    this.#life = null;
    this.notes.value = [];
    return left;
  }

  /** While anything holds it, no time passes; a dialog in front holds only what has an action. */
  hold(why: "pointer" | "focus" | "hidden" | "dialog", held: boolean) {
    if (held) this.#held.add(why); else this.#held.delete(why);
    this.settle();
  }

  settle() {
    const life = this.#life, { clock } = this.#ground, usable = this.#usable(), rests = this.#held.has("pointer") || this.#held.has("focus");
    if (usable.some(note => !note.told)) life!.frame(() => this.#tell());
    for (const note of this.notes.peek()) {
      if (!usable.includes(note) || rests || note.busy.peek() || note.left === Infinity) { this.#stop(note); continue; }
      if (note.end) continue;
      note.since = clock.now();
      note.end = life!.after(note.left, () => { note.end = null; this.close(note); });
    }
  }

  #usable(): readonly Note[] {
    if (!this.#life || this.#life.ended || this.#held.has("hidden") || !this.stand.fits.peek()) return [];
    const current = this.current.peek();
    return current && (!current.spec.action || !this.#held.has("dialog")) ? [current] : [];
  }

  #tell() {
    const fresh = this.#usable().filter(note => !note.told);
    if (!fresh.length) return;
    for (const note of fresh) note.told = true;
    this.#say(fresh.map(note => {
      const { text, tone } = saying(note);
      const title = note.spec.note?.title;
      return { tone, text: title ? [title + "：" + text[0], title + ": " + text[1]] as Words : text };
    }));
    this.#silence = this.#life!.after(SAID_MS, () => this.#say([]));
  }

  #say(what: Shelf["said"]["value"]) {
    this.#silence();
    this.said.value = what;
  }

  #drop(note: Note) {
    this.#stop(note);
    note.shelf = null;
  }

  #stop(note: Note) {
    if (!note.end) return;
    note.end();
    note.end = null;
    note.left = Math.max(0, note.left - (this.#ground.clock.now() - note.since));
  }
}
