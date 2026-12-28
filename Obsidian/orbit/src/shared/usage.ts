import { addDays, daysBetween, isDay, weekday } from "./day.ts";

export const route = "/v1/days";

export const limits = {
  bytes: 65_536,
  uses: 300,
  bad: 4,
  errors: 20,
  frames: 8,
  /** So many frames say where an error is; the others only help to understand it. */
  place: 3,
  /** A device gives up on a day after this many days. */
  keeps: 14,
  /** The server still takes a day this old: one more than a device keeps, so a retry never meets a closed day. */
  accepts: 15,
} as const;

export const systems = ["mac", "windows", "linux", "ios", "android", "other"] as const;
export const carriers = ["none", "git", "obsidian-sync"] as const;
export const actors = ["person", "agent", "itself"] as const;
export const kinds = [
  "AbortError", "DataCloneError", "Error", "InvalidStateError", "NotAllowedError", "NotFoundError", "QuotaExceededError",
  "RangeError", "ReferenceError", "SyntaxError", "TypeError", "other",
] as const;

/** Lower ends of the classes. A class is the index: 7 calls are class 3. */
export const floors = {
  count: [0, 1, 2, 6, 21, 101],
  ms: [0, 100, 1_000, 10_000],
  notes: [0, 100, 1_000, 10_000, 100_000],
} as const;
export type Count = 0 | 1 | 2 | 3 | 4 | 5;

/** One day (UTC) of one version on one device: one vault on one computer or phone. */
export interface Message {
  readonly v: 1;
  /** 128 random bits, new for every message. It tells a repeated message from a new one and links nothing. */
  readonly id: string;
  readonly day: string;
  readonly version: string;
  /** Obsidian, without the last number: "1.16". */
  readonly app: string;
  readonly system: typeof systems[number];
  readonly workspace: "solo" | "team";
  readonly carrier: typeof carriers[number];
  /** Class of the number of notes. */
  readonly notes: 0 | 1 | 2 | 3 | 4;
  /** Whether this device is counted for the first time in this day, week (from Monday) and month. */
  readonly first: First;
  /** Ascending by operation, then actor; each pair once. */
  readonly uses: readonly Use[];
  /** Ascending by `errorKey`; each once. */
  readonly errors: readonly Fault[];
}
export interface First { readonly day: boolean; readonly week: boolean; readonly month: boolean }
export interface Use {
  readonly op: string;
  readonly who: typeof actors[number];
  /** Calls under 0.1 s, under 1 s, under 10 s and longer, each as a class of count. */
  readonly ms: readonly [Count, Count, Count, Count];
  /** Calls that ended with a refusal, by its code: the four most frequent. */
  readonly bad: Readonly<Record<string, Count>>;
  /** The first message of this device in this month that names this operation, whoever called it. */
  readonly fresh: boolean;
}
export interface Fault {
  /** The operation or module in which it was caught, or "orbit". */
  readonly in: string;
  readonly kind: typeof kinds[number];
  /** "line:column" in main.js of exactly this version, innermost first. */
  readonly at: readonly string[];
  readonly times: Count;
  /** The first message of this device in this version that names an error with this `placeKey`. */
  readonly fresh: boolean;
}

/** What a released version can name. Written by the build from the contracts, given to the server before the release. */
export interface Build {
  readonly version: string;
  readonly operations: readonly string[];
  readonly modules: readonly string[];
  /** Codes of a refusal. */
  readonly reasons: readonly string[];
  /** Nobody evaluates this version any more; its devices stop sending until they are updated. */
  readonly ended?: true;
}

/** What each refusal is answered with. Everything that isn't listed in `reaction` means "later". */
export const answers = {
  size: 413, json: 400, form: 400, day: 400, unknown: 400, order: 400, first: 400,
  ended: 410,
  /** Not known yet, or one of the two clocks is wrong: both pass. */
  version: 503, future: 503,
} as const;
export type Why = keyof typeof answers;
export type Verdict = { readonly ok: true; readonly message: Message } | { readonly ok: false; readonly why: Why; readonly at: string };

export type Reaction = "sent" | "refused" | "ended" | "later";
/** null: no answer at all. */
export function reaction(status: number | null): Reaction {
  if (status === 204) return "sent";
  if (status === 400 || status === 413) return "refused";
  return status === 410 ? "ended" : "later";
}
/** Hours until the next try after the first, second, third and every further one that failed. */
export const waits = [1, 4, 16, 24] as const;

export function classOf(value: number, of: readonly number[]): number {
  return Math.max(0, of.filter(floor => value >= floor).length - 1);
}

export function mondayOf(day: string): string {
  return addDays(day, 1 - weekday(day));
}
/** `last`: the latest day of all messages that the server took from this device. A clock that was set back counts nothing twice. */
export function firstOf(day: string, last: string | null): First {
  return {
    day: last === null || day > last,
    week: last === null || mondayOf(day) > mondayOf(last),
    month: last === null || day.slice(0, 7) > last.slice(0, 7),
  };
}

export const useKey = ({ op, who }: Pick<Use, "op" | "who">): string => op + " " + who;
export const errorKey = ({ in: where, kind, at }: Pick<Fault, "in" | "kind" | "at">): string => [where, kind, ...at].join(" ");
export const placeKey = (fault: Pick<Fault, "in" | "kind" | "at">): string => errorKey({ ...fault, at: fault.at.slice(0, limits.place) });

/**
 * Positions in our own bundle and nothing else. Never a function's name: a method with a computed key carries that key, such as a title, into the stack.
 * V8 writes "at f (plugin:orbit:1:623)", WebKit "f@plugin:orbit:1:623".
 */
export function framesOf(stack: string): string[] {
  const found = stack.slice(0, 20_000).matchAll(/(?:^|[\s(@])plugin:orbit:([1-9]\d{0,5}):([1-9]\d{0,7})\)?$/gm);
  return [...found].slice(0, limits.frames).map(([, line, column]) => line + ":" + column);
}
export function kindOf(error: unknown): Fault["kind"] {
  const name = typeof error === "object" && error !== null && "name" in error ? error.name : undefined;
  return kinds.find(kind => kind === name) ?? "other";
}

export const versionForm = /^\d{1,3}\.\d{1,3}\.\d{1,3}(-[a-z]{1,8}\.\d{1,4})?$/;

class Wrong extends Error {
  readonly why: Why;
  readonly at: string;
  constructor(why: Why, at: string) { super(why); this.why = why; this.at = at; }
}
function need(holds: boolean, at: string, why: Why = "form"): asserts holds {
  if (!holds) throw new Wrong(why, at);
}
function fields<const K extends string>(value: unknown, at: string, names: readonly K[]): Record<K, unknown> {
  need(typeof value === "object" && value !== null && !Array.isArray(value), at);
  const has = Object.keys(value);
  need(has.length === names.length && names.every(name => Object.hasOwn(value, name)), at);
  return value as Record<K, unknown>;
}
function rows(value: unknown, at: string, most: number): readonly unknown[] {
  need(Array.isArray(value) && value.length <= most, at);
  return value;
}
function matches(value: unknown, at: string, form: RegExp): asserts value is string {
  need(typeof value === "string" && form.test(value), at);
}
function oneOf(value: unknown, at: string, options: readonly unknown[]): void { need(options.includes(value), at); }
function flags(value: object, at: string): void {
  for (const [name, one] of Object.entries(value)) need(typeof one === "boolean", at + "." + name);
}
function ascending(keys: readonly string[], at: string): void {
  keys.forEach((key, i) => need(i === 0 || keys[i - 1]! < key, at + "[" + i + "]", "order"));
}
const counts = [0, 1, 2, 3, 4, 5], some = counts.slice(1);
function bytesOf(text: string): number {
  let bytes = 0;
  for (const letter of text) bytes += letter < "\u0080" ? 1 : letter < "\u0800" ? 2 : letter.length + 2;
  return bytes;
}

/**
 * The only door: the plugin asks it about the very text it is about to send, the server about what arrived. `where` in a refusal is a path, never a value.
 * `today` is the day in UTC.
 */
export function check(body: string, buildOf: (version: string) => Build | undefined, today: string): Verdict {
  try {
    need(body.length <= limits.bytes && bytesOf(body) <= limits.bytes, "", "size");
    let value: unknown;
    try { value = JSON.parse(body); } catch { throw new Wrong("json", ""); }
    need(typeof value === "object" && value !== null && "v" in value, "v");
    need(value.v === 1, "v", Number.isInteger(value.v) && Number(value.v) > 1 ? "version" : "form");
    const m = fields(value, "", ["v", "id", "day", "version", "app", "system", "workspace", "carrier", "notes", "first", "uses", "errors"]);
    matches(m.id, "id", /^[0-9a-f]{32}$/);
    matches(m.version, "version", versionForm);
    const build = buildOf(m.version);
    need(build !== undefined, "version", "version");
    need(!build.ended, "version", "ended");
    need(isDay(m.day), "day");
    const age = daysBetween(m.day, today);
    need(age >= 0, "day", "future");
    need(age <= limits.accepts, "day", "day");
    matches(m.app, "app", /^[1-9]\d?\.(0|[1-9]\d{0,2})$/);
    oneOf(m.system, "system", systems);
    oneOf(m.workspace, "workspace", ["solo", "team"]);
    oneOf(m.carrier, "carrier", carriers);
    oneOf(m.notes, "notes", [0, 1, 2, 3, 4]);
    const first = fields(m.first, "first", ["day", "week", "month"]);
    flags(first, "first");
    need(first.day === true || first.week === false && first.month === false, "first", "first");

    const uses = rows(m.uses, "uses", limits.uses).map((row, i) => {
      const at = "uses[" + i + "]", use = fields(row, at, ["op", "who", "ms", "bad", "fresh"]);
      need(build.operations.includes(use.op as string), at + ".op", "unknown");
      oneOf(use.who, at + ".who", actors);
      const ms = rows(use.ms, at + ".ms", 4);
      need(ms.length === 4 && ms.every(n => counts.includes(n as number)) && ms.some(n => n !== 0), at + ".ms");
      need(typeof use.bad === "object" && use.bad !== null && !Array.isArray(use.bad), at + ".bad");
      const bad = Object.entries(use.bad);
      need(bad.length <= limits.bad, at + ".bad");
      for (const [code, times] of bad) {
        need(build.reasons.includes(code), at + ".bad", "unknown");
        need(some.includes(times as number), at + ".bad");
      }
      need(typeof use.fresh === "boolean", at + ".fresh");
      return useKey(use as unknown as Use);
    });
    ascending(uses, "uses");
    (m.uses as readonly Use[]).forEach(({ op, fresh }, i, all) => {
      need(i === 0 || all[i - 1]!.op !== op || all[i - 1]!.fresh === fresh, "uses[" + i + "].fresh", "first");
    });

    const errors = rows(m.errors, "errors", limits.errors).map((row, i) => {
      const at = "errors[" + i + "]", fault = fields(row, at, ["in", "kind", "at", "times", "fresh"]);
      need(["orbit", ...build.modules, ...build.operations].includes(fault.in as string), at + ".in", "unknown");
      oneOf(fault.kind, at + ".kind", kinds);
      for (const frame of rows(fault.at, at + ".at", limits.frames)) matches(frame, at + ".at", /^[1-9]\d{0,5}:[1-9]\d{0,7}$/);
      oneOf(fault.times, at + ".times", some);
      need(typeof fault.fresh === "boolean", at + ".fresh");
      return errorKey(fault as unknown as Fault);
    });
    ascending(errors, "errors");
    return { ok: true, message: value as Message };
  } catch (error) {
    if (error instanceof Wrong) return { ok: false, why: error.why, at: error.at };
    throw error;
  }
}
