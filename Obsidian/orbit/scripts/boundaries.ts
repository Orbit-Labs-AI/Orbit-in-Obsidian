import { isEntryPoint } from "./entry.ts";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as ts from "typescript/ast";
import { API, SymbolFlags, type Checker, type Symbol } from "typescript/sync";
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

// Open wiring gaps of other modules; remove a point here once a production give reaches it.
const unwiredPoints = new Set([
  "card.diagnostics-sink",
  "card.github-sources",
  "card.path-exclusions",
  "diagram.folder-sections",
  "embed.kinds",
  "search.files",
  "task.askers",
]);

type PointDeclaration = { readonly file: string; readonly name: string; readonly id: string };

function pointId(call: ts.CallExpression, name: string): string {
  const spec = call.arguments[0];
  if (spec && ts.isObjectLiteralExpression(spec)) for (const field of spec.properties) {
    if (ts.isPropertyAssignment(field) && ts.isIdentifier(field.name) && field.name.text === "id" && ts.isStringLiteralLikeNode(field.initializer))
      return field.initializer.text;
  }
  return name;
}

const existingPointLoads = [
  "access/places:point", "activity/page:identityReads", "agent/erase-copy:requestCopies", "alphaino/page/use:anchors",
  "alphaino/program:point", "board/index:kinds", "board/kind:kinds", "board/view/board:detailParts",
  "card/refresh:point", "card/sample:settingRows", "comment/items:itemRules", "comment/readable:identityReads",
  "component/world:identityReads", "compose/index:fileRegister", "decision/list:detailParts", "delivery/index:desk",
  "document/create:noteMoments", "embed/places:fileRegister", "embed/places:noteScope", "embed/read:fileRegister",
  "guard/maintainers:identityReads", "lifecycle/index:fileRegister", "lint/desk:fileRegister", "lint/desk:noteScope",
  "memory/read:identityReads", "message/board:identityReads", "message/board:waitingPoint",
  "message/compose:identityReads", "message/compose:asking", "message/index:fileRegister",
  "message/index:identityReads", "message/item:identityReads", "message/old:reportSources",
  "metrics/page:identityReads", "project/page:fileRegister", "search/chosen:this.#point", "search/keep:point",
];

function loadsInside(node: ts.Node): boolean {
  if (ts.isMethodDeclaration(node) || (ts.isFunctionLike(node) && node.parent && ts.isPropertyAssignment(node.parent))) return false;
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "load") return true;
  return node.forEachChild(loadsInside) ?? false;
}

function checkPoints(checker: Checker, files: string[], sourceOf: (file: string) => ts.SourceFile | undefined,
  errors: string[], permits: Set<string>) {
  const declared = new Map<number, PointDeclaration>();
  const given = new Set<number>();
  const symbolOf = (node: ts.Node): Symbol | undefined => {
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol) return undefined;
    return symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  };
  for (const file of files) {
    const source = sourceOf(file);
    if (!source) continue;
    if (file.startsWith("src/contracts/")) for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)
        || !statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const declaration of statement.declarationList.declarations) {
        const call = declaration.initializer;
        if (!ts.isIdentifier(declaration.name) || !call || !ts.isCallExpression(call)
          || !ts.isIdentifier(call.expression) || call.expression.text !== "point") continue;
        const symbol = symbolOf(declaration.name);
        if (symbol) declared.set(symbol.id, { file, name: declaration.name.text, id: pointId(call, declaration.name.text) });
      }
    }
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && file.startsWith("src/modules/") && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === "items") {
        const [point, callback] = node.arguments;
        if (point && callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && loadsInside(callback.body)) {
          const name = point.getText(source);
          if (!permits.delete(`${file.slice("src/modules/".length, -3)}:${name}`))
            errors.push(`${file}: items(${name}): use watchPoint or watchItems for asynchronous loads`);
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "give") {
        const argument = node.arguments[0];
        const symbol = argument && ts.isIdentifier(argument) ? symbolOf(argument) : undefined;
        if (symbol) given.add(symbol.id);
      }
      node.forEachChild(visit);
    };
    visit(source);
  }
  for (const [symbol, point] of declared) {
    if (!given.has(symbol) && !unwiredPoints.has(point.id))
      errors.push(`${point.file}: ${point.name} (${point.id}): contract point has no production give provider`);
  }
}

function checkCalls(api: API, dir: string, files: string[], errors: string[], permits: Set<string>) {
  const program = api.createProgram(files.map(file => resolve(dir, file)), {
    types: [], allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true,
  });
  const checker = program.getProject().checker;
  for (const file of files) {
    const source = program.getSourceFile(resolve(dir, file));
    if (!source) throw new Error(`Missing boundary input: ${file}`);
    if (/\b(?:live|on)\b/.test(source.text)) discardedStops(checker, file, source, errors);
    if ((file.startsWith("src/modules/") || file.startsWith("src/platform/") || file.startsWith("src/shared/")) && source.text.includes("vault"))
      vaultReads(checker, file, source, errors);
  }
  checkPoints(checker, files, file => program.getSourceFile(resolve(dir, file)), errors, permits);
}

export function boundaryErrors(dir: string, allowedLoads: readonly string[] = []) {
  const api = new API();
  const errors: string[] = [];
  const shared: string[] = [];
  const rejected = new Set<string>();
  try {
    const files = paths(dir, "src/**/*.ts");
    const permits = new Set(allowedLoads);
    checkCalls(api, dir, files, errors, permits);
    for (const site of permits) errors.push(`No inline load remains: remove ${site} from existingPointLoads`);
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
  const errors = boundaryErrors(dir, existingPointLoads);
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
