import type { Operation } from "./declare.ts";
import type { Caller, Done } from "./gate.ts";
import { slot } from "./slot.ts";
import { canonical, type Act } from "./store/act.ts";
import { Refusal } from "./store/schema.ts";
import { pendingReceipt } from "./store/live.ts";
import type { Work } from "./work.ts";

export type Reader = (value: any, act?: Act, local?: boolean, error?: unknown) => void;
type Ask = (operation: Operation, input: unknown, caller: Caller) => PromiseLike<Done<unknown>>;

/** One question of one caller. It is asked again when a record changes that an answer used since the last one that succeeded. */
class Answer {
  readonly #work: Work;
  readonly #ask: (caller: Pick<Caller, "hops" | "signal" | "observe">) => PromiseLike<Done<unknown>>;
  readonly #hidden: ((act: Act) => boolean) | undefined;
  readonly #readers = new Set<Reader>();
  readonly #end = new AbortController();
  #reads = new Set<string>();
  #pending = this.#reads;
  #queued: Act | undefined;
  #current: Parameters<Reader> | undefined;

  constructor(work: Work, ask: (caller: Pick<Caller, "hops" | "signal" | "observe">) => PromiseLike<Done<unknown>>, hidden?: (act: Act) => boolean) { this.#work = work; this.#ask = ask; this.#hidden = hidden; }

  add(reader: Reader): void {
    this.#readers.add(reader);
    if (this.#readers.size === 1 || this.#current?.[3] !== undefined) this.refresh();
    else if (this.#current) reader(...this.#current);
  }
  /** True when nobody reads it any more; then it has ended. */
  drop(reader: Reader): boolean {
    this.#readers.delete(reader);
    if (this.#readers.size) return false;
    this.#end.abort();
    return true;
  }

  refresh(act?: Act, local = false, force = false): void {
    if (!force && act && this.#used("*") && this.#hidden?.(act)) return;
    if (!force && act && !this.#used("*") && !act.do.some(c => this.#used(c.in) || this.#used(c.in + "/" + c.id))) return;
    if (local) this.#queued = pendingReceipt(this.#queued, act);
    this.#work.frame(this, () => {
      if (this.#readers.size) this.#run(this.#queued ?? act, !!this.#queued || local);
      this.#queued = undefined;
    });
  }
  #used(key: string): boolean { return this.#reads.has(key) || this.#pending.has(key); }

  #run(act?: Act, local = false): void {
    const next = this.#pending = new Set<string>();
    const observe: NonNullable<Caller["observe"]> = (of, id) => { if (typeof of === "string" && !next.has(of)) next.add(id === undefined ? of : of + "/" + id); };
    const publish = (value: unknown, error?: unknown) => {
      if (this.#pending !== next || this.#end.signal.aborted) return;
      if (error === undefined) this.#reads = next;
      else for (const key of next) this.#reads.add(key);
      this.#current = [value, act, local, error];
      for (const read of this.#readers) read(value, act, local, error);
    };
    void this.#ask({ signal: this.#end.signal, observe, ...(act?.hops !== undefined && { hops: act.hops }) }).then(done => publish(done.out), error => publish(undefined, error));
  }
}

/** The answers that somebody watches. The same question of the same caller is asked once for all who watch it. */
export class Answers {
  readonly #work: Work;
  readonly #ask: Ask;
  readonly #hidden: ((owner: Caller, act: Act) => boolean) | undefined;
  readonly #all = new Map<string, Answer>();

  constructor(work: Work, ask: Ask, hidden?: (owner: Caller, act: Act) => boolean) { this.#work = work; this.#ask = ask; this.#hidden = hidden; }

  refresh(act?: Act, local = false, force = false): void { for (const answer of this.#all.values()) answer.refresh(act, local, force); }

  watch(owner: Caller, operation: Operation, input: unknown, reader: Reader, signal: AbortSignal): void {
    if (operation.does !== "read") throw new Refusal("invalid", "only reads can be watched");
    const key = canonical([owner.by, owner.via, owner.run?.id ?? null, operation.id, input]);
    const hidden = this.#hidden ? (act: Act) => this.#hidden!(owner, act) : undefined;
    const answer = slot(this.#all, key, () => new Answer(this.#work, turn => this.#ask(operation, input, { ...owner, hops: owner.hops ?? 0, ...turn }), hidden));
    answer.add(reader);
    signal.addEventListener("abort", () => { if (answer.drop(reader)) this.#all.delete(key); }, { once: true });
  }
}
