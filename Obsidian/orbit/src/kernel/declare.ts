import type { Act, ActId, By, Change } from "./store/act.ts";
import type { Context, Handlers } from "./orbit.ts";
import { type Fields, type Json, type Shape, type Type, type Words } from "./store/schema.ts";

export type Feature = `${string}.${string}`;
export interface Stamp { readonly act: ActId; readonly n: number; readonly at: string; readonly by: By; readonly device: string }

export interface Collection<F extends Fields = Fields> {
  readonly name: string;
  readonly version: number;
  readonly fields: F;
  readonly feature?: Feature;
  readonly upgrade?: (change: Change, from: number) => Change;
}
export type Values<C> = C extends Collection<infer F> ? Shape<F> : never;
export type Rec<C> = Readonly<Values<C>> & { readonly id: string; readonly made: Stamp; readonly last: Stamp };
export const collection = <const F extends Fields>(name: string, fields: F, more: Partial<Pick<Collection, "version" | "feature" | "upgrade">> = {}): Collection<F> =>
  ({ name, fields, version: 1, ...more });

export interface Operation<I = any, O = any, P = any> {
  readonly name: string;
  readonly words: Words;
  readonly does: "read" | "write" | "reach";
  readonly who?: "person";
  readonly input: Type<I>;
  readonly output?: Type<O>;
  readonly progress?: Type<P>;
  readonly with?: readonly Operation[];
  readonly feature?: Feature;
}
export const operation = <I, O = void, P = never>(spec: Operation<I, O, P>): Operation<I, O, P> => spec;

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
    ...Object.values(of.operations ?? {}).map(one => owned({ id: one.name, kind: "operation", input: one.input.json, words: one.words }, one.feature)),
    ...Object.entries(of.follows ?? {}).map(([name, one]) => owned({ id: `follow:${of.id}.${name}`, kind: "follow" }, one.feature)),
    ...Object.entries(of.settings ?? {}).map(([name, one]) => owned({ id: `setting:${of.id}.${name}`, kind: "setting", words: one.words }, one.feature)),
    ...(of.gives ?? []).map(one => owned({ id: `${one.to.name}:${one.id}`, kind: "gift" }, one.feature)),
  ];
}
