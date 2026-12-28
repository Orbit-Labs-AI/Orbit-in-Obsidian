import { placesOf, type FieldData, type ItemData, type PartData, type Sentence, type Values, type Workspace } from "../../contracts/detail.ts";
import type { Key, Language, Name, Type } from "../../kernel/index.ts";

const holds = (one: { readonly for?: Workspace }, workspace: Workspace) => (one.for ?? workspace) === workspace;
export const hasValue = (value: unknown): boolean => value !== undefined && value !== null && value !== "" && value !== false && !(Array.isArray(value) && value.length === 0);

export function sentenceOf(data: ItemData, values: Values, workspace: Workspace): Sentence {
  return data.sentences.find(one => holds(one, workspace) && (one.has ?? []).every(name => hasValue(values[name])))!;
}
export const nameOfField = (field: FieldData, workspace: Workspace): Name => workspace === "solo" && field.alone || field.name;
export function piecesOf(words: Name, language: Language): readonly (string | { readonly place: string })[] {
  return words[language].split(/(\{[a-zA-Z-]+\})/).filter(Boolean).map(piece => piece.startsWith("{") ? { place: piece.slice(1, -1) } : piece);
}

export type Control = "line" | "long" | "choice" | "switch" | "number" | "day" | "one" | "many" | "words";
export function controlOf(type: Type<any>): Control {
  if (type.merges === "words") return "long";
  if (type.merges === "each") return type.of?.json["type"] === "string" && !type.of.keys ? "words" : "many";
  if (type.options) return "choice";
  if (type.keys) return "one";
  if (type.json["format"] === "date") return "day";
  if (type.json["type"] === "boolean") return "switch";
  if (type.json["type"] === "number" || type.json["type"] === "integer") return "number";
  if (type.json["type"] === "string" && !type.json["enum"]) return "line";
  if (type.of) return controlOf(type.of);
  throw new TypeError("no control changes a value of this type");
}

export interface Arranged {
  readonly sentence: Sentence;
  readonly facts: readonly string[];
  readonly main: readonly string[];
  readonly beside: readonly string[];
  readonly advanced: readonly string[];
  readonly add: readonly string[];
}
export function arrange(data: ItemData, parts: Readonly<Record<string, PartData>>, values: Values, filled: ReadonlySet<string>, may: (name: string) => boolean, workspace: Workspace): Arranged {
  const sentence = sentenceOf(data, values, workspace), said = new Set(placesOf(sentence.words.en));
  const facts: string[] = [], advanced: string[] = [], add: string[] = [], main: string[] = [], beside: string[] = [];
  for (const [name, field] of Object.entries(data.fields)) {
    if (!holds(field, workspace) || said.has(name) || ["title", "path", "text", "rows"].includes(field.in)) continue;
    if (field.in === "advanced") advanced.push(name);
    else if (hasValue(values[name]) || field.shown === "always") facts.push(name);
    else if (field.write && may(name)) add.push(name);
  }
  const inOrder = Object.entries(parts).filter(([, part]) => holds(part, workspace)).sort(([a, x], [b, y]) => x.order - y.order || (a < b ? -1 : 1));
  for (const [name, part] of inOrder) {
    if (filled.has(name) || part.empty) (part.place === "main" ? main : beside).push(name);
    else if (part.add && may(name)) add.push(name);
  }
  return { sentence, facts, main, beside, advanced, add };
}

export interface Stop { readonly item: Key; readonly at?: string }
export interface Trail { readonly stops: readonly Stop[]; readonly at: number; readonly among: readonly Key[]; readonly anchor: Key }
const MOST = 50;

export const opened = (stop: Stop, among: readonly Key[] = []): Trail => ({ stops: [stop], at: 0, among, anchor: stop.item });
export const here = (trail: Trail): Stop => trail.stops[trail.at]!;
export function go(trail: Trail, to: Stop): Trail {
  if (here(trail).item === to.item) return { ...trail, stops: trail.stops.with(trail.at, to) };
  const stops = [...trail.stops.slice(0, trail.at + 1), to].slice(-MOST);
  return { ...trail, stops, at: stops.length - 1 };
}
const turn = (by: 1 | -1) => (trail: Trail): Trail => trail.stops[trail.at + by] ? { ...trail, at: trail.at + by } : trail;
export const back = turn(-1), forward = turn(1);
export function along(trail: Trail, step: 1 | -1, gone: (item: Key) => boolean = () => false): Trail | null {
  const from = trail.among.indexOf(trail.anchor);
  if (from < 0) return null;
  for (let at = from + step; at >= 0 && at < trail.among.length; at += step) if (!gone(trail.among[at]!)) return opened({ item: trail.among[at]! }, trail.among);
  return null;
}
export const leads = (now: { readonly open: boolean; readonly byAgent: boolean }): "dialog" | "offered" => now.byAgent && now.open ? "offered" : "dialog";

export type Command = "next" | "previous" | "back" | "forward" | "step" | "actions";
export interface Press { readonly key: string; readonly alt?: boolean; readonly mod?: boolean; readonly composing?: boolean }
export function commandOf({ key, alt, mod, composing }: Press, inside: "page" | "row" | "text"): Command | null {
  if (composing || inside === "text") return null;
  if (mod && key === "Enter") return "step";
  if (mod && key.toLowerCase() === "k") return "actions";
  if (!alt || mod) return null;
  if (inside === "page" && key === "ArrowDown") return "next";
  if (inside === "page" && key === "ArrowUp") return "previous";
  return key === "ArrowLeft" ? "back" : key === "ArrowRight" ? "forward" : null;
}
