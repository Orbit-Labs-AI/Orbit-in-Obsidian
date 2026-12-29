import { gzipSync } from "node:zlib";
import { transformSync } from "esbuild";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

export function packBytes(source: string) {
  const compressed = gzipSync(source, { level: 9 });
  const pairs = Math.ceil(compressed.length * 8 / 13);
  const alphabet = Array.from({ length: 94 }, (_, i) => i + 33).filter(code => code !== 34 && code !== 39 && code !== 92);
  const header = 2 + alphabet.length;
  if (header + 2 * pairs >= 4 * Math.ceil(compressed.length / 3)) return compressed.toString("base64");
  const packed = Buffer.alloc(header + 2 * pairs);
  packed[0] = 126;
  packed[1] = 48 + Math.floor(pairs * 13 / 8) - compressed.length;
  packed.set(alphabet, 2);
  let value = 0, bits = 0, offset = header;
  for (const byte of compressed) {
    value |= byte << bits;
    bits += 8;
    if (bits >= 13) {
      const pair = value & 8191;
      packed[offset++] = alphabet[pair % 91]!;
      packed[offset++] = alphabet[Math.floor(pair / 91)]!;
      value >>>= 13;
      bits -= 13;
    }
  }
  if (bits) {
    packed[offset++] = alphabet[value % 91]!;
    packed[offset] = alphabet[Math.floor(value / 91)]!;
  }
  return packed.toString("ascii");
}

const containsBOM = /\uFEFF|\\u(?:feff|\{0*feff\})/i;

function valuePosition(node: ts.Node) {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) return parent.initializer === node;
  if (ts.isCallExpression(parent)) return parent.expression.kind !== ts.SyntaxKind.ImportKeyword &&
    (!ts.isIdentifier(parent.expression) || parent.expression.text !== "require");
  return ts.isArrayLiteralExpression(parent) || ts.isVariableDeclaration(parent) || ts.isConditionalExpression(parent)
    || ts.isBinaryExpression(parent) || ts.isReturnStatement(parent) || ts.isArrowFunction(parent)
    || ts.isParenthesizedExpression(parent) || ts.isCaseClause(parent) || ts.isNewExpression(parent)
    || ts.isElementAccessExpression(parent) || ts.isThrowStatement(parent) || ts.isTemplateSpan(parent)
    || ts.isTypeOfExpression(parent) || ts.isSwitchStatement(parent) || ts.isComputedPropertyName(parent);
}

function data(node: ts.Node): unknown {
  if (ts.isStringLiteralLikeNode(node)) return /^(H4sI|~[01]!#)/.test(node.text) ? undefined : node.text;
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
    for (const field of node.properties) if (!addField(record, field)) return;
    return record;
  }
}

function addField(row: Record<string, unknown>, field: ts.ObjectLiteralElementLike) {
  if (!ts.isPropertyAssignment(field) || !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))) return false;
  const key = field.name.text;
  if (key === "__proto__" || key in row) return false;
  const value = data(field.initializer);
  if (value === undefined) return false;
  row[key] = value;
  return true;
}

type Place = "key" | "value" | "fields" | "template" | "directive";

interface Entry {
  readonly value: unknown;
  readonly key: string;
  readonly uses: Use[];
  binding?: string;
  index?: number;
  reader?: string;
}

interface Use {
  readonly pos: number;
  readonly end: number;
  readonly entry: Entry;
  readonly place: Place;
  readonly width: number;
  readonly nested: boolean;
}

export function packText(source: string, replaced?: (offset: number, bytes: number) => void) {
  const payload = "ORBIT_PACKED_TEXT", assignment = "ORBIT_TEXT_TABLE";
  const start = source.indexOf(payload);
  if (start < 0 || start !== source.lastIndexOf(payload) || !source.includes(assignment) || source.indexOf(assignment) !== source.lastIndexOf(assignment)) {
    throw new Error("Missing or ambiguous text table initializer");
  }
  let prefix = "orbitText";
  while (source.includes(prefix)) prefix += "_";
  const eager = prefix + "Eager", lazy = prefix + "Lazy", install = prefix + "Install";
  const entries = new Map<string, Entry>(), edits: Use[] = [];
  let deferred = false;
  function record(pos: number, end: number, value: unknown, place: Place) {
    const raw = source.slice(pos, end);
    if (containsBOM.test(raw)) return;
    const width = Buffer.byteLength(raw) - (place === "key" ? 2 : place === "template" || place === "fields" ? 3 : 0);
    if (width <= 2) return;
    const key = JSON.stringify(value);
    let entry = entries.get(key);
    if (!entry) {
      entry = { value, key, uses: [] };
      entries.set(key, entry);
    }
    const use = { pos, end, entry, place, width, nested: deferred };
    edits.push(use);
    entry.uses.push(use);
  }
  const api = new API();
  let prologue = 0, header = 0, after = 0, initialize = "";
  const installAt = source.indexOf(assignment);
  try {
    const file = api.createSourceFile("main.js", source);
    try {
      const tree = file.sourceFile;
      header = tree.statements[0]!.getStart(tree);
      prologue = header;
      let strict = false;
      for (const statement of tree.statements) {
        if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
        if (statement.expression.text === "use strict" && !containsBOM.test(source.slice(statement.pos, statement.end))) strict = true;
        prologue = statement.end;
      }
      function fields(node: ts.ObjectLiteralExpression) {
        let first = 0, row: Record<string, unknown> = Object.create(null);
        const parts = node.properties;
        for (let index = 0; index <= parts.length; index++) {
          const field = parts[index];
          if (field && addField(row, field)) continue;
          if (index > first) {
            const pos = parts[first]!.getStart(tree), end = parts[index - 1]!.end;
            if (index - first >= 3 && end - pos >= 26) record(pos, end, row, "fields");
            else for (let i = first; i < index; i++) visit(parts[i]!);
            row = Object.create(null);
          }
          if (field) visit(field);
          first = index + 1;
        }
      }
      function visit(node: ts.Node) {
        const parent = node.parent;
        if (node.pos <= installAt && node.end > installAt) {
          if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ts.isVariableStatement(parent.parent) &&
            ts.isSourceFile(parent.parent.parent) && node.initializer && ts.isCallExpression(node.initializer) &&
            node.initializer.arguments.some(arg => ts.isArrowFunction(arg) && !arg.parameters.length)) {
            after = parent.parent.end;
            initialize = node.name.text + "(),";
          } else if (ts.isExpressionStatement(node) && ts.isSourceFile(parent)) after = node.end;
        }
        if (strict && ts.isExpressionStatement(node) && ts.isBlock(parent) && parent.statements[0] === node &&
          ts.isStringLiteral(node.expression) && node.expression.text === "use strict") {
          record(node.getStart(tree), node.end, null, "directive");
          return;
        }
        if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          const template = ts.isTemplateSpan(parent) ? parent.parent : parent;
          if (node.pos > start && !ts.isTaggedTemplateExpression(template.parent) && node.text.length >= 8) {
            record(node.getStart(tree) + 1, node.end - (ts.isTemplateTail(node) ? 1 : 2), node.text, "template");
          }
          return;
        }
        if (ts.isIdentifier(node) && ts.isPropertyAccessExpression(parent) && parent.name === node) {
          record(node.getStart(tree) - (parent.questionDotToken ? 0 : 1), node.end, node.text, "key");
          return;
        }
        if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) &&
          (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) &&
          parent.name === node && node.text !== "constructor") {
          if (node.text !== "__proto__") record(node.getStart(tree), node.end, node.text, "key");
          return;
        }
        const object = ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);
        if (object && ((ts.isBinaryExpression(parent) && parent.left === node && ts.isAssignmentOperator(parent.operatorToken.kind))
          || ts.isForOfStatement(parent) || ts.isForInStatement(parent))) return;
        const largeString = ts.isStringLiteralLikeNode(node) && node.text.length >= 2_000;
        if ((largeString || (node.pos > start && (object || ts.isStringLiteralLikeNode(node)))) && valuePosition(node)) {
          const value = data(node);
          if (value !== undefined && (!object || Buffer.byteLength(source.slice(node.pos, node.end)) >= 18)) {
            record(node.getStart(tree), node.end, value, "value");
            return;
          }
          if (ts.isObjectLiteralExpression(node)) return fields(node);
        }
        if (!deferred && (ts.isMethodDeclaration(node) || ts.isThrowStatement(node))) {
          deferred = true;
          node.forEachChild(visit);
          deferred = false;
        } else node.forEachChild(visit);
      }
      visit(tree);
    } finally { file.dispose(); }
  } finally { api.close(); }

  const shareKeys = after > 0 && entries.size > 512;
  const dictionary: string[] = [], constants: string[] = [], immediate: unknown[] = shareKeys ? [dictionary] : [], nested: unknown[] = [];
  const keys: Entry[] = [];
  const ranked = [...entries.values()].sort((a, b) => Math.max(3, b.uses.length) - Math.max(3, a.uses.length) || (a.key < b.key ? -1 : 1));
  for (const entry of ranked) {
    const { uses, key, value } = entry;
    if (value === null) continue;
    const bytes = Buffer.byteLength(key);
    if (typeof value === "string" && uses.length > 1) {
      const gain = uses.reduce((sum, use) => sum + use.width - 2, 0);
      if (shareKeys && gain > bytes / 2 + 5 && uses.every(use => use.pos >= after)) {
        keys.push(entry);
        continue;
      }
      if (gain > bytes + 4 && (!shareKeys || uses.some(use => use.place === "key" || use.pos < start))) {
        entry.binding = prefix + constants.length;
        constants.push(entry.binding + "=" + key);
        continue;
      }
    }
    if (uses.some(use => use.pos > start && use.place !== "key" && use.width >= 14)) {
      const values = uses.every(use => use.nested) ? nested : immediate;
      entry.reader = values === nested ? lazy : eager;
      entry.index = values.length;
      values.push(value);
    }
  }
  let bindings = "";
  if (keys.length) {
    keys.sort((a, b) => a.key < b.key ? -1 : 1);
    const names = keys.map((entry, i) => {
      dictionary.push(entry.value as string);
      entry.binding = prefix + (constants.length + i);
      return entry.binding;
    });
    bindings = "var [" + names.join(",") + "]=(" + initialize + eager + "(0));";
  }
  const chunks = [source.slice(header, prologue)];
  if (constants.length) chunks.push("var ", constants.join(","), ";");
  let offset = prologue;
  for (const { pos, end, entry, place, width } of edits) {
    let name = entry.binding;
    if (place === "directive") name = "";
    else if (!name) {
      if (entry.index === undefined || place === "key" || pos < start || width < 14) continue;
      name = entry.reader + "(" + entry.index + ")";
    }
    if (bindings && pos >= after) {
      chunks.push(source.slice(offset, after), bindings);
      offset = after;
      bindings = "";
    }
    replaced?.(pos, width);
    chunks.push(source.slice(offset, pos));
    if (place === "key") chunks.push("[", name, "]");
    else if (place === "fields") chunks.push("...", name);
    else if (place === "template") chunks.push("${", name, "}");
    else chunks.push(" ", name, " ");
    offset = end;
  }
  chunks.push(source.slice(offset), `\nvar ${eager},${lazy};function ${install}(t,c){${eager}=t;${lazy}=c}\n`);
  const packed = [immediate, nested].map(values => packBytes(JSON.stringify(values)));
  const code = chunks.join("").replace(assignment, () => install).replace(payload, () => JSON.stringify(packed));
  return source.slice(0, header) + transformSync(code, {
    target: "es2022", format: "cjs", charset: "utf8", minify: true, legalComments: "inline",
  }).code;
}
