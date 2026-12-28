import { plain } from "./schema.ts";

export type ActId = string;

export interface By {
  readonly person: string;
  readonly agent?: { readonly id: string; readonly model?: string; readonly session?: string };
}

export interface Change {
  readonly in: string;
  readonly id: string;
  readonly made?: true;
  readonly off?: readonly string[];
  readonly seen?: readonly ActId[];
  readonly set: Readonly<Record<string, unknown>>;
  readonly over?: Readonly<Record<string, readonly ActId[]>>;
  readonly v?: number;
}

export interface Act {
  readonly v: 1;
  readonly act: ActId;
  readonly n: number;
  readonly at: string;
  readonly by: By;
  readonly device: string;
  readonly writer?: string;
  readonly via: string;
  readonly op: string;
  readonly key?: string;
  readonly sum?: string;
  readonly out?: unknown;
  readonly cause?: ActId;
  readonly hops?: number;
  readonly after?: ActId;
  readonly undoes?: ActId;
  readonly words?: string;
  readonly do: readonly Change[];
}

export interface Seal {
  readonly seal: string;
  readonly of: number;
  readonly sum?: string;
  readonly sig?: string;
}

export const LAST_N = 9e15;
const ID = /^[a-z0-9]{12,64}\.[1-9]\d{0,8}$/;
const ids = (x: unknown): x is ActId[] => Array.isArray(x) && x.every(id => typeof id === "string" && ID.test(id));
const isChange = (x: unknown): x is Change =>
  plain(x) && typeof x["in"] === "string" && typeof x["id"] === "string" && !!x.id && x.id.length <= 200 && plain(x.set)
  && (x.made === undefined || x.made === true) && (x.seen === undefined || ids(x.seen))
  && (x.off === undefined || (Array.isArray(x.off) && x.off.every(path => typeof path === "string" && !Object.hasOwn(x.set as object, path))))
  && (!Object.hasOwn(x.set, "$gone") || ids(x.set.$gone))
  && (x.over === undefined || (plain(x.over) && Object.values(x.over).every(ids)))
  && (x.v === undefined || (Number.isSafeInteger(x.v) && Number(x.v) > 0));

export function readLine(line: string): Act | Seal | "newer" | "broken" {
  let x: unknown;
  try { x = JSON.parse(line); } catch { return "broken"; }
  if (!plain(x)) return "broken";
  if (typeof x.seal === "string" && Number.isSafeInteger(x.of) && Number(x.of) > 0
    && (x.sum === undefined || (typeof x.sum === "string" && /^[0-9a-f]{20}$/.test(x.sum)))
    && (x.seal ? typeof x.sig === "string" : !!x.sum)) return x as unknown as Seal;
  if (typeof x["v"] === "number" && x["v"] > 1) return "newer";
  const by = x["by"], n = x["n"], changes = x["do"];
  const whole = x["v"] === 1 && typeof x["act"] === "string" && ID.test(x["act"])
    && Number.isInteger(n) && (n as number) > 0 && (n as number) <= LAST_N
    && typeof x["at"] === "string" && typeof x["op"] === "string"
    && plain(by) && typeof by["person"] === "string" && typeof x["device"] === "string" && typeof x["via"] === "string"
    && (by.agent === undefined || (plain(by.agent) && typeof by.agent.id === "string"))
    && (x.words === undefined || (typeof x.words === "string" && x.words.length <= 20_000))
    && [x.after, x.cause, x.undoes].every(id => id === undefined || (typeof id === "string" && ID.test(id)))
    && (x.hops === undefined || (Number.isSafeInteger(x.hops) && Number(x.hops) >= 0))
    && (x.key === undefined || (typeof x.key === "string" && typeof x.sum === "string"))
    && Array.isArray(changes) && changes.every(isChange);
  return whole ? x as unknown as Act : "broken";
}

export const parents = (change: Change): ActId[] => [
  ...change.seen ?? [], ...Object.values(change.over ?? {}).flat(), ...change.set.$gone as ActId[] ?? [],
];

export const splitId = (id: ActId): [writer: string, number: number] => {
  const dot = id.lastIndexOf(".");
  return [id.slice(0, dot), Number(id.slice(dot + 1))];
};

export function digest(text: string): string {
  const half = (seed: number): string => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(10, "0").slice(-10);
  };
  return half(1) + half(2);
}
