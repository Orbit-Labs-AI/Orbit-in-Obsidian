import * as ts from "typescript/ast";
import type { Source, Spot } from "./source.ts";

export const dozen = 12, differing = 8, words = 48;
const word = /\/\*[^]*?\*\/|\/\/.*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$#][\w$]*/g;
const keywords = new Set(("abstract as async await break case catch class const continue default delete do else enum export extends false finally for function get if implements"
  + " import in instanceof interface is keyof let new null of override private protected public readonly return satisfies set static super switch this throw true try type"
  + " typeof undefined unknown using var void while with yield string number boolean never any object bigint symbol").split(" "));

type Line = { readonly at: number; readonly id: number; readonly size: number };

const breaks = (text: string) => "\n".repeat(text.split("\n").length - 1);

function linesOf({ tree }: Source, ids: Map<string, number>): Line[] {
  let text = tree.text;
  for (const one of tree.statements.filter(one => ts.isImportDeclaration(one) || ts.isExportDeclaration(one)).reverse()) {
    const from = one.getStart(tree);
    text = text.slice(0, from) + breaks(text.slice(from, one.end)) + text.slice(one.end);
  }
  const alike = text.replace(word, one => {
    const first = one.charCodeAt(0);
    if (first === 47) return breaks(one);
    if (first === 34 || first === 39) return "s";
    if (first === 96) return `s${breaks(one)}`;
    return keywords.has(one) ? one : "_";
  });
  return alike.split("\n").flatMap((line, n) => {
    const plain = line.replace(/^\s+|\s+$|\s+(?=\W)|(?<=\W)\s+/g, "");
    if (!/\w/.test(plain)) return [];
    let id = ids.get(plain);
    if (id === undefined) ids.set(plain, id = ids.size);
    return [{ at: n + 1, id, size: plain.match(/\w+|[^\s\w]/g)!.length }];
  });
}

/** A run of twelve lines that carry something, alike but for its names, standing in two places. */
export function copies(sources: readonly Source[]): Spot[] {
  const ids = new Map<string, number>(), files = sources.map(one => ({ file: one.file, lines: linesOf(one, ids) }));
  const often = new Uint32Array(ids.size);
  for (const { lines } of files) for (const { id } of lines) often[id]!++;
  const seen = new Map<string, { of: number; from: number }[]>();
  files.forEach(({ lines }, of) => {
    let run = 0;
    lines.forEach((line, n) => {
      run = often[line.id]! > 1 ? run + 1 : 0;
      if (run < dozen) return;
      const from = n + 1 - dozen, part = lines.slice(from, n + 1);
      if (new Set(part.map(one => one.id)).size < differing || part.reduce((sum, one) => sum + one.size, 0) < words) return;
      const key = part.map(one => one.id).join(), found = seen.get(key);
      if (found) found.push({ of, from }); else seen.set(key, [{ of, from }]);
    });
  });
  const twins = files.map(() => new Map<number, { of: number; from: number }>());
  for (const places of seen.values()) for (const place of places) {
    const twin = places.find(one => one.of !== place.of || Math.abs(one.from - place.from) >= dozen);
    if (twin) for (let n = 0; n < dozen; n++) if (!twins[place.of]!.has(place.from + n)) twins[place.of]!.set(place.from + n, { of: twin.of, from: twin.from + n });
  }
  return files.flatMap(({ file, lines }, of) => {
    const found: Spot[] = [], marked = [...twins[of]!.keys()].sort((a, b) => a - b);
    for (let start = 0, n = 1; n <= marked.length; n++) {
      const before = twins[of]!.get(marked[n - 1]!)!, next = twins[of]!.get(marked[n]!);
      if (marked[n] === marked[n - 1]! + 1 && next?.of === before.of && next.from === before.from + 1) continue;
      const first = marked[start]!, twin = twins[of]!.get(first)!, there = files[twin.of]!;
      found.push({ file, line: lines[first]!.at, size: n - start, what: `${n - start} lines as in ${there.file}:${there.lines[twin.from]!.at}` });
      start = n;
    }
    return found;
  });
}
