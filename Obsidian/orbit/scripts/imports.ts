import { globSync, readFileSync } from "node:fs";
import { join, posix, sep } from "node:path";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

export type ImportMode = "static" | "type" | "dynamic" | "require";
export type Import = { name: string; mode: ImportMode; target: string | undefined; reexport: boolean };

const hostGlobals = new Set(["window", "globalThis", "self", "activeWindow"]);

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
    || ts.isTypeAssertion(node) || ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

function accessName(node: ts.AccessExpression) {
  return ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isStringLiteralLikeNode(node.argumentExpression) ? node.argumentExpression.text : undefined;
}

function isHostGlobal(expression: ts.Expression) {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) return hostGlobals.has(node.text);
  if (!ts.isAccessExpression(node)) return false;
  const name = accessName(node);
  return name !== undefined && hostGlobals.has(name);
}

function loaderAccess(node: ts.AccessExpression) {
  const name = accessName(node);
  return name === "getBuiltinModule" || (name === "require" && isHostGlobal(node.expression)) ? name : undefined;
}

function bindingName(node: ts.BindingElement) {
  const raw = node.propertyName ?? node.name;
  if (!raw) return;
  const key = ts.isComputedPropertyName(raw) ? raw.expression : raw;
  return ts.isIdentifier(key) || ts.isStringLiteralLikeNode(key) ? key.text : undefined;
}

function isPackageLoader(expression: ts.Expression) {
  const callee = unwrap(expression);
  if (ts.isIdentifier(callee)) return callee.text === "require";
  return ts.isAccessExpression(callee) && loaderAccess(callee) !== undefined;
}

export function paths(dir: string, pattern: string) {
  return globSync(pattern, { cwd: dir }).map(file => file.split(sep).join("/")).sort();
}

export function imports(api: API, dir: string, file: string, includeUrls = false): Import[] {
  const lease = api.createSourceFile(file, readFileSync(join(dir, file), "utf8"));
  const edges: Import[] = [];
  const handled = new Set<ts.Node>();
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
      if (isPackageLoader(node.expression)) {
        handled.add(unwrap(node.expression));
        add(node.arguments[0], "require");
      }
    } else if (ts.isAccessExpression(node) && !handled.has(node)) {
      const name = loaderAccess(node);
      if (name) edges.push({ name, mode: "require", target: undefined, reexport: false });
    } else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer) {
      const global = isHostGlobal(node.initializer);
      for (const element of node.name.elements) {
        const name = bindingName(element);
        if (name === "getBuiltinModule" || (name === "require" && global)) {
          edges.push({ name, mode: "require", target: undefined, reexport: false });
        }
      }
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
