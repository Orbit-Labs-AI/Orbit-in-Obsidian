import type { ActId, Change } from "./act.ts";
import type { Feature, Stamp } from "../declare.ts";
import { list, maybe, named, orNull, shape, type ByPerson, type Each, type Fields, type Json, type ListChange, type Long, type LongText, type Maybe, type Named, type Of, type Shape, type Type, type Words } from "./schema.ts";

export interface Collection<K extends string = string, N extends string = string, F extends Fields = Fields> {
  readonly name: string;
  readonly fields: F;
  readonly version: number;
  readonly feature?: Feature;
  readonly upgrade?: (change: Change, from: number) => Change;
  readonly kind?: "record";
  readonly id?: string;
  readonly key?: Readonly<Record<N, Type<K>>>;
  readonly label?: Words;
  readonly place?: "space" | "device";
  readonly shownAs?: keyof F;
  readonly most?: number;
  readonly countsFor?: Readonly<Partial<Record<keyof F, readonly (keyof F & string)[]>>>;
  readonly furthest?: { readonly [P in keyof F]?: readonly Of<F[P]>[] };
  readonly quiet?: readonly (keyof F & string)[];
  readonly replaces?: readonly string[];
}
export type AnyCollection = Collection<any, any, any>;
type Declared<K extends string, N extends string, F extends Fields> = Collection<K, N, F> & { readonly kind: "record"; readonly id: string; readonly key: Readonly<Record<N, Type<K>>>; readonly feature: Feature };
type Spec<K extends string, N extends string, F extends Fields> = Omit<Declared<K, N, F>, "kind" | "version" | "name" | "upgrade" | "label"> & { readonly name?: Words; readonly fields: { [P in keyof F]: F[P] extends { empty: unknown } | { maybe: true } ? F[P] : never } };
export function collection<const K extends string, const N extends string, const F extends Fields>(spec: Spec<K, N, F>): Declared<K, N, F>;
export function collection<const F extends Fields>(name: string, fields: F, more?: Partial<Pick<Collection, "version" | "feature" | "upgrade">>): Collection<string, "id", F>;
export function collection(spec: string | Spec<any, any, any>, fields?: Fields, more = {}): AnyCollection {
  if (typeof spec === "string") return { name: spec, fields, version: 1, ...more };
  const { name: label, ...rest } = spec;
  if (Object.keys(spec.key).length !== 1 || (spec.most !== undefined && (!Number.isSafeInteger(spec.most) || spec.most < 1))) throw new TypeError("expected one key and a positive draft limit");
  return { ...rest, name: spec.id, kind: "record", version: 1, ...(label && { label }) };
}

type FieldsOf<C> = C extends { readonly fields: infer F extends Fields } ? F : never;
export type FieldOf<C> = keyof FieldsOf<C> & string;
export type KeyOf<C> = C extends { readonly key: Readonly<Record<string, Type<infer K extends string>>> } ? K : string;
type MayMiss<F> = { [P in keyof F]: F[P] extends { maybe: true } | { merges: string } ? P : never }[keyof F];
type Given<T> = T extends Maybe<infer V> ? V | null : Of<T>;
type Initial<F> = { readonly [K in Exclude<keyof F, MayMiss<F>>]: Given<F[K]> } & { readonly [K in MayMiss<F>]?: Given<F[K]> };
export type Values<C> = C extends { kind: "record" } ? Initial<FieldsOf<C>> : Shape<FieldsOf<C>>;
type Shown<T> = T extends Long ? LongText : Given<T>;
export type Rec<C> = C extends { kind: "record"; key: infer Keys }
  ? { readonly [P in keyof Keys]: KeyOf<C> } & { readonly [P in FieldOf<C>]: Shown<FieldsOf<C>[P]> } & { readonly $: About }
  : Readonly<Values<C>> & { readonly id: string; readonly made: Stamp; readonly last: Stamp };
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
  | { readonly is: "unreadable"; readonly field: string };
export interface Health {
  readonly aside: readonly { readonly path: string; readonly line?: number; readonly why: "cut" | "altered" | "not-ours" | "newer" | "malformed" | "not-allowed"; readonly says: Words }[];
  readonly missing: readonly { readonly act: ActId; readonly device: string | null; readonly waiting: number; readonly since: string }[];
  readonly unwritten: number;
  readonly held: readonly { readonly path: string; readonly why: string; readonly says: Words }[];
}
export type Fate = "here" | "deleted" | "on-its-way" | "unknown";
export interface Look {
  nameOf(key: string): string;
  get<C extends AnyCollection>(of: C, key: KeyOf<C>): Rec<C> | undefined;
  all<C extends AnyCollection>(of: C): Iterable<Rec<C>>;
  fate<C extends AnyCollection>(of: C, key: KeyOf<C>): Fate;
  wrote<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>, member?: string): Stamp | null;
}
export type Difference<K> = { readonly all: true } | { readonly all?: never; readonly came: readonly K[]; readonly went: readonly K[]; readonly changed: readonly K[] };
export interface Archive {
  travel(act: ActId): Promise<{ readonly is: "only-here" | "on-its-way" | "elsewhere" | "held"; readonly says: Words }>;
  text<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>): Promise<{ readonly text: string; readonly revision: Revision; readonly clashes: readonly { readonly mine: string; readonly theirs: string; readonly wrote: Stamp }[] }>;
  texts<C extends AnyCollection>(of: C, keys: readonly KeyOf<C>[], field: FieldOf<C>): Promise<ReadonlyMap<KeyOf<C>, string>>;
}
