import { HOPS, type Caller } from "./gate.ts";
import type { Speaker } from "./orbit.ts";
import type { Part } from "./part.ts";
import { slot } from "./slot.ts";
import type { Act } from "./store/act.ts";
import { Refusal } from "./store/schema.ts";
import type { Work } from "./work.ts";

export const denied = () => new Refusal("not-allowed", "a module can act only on its own device records");

/** Who speaks. What a callback, a job or a drawing starts is said by the one who started it, one step further, never by another who is at work beside him. An owner is the signal of a module or a view. */
export class Voices {
  readonly #person: string;
  readonly #work: Work;
  readonly #origin: (act: Act) => boolean;
  readonly #speak: (caller: Caller) => Speaker;
  readonly #callers = new WeakMap<Speaker, Caller>();
  readonly #turns = new WeakMap<AbortSignal, Set<Caller>>();
  readonly #jobs = new WeakMap<AbortSignal, Set<Caller>>();
  readonly #handling = new WeakMap<AbortSignal, Caller>();
  readonly #drawing = new WeakSet<AbortSignal>();
  readonly #reading = new WeakSet<Caller>();
  #picture: Caller | undefined;

  constructor(person: string, work: Work, origin: (act: Act) => boolean, speak: (caller: Caller) => Speaker) {
    this.#person = person;
    this.#work = work;
    this.#origin = origin;
    this.#speak = speak;
  }

  give<S extends Speaker>(speaker: S, caller: Caller): S { this.#callers.set(speaker, caller); return speaker; }
  of(speaker: Speaker): Caller | undefined { return this.#callers.get(speaker); }
  /** Whose work this owner does now: of the one it is hearing, or of all who have a turn. */
  at(owner: AbortSignal): Iterable<Caller> {
    const heard = this.#handling.get(owner);
    return heard ? [heard] : this.#turns.get(owner) ?? [];
  }
  busy(owner: AbortSignal): boolean { return !!this.#jobs.get(owner)?.size; }

  /** Waits until nobody else reads in this module, so that what is read there is charged to one caller. */
  async enter(owner: AbortSignal, caller: Caller, reach = false): Promise<void> {
    const turns = slot(this.#turns, owner, () => new Set<Caller>());
    while (!caller.signal.aborted) {
      const other = [...turns].find(one => this.#reading.has(one) &&
        (one.run !== caller.run || one.by.person !== caller.by.person || one.by.agent !== caller.by.agent));
      if (!other) {
        if (!reach) this.#reading.add(caller);
        this.bind(owner, caller);
        return;
      }
      await new Promise<void>(done => AbortSignal.any([other.signal, caller.signal]).addEventListener("abort", () => done(), { once: true }));
    }
    throw new Refusal("over", { en: "This operation ended.", zh: "本次操作已结束。" });
  }

  bind(owner: AbortSignal, turn: Caller, jobs = false): Caller {
    const turns = slot(jobs && turn.own ? this.#jobs : this.#turns, owner, () => new Set());
    turns.add(turn);
    turn.signal.addEventListener("abort", () => turns.delete(turn), { once: true });
    return turn;
  }

  /** The module itself, or a view without one: it may only keep its own device records. */
  voice(signal: AbortSignal, part?: Part, hops?: number) {
    const observe: NonNullable<Caller["observe"]> = name => { if (typeof name !== "string" || !part?.ownsDevice(name)) throw denied(); };
    return { by: { person: this.#person }, via: "module", signal, own: part ?? "view" as const, observe, ...(hops !== undefined && { hops }) };
  }

  inheritHops(owner: AbortSignal, voice: Caller): Caller {
    let hops = Math.max(voice.hops ?? -1, this.#picture?.hops ?? -1);
    for (const group of [this.#turns, this.#jobs]) {
      for (const turn of group.get(owner) ?? []) hops = Math.max(hops, turn.hops ?? -1);
    }
    return hops < 0 || hops === voice.hops ? voice : { ...voice, hops };
  }

  source(owner: Caller): Caller {
    if (owner.own) {
      let voice = this.inheritHops(owner.signal, owner);
      for (const turn of this.#turns.get(owner.signal) ?? []) if (turn.observing) voice = { ...voice, observing: true };
      return owner === this.#picture && owner.own !== "view" && owner.own.living ? { ...voice, signal: owner.own.living.signal } : voice;
    }
    const active = this.#handling.get(owner.signal);
    if (active) return active;
    const turns = this.#turns.get(owner.signal) ?? [];
    for (const turn of turns) if (turn.own) return turn;
    let from: Caller | undefined;
    for (const turn of turns) {
      if (owner.via !== "window" && from && from.run !== turn.run) throw new Refusal("not-allowed", { en: "Several runs are active. Try again when one finishes.", zh: "有多项任务正在运行，请在其中一项结束后重试。" });
      if (!from || (from.hops ?? 0) < (turn.hops ?? 0)) from = turn;
    }
    if (from && owner.via === "window") return { ...owner, hops: from.hops ?? 0, ...(from.observing && { observing: true }) };
    return from ?? owner;
  }

  /** Who makes a call through this speaker now. A drawing only shows: while it lasts, its owner cannot call. */
  calling(caller: Caller): Caller { return this.#drawing.has(caller.signal) ? { ...caller, signal: AbortSignal.abort() } : this.source(caller); }

  step(from: Caller): number {
    const hops = from.hops ?? 0;
    if (hops >= HOPS) throw new Refusal("loop", `${HOPS} automatic steps followed each other`);
    return hops + 1;
  }

  heard(owner: AbortSignal, from: Caller, signal: AbortSignal, part?: Part): Caller {
    const hops = (from.hops ?? 0) + 1;
    return this.bind(owner, from.own ? this.voice(signal, part, hops) : { ...from, via: "automatic", signal, hops });
  }

  /** While a view hears a signal, all it does belongs to the one who sent it. */
  hearing<T>(owner: AbortSignal, source: Caller, hear: (caller: Speaker) => T): T {
    const before = this.#handling.get(owner);
    this.#handling.set(owner, source);
    try { return hear(this.#speak(source)); }
    finally { if (before) this.#handling.set(owner, before); else this.#handling.delete(owner); }
  }

  draw(owner: Caller, part: Part | undefined, scope: AbortSignal, name: string, show: (caller: Speaker) => unknown, act?: Act | Caller, local = false): void {
    if (scope.aborted) return;
    const end = new AbortController(), signal = AbortSignal.any([scope, end.signal]);
    const from = act && "signal" in act ? act : act ? { by: local || this.#origin(act) || act.by.person === this.#person ? act.by : owner.by, ...(!local && { cause: act }), hops: act.hops ?? 0 } : this.source(owner);
    const before = this.#picture;
    const narrow = local && act?.via === "module" || "own" in from && from.own || owner.own;
    this.#picture = this.bind(owner.signal, narrow ? this.voice(signal, part, from.hops) : { ...from, via: "automatic", signal });
    this.#drawing.add(owner.signal);
    try {
      const result = show(this.#speak(this.#picture));
      if (result && typeof (result as any).then === "function") {
        this.#work.report(name, new Refusal("failed", "a picture must be drawn without waiting"));
        void this.#work.watch(name, () => this.#work.limit(60_000, signal, () => Promise.resolve(result as Promise<void>))).finally(() => end.abort());
      } else end.abort();
    } catch (error) { end.abort(); this.#work.report(name, error); }
    finally { this.#picture = before; this.#drawing.delete(owner.signal); }
  }
}
