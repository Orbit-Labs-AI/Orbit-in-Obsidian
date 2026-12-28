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
/** Only code can give these; a block written by an agent never holds them. */
const codeOnly = new Set<unknown>(["slot", "own"]);

export const s = {
  text: (limits: { max?: number; pattern?: string } = {}) => as<string>({ type: "string", ...limits.max ? { maxLength: limits.max } : {}, ...limits.pattern ? { pattern: limits.pattern } : {} }),
  number: (limits: { min?: number; max?: number } = {}) => as<number>({ type: "number", ...limits.min !== undefined ? { minimum: limits.min } : {}, ...limits.max !== undefined ? { maximum: limits.max } : {} }),
  flag: () => as<boolean>({ type: "boolean" }),
  choice: <const V extends readonly string[]>(...values: V) => as<V[number]>({ enum: values }),
  list: <T>(items: Schema<T>, max?: number) => as<readonly T[]>({ type: "array", items, ...max ? { maxItems: max } : {} }),
  record: <P extends Props>(properties: P) => as<Given<P>>({ type: "object", properties, required: Object.keys(properties).filter(name => !isLoose(properties[name]!)), additionalProperties: false }),
  words: () => as<Words>({ type: "array", items: { type: "string" }, minItems: 2, maxItems: 2, "x-orbit": "words" }),
  icon: () => as<string>({ type: "string", pattern: "^[a-z0-9-]+$", "x-orbit": "icon" }),
  act: <A extends readonly unknown[] = []>() => as<(...args: A) => unknown>({ "x-orbit": "act" }),
  bound: <T>(of: Schema<T>) => as<Signal<T>>({ "x-orbit": "bound", of }),
  slot: () => as<ComponentChildren>({ "x-orbit": "slot" }),
  own: <T>() => as<T>({ "x-orbit": "own" }),
  optional: <T>(schema: Schema<T>) => ({ ...schema, "x-optional": true }) as unknown as Optional<T>,
  preset: <T>(schema: Schema<T>, value: T) => ({ ...schema, default: value }) as unknown as Preset<T>,
};

const isLoose = (schema: Schema) => "default" in schema || schema["x-optional"] === true;

/** One schema for a tool, a settings file or a block in a note. */
export function jsonSchema(props: Props) {
  const open = Object.entries(props).filter(([, schema]) => !codeOnly.has(schema["x-orbit"]));
  return s.record(Object.fromEntries(open));
}

/** Whether data alone is enough to use it: no required part that only code can give. */
export const isData = (props: Props) => Object.values(props).every(schema => isLoose(schema) || !codeOnly.has(schema["x-orbit"]));

export class SchemaError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(problems.join("; "));
    this.problems = problems;
  }
}

export function parse<S extends Schema>(schema: S, value: unknown): Infer<S> {
  const problems: string[] = [], result = read(schema, value, "", problems);
  if (problems.length) throw new SchemaError(problems);
  return result as Infer<S>;
}

function read(schema: Schema, value: unknown, path: string, problems: string[]): unknown {
  const wrong = (expected: string) => { problems.push(`${path || "value"}: ${expected}`); return value; };
  if (value === undefined && "default" in schema) return schema.default;
  if (Array.isArray(schema.enum)) return schema.enum.includes(value) ? value : wrong(`one of ${schema.enum.join(", ")}`);
  switch (schema.type) {
    case "string":
      if (typeof value !== "string") return wrong("a text");
      if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return wrong(`at most ${schema.maxLength} characters`);
      return typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value) ? wrong(`a text like ${schema.pattern}`) : value;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return wrong("a number");
      if (typeof schema.minimum === "number" && value < schema.minimum) return wrong(`at least ${schema.minimum}`);
      return typeof schema.maximum === "number" && value > schema.maximum ? wrong(`at most ${schema.maximum}`) : value;
    case "boolean":
      return typeof value === "boolean" ? value : wrong("true or false");
    case "array": {
      if (!Array.isArray(value)) return wrong("a list");
      if (typeof schema.minItems === "number" && value.length < schema.minItems) return wrong(`at least ${schema.minItems} entries`);
      if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return wrong(`at most ${schema.maxItems} entries`);
      return value.map((item, index) => read(schema.items as Schema, item, `${path}[${index}]`, problems));
    }
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return wrong("an object");
      const properties = schema.properties as Props, given = value as Record<string, unknown>, at = (name: string) => path ? `${path}.${name}` : name;
      for (const name of Object.keys(given)) if (!Object.hasOwn(properties, name)) problems.push(`${at(name)}: unknown`);
      const result: Record<string, unknown> = {};
      for (const [name, property] of Object.entries(properties)) {
        const has = Object.hasOwn(given, name) && given[name] !== undefined;
        if (has || "default" in property) result[name] = read(property, has ? given[name] : undefined, at(name), problems);
        else if (!isLoose(property)) problems.push(`${at(name)}: missing`);
      }
      return result;
    }
    default:
      return wrong("something only code can give");
  }
}
