import { plain } from "./schema.ts";

export type ActId = string;

export interface By {
  readonly person: string;
  readonly agent?: { readonly id: string; readonly model?: string; readonly session?: string };
}

export type AboutPaths = Readonly<Record<string, readonly ActId[]>>;
export interface Origin {
  readonly from: string; readonly place: string; readonly by?: By; readonly at?: string; readonly sum: string;
  readonly edition?: "team" | "personal";
  readonly rev?: number;
  readonly bound?: string;
  readonly marks?: Readonly<Record<string, string>>;
  readonly unresolved?: readonly string[];
  readonly made?: { readonly by?: By; readonly at?: string };
}

export interface Change {
  readonly redacted?: { readonly by: ActId; readonly sum: string };
  readonly in: string;
  readonly id: string;
  readonly made?: true;
  readonly seen: readonly ActId[];
  readonly set: Readonly<Record<string, unknown>>;
  readonly over?: AboutPaths;
  readonly for?: Readonly<Record<string, AboutPaths>>;
  readonly old?: Origin;
}

export function written(act: Act | undefined, of: string, id: string, field: string): unknown {
  const change = act?.do.find(c => c.in === of && c.id === id);
  if (change && Object.hasOwn(change.set, field)) return change.set[field];
  return change?.made && act?.req ? null : undefined;
}

export interface Act {
  readonly erase?: readonly Pick<Change, "in" | "id">[];
  readonly redacted?: { readonly by: readonly ActId[]; readonly sum: string; readonly job?: string };
  readonly v: 1;
  readonly act: ActId;
  readonly n: number;
  readonly at: string;
  readonly by: By;
  readonly device: string;
  readonly via: string;
  readonly op: string;
  readonly req?: string;
  readonly skips?: readonly ActId[];
  readonly sum?: string;
  readonly out?: unknown;
  readonly cause?: ActId;
  readonly hops?: number;
  readonly proposal?: true;
  readonly teamApproval?: true;
  readonly after?: ActId;
  readonly undoes?: ActId;
  readonly solo?: string;
  readonly link?: { readonly author: string; readonly groups: readonly string[] };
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
const valid = (id: unknown): id is string => typeof id === "string" && ID.test(id);
const ids = (x: unknown): x is ActId[] => Array.isArray(x) && x.every(valid);
const sum = (x: unknown): boolean => typeof x === "string" && /^[0-9a-f]{20}$/.test(x);
const redactionHash = (x: unknown): boolean => typeof x === "string" && /^[0-9a-z]{20}$/.test(x);
const by = (x: unknown): x is By => plain(x) && typeof x.person === "string" && (x.agent === undefined || (plain(x.agent) && typeof x.agent.id === "string"));
export const namedAuthor = (x: unknown): x is By => by(x) && !!x.person.trim() && (!x.agent || !!x.agent.id.trim());
const dated = (x: unknown): boolean => plain(x) && by(x.by) && typeof x.at === "string";
const oldAuthor = (x: unknown): boolean => plain(x) && (x.by === undefined || by(x.by)) && (x.at === undefined || typeof x.at === "string");
const isChange = (x: unknown): x is Change =>
  plain(x) && typeof x.in === "string" && typeof x.id === "string" && !!x.id && x.id.length <= 200 && plain(x.set)
  && (x.redacted === undefined ? !Object.hasOwn(x.set, "$redacted") : plain(x.redacted) && valid(x.redacted.by) && redactionHash(x.redacted.sum)
    && x.old === undefined && Object.keys(x.set).length === 1
    && (Object.hasOwn(x.set, "$gone") || x.set.$redacted === x.redacted.sum && x.over === undefined && x.for === undefined))
  && (x.made === undefined || x.made === true) && ids(x.seen)
  && (!Object.hasOwn(x.set, "$gone") || (Object.keys(x.set).length === 1 && (x.set.$gone === null || (x.set.$gone === true && plain(x.for) && plain(x.for.$gone) && Array.isArray(x.for.$gone["*"])))))
  && (x.over === undefined || (plain(x.over) && Object.values(x.over).every(ids)))
  && (x.for === undefined || (plain(x.for) && Object.values(x.for).every(about => plain(about) && Object.values(about).every(list =>
    Array.isArray(list) && list.every(id => id === "this" || valid(id) || (typeof id === "string" && id.startsWith("?") && valid(id.slice(1))))))))
  && (x.old === undefined || (plain(x.old) && oldAuthor(x.old) && typeof x.old.from === "string" && typeof x.old.place === "string" && sum(x.old.sum)
    && (x.old.bound === undefined || typeof x.old.bound === "string" && x.old.bound.length <= 200)
    && (x.old.rev === undefined || Number.isSafeInteger(x.old.rev) && Number(x.old.rev) > 0)
    && (x.old.edition === undefined || x.old.edition === "team" || x.old.edition === "personal")
    && (x.old.marks === undefined || plain(x.old.marks) && Object.values(x.old.marks).every(mark => typeof mark === "string"))
    && (x.old.unresolved === undefined || Array.isArray(x.old.unresolved) && x.old.unresolved.every(key => typeof key === "string"))
    && (x.old.made === undefined || oldAuthor(x.old.made))));

export function readLine(line: string): Act | Seal | "newer" | "broken" {
  let x: unknown;
  try { x = JSON.parse(line); } catch { return "broken"; }
  if (!plain(x)) return "broken";
  if (typeof x.seal === "string" && Number.isSafeInteger(x.of) && Number(x.of) > 0 && sum(x.sum) && (!x.seal || typeof x.sig === "string")) return x as unknown as Seal;
  if (typeof x.v === "number" && x.v > 1) return "newer";
  const whole = x.v === 1 && valid(x.act) && dated(x)
    && Number.isInteger(x.n) && Number(x.n) > 0 && Number(x.n) <= LAST_N
    && typeof x.op === "string" && typeof x.device === "string" && typeof x.via === "string"
    && (x.words === undefined || (typeof x.words === "string" && x.words.length <= 20_000))
    && (x.solo === undefined || (typeof x.solo === "string" && /^[a-z0-9]{24}$/.test(x.solo)))
    && (x.link === undefined || plain(x.link) && typeof x.link.author === "string" && Array.isArray(x.link.groups) && x.link.groups.every(g => typeof g === "string" && /^[a-z0-9]{24}$/.test(g)))
    && [x.after, x.cause, x.undoes].every(id => id === undefined || valid(id))
    && (x.proposal === undefined || x.proposal === true)
    && (x.teamApproval === undefined || x.teamApproval === true)
    && (x.hops === undefined || (Number.isSafeInteger(x.hops) && Number(x.hops) >= 0))
    && (x.req === undefined || (sum(x.req) && sum(x.sum))) && (x.skips === undefined || ids(x.skips))
    && Array.isArray(x.do) && x.do.every(isChange)
    && (x.erase === undefined || (x.op === "store.erase" && Array.isArray(x.erase) && x.erase.length > 0 && x.erase.length <= 500
      && x.erase.length === x.do.length && x.do.every((c, i) => {
        const target = (x.erase as unknown[])[i];
        return plain(target) && target.in === c.in && target.id === c.id && !c.made && c.set.$gone === true;
      })))
    && (x.redacted === undefined ? !x.do.some(c => c.redacted) : (plain(x.redacted) && ids(x.redacted.by) && x.redacted.by.length > 0 && redactionHash(x.redacted.sum)
      && (!x.req || redactionHash(x.redacted.job)) && !x.erase && x.out === undefined && x.words === undefined && x.do.some(c => c.redacted)
      && (x.do as Change[]).every(c => !c.redacted || (x.redacted as { by: ActId[] }).by.includes(c.redacted.by))
      && (x.redacted as { by: ActId[] }).by.every(id => (x.do as Change[]).some(c => c.redacted?.by === id))));
  return whole ? x as unknown as Act : "broken";
}

export const parents = (change: Change): ActId[] => [
  ...change.seen, ...Object.values(change.over ?? {}).flat(),
  ...Object.values(change.for ?? {}).flatMap(about => Object.values(about).flat().filter(id => id !== "this" && !id.startsWith("?"))),
];

export const canonical = (value: unknown): string => Array.isArray(value) ? "[" + Array.from(value, item => canonical(item ?? null)).join(",") + "]" : plain(value) ?
  "{" + Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}" : JSON.stringify(value);

export const splitId = (id: ActId): [writer: string, number: number] => {
  const dot = id.lastIndexOf(".");
  return [id.slice(0, dot), Number(id.slice(dot + 1))];
};

export function digest(data: string | Uint8Array): string {
  const half = (seed: number): string => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < data.length; i++) {
      const c = typeof data === "string" ? data.charCodeAt(i) : data[i]!;
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(10, "0").slice(-10);
  };
  return half(1) + half(2);
}
