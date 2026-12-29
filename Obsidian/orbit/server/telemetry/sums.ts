import { errorKey, floors, limits, useKey, type Message } from "../../src/shared/usage.ts";

/**
 * All messages of one day, in one file. Every number is a number of messages, or grows by a fixed amount with one, so days can be added up and a forged
 * message weighs as much as one device. Devices of a week or month: the sum of `first` over versions and days.
 */
export interface Sums {
  readonly v: 1;
  readonly day: string;
  /** No message for this day is taken any more. */
  readonly closed: boolean;
  readonly versions: Readonly<Record<string, VersionSums>>;
}
export interface VersionSums {
  readonly messages: number;
  readonly first: { readonly day: number; readonly week: number; readonly month: number };
  readonly app: Tally;
  readonly system: Tally;
  readonly workspace: Tally;
  readonly carrier: Tally;
  readonly notes: Tally;
  /** By operation: devices that named it for the first time this month. */
  readonly fresh: Tally;
  /** By `useKey`. `calls`: at least so many, by duration (the lower ends of the classes added up). `bad`: messages that name the code. */
  readonly uses: Readonly<Record<string, UseSums>>;
  /** By place in the source, the ones met most; `rest` counts the others. */
  readonly errors: Readonly<Record<string, ErrorSums>>;
  readonly rest: number;
}
export interface UseSums { readonly messages: number; readonly calls: readonly [number, number, number, number]; readonly bad: Tally }
export interface ErrorSums { readonly in: string; readonly kind: string; readonly source: readonly string[]; readonly messages: number; readonly fresh: number }
export type Tally = Readonly<Record<string, number>>;

export const most = { apps: 20, errors: 500, places: 20_000 } as const;

/** Where a frame of a version comes from. */
export type PlaceOf = (version: string, frame: string) => string;

const descending = ([a, x]: readonly [string, number], [b, y]: readonly [string, number]): number => y - x || (a < b ? -1 : 1);

class Counter {
  readonly #counts = new Map<string, number>();
  add(name: string | number, by = 1): void { this.#counts.set(String(name), (this.#counts.get(String(name)) ?? 0) + by); }
  all(): Tally { return Object.fromEntries([...this.#counts].sort(([a], [b]) => a < b ? -1 : 1)); }
  top(count: number): Tally {
    const ordered = [...this.#counts].sort(descending), others = ordered.slice(count).reduce((sum, [, n]) => sum + n, 0);
    return Object.fromEntries(others ? [...ordered.slice(0, count), ["other", others]] : ordered);
  }
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };

class VersionAdder {
  messages = 0;
  readonly first = { day: 0, week: 0, month: 0 };
  readonly app = new Counter();
  readonly system = new Counter();
  readonly workspace = new Counter();
  readonly carrier = new Counter();
  readonly notes = new Counter();
  readonly fresh = new Counter();
  readonly uses = new Map<string, { messages: number; calls: [number, number, number, number]; bad: Counter }>();
  readonly errors = new Map<string, Writable<ErrorSums>>();
  rest = 0;

  add(message: Message, placeOf: PlaceOf): void {
    this.messages++;
    for (const part of ["day", "week", "month"] as const) this.first[part] += Number(message.first[part]);
    for (const part of ["app", "system", "workspace", "carrier", "notes"] as const) this[part].add(message[part]);
    for (const op of new Set(message.uses.filter(use => use.fresh).map(use => use.op))) this.fresh.add(op);
    for (const use of message.uses) {
      const key = useKey(use);
      let sum = this.uses.get(key);
      if (!sum) this.uses.set(key, sum = { messages: 0, calls: [0, 0, 0, 0], bad: new Counter() });
      sum.messages++;
      for (const i of [0, 1, 2, 3] as const) sum.calls[i] += floors.count[use.ms[i]];
      for (const code of Object.keys(use.bad)) sum.bad.add(code);
    }
    const met = new Map<string, Omit<ErrorSums, "messages">>();
    for (const fault of message.errors) {
      const source = fault.at.slice(0, limits.place).map(frame => placeOf(message.version, frame)), key = errorKey({ ...fault, at: source });
      met.set(key, { in: fault.in, kind: fault.kind, source, fresh: Math.max(Number(fault.fresh), met.get(key)?.fresh ?? 0) });
    }
    for (const [key, one] of met) {
      const sum = this.errors.get(key);
      if (sum) { sum.messages++; sum.fresh += one.fresh; }
      else if (this.errors.size < most.places) this.errors.set(key, { ...one, messages: 1 });
      else this.rest++;
    }
  }

  sums(): VersionSums {
    const errors = [...this.errors].sort(([a, x], [b, y]) => descending([a, x.messages], [b, y.messages]));
    return {
      messages: this.messages, first: this.first, app: this.app.top(most.apps), system: this.system.all(), workspace: this.workspace.all(),
      carrier: this.carrier.all(), notes: this.notes.all(), fresh: this.fresh.all(),
      uses: Object.fromEntries([...this.uses].sort(([a], [b]) => a < b ? -1 : 1).map(([key, use]) => [key, { ...use, bad: use.bad.all() }])),
      errors: Object.fromEntries(errors.slice(0, most.errors)),
      rest: errors.slice(most.errors).reduce((sum, [, { messages }]) => sum + messages, this.rest),
    };
  }
}

export class Adder {
  readonly #versions = new Map<string, VersionAdder>();
  readonly #placeOf: PlaceOf;
  constructor(placeOf: PlaceOf) { this.#placeOf = placeOf; }
  add(message: Message): void {
    let version = this.#versions.get(message.version);
    if (!version) this.#versions.set(message.version, version = new VersionAdder());
    version.add(message, this.#placeOf);
  }
  sums(day: string, closed: boolean): Sums {
    return { v: 1, day, closed, versions: Object.fromEntries([...this.#versions].map(([name, version]) => [name, version.sums()])) };
  }
}
