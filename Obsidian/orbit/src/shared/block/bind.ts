import type {
  Act, Asked, BlockLine, BlockLines, Bound, CellTable, FindingCode, Here, Kind, NamedChoice, NameSpace, NoteAct, TableTarget, Type, Values, ValueType, Words,
} from "../../contracts/component.ts";
import { dayIn, oneDay, span, type Period } from "./days.ts";
import { fieldOf } from "./fields.ts";
import { limits } from "./limits.ts";
import { say } from "./say.ts";
import { choice, name, nameList, number, text, whole, yes } from "./values.ts";
import { words } from "./words.ts";

type Input = NoteAct["inputs"][string];
/** What stands inside `maybe` and `orNull`. */
const inner = (type: Type<unknown>): Type<unknown> => type.of && (type.maybe || type.json["anyOf"]) ? inner(type.of) : type;
const isList = (takes: ValueType<unknown>): boolean => takes.schema["type"] === "array";

const NAMES: Partial<Record<NameSpace, { readonly one: Words; readonly many: Words }>> = {
  project: { one: words("the name of a project", "一个项目名"), many: words("names of projects, with commas", "项目名，用逗号隔开") },
  note: { one: words("the name of a note", "一篇笔记的名字"), many: words("names of notes, with commas", "笔记的名字，用逗号隔开") },
  label: { one: words("a tag", "一个标签"), many: words("tags, with commas", "标签，用逗号隔开") },
  person: { one: words("`me` or the name of one person or agent", "`me`（我），或一个人、一个 Agent 的名字"), many: words("`me`, or names of people and agents, with commas", "`me`（我），或人和 Agent 的名字，用逗号隔开") },
};
/** How an input is written in a line follows from its type in the operation, never from a second description. */
function typeOf({ names, words: label }: Input, type: Type<unknown>): ValueType<unknown> | null {
  const { json, keys, options } = inner(type), { minimum, maximum } = json as Readonly<Record<string, number>>;
  if (names) return json["type"] === "array" ? nameList(names, NAMES[names]?.many ?? label) : name(names, NAMES[names]?.one ?? label);
  if (options) return choice(Object.entries(options).map(([id, words]) => ({ id, words })));
  if (Array.isArray(json["enum"])) return choice((json["enum"] as readonly string[]).map(id => ({ id, words: words(id, id) })));
  if (json["format"] === "date") return oneDay();
  if (json["type"] === "string" && !json["format"] && !keys) return text(Math.min(limits.typed, Number(json["maxLength"] ?? limits.typed)));
  if (json["type"] === "boolean") return yes();
  if (json["type"] === "integer") return whole(minimum!, maximum!);
  return json["type"] === "number" ? number(minimum!, maximum!) : null;
}
/** The lines that the inputs of an operation have. An input that no line can say would vanish without a word, so it fails. */
export const inputLines = ({ inputs, operation }: NoteAct): BlockLines => Object.fromEntries(Object.entries(inputs).map(([id, input]): [string, BlockLine] => {
  const type = (operation.input as Type<unknown>).fields?.[id], takes = type && typeOf(input, type), { words, also, teamOnly } = input;
  if (!takes) throw new Error(`${operation.id}: no line can say ${id}`);
  return [id, { words, takes, ...(also && { also }), ...(teamOnly && { teamOnly }), ...(!type.optional && { needed: true }) }];
}));
export const inputNames = ({ inputs }: NoteAct): readonly NamedChoice[] => Object.entries(inputs).map(([id, { words, also }]) => ({ id, words, ...(also && { also }) }));

/** What an act is made of once every name is found: ids stand where names stood. */
export interface Binding {
  readonly act: NoteAct;
  readonly inputs: Values;
  readonly ask: readonly string[] | undefined;
  /** Whether a person fills something in here, as in a form, or only presses. */
  readonly asks: boolean;
  readonly table: CellTable | null;
  readonly target: TableTarget | null;
  readonly choices: (space: NameSpace) => readonly NamedChoice[] | null;
}
/** Each input stands in one place: given in the block, asked from the person, or left open. */
function roles({ act, inputs, ask, asks }: Binding) {
  const lines = inputLines(act), free = Object.keys(lines).filter(id => !Object.hasOwn(inputs, id)), needed = free.filter(id => lines[id]!.needed);
  const asked = asks ? ask ?? needed : [], left = (id: string): boolean => !asked.includes(id);
  return { lines, asked, open: free.filter(left), missing: needed.filter(left), twice: asked.filter(id => Object.hasOwn(inputs, id)) };
}

export interface Issue { readonly at: string; readonly code: FindingCode; readonly says: Words; readonly to?: string | null }
/** What keeps an act from being bound, from the text alone. */
export function faults(binding: Binding, kind: Kind): readonly Issue[] {
  const { act: { operation: { id }, inputs, rest }, asks } = binding, { asked, missing, twice } = roles(binding);
  const list = (ids: readonly string[], one: (id: string) => string, between: string): string => ids.map(one).join(between), named = (one: string): string => `（${inputs[one]!.words.zh}）`;
  if (twice.length) return twice.map(one => ({
    at: one, code: "together",
    says: words(`“${one}” is filled in here and asked for as well. Keep one of the two.`, `“${one}”在这里已经填好，又放在要填的项里。留一处就行。`),
  }));
  if (missing.length && asks) return [{
    at: "ask", code: "needed", to: `ask: ${[...missing, ...asked].join(", ")}`,
    says: words(`${id} also needs ${missing.join(", ")}. Ask for it, or fill it in with a line of its own.`, `${id} 还需要 ${list(missing, one => one + named(one), "、")}。放进要填的项里，或单独写一行填好。`),
  }];
  if (missing.length) return [{
    at: "does", code: "needed",
    says: words(
      `${id} also needs ${list(missing, one => `\`${one}: …\``, ", ")}. A button asks for nothing: write the line, or make this a \`form\`.`,
      `${id} 还需要 ${list(missing, one => `\`${one}: …\`${named(one)}`, "、")}。按钮不会再问，请补上这一行，或改成 \`form\`（表单）。`,
    ),
  }];
  return asks && !asked.length && !rest ? [nothingToAsk(kind)] : [];
}
const nothingToAsk = ({ name }: Kind): Issue => ({
  at: name, code: "together",
  says: words("Everything is filled in already, so this form would ask for nothing. Write `button` instead.", "所有项都填好了，表单没有要问的。改成 `button`（按钮）就行。"),
});
/** What keeps rows from going into a table: it can't be named, it can't be told from others, or more would be typed than can be sent. */
export function tableFaults({ act, asks, table, target, inputs }: Binding, kind: Kind, at: string, isMeant: boolean): readonly Issue[] {
  const { id } = act.operation, columns = table?.columns ?? [], twice = columns.find((one, i) => columns.indexOf(one) !== i);
  const issue = (code: FindingCode, en: string, zh: string): readonly Issue[] => [{ at, code, says: words(en, zh) }];
  if (act.table && !isMeant) return issue("operation", `${id} writes into a table, and nothing here says which. Make this a \`form\`.`, `${id} 要写进一张表，这里没有写是哪一张。改成 \`form\`（表单）就行。`);
  if (act.table && table && !target) return issue("operation", "Rows can't be added to this table from here.", "从这里不能给这张表加行。");
  if (act.rest?.names !== "column" || !table) return [];
  if (columns.length > limits.fields) return issue("size", `This table has ${columns.length} columns; ${limits.fields} can be filled in.`, `这张表有 ${columns.length} 列，最多能填 ${limits.fields} 列。`);
  if (twice !== undefined) return issue("several", `Two columns of this table are called “${twice}”. Give one of them another name.`, `这张表有两列都叫“${twice}”，给其中一列改个名字。`);
  return asks && columns.every(one => Object.hasOwn(inputs, one)) ? [nothingToAsk(kind)] : [];
}

/** Somebody else's agent may begin to work, so that is asked first; one's own needs no question. */
const wakesOthers = ({ names }: Input, value: unknown, { me }: Here): boolean => names === "person" && [value].flat().some(one => { const [person, agent] = String(one).split("/"); return agent !== undefined && person !== me; });
/** A name as the operation takes it. */
const made = (input: Input, value: unknown): unknown => !input.as ? value : Array.isArray(value) ? value.map(one => input.as!(one)) : input.as(String(value));
const settled = (value: unknown, today: string): unknown => value !== null && typeof value === "object" && !Array.isArray(value) ? span(value as Exclude<Period, null>, today).from : value;

const ONE_LINE = 500;
function askedFor(id: string, { takes, needed, words: label }: BlockLine, here: Here, choices: Binding["choices"]): Asked {
  const most = Math.min(limits.typed, Number(takes.schema["maxLength"] ?? limits.typed)), base = { name: id, label: label[here.language], needed: needed === true, most };
  const among = takes.options ?? (takes.names && choices(takes.names.in));
  if (among) return { ...base, as: "choice", choices: among.map(one => ({ id: one.id, text: one.words?.[here.language] ?? one.id })) };
  const as = ({ day: "day", yes: "yes", whole: "number", number: "number" } as const)[takes.name];
  return { ...base, as: as ?? (most > ONE_LINE ? "long" : "text") };
}

/** The one place where lines become the input of an operation. */
export function bind(binding: Binding, here: Here): Bound {
  const { act, inputs, ask, asks, table, target, choices } = binding, { operation, rest } = act, { lines, asked, open } = roles(binding);
  const given: Record<string, unknown> = {}, further: Record<string, string> = {}, holes: Record<string, unknown> = {}, isInput = (id: string): boolean => Object.hasOwn(lines, id);
  for (const [id, value] of Object.entries(inputs)) {
    if (isInput(id)) given[id] = made(act.inputs[id]!, settled(value, here.today));
    else further[id] = String(value);
  }
  for (const id of asked.filter(isInput)) {
    const input = act.inputs[id]!, hole = `‹${input.words[here.language]}›`;
    holes[id] = made(input, isList(lines[id]!.takes) ? [hole] : hole);
  }
  const fields = asked.filter(isInput).map(id => askedFor(id, lines[id]!, here, choices));
  if (asks && rest?.names === "column" && table) {
    for (const column of ask ?? table.columns.filter(one => !Object.hasOwn(further, one))) {
      const at = table.columns.indexOf(column);
      fields.push(fieldOf(column, table.rows.map(row => row[at] ?? "").filter(Boolean), here.today));
    }
  } else if (rest) for (const blank of asked.filter(id => !isInput(id))) fields.push({ name: blank, label: blank, as: "text", needed: false, most: limits.typed });
  const input = { ...given, ...(rest && { [rest.into]: further }), ...(act.table && target && { [act.table]: target.table }) };
  const nameOf = (key: string): string => target && key === target.table.at ? target.called : here.nameOf(key);
  const agent = Object.entries(inputs).some(([id, value]) => isInput(id) && wakesOthers(act.inputs[id]!, value, here));
  return {
    act: { does: operation.id, with: input, ...(agent && { agent }) },
    name: operation.name, asked: fields, open, says: "says" in operation ? operation.says!({ ...input, ...holes }, here.language, nameOf) : operation.name[here.language],
  };
}

function entered({ as, label }: Asked, line: BlockLine | undefined, raw: string, here: Here): { readonly value: unknown } | { readonly wrong: string } {
  if (as === "day") {
    const day = dayIn(raw, here.today);
    return day ? { value: day } : { wrong: say(here, `“${label}” needs one day, such as ${here.today}.`, `“${label}”要写某一天，例如 ${here.today}。`) };
  }
  if (!line || as !== "number" && as !== "yes") return { value: line && isList(line.takes) ? [raw] : raw };
  const got = line.takes.read(raw);
  return "wrong" in got ? { wrong: `${label}${say(here, ": ", "：")}${got.wrong[here.language]}` } : got;
}
/** What was typed joins what the block gives: only what was asked for, and nothing that is given can be typed over. */
export function fill(act: NoteAct, { act: bound, asked }: Bound, typed: Readonly<Record<string, string>>, here: Here): Act | { readonly wrong: string } {
  const lines = inputLines(act), input: Record<string, unknown> = { ...bound.with }, further: Record<string, string> = {};
  let agent = bound.agent === true;
  if (Object.keys(typed).some(id => !asked.some(field => field.name === id))) return { wrong: say(here, "This form has changed. Look at it again.", "表单刚刚改过，请再看一眼。") };
  for (const field of asked) {
    const raw = (typed[field.name] ?? "").trim(), line = Object.hasOwn(lines, field.name) ? lines[field.name] : undefined;
    if (!raw && field.needed) return { wrong: say(here, `Fill in “${field.label}” first.`, `先填“${field.label}”。`) };
    if (!raw) continue;
    const got = entered(field, line, raw, here);
    if ("wrong" in got) return got;
    if (line) {
      input[field.name] = made(act.inputs[field.name]!, got.value);
      agent ||= wakesOthers(act.inputs[field.name]!, got.value, here);
    } else further[field.name] = String(got.value);
  }
  if (act.rest) input[act.rest.into] = { ...(input[act.rest.into] as Values | undefined), ...further };
  return { ...bound, with: input, ...(agent && { agent }) };
}
