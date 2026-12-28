import type { Act, ActId, By } from "./store/act.ts";
import type { Context, Handlers } from "./orbit.ts";
import type { AnyCollection, Collection, FieldOf, Values } from "./store/record.ts";
export { collection } from "./store/record.ts";
export type { Collection, Rec, Values } from "./store/record.ts";
import { type Json, type Type, type Words } from "./store/schema.ts";

export type Feature = `${string}.${string}`;
export interface Stamp { readonly act: ActId; readonly n: number; readonly at: string; readonly by: By; readonly device: string }

export interface Writes { readonly in: string; readonly create?: true; readonly delete?: true; readonly fields?: readonly string[]; readonly only?: Readonly<Record<string, readonly Json[]>> }
export function writes<C extends AnyCollection>(of: C, what: {
  readonly create?: true; readonly delete?: true; readonly fields?: readonly FieldOf<C>[];
  readonly only?: { readonly [F in FieldOf<C>]?: readonly Extract<Values<C>[F & keyof Values<C>], Json>[] };
}): Writes { return { in: of.name, ...what } as Writes; }

interface Base<I, O, P> {
  readonly id: string;
  readonly name: Words;
  readonly what: Words;
  readonly input: Type<I>;
  readonly output?: Type<O>;
  readonly progress?: Type<P>;
  readonly with?: readonly Operation[];
  readonly feature: Feature;
  readonly agent: "may" | "asks" | "never";
  readonly refuses?: Readonly<Record<string, Words>>;
  readonly uses?: readonly Service[];
  readonly when?: When;
  readonly replaces?: readonly string[];
  readonly example?: { readonly input: I; readonly output?: O };
}
interface Action<I> { readonly says: (input: I, language: keyof Words, nameOf: (key: string) => string) => string; readonly inNotes?: true }
export type ReadSpec<I, O, P> = Base<I, O, P> & { readonly does: "read" };
export type WriteSpec<I, O, P> = Base<I, O, P> & Action<I> & { readonly does: "write"; readonly writes: readonly Writes[] };
export type ReachSpec<I, O, P> = Base<I, O, P> & Action<I> & { readonly does: "reach" };
export type Spec<I, O, P> = ReadSpec<I, O, P> | WriteSpec<I, O, P> | ReachSpec<I, O, P>;
type Token = { readonly kind: "operation" };
export type Operation<I = any, O = any, P = any> = Spec<I, O, P> & Token;
export type AnyOperation = Operation;
export type When = { readonly workspace?: "solo" | "team"; readonly device?: "computer" | "phone"; readonly carrier?: "git" | "obsidian-sync"; readonly role?: "maintainer" };
type Legacy<I, O, P> = Pick<Base<I, O, P>, "input" | "output" | "progress" | "with"> & {
  name: string; words: Words; who?: "person"; does: "read" | "write" | "reach"; feature?: Feature; writes?: readonly Writes[];
};
export function operation<I, O = void, P = never>(spec: ReadSpec<I, O, P>): ReadSpec<I, O, P> & Token;
export function operation<I, O = void, P = never>(spec: WriteSpec<I, O, P>): WriteSpec<I, O, P> & Token;
export function operation<I, O = void, P = never>(spec: ReachSpec<I, O, P>): ReachSpec<I, O, P> & Token;
export function operation<I, O = void, P = never>(spec: Legacy<I, O, P>): Operation<I, O, P> & { readonly legacy: true };
export function operation(spec: Spec<any, any, any> | Legacy<any, any, any>): Operation {
  if ("id" in spec) return { ...spec, kind: "operation" };
  return { ...spec, kind: "operation", legacy: true, id: spec.name, name: spec.words, what: spec.words, feature: spec.feature ?? spec.name,
    agent: spec.who === "person" ? "never" : "may", says: (_: unknown, language: keyof Words) => spec.words[language] } as Operation;
}

export interface Changed<C = any> {
  readonly id: string;
  readonly made: boolean;
  readonly set: Partial<Values<C>> & Readonly<Record<string, unknown>>;
}
export interface Fact<C extends Collection<any> = Collection<any>> {
  readonly of: C;
  readonly when: (change: Changed<C>) => boolean;
  readonly feature?: Feature;
}
export const fact = <C extends Collection<any>>(of: C, when: (change: Changed<C>) => boolean): Fact<C> => ({ of, when });
export interface Happened<C = any> extends Changed<C> {
  readonly act: Act;
  was(path: string): Promise<unknown>;
}
export interface Follow<C extends Collection<any> = Collection<any>> {
  readonly fact: Fact<C>;
  readonly from: "here" | "everywhere";
  readonly past?: true;
  readonly feature?: Feature;
}

export interface Signal<T = any> { readonly name: string; readonly carries?: (value: T) => void }
export const signal = <T>(name: string): Signal<T> => ({ name });
export interface Point<T = any> { readonly name: string; readonly takes?: (item: T) => void }
export const point = <T>(name: string): Point<T> => ({ name });
export interface Service<T = any> { readonly name: string; readonly offers?: (it: T) => void }
export const service = <T>(name: string): Service<T> => ({ name });
export interface Gift<T = any> { readonly to: Point<T>; readonly id: string; readonly item: T; readonly feature?: Feature }
export const gift = <T>(to: Point<T>, id: string, item: T, feature?: Feature): Gift<T> => ({ to, id, item, ...(feature ? { feature } : {}) });

export interface View { readonly words: Words; readonly icon: string; readonly place: "main" | "side" | "dialog" | "settings" }
export const views = point<View>("views");
export interface Setting<T = any> { readonly words: Words; readonly type: Type<T>; readonly normal: T; readonly feature?: Feature }

export interface Contract {
  readonly id: string;
  readonly words: Words;
  readonly fixed?: true;
  readonly guards?: true;
  readonly needs?: readonly Contract[];
  readonly reads?: readonly Collection<any>[];
  readonly collections?: readonly Collection<any>[];
  readonly operations?: Readonly<Record<string, Operation>>;
  readonly follows?: Readonly<Record<string, Follow<any>>>;
  readonly settings?: Readonly<Record<string, Setting>>;
  readonly gives?: readonly Gift[];
  readonly skill?: string;
}
export const contract = <const C extends Contract>(spec: C): C => spec;

export interface Code { readonly default: (context: Context) => Handlers | Promise<Handlers> }
export interface Module { readonly of: Contract; load(): Promise<Code> }

export interface Entry { readonly id: string; readonly kind: "operation" | "collection" | "follow" | "setting" | "gift"; readonly feature?: Feature; readonly input?: Json; readonly words?: Words }
export function entries(of: Contract): Entry[] {
  const owned = (entry: Entry, feature?: Feature): Entry => feature ? { ...entry, feature } : entry;
  return [
    ...(of.collections ?? []).map(one => owned({ id: `collection:${one.name}`, kind: "collection" }, one.feature)),
    ...Object.values(of.operations ?? {}).map(one => owned({ id: one.id, kind: "operation", input: one.input.json, words: one.name }, one.feature)),
    ...Object.entries(of.follows ?? {}).map(([name, one]) => owned({ id: `follow:${of.id}.${name}`, kind: "follow" }, one.feature)),
    ...Object.entries(of.settings ?? {}).map(([name, one]) => owned({ id: `setting:${of.id}.${name}`, kind: "setting", words: one.words }, one.feature)),
    ...(of.gives ?? []).map(one => owned({ id: `${one.to.name}:${one.id}`, kind: "gift" }, one.feature)),
  ];
}
