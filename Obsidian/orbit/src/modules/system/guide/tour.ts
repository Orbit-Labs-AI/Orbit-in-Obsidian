import type { Stop } from "./stops.ts";

export interface Shown {
  readonly stop: Stop;
  /** Which stop it is of those that can be opened here, counted from one. */
  readonly at: number;
  readonly of: number;
  readonly back: boolean;
  readonly last: boolean;
}
export type Ending = "finished" | "left" | "stopped";
export interface Stage {
  readonly stops: readonly Stop[];
  can(stop: Stop): boolean;
  seen(): ReadonlySet<string>;
  note(stop: Stop): void;
  show(shown: Shown): void;
  ended(how: Ending, at: Stop): void;
}

/** One walk past the stops. It asks before each step what can be opened now, so whatever was switched off meanwhile is passed over. */
export class Tour {
  readonly #stage: Stage;
  /** Those that were not seen when it began. When all were, it goes past all of them once more. */
  readonly #route: ReadonlySet<string>;
  #at = -1;

  constructor(stage: Stage) {
    const open = stage.stops.filter(stop => stage.can(stop)), seen = stage.seen(), left = open.filter(({ id }) => !seen.has(id));
    this.#stage = stage;
    this.#route = new Set((left.length ? left : open).map(({ id }) => id));
  }

  get stop(): Stop | undefined { return this.#stage.stops[this.#at]; }

  begin(): boolean {
    const first = this.#find(0, 1, ({ id }) => this.#route.has(id));
    if (first < 0) return false;
    this.#go(first);
    return true;
  }

  next() {
    const { stop } = this;
    if (!stop) return;
    this.#stage.note(stop);
    this.#on(stop);
  }

  back() {
    const before = this.stop ? this.#find(this.#at - 1, -1) : -1;
    if (before >= 0) this.#go(before);
  }

  /** What can be opened has changed. */
  look() {
    const { stop } = this;
    if (!stop) return;
    if (this.#stage.can(stop)) this.#go(this.#at); else this.#on(stop);
  }

  leave(how: Exclude<Ending, "finished"> = "left") { this.#end(how); }

  #on(stop: Stop) {
    const next = this.#find(this.#at + 1, 1, ({ id }) => this.#route.has(id));
    if (next >= 0) this.#go(next); else this.#end("finished", stop);
  }

  #end(how: Ending, stop = this.stop) {
    if (!stop) return;
    this.#at = -1;
    this.#stage.ended(how, stop);
  }

  #go(at: number) {
    const { stops } = this.#stage, open = stops.filter(stop => this.#stage.can(stop)), stop = stops[at]!;
    this.#at = at;
    this.#stage.show({
      stop, at: open.indexOf(stop) + 1, of: open.length,
      back: this.#find(at - 1, -1) >= 0, last: this.#find(at + 1, 1, ({ id }) => this.#route.has(id)) < 0,
    });
  }

  #find(from: number, step: 1 | -1, fits: (stop: Stop) => boolean = () => true): number {
    const { stops } = this.#stage;
    for (let at = from; at >= 0 && at < stops.length; at += step) if (fits(stops[at]!) && this.#stage.can(stops[at]!)) return at;
    return -1;
  }
}
