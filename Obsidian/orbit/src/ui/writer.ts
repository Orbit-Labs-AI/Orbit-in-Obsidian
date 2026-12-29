import { effect, signal, untracked, type Signal } from "@preact/signals";
import { Draft, type Clock, type Field, type Keep } from "./draft.ts";

const NO_ANSWER_MS = 10_000;

/** Why typed words are not stored. */
export type Unsaved = "refused" | "silent" | "overtaken" | "unfit";
/** What a writer knows of its value only from the field that shows it. */
export type Way = {
  /** Stores it, for the press or the letters with which the person asked for that. A promise answers later; if it rejects, nothing was stored. Without it every letter is stored at once, and giving up brings back what stood before. */
  readonly save?: ((value: string, act: Event | undefined) => unknown) | undefined;
  /** Whether this may be stored at all. */
  may(value: string): boolean;
  /** What was taken goes elsewhere, and the place for the next words is empty again. */
  readonly clears?: boolean | undefined;
  /** No field shows these words any more and they are not stored; null once that is over. */
  left(why: Unsaved | null, writer: Writer): void;
  /** These words are stored, and the field has nothing newer. */
  done?(value: string): void;
};
type Asked = { readonly act: Event | undefined };

const writers = new WeakMap<Signal<string>, Writer>();
let serial = 0;

/**
 * Stores what is typed into one value, whoever shows it: a field that is opened again finds the save that is still on its way.
 *
 * One save at a time. What is typed meanwhile waits, only in its newest state, and goes out only over the value that the
 * save before it has left. If somebody else has written since, or a save is refused, the words stay until the person decides.
 * Each save brings the act with which the person first asked for it, and no act goes out twice.
 */
export class Writer {
  readonly id = ++serial;
  readonly value: Signal<string>;
  readonly words: Field<string>;
  readonly failure: Signal<{ readonly error: unknown } | null>;
  /** The save on its way has not answered for long. */
  get unkept() { return this.#draft.unkept; }
  readonly silent = signal(false);
  readonly restored = signal(false);
  readonly #draft: Draft<{ value: string }>;
  readonly #clock: Clock;
  #way: Way;
  #shown = 0;
  /** The words are to be stored as soon as nothing is in the way. */
  #wants: Asked | null = null;
  /** The field in which a button that decides about the words is pressed and not released yet. */
  #pressed: object | null = null;
  /** The field in which an input method composes, or has left letters behind that are no words yet, and the words that were typed before them, if any. */
  #before: { readonly by: object; readonly words: string | null } | null = null;
  /** The person has chosen his words, while they were on their way, over what somebody else had written meanwhile. */
  #chosen = false;
  /** What the last save took with it. */
  #last: string | null = null;
  #timer: Asked & { readonly stop: () => void } | null = null;
  #following: (() => void) | null = null;

  private constructor(value: Signal<string>, way: Way, keep: Keep, clock: Clock) {
    this.value = value;
    this.#way = way;
    this.#clock = clock;
    this.#draft = new Draft("plain", { value: value.peek() }, keep, clock);
    this.words = this.#draft.fields.value;
    this.restored.value = this.#draft.restored;
    this.failure = this.#draft.failure;
  }

  /** A field shows the value from now on, until it closes. */
  static open(value: Signal<string>, way: Way, keep: Keep | undefined, clock: Clock): Writer {
    let writer = way.save && writers.get(value);
    if (!writer || !writer.#shown && !writer.#draft.busy.peek() && !writer.#draft.kept()) {
      writer = new Writer(value, way, keep ?? inMemory(), clock);
      if (way.save) writers.set(value, writer);
    }
    writer.#way = way;
    writer.#shown += 1;
    writer.#follow();
    return writer;
  }

  /** A field goes, and with it what only it has begun: a press, and letters that never became words. Whoever leaves the last one wants the words stored, but those that were refused are not sent again by themselves. */
  static submit(value: Signal<string>, act: Event) {
    const writer = writers.get(value);
    if (writer?.words.edit.peek() && !writer.#draft.busy.peek()) writer.ask(true, act);
  }

  close(by: object, act?: Event) {
    const { words } = this, before = this.#before;
    this.#shown -= 1;
    if (this.#pressed === by) this.#pressed = null;
    if (before?.by === by && this.#draft.receipt) this.putAway();
    else if (before?.by === by) {
      this.#before = null;
      if (before.words === null) words.drop(); else words.value = before.words;
      if (!this.#way.save) this.value.value = words.peek();
    }
    const refused = this.failure.peek() !== null && words.peek() === this.#last;
    if (refused) { this.#stop(); this.#wants = null; }
    if (this.#shown) { this.#next(); return; }
    if (!refused) this.ask(false, act);
    this.#stop();
    this.#rest();
  }

  /** With a time it is stored by itself once nothing more was typed for so long. An input method that still composes says in which field. */
  type(value: string, after = 0, composing?: object, act?: Event) {
    this.restored.value = false;
    if (composing) this.compose(composing); else this.#before = null;
    this.failure.value = null;
    this.words.value = value;
    this.#stop();
    if (!this.#way.save) { if (this.#mayGo()) this.value.value = value; return; }
    if (after <= 0) return;
    this.#wants = null;
    this.#timer = { act, stop: this.#clock.after(after, () => { this.ask(false, act); }) };
  }

  /** An input method begins to compose, or goes on: nothing is stored until the words are whole again. */
  compose(by: object) {
    this.#wants ??= this.#timer;
    this.#stop();
    this.#before = { by, words: this.#before ? this.#before.words : this.words.edit.peek()?.value ?? null };
  }

  /** What stands in this field now are words. Another field that shows them too can't tell. */
  whole(by: object) {
    if (this.#before?.by !== by) return;
    this.#before = null;
    this.#next();
  }

  /** Stores the words as soon as that is possible. `again`, as Enter does, takes what stands there, and also sends what is stored already. */
  putAway() {
    if (!this.#draft.receipt) return;
    this.#draft.flush();
    if (!this.words.edit.peek()) return;
    this.#stop();
    this.#wants = this.#before = null;
    this.restored.value = true;
  }

  ask(again = false, act?: Event) {
    this.#stop();
    if (this.restored.peek() && !again) return;
    if (again) { this.#before = null; this.restored.value = false; }
    if (this.words.edit.peek()) this.#wants ??= { act };
    else if (!again || this.#draft.busy.peek()) return;
    this.#next(again, act);
  }

  /** Gives up what is typed and what waits. What a save on its way stores is shown when it has come. */
  giveUp() {
    const { words } = this;
    this.#stop();
    this.#chosen = false;
    this.restored.value = false;
    this.#wants = this.#pressed = this.#before = null;
    this.failure.value = null;
    words.drop();
    if (!this.#way.save) this.value.value = words.stored.peek();
  }

  /** The person has seen what others wrote and stays with his words. */
  insist(by: object) {
    this.words.insist();
    this.restored.value = false;
    this.#chosen = this.#draft.busy.peek();
    if (!this.#way.save && this.#mayGo()) this.value.value = this.words.peek();
    this.release(by);
  }

  /** A button goes down that will give up the words: until it is released nothing is stored. */
  press(by: object) {
    this.#wants ??= this.#timer;
    this.#stop();
    this.#pressed = by;
  }

  /** It was released without deciding. */
  release(by: object) {
    if (this.#pressed !== by) return;
    this.#pressed = null;
    this.#next();
  }

  #next(again = false, act?: Event) {
    const { words } = this, value = words.peek(), asked = this.#wants ?? (again ? { act } : null);
    if (this.#pressed || this.#before || this.#draft.busy.peek() || !asked) return;
    this.#wants = null;
    if (!this.#mayGo()) return;
    if (!this.#way.save) { words.leave(); words.arrive(true); this.#draft.follow({ value }); }
    else if (again || value !== words.stored.peek()) void this.#send(value, asked.act);
    else words.drop();
  }

  async #send(value: string, act: Event | undefined) {
    const { words, failure, silent } = this, { save, clears } = this.#way, typed = words.edit.peek() !== null;
    const waits = this.#clock.after(NO_ANSWER_MS, () => { silent.value = true; this.#rest(); });
    this.#way.left(null, this);
    this.#last = value;
    this.#chosen = false;
    try { await this.#draft.save(async () => { await save!(value, act); }); } finally { waits(); silent.value = false; }
    const done = !failure.peek() && !words.edit.peek() && (clears || words.peek() === value);
    if (failure.peek()) {
      if (typed && !words.edit.peek()) failure.value = null;
      if (words.peek() === value) this.#wants = null;
    } else if (clears) { this.#draft.follow({ value: this.value.peek() }); words.insist(); }
    else if (words.stored.peek() === value) this.value.value = value;
    else if (this.#chosen && !words.edit.peek()) words.value = value;
    this.#next();
    this.#rest();
    if (done && this.#shown) this.#way.done?.(value);
  }

  #mayGo() { return !this.words.overtaken.peek() && this.#way.may(this.words.peek()); }

  #stop() { this.#timer?.stop(); this.#timer = null; }

  #follow() {
    this.#following ??= effect(() => {
      const value = this.value.value;
      this.#chosen = false;
      untracked(() => { if (this.#way.save || value !== this.words.peek()) this.#draft.follow({ value }); });
    });
  }

  /** Once nobody shows it, the words that could not be stored are said; once nothing is on its way either, nothing is watched any more. */
  #rest() {
    if (this.#shown) return;
    const { words, failure, silent, value } = this, waits = words.edit.peek() !== null;
    if (this.#draft.busy.peek()) { if (waits && silent.peek()) this.#way.left("silent", this); return; }
    this.#following?.();
    this.#following = null;
    this.#draft.flush();
    this.#way.left(!waits || this.restored.peek() ? null : failure.peek() ? "refused" : words.overtaken.peek() ? "overtaken" : "unfit", this);
    if (!words.edit.peek() && writers.get(value) === this) writers.delete(value);
  }
}

function inMemory(): Keep {
  let held: unknown = null;
  return { read: () => held, write: (_, value) => { held = value; return true; } };
}
