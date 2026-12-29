import { gzipSync } from "node:zlib";
import { transformSync } from "esbuild";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

function valuePosition(node: ts.Node) {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) return parent.initializer === node;
  if (ts.isCallExpression(parent)) return parent.expression.kind !== ts.SyntaxKind.ImportKeyword &&
    (!ts.isIdentifier(parent.expression) || parent.expression.text !== "require");
  return ts.isArrayLiteralExpression(parent) || ts.isVariableDeclaration(parent) || ts.isConditionalExpression(parent)
    || ts.isBinaryExpression(parent) || ts.isReturnStatement(parent) || ts.isArrowFunction(parent)
    || ts.isParenthesizedExpression(parent) || ts.isCaseClause(parent) || ts.isNewExpression(parent)
    || ts.isElementAccessExpression(parent);
}

function data(node: ts.Node): unknown {
  if (ts.isStringLiteralLikeNode(node)) return node.text.startsWith("H4sI") ? undefined : node.text;
  if (ts.isNullLiteral(node)) return null;
  if (ts.isBooleanLiteral(node)) return node.kind === ts.SyntaxKind.TrueKeyword;
  if (ts.isNumericLiteral(node)) {
    const value = Number(node.text);
    return Number.isFinite(value) ? value : undefined;
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken && ts.isNumericLiteral(node.operand)) {
    return !Number(node.operand.text);
  }
  if (ts.isArrayLiteralExpression(node)) {
    const items: unknown[] = [];
    for (const child of node.elements) {
      const value = data(child);
      if (value === undefined) return;
      items.push(value);
    }
    return items;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const record: Record<string, unknown> = Object.create(null);
    for (const field of node.properties) {
      if (!ts.isPropertyAssignment(field) || !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))) return;
      const key = field.name.text;
      if (key === "__proto__" || key in record) return;
      const value = data(field.initializer);
      if (value === undefined) return;
      record[key] = value;
    }
    return record;
  }
}

interface Entry {
  readonly value: unknown;
  readonly key: string;
  readonly uses: Use[];
  binding?: string;
  index?: number;
}

interface Use {
  readonly pos: number;
  readonly end: number;
  readonly entry: Entry;
  readonly brackets: boolean;
  readonly width: number;
}

export function packText(source: string, replaced?: (offset: number, bytes: number) => void) {
  const payload = "ORBIT_PACKED_TEXT", assignment = "ORBIT_TEXT_TABLE";
  const start = source.indexOf(payload);
  if (start < 0 || start !== source.lastIndexOf(payload) || !source.includes(assignment) || source.indexOf(assignment) !== source.lastIndexOf(assignment)) {
    throw new Error("Missing or ambiguous text table initializer");
  }
  let prefix = "orbitText";
  while (source.includes(prefix)) prefix += "_";
  const table = prefix + "Table", copy = prefix + "Copy", install = prefix + "Install";
  const entries = new Map<string, Entry>(), edits: Use[] = [];
  function record(pos: number, end: number, value: unknown, brackets: boolean) {
    const width = Buffer.byteLength(source.slice(pos, end)) - (brackets ? 2 : 0);
    if (width <= 2) return;
    const key = JSON.stringify(value);
    let entry = entries.get(key);
    if (!entry) {
      entry = { value, key, uses: [] };
      entries.set(key, entry);
    }
    const use = { pos, end, entry, brackets, width };
    edits.push(use);
    entry.uses.push(use);
  }
  const api = new API();
  let prologue = 0, header = 0;
  try {
    const file = api.createSourceFile("main.js", source);
    try {
      const tree = file.sourceFile;
      header = tree.statements[0]!.getStart(tree);
      prologue = header;
      for (const statement of tree.statements) {
        if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
        prologue = statement.end;
      }
      function visit(node: ts.Node) {
        const parent = node.parent;
        if (ts.isIdentifier(node) && ts.isPropertyAccessExpression(parent) && parent.name === node) {
          record(node.getStart(tree) - (parent.questionDotToken ? 0 : 1), node.end, node.text, true);
          return;
        }
        if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && ts.isPropertyAssignment(parent) && parent.name === node) {
          if (node.text !== "__proto__") record(node.getStart(tree), node.end, node.text, true);
          return;
        }
        const object = ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);
        const largeString = ts.isStringLiteralLikeNode(node) && node.text.length >= 2_000;
        if ((largeString || (node.pos > start && (object || ts.isStringLiteralLikeNode(node)))) && valuePosition(node)) {
          const value = data(node);
          if (value !== undefined && (!object || Buffer.byteLength(source.slice(node.pos, node.end)) >= 18)) {
            record(node.getStart(tree), node.end, value, false);
            return;
          }
        }
        node.forEachChild(visit);
      }
      visit(tree);
    } finally { file.dispose(); }
  } finally { api.close(); }

  const constants: string[] = [], values: unknown[] = [];
  const ranked = [...entries.values()].sort((a, b) => b.uses.length - a.uses.length || (a.key < b.key ? -1 : 1));
  for (const entry of ranked) {
    const { uses, key, value } = entry;
    const bytes = Buffer.byteLength(key);
    if (typeof value === "string" && uses.length > 1) {
      const gain = uses.reduce((sum, use) => sum + use.width - 2, 0);
      if (gain > bytes + 4 && (bytes < 18 || uses.some(use => use.brackets || use.pos < start))) {
        entry.binding = prefix + constants.length;
        constants.push(entry.binding + "=" + key);
        continue;
      }
    }
    if (uses.some(use => use.pos > start && !use.brackets && use.width >= 14)) {
      entry.index = values.length;
      values.push(value);
    }
  }
  const chunks = [source.slice(header, prologue)];
  if (constants.length) chunks.push("var ", constants.join(","), ";");
  let offset = prologue;
  for (const { pos, end, entry, brackets, width } of edits) {
    let name = entry.binding;
    if (!name) {
      if (entry.index === undefined || brackets || pos < start || width < 14) continue;
      name = typeof entry.value === "string" ? table + "[" + entry.index + "]" : copy + "(" + entry.index + ")";
    }
    replaced?.(pos, width);
    chunks.push(source.slice(offset, pos), brackets ? "[" + name + "]" : " " + name + " ");
    offset = end;
  }
  chunks.push(source.slice(offset), `\nvar ${table},${copy};function ${install}(t,c){${table}=t;${copy}=c}\n`);
  const packed = gzipSync(JSON.stringify(values), { level: 9 }).toString("base64");
  const code = chunks.join("").replace(assignment, () => install).replace(payload, () => JSON.stringify(packed));
  return source.slice(0, header) + transformSync(code, {
    target: "es2022", format: "cjs", charset: "utf8", minify: true, legalComments: "inline",
  }).code;
}
