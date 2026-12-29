import * as ts from "typescript/ast";
import type { Source, Spot } from "./source.ts";

export const dozen = 12, differing = 8, words = 48;
const token = /\/\*[^]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[\p{ID_Start}$_#][\p{ID_Continue}$]*|\d[\w.]*|\n|[^\s]/gu;
const keywords = new Set(("abstract as async await break case catch class const continue default delete do else enum export extends false finally for function get if implements"
  + " import in instanceof interface is keyof let new null of override private protected public readonly return satisfies set static super switch this throw true try type"
  + " typeof undefined unknown using var void while with yield string number boolean never any object bigint symbol").split(" "));

type Line = { readonly at: number; readonly id: number; readonly size: number };

function linesOf({ tree }: Source, ids: Map<string, number>): Line[] {
  const head = tree.statements.filter(one => ts.isImportDeclaration(one) || ts.isExportDeclaration(one)).map(one => [one.getStart(tree), one.end] as const);
  const lines: Line[] = [];
  let at = 1, held: string[] = [], skip = 0;
  const close = () => {
    if (held.some(one => /[\p{L}\d_"'`]/u.test(one))) {
      const text = held.join(" ");
      let id = ids.get(text);
      if (id === undefined) ids.set(text, id = ids.size);
      lines.push({ at, id, size: held.length });
    }
    held = [];
  };
  for (const { 0: text, index } of tree.text.matchAll(token)) {
    if (text === "\n") { close(); at++; continue; }
    while (skip < head.length && index >= head[skip]![1]) skip++;
    const comment = text.startsWith("//") || text.startsWith("/*");
    if (!comment && !(skip < head.length && index >= head[skip]![0])) held.push(/^[\p{ID_Start}$_#]/u.test(text) && !keywords.has(text) ? "_" : /^["'`]/.test(text) ? "s" : text);
    if (text.includes("\n")) { if (!comment) close(); at += text.split("\n").length - 1; }
  }
  close();
  return lines;
}

/** A run of twelve lines that carry something, alike but for its names, standing in two places. */
export function copies(sources: readonly Source[]): Spot[] {
  const ids = new Map<string, number>(), files = sources.map(one => ({ file: one.file, lines: linesOf(one, ids) }));
  const seen = new Map<string, { of: number; from: number }[]>();
  files.forEach(({ lines }, of) => {
    for (let from = 0; from + dozen <= lines.length; from++) {
      const part = lines.slice(from, from + dozen);
      if (new Set(part.map(one => one.id)).size < differing || part.reduce((sum, one) => sum + one.size, 0) < words) continue;
      const key = part.map(one => one.id).join(), found = seen.get(key);
      if (found) found.push({ of, from }); else seen.set(key, [{ of, from }]);
    }
  });
  const twins = files.map(() => new Map<number, { of: number; from: number }>());
  for (const places of seen.values()) for (const place of places) {
    const twin = places.find(one => one.of !== place.of || Math.abs(one.from - place.from) >= dozen);
    if (twin) for (let n = 0; n < dozen; n++) if (!twins[place.of]!.has(place.from + n)) twins[place.of]!.set(place.from + n, { of: twin.of, from: twin.from + n });
  }
  return files.flatMap(({ file, lines }, of) => {
    const found: Spot[] = [], marked = [...twins[of]!.keys()].sort((a, b) => a - b);
    for (let start = 0, n = 1; n <= marked.length; n++) {
      if (marked[n] === marked[n - 1]! + 1) continue;
      const first = marked[start]!, twin = twins[of]!.get(first)!, there = files[twin.of]!;
      found.push({ file, line: lines[first]!.at, size: n - start, what: `${n - start} lines as in ${there.file}:${there.lines[twin.from]!.at}` });
      start = n;
    }
    return found;
  });
}
