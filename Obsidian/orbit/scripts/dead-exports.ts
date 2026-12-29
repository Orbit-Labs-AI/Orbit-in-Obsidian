import { readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { workerShims } from "./build.ts";
import { paths } from "./imports.ts";

type DeclaredExport = {
  readonly exported: string;
  readonly local: string | undefined;
  readonly declaration: ts.Node;
};

type FileInfo = {
  readonly edges: Set<string>;
  readonly imported: Map<string, Set<string>>;
  readonly pureBarrel: boolean;
  readonly exports: DeclaredExport[];
  readonly localUses: Set<string>;
};

// Temporary until wired: suppress only these diagnostics, never treat the files as roots.
const legacyUnimportedFiles = new Set([
  "src/modules/alphaino/page/parts.ts",
  "src/modules/comment/places.ts",
  "src/modules/comment/thread/part.ts",
  "src/modules/metrics/here.ts",
  "src/modules/metrics/widget.ts",
  "src/workers/metrics/protocol.ts",
]);

const legacyUnusedExports = new Set([
  "src/modules/detail/page.ts:listOf",
  "src/modules/export/pdf/settings.ts:PLUGIN_KEYS",
  "src/modules/export/word/images.ts:isImageDataEmpty",
  "src/modules/transfer/commands.ts:LEGACY_DEFAULT_HOTKEYS",
  "src/modules/transfer/plugins.ts:ORBIT_PLUGIN_ID",
]);

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
    || ts.isTypeAssertion(node) || ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

function isImportMetaUrl(expression: ts.Expression | undefined): boolean {
  if (!expression) return false;
  const node = unwrap(expression);
  return ts.isPropertyAccessExpression(node) && node.name.text === "url"
    && ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword;
}

function resolveLocal(file: string, node: ts.Node | undefined): string | undefined {
  if (!node || !ts.isStringLiteralLikeNode(node) || !node.text.startsWith(".")) return;
  return posix.join(posix.dirname(file), node.text);
}

function resolveUrl(dir: string, file: string, node: ts.Node | undefined): string | undefined {
  if (!node) return;
  const expr = ts.isExpression(node) ? unwrap(node) : node;
  if (!ts.isStringLiteralLikeNode(expr) || !expr.text) return;
  try {
    const url = new URL(expr.text, pathToFileURL(join(dir, file)));
    if (url.protocol !== "file:") return;
    return relative(dir, fileURLToPath(url)).split(sep).join("/");
  } catch {
    return;
  }
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && Boolean(node.modifiers?.some(modifier => modifier.kind === kind));
}

function collectBindingNames(name: ts.BindingName, out: string[]): void {
  if (ts.isIdentifier(name)) {
    out.push(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element) && element.name) collectBindingNames(element.name, out);
  }
}

const namedNonReferenceKinds = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.PropertyAssignment,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.PropertyDeclaration,
  ts.SyntaxKind.PropertySignature,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.Parameter,
  ts.SyntaxKind.TypeParameter,
  ts.SyntaxKind.EnumMember,
]);

function isNonReferenceIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (namedNonReferenceKinds.has(parent.kind) && "name" in parent && parent.name === node) return true;
  if (ts.isQualifiedName(parent) && parent.right === node) return true;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return true;
  if (ts.isLabeledStatement(parent) || ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) return true;
  return false;
}

function hasLocalReference(source: ts.SourceFile, localName: string, declaration: ts.Node): boolean {
  let found = false;
  function walk(node: ts.Node): void {
    if (found || node === declaration || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node) && node.text === localName && !isNonReferenceIdentifier(node)) {
      found = true;
      return;
    }
    node.forEachChild(walk);
  }
  walk(source);
  return found;
}

function addImportName(map: Map<string, Set<string>>, target: string, name: string): void {
  let names = map.get(target);
  if (!names) {
    names = new Set();
    map.set(target, names);
  }
  names.add(name);
}

function isPureBarrel(source: ts.SourceFile, file: string): boolean {
  if (!file.endsWith("/index.ts") || source.statements.length === 0) return false;
  return source.statements.every(stmt => {
    if (!ts.isExportDeclaration(stmt)) return false;
    const spec = stmt.moduleSpecifier;
    return Boolean(spec && ts.isStringLiteralLikeNode(spec) && spec.text.startsWith("."));
  });
}

function isStaticRoot(file: string): boolean {
  return file === "src/main.ts"
    || file === "src/modules/index.ts"
    || /^src\/workers\/[^/]+\.ts$/.test(file)
    || /^src\/modules\/[^/]+\/features\.ts$/.test(file)
    || /^src\/contracts\/.+\.ts$/.test(file);
}

function analyzeFile(api: API, dir: string, file: string, srcSet: ReadonlySet<string>, inspectExports: boolean): FileInfo {
  const lease = api.createSourceFile(file, readFileSync(join(dir, file), "utf8"));
  const source = lease.sourceFile;
  const edges = new Set<string>();
  const imported = new Map<string, Set<string>>();
  const exports: DeclaredExport[] = [];
  const localUses = new Set<string>();
  const importedLocals = new Set<string>();
  const typeOnlyLocals = new Set<string>();
  const valueLocals = new Map<string, ts.Node>();
  const localExportStmts: ts.ExportDeclaration[] = [];

  function recordEdge(target: string | undefined, symbol?: string): void {
    if (!target || !srcSet.has(target)) return;
    edges.add(target);
    if (symbol) addImportName(imported, target, symbol);
  }

  for (const stmt of source.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const target = resolveLocal(file, stmt.moduleSpecifier);
      const clause = stmt.importClause;
      if (!clause) {
        recordEdge(target);
      } else {
        if (clause.name) {
          importedLocals.add(clause.name.text);
          recordEdge(target, "default");
        }
        const bindings = clause.namedBindings;
        if (bindings) {
          if (ts.isNamespaceImport(bindings)) {
            importedLocals.add(bindings.name.text);
            recordEdge(target, "*");
          } else {
            for (const element of bindings.elements) {
              importedLocals.add(element.name.text);
              recordEdge(target, (element.propertyName ?? element.name).text);
            }
          }
        }
      }
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      if (stmt.moduleSpecifier) {
        const target = resolveLocal(file, stmt.moduleSpecifier);
        if (!stmt.exportClause || ts.isNamespaceExport(stmt.exportClause)) {
          recordEdge(target, "*");
        } else {
          for (const element of stmt.exportClause.elements) {
            recordEdge(target, (element.propertyName ?? element.name).text);
          }
        }
      } else if (inspectExports && !stmt.isTypeOnly) {
        localExportStmts.push(stmt);
      }
      continue;
    }

    if (!inspectExports) continue;

    if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) {
      typeOnlyLocals.add(stmt.name.text);
      continue;
    }

    if (ts.isExportAssignment(stmt)) {
      if (!stmt.isExportEquals) exports.push({ exported: "default", local: undefined, declaration: stmt });
      continue;
    }

    if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
    const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword);

    if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) {
      if (stmt.name) valueLocals.set(stmt.name.text, stmt);
      if (isExported) {
        if (isDefault) exports.push({ exported: "default", local: stmt.name?.text, declaration: stmt });
        else if (stmt.name) exports.push({ exported: stmt.name.text, local: stmt.name.text, declaration: stmt });
      }
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        const names: string[] = [];
        collectBindingNames(decl.name, names);
        for (const name of names) {
          valueLocals.set(name, decl);
          if (isExported) exports.push({ exported: name, local: name, declaration: decl });
        }
      }
    }
  }

  for (const stmt of localExportStmts) {
    if (!stmt.exportClause || !ts.isNamedExports(stmt.exportClause)) continue;
    for (const element of stmt.exportClause.elements) {
      if (element.isTypeOnly) continue;
      const local = (element.propertyName ?? element.name).text;
      if (importedLocals.has(local)) continue;
      if (typeOnlyLocals.has(local) && !valueLocals.has(local)) continue;
      exports.push({ exported: element.name.text, local, declaration: valueLocals.get(local) ?? stmt });
    }
  }

  function walkDynamic(node: ts.Node): void {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      recordEdge(resolveLocal(file, node.arguments[0]), "*");
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      recordEdge(resolveLocal(file, node.argument.literal), "*");
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === "URL" && isImportMetaUrl(node.arguments?.[1])) {
      recordEdge(resolveUrl(dir, file, node.arguments?.[0]), "*");
    }
    node.forEachChild(walkDynamic);
  }
  walkDynamic(source);

  const pureBarrel = inspectExports && isPureBarrel(source, file);
  if (inspectExports && !pureBarrel) {
    for (const exp of exports) {
      if (exp.local && hasLocalReference(source, exp.local, exp.declaration)) localUses.add(exp.exported);
    }
  }

  lease.dispose();
  return { edges, imported, pureBarrel, exports, localUses };
}

export function deadCodeErrors(dir: string, existingApi?: API): string[] {
  const api = existingApi ?? new API();
  try {
    const srcFiles = paths(dir, "src/**/*.ts").filter(file => !file.endsWith(".d.ts"));
    const srcSet = new Set(srcFiles);
    const consumerFiles = [
      ...paths(dir, "test/**/*.{ts,mts,mjs}"),
      ...paths(dir, "scripts/**/*.{ts,mts,mjs}"),
      ...paths(dir, "server/**/*.{ts,mts,mjs}"),
    ].filter(file => !file.endsWith(".d.ts"));

    const srcInfo = new Map<string, FileInfo>();
    for (const file of srcFiles) srcInfo.set(file, analyzeFile(api, dir, file, srcSet, true));

    const roots = new Set(workerShims.map(rule => rule.shim).filter(file => srcSet.has(file)));
    const usedExports = new Map<string, Set<string>>();

    function mergeImported(imported: Map<string, Set<string>>): void {
      for (const [target, names] of imported) {
        let used = usedExports.get(target);
        if (!used) {
          used = new Set();
          usedExports.set(target, used);
        }
        for (const name of names) used.add(name);
      }
    }

    for (const file of srcFiles) {
      if (isStaticRoot(file)) roots.add(file);
    }

    const registeredModuleEntries = new Set<string>();
    const activeModules = new Set<string>();
    const registryInfo = srcInfo.get("src/modules/index.ts");
    if (registryInfo) {
      for (const target of registryInfo.edges) {
        const match = /^src\/modules\/([^/]+)\//.exec(target);
        if (!match) continue;
        registeredModuleEntries.add(target);
        activeModules.add(match[1]!);
        roots.add(target);
      }
    }

    for (const file of consumerFiles) {
      const info = analyzeFile(api, dir, file, srcSet, false);
      for (const target of info.edges) roots.add(target);
      mergeImported(info.imported);
    }

    const reachable = new Set<string>();
    const queue = [...roots];
    for (const root of queue) reachable.add(root);
    while (queue.length) {
      const current = queue.shift()!;
      const info = srcInfo.get(current);
      if (!info) continue;
      for (const next of info.edges) {
        if (!reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }

    const validBarrels = new Set<string>();
    for (const file of srcFiles) {
      const info = srcInfo.get(file)!;
      if (!reachable.has(file) && info.pureBarrel && info.edges.size > 0
        && [...info.edges].every(target => reachable.has(target))) {
        validBarrels.add(file);
      }
    }

    for (const file of srcFiles) {
      if (reachable.has(file) || validBarrels.has(file)) {
        mergeImported(srcInfo.get(file)!.imported);
      }
    }

    const errors: string[] = [];
    for (const file of srcFiles) {
      if (!reachable.has(file) && !validBarrels.has(file) && !legacyUnimportedFiles.has(file)) {
        errors.push(`${file}: unimported source file`);
      }
    }

    for (const file of srcFiles) {
      if (!reachable.has(file) || isStaticRoot(file) || registeredModuleEntries.has(file)) continue;
      const match = /^src\/modules\/([^/]+)\//.exec(file);
      if (!match || !activeModules.has(match[1]!)) continue;
      const info = srcInfo.get(file)!;
      if (info.pureBarrel) continue;
      const used = usedExports.get(file);
      if (used?.has("*")) continue;
      for (const exp of info.exports) {
        if (used?.has(exp.exported)) continue;
        if (info.localUses.has(exp.exported)) continue;
        if (legacyUnusedExports.has(`${file}:${exp.exported}`)) continue;
        errors.push(`${file}: ${exp.exported}: unused export`);
      }
    }

    return errors;
  } finally {
    if (!existingApi) api.close();
  }
}
