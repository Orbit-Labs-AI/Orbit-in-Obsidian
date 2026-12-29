import { clausesOf, placesOf, type FieldData, type ItemData, type PartData, type Sentence, type Values, type Workspace } from "../../contracts/detail.ts";
import { repeat } from "../../contracts/repeat.ts";
import type { Key, Name, Type } from "../../kernel/index.ts";
import { samePerson, type Stamped } from "../../shared/author.ts";

const holds = (one: { readonly for?: Workspace }, workspace: Workspace) => (one.for ?? workspace) === workspace;
export const hasValue = (value: unknown): boolean => value !== undefined && value !== null && value !== "" && value !== false && !(Array.isArray(value) && value.length === 0);

export function sentenceOf(data: ItemData, values: Values, workspace: Workspace): Sentence {
  return data.sentences.find(one => holds(one, workspace) && (one.has ?? []).every(name => hasValue(values[name])))!;
}
export const nameOfField = (field: FieldData, workspace: Workspace): Name => workspace === "solo" && field.alone || field.name;

export const sameDraft = (row: { readonly workspace: string; readonly $: { readonly made: Stamped } }, person: string, workspace: string): boolean => samePerson(row.$.made, person) && row.workspace === workspace;

export function takenByNew(data: ItemData, workspace: Workspace): ReadonlySet<string> {
  const { by, states, private: allowsPrivate } = data.creates!, inputs = by.input.json["properties"] as Readonly<Record<string, unknown>>;
  const fields = Object.entries(data.fields).filter(([name, field]) => holds(field, workspace) && !["rows", "advanced"].includes(field.in) && name in inputs).map(([name]) => name);
  return new Set([...fields, ...states ? [states.field] : [], ...allowsPrivate && workspace === "team" ? ["private"] : []]);
}
export function takesNull(data: ItemData, name: string): boolean {
  const input = data.creates?.by.input as { readonly fields?: Readonly<Record<string, Type<unknown>>> } | undefined;
  return input?.fields?.[name]?.check(null).ok === true;
}
export function fitting(data: ItemData, workspace: Workspace, values: Values, restored = false): { readonly values: Values; readonly unfit: readonly string[] } {
  const takes = takenByNew(data, workspace), { states } = data.creates!;
  const fits = (name: string, value: unknown): boolean => {
    if (!takes.has(name)) return false;
    if (value === null) return takesNull(data, name);
    if (name === states?.field) return typeof value === "string" && Object.hasOwn(states.options, value);
    if (name === "private") return typeof value === "boolean";
    const field = data.fields[name]!;
    return restored && typeof value === "string" && ["title", "text"].includes(field.in) || field.type.check(value).ok && (!field.fits || field.fits(value as never, workspace));
  };
  const given = Object.entries(values).filter(([name, value]) => value !== undefined && (value !== null || takesNull(data, name))), unfit = given.filter(([name, value]) => !fits(name, value)).map(([name]) => name);
  return { values: Object.fromEntries(given.filter(([name]) => !unfit.includes(name))), unfit };
}

export type Control = "line" | "long" | "choice" | "switch" | "number" | "day" | "repeat" | "one" | "many" | "words";
export function controlOf(type: Type<any>): Control {
  if (type === repeat) return "repeat";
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

export interface RowClause { readonly field: string; readonly text: string }
export interface FactRow { readonly controls: readonly RowClause[]; readonly quiet: string | null }

const capEn = (text: string): string => text ? text[0]!.toUpperCase() + text.slice(1) : text;

export function rowOf(words: Name, language: "zh" | "en", changes: ReadonlySet<string>): FactRow {
  const { state: hasState, rest } = clausesOf(words[language], language);
  const controls: RowClause[] = hasState ? [{ field: "state", text: "{state}" }] : [];
  const quietParts: string[] = [];
  for (const clause of rest) {
    const editable = placesOf(clause).filter(place => changes.has(place));
    if (editable.length === 1) controls.push({ field: editable[0]!, text: language === "en" ? capEn(clause) : clause });
    else quietParts.push(clause);
  }
  const sep = language === "zh" ? "，" : ", ";
  return { controls, quiet: quietParts.length ? (language === "en" ? capEn(quietParts.join(sep)) : quietParts.join(sep)) : null };
}

/** The one sentence of facts: what the kind says, and each further fact as one more clause before the stop. */
export function withClauses(words: Name, clauses: readonly Name[]): Name {
  const one = (language: "zh" | "en", comma: string, stop: string) => [words[language].replace(/[。.]$/, ""), ...clauses.map(clause => clause[language])].join(comma) + stop;
  return { zh: one("zh", "，", "。"), en: one("en", ", ", ".") };
}
const within: Name = { zh: "属于{where}", en: "in {where}" };

export interface Arranged {
  readonly words: Name;
  /** Those of a kind that stand open in the middle, in their order; the others are the words of the folded line. */
  readonly centre: readonly string[];
  readonly folded: readonly string[];
  readonly facts: readonly string[];
  readonly advanced: readonly string[];
  readonly add: readonly string[];
}
export function arrange(data: ItemData, parts: Readonly<Record<string, PartData>>, values: Values, filled: ReadonlySet<string>, may: (name: string) => boolean, workspace: Workspace, placed = false, told: readonly Name[] = []): Arranged {
  const { words } = sentenceOf(data, values, workspace), said = new Set(placesOf(words.en)), clauses: Name[] = [];
  const facts: string[] = [], advanced: string[] = [], add: string[] = [], centre: string[] = [], folded: string[] = [];
  for (const [name, field] of Object.entries(data.fields)) {
    if (!holds(field, workspace) || said.has(name) || ["title", "path", "text", "rows"].includes(field.in)) continue;
    if (field.in === "advanced") { if (field.shown !== "set" || hasValue(values[name])) advanced.push(name); }
    else if (field.says && hasValue(values[name])) clauses.push({ zh: field.says.zh.replace("{value}", `{${name}}`), en: field.says.en.replace("{value}", `{${name}}`) });
    else if (hasValue(values[name]) || field.shown === "always" || (values[name] === null && !field.write && field.empty)) facts.push(name);
    else if (field.write && may(name)) add.push(name);
  }
  const inOrder = Object.entries(parts).filter(([, part]) => holds(part, workspace)).sort(([a, x], [b, y]) => x.order - y.order || (a < b ? -1 : 1));
  for (const [name, part] of inOrder) {
    const waits = part.as === "text" && data.fields[name]?.shown === "set";
    const stands = filled.has(name) || part.empty && !waits;
    if (stands) (part.place === "centre" ? centre : folded).push(name);
    if ((stands ? part.edit : part.add || waits) && may(name)) add.push(name);
  }
  /** What a tab in sight can add is offered there and nowhere else. */
  const tabs = new Set(folded.flatMap(name => parts[name]!.tab?.id ?? []));
  return { words: withClauses(words, [...clauses, ...told, ...placed ? [within] : []]), centre, folded, facts, advanced, add: add.filter(name => !tabs.has(parts[name]?.tab?.id ?? "")) };
}

export function ticked(text: string, { line, words, checked }: { readonly line: number; readonly words: string; readonly checked: boolean }): string | null {
  const lines = text.split("\n"), found = /^((?:\s|>)*(?:[-*+]|\d{1,9}[.)])\s+\[)[^\]](\].*)$/s.exec(lines[line] ?? "");
  if (!found || !found[2]!.includes(words)) return null;
  lines[line] = `${found[1]}${checked ? "x" : " "}${found[2]}`;
  return lines.join("\n");
}

export interface Trail { readonly among: readonly Key[]; readonly anchor: Key }
export function along({ among, anchor }: Trail, step: 1 | -1): Key | null {
  const at = among.indexOf(anchor);
  return at < 0 ? null : among[at + step] ?? null;
}

export type Command = "next" | "previous" | "up" | "down" | "back" | "forward" | "step" | "actions" | "undo";
export interface Press { readonly key: string; readonly alt?: boolean; readonly mod?: boolean; readonly shift?: boolean; readonly composing?: boolean; readonly prevented?: boolean }
export function commandOf({ key, alt, mod, shift, composing, prevented }: Press, inside: "page" | "row" | "text" | "blank"): Command | null {
  if (prevented || composing || shift || inside === "text") return null;
  if (inside === "blank") return mod && !alt && key === "Enter" ? "step" : null;
  if (mod && !alt) return key === "Enter" ? "step" : key.toLowerCase() === "k" ? "actions" : key.toLowerCase() === "z" ? "undo" : null;
  if (!alt || mod) return null;
  if (key === "ArrowLeft") return "back";
  if (key === "ArrowRight") return "forward";
  return key === "ArrowDown" ? inside === "row" ? "down" : "next" : key === "ArrowUp" ? inside === "row" ? "up" : "previous" : null;
}

export function changed(list: readonly unknown[], { add = [], remove = [] }: { readonly add?: readonly unknown[]; readonly remove?: readonly unknown[] }): readonly unknown[] {
  const members = new Map(list.map(one => [JSON.stringify(one), one]));
  for (const one of remove) members.delete(JSON.stringify(one));
  for (const one of add) if (!members.has(JSON.stringify(one))) members.set(JSON.stringify(one), one);
  return [...members.values()];
}
