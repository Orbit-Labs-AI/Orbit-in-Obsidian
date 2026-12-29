import { basename, posix } from "node:path";
import * as ts from "typescript/ast";
import { lineOf, type Source, type Spot } from "./source.ts";

/** What a file loads before it runs itself. `import type` leaves nothing behind; `import { type A }` still loads the file. */
function loads({ file, tree }: Source) {
  const found = new Map<string, number>();
  for (const node of tree.statements) {
    const isType = ts.isImportDeclaration(node) ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword : ts.isExportDeclaration(node) ? node.isTypeOnly : true;
    if (isType || !(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) continue;
    const from = node.moduleSpecifier;
    if (from && ts.isStringLiteralLikeNode(from) && from.text.startsWith(".")) found.set(posix.join(posix.dirname(file), from.text), lineOf(tree, node));
  }
  return found;
}

/** Files that load each other in a circle: which of them runs first depends on who asks first, and the rest finds names that are not there yet. */
export function circles(sources: readonly Source[]): Spot[] {
  const graph = new Map(sources.map(one => [one.file, loads(one)]));
  const back = (start: string): string[] | undefined => {
    const before = new Map<string, string>(), queue = [start];
    for (const file of queue) for (const next of graph.get(file)?.keys() ?? []) {
      if (next === start) {
        const way = [file];
        for (let one = file; one !== start;) way.unshift(one = before.get(one)!);
        return way;
      }
      if (!before.has(next)) { before.set(next, file); queue.push(next); }
    }
  };
  return sources.flatMap(({ file }) => {
    const way = back(file);
    return way ? [{ file, line: graph.get(file)!.get(way[1] ?? file)!, what: [...way, file].map(one => basename(one)).join(" loads ") }] : [];
  });
}
