export interface Words { readonly en: string; readonly zh: string }

export type Reason =
  | "unknown" | "off" | "invalid" | "forbidden" | "person" | "missing"
  | "stale" | "reused" | "cancelled" | "loop" | "failed";

export class Refusal extends Error {
  readonly reason: Reason;
  readonly detail: unknown;
  constructor(reason: Reason, message: string, detail?: unknown) {
    super(message);
    this.name = "Refusal";
    this.reason = reason;
    this.detail = detail;
  }
}

export type Json = Readonly<Record<string, unknown>>;

export interface Type<T> {
  readonly json: Json;
  readonly optional?: true;
  readonly each?: "set" | "map";
  readonly of?: Type<any>;
  readonly apart?: true;
  check(value: unknown, path: string): T;
}
export interface Maybe<T> extends Type<T> { readonly optional: true }

export type Fields = Readonly<Record<string, Type<any>>>;
export type Of<T> = T extends Type<infer V> ? V : never;
type Needed<F> = { [K in keyof F]: F[K] extends { optional: true } ? never : K }[keyof F];
export type Shape<F> = { [K in Needed<F>]: Of<F[K]> } & { [K in Exclude<keyof F, Needed<F>>]?: Of<F[K]> };

const wrong = (path: string, wants: string): never => {
  throw new Refusal("invalid", `${path || "input"}: ${wants}`, { path, wants });
};
export const plain = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export const text = (max: number): Type<string> => ({
  json: { type: "string", maxLength: max },
  check: (x, path) => typeof x === "string" && x.length <= max ? x : wrong(path, `text of at most ${max} characters`),
});
export const long = (max: number): Maybe<string> => ({ ...text(max), optional: true, apart: true });
export const one = <const T extends string>(...options: readonly T[]): Type<T> => ({
  json: { type: "string", enum: options },
  check: (x, path) => options.includes(x as T) ? x as T : wrong(path, `one of ${options.join(", ")}`),
});
export const flag = (): Type<boolean> => ({
  json: { type: "boolean" },
  check: (x, path) => typeof x === "boolean" ? x : wrong(path, "true or false"),
});
export const whole = (min: number, max: number): Type<number> => ({
  json: { type: "integer", minimum: min, maximum: max },
  check: (x, path) => Number.isInteger(x) && (x as number) >= min && (x as number) <= max ? x as number : wrong(path, `a whole number from ${min} to ${max}`),
});
const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
export const day = (): Type<string> => ({
  json: { type: "string", format: "date" },
  check: (x, path) => typeof x === "string" && DAY.test(x) ? x : wrong(path, "a day such as 2026-12-29"),
});
export const json = (): Type<unknown> => ({ json: {}, check: x => x });
export const maybe = <T>(type: Type<T>): Maybe<T> => ({ ...type, optional: true });
export const list = <T>(of: Type<T>, max: number): Type<readonly T[]> => ({
  json: { type: "array", items: of.json, maxItems: max },
  check: (x, path) => Array.isArray(x) && x.length <= max ? x.map((item, i) => of.check(item, `${path}[${i}]`)) : wrong(path, `a list of at most ${max}`),
});
export const set = (of: Type<string>): Type<readonly string[]> => ({
  json: { type: "array", items: of.json, uniqueItems: true }, each: "set", of,
  check: (x, path) => Array.isArray(x) ? [...new Set(x.map((item, i) => of.check(item, `${path}[${i}]`)))].sort() : wrong(path, "a list"),
});
export const map = <T>(of: Type<T>): Type<Readonly<Record<string, T>>> => ({
  json: { type: "object", additionalProperties: of.json }, each: "map", of,
  check: (x, path) => plain(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, of.check(x[key], `${path}.${key}`)])) : wrong(path, "names with values"),
});
export const shape = <const F extends Fields>(fields: F): Type<Shape<F>> => {
  const names = Object.keys(fields);
  const needed = names.filter(name => !fields[name]!.optional);
  return {
    json: { type: "object", properties: Object.fromEntries(names.map(name => [name, fields[name]!.json])), required: needed, additionalProperties: false },
    check(x, path) {
      if (!plain(x)) return wrong(path, "named values");
      const at = (name: string): string => path ? `${path}.${name}` : name;
      for (const name of Object.keys(x)) if (!Object.hasOwn(fields, name)) return wrong(at(name), `no such name here; there are ${names.join(", ")}`);
      const found: Record<string, unknown> = {};
      for (const name of names) {
        if (Object.hasOwn(x, name) && x[name] !== undefined) found[name] = fields[name]!.check(x[name], at(name));
        else if (needed.includes(name)) return wrong(at(name), "missing");
      }
      return found as Shape<F>;
    },
  };
};
