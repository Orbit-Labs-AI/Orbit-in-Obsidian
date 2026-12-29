import { gzipSync } from "node:zlib";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

function valuePosition(node: ts.Node) {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) return parent.initializer === node;
  if (ts.isCallExpression(parent)) return !ts.isIdentifier(parent.expression) || parent.expression.text !== "require";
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

export function packText(source: string) {
  const payload = "ORBIT_PACKED_TEXT", assignment = "ORBIT_TEXT_TABLE=";
  const start = source.indexOf(payload);
  if (start < 0 || start !== source.lastIndexOf(payload) || !source.includes(assignment)) throw new Error("Missing or ambiguous text table initializer");
  let suffix = 0;
  function binding() {
    let name: string;
    do name = "$" + (suffix++).toString(36); while (source.includes(name));
    return name;
  }
  const table = binding(), copy = binding();
  const words = new Set<string>();
  const edits: { pos: number; end: number; word: string; object: boolean }[] = [];
  const api = new API();
  try {
    const file = api.createSourceFile("main.js", source);
    try {
      function visit(node: ts.Node) {
        if (node.end < start) return;
        const object = ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);
        if (node.pos > start && (object || ts.isStringLiteralLikeNode(node)) && valuePosition(node)) {
          const value = data(node);
          if (value !== undefined) {
            const word = typeof value === "string" ? value : JSON.stringify(value);
            if (Buffer.byteLength(word) >= (object ? 28 : 18)) {
              words.add(word);
              edits.push({ pos: node.getStart(file.sourceFile), end: node.end, word, object });
              return;
            }
          }
        }
        node.forEachChild(visit);
      }
      visit(file.sourceFile);
    } finally {
      file.dispose();
    }
  } finally {
    api.close();
  }
  const values = [...words].sort();
  const index = new Map(values.map((word, i) => [word, i]));
  const chunks: string[] = [];
  let offset = 0;
  for (const { pos, end, word, object } of edits) {
    const i = index.get(word)!;
    chunks.push(source.slice(offset, pos), /[\w$]/.test(source[pos - 1]!) ? " " : "", object ? copy + "(" + i + ")" : table + "[" + i + "]");
    offset = end;
  }
  const packed = gzipSync(JSON.stringify(values), { level: 9 }).toString("base64");
  chunks.push(source.slice(offset), `\nvar ${table};function ${copy}(i){return JSON.parse(${table}[i])}\n`);
  return chunks.join("").replace(assignment, () => table + "=").replace(payload, () => JSON.stringify(packed));
}
