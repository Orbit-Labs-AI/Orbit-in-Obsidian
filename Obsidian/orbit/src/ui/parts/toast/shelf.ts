import { state, type Ground, type State } from "../../component.ts";
import type { End, Life } from "../../life.ts";
import type { From } from "../../press.ts";
import type { Words } from "../../words.ts";

export type ToastSpec = {
  /** What it is about, such as `task:T-42`. A newer message about the same takes the place of the older one. */
  readonly key?: string | undefined;
  /** One sentence that says what has happened. */
  readonly text: Words;
  readonly tone?: "ink" | "warn" | "crit" | undefined;
  /** The one way to go on from here, such as Undo. While its work is under way the message waits, and if it fails it stays. */
  readonly action?: { readonly label: Words; readonly onPress: (from: From) => unknown } | undefined;
  /** Stays until somebody closes it: only where something would be lost otherwise. */
  readonly lasting?: boolean | undefined;
};
/** One message, and how much of its time is left. */
export type Note = { readonly spec: ToastSpec; readonly id: number; readonly times: number; readonly failed: State<boolean>; left: number; since: number; end: End | null };

/** Where messages stand: a corner of the window, or the last line of a view. */
export type Stand = {
  /** So many stand there at once; the older ones wait behind them, and their time waits too. */
  readonly most: number;
  /** Shows the place; its life counts the time of the messages. */
  open(): Life | null;
  /** Nothing is left to show. */
  close(): void;
};

const SHORT_MS = 4_000, LONG_MS = 10_000, READ_MS = 70;
let serial = 0;

const timeOf = ({ text, action, tone, lasting }: ToastSpec) => lasting ? Infinity : Math.max(action || tone === "crit" ? LONG_MS : SHORT_MS, Math.max(...text.map(words => words.length)) * READ_MS);
const same = (a: Words, b: Words) => a[0] === b[0] && a[1] === b[1];

/** The messages of one place. A note counts down only while it can be seen, nobody points at it, nothing in it has the focus and the place is in sight. */
export class Shelf {
  readonly notes = state<readonly Note[]>([]);
  readonly stand: Stand;
  readonly #ground: Ground;
  readonly #held = new Set<string>();
  #life: Life | null = null;

  constructor(ground: Ground, stand: (shelf: Shelf) => Stand) {
    this.#ground = ground;
    this.stand = stand(this);
  }

  add(spec: ToastSpec): Note {
    const notes = this.notes.peek(), other = notes.find(note => spec.key !== undefined ? note.spec.key === spec.key : note.spec.key === undefined && !spec.action && !note.spec.action && same(note.spec.text, spec.text));
    const note: Note = { spec, id: ++serial, times: other && spec.key === undefined ? other.times + 1 : 1, failed: state(false), left: timeOf(spec), since: 0, end: null };
    if (other) this.#stop(other);
    this.notes.value = [...notes.filter(one => one !== other), note];
    this.#life = this.stand.open();
    this.#settle();
    return note;
  }

  close(note: Note) {
    if (!this.notes.peek().includes(note)) return;
    this.#stop(note);
    this.notes.value = this.notes.peek().filter(one => one !== note);
    if (this.notes.peek().length) this.#settle(); else this.stand.close();
  }

  /** The place is gone. What still stood there goes with whoever has another one for it. */
  leave(): readonly Note[] {
    const left = this.notes.peek();
    for (const note of left) this.#stop(note);
    this.#held.clear();
    this.#life = null;
    this.notes.value = [];
    return left;
  }

  /** While anything holds it, no time passes. */
  hold(why: "pointer" | "focus" | "hidden" | "work", held: boolean) {
    if (held) this.#held.add(why); else this.#held.delete(why);
    this.#settle();
  }

  #settle() {
    const notes = this.notes.peek(), life = this.#life, { clock } = this.#ground;
    for (const [index, note] of notes.entries()) {
      if (!life || life.ended || this.#held.size || index < notes.length - this.stand.most || note.left === Infinity) { this.#stop(note); continue; }
      if (note.end) continue;
      note.since = clock.now();
      note.end = life.after(note.left, () => { note.end = null; this.close(note); });
    }
  }

  #stop(note: Note) {
    if (!note.end) return;
    note.end();
    note.end = null;
    note.left = Math.max(0, note.left - (this.#ground.clock.now() - note.since));
  }
}
