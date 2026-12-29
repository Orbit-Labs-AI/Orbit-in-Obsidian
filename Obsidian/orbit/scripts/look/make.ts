import { readFileSync } from "node:fs";
import { hsl, mix, parse, reach, write, type Color } from "./color.ts";

export const modes = ["light", "dark"] as const;
export type Mode = typeof modes[number];
export type Set = Readonly<Record<string, string | Readonly<Record<Mode, string>>>>;
/** A tree in the format of the design tokens: what has a `$value` is a token. */
interface Tokens { [key: string]: unknown }
const below = (node: Tokens | undefined, key: string) => node?.[key] as Tokens | undefined;

/** map.json. What stands in the braces of a value is explained there. */
export interface LookMap {
  readonly theme: { readonly name: string; readonly version: string; readonly minAppVersion: string; readonly author: string; readonly authorUrl: string };
  readonly proposed: Tokens;
  readonly groups: readonly { readonly name: string; readonly why: string; readonly set: Set }[];
  readonly scopes: readonly { readonly selector: string; readonly why: string; readonly set: Set }[];
  readonly ours: Readonly<Record<string, { readonly means: string; readonly otherwise: string }>>;
  readonly phone: { readonly why: string; readonly keeps: readonly string[] };
  readonly contrast: {
    readonly grounds: Readonly<Record<string, string>>;
    readonly words: Inks; readonly marks: Inks; readonly lines: Inks;
    readonly pairs: readonly { readonly name: string; readonly ink: string | Readonly<Record<Mode, string>>; readonly ground: string | readonly string[]; readonly least: number; readonly known?: Readonly<Partial<Record<Mode, string>>> }[];
    readonly tones: Readonly<Record<string, string>>;
    readonly people: readonly string[];
  };
}
interface Inks { readonly least: number; readonly inks: readonly string[] }

/** obsidian.json, recorded by test/ui/look/record.ts: which of our variables Obsidian knows, and by which selectors it sets them on the body itself. */
export interface Recorded { readonly version: string; readonly places: Readonly<Record<string, readonly string[]>> }

const read = <T>(file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as T;
export const readMap = () => read<LookMap>("map.json");
export const readRecorded = () => read<Recorded>("obsidian.json");

function tokensOf(map: LookMap, problems: string[]): Tokens {
  const all: Tokens = {};
  const merge = (into: Tokens, from: Tokens, path: string, proposed: boolean) => {
    for (const key of Object.keys(from)) {
      if (key.startsWith("$")) { into[key] ??= from[key]; continue; }
      const at = path ? path + "." + key : key, value = below(from, key)!;
      if (proposed && value["$value"] !== undefined && below(into, key)?.["$value"] !== undefined) problems.push(`the brand has ${at} now: take it out of "proposed" in map.json`);
      else merge((into[key] ??= {}) as Tokens, value, at, proposed);
    }
  };
  for (const file of ["color", "typography", "motion", "layout"]) merge(all, read<Tokens>(`tokens/${file}.json`), "", false);
  merge(all, map.proposed, "", true);
  return all;
}

type Fill = (value: Set[string], mode: Mode) => string;
function filler(tokens: Tokens): Fill {
  const at = (steps: readonly string[]) => steps.reduce<Tokens | undefined>(below, tokens)?.["$value"];
  const token = (path: string, mode: Mode): string => {
    const steps = path.split("."), parts = at(steps.slice(0, -1)) as Tokens | undefined;
    const value = at(["color", "app", mode, ...steps]) ?? at(steps) ?? parts?.[steps.at(-1)!];
    if (value === undefined) throw new Error(`no token ${path} for ${mode}`);
    return Array.isArray(value) ? value.map((part: unknown) => / /.test(String(part)) ? `"${part}"` : part).join(", ") : String(value);
  };
  const number = (value: number) => Number(value.toFixed(3));
  function resolve(expression: string, mode: Mode): string {
    const color = (name: string): Color => parse(token(name, mode));
    const channels = /^(.+?)\s*\|\s*rgb$/.exec(expression);
    if (channels) return parse(resolve(channels[1]!.trim(), mode)).rgb.map(c => Math.round(Math.min(1, Math.max(0, c)) * 255)).join(", ");
    const thin = /^([\w.-]+) \/ ([\d.]+)%$/.exec(expression);
    if (thin) return write({ ...color(thin[1]!), a: Number(thin[2]) / 100 });
    const [, name, other, share, least] = /^([\w.-]+)(?: \+ ([\w.-]+) ([\d.]+)%)?(?: >= ([\d.]+))?$/.exec(expression) ?? [];
    if (name && (other || least)) {
      const start = other ? mix(color(name), color(other), Number(share) / 100) : color(name);
      return write(least ? ["window", "side", "surface"].reduce((now, ground) => reach(now, Number(least), color(ground)), start) : start);
    }
    const ratio = /^([\w.-]+) : ([\w.-]+)$/.exec(expression);
    if (ratio) return String(number(parseFloat(token(ratio[1]!, mode)) / parseFloat(token(ratio[2]!, mode))));
    const part = /^([\w.-]+)\.([hsl])$/.exec(expression);
    if (part) { const value = hsl(color(part[1]!))[part[2] as "h" | "s" | "l"]; return part[2] === "h" ? String(Math.round(value)) : (value * 100).toFixed(1) + "%"; }
    const value = token(expression, mode);
    return expression.endsWith(".ease") ? `cubic-bezier(${value})` : value;
  }
  return (value, mode) => (typeof value === "string" ? value : value![mode]).replace(/\{([^}]+)\}/g, (_, expression: string) => resolve(expression, mode));
}

const block = (selector: string, lines: readonly (readonly [string, string])[]) => lines.length ? `${selector} {\n${lines.map(([name, value]) => `  ${name}: ${value};`).join("\n")}\n}\n` : "";
/** How strong a selector of Obsidian is: by its classes. */
const weight = (selector: string) => (selector.replace(/:not\([^)]*\)/g, ".x").match(/\.[\w-]+/g) ?? []).length;
const onPhone = (selector: string) => /\.is-(mobile|phone|tablet|ios|android)/.test(selector);
export const selectorsOf = (selector: string) => selector.split(",").map(one => one.trim()).filter(Boolean);

export interface Scope { readonly selector: string; readonly names: readonly string[]; readonly raw: Readonly<Record<Mode, Readonly<Record<string, string>>>> }
export interface Look {
  readonly names: readonly string[];
  readonly values: Readonly<Record<Mode, Readonly<Record<string, string>>>>;
  readonly scopes: readonly Scope[];
  readonly css: string;
  readonly fill: Fill;
  readonly problems: readonly string[];
}

/** Every variable stands exactly where Obsidian sets it itself, so a snippet that would win against Obsidian wins against the look too. */
export function make(map: LookMap, { version, places }: Recorded): Look {
  const problems: string[] = [], fill = filler(tokensOf(map, problems));
  const set = map.groups.flatMap(group => Object.entries(group.set)), names = set.map(([name]) => name);
  const valuesOf = (entries: readonly (readonly [string, Set[string]])[], mode: Mode) => Object.fromEntries(entries.map(([name, value]) => [name, fill(value, mode)]));
  const values = { light: valuesOf(set, "light"), dark: valuesOf(set, "dark") };
  for (const name of new Set(names.filter((name, at) => names.indexOf(name) !== at))) problems.push(`${name} stands twice in map.json`);
  for (const [name, where] of [...names.map(name => [name, ""] as const), ...map.scopes.flatMap(({ selector, set }) => Object.keys(set).map(name => [name, " in scope " + selector] as const))]) {
    if (!Object.hasOwn(places, name) && !map.ours[name]) problems.push(`${name}${where} is not recorded for Obsidian ${version} and not among ours: run test/ui/look/record.ts, or correct the name`);
  }
  for (const name of Object.keys(map.ours)) if (!names.includes(name)) problems.push(`${name} is ours and has no value`);

  const mirrored = new Map<string, string[]>();
  for (const name of names) for (const selector of new Set(["body", ...places[name] ?? []])) {
    if (onPhone(selector) && map.phone.keeps.includes(name)) continue;
    const there = mirrored.get(selector);
    if (there) there.push(name); else mirrored.set(selector, [name]);
  }
  const same = (name: string) => values.light[name] === values.dark[name];
  const lines = (list: readonly string[], mode: Mode) => list.map(name => [name, values[mode][name]!] as const);
  const css = [`/* Made from the tokens of Orbit Brand. Every value on the body stands where Obsidian ${version} sets it itself; a snippet of yours wins against it. */\n`];
  for (const [selector, list] of [...mirrored].sort(([one], [two]) => weight(one) - weight(two))) {
    const mode = modes.find(name => selector.includes(".theme-" + name));
    if (mode) css.push(block(selector, lines(list, mode)));
    else css.push(block(selector, lines(list.filter(same), "light")) + modes.map(mode => block(`${selector}:where(.theme-${mode})`, lines(list.filter(name => !same(name)), mode))).join(""));
  }
  const scopes: Scope[] = [];
  for (const { selector, set } of map.scopes) {
    const raw = { light: valuesOf(Object.entries(set), "light"), dark: valuesOf(Object.entries(set), "dark") }, all = Object.keys(set);
    const both = all.filter(name => raw.light[name] === raw.dark[name]), apart = all.filter(name => !both.includes(name));
    css.push(block(selector, both.map(name => [name, raw.light[name]!])) + modes.map(mode => block(selectorsOf(selector).map(one => `:where(.theme-${mode}) ${one}`).join(", "), apart.map(name => [name, raw[mode][name]!]))).join(""));
    for (const one of selectorsOf(selector)) scopes.push({ selector: one, names: all, raw });
  }
  return { names, values, scopes, css: css.join("\n"), fill, problems };
}
