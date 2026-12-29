import { conditions, Problem, type Expression, type Scope } from "./conditions.ts";
import { blockKinds, type Fit, type ReadQuestion, type Sheet, type Span } from "./types.ts";

interface Source {
  sheet: Sheet;
  linkedFrom: (path: string) => readonly string[];
}
interface Area {
  value: string;
  offset: number;
  field: "title" | "text" | null;
}
type Match = (source: Source, area?: Area) => Fit | null;
type Term = Extract<Expression, { kind: "term" }>;
const yes: Fit = { title: [], text: [] };
const no: Match = () => null;
const metadata = (value: string): Area => ({ value, field: null, offset: 0 });
const fileName = (sheet: Sheet) => sheet.path?.slice(sheet.path.lastIndexOf("/") + 1) ?? sheet.title;
const key = (value: string) => value.normalize("NFC").toLowerCase();

function combine(found: Fit[], all = false): Fit | null {
  if (!found.length) return all ? yes : null;
  if (found.length === 1) return found[0]!;
  const title: Span[] = [], text: Span[] = [];
  for (const hit of found) {
    for (const span of hit.title) title.push(span);
    for (const span of hit.text) text.push(span);
  }
  return { title, text };
}

function ordered(spans: readonly Span[]) {
  if (spans.length < 2) return spans;
  return spans.slice().sort((a, b) => a.from - b.from || a.to - b.to)
    .filter((span, i, sorted) => !i || sorted[i - 1]!.from !== span.from || sorted[i - 1]!.to !== span.to);
}

function termMatch({ value, form, from }: Term, matchCase: boolean): Match {
  if (!value) return no;
  let expression: RegExp;
  try {
    const pattern = form === "pattern" ? value : value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expression = new RegExp(pattern, matchCase ? "gm" : "gim");
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Problem(from, false, "请检查这个正则表达式的写法。", "Check this regular expression.");
  }
  function find(sheet: Sheet, { field, offset, value }: Area): Fit | null {
    expression.lastIndex = 0;
    let next = expression.exec(value);
    if (!next) return null;
    if (field === null) return yes;
    const spans: Span[] = [];
    do {
      const from = offset + next.index, to = from + next[0].length;
      if (to > from && (field !== "title" || from < sheet.title.length)) {
        spans.push({ from, to: field === "title" ? Math.min(sheet.title.length, to) : to });
      }
      if (!next[0].length) expression.lastIndex++;
      next = expression.exec(value);
    } while (next);
    return field === "title" ? { title: spans, text: [] } : { title: [], text: spans };
  }
  return ({ sheet }, area) => {
    if (area) return find(sheet, area);
    const body = find(sheet, { field: "text", value: sheet.text, offset: 0 });
    const title = find(sheet, { field: "title", value: fileName(sheet), offset: 0 });
    if (body && title) return { title: title.title, text: body.text };
    return body ?? title ?? (sheet.aliases.some(alias => find(sheet, metadata(alias))) ? yes : null);
  };
}

function sections(scope: Scope, match: Match): Match {
  return (source, area) => {
    if (area && area.field !== "text") return null;
    const { text, blocks } = source.sheet;
    const start = area?.offset ?? 0, end = area ? start + area.value.length : text.length;
    const found: Fit[] = [];
    const check = (from: number, to: number) => {
      from = Math.max(start, from);
      to = Math.min(end, to);
      if (from > to) return;
      const result = match(source, { field: "text", value: text.slice(from, to), offset: from });
      if (result) found.push(result);
    };
    if (scope === "line") {
      for (let from = start; from < end;) {
        const next = text.indexOf("\n", from);
        const to = next < 0 ? end : Math.min(end, next);
        check(from, text[to - 1] === "\r" ? to - 1 : to);
        from = to + 1;
      }
    } else {
      let section = 0;
      for (let i = 0; i < blocks.from.length; i++) {
        const from = blocks.from[i]!, to = blocks.to[i]!, kind = blockKinds[blocks.kind[i]!];
        if (from >= end) break;
        if (scope === "section" && kind === "heading") {
          if (section < from) check(section, from);
          section = from;
        } else if (scope === "block" || (scope === "heading" && kind === "heading")
          || (scope === "task" && (kind === "todo" || kind === "done"))
          || (scope === "task-todo" && kind === "todo") || (scope === "task-done" && kind === "done")) {
          check(from, to);
        }
      }
      if (scope === "section" && section < end) check(section, end);
    }
    return combine(found);
  };
}

function property(expr: Extract<Expression, { kind: "property" }>, value: Match | null): Match {
  const name = key(expr.key), term = expr.part?.kind === "term" ? expr.part : null;
  const empty = term?.form === "word" && key(term.value) === "null";
  const compare = expr.compare, bound = term?.value ?? "";
  return source => {
    const props = source.sheet.properties;
    const actual = Object.keys(props).find(k => key(k) === name);
    if (actual === undefined) return null;
    if (!value) return yes;
    const values = props[actual];
    if (empty) return values === null ? yes : null;
    if (!values) return null;
    if (compare) {
      if (!bound || bound.startsWith("=")) return null;
      return values.some(item => {
        const a = Number(item), b = Number(bound);
        const order = Number.isNaN(a) || Number.isNaN(b) ? (item < bound ? -1 : item === bound ? 0 : 1) : a - b;
        return compare === ">" ? order > 0 : order < 0;
      }) ? yes : null;
    }
    return values.some(item => item.length && value(source, metadata(item))) ? yes : null;
  };
}

function compile(expr: Expression, matchCase: boolean, sources: Set<string>): Match {
  const child = (part: Expression) => compile(part, matchCase, sources);
  switch (expr.kind) {
    case "term": return termMatch(expr, matchCase);
    case "group": return child(expr.part);
    case "not": {
      const test = child(expr.part);
      return (source, area) => test(source, area) ? null : yes;
    }
    case "all":
    case "any": {
      const all = expr.kind === "all", tests = expr.parts.map(child);
      return (source, area) => {
        const hits: Fit[] = [];
        for (const test of tests) {
          const hit = test(source, area);
          if (hit) hits.push(hit);
          else if (all) return null;
        }
        return combine(hits, all);
      };
    }
    case "property": return property(expr, expr.part && child(expr.part));
    case "scope": {
      const { scope, part } = expr;
      if (scope === "match-case" || scope === "ignore-case") return compile(part, scope === "match-case", sources);
      if (scope === "tag") {
        if (part.kind !== "term" || part.form === "pattern") return no;
        const normalize = (tag: string) => (matchCase ? tag : key(tag)).replace(/^#/, "");
        const name = normalize(part.value);
        return ({ sheet }) => sheet.tags.some(tag => {
          const actual = normalize(tag);
          return actual === name || actual.startsWith(name + "/");
        }) ? yes : null;
      }
      if (scope === "linked-from") {
        if (part.kind !== "term" || part.form === "pattern") {
          throw new Problem(part.from, false, "请填写一篇笔记的名称或路径。", "Give the name or path of one note.");
        }
        const path = part.value;
        sources.add(path);
        const note = (p: string) => key(p).replace(/\.md$/, "");
        return ({ sheet, linkedFrom }) => sheet.path && linkedFrom(path).some(link => note(link) === note(sheet.path!)) ? yes : null;
      }
      const match = child(part);
      if (scope === "path") return source => source.sheet.path ? match(source, metadata(source.sheet.path)) : null;
      if (scope === "file") return source => match(source, { field: "title", value: fileName(source.sheet), offset: 0 });
      if (scope === "content") return (source, area) => match(source, area ?? { field: "text", value: source.sheet.text, offset: 0 });
      if (scope === "links") return source => source.sheet.links.some(link => match(source, metadata(link))) ? yes : null;
      return sections(scope, match);
    }
  }
}

export const readQuestion: ReadQuestion = (words, matchCase) => {
  try {
    const { expression, bound, free, conditions: terms, names } = conditions(words);
    const sources = new Set<string>();
    const test = expression ? compile(expression, matchCase, sources) : () => yes, binds = bound ? compile(bound, matchCase, sources) : () => yes;
    return {
      conditions: terms, names, free, wrong: null, linkedFrom: [...sources],
      binds: (sheet, linkedFrom) => !!binds({ sheet, linkedFrom }),
      test(sheet, linkedFrom) {
        const hit = test({ sheet, linkedFrom });
        return hit && { title: ordered(hit.title), text: ordered(hit.text) };
      },
    };
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return { conditions: [], names: "", free: "", wrong: error.wrong, binds: () => false, test: () => null };
  }
};
