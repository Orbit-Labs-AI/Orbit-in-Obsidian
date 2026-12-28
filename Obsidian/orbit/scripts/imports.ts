import { globSync, readFileSync } from "node:fs";
import { join, posix, sep } from "node:path";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

export type ImportMode = "static" | "type" | "dynamic" | "require";
export type Import = { name: string; mode: ImportMode; target: string | undefined; reexport: boolean };

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
    || ts.isTypeAssertion(node) || ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

function isPackageLoader(expression: ts.Expression) {
  const callee = unwrap(expression);
  if (ts.isIdentifier(callee)) return callee.text === "require";
  if (!ts.isAccessExpression(callee)) return false;
  const name = ts.isPropertyAccessExpression(callee) ? callee.name.text
    : ts.isStringLiteralLikeNode(callee.argumentExpression) ? callee.argumentExpression.text : undefined;
  if (name === "getBuiltinModule") return true;
  const owner = unwrap(callee.expression);
  return name === "require" && ts.isIdentifier(owner) && ["window", "globalThis", "self", "activeWindow"].includes(owner.text);
}

export function paths(dir: string, pattern: string) {
  return globSync(pattern, { cwd: dir }).map(file => file.split(sep).join("/")).sort();
}

export function imports(api: API, dir: string, file: string, includeUrls = false): Import[] {
  const lease = api.createSourceFile(file, readFileSync(join(dir, file), "utf8"));
  const edges: Import[] = [];
  function add(node: ts.Node | undefined, mode: ImportMode, reexport = false, relativeUrl = false) {
    const name = node && ts.isStringLiteralLikeNode(node) ? node.text : "";
    const local = relativeUrl ? Boolean(name) && !/^(?:[a-zA-Z][a-zA-Z\d+.-]*:|\/)/.test(name) : name.startsWith(".");
    const target = local ? posix.join(posix.dirname(file), name) : undefined;
    edges.push({ name, mode, target, reexport });
  }
  function walk(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword ? "type" : "static");
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node.moduleSpecifier, node.isTypeOnly ? "type" : "static", true);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, "type");
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], "dynamic");
      if (isPackageLoader(node.expression)) add(node.arguments[0], "require");
    } else if (includeUrls && ts.isNewExpression(node) && ts.isIdentifier(node.expression)
        && node.expression.text === "URL" && node.arguments?.[1]?.getText() === "import.meta.url") {
      add(node.arguments[0], "static", false, true);
    } else if (ts.isExternalModuleReference(node)) {
      add(node.expression, "require");
    }
    node.forEachChild(walk);
  }
  try {
    walk(lease.sourceFile);
    return edges;
  } finally {
    lease.dispose();
  }
}
