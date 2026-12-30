import type { Act, ActId, By, Change, Origin } from "./act.ts";
import type { Event, Feature, Stamp } from "../declare.ts";
import { list, maybe, named, orNull, shape, type ByPerson, type Each, type Fields, type Json, type ListChange, type Long, type LongText, type Maybe, type Named, type Of, type Type, type Words } from "./schema.ts";

export interface Collection<K extends string = string, N extends string = string, F extends Fields = Fields, P extends "space" | "device" = "space" | "device"> {
  readonly id: string;
  readonly kind: "record";
  readonly name?: Words;
  readonly feature: Feature;
  readonly fields: F;
  readonly key: Readonly<Record<N, Type<K>>>;
  readonly place?: P;
  readonly personOnly?: P extends "device" ? true : never;
  readonly neverShared?: P extends "space" ? true : never;
  readonly shownAs?: keyof F;
  readonly lends?: keyof F & string;
  readonly fromShared?: { readonly perRun: number; readonly perDay: number };
  readonly most?: number;
  readonly countsFor?: Readonly<Partial<Record<keyof F, readonly (keyof F & string)[]>>>;
  readonly furthest?: { readonly [P in keyof F]?: readonly Of<F[P]>[] };
  readonly oldStates?: readonly (keyof F & string)[];
  readonly oldRights?: { readonly [P in keyof F]?: "remove" | readonly (Of<F[P]> | null)[] };
  readonly quiet?: readonly (keyof F & string)[];
  /** Fields whose words hold by who says them: the same value written again is said anew, by its new author. */
  readonly signed?: readonly (keyof F & string)[];
  /** In a team an act that changes this collection (or any of the listed fields) counts only when a device confirmed for its author truly signed it. */
  readonly proven?: true | readonly (keyof F & string)[];
  /** In a team only a truly signed act counts here. `member`: whoever wrote it, and what it may is judged where the record is used. */
  readonly teamRight?: "roster" | "maintainer" | "setting" | "member";
  readonly authorOnly?: readonly ("$gone" | keyof F & string)[];
  readonly replaces?: readonly string[];
}
export type AnyCollection = Collection<any, any, any, any>;
type Sound<F> = { [Q in keyof F]: F[Q] extends { empty: unknown } | { maybe: true } ? unknown : never };
export function collection<const K extends string, const N extends string, const F extends Fields, const P extends "space" | "device" = "space">(
  spec: Omit<Collection<K, N, F, P>, "kind"> & { readonly fields: Sound<F> },
): Collection<K, N, F, P> {
  if (Object.keys(spec.key).length !== 1 || (spec.most !== undefined && (!Number.isSafeInteger(spec.most) || spec.most < 1))) throw new TypeError("expected one key and a positive draft limit");
  if (Object.keys(spec.fields).some(name => !name || name.startsWith("$") || name.includes("/") || Object.hasOwn(spec.key, name))) throw new TypeError("a field needs a distinct, unreserved name");
  if (spec.place === "device" && (spec.lends !== undefined || spec.fromShared)) throw new TypeError("only space records can be lent or created privately");
  if (spec.lends !== undefined && spec.fields[spec.lends]?.json.type !== "boolean") throw new TypeError("lends must name a boolean field");
  if (spec.fromShared && [spec.fromShared.perRun, spec.fromShared.perDay].some(limit => !Number.isSafeInteger(limit) || limit < 1)) {
    throw new TypeError("private creations need positive per-run and per-day limits");
  }
  if (Array.isArray(spec.proven) && (!spec.proven.length || spec.proven.some(field => !Object.hasOwn(spec.fields, field)))) {
    throw new TypeError("proven fields must belong to the collection");
  }
  for (const field of spec.oldStates ?? []) {
    if (!spec.oldRights || Object.hasOwn(spec.oldRights, field) || !Object.hasOwn(spec.countsFor ?? {}, field) || !Object.hasOwn(spec.fields, field)) {
      throw new TypeError("oldStates must be ordinary states, never rights or privileged judgements");
    }
  }
  return { ...spec, kind: "record" };
}

type FieldsOf<C> = C extends { readonly fields: infer F extends Fields } ? F : never;
export type FieldOf<C> = keyof FieldsOf<C> & string;
export type KeyOf<C> = C extends { readonly key: Readonly<Record<string, Type<infer K extends string>>> } ? K : string;
type MayMiss<F> = { [P in keyof F]: F[P] extends { maybe: true } | { merges: string } ? P : never }[keyof F];
type Given<T> = T extends Maybe<infer V> ? V | null : Of<T>;
type Initial<F> = { readonly [K in Exclude<keyof F, MayMiss<F>>]: Given<F[K]> } & { readonly [K in MayMiss<F>]?: Given<F[K]> };
export type Values<C> = Initial<FieldsOf<C>>;
export type OldRecord<C> = Omit<Origin, "sum"> & { readonly values: Values<C> | null; readonly previous?: string };
type Shown<T> = T extends Long ? LongText : Given<T>;
export type Rec<C> = { readonly [P in keyof (C extends { key: infer Keys } ? Keys : never)]: KeyOf<C> }
  & { readonly [P in FieldOf<C>]: Shown<FieldsOf<C>[P]> } & { readonly $: About };
type Changed<T> = T extends Each<infer M> ? ListChange<M> : T extends Named<infer V, infer K> ? Readonly<Partial<Record<K, V | null>>> : T extends ByPerson<infer V> ? V | null : Given<T>;
export type Patch<C, P extends FieldOf<C> = FieldOf<C>> = { readonly [F in P]?: Changed<FieldsOf<C>[F]> };
export function patch<C extends AnyCollection, const P extends FieldOf<C>>(of: C, fields: readonly P[], says?: Words): Type<Patch<C, P>> {
  return shape(Object.fromEntries(fields.map(field => {
    const t = of.fields[field], limit = t.json.maxItems ?? t.json.maxProperties;
    const members = () => maybe(list(t.member, limit));
    const value = t.merges === "each" ? shape({ add: members(), remove: members(), order: members() }) :
      t.merges === "names" ? named(orNull(t.member), limit, t.names) : t.merges === "persons" ? orNull(t.member) : t.maybe ? orNull(t) : t;
    return [field, maybe(value)];
  })), says) as Type<Patch<C, P>>;
}

declare const revision: unique symbol;
export type Revision = string & { readonly [revision]: true };
export interface About {
  readonly of: string; readonly revision: Revision; readonly made: Stamp; readonly last: Stamp; readonly private: boolean; readonly open: readonly Open[];
}
export type Open =
  | { readonly is: "other-value"; readonly field: string; readonly value: Json | LongText; readonly wrote: Stamp }
  | { readonly is: "in-question"; readonly field: string; readonly value: Json; readonly wrote: Stamp; readonly since: readonly string[] }
  | { readonly is: "deleted-unseen"; readonly wrote: Stamp; readonly since: readonly string[] }
  | { readonly is: "incomplete"; readonly waiting: number; readonly since: string; readonly from: readonly string[] }
  | { readonly is: "too-many"; readonly field: string; readonly has: number; readonly most: number }
  | { readonly is: "unreadable"; readonly field: string };
export interface Health {
  readonly aside: readonly { readonly path: string; readonly line?: number; readonly why: "cut" | "altered" | "not-ours" | "newer" | "malformed" | "not-allowed"; readonly says: Words }[];
  readonly missing: readonly { readonly act: ActId; readonly device: string | null; readonly waiting: number; readonly since: string }[];
  readonly unwritten: number;
  readonly held: readonly { readonly path: string; readonly why: string; readonly says: Words }[];
}
export type Fate = "here" | "deleted" | "on-its-way" | "unknown";
export interface Look {
  readonly by: By;
  readPrivate(): boolean;
  nameOf(key: string): string;
  get<C extends AnyCollection>(of: C, key: KeyOf<C>): Rec<C> | undefined;
  deleted<C extends AnyCollection>(of: C, key: KeyOf<C>): Rec<C> | undefined;
  deletedOf<C extends AnyCollection>(of: C): Iterable<Rec<C>>;
  all<C extends AnyCollection>(of: C, scope?: "shared"): Iterable<Rec<C>>;
  fate<C extends AnyCollection>(of: C, key: KeyOf<C>): Fate;
  wrote<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>, member?: string): Stamp | null;
}
export type Difference<K> = { readonly all: true } | { readonly all?: never; readonly came: readonly K[]; readonly went: readonly K[]; readonly changed: readonly K[] };
export interface PastAsk {
  readonly before?: string;
  readonly until?: string;
  readonly most: number;
  readonly records?: readonly string[];
  readonly acts?: readonly ActId[];
  readonly arrived?: string;
}
export interface Past {
  past(ask: PastAsk): Promise<{
    readonly acts: readonly {
      readonly act: Act; readonly fresh: boolean; readonly stamp: Stamp;
      readonly happened: readonly { readonly event: Event<any>; readonly change: Change }[];
    }[];
    readonly next: string | null;
    readonly arrived: string;
    readonly since: string | null;
  }>;
}
export interface Archive extends Past {
  recordHistory<C extends AnyCollection>(of: C, key: KeyOf<C>): AsyncIterable<{
    readonly changes: readonly { readonly stamp: Stamp; readonly change: Change }[];
    readonly coverage: "more" | "complete" | "incomplete";
  }>;
  said<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>): Promise<{
    readonly act: ActId; readonly did: string; readonly by: By; readonly at: string; readonly device: string; readonly words: string;
  } | null>;
  asOf<C extends AnyCollection>(of: C, key: KeyOf<C>, act: ActId): Promise<Rec<C> | undefined>;
  travel(act: ActId): Promise<{ readonly is: "only-here" | "on-its-way" | "elsewhere" | "held"; readonly says: Words }>;
  text<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>): Promise<{ readonly text: string; readonly revision: Revision; readonly clashes: readonly { readonly mine: string; readonly theirs: string; readonly wrote: Stamp }[] }>;
  texts<C extends AnyCollection>(of: C, keys: readonly KeyOf<C>[], field: FieldOf<C>): Promise<ReadonlyMap<KeyOf<C>, string>>;
}
