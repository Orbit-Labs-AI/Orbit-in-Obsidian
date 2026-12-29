export interface Words { readonly en: string; readonly zh: string }

export type Reason =
  | "unknown" | "off" | "invalid" | "forbidden" | "person" | "missing"
  | "stale" | "conflict" | "reused" | "cancelled" | "loop" | "failed"
  | "too-large" | "not-allowed" | "person-only" | "ask-first" | "read-only" | "deleted" | "on-its-way"
  | "changed" | "plan-changed" | "over" | "stopped" | "too-long" | "uncertain" | "not-saved";

export class Refusal extends Error {
  readonly reason: Reason | (string & {});
  readonly code: Reason | (string & {});
  readonly says: Words;
  readonly detail: Json;
  constructor(code: Reason | (string & {}), message: string | Words, detail: unknown = null) {
    super(typeof message === "string" ? message : message.en);
    this.name = "Refusal";
    this.code = this.reason = code;
    this.says = typeof message === "string" ? { en: message, zh: "无法完成此操作，请检查输入和当前权限。" } : message;
    this.detail = detail as Json;
  }
}

export type Name = Words;
export type Language = keyof Name;
export type Day = `${number}-${string}-${string}`;
export type Moment = string;
export type Key<K extends string = string> = `${K}:${string}`;
export type Json = null | boolean | number | string | readonly Json[] | { readonly [field: string]: Json };
export type JsonSchema = Readonly<Record<string, Json>>;
export interface Mistake { readonly path: string; readonly wants: Name; readonly propose?: string }
export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly mistakes: readonly Mistake[] };

export interface Type<T> {
  readonly json: JsonSchema; readonly says?: Name; readonly optional?: true; readonly maybe?: true;
  readonly fields?: Fields; readonly options?: Readonly<Record<string, Name>>; readonly either?: readonly Type<unknown>[]; readonly keys?: readonly string[];
  readonly of?: Type<any>; readonly plain?: boolean; readonly apart?: true; readonly privateFile?: true; readonly merges?: "each" | "names" | "persons" | "words"; readonly names?: Type<string>; readonly prefix?: string;
  check(value: unknown): Checked<T>;
  check(value: unknown, path: string): T;
}
export interface Solid<T> extends Type<T> { readonly empty: T }
export interface Maybe<T> extends Type<T> { readonly optional: true; readonly maybe: true }
export interface Each<M> extends Solid<readonly M[]> { readonly merges: "each"; readonly member: Type<M>; readonly keyOf: (member: M) => string }
export interface Named<T, K extends string = string> extends Solid<Readonly<Record<K, T>>> { readonly merges: "names"; readonly member: Type<T> }
export interface ByPerson<T> extends Solid<Readonly<Record<string, T>>> { readonly merges: "persons"; readonly member: Type<T> }
export interface Long extends Solid<string> { readonly merges: "words"; readonly apart: true; readonly optional: true }
export interface LongText { readonly long: true; readonly length: number }
export interface ListChange<M> { readonly add?: readonly M[]; readonly remove?: readonly M[]; readonly order?: readonly M[] }
export type Fields = Readonly<Record<string, Type<any>>>;
export type Of<T> = T extends Type<infer V> ? V : never;
type Needed<F> = { [K in keyof F]: F[K] extends { readonly optional: true } ? never : K }[keyof F];
export type Shape<F> = { [K in Needed<F>]: Of<F[K]> } & { [K in Exclude<keyof F, Needed<F>>]?: Of<F[K]> };

export const privateRead = () => new Refusal("missing", { en: "The record is not here.", zh: "找不到这条记录。" });
const wrong = (path: string, wants: string): never => { throw new Refusal("invalid", `${path || "input"}: ${wants}`, { path, wants }); };
export const plain = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export function checked<T>(json: JsonSchema, read: (value: unknown, path: string) => T, says?: Name): Type<T> {
  function check(value: unknown): Checked<T>;
  function check(value: unknown, path: string): T;
  function check(value: unknown, path?: string): Checked<T> | T {
    if (path !== undefined) return read(value, path);
    try { return { ok: true, value: read(value, "") }; }
    catch (error) {
      const detail = error instanceof Refusal ? error.detail as Partial<{ path: string; wants: string }> : undefined;
      return { ok: false, mistakes: [{ path: detail?.path ?? "", wants: { en: detail?.wants ?? "valid input", zh: "请检查输入值和格式" } }] };
    }
  }
  return says ? { json: { ...json, description: says.en }, says, check } : { json, check };
}
const base = <T>(empty: T, schema: JsonSchema, read: (x: unknown, path: string) => T, says?: Name): Solid<T> =>
  ({ ...checked(schema, read, says), empty });
export const text = <T extends string = string>(max: number, says?: Name): Solid<T> => base("" as T, { type: "string", maxLength: max },
  (x, p) => typeof x === "string" && x.length <= max ? x.toWellFormed() as T : wrong(p, `text of at most ${max} characters`), says);
export const long = (max: number, says?: Name): Long => ({ ...text(max, says), optional: true, apart: true, merges: "words" });
export function one<const T extends string>(options: readonly [T, ...T[]], says?: Name): Solid<T>;
export function one<const T extends string>(options: { readonly [option in T]: Name }, says?: Name): Solid<T> & { readonly options: Readonly<Record<T, Name>> };
export function one<const T extends string>(...options: T[]): Solid<T>;
export function one(...given: any[]): Solid<string> {
  const [first, says] = given, legacy = typeof first === "string", options: string[] = legacy ? given : Array.isArray(first) ? first : Object.keys(first);
  if (!options.length) throw new TypeError("an option is required");
  return { ...base(options[0]!, { type: "string", enum: options }, (x, p) => typeof x === "string" && options.includes(x) ? x : wrong(p, `one of ${options.join(", ")}`), legacy ? undefined : says), ...(!legacy && !Array.isArray(first) ? { options: first as Readonly<Record<string, Name>> } : {}) };
}
export const flag = (says?: Name): Solid<boolean> => base(false, { type: "boolean" }, (x, p) => typeof x === "boolean" ? x : wrong(p, "true or false"), says);
const numeric = (min: number, max: number, integer: boolean, says?: Name) => base(Math.min(max, Math.max(0, min)), { type: integer ? "integer" : "number", minimum: min, maximum: max },
  (x, p) => typeof x === "number" && Number.isFinite(x) && (!integer || Number.isSafeInteger(x)) && x >= min && x <= max ? x : wrong(p, `a ${integer ? "whole " : ""}number from ${min} to ${max}`), says);
export const whole = (min: number, max: number, says?: Name) => numeric(min, max, true, says);
export const number = (min: number, max: number, says?: Name) => numeric(min, max, false, says);
const validDay = (x: string) => /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().startsWith(x);
export const day = (says?: Name): Type<Day> => checked({ type: "string", format: "date" }, (x, p) => typeof x === "string" && validDay(x) ? x as Day : wrong(p, "a day such as 2026-12-11"), says);
export const moment = (says?: Name): Type<Moment> => checked({ type: "string", format: "date-time" }, (x, p) =>
  typeof x === "string" && validDay(x.slice(0, 10)) && /^.{10}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(x) && Number.isFinite(Date.parse(x)) ? x : wrong(p, "an ISO date and time"), says);
export const PRIVATE_FILE = /^[0-9a-f]{64}$/;
export const privateFile = (says?: Name): Type<string> => ({
  ...checked({ type: "string", pattern: "^[0-9a-f]{64}$" },
    (x, p) => typeof x === "string" && PRIVATE_FILE.test(x) ? x : wrong(p, "a private file name"), says),
  privateFile: true,
});
export function hasPrivateFile(type: Type<any>): boolean {
  if (type.privateFile) return true;
  if (type.of && hasPrivateFile(type.of)) return true;
  if (type.names && hasPrivateFile(type.names)) return true;
  if (type.either?.some(hasPrivateFile)) return true;
  return !!type.fields && Object.values(type.fields).some(hasPrivateFile);
}
export function collectPrivateFiles(type: Type<any>, value: unknown, out: Set<string>): void {
  if (value === null || value === undefined) return;
  if (type.maybe && type.of) { collectPrivateFiles(type.of, value, out); return; }
  if (type.of && !type.privateFile && !type.either && !type.fields && !type.merges && type.json.type !== "array") {
    collectPrivateFiles(type.of, value, out);
    return;
  }
  if (type.privateFile) {
    if (typeof value === "string" && PRIVATE_FILE.test(value)) out.add(value);
    return;
  }
  if (type.either) {
    for (const branch of type.either) {
      if (branch.check(value).ok) { collectPrivateFiles(branch, value, out); return; }
    }
    for (const branch of type.either) collectPrivateFiles(branch, value, out);
    return;
  }
  if (type.fields) {
    if (plain(value)) for (const [k, field] of Object.entries(type.fields)) if (Object.hasOwn(value, k)) collectPrivateFiles(field, value[k], out);
    return;
  }
  if (type.merges === "names" || type.merges === "persons") {
    if (plain(value)) for (const [k, item] of Object.entries(value)) {
      if (type.names?.privateFile && PRIVATE_FILE.test(k)) out.add(k);
      if (type.of) collectPrivateFiles(type.of, item, out);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (type.of) for (const item of value) collectPrivateFiles(type.of, item, out);
    return;
  }
  if (type.of) collectPrivateFiles(type.of, value, out);
}
export const key = <const K extends string>(kind: K | readonly K[], says?: Name): Type<Key<K>> => {
  const kinds: readonly string[] = typeof kind === "string" ? [kind] : kind;
  return { ...checked({ type: "string" }, (x, p) => typeof x === "string" && x.length <= 200 && kinds.some(k => x.startsWith(k + ":") && x.length > k.length + 1) ? x as Key<K> : wrong(p, "a record key"), says), prefix: kinds[0]!, keys: kinds };
};
export function json(): Solid<unknown>;
export function json(bytes: number, says?: Name): Solid<Json>;
export function json(bytes = 5_000_000, says?: Name): Solid<unknown> {
  return base<Json>(null, {}, (x, p) => {
    let text: string;
    try {
      text = JSON.stringify(x, (_, value) => {
        if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value) || typeof value === "object") return value;
        return wrong(p, "a JSON value");
      });
    } catch { return wrong(p, "a finite JSON value"); }
    return new TextEncoder().encode(text).length <= bytes ? JSON.parse(text) as Json : wrong(p, `at most ${bytes} bytes of JSON`);
  }, says);
}
export const maybe = <T>(type: Type<T>, says?: Name): Maybe<T> =>
  ({ ...type, ...(says ? { json: { ...type.json, description: says.en }, says } : {}), optional: true, maybe: true, of: type });
export const orNull = <T>(type: Type<T>, says?: Name): Type<T | null> =>
  ({ ...checked({ anyOf: [type.json, { type: "null" }] }, (x, p) => x === null ? null : type.check(x, p), says ?? type.says), of: type });
export function either<const T extends readonly [Type<unknown>, ...Type<unknown>[]]>(...types: T): Type<Of<T[number]>> {
  return { ...checked({ anyOf: types.map(t => t.json) }, (x, p) => {
    for (const type of types) { const result = type.check(x); if (result.ok) return result.value as Of<T[number]>; }
    return wrong(p, "one of the given forms");
  }), either: types };
}
export const list = <T>(of: Type<T>, max: number, says?: Name): Solid<readonly T[]> =>
  ({ ...base<readonly T[]>([], { type: "array", items: of.json, maxItems: max }, (x, p) => Array.isArray(x) && x.length <= max ? x.map((v, i) => of.check(v, `${p}[${i}]`)) : wrong(p, `a list of at most ${max}`), says), of });
export function each<M extends string>(of: Type<M>, max: number, says?: Name): Each<M>;
export function each<M>(of: Type<M>, max: number, keyOf: (member: M) => string, says?: Name): Each<M>;
export function each<M>(of: Type<M>, max: number, keyOrName?: Name | ((member: M) => string), says?: Name): Each<M> {
  const many = list(of, max), keyOf = typeof keyOrName === "function" ? keyOrName : String;
  return { ...base<readonly M[]>([], { ...many.json, uniqueItems: true }, (x, p) => {
    const items = many.check(x, p);
    return new Set(items.map(keyOf)).size === items.length ? items : wrong(p, "different keys");
  }, typeof keyOrName === "function" ? says : keyOrName), merges: "each", member: of, keyOf, of, plain: typeof keyOrName !== "function" };
}
export const named = <T, K extends string = string>(of: Type<T>, max: number, names?: Type<K>, says?: Name): Named<T, K> =>
  ({ ...base({} as Record<K, T>, { type: "object", maxProperties: max, additionalProperties: of.json, ...(names && { propertyNames: names.json }) }, (x, p) =>
    plain(x) && Object.keys(x).length <= max ? Object.fromEntries(Object.keys(x).sort().map(name => [names?.check(name, p) ?? name, of.check(x[name], `${p}.${name}`)])) as Record<K, T> : wrong(p, "names with values"), says),
  merges: "names", member: of, of, ...(names && { names }) });
export const byPerson = <T>(of: Type<T>, says?: Name): ByPerson<T> => ({ ...named(of, 1_000_000, undefined, says), merges: "persons" });
export const set = (of: Type<string>): Type<readonly string[]> => ({ ...checked({ type: "array", items: of.json, uniqueItems: true },
  (x, p) => Array.isArray(x) ? [...new Set(x.map((item, i) => of.check(item, `${p}[${i}]`)))].sort() : wrong(p, "a list")), of });
export const shape = <const F extends Fields>(fields: F, says?: Name): Solid<Shape<F>> & { readonly fields: F } => {
  const names = Object.keys(fields), needed = names.filter(name => !fields[name]!.optional);
  const empty = Object.fromEntries(needed.map(name => [name, (fields[name] as Solid<any>).empty])) as Shape<F>;
  return { ...base(empty, { type: "object", properties: Object.fromEntries(names.map(name => [name, fields[name]!.json])), required: needed, additionalProperties: false }, (x, path) => {
    if (!plain(x)) return wrong(path, "named values");
    const at = (name: string): string => path ? `${path}.${name}` : name;
    for (const name of Object.keys(x)) if (!Object.hasOwn(fields, name)) return wrong(at(name), `no such name here; there are ${names.join(", ")}`);
    const found: Record<string, unknown> = Object.create(null);
    for (const name of names) {
      if (Object.hasOwn(x, name) && x[name] !== undefined) found[name] = fields[name]!.check(x[name], at(name));
      else if (needed.includes(name)) return wrong(at(name), "missing");
    }
    return { ...found } as Shape<F>;
  }, says), fields };
};
