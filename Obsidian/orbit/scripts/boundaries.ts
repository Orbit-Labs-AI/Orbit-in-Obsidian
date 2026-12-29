import { isEntryPoint } from "./entry.ts";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as ts from "typescript/ast";
import { API, type Checker, type Symbol } from "typescript/sync";
import { imports, paths } from "./imports.ts";
import { forbiddenRead, layer, lifetimeSubscriptions, violation } from "./policy.ts";

type ReferenceSource = {
  libReferenceDirectives: readonly { fileName: string }[];
  typeReferenceDirectives: readonly { fileName: string }[];
  referencedFiles: readonly { fileName: string }[];
};

function references(source: ReferenceSource) {
  return [...source.libReferenceDirectives, ...source.typeReferenceDirectives, ...source.referencedFiles].map(ref => ref.fileName);
}

type Declared = { readonly id: string; readonly uses?: readonly { readonly id: string }[] };

export function networkErrors(contracts: readonly Declared[]): string[] {
  return contracts.filter(of => of.id !== "telemetry" && of.uses?.some(service => service.id === "net"))
    .map(of => of.id + ": only telemetry may declare net outside an operation");
}

function vaultReads(checker: Checker, file: string, source: ts.SourceFile, errors: string[]) {
  const aliases = new Map<Symbol, string>();
  const names = new Set<string>();
  function member(base: string, key: string) {
    if (key === "vault") return "vault";
    return base === "vault" || base === "vault.adapter" ? `${base}.${key}` : "";
  }
  function path(node: ts.Expression): string {
    if (ts.isIdentifier(node)) {
      if (node.text === "vault") return "vault";
      if (names.has(node.text)) {
        const symbol = checker.getSymbolAtLocation(node);
        if (symbol) return aliases.get(symbol) ?? "";
      }
    }
    if (ts.isPropertyAccessExpression(node)) return member(path(node.expression), node.name.text);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLikeNode(node.argumentExpression))
      return member(path(node.expression), node.argumentExpression.text);
    if (ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node)
      || ts.isTypeAssertion(node) || ts.isSatisfiesExpression(node)) return path(node.expression);
    return "";
  }
  function bind(name: ts.BindingName, base: string) {
    if (ts.isIdentifier(name)) {
      if (!base) return;
      const symbol = checker.getSymbolAtLocation(name);
      if (symbol) { aliases.set(symbol, base); names.add(name.text); }
    } else if (ts.isObjectBindingPattern(name)) {
      for (const entry of name.elements) {
        if (!entry.name) continue;
        const key = entry.propertyName ?? entry.name;
        if (ts.isIdentifier(key) || ts.isStringLiteralLikeNode(key)) bind(entry.name, member(base, key.text));
      }
    }
  }
  function reader(node: ts.Node): string | undefined {
    for (let next = node.parent; next; next = next.parent) {
      if (!ts.isFunctionLike(next)) continue;
      if (ts.isFunctionDeclaration(next)) return next.name?.text;
      if (ts.isMethodDeclaration(next) && ts.isPrivateIdentifier(next.name)) return next.name.text;
      if (ts.isArrowFunction(next) && next.parent && ts.isVariableDeclaration(next.parent)
        && ts.isIdentifier(next.parent.name)) return next.parent.name.text;
      break;
    }
    return undefined;
  }
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.initializer) bind(node.name, path(node.initializer));
    if (ts.isCallExpression(node)) {
      const read = path(node.expression);
      if (read && forbiddenRead(file, read, reader(node))) {
        errors.push(`${file}: ${read}: use a privacy-checked reader (see readVaultFile in modules/review/state.ts)`);
      }
    }
    node.forEachChild(visit);
  }
  visit(source);
}

function discardedStops(checker: Checker, file: string, source: ts.SourceFile, errors: string[]) {
  const owned = lifetimeSubscriptions(file);
  function discarded(node: ts.Node): boolean {
    const parent = node.parent;
    if (!parent) return false;
    if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent))
      return discarded(parent);
    return ts.isExpressionStatement(parent) || ts.isVoidExpression(parent);
  }
  function check(call: ts.CallExpression) {
    const access = call.expression;
    if (!ts.isPropertyAccessExpression(access) || !discarded(call)) return;
    const method = access.name.text;
    if (method !== "live" && method !== "on") return;
    const declaration = checker.getResolvedSignature(call).declaration?.resolve();
    if (!declaration || !ts.isMethodSignatureDeclaration(declaration) || !declaration.parent
      || !ts.isInterfaceDeclaration(declaration.parent) || !declaration.type || !ts.isTypeReferenceNode(declaration.type)
      || !ts.isIdentifier(declaration.type.typeName) || declaration.type.typeName.text !== "Stop") return;
    const owner = declaration.parent.name?.text;
    if (owner !== "Stay" && owner !== "Watch") return;
    if (checker.typeToString(checker.getTypeAtLocation(access.expression)) === "Context") return;
    const first = call.arguments[0];
    const target = first && ts.isIdentifier(first) ? first.text : "";
    if (method === "live" && owned.delete(target)) return;
    errors.push(`${file}: ${owner}.${method}(${target}): discarded Stop; return it or give it to the cleanup owner`);
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) check(node);
    node.forEachChild(visit);
  }
  visit(source);
}

function checkCalls(api: API, dir: string, files: string[], errors: string[]) {
  const program = api.createProgram(files.map(file => resolve(dir, file)), {
    types: [], allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true,
  });
  for (const file of files) {
    const source = program.getSourceFile(resolve(dir, file));
    if (!source) throw new Error(`Missing boundary input: ${file}`);
    if (/\b(?:live|on)\b/.test(source.text)) discardedStops(program.getProject().checker, file, source, errors);
    if ((file.startsWith("src/modules/") || file.startsWith("src/platform/") || file.startsWith("src/shared/")) && source.text.includes("vault"))
      vaultReads(program.getProject().checker, file, source, errors);
  }
}

export function boundaryErrors(dir: string) {
  const api = new API();
  const errors: string[] = [];
  const shared: string[] = [];
  const rejected = new Set<string>();
  try {
    const files = paths(dir, "src/**/*.ts");
    checkCalls(api, dir, files, errors);
    for (const file of files) {
      const source = layer(file);
      if (!source) {
        errors.push(`${file}: outside the source layout`);
        continue;
      }
      if (source === "shared") {
        const full = join(dir, file);
        const lease = api.createSourceFile(file, readFileSync(full, "utf8"));
        const refs = references(lease.sourceFile);
        lease.dispose();
        if (refs.length) {
          rejected.add(full);
          for (const ref of refs) errors.push(`${file}: ${ref}: shared requires plain ECMAScript`);
        } else {
          shared.push(full);
        }
      }
      const sources = new Set<string>();
      const edges = imports(api, dir, file, false, file === "src/platform/language.ts" ? undefined : name => sources.add(name));
      for (const name of sources) errors.push(`${file}: ${name}: only platform/language.ts reads the host language`);
      for (const edge of edges) {
        const problem = violation(file, source, edge);
        if (problem) errors.push(`${file}: ${edge.name || "import"}: ${problem}`);
      }
    }
    if (shared.length) {
      const program = api.createProgram(shared, {
        lib: ["es2022"], types: [], strict: true, noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true,
      });
      for (const name of program.getSourceFileNames()) {
        if (rejected.has(name)) continue;
        const source = program.getSourceFile(name);
        if (!source || program.isSourceFileDefaultLibrary(source) || program.isSourceFileFromExternalLibrary(source)) continue;
        for (const ref of references(source)) errors.push(`${relative(dir, name)}: ${ref}: shared requires plain ECMAScript`);
      }
      for (const issue of program.getSemanticDiagnostics(shared)) {
        errors.push(`${relative(dir, issue.fileName!)}: shared requires plain ECMAScript: ${issue.text}`);
      }
    }
    return errors;
  } finally {
    api.close();
  }
}

if (isEntryPoint(import.meta)) {
  const dir = resolve(import.meta.dirname, "..");
  const errors = boundaryErrors(dir);
  if (!errors.length) for (const file of paths(dir, "src/contracts/**/*.ts")) {
    const declared = Object.values(await import(pathToFileURL(join(dir, file)).href));
    const contracts = declared.filter((value): value is Declared => typeof value === "object" && value !== null &&
      "id" in value && "uses" in value && !("kind" in value) && Array.isArray(value.uses));
    errors.push(...networkErrors(contracts).map(error => file + ": " + error));
  }
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  }
}
