import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import type { Feature, FeatureId, ItemView, RegistryInput } from "./types.ts";

const target = /^((?:src|scripts)\/(?:[\w-]+\/)*[\w.-]+\.(?:ts|css))#(.+)$/;

export function moduleLoaders(source: string): ReadonlyMap<string, string> {
  const api = new API(), loaders = new Map<string, string>();
  try {
    const lease = api.createSourceFile("src/modules/index.ts", source);
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "load" && ts.isArrowFunction(node.initializer)) {
        const body = node.initializer.body;
        if (ts.isCallExpression(body) && body.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const file = body.arguments[0];
          const match = file && ts.isStringLiteral(file) ? /^\.\/([\w-]+)\/[\w./-]+\.ts$/.exec(file.text) : null;
          if (match) loaders.set(match[1]!, "src/modules/" + match[0].slice(2));
        }
      }
      node.forEachChild(visit);
    };
    try { visit(lease.sourceFile); } finally { lease.dispose(); }
    return loaders;
  } finally { api.close(); }
}

function declarations(api: API, path: string, source: string): ReadonlySet<string> {
  const lease = api.createSourceFile(path, source), names = new Set<string>();
  try {
    const contract = path.startsWith("src/contracts/");
    for (const node of lease.sourceFile.statements) {
      if (contract && !(ts.canHaveModifiers(node) && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword))) continue;
      if (ts.isExportAssignment(node) && !node.isExportEquals) names.add("default");
      if (ts.isFunctionDeclaration(node) && node.name && node.body) names.add(node.name.text);
      if (ts.isVariableStatement(node)) for (const field of node.declarationList.declarations) {
        if (!field.initializer || !ts.isIdentifier(field.name)) continue;
        if (!contract || ts.isArrowFunction(field.initializer) || ts.isFunctionExpression(field.initializer)) names.add(field.name.text);
      }
      if (ts.isClassDeclaration(node) && node.name) {
        names.add(node.name.text);
        for (const member of node.members) {
          if (ts.isMethodDeclaration(member) && member.body && ts.isIdentifier(member.name)) names.add(`${node.name.text}.${member.name.text}`);
        }
      }
    }
    return names;
  } finally { lease.dispose(); }
}

export function codeLinks(input: RegistryInput, features: ReadonlyMap<FeatureId, Feature>, errors: string[]) {
  const links = new Map<FeatureId, ItemView[]>();
  const add = (feature: FeatureId, kind: ItemView["kind"], id: string, at: string) => {
    const row = features.get(feature);
    if (!row) { errors.push(`${at}: name an existing feature, not ${feature}`); return; }
    const items = links.get(feature) ?? [];
    items.push({ kind, id, at, name: { en: row.en, zh: row.zh } });
    links.set(feature, items);
  };
  for (const mod of input.modules) for (const owner of mod.owners ?? []) add(owner.feature, owner.kind, owner.id, owner.at);
  for (const tool of input.tools ?? []) add(tool.feature, "tool", tool.id, tool.at);

  const files = new Map<string, ReadonlySet<string>>();
  let api: API | undefined;
  try {
    for (const { id, code } of features.values()) {
      if (code === undefined) continue;
      const [, path, symbol] = typeof code === "string" ? target.exec(code) ?? [] : [];
      if (!path || !symbol || path.endsWith("/features.ts") || path.endsWith(".d.ts") || path.startsWith("scripts/") && !path.endsWith(".ts")) {
        errors.push(`${id}: code must name a source declaration in src/path.ts#symbol, scripts/path.ts#symbol or src/path.css#selector, not ${String(code)}`);
        continue;
      }
      let names = files.get(path);
      if (!names) {
        const source = input.readFile?.(`Obsidian/orbit/${path}`);
        if (!source) names = new Set();
        else if (path.endsWith(".css")) {
          const rules = source.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/^\s*([^{};\n]+)\s*\{/gm);
          names = new Set(Array.from(rules, match => match[1]!.trim()));
        } else names = declarations(api ??= new API(), path, source);
        files.set(path, names);
      }
      if (!names.has(symbol)) errors.push(`${id}: no implementation declared at ${code}`);
      else add(id, "code", symbol, code);
    }
  } finally { api?.close(); }
  return links;
}
