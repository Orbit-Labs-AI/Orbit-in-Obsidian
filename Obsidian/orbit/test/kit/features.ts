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

function lineOf(source: string, at: number | undefined): number {
  return source.slice(0, at ?? source.length).split("\n").length;
}

function tokensOf(source: string): Token[] {
  const tokens: Token[] = [];
  const braces: boolean[] = [];
  let at = 0;
  let template = false;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    return pattern.exec(source);
  };
  while (at < source.length) {
    const afterOperator = OPERATOR.test(tokens.at(-1)?.text ?? "");
    const found: RegExpExecArray | null = template ? take(TEMPLATE) : (afterOperator ? take(REGEXP) : null) ?? take(TOKEN);
    if (!found) throw new Error(`line ${lineOf(source, at)}: a template never ends`);
    const text: string = found[0];
    const { blank, string, word } = found.groups ?? {};
    const opensTemplate: boolean = template && text.endsWith("${");
    const resumes: boolean = !template && text === "}" && braces.pop() === true;
    if (!blank) {
      const type: Token["type"] = opensTemplate
        ? "template-open"
        : resumes
          ? "template-close"
          : string
            ? "string"
            : word
              ? "word"
              : "other";
      tokens.push({ text: resumes ? "" : text, type, at });
    }
    at += text.length;
    if (opensTemplate || (!template && text === "{")) braces.push(template);
    template = resumes || (!template && text === "`");
  }
  return tokens;
}

export interface TaggedCase {
  readonly id: FeatureId;
  readonly line: number;
  readonly title?: string;
  readonly held: boolean;
}

export function taggedFeatures(source: string, visit?: (entry: TaggedCase) => void): FeatureId[] {
  const tokens = tokensOf(source);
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

  for (let start = 0; start < tokens.length; start++) {
    const token = tokens[start]!;
    if (token.type !== "word" || !CALLABLES.has(token.text)) continue;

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
    for (let depth = 0, argument = 0, options = false; index < tokens.length; index++) {
      const current = tokens[index]!;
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
      if (current.type === "template-open" || is(index, "(", "[", "{")) {
        if (++depth === 2) options = current.type === "other" && current.text === "{" && is(index - 1, "(", ",");
      } else if (current.type === "template-close" || is(index, ")", "]", "}")) {
        if (--depth === 0) {
          end = index;
          break;
        }
      } else if (is(index, ",") && depth === 1) {
        argument++;
      }
    }

    if (tokens[end + 1]?.text === "{") continue;
    if (!tagPositions.length) continue;
    const tags = new Set<string>();
    for (const position of tagPositions) read(position, tags);
    for (const id of tags) {
      ids.add(id);
      visit?.({ id: id as FeatureId, line: lineOf(source, token.at), title, held });
    }
  }

  return [...ids].sort() as FeatureId[];
}

export function strayTags(source: string, seen: Iterable<string>): string[] {
  const named = new Set<string>(taggedFeatures(source));
  return [...new Set(seen)].filter(tag => !named.has(tag)).sort();
}
