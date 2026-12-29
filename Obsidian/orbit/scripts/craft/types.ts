import * as ts from "typescript/ast";
import type { Checker } from "typescript/sync";
import { lineOf, type Source, type Spot } from "./source.ts";

const changers = new Set(["add", "set", "delete", "clear", "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);

export function looseTypes({ file, tree }: Source): Spot[] {
  const found: Spot[] = [];
  const walk = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) found.push({ file, line: lineOf(tree, node), what: "any" });
    if ((ts.isAsExpression(node) || ts.isTypeAssertion(node)) && node.type.kind === ts.SyntaxKind.UnknownKeyword
      && (ts.isAsExpression(node.parent) || ts.isTypeAssertion(node.parent) || ts.isParenthesizedExpression(node.parent) && ts.isAsExpression(node.parent.parent))) {
      found.push({ file, line: lineOf(tree, node), what: "a cast through unknown" });
    }
    node.forEachChild(walk);
  };
  walk(tree);
  for (const { 1: what, index } of tree.text.matchAll(/(?:\/\/|\/\*)[ \t*]*(@ts-(?:ignore|expect-error|nocheck))\b/g)) {
    found.push({ file, line: tree.getLineAndCharacterOfPosition(index).line + 1, what: what! });
  }
  return found;
}

function root(node: ts.Expression): ts.Identifier | undefined {
  while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression;
  return ts.isIdentifier(node) ? node : undefined;
}

function changed(node: ts.Node): ts.Expression | undefined {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && changers.has(node.expression.name.text)) return node.expression.expression;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    && !ts.isIdentifier(node.left)) return node.left;
  if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && !ts.isIdentifier(node.operand)
    && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) return node.operand;
  if (ts.isDeleteExpression(node)) return node.expression;
}

/** Every `let` at the top of a file, and each constant there that a function changes. What is filled while the file loads stays as it is. */
export function looseState(checker: Checker, sources: readonly Source[]): Spot[] {
  const found: Spot[] = [], held: { source: Source; name: ts.Identifier; by: ts.Identifier }[] = [];
  for (const source of sources) {
    const { file, tree } = source, fixed = new Map<string, ts.Identifier>();
    for (const one of tree.statements) if (ts.isVariableStatement(one)) for (const { name } of one.declarationList.declarations) {
      if (!ts.isIdentifier(name)) continue;
      if (one.declarationList.flags & ts.NodeFlags.Const) fixed.set(name.text, name);
      else found.push({ file, line: lineOf(tree, name), what: name.text });
    }
    if (!fixed.size) continue;
    const walk = (node: ts.Node, inside: boolean) => {
      const target = inside ? changed(node) : undefined, by = target && root(target), name = by && fixed.get(by.text);
      if (name) held.push({ source, name, by });
      const within = inside || ts.isFunctionLikeDeclaration(node);
      node.forEachChild(one => walk(one, within));
    };
    walk(tree, false);
  }
  const symbols = checker.getSymbolAtLocation(held.flatMap(one => [one.name, one.by])), told = new Set<ts.Identifier>();
  held.forEach(({ source: { file, tree }, name }, i) => {
    if (told.has(name) || symbols[2 * i]?.id !== symbols[2 * i + 1]?.id) return;
    told.add(name);
    found.push({ file, line: lineOf(tree, name), what: name.text });
  });
  return found;
}
