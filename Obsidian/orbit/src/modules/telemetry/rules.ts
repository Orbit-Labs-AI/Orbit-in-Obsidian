import type { OperationEnd } from "../../kernel/index.ts";
import { firstOf, placeKey, type Message, type Reaction, type Use } from "../../shared/usage.ts";

export const actorOf: Readonly<Record<OperationEnd["who"], Use["who"]>> = {
  person: "person", agent: "agent", module: "itself", automatic: "itself",
};

export const isOn = (send: { readonly value: boolean; readonly locked: boolean }): boolean => send.value && !send.locked;

export interface Counted {
  readonly last: string;
  readonly uses: readonly string[];
  readonly version: string;
  readonly errors: readonly string[];
  readonly ended: string;
}
export const nothing: Counted = { last: "", uses: [], version: "", errors: [], ended: "" };

const monthOf = (day: string): string => day.slice(0, 7);
const knownErrors = (counted: Counted, version: string): readonly string[] => counted.version === version ? counted.errors : [];

export function flagged(message: Message, counted: Counted): Message {
  const { day, version } = message, month = monthOf(day), last = monthOf(counted.last), errors = knownErrors(counted, version);
  return {
    ...message,
    first: firstOf(day, counted.last || null),
    uses: message.uses.map(use => ({ ...use, fresh: month > last || month === last && !counted.uses.includes(use.op) })),
    errors: message.errors.map(fault => ({ ...fault, fresh: !errors.includes(placeKey(fault)) })),
  };
}

export function taken(counted: Counted, { day, version, uses, errors }: Message): Counted {
  const month = monthOf(day), last = monthOf(counted.last), ops = uses.map(use => use.op);
  return {
    ...counted,
    last: day > counted.last ? day : counted.last,
    uses: month < last ? counted.uses : [...new Set([...month === last ? counted.uses : [], ...ops])],
    version,
    errors: [...new Set([...knownErrors(counted, version), ...errors.map(placeKey)])],
  };
}

export interface Day { readonly version: string; readonly state: "counting" | "waiting" | "sent" | "unsure" | "refused"; readonly body: string }
export function answered<D extends Day>(days: readonly D[], sent: D, answer: Exclude<Reaction, "later">): D[] {
  if (answer !== "ended") return days.map(day => day === sent ? { ...day, state: answer } : day);
  return days.filter(day => day.version !== sent.version || day.state !== "waiting" && day.state !== "counting");
}
export const counts = (running: string, counted: Counted): boolean => counted.ended !== running;

export function cleared<D extends Day>(days: readonly D[]): D[] {
  return days.flatMap(day => day.state === "counting" || day.state === "waiting" ? day.body === "" ? [] : [{ ...day, state: "unsure" as const }] : [day]);
}
