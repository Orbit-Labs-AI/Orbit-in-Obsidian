import { posix } from "node:path";
import * as ts from "typescript/ast";
import { lineOf, type Source, type Spot } from "./source.ts";

type Named = { readonly name: string; readonly at: ts.Node };
type Link = { readonly file: string; readonly name: string };
type Shape = {
  readonly uses: readonly Link[];
  readonly passes: ReadonlyMap<string, Link>;
  readonly passesAll: readonly string[];
  readonly own: readonly Named[];
  readonly names: ReadonlyMap<string, readonly number[]>;
};

const every = "*";
const has = (node: ts.Node, kind: ts.SyntaxKind) => ts.canHaveModifiers(node) && Boolean(node.modifiers?.some(one => one.kind === kind));

function bound(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap(one => ts.isBindingElement(one) && one.name ? bound(one.name) : []);
}

function declared(node: ts.Statement): Named[] {
  if (ts.isExportAssignment(node)) return [{ name: "default", at: node }];
  if (!has(node, ts.SyntaxKind.ExportKeyword)) return [];
  if (has(node, ts.SyntaxKind.DefaultKeyword)) return [{ name: "default", at: node }];
  if (ts.isVariableStatement(node)) return node.declarationList.declarations.flatMap(one => bound(one.name).map(name => ({ name, at: one })));
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)
    || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name) return [{ name: node.name.text, at: node }];
  return [];
}

function named(node: ts.Identifier) {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isShorthandPropertyAssignment(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false;
  return !ts.isVariableDeclaration(parent) && "name" in parent && parent.name === node;
}

function shapeOf({ file, tree }: Source): Shape {
  const uses: Link[] = [], passes = new Map<string, Link>(), passesAll: string[] = [], own: Named[] = [];
  const names = new Map<string, number[]>(), local = new Map<string, Link>();
  const target = (node: ts.Node | undefined) => node && ts.isStringLiteralLikeNode(node) && node.text.startsWith(".")
    ? posix.join(posix.dirname(file), node.text) : undefined;
  for (const node of tree.statements) {
    if (ts.isImportDeclaration(node)) {
      const to = target(node.moduleSpecifier), clause = node.importClause;
      if (!to) continue;
      uses.push({ file: to, name: "" });
      if (clause?.name) local.set(clause.name.text, { file: to, name: "default" });
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const one of bindings.elements) local.set(one.name.text, { file: to, name: (one.propertyName ?? one.name).text });
      else if (bindings) uses.push({ file: to, name: every });
    } else if (ts.isExportDeclaration(node)) {
      const to = target(node.moduleSpecifier), clause = node.exportClause;
      if (to && !clause) passesAll.push(to);
      else if (to && clause && ts.isNamespaceExport(clause)) passes.set(clause.name.text, { file: to, name: every });
      else if (clause && ts.isNamedExports(clause)) for (const one of clause.elements) {
        const from = (one.propertyName ?? one.name).text;
        if (to) passes.set(one.name.text, { file: to, name: from });
        else if (local.has(from)) passes.set(one.name.text, local.get(from)!);
        else own.push({ name: one.name.text, at: one });
      }
    } else own.push(...declared(node));
  }
  const walk = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node)) {
      if (named(node) || ts.isExportSpecifier(node.parent)) return;
      const places = names.get(node.text);
      if (places) places.push(node.pos); else names.set(node.text, [node.pos]);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const to = target(node.arguments[0]);
      if (to) uses.push({ file: to, name: every });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const to = target(node.argument.literal);
      if (to) uses.push({ file: to, name: every });
    } else if (ts.isStringLiteralLikeNode(node) && ts.isNewExpression(node.parent) && node.text.startsWith(".")) {
      uses.push({ file: posix.join(posix.dirname(file), node.text), name: every });
    }
    node.forEachChild(walk);
  };
  walk(tree);
  for (const [name, link] of local) if (names.has(name)) uses.push(link);
  return { uses, passes, passesAll, own, names };
}

/** What a test takes, read from its text: tests are many, and only their imports matter here. */
export function taken(file: string, text: string): Link[] {
  const links: Link[] = [], to = (name: string) => posix.join(posix.dirname(file), name);
  for (const { 1: what = "", 2: name = "" } of text.matchAll(/\b(?:import|export)\s+([^"';]*?)\s*from\s*["'](\.[^"']+)["']/g)) {
    const list = /\{([^}]*)\}/.exec(what)?.[1], rest = what.replace(/\{[^}]*\}/, "").replace(/^type\b/, "").replaceAll(",", "").trim();
    for (const one of list?.split(",") ?? []) if (one.trim()) links.push({ file: to(name), name: one.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]! });
    if (rest) links.push({ file: to(name), name: rest.includes("*") ? every : "default" });
  }
  for (const { 1: name = "" } of text.matchAll(/(?:\bimport\s*\(?|\bURL\()\s*["'`](\.[^"'`]+)["'`]/g)) links.push({ file: to(name), name: every });
  return links;
}

/** Files and exports that nobody comes to, from the entries of the product and from what else is taken. */
export class Reach {
  readonly #sources: readonly Source[];
  readonly #shapes: ReadonlyMap<string, Shape>;
  readonly #entries: readonly Link[];

  constructor(sources: readonly Source[], entry: (file: string) => boolean) {
    this.#sources = sources;
    this.#shapes = new Map(sources.map(one => [one.file, shapeOf(one)]));
    this.#entries = sources.filter(one => entry(one.file)).map(({ file }) => ({ file, name: every }));
  }

  #from(links: readonly Link[]) {
    const files = new Set<string>(), exports = new Set<string>(), queue = [...links];
    const open = (file: string, shape: Shape) => {
      if (files.has(file)) return;
      files.add(file);
      for (const one of shape.uses) queue.push(one);
    };
    const use = ({ file, name }: Link): boolean => {
      const shape = this.#shapes.get(file), key = `${file}:${name}`;
      if (!shape) return false;
      if (exports.has(key)) return true;
      if (name === every) {
        exports.add(key);
        open(file, shape);
        for (const one of [...shape.own.map(own => own.name), ...shape.passes.keys()]) queue.push({ file, name: one });
        for (const one of shape.passesAll) queue.push({ file: one, name: every });
        return true;
      }
      const through = shape.passes.get(name);
      if (name && !through && !shape.own.some(one => one.name === name) && !shape.passesAll.some(one => use({ file: one, name }))) return false;
      exports.add(key);
      open(file, shape);
      if (through) queue.push(through);
      return true;
    };
    for (let link = queue.pop(); link; link = queue.pop()) use(link);
    return { files, exports };
  }

  missed(taken: readonly Link[] = []): Spot[] {
    const { files, exports } = this.#from([...this.#entries, ...taken]);
    return this.#sources.flatMap(({ file, tree }): Spot[] => {
      const { own, names } = this.#shapes.get(file)!;
      if (!files.has(file)) return [{ file, line: 1, what: "the whole file", size: own.length || 1 }];
      return own.filter(({ name, at }) => !exports.has(`${file}:${name}`) && !names.get(name)?.some(pos => pos < at.pos || pos >= at.end))
        .map(({ name, at }) => ({ file, line: lineOf(tree, at), what: name }));
    });
  }
}
