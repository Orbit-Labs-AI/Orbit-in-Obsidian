import { globSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

export type ImportMode = "static" | "type" | "dynamic" | "require" | "url";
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

function isHostGlobal(expression: ts.Expression): boolean {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) return hostGlobals.has(node.text);
  if (!ts.isAccessExpression(node)) return false;
  const name = accessName(node);
  return name !== undefined && hostGlobals.has(name) && isHostGlobal(node.expression);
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

function isImportMeta(expression: ts.Expression | undefined, key: "url" | "dirname") {
  if (!expression) return false;
  const node = unwrap(expression);
  return ts.isPropertyAccessExpression(node) && node.name.text === key
    && ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword;
}

function urlSpecifier(node: ts.Node | undefined) {
  if (!node) return "";
  const expr = ts.isExpression(node) ? unwrap(node) : node;
  if (ts.isStringLiteralLikeNode(expr)) return expr.text;
  if (!ts.isTemplateExpression(expr)) return "";
  const path = expr.head.text.split(/[?#]/, 1)[0] ?? "";
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(0, slash + 1) : "";
}

function resolveUrl(dir: string, file: string, name: string) {
  if (!name) return;
  try {
    const url = new URL(name, pathToFileURL(join(dir, file)));
    if (url.protocol !== "file:") return;
    const path = relative(dir, fileURLToPath(url)).split(sep).join("/");
    if (!path) return ".";
    return url.pathname.endsWith("/") && !path.endsWith("/") ? `${path}/` : path;
  } catch {
    return;
  }
}

export function paths(dir: string, pattern: string) {
  return globSync(pattern, { cwd: dir }).map(file => file.split(sep).join("/")).sort();
}

function member(expression: ts.Expression) {
  const node = unwrap(expression);
  return ts.isIdentifier(node) ? node.text : ts.isAccessExpression(node) ? accessName(node) : undefined;
}

function languageSource(node: ts.Node) {
  if (ts.isIdentifier(node) && node.text === "getLanguage") return "getLanguage";
  if (ts.isAccessExpression(node)) {
    const name = accessName(node), owner = member(node.expression);
    if (name === "getLanguage") return name;
    if (owner === "navigator" && (name === "language" || name === "languages")) return "navigator." + name;
    if (owner === "moment" && name === "locale") return "moment.locale";
    if (owner === "localStorage" && name === "language") return "localStorage.language";
  }
  if (ts.isCallExpression(node)) {
    const name = member(node.expression), key = node.arguments[0];
    if (key && ts.isStringLiteralLikeNode(key) && key.text === "language" && name && ["getItem", "setItem", "loadLocalStorage", "saveLocalStorage"].includes(name)) return name + "(language)";
  }
  if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer) {
    const owner = member(node.initializer);
    for (const element of node.name.elements) {
      const name = bindingName(element);
      if (owner === "navigator" && (name === "language" || name === "languages")) return "navigator." + name;
      if (owner === "moment" && name === "locale") return "moment.locale";
      if (owner === "localStorage" && name === "language") return "localStorage.language";
    }
  }
}

export function imports(api: API, dir: string, file: string, includeUrls = false, onLanguage?: (source: string) => void): Import[] {
  const lease = api.createSourceFile(file, readFileSync(join(dir, file), "utf8"));
  const edges: Import[] = [];
  const handled = new Set<ts.Node>();
  function add(node: ts.Node | undefined, mode: ImportMode, reexport = false) {
    const name = mode === "url" ? urlSpecifier(node)
      : node && ts.isStringLiteralLikeNode(node) ? node.text : "";
    const target = mode === "url" ? resolveUrl(dir, file, name)
      : name.startsWith(".") ? posix.join(posix.dirname(file), name) : undefined;
    edges.push({ name, mode, target, reexport });
  }
  function walk(node: ts.Node) {
    if (onLanguage) {
      const source = languageSource(node);
      if (source) onLanguage(source);
    }
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword ? "type" : "static");
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node.moduleSpecifier, node.isTypeOnly ? "type" : "static", true);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, "type");
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], "dynamic");
      if (includeUrls && ts.isIdentifier(node.expression) && node.expression.text === "join" && isImportMeta(node.arguments[0], "dirname")) {
        const parts: string[] = [];
        for (const part of node.arguments.slice(1)) {
          const text = urlSpecifier(part);
          if (text) parts.push(text);
          if (!ts.isStringLiteralLikeNode(part)) break;
        }
        const target = posix.join(posix.dirname(file), ...parts);
        if (target === "skills" || target.startsWith("skills/"))
          edges.push({ name: parts.join("/"), mode: "url", target, reexport: false });
      }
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
        && node.expression.text === "URL" && isImportMeta(node.arguments?.[1], "url")) {
      add(node.arguments?.[0], "url");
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
