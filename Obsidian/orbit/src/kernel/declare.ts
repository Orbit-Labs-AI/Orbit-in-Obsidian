import type { Act, ActId, By } from "./store/act.ts";
import type { Context, Handlers, Speaker, Stay } from "./orbit.ts";
import type { AnyCollection, Collection, FieldOf, KeyOf, Patch, Rec, Values } from "./store/record.ts";
export { collection } from "./store/record.ts";
export type { Collection, Rec, Values } from "./store/record.ts";
import { checked, Refusal, type Json, type Type, type Words } from "./store/schema.ts";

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
  readonly output: Type<O>;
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
export type When = { readonly workspace?: "solo" | "team"; readonly device?: "computer" | "phone"; readonly carrier?: "git" | "obsidian-sync"; readonly role?: "maintainer"; readonly module?: { readonly id: string } };
const empty = checked<void>({ type: "null" }, value => {
  if (value != null) throw new Refusal("invalid", "this operation has no output");
});
type Out<O> = { readonly output?: Type<O> };
type Declaration<S> = S extends Spec<any, any, any> ? Omit<S, "output"> & Out<any> : never;
type Legacy<I, O, P> = Pick<Base<I, O, P>, "input" | "progress" | "with"> & Out<O> & {
  name: string; words: Words; who?: "person"; does: "read" | "write" | "reach"; feature?: Feature; writes?: readonly Writes[];
};
export function operation<I, O = void, P = never>(spec: Omit<ReadSpec<I, O, P>, "output"> & Out<O>): ReadSpec<I, O, P> & Token;
export function operation<I, O = void, P = never>(spec: Omit<WriteSpec<I, O, P>, "output"> & Out<O>): WriteSpec<I, O, P> & Token;
export function operation<I, O = void, P = never>(spec: Omit<ReachSpec<I, O, P>, "output"> & Out<O>): ReachSpec<I, O, P> & Token;
export function operation<I, O = void, P = never>(spec: Legacy<I, O, P>): Operation<I, O, P> & { readonly legacy: true };
export function operation(spec: Declaration<Spec<any, any, any>> | Legacy<any, any, any>): Operation {
  if ("id" in spec) return { ...spec, output: spec.output ?? empty, kind: "operation" };
  return { ...spec, output: spec.output ?? empty, kind: "operation", legacy: true, id: spec.name, name: spec.words, what: spec.words, feature: spec.feature ?? spec.name,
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
export interface Event<C extends AnyCollection = AnyCollection> {
  readonly kind: "event"; readonly id: string; readonly feature: Feature; readonly name: Words; readonly of: C;
  readonly is: "created" | "changed" | "deleted" | "restored";
  readonly fields?: readonly FieldOf<C>[];
  readonly to?: { readonly [F in FieldOf<C>]?: readonly Extract<Values<C>[F & keyof Values<C>], Json>[] };
  readonly replaces?: readonly string[];
}
export const event = <C extends AnyCollection>(spec: Omit<Event<C>, "kind">): Event<C> => ({ ...spec, kind: "event" });
export type Happened<C = any> = Changed<C> & Omit<Stamp, "act"> & {
  readonly act: Act; readonly record: KeyOf<C>; readonly operation: string; readonly via: string;
  readonly here: boolean; readonly undoes?: ActId; readonly key: string;
  was(path: string): Promise<unknown>;
  now(): Rec<C> | undefined;
};
export type Follow<C extends AnyCollection = AnyCollection> = { readonly past?: true; readonly feature?: Feature } & (
  | { readonly fact: Fact<C>; readonly from: "here" | "everywhere" }
  | { readonly event: Event<C>; readonly runs: "once" | "everywhere"; readonly feature: Feature }
);
export interface Signal<T = unknown> { readonly kind: "signal"; readonly id: string; readonly carries?: (value: T) => void }
export const signal = <T>(id: string): Signal<T> => ({ kind: "signal", id });
interface Meta { readonly id: string; readonly feature: Feature }
export interface Point<Data = any, Code = any> extends Meta { readonly kind: "contribution"; readonly name?: Words; readonly data?: Data; readonly code?: Code }
export function point<T>(id: string): Point<T, never> & { legacy: true };
export function point<Data, Code = never>(spec: Meta & { name?: Words }): Point<Data, Code>;
export function point(spec: string | Meta): Point { return { kind: "contribution", ...(typeof spec === "string" ? { id: spec, feature: spec as Feature, legacy: true } : spec) }; }
export interface Service<T = any> { readonly kind: "service"; readonly id: string; readonly missing: Words; readonly only?: readonly string[]; readonly holds?: T }
export const service = <T>(id: string, missing: Words = { en: id, zh: id }, only?: readonly string[]): Service<T> => ({ kind: "service", id, missing, ...(only && { only }) });
export interface Gift<T = any> { readonly to: Point<T>; readonly id: string; readonly item: T; readonly feature?: Feature }
export const gift = <T>(to: Point, id: string, item: T, feature?: Feature): Gift<T> => ({ to, id, item, ...(feature ? { feature } : {}) });
export interface Given<Code = any> extends Meta { readonly kind: string; readonly to: Point<any, Code>; readonly data: unknown; readonly when?: When; readonly replaces?: readonly string[] }
export function give<Data, Code, const M extends Meta>(to: Point<Data, Code>, spec: M & { data: Data; when?: When }): Given<Code> & M {
  return { ...spec, kind: to.id, to };
}

declare const personal: unique symbol;
export interface Gesture { readonly [personal]: true }
export interface Screen {
  readonly el: HTMLElement; readonly signal: AbortSignal; readonly input: unknown;
  title(words: string): void; close(): void; pressed(event: unknown): Gesture | undefined;
}
export type Draw = (screen: Screen, stay: Stay) => void | Promise<void>;
interface Surface extends Meta { readonly name: Words; readonly icon: string; readonly when?: When; readonly replaces?: readonly string[] }
export interface ViewData extends Surface { readonly place: "main" | "side"; readonly input?: Type<unknown>; readonly type?: string }
export interface DialogData extends Surface { readonly size: "small" | "medium" | "large"; readonly input?: Type<unknown>; readonly main?: AnyOperation }
export interface PageData extends Surface { readonly order?: number }
export interface Way {
  readonly kind: "command" | "menu" | "ribbon" | "link" | "button"; readonly invokes: Operation; readonly input?: Json;
  readonly at?: string; readonly group?: "open" | "change" | "copy" | "danger"; readonly order?: number; readonly icon?: string;
  readonly name?: Words; readonly when?: When; readonly replaces?: readonly string[];
}
const surface = <Data, Code = Draw>(id: string) => point<Data, Code>({ id, feature: `ui.${id}` });
export const views = surface<ViewData>("views"), dialogs = surface<DialogData>("dialogs"), settingsParts = surface<PageData>("settings");
export const ways = surface<Way, never>("ways");
const draw = <D extends Surface>(to: Point<D, Draw>) => <const M extends D>(spec: M): Given<Draw> & M => give(to, { ...spec, data: spec });
export const view = draw(views), dialog = draw(dialogs), settingsPart = draw(settingsParts);
export const way = <O extends Operation>(kind: Way["kind"], invokes: O, more?: Omit<Way, "kind" | "invokes">) =>
  give(ways, { id: invokes.id, feature: invokes.feature, data: { kind, invokes, ...more } });
export const command = <O extends Operation>(invokes: O, more?: Omit<Way, "kind" | "invokes" | "at" | "group">) => way("command", invokes, more);

interface Option<T = any> { readonly words: Words; readonly type: Type<T>; readonly normal: T; readonly feature?: Feature }
export interface Setting<T = any> extends Meta {
  readonly kind: "setting"; readonly name: Words; readonly what: Words; readonly type: Type<T>; readonly normal: T;
  readonly for: "team" | "person" | "device"; readonly level: "main" | "advanced"; readonly words?: readonly Words[];
  readonly when?: When; readonly restarts?: true; readonly replaces?: readonly { readonly key: string; readonly read?: (old: Json) => T | undefined }[];
}
export const setting = <T>(spec: Omit<Setting<T>, "kind" | "normal"> & { normal: NoInfer<T> }): Setting<T> => ({ ...spec, kind: "setting" });
export function options(of: Contract): [string, Option | Setting][] {
  const values = of.settings ?? {};
  return Array.isArray(values) ? values.map(one => [one.id, one]) : Object.entries(values);
}
export interface Contract {
  readonly id: string;
  readonly words?: Words;
  readonly name?: Words;
  readonly what?: Words;
  readonly when?: When;
  readonly fixed?: true;
  readonly guards?: true;
  readonly needs?: readonly Contract[];
  readonly reads?: readonly AnyCollection[];
  readonly collections?: readonly AnyCollection[];
  readonly operations?: Readonly<Record<string, Operation>>;
  readonly events?: readonly Event<any>[];
  readonly follows?: Readonly<Record<string, Follow<any>>>;
  readonly settings?: Readonly<Record<string, Option>> | readonly Setting[];
  readonly points?: readonly Point[];
  readonly gives?: readonly (Gift | Given)[];
  readonly labels?: Readonly<Record<string, Words>>;
  readonly skill?: string | Words;
}
export const contract = <const C extends Contract>(spec: C): C => spec;
export interface Code { readonly default: (context: Context, caller: Speaker) => Handlers | Promise<Handlers> }
export interface Module { readonly of: Contract; load(): Promise<Code> }

export interface Entry { readonly id: string; readonly kind: "operation" | "collection" | "follow" | "setting" | "gift"; readonly feature?: Feature; readonly input?: Json; readonly words?: Words }
export function entries(of: Contract): Entry[] {
  const owned = (entry: Entry, feature?: Feature): Entry => feature ? { ...entry, feature } : entry;
  return [
    ...(of.collections ?? []).map(one => owned({ id: `collection:${one.name}`, kind: "collection" }, one.feature)),
    ...Object.values(of.operations ?? {}).map(one => owned({ id: one.id, kind: "operation", input: one.input.json, words: one.name }, one.feature)),
    ...Object.entries(of.follows ?? {}).map(([name, one]) => owned({ id: `follow:${of.id}.${name}`, kind: "follow" }, one.feature)),
    ...options(of).map(([name, one]) => owned({ id: "kind" in one ? name : `setting:${of.id}.${name}`, kind: "setting", words: "kind" in one ? one.name : one.words }, one.feature)),
    ...(of.gives ?? []).map(one => owned({ id: `${one.to.id}:${one.id}`, kind: "gift" }, one.feature)),
  ];
}
