import type { Act, ActId, By } from "./store/act.ts";
import type { Context, Handlers, Speaker, Stay } from "./orbit.ts";
import type { AnyCollection, Collection, FieldOf, KeyOf, Look, Patch, Rec, Revision, Values } from "./store/record.ts";
export { collection } from "./store/record.ts";
export type { Collection, Rec, Values } from "./store/record.ts";
import { checked, Refusal, type Json, type Type, type Words } from "./store/schema.ts";
import { freeze } from "./store/table.ts";

export type Feature = `${string}.${string}`;
export interface Stamp {
  readonly act: ActId; readonly n: number; readonly at?: string; readonly by?: By; readonly device: string | null;
  readonly old?: { readonly from: string; readonly bound?: string; readonly edition?: "team" | "personal"; readonly place: string; readonly broughtBy?: By };
}

export interface Property<T = any> {
  readonly kind: "property";
  readonly id: string;
  readonly feature: Feature;
  readonly name: Words;
  readonly type: Type<T>;
  readonly what?: Words;
  readonly when?: When;
  readonly replaces?: readonly string[];
}
export type AnyProperty = Property<any>;
export function property<T, const M extends Meta>(spec: Omit<Property<T>, "kind" | "type"> & { readonly type: Type<T> } & M): Property<T> & M {
  return { ...spec, kind: "property" } as Property<T> & M;
}

export interface Writes<P extends "space" | "device" = "space" | "device"> {
  readonly in: string; readonly place?: P; readonly create?: true; readonly delete?: true; readonly fields?: readonly string[]; readonly only?: Readonly<Record<string, readonly Json[]>>;
  readonly takes?: Readonly<Record<string, readonly Json[]>>;
}
export function writes<C extends AnyCollection>(of: C, what: {
  readonly create?: true; readonly delete?: true; readonly fields?: readonly FieldOf<C>[];
  readonly only?: { readonly [F in FieldOf<C>]?: readonly Extract<Values<C>[F & keyof Values<C>], Json>[] };
  readonly takes?: { readonly [F in FieldOf<C>]?: readonly Extract<Values<C>[F & keyof Values<C>], Json>[] };
}): Writes<C extends Collection<any, any, any, infer P> ? P : "space" | "device"> {
  return { in: of.id, ...(of.place ? { place: of.place } : {}), ...what } as Writes<C extends Collection<any, any, any, infer P> ? P : "space" | "device">;
}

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
  readonly shown?: true;
  readonly refuses?: Readonly<Record<string, Words>>;
  readonly uses?: readonly Service[];
  readonly when?: When;
  readonly replaces?: readonly string[];
  readonly example?: { readonly input: I; readonly output?: O };
}
type ActionSays<I> = (input: I, language: keyof Words, nameOf: (key: string) => string) => string;
interface Action<I> { readonly says: ActionSays<I>; readonly inNotes?: boolean; readonly imports?: true }
export type ReadSpec<I, O, P> = Base<I, O, P> & { readonly does: "read"; readonly properties?: never };
export type WriteSpec<I, O, P> = Base<I, O, P> & Action<I> & { readonly does: "write"; readonly writes: readonly Writes[]; readonly silent?: never; readonly properties?: never };
export type SilentWriteSpec<I, O, P> = Base<I, O, P> & {
  readonly does: "write"; readonly silent?: true; readonly writes: readonly [Writes<"device">, ...Writes<"device">[]]; readonly says?: ActionSays<I>; readonly inNotes?: never; readonly properties?: never;
};
export type ReachSpec<I, O, P> = Base<I, O, P> & Action<I> & { readonly does: "reach"; readonly properties?: readonly AnyProperty[]; readonly resumes?: true };
export type Spec<I, O, P> = ReadSpec<I, O, P> | WriteSpec<I, O, P> | SilentWriteSpec<I, O, P> | ReachSpec<I, O, P>;
type Token = { readonly kind: "operation" };
export type Operation<I = any, O = any, P = any> = Spec<I, O, P> & Token;
export type AnyOperation = Operation;
export type When = { readonly workspace?: "solo" | "team"; readonly device?: "computer" | "phone"; readonly carrier?: "git" | "obsidian-sync"; readonly role?: "maintainer"; readonly module?: { readonly id: string }; readonly alone?: { readonly id: string } };
const empty = checked<void>({ type: "null" }, value => {
  if (value != null) throw new Refusal("invalid", "this operation has no output");
});
type Out<O> = { readonly output?: Type<O> };
type Declaration<S> = S extends Spec<any, any, any> ? Omit<S, "output"> & Out<any> : never;
type Legacy<I, O, P> = Pick<Base<I, O, P>, "input" | "progress" | "with"> & Out<O> & {
  name: string; words: Words; who?: "person"; does: "read" | "write" | "reach"; feature?: Feature; writes?: readonly Writes[];
};
export function operation<I, O = void, P = never, const M extends Meta = Meta>(spec: Omit<ReadSpec<I, O, P>, "output"> & Out<O> & M): ReadSpec<I, O, P> & M & Token;
export function operation<I, O = void, P = never, const M extends Meta = Meta>(spec: Omit<WriteSpec<I, O, P>, "output"> & Out<O> & M): WriteSpec<I, O, P> & M & Token;
export function operation<I, O = void, P = never, const M extends Meta = Meta>(spec: Omit<SilentWriteSpec<I, O, P>, "output"> & Out<O> & M): SilentWriteSpec<I, O, P> & M & Token;
export function operation<I, O = void, P = never, const M extends Meta = Meta>(spec: Omit<ReachSpec<I, O, P>, "output"> & Out<O> & M): ReachSpec<I, O, P> & M & Token;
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
export type Happened<C = any> = Changed<C> & Pick<Act, "by" | "at" | "device" | "n"> & {
  readonly act: Act; readonly record: KeyOf<C>; readonly operation: string; readonly via: string;
  readonly here: boolean; readonly private: boolean; readonly undoes?: ActId; readonly key: string;
  was(path: string): Promise<unknown>;
  asOf(): Promise<Rec<C> | undefined>;
  now(): Rec<C> | undefined;
};
export type Follow<C extends AnyCollection = AnyCollection> = { readonly past?: true; readonly feature?: Feature } & (
  | { readonly fact: Fact<C>; readonly from: "here" | "everywhere" }
  | { readonly event: Event<C>; readonly runs: "once" | "everywhere"; readonly feature: Feature }
);
export interface Signal<T = unknown> {
  readonly kind: "signal"; readonly id: string; readonly feature?: Feature; readonly name?: Words; readonly replaces?: readonly string[]; readonly carries?: (value: T) => void;
}
export interface DeclaredSignal<T = unknown> extends Signal<T> { readonly feature: Feature; readonly name: Words }
export function signal<T>(spec: { readonly id: string; readonly feature: Feature; readonly name: Words; readonly replaces?: readonly string[] }): DeclaredSignal<T>;
export function signal<T>(id: string): Signal<T>;
export function signal<T>(spec: string | { readonly id: string; readonly feature: Feature; readonly name: Words; readonly replaces?: readonly string[] }): Signal<T> {
  return typeof spec === "string" ? { kind: "signal", id: spec } : { ...spec, kind: "signal" };
}
interface Meta { readonly id: string; readonly feature: Feature }
export interface Point<Data = any, Code = any, K extends string = string> extends Meta {
  readonly kind: "contribution"; readonly name?: Words; readonly eager?: true; readonly gives?: K; readonly data?: Data; readonly code?: Code;
}
export function point<T>(id: string): Point<T, never> & { legacy: true };
export function point<Data, Code = never, const K extends string = string>(spec: Meta & { readonly name?: Words; readonly eager?: true; readonly gives?: K }): Point<Data, Code, K>;
export function point(spec: string | (Meta & { readonly name?: Words; readonly eager?: true; readonly gives?: string })): Point {
  return { kind: "contribution", ...(typeof spec === "string" ? { id: spec, feature: spec as Feature, legacy: true } : spec) };
}
export interface Service<T = any> { readonly kind: "service"; readonly id: string; readonly missing: Words; readonly only?: readonly string[] | "named"; readonly now?: readonly string[]; readonly holds?: T }
export const service = <T>(id: string, missing: Words = { en: id, zh: id }, only?: readonly string[] | "named", now?: readonly (keyof T & string)[]): Service<T> =>
  freeze({ kind: "service", id, missing: { ...missing }, ...(only && { only: typeof only === "string" ? only : [...only] }), ...(now && { now: [...now] }) });
export interface Gift<T = any> { readonly to: Point<T>; readonly id: string; readonly item: T; readonly feature?: Feature }
export const gift = <T>(to: Point, id: string, item: T, feature?: Feature): Gift<T> => ({ to, id, item, ...(feature ? { feature } : {}) });
export interface Given<Code = any, K extends string = string> extends Meta {
  readonly kind: K; readonly to: Point<any, Code, any>; readonly data: unknown; readonly order?: number; readonly when?: When; readonly replaces?: readonly string[];
}
export function give<Data, Code, K extends string = string, const M extends Meta = Meta>(
  to: Point<Data, Code, K>,
  spec: M & { readonly data: Data; readonly order?: number; readonly when?: When; readonly replaces?: readonly string[]; readonly kind?: never },
): Given<Code, K> & M {
  return { ...spec, kind: (to.gives ?? to.id) as K, to } as Given<Code, K> & M;
}

declare const personal: unique symbol;
export interface Gesture { readonly [personal]: true }
/** One press that a person really made in a note. `by` speaks as a note: it can start nothing without this press, and only what is opened to notes. */
export interface NotePress { readonly by: Speaker; readonly press: Gesture }
/** Where a block stands in its note. `path` follows the note when it is moved. `around`: the whole text of the note and the lines of the block, counted from 0; null where the text drawn is no note. `pressed` gives nothing without a person's own event, so a block that is only drawn, scrolled to or updated has no voice. */
export interface NotePlace { readonly path: string; around(): { readonly text: string; readonly from: number; readonly to: number } | null; archived(): boolean; pressed(event: unknown): NotePress | undefined }
export interface Screen {
  readonly stands?: NotePlace;
  readonly el: HTMLElement; readonly signal: AbortSignal; readonly input: unknown;
  title(words: string): void; close(): void; pressed(event: unknown): Gesture | undefined; readonly look?: unknown; keep?(look: Json): void;
  /** A dialog in which a new thing gets its name draws its title itself; null gives the title back. */
  heading?(draw: (() => unknown) | null): void;
}
export type Draw = (screen: Screen, stay: Stay) => void | Promise<void>;
export type Fence = (text: string, screen: Screen, stay: Stay) => void | Promise<void>;
interface Surface extends Meta { readonly name: Words; readonly icon: string; readonly when?: When; readonly replaces?: readonly string[] }
export interface ViewData extends Surface {
  readonly place: "main" | "side" | "left";
  readonly localInput?: true;
  readonly instead?: { readonly type: string; readonly when: Setting<boolean> };
  readonly rank?: number; readonly input?: Type<unknown>; readonly type?: string;
  /** While Orbit starts, its last picture may stand here. Only for a view that shows nothing but what lies in this vault on this device. */
  readonly picture?: true;
}
export interface DialogData extends Surface { readonly size: "small" | "medium" | "large"; readonly input?: Type<unknown>; readonly main?: AnyOperation }
export interface PageData extends Surface { readonly at?: string; readonly order?: number; readonly first?: number; readonly words?: readonly Words[] }
export type Press = { readonly input?: Json; readonly name?: Words; readonly icon?: string } & ({ readonly by: AnyOperation; readonly expect?: Revision | readonly Revision[] } | { readonly opens: Given });
/** What a window with this choice looks like: colors by their names in Obsidian. `now` is the window as it stands. */
export type Sample = "now" | Readonly<Record<`--${string}`, string>>;
export type LineWord =
  | { readonly words: Words; readonly act?: Press }
  | {
      readonly now: string; readonly name: Words;
      /** Marked beforehand on the first page, and done by the button that ends it. Until then nothing has changed. */
      readonly offer?: string;
      readonly choose: readonly { readonly id: string; readonly words: Words; readonly caption: Words; readonly act: Press; readonly sample?: Sample }[];
    };
export type Line =
  | { readonly kind: "says"; readonly id: string; readonly says: Words; readonly places: Readonly<Record<string, LineWord>> }
  | { readonly kind: "item"; readonly id: string; readonly icon?: string; readonly name: Words; readonly beside?: Words; readonly waits?: true; readonly opens?: Press; readonly acts?: readonly Press[] }
  | { readonly kind: "todo"; readonly id: string; readonly says: Words; readonly act?: Press; readonly or?: readonly Press[] }
  | { readonly kind: "act"; readonly id: string; readonly act: Press };
export type Lines = (stay: Stay, show: (lines: readonly Line[]) => void) => (() => void) | void;
export interface StatusData extends Surface { readonly opens?: Given }
export interface FenceData extends Surface { readonly fence: string }
export interface Way {
  readonly id?: string; readonly kind: "command" | "menu" | "ribbon" | "link" | "button"; readonly invokes: Operation; readonly input?: Json;
  readonly at?: string; readonly group?: "open" | "change" | "copy" | "danger"; readonly order?: number; readonly icon?: string;
  readonly name?: Words; readonly when?: When; readonly replaces?: readonly string[];
  /** `note`: offered only while a note is open; its operation gets the note as `path` if it takes one. `link`: only while the cursor is in a line of the note that is one link; it gets `path` and `line`, from 1. */
  readonly needs?: "note" | "link";
  readonly readOld?: (params: Readonly<Record<string, string>>, workspace: "solo" | "team") => Readonly<Record<string, string>> | null;
  /** In the menu of a file or of several: offered only if one of them is such a thing. */
  readonly only?: readonly ("note" | "folder" | "other")[];
  /** The hotkey that a command begins with, such as `Mod+Shift+M`. One that the person has set, for it or for what it replaces, counts instead. */
  readonly hotkey?: string;
  /** Asked synchronously when a menu opens or a command runs; never cached, and says only whether the line is shown. */
  readonly fits?: (about: Json | undefined, look: Look) => boolean;
}
const surface = <Data, Code = Draw, const K extends string = string>(id: string, gives: K) => point<Data, Code, K>({ id, feature: `ui.${id}`, gives });
export const views = surface<ViewData, Draw, "view">("views", "view");
export const dialogs = surface<DialogData, Draw, "dialog">("dialogs", "dialog");
export const settingsParts = surface<PageData, Lines, "settings">("settings", "settings");
export const statusItems = surface<StatusData, (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => void, "status">("status", "status");
export const fences = surface<FenceData, Fence, "fence">("fences", "fence");
export const ways = point<Way, never, Way["kind"]>({ id: "ways", feature: "ui.ways" });
const draw = <D extends Surface, Code, K extends string>(to: Point<D, Code, K>) => <const M extends D>(spec: M): Given<Code, K> & M => give(to, { ...spec, data: spec });
export const view = draw(views), dialog = draw(dialogs), settingsPart = draw(settingsParts), fence = draw(fences);
type CommandSame = Omit<Way, "id" | "kind" | "invokes" | "at" | "group" | "name"> & { readonly id?: never; readonly name?: never; readonly at?: never; readonly group?: never };
type CommandOwn = Omit<Way, "id" | "kind" | "invokes" | "at" | "group" | "name" | "input"> & { readonly id: string; readonly input: Json; readonly name: Words; readonly at?: never; readonly group?: never };
type WayMore = Omit<Way, "kind" | "invokes">;
type WayId<O extends Operation, M> = M extends { readonly id: infer Id extends string } ? Id : O["id"];
export function command<const O extends Operation>(invokes: O, more?: CommandSame): Given<never, "command"> & { readonly id: O["id"]; readonly feature: O["feature"]; readonly name?: never; readonly data: Way & { readonly kind: "command"; readonly invokes: O } };
export function command<const O extends Operation, const M extends CommandOwn>(invokes: O, more: M): Given<never, "command"> & { readonly id: M["id"]; readonly feature: O["feature"]; readonly name: Words; readonly data: Way & { readonly kind: "command"; readonly invokes: O } };
export function command<const O extends Operation>(invokes: O, more?: CommandSame | CommandOwn): Given<never, "command"> & { readonly id: string; readonly feature: O["feature"]; readonly name?: Words; readonly data: Way & { readonly kind: "command"; readonly invokes: O } } {
  const id = more?.id ?? invokes.id;
  const { order, when, replaces } = more ?? {};
  const name = more?.id ? more.name : undefined;
  const data = { kind: "command" as const, invokes, ...more } as Way & { readonly kind: "command"; readonly invokes: O };
  return {
    kind: "command", id, feature: invokes.feature, to: ways, data,
    ...(name !== undefined ? { name } : {}), ...(order !== undefined ? { order } : {}), ...(when !== undefined ? { when } : {}), ...(replaces !== undefined ? { replaces } : {}),
  };
}
export function way<const K extends Exclude<Way["kind"], "command">, const O extends Operation, const M extends WayMore = {}>(
  kind: K, invokes: O, more?: M,
): Given<never, K> & { readonly id: WayId<O, M>; readonly feature: O["feature"]; readonly name?: Words; readonly data: Way & { readonly kind: K; readonly invokes: O } } {
  if (kind === "link" && invokes.does !== "read") throw new Error("A link can only open a read operation");
  const id = (more?.id ?? invokes.id) as WayId<O, M>;
  const { order, when, replaces, name } = more ?? {};
  const data = { kind, invokes, ...more } as Way & { readonly kind: K; readonly invokes: O };
  return {
    kind, id, feature: invokes.feature, to: ways, data,
    ...(name !== undefined ? { name } : {}), ...(order !== undefined ? { order } : {}), ...(when !== undefined ? { when } : {}), ...(replaces !== undefined ? { replaces } : {}),
  };
}

export interface Pane {
  readonly state: { readonly doc: { toString(): string } };
  readonly composing: boolean;
  dispatch(spec: { readonly changes?: unknown; readonly effects?: unknown; readonly annotations?: unknown; readonly userEvent?: string }): void;
}
export interface PageNow { readonly raw: string; readonly panes: readonly Pane[] }
export type RequestVia = "window" | "note" | "agent";
export type Origin =
  | { readonly is: "typed" }
  | { readonly is: "orbit"; readonly by: By; readonly module: string; readonly via?: RequestVia }
  | { readonly is: "carrier" }
  | { readonly is: "other" };

export interface PageWork<T> { readonly write: string | null; check?(): void; then(saved: boolean): T }
export interface Pages {
  turn<T>(path: string, origin: Origin, work: (now: PageNow) => PageWork<T>, signal: AbortSignal): Promise<T | null>;
  panes(path: string): readonly Pane[];
}
export interface NetMove {
  readonly from: string;
  readonly to: string;
  readonly folder: boolean;
  readonly origin: Origin;
}

export interface FileChange {
  readonly files: readonly { readonly path: string; readonly is: "created" | "changed" | "deleted"; readonly origin: Origin }[];
  readonly moved: readonly NetMove[];
}

export interface FileInfo {
  readonly path: string;
  readonly bytes: number;
  readonly changed: number;
  readonly created?: number;
  readonly folder: boolean;
}

export interface Files {
  all(): Iterable<FileInfo>;
  get(path: string): FileInfo | undefined;
  read(path: string): Promise<string>;
  bytes(path: string): Promise<Uint8Array>;
  write(path: string, seen: string | null, text: string): Promise<boolean>;
  move(from: string, to: string, options?: { readonly links: "stay"; readonly evidence?: string }): Promise<boolean>;
  trashDestination?(): "vault" | "system" | "gone" | undefined;
  trash(path: string, review?: {
    readonly evidence: string;
    readonly copy: string | null;
    readonly goes: "vault" | "system" | "gone" | "unknown";
  }): Promise<void>;
}

export const files: Service<Files> = service<Files>("files", {
  en: "Vault files are not available on this device.",
  zh: "这台设备无法访问仓库文件。",
});

export const filesChanged: Signal<FileChange> = signal<FileChange>("host.filesChanged");

export const pages = service<Pages>("host.pages", { en: "Notes cannot be read or written here.", zh: "当前无法读写笔记。" }, ["docmodel"]) as Service<Pages> & { readonly only: readonly ["docmodel"] };

interface Option<T = any> { readonly words: Words; readonly type: Type<T>; readonly normal: T; readonly feature?: Feature; readonly agent?: "may" | "asks" }
export type Says<T> =
  0 extends 1 & T ? Readonly<Record<string, Words | undefined>>
  : [T] extends [boolean] ? { readonly on: Words; readonly off: Words }
  : [T] extends [string] ? (string extends T ? { readonly some: Words; readonly none?: Words } : { readonly [Option in T]: Words })
  : [T] extends [string | null] ? { readonly some: Words; readonly none: Words; readonly undecided: Words }
  : [T] extends [number] ? { readonly some: Words; readonly none?: Words }
  : { readonly none: Words; readonly one: Words; readonly some: Words };
export interface Setting<T = any> extends Meta {
  readonly at?: `${string}/${string}`; readonly order?: number; readonly says?: Says<T>; readonly short?: Words; readonly first?: number;
  readonly kind: "setting"; readonly name: Words; readonly what: Words; readonly type: Type<T>; readonly normal: T;
  readonly locks?: readonly T[];
  readonly for: "team" | "person" | "device"; readonly private?: true; readonly level: "main" | "advanced"; readonly words?: readonly Words[];
  readonly when?: When; readonly restarts?: true; readonly replaces?: readonly { readonly key: string; readonly read?: (old: Json) => T | undefined }[];
  readonly agent?: "may" | "asks";
}
export const setting = <T, const M extends Meta = Meta>(spec: Omit<Setting<T>, "kind" | "normal" | "type" | "locks"> & { type: Type<T>; normal: NoInfer<T>; locks?: readonly NoInfer<T>[] } & M): Setting<T> & M => ({ ...spec, kind: "setting" });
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
  readonly guards?: true | "shared";
  readonly alarms?: true;
  readonly needs?: readonly Contract[];
  readonly uses?: readonly Service[];
  readonly reads?: readonly AnyCollection[];
  readonly collections?: readonly AnyCollection[];
  readonly operations?: Readonly<Record<string, Operation>>;
  readonly events?: readonly Event<any>[];
  readonly signals?: readonly DeclaredSignal<any>[];
  readonly follows?: Readonly<Record<string, Follow<any>>>;
  readonly settings?: Readonly<Record<string, Option>> | readonly Setting[];
  readonly properties?: readonly AnyProperty[];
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
    ...(of.collections ?? []).map(one => owned({ id: `collection:${one.id}`, kind: "collection" }, one.feature)),
    ...Object.values(of.operations ?? {}).map(one => owned({ id: one.id, kind: "operation", input: one.input.json, words: one.name }, one.feature)),
    ...Object.entries(of.follows ?? {}).map(([name, one]) => owned({ id: `follow:${of.id}.${name}`, kind: "follow" }, one.feature)),
    ...options(of).map(([name, one]) => owned({ id: "kind" in one ? name : `setting:${of.id}.${name}`, kind: "setting", words: "kind" in one ? one.name : one.words }, one.feature)),
    ...(of.gives ?? []).map(one => owned({ id: `${one.to.id}:${one.id}`, kind: "gift" }, one.feature)),
  ];
}
