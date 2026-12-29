export type FeatureId = `${string}.${string}`;

interface Token {
  readonly text: string;
  readonly type: "word" | "string" | "template-open" | "template-close" | "other";
  readonly at: number;
}

const TOKEN = /(?<blank>(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)+)|(?<string>"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*')|(?<word>[\p{ID_Start}$_#][\p{ID_Continue}$]*)|\d[\w.]*|[\s\S]/uy;
const REGEXP = /\/(?![/*])(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/y;
const TEMPLATE = /(?:[^`\\$]|\\[\s\S]|\$(?!\{))*(?:`|\$\{)/y;
const OPERATOR = /^(?:return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield|instanceof|.*[^\w$)\]}"'`]|)$/s;

const CALLABLES = new Set(["test", "it", "describe", "suite"]);
const MODIFIERS = new Set(["only", "skip", "todo", "expectFailure"]);
const NON_CALL_BEFORE = new Set([
  "function", "new", "async", "public", "private", "protected",
  "override", "static", "readonly", "abstract", "declare", "get", "set",
]);
const FORBIDDEN_TAG = /[\s&|!()*]/;
const RESERVED_TAGS = new Set(["and", "or", "not"]);

const OTHER = 0, STRING = 1, WORD = 2, BLANK = 3;
let scanned = OTHER;

const asciiSpace = (c: number) => c === 32 || (c >= 9 && c <= 13);
const asciiWordStart = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 36 || c === 95 || c === 35;
const asciiWordChar = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const asciiWordPart = (c: number) => c === 36 || asciiWordChar(c);
const unicodeSpace = (c: number) => c === 0xa0 || c === 0xfeff || (c >= 0x1680 && c <= 0x3000);

function scanByPattern(source: string, at: number): number {
  TOKEN.lastIndex = at;
  const found = TOKEN.exec(source)!;
  const { blank, string, word } = found.groups ?? {};
  scanned = blank !== undefined ? BLANK : string !== undefined ? STRING : word !== undefined ? WORD : OTHER;
  return at + found[0].length;
}

/** Scans one token of TOKEN and leaves its group in `scanned`; only plain ASCII is read by hand, every other code point goes through the pattern. */
function scan(source: string, at: number): number {
  const length = source.length;
  const first = source.charCodeAt(at);
  if (first > 0x7f) return scanByPattern(source, at);
  if (first === 34 || first === 39) {
    for (let i = at + 1; i < length;) {
      const c = source.charCodeAt(i);
      if (c === first) {
        scanned = STRING;
        return i + 1;
      }
      if (c === 92) i += 2;
      else if (c === 10) break;
      else i++;
    }
    scanned = OTHER;
    return at + 1;
  }
  if (asciiWordStart(first)) {
    let i = at + 1;
    while (i < length && asciiWordPart(source.charCodeAt(i))) i++;
    if (i < length && source.charCodeAt(i) > 0x7f) return scanByPattern(source, at);
    scanned = WORD;
    return i;
  }
  if (first >= 48 && first <= 57) {
    let i = at + 1;
    while (i < length && (asciiWordChar(source.charCodeAt(i)) || source.charCodeAt(i) === 46)) i++;
    scanned = OTHER;
    return i;
  }
  if (asciiSpace(first) || first === 47) {
    let i = at;
    for (;;) {
      const c = source.charCodeAt(i);
      if (asciiSpace(c)) {
        i++;
        continue;
      }
      if (c > 0x7f) {
        if (unicodeSpace(c)) return scanByPattern(source, at);
        break;
      }
      if (c !== 47) break;
      const next = source.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < length && source.charCodeAt(i) !== 10) i++;
        continue;
      }
      if (next === 42) {
        const close = source.indexOf("*/", i + 2);
        if (close < 0) break;
        i = close + 2;
        continue;
      }
      break;
    }
    if (i > at) {
      scanned = BLANK;
      return i;
    }
  }
  scanned = OTHER;
  return at + 1;
}

function lineOf(source: string, at: number | undefined): number {
  return source.slice(0, at ?? source.length).split("\n").length;
}

function tokensOf(source: string): { tokens: Token[]; closerOf: number[]; callables: number[] } {
  const tokens: Token[] = [];
  const closerOf: number[] = [];
  const callables: number[] = [];
  const openers: number[] = [];
  const braces: boolean[] = [];
  let at = 0;
  let template = false;
  while (at < source.length) {
    let text: string;
    if (template) {
      TEMPLATE.lastIndex = at;
      const found = TEMPLATE.exec(source);
      if (!found) throw new Error(`line ${lineOf(source, at)}: a template never ends`);
      text = found[0];
      scanned = OTHER;
    } else if (source.charCodeAt(at) === 47 && OPERATOR.test(tokens.length ? tokens[tokens.length - 1]!.text : "")) {
      REGEXP.lastIndex = at;
      const found = REGEXP.exec(source);
      if (found) {
        text = found[0];
        scanned = OTHER;
      } else {
        text = source.slice(at, scan(source, at));
      }
    } else {
      text = source.slice(at, scan(source, at));
    }
    const opensTemplate: boolean = template && text.endsWith("${");
    const resumes: boolean = !template && text === "}" && braces.pop() === true;
    if (scanned !== BLANK) {
      const type: Token["type"] = opensTemplate
        ? "template-open"
        : resumes
          ? "template-close"
          : scanned === STRING
            ? "string"
            : scanned === WORD
              ? "word"
              : "other";
      tokens.push({ text: resumes ? "" : text, type, at });
      const index = tokens.length - 1;
      closerOf.push(-1);
      if (type === "word") {
        if (CALLABLES.has(text)) callables.push(index);
      } else if (type === "template-open" || text === "(" || text === "[" || text === "{") {
        openers.push(index);
      } else if (type === "template-close" || text === ")" || text === "]" || text === "}") {
        const open = openers.pop();
        if (open !== undefined) closerOf[open] = index;
      }
    }
    at += text.length;
    if (opensTemplate || (!template && text === "{")) braces.push(template);
    template = resumes || (!template && text === "`");
  }
  return { tokens, closerOf, callables };
}

export interface TaggedCase {
  readonly id: string;
  readonly line: number;
  readonly title: string | undefined;
  readonly held: boolean;
}

export function taggedFeatures(source: string, visit?: (entry: TaggedCase) => void): FeatureId[] {
  const { tokens, closerOf, callables } = tokensOf(source);
  const ids = new Set<string>();
  const is = (index: number, ...texts: string[]): boolean => texts.includes(tokens[index]?.text ?? "");

  const read = (from: number, tags: Set<string>): void => {
    const line = lineOf(source, tokens[from]?.at);
    let index = from + 2;
    let plain = is(from + 1, ":") && is(index, "[");
    while (plain && !is(++index, "]")) {
      const token = tokens[index];
      const text = token?.text ?? "";
      plain = token?.type === "string" && !text.includes("\\") && (is(index + 1, "]") || is(++index, ","));
      if (!plain) break;
      const raw = text.slice(1, -1);
      const normalized = raw.toLowerCase();
      if (!raw.length || FORBIDDEN_TAG.test(raw) || RESERVED_TAGS.has(normalized)) {
        throw new Error(`line ${lineOf(source, token?.at)}: invalid test tag ${JSON.stringify(raw)}`);
      }
      tags.add(normalized);
    }
    if (!plain || !is(index + 1, ",", "}")) {
      throw new Error(`line ${line}: write tags as an array of plain strings`);
    }
  };

  for (const start of callables) {
    const token = tokens[start]!;

    let head = start;
    let optional = false;
    while (head >= 2 && tokens[head - 1]?.text === ".") {
      if (tokens[head - 2]?.text === "?") {
        optional = true;
        break;
      }
      if (tokens[head - 2]?.type !== "word") break;
      head -= 2;
    }
    if (optional) continue;

    const before = tokens[head - 1]?.text ?? "";
    if (NON_CALL_BEFORE.has(before) || (before === "*" && tokens[head - 2]?.text === "function")) continue;

    let index = start + 1;
    if (is(index, ".")) {
      const member = tokens[index + 1];
      if (!member || member.type !== "word" || !MODIFIERS.has(member.text)) continue;
      index += 2;
    }
    if (!is(index, "(")) continue;

    const name = tokens[index + 1];
    const title = name?.type === "string" && is(index + 2, ",") ? name.text.slice(1, -1) : undefined;
    let held = is(index - 1, "skip", "todo");
    const tagPositions: number[] = [];
    let end = tokens.length;
    const matched = closerOf[index]!;
    for (let depth = 0, argument = 0, options = false; index < tokens.length; index++) {
      const current = tokens[index]!;
      const text = current.text;
      if (argument < 2 && depth === 2 && options && is(index - 1, "{", ",")) {
        if (is(index, "skip", '"skip"', "'skip'", "todo", '"todo"', "'todo'")) {
          if (!is(index + 1, ":") || !is(index + 2, "false")) held = true;
        } else if (is(index, "tags", '"tags"', "'tags'")) {
          tagPositions.push(index);
        } else if (is(index, "get", "set", "async") && is(index + 1, "tags", '"tags"', "'tags'")) {
          tagPositions.push(index + 1);
        } else if (
          is(index, "[") &&
          (is(index + 1, '"tags"', "'tags'") || (is(index + 1, "`") && tokens[index + 2]?.text === "tags`"))
        ) {
          tagPositions.push(index);
        }
      }
      if (current.type === "template-open" || text === "(" || text === "[" || text === "{") {
        if (++depth === 2) options = current.type === "other" && text === "{" && is(index - 1, "(", ",");
      } else if (current.type === "template-close" || text === ")" || text === "]" || text === "}") {
        if (--depth === 0) {
          end = index;
          break;
        }
      } else if (text === "," && depth === 1) {
        if (++argument === 2 && matched >= 0) {
          end = matched;
          break;
        }
      }
    }

    if (tokens[end + 1]?.text === "{") continue;
    if (!tagPositions.length) continue;
    const tags = new Set<string>();
    for (const position of tagPositions) read(position, tags);
    for (const id of tags) {
      ids.add(id);
      visit?.({ id, line: lineOf(source, token.at), title, held });
    }
  }

  return [...ids].sort() as FeatureId[];
}

export function strayTags(source: string, seen: Iterable<string>): string[] {
  const named = new Set<string>(taggedFeatures(source));
  return [...new Set(seen)].filter(tag => !named.has(tag)).sort();
}
