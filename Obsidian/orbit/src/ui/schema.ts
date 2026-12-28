import type { Signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import type { Words } from "./words.ts";

declare const held: unique symbol;
declare const may: unique symbol;

/** JSON Schema as plain data that remembers its TypeScript type. */
export type Schema<T = unknown> = Readonly<Record<string, unknown>> & { readonly [held]?: T };
export type Infer<S> = S extends { readonly [held]?: infer T } ? T : never;
export type Optional<T> = Schema<T> & { readonly [may]: "be missing" };
export type Preset<T> = Schema<T> & { readonly [may]: "have a default" };

export type Props = Readonly<Record<string, Schema>>;
type Loose<P> = { [K in keyof P]: P[K] extends { readonly [may]: string } ? K : never }[keyof P];
/** What a caller has to give. */
export type Given<P extends Props> =
  { readonly [K in Exclude<keyof P, Loose<P>>]: Infer<P[K]> } & { readonly [K in Loose<P>]?: Infer<P[K]> | undefined };
/** What the drawing gets: defaults are filled in. */
export type Drawn<P extends Props> =
  { readonly [K in keyof P]: P[K] extends { readonly [may]: "be missing" } ? Infer<P[K]> | undefined : Infer<P[K]> };

const as = <T>(data: Record<string, unknown>) => data as Schema<T>;
export const s = {
  text: (limits: { max?: number; pattern?: string } = {}) => as<string>({ type: "string", ...limits.max ? { maxLength: limits.max } : {}, ...limits.pattern ? { pattern: limits.pattern } : {} }),
  number: (limits: { min?: number; max?: number } = {}) => as<number>({ type: "number", ...limits.min !== undefined ? { minimum: limits.min } : {}, ...limits.max !== undefined ? { maximum: limits.max } : {} }),
  flag: () => as<boolean>({ type: "boolean" }),
  choice: <const V extends readonly string[]>(...values: V) => as<V[number]>({ enum: values }),
  list: <T>(items: Schema<T>, max?: number) => as<readonly T[]>({ type: "array", items, ...max ? { maxItems: max } : {} }),
  words: () => as<Words>({ type: "array", items: { type: "string" }, minItems: 2, maxItems: 2, "x-orbit": "words" }),
  icon: () => as<string>({ type: "string", pattern: "^[a-z0-9-]+$", "x-orbit": "icon" }),
  act: <A extends readonly unknown[] = []>() => as<(...args: A) => unknown>({ "x-orbit": "act" }),
  bound: <T>(of: Schema<T>) => as<Signal<T>>({ "x-orbit": "bound", of }),
  slot: () => as<ComponentChildren>({ "x-orbit": "slot" }),
  own: <T>() => as<T>({ "x-orbit": "own" }),
  optional: <T>(schema: Schema<T>) => ({ ...schema, "x-optional": true }) as unknown as Optional<T>,
  preset: <T>(schema: Schema<T>, value: T) => ({ ...schema, default: value }) as unknown as Preset<T>,
};
