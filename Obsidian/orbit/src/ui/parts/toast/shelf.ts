import { state, type Ground, type State } from "../../component.ts";
import { openLayer, type Layer, type LayerOptions } from "../../layers.ts";
import type { End } from "../../life.ts";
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

/** So many stand there at once; the older ones wait behind them, and their time waits too. */
export const MOST = 3;
const SHORT_MS = 4_000, LONG_MS = 10_000, READ_MS = 70;
let serial = 0;

const timeOf = ({ text, action, tone, lasting }: ToastSpec) => lasting ? Infinity : Math.max(action || tone === "crit" ? LONG_MS : SHORT_MS, Math.max(...text.map(words => words.length)) * READ_MS);
const same = (a: Words, b: Words) => a[0] === b[0] && a[1] === b[1];

/** The messages of one window. A note counts down only while it can be seen, nobody points at it, nothing in it has the focus and the window is in sight. */
export class Shelf {
  readonly notes = state<readonly Note[]>([]);
  readonly #ground: Ground;
  readonly #draw: LayerOptions["draw"];
  readonly #gone: (left: readonly Note[]) => void;
  readonly #held = new Set<string>();
  #layer: Layer | null = null;

  constructor(ground: Ground, draw: (shelf: Shelf) => ReturnType<LayerOptions["draw"]>, gone: (left: readonly Note[]) => void) {
    this.#ground = ground;
    this.#draw = () => draw(this);
    this.#gone = gone;
  }

  add(spec: ToastSpec): Note {
    const notes = this.notes.peek(), other = notes.find(note => spec.key !== undefined ? note.spec.key === spec.key : note.spec.key === undefined && !spec.action && !note.spec.action && same(note.spec.text, spec.text));
    const note: Note = { spec, id: ++serial, times: other && spec.key === undefined ? other.times + 1 : 1, failed: state(false), left: timeOf(spec), since: 0, end: null };
    if (other) this.#stop(other);
    this.notes.value = [...notes.filter(one => one !== other), note];
    this.#open();
    this.#settle();
    return note;
  }

  close(note: Note) {
    if (!this.notes.peek().includes(note)) return;
    this.#stop(note);
    this.notes.value = this.notes.peek().filter(one => one !== note);
    if (this.notes.peek().length) this.#settle(); else this.#layer?.close("done");
  }

  /** While anything holds it, no time passes. */
  hold(why: "pointer" | "focus" | "hidden" | "work", held: boolean) {
    if (held) this.#held.add(why); else this.#held.delete(why);
    this.#settle();
  }

  #settle() {
    const notes = this.notes.peek(), layer = this.#layer, { clock } = this.#ground;
    for (const [index, note] of notes.entries()) {
      if (!layer?.open || this.#held.size || index < notes.length - MOST || note.left === Infinity) { this.#stop(note); continue; }
      if (note.end) continue;
      note.since = clock.now();
      note.end = layer.life.after(note.left, () => { note.end = null; this.close(note); });
    }
  }

  #stop(note: Note) {
    if (!note.end) return;
    note.end();
    note.end = null;
    note.left = Math.max(0, note.left - (this.#ground.clock.now() - note.since));
  }

  #open() {
    if (this.#layer?.open) return;
    this.#held.clear();
    const layer = this.#layer = openLayer(this.#ground, this.#ground.host.life, { kind: "message", draw: this.#draw, onClose: () => {
      const left = this.notes.peek();
      this.#layer = null;
      this.notes.value = [];
      this.#gone(left);
    } });
    if (!layer) return;
    const view = this.#ground.win.peek().document, sight = () => this.hold("hidden", view.hidden);
    layer.life.on(view, "visibilitychange", sight);
    sight();
  }
}
