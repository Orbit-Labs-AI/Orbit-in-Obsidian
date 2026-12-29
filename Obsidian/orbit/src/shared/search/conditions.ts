import type { Condition, Wrong } from "./types.ts";

const scopes = {
  path: { zh: "路径", en: "Path" },
  file: { zh: "文件名", en: "File name" },
  content: { zh: "内容", en: "Content" },
  line: { zh: "同一行", en: "On one line" },
  block: { zh: "同一块", en: "In one block" },
  section: { zh: "同一小节", en: "In one section" },
  task: { zh: "任务", en: "Task" },
  "task-todo": { zh: "未完成的任务", en: "Open task" },
  "task-done": { zh: "已完成的任务", en: "Completed task" },
  tag: { zh: "标签", en: "Tag" },
  "match-case": { zh: "区分大小写", en: "Match case" },
  "ignore-case": { zh: "不区分大小写", en: "Ignore case" },
  heading: { zh: "标题", en: "Heading" },
  links: { zh: "链接到", en: "Links to" },
  "linked-from": { zh: "被这篇笔记链接", en: "Linked from" },
} as const;

export type Scope = keyof typeof scopes;
interface Range { readonly from: number; readonly to: number }
export type Expression = Range & (
  | { kind: "term"; value: string; form: "word" | "quoted" | "pattern" }
  | { kind: "all" | "any"; parts: Expression[] }
  | { kind: "not" | "group"; part: Expression }
  | { kind: "scope"; scope: Scope; part: Expression }
  | { kind: "property"; key: string; compare: string; part: Expression | null }
);

export class Problem {
  readonly wrong: Wrong;

  constructor(at: number, open: boolean, zh: string, en: string) {
    this.wrong = { at, open, says: { zh, en } };
  }
}

class Reader {
  readonly #words: string;
  #at = 0;

  constructor(words: string) { this.#words = words; }

  #spaces() {
    while (/\s/.test(this.#words[this.#at] ?? "")) this.#at++;
  }

  #or() {
    return this.#words.startsWith("OR", this.#at) && /[\s()]|^$/.test(this.#words[this.#at + 2] ?? "");
  }

  #end() {
    const c = this.#words[this.#at];
    return !c || c === ")" || c === "]";
  }

  #series(depth: number, property: boolean): Expression {
    const from = this.#at, options: Expression[] = [];
    for (;;) {
      const parts: Expression[] = [];
      while (!this.#end() && !this.#or()) {
        parts.push(this.#one(depth, property));
        this.#spaces();
      }
      if (!parts.length) throw new Problem(this.#at, this.#at === this.#words.length, "这里还需要一个搜索条件。", "Add a search condition here.");
      options.push(parts.length === 1 ? parts[0]! : { kind: "all", parts, from: parts[0]!.from, to: parts[parts.length - 1]!.to });
      if (!this.#or()) break;
      this.#at += 2;
      this.#spaces();
    }
    return options.length === 1 ? options[0]! : { kind: "any", parts: options, from, to: options[options.length - 1]!.to };
  }

  #close(end: string, from: number) {
    if (this.#words[this.#at] !== end) throw new Problem(from, this.#at === this.#words.length, "这里需要配对的 " + end + "。", "Close this with " + end + ".");
    this.#at++;
  }

  #delimited(delimiter: string) {
    const from = this.#at++, pattern = delimiter === "/";
    let value = "", inClass = false;
    while (this.#at < this.#words.length) {
      const c = this.#words[this.#at++]!;
      if (c === delimiter && !inClass) return value;
      if (c === "\\" && this.#at < this.#words.length) {
        value += (pattern ? "\\" : "") + this.#words[this.#at++]!;
      } else {
        if (pattern && c === "[") inClass = true;
        if (pattern && c === "]") inClass = false;
        value += c;
      }
    }
    throw new Problem(from, true, pattern ? "请用 / 结束正则表达式。" : "请补上右引号。", pattern ? "End the regular expression with /." : "Close the quotation marks.");
  }

  #property(depth: number): Expression {
    const from = this.#at++;
    this.#spaces();
    const start = this.#at;
    while (this.#at < this.#words.length && !/[:\]]/.test(this.#words[this.#at]!)) this.#at++;
    const key = this.#words.slice(start, this.#at).trim();
    if (!key) throw new Problem(start, this.#at === this.#words.length, "请填写属性名称。", "Give the property a name.");
    let compare = "", part: Expression | null = null;
    if (this.#words[this.#at] === ":") {
      this.#at++;
      this.#spaces();
      if (/[<>]/.test(this.#words[this.#at] ?? "")) {
        compare = this.#words[this.#at++]!;
        this.#spaces();
      }
      if (this.#words[this.#at] !== "]" || compare) part = this.#series(depth + 1, true);
    }
    this.#close("]", from);
    return { kind: "property", key, compare, part, from, to: this.#at };
  }

  #one(depth: number, property: boolean): Expression {
    if (depth > 64) throw new Problem(this.#at, false, "搜索条件嵌套太深，请减少几层。", "Use fewer nested search conditions.");
    const from = this.#at, first = this.#words[from];
    if (this.#end()) throw new Problem(from, !first, "请补充要找的内容。", "Add what to look for.");
    if (first === "(") {
      this.#at++;
      this.#spaces();
      const part = this.#series(depth + 1, property);
      this.#close(")", from);
      return { kind: "group", part, from, to: this.#at };
    }
    if (first === "[") return this.#property(depth);
    if (!property && first === "-") {
      this.#at++;
      this.#spaces();
      const part = this.#one(depth + 1, false);
      return { kind: "not", part, from, to: this.#at };
    }
    if (first === '"' || first === "/") {
      const value = this.#delimited(first);
      return { kind: "term", form: first === "/" ? "pattern" : "quoted", value, from, to: this.#at };
    }
    if (!property) {
      const field = /^([a-z-]+):/i.exec(this.#words.slice(from));
      const scope = field?.[1]?.toLowerCase() as Scope | undefined;
      if (field && scope && Object.hasOwn(scopes, scope)) {
        this.#at += field[0].length;
        this.#spaces();
        const part = this.#one(depth + 1, false);
        return { kind: "scope", scope, part, from, to: this.#at };
      }
    }
    let value = "";
    while (this.#at < this.#words.length && !/[\s()[\]"]/.test(this.#words[this.#at]!)) {
      if (this.#words[this.#at] === "\\") {
        this.#at++;
        if (this.#at === this.#words.length) throw new Problem(this.#at - 1, true, "反斜线后还需要一个字符。", "Add a character after the backslash.");
      }
      value += this.#words[this.#at++]!;
    }
    return { kind: "term", form: "word", value, from, to: this.#at };
  }

  read() {
    this.#spaces();
    if (this.#at === this.#words.length) return null;
    const expression = this.#series(0, false);
    if (this.#at !== this.#words.length) throw new Problem(this.#at, false, "这里多了一个右括号。", "Remove the unmatched closing bracket.");
    return expression;
  }
}

function condition(words: string, term: Expression): Condition {
  const { from, to } = term, not = term.kind === "not";
  const expr = not ? term.part : term;
  const field = expr.kind === "scope" ? scopes[expr.scope] : expr.kind === "property" ? { zh: "属性", en: "Property" }
    : expr.kind === "term" && expr.form === "pattern" ? { zh: "正则表达式", en: "Regular expression" } : { zh: "查找", en: "Find" };
  const value = words.slice(expr.kind === "scope" ? expr.part.from : expr.from, to);
  return { from, to, not, says: { zh: field.zh + "：" + value, en: field.en + ": " + value } };
}

export function termPattern({ value, form, from }: Extract<Expression, { kind: "term" }>, matchCase: boolean): RegExp | null {
  if (!value) return null;
  try {
    const pattern = form === "pattern" ? value : value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(pattern, matchCase ? "gm" : "gim");
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Problem(from, false, "请检查这个正则表达式的写法。", "Check this regular expression.");
  }
}

export function sourceName(part: Expression): string {
  if (part.kind !== "term" || part.form === "pattern") {
    throw new Problem(part.from, false, "请填写一篇笔记的名称或路径。", "Give the name or path of one note.");
  }
  return part.value;
}

function validate(expr: Expression, matchCase: boolean): void {
  if ("parts" in expr) {
    for (const part of expr.parts) validate(part, matchCase);
  } else if (expr.kind === "term") {
    termPattern(expr, matchCase);
  } else if (expr.kind === "scope") {
    if (expr.scope === "linked-from") sourceName(expr.part);
    else if (expr.scope !== "tag") validate(expr.part, expr.scope === "match-case" || (expr.scope !== "ignore-case" && matchCase));
  } else if (expr.part) validate(expr.part, matchCase);
}

function question(words: string) {
  const expression = new Reader(words).read();
  const terms = !expression ? [] : expression.kind === "all" ? expression.parts : [expression];
  const rest = terms.filter(t => t.kind !== "term" || t.form !== "word");
  const free = rest.length < terms.length ? terms.flatMap(t => t.kind === "term" && t.form !== "pattern" ? [t.value] : []).join(" ") : "";
  return { expression, terms, rest, free };
}

export function freeWords(words: string, matchCase: boolean): string {
  try {
    const { expression, free } = question(words);
    if (expression && free) validate(expression, matchCase);
    return free;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return "";
  }
}

export function conditions(words: string) {
  const { expression, terms, rest, free } = question(words);
  const names = rest.length ? "" : words.trim();
  const bound: Expression | null = rest.length ? { kind: "all", parts: rest, from: rest[0]!.from, to: rest.at(-1)!.to } : null;
  return { expression, bound, free, names, conditions: terms.map(t => condition(words, t)) };
}
