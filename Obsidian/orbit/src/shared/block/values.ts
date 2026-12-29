import type { Filter, JsonSchema, NamedChoice, NameSpace, Taken, ValueType, Words } from "../../contracts/component.ts";
import { limits } from "./limits.ts";
import { find, nearest, same, seek, words } from "./words.ts";

const LONGEST_NAME = 200;
const wrong = (en: string, zh: string, more: { readonly part?: string; readonly propose?: string } = {}): Taken<never> => ({ wrong: words(en, zh), ...more });
const taken = <T>(value: T, loose: boolean): Taken<T> => loose ? { value, loose: true } : { value };
export const UNCLOSED = words("A bracket or quote isn't closed here.", "这里的括号或引号没有写完。");
export const EMPTY = words("Nothing stands after the colon.", "冒号后面还没有写内容。");
const tooMany = (count: number): Taken<never> => wrong(`These are ${count} entries; ${limits.values} fit.`, `这里有 ${count} 项，最多 ${limits.values} 项。`);

/** Without the remark at its end. A `#` inside quotes, or with a letter behind it, belongs to the value. */
export function bare(raw: string): string {
  let quote = "", fresh = true;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if (fresh && (c === '"' || c === "'")) [quote, fresh] = [c, false];
    else if (c === "#" && /^\s?$/u.test(raw[i - 1] ?? "") && /^\s?$/u.test(raw[i + 1] ?? "")) return raw.slice(0, i).trim();
    else fresh = /[\s[,，、]/u.test(c);
  }
  return raw.trim();
}

export const inQuotes = (text: string): string => `"${text.replace(/["\\]/g, "\\$&")}"`;
export function unquote(text: string): string {
  const quote = text[0];
  if (text.length < 2 || (quote !== '"' && quote !== "'") || text.at(-1) !== quote) return text;
  const inner = text.slice(1, -1);
  return quote === "'" ? inner.replaceAll("''", "'") : inner.replace(/\\(["\\])/g, "$1");
}

/** The brackets of a list, which one may write or not. Those of a link belong to its name. */
function unwrap(text: string): string | null {
  const isList = /^\[(?!\[)/.test(text) || /^\[\[\[.*\]\]\]$/s.test(text) || /^\[\[.*\]\s*\]$/s.test(text) && !text.endsWith("]]");
  if (!isList) return text;
  return text.endsWith("]") ? text.slice(1, -1) : null;
}
/** The entries of a list, or null where a bracket or a quote stays open. */
export function items(raw: string): string[] | null {
  const text = unwrap(bare(raw)), found: string[] = [];
  if (text === null) return null;
  let quote = "", depth = 0, from = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === undefined) return null;
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if ((c === '"' || c === "'") && !text.slice(from, i).trim()) quote = c;
    else if (c === "[") depth++;
    else if (c === "]") depth = Math.max(0, depth - 1);
    else if (c === undefined || (!depth && /[,，、]/u.test(c))) {
      const one = text.slice(from, i).trim();
      if (one) found.push(one);
      from = i + 1;
    }
  }
  return found;
}

/** The name itself, however it was marked: in quotes, as a link, with `@` or `#` before it. */
export function plainName(raw: string): string {
  const text = raw.trim(), open = unquote(text);
  if (open !== text && !/^\[\[.*\]\]$/s.test(open)) return open;
  const link = /^!?\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]$/u.exec(open);
  if (link) return link[1]!.split("/").at(-1)!.replace(/\.md$/iu, "").trim();
  return open.replace(/^[@#](?=\S)/u, "").replace(/^[“‘「](.*)[”’」]$/su, "$1");
}

/** What a reader of YAML would take for something else than text. */
const needsQuotes = (text: string): boolean =>
  text === "" || text !== text.trim() || /^[-?:,[\]{}#&*!|>'"%@`]|: |:$| #|[\n\t]/u.test(text)
  || /^(?:true|false|yes|no|on|off|null|~|[-+.\d][-+.\d_:exo]*|0[xo][\da-f]+|[-+]?\.(?:inf|nan))$/iu.test(text);
export const quoted = (text: string): string => needsQuotes(text) ? inQuotes(text) : text;
export const splits = (text: string): boolean => /[,，、[\]]/u.test(text);
export function listed(texts: readonly string[]): string {
  const misread = (text: string): boolean => splits(text) || /^not /iu.test(text);
  if (!texts.some(text => misread(text) || needsQuotes(text) && texts.length > 1)) return texts.map(quoted).join(", ");
  return `[${texts.map(text => misread(text) ? inQuotes(text) : quoted(text)).join(", ")}]`;
}

const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/u;
/** Joiners that a picture or a script needs to be written at all. */
const JOINS = /(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?|\p{Script=Arabic}|\p{Script=Devanagari})\u200d|[\ufe0e\ufe0f]/gu;
export const unseen = (text: string): boolean => UNSEEN.test(text.replace(JOINS, ""));

export const text = (max: number = LONGEST_NAME): ValueType<string> => ({
  name: "text", says: words(`text of at most ${max} characters`, `文字，最多 ${max} 个字`), schema: { type: "string", maxLength: max },
  read(raw) {
    const value = unquote(raw.trim());
    if (value.length > max) return wrong(`This text has ${value.length} characters; ${max} fit.`, `这段文字有 ${value.length} 个字，最多 ${max} 个。`);
    if (unseen(value)) return wrong("There are invisible characters in this text. Type it again.", "这段文字里有看不见的字符，请重新输入。");
    return { value };
  },
  write: quoted,
});

export const ALONE = (name: string): Words => words(
  `“${name}” is about several people. In a space of your own there are only you and your agents.`,
  `“${name}”用在几个人一起的空间。这里只有你和你的 Agent。`,
);

export interface Option {
  readonly id: string;
  readonly words: Words;
  readonly also?: readonly string[];
  /** Words that people write here and that mean something else than this option: said, never guessed. */
  readonly not?: { readonly names: readonly string[]; readonly says: Words };
}
export type Options = readonly Option[];
const optionsSaid = (options: Options): Words => words(
  options.map(one => `\`${one.id}\``).join(", "),
  options.map(one => one.words.zh === one.id ? `\`${one.id}\`` : `\`${one.id}\`（${one.words.zh}）`).join("、"),
);
function pick(raw: string, options: Options): Taken<string> {
  const name = plainName(raw), hit = find(name, options);
  if (hit) return taken(hit.hit.id, !hit.exact || raw !== name);
  const told = options.find(one => one.not?.names.some(other => same(other) === same(name)))?.not;
  if (told) return { wrong: told.says, part: raw, drop: true };
  const near = nearest(name, options), all = optionsSaid(options);
  return wrong(`“${name}” isn't one of ${all.en}.`, `没有“${name}”，可以写：${all.zh}。`, { part: raw, ...(near && { propose: near.id }) });
}

export const choice = (options: Options): ValueType<string> => {
  const all = optionsSaid(options);
  return {
    name: "choice", says: words(`one of: ${all.en}`, `其中一个：${all.zh}`), options, schema: { type: "string", enum: options.map(one => one.id) },
    read: raw => pick(bare(raw), options),
    write: id => id,
  };
};

const NOT = /^(?:not(?:\s*:)?\s+|!=\s*|!\s*|不是\s*|除了\s*|非\s+)/iu;
const NONE = new Set(["none", "nothing", "empty", "null", "无", "没有", "空"]);
export const isNone = (raw: string): boolean => NONE.has(same(raw));
export const nothing: NamedChoice = { id: "none", words: words("none", "无") };

/** Several entries, of which any fits; with `not` before them, none may. */
function readFilter(raw: string, one: (item: string) => Taken<string>): Taken<Filter> {
  const body = bare(raw), not = NOT.exec(body)?.[0], parts = items(not === undefined ? body : body.slice(not.length));
  if (!parts) return { wrong: UNCLOSED };
  if (!parts.length) return { wrong: EMPTY };
  if (parts.length > limits.values) return tooMany(parts.length);
  const found = new Set<string | null>();
  let loose = not !== undefined && !not.startsWith("not ");
  for (const part of parts) {
    if (isNone(part)) {
      found.add(null);
      loose ||= part !== nothing.id;
      continue;
    }
    if (NOT.test(part)) return wrong("“not” stands once, in front of all entries.", "“not” 只写一次，放在所有项的最前面。", { part });
    const got = one(part);
    if ("wrong" in got) return got;
    found.add(got.value);
    loose ||= got.loose === true;
  }
  return taken<Filter>(not === undefined ? [...found] : { not: [...found] }, loose);
}
const entries = (filter: Filter): readonly unknown[] => "not" in filter ? filter.not : filter as readonly unknown[];
function writeFilter(filter: Filter): string {
  const all = entries(filter).map(one => one === null ? null : String(one));
  const body = all.includes(null) ? all.map(one => one === null ? nothing.id : splits(one) ? inQuotes(one) : quoted(one)).join(", ") : listed(all as string[]);
  return "not" in filter ? `not ${body}` : body;
}
const filterSchema = (item: JsonSchema): JsonSchema => {
  const each = { type: "array", items: { anyOf: [item, { type: "null" }] }, maxItems: limits.values };
  return { anyOf: [each, { type: "object", properties: { not: each }, required: ["not"], additionalProperties: false }] };
};

export const choices = (options: Options): ValueType<Filter> => {
  const all = optionsSaid(options);
  return {
    name: "choices", options,
    says: words(`one or more of: ${all.en}; \`not …\` leaves them out, \`none\` means that nothing is there`, `一个或几个：${all.zh}；\`not …\` 是排除，\`none\` 是没有`),
    schema: filterSchema({ type: "string", enum: options.map(one => one.id) }),
    read: raw => readFilter(raw, item => pick(item, options)),
    write: writeFilter,
  };
};

/** Names that each reader fills in for himself, and the note in which the block stands. */
export const PEOPLE = [{ id: "me", words: words("me", "我") }, { id: "my agents", words: words("my agents", "我的 Agent") }] as const;
export const THIS_NOTE = { id: "this note", words: words("this note", "本页"), also: ["这篇笔记", "当前笔记", "this page"] } as const;
const special = (space: NameSpace): readonly NamedChoice[] => space === "person" ? PEOPLE : space === "note" ? [THIS_NOTE] : [];

const LONG_NAME = { en: "This name is too long.", zh: "这个名字太长了。" };
const HIDDEN_NAME = { en: "There are invisible characters in this name. Type it again.", zh: "这个名字里有看不见的字符，请重新输入。" };
const nameFault = (name: string): Words | null => name.length > LONGEST_NAME ? LONG_NAME : unseen(name) ? HIDDEN_NAME : null;

export const names = (space: NameSpace, says: Words): ValueType<Filter> => {
  const isName = (one: unknown): one is string => typeof one === "string" && !special(space).some(other => other.id === one);
  return {
    name: "names", says, schema: filterSchema({ type: "string", maxLength: LONGEST_NAME }),
    names: {
      in: space, of: filter => entries(filter).filter(isName),
      with(filter, to) {
        const all = entries(filter).map(one => isName(one) ? to(one) : one) as (string | null)[];
        return "not" in filter ? { not: all } : all;
      },
    },
    read: raw => readFilter(raw, item => {
      const name = plainName(item), known = name === unquote(item) || !/^["']/.test(item) ? find(name, special(space)) : null;
      if (known) return taken(known.hit.id, !known.exact);
      const fault = nameFault(name);
      return fault ? { wrong: fault, part: item.slice(0, LONGEST_NAME) } : { value: name };
    }),
    write: writeFilter,
  };
};

export const name = (space: NameSpace, says: Words): ValueType<string> => ({
  name: "name", says, schema: { type: "string", maxLength: LONGEST_NAME },
  names: { in: space, of: value => [value], with: (value, to) => to(value) },
  read(raw) {
    const value = plainName(bare(raw)), fault = nameFault(value);
    return fault ? { wrong: fault } : { value };
  },
  write: quoted,
});

export const nameList = (space: NameSpace, says: Words): ValueType<readonly string[]> => ({
  name: "nameList", says, schema: { type: "array", items: { type: "string", maxLength: LONGEST_NAME }, maxItems: limits.values },
  names: { in: space, of: value => value, with: (value, to) => value.map(to) },
  read(raw) {
    const parts = items(raw);
    if (!parts) return { wrong: UNCLOSED };
    if (!parts.length) return { wrong: EMPTY };
    if (parts.length > limits.values) return tooMany(parts.length);
    const value = parts.map(plainName);
    for (const [i, one] of value.entries()) {
      const fault = nameFault(one);
      if (fault) return { wrong: fault, part: parts[i]! };
    }
    return { value };
  },
  write: listed,
});

export const yes = (): ValueType<boolean> => ({
  name: "yes", says: words("`yes` or `no`", "`yes`（是）或 `no`（否）"), schema: { type: "boolean" },
  read(raw) {
    const key = same(unquote(bare(raw)));
    if (/^(?:yes|true|on|1|y|是|有|对|开)$/u.test(key)) return taken(true, key !== "yes");
    if (/^(?:no|false|off|0|n|否|没有|不|关)$/u.test(key)) return taken(false, key !== "no");
    return wrong("Write yes or no here.", "这里写 yes（是）或 no（否）。");
  },
  write: value => value ? "yes" : "no",
});

const digits = (raw: string): string => unquote(bare(raw)).normalize("NFKC");
export const whole = (min: number, max: number, all = false): ValueType<number | "all"> => ({
  name: "whole",
  says: words(`a whole number from ${min} to ${max}${all ? ", or `all`" : ""}`, `${min} 到 ${max} 的整数${all ? "，或 `all`（全部）" : ""}`),
  schema: all ? { anyOf: [{ type: "integer", minimum: min, maximum: max }, { const: "all" }] } : { type: "integer", minimum: min, maximum: max },
  read(raw) {
    const text = digits(raw), value = Number(text);
    if (all && ["all", "全部", "所有"].includes(same(text))) return taken("all", text !== "all");
    if (/^-?\d{1,15}$/.test(text) && value >= min && value <= max) return { value };
    return wrong(`Write a whole number from ${min} to ${max} here${all ? ", or all" : ""}.`, `这里写 ${min} 到 ${max} 的整数${all ? "，或者 all（全部）" : ""}。`);
  },
  write: String,
});

const NUMBER = "-?\\d{1,15}(?:\\.\\d{1,9})?";
export const number = (min: number, max: number): ValueType<number> => ({
  name: "number", says: words(`a number from ${min} to ${max}`, `${min} 到 ${max} 的数`), schema: { type: "number", minimum: min, maximum: max },
  read(raw) {
    const text = digits(raw), value = Number(text);
    return new RegExp(`^${NUMBER}$`).test(text) && value >= min && value <= max ? { value } : wrong(`Write a number from ${min} to ${max} here.`, `这里写 ${min} 到 ${max} 的数。`);
  },
  write: String,
});

export interface Amount { readonly from?: number; readonly to?: number }
const EXACTLY = new RegExp(`^(${NUMBER})$`);
const AT_LEAST = new RegExp(`^(at least|from|>=|≥|至少|不少于)\\s*(${NUMBER})$`);
const AT_MOST = new RegExp(`^(at most|up to|<=|≤|至多|不超过)\\s*(${NUMBER})$`);
const BETWEEN = new RegExp(`^(${NUMBER})\\s*(to|\\.\\.|~|至|到)\\s*(${NUMBER})$`);
export const amount = (): ValueType<Amount> => ({
  name: "amount", says: words("a number or a span: `3`, `at least 3`, `at most 5`, `3 to 5`", "一个数或一段范围：`3`、`at least 3`（至少）、`at most 5`（至多）、`3 to 5`"),
  schema: { type: "object", properties: { from: { type: "number" }, to: { type: "number" } }, additionalProperties: false },
  read(raw) {
    const text = digits(raw).toLowerCase();
    const [, one] = EXACTLY.exec(text) ?? [], [, least, from] = AT_LEAST.exec(text) ?? [], [, most, to] = AT_MOST.exec(text) ?? [], [, low, dash, high] = BETWEEN.exec(text) ?? [];
    if (one) return { value: { from: Number(one), to: Number(one) } };
    if (from) return taken({ from: Number(from) }, least !== "at least");
    if (to) return taken({ to: Number(to) }, most !== "at most");
    if (low && Number(low) <= Number(high)) return taken({ from: Number(low), to: Number(high) }, dash !== "to");
    return wrong("Write a number or a span, such as 3, at least 3, at most 5 or 3 to 5.", "这里写一个数或一段范围，例如 3、at least 3、at most 5、3 to 5。");
  },
  write({ from, to }) {
    if (from === to) return String(from);
    return to === undefined ? `at least ${from}` : from === undefined ? `at most ${to}` : `${from} to ${to}`;
  },
});

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const id = (): ValueType<string> => ({
  name: "id", says: words("the ID of an item", "条目的编号"), schema: { type: "string", pattern: ID.source },
  read(raw) {
    const value = unquote(bare(raw));
    return ID.test(value) ? { value } : wrong("This is not a valid ID. Copy the item’s link to get its ID.", "这不是有效的编号，可以从条目的链接里复制。");
  },
  write: value => value,
});
