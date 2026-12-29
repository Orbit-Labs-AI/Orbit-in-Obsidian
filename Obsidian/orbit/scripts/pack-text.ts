import { gzipSync } from "node:zlib";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

const VLQ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < VLQ_CHARS.length; i++) VLQ_VALUE[VLQ_CHARS.charCodeAt(i)] = i;

function encodeVlq(value: number): string {
  let vlq = value < 0 ? ((-value) << 1) | 1 : value << 1;
  let out = "";
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += VLQ_CHARS[digit]!;
  } while (vlq > 0);
  return out;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(starts: readonly number[], offset: number): readonly [number, number] {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return [lo, offset - starts[lo]!];
}

interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function remapSourceMap(mapText: string, source: string, output: string, replacements: readonly Replacement[]): string {
  const map = JSON.parse(mapText) as { mappings: string; [key: string]: unknown };
  const inStarts = lineStarts(source);
  const outStarts = lineStarts(output);
  const byOutLine = new Map<number, (readonly number[])[]>();
  const mappings = map.mappings;

  let repIndex = 0;
  let cumDelta = 0;
  const mapOffset = (offset: number): number => {
    while (repIndex < replacements.length && replacements[repIndex]!.end <= offset) {
      const r = replacements[repIndex]!;
      cumDelta += r.text.length - (r.end - r.start);
      repIndex++;
    }
    const cur = replacements[repIndex];
    if (cur && cur.start <= offset && offset < cur.end) return cur.start + cumDelta;
    return offset + cumDelta;
  };

  let genLine = 0;
  let genCol = 0;
  let srcIdx = 0;
  let origLine = 0;
  let origCol = 0;
  let nameIdx = 0;
  let maxOutLine = 0;
  let i = 0;

  while (i < mappings.length) {
    const ch = mappings.charCodeAt(i);
    if (ch === 59) {
      genLine++;
      genCol = 0;
      i++;
      continue;
    }
    if (ch === 44) {
      i++;
      continue;
    }
    const fields: number[] = [];
    while (i < mappings.length) {
      const c = mappings.charCodeAt(i);
      if (c === 44 || c === 59) break;
      let result = 0;
      let shift = 0;
      let cont = true;
      while (cont) {
        const digit = VLQ_VALUE[mappings.charCodeAt(i++)]!;
        if (digit < 0) throw new Error("Invalid VLQ digit in source map");
        cont = (digit & 32) !== 0;
        result |= (digit & 31) << shift;
        shift += 5;
      }
      fields.push((result & 1) ? -(result >>> 1) : (result >>> 1));
    }
    if (!fields.length) continue;
    genCol += fields[0]!;
    const hasSrc = fields.length >= 4;
    const hasName = fields.length >= 5;
    if (hasSrc) {
      srcIdx += fields[1]!;
      origLine += fields[2]!;
      origCol += fields[3]!;
      if (hasName) nameIdx += fields[4]!;
    }
    const lineStart = inStarts[genLine] ?? source.length;
    const newOffset = mapOffset(lineStart + genCol);
    const [outLine, outCol] = offsetToLineCol(outStarts, newOffset);
    if (outLine > maxOutLine) maxOutLine = outLine;
    let list = byOutLine.get(outLine);
    if (!list) {
      list = [];
      byOutLine.set(outLine, list);
    }
    const prev = list.at(-1);
    if (prev && prev[0] === outCol) continue;
    list.push(hasName ? [outCol, srcIdx, origLine, origCol, nameIdx] : hasSrc ? [outCol, srcIdx, origLine, origCol] : [outCol]);
  }

  let prevSrc = 0;
  let prevOrigLine = 0;
  let prevOrigCol = 0;
  let prevName = 0;
  const outLines: string[] = [];
  for (let line = 0; line <= maxOutLine; line++) {
    const segs = byOutLine.get(line);
    if (!segs?.length) {
      outLines.push("");
      continue;
    }
    let prevCol = 0;
    const encoded: string[] = [];
    for (const seg of segs) {
      let s = encodeVlq(seg[0]! - prevCol);
      prevCol = seg[0]!;
      if (seg.length >= 4) {
        s += encodeVlq(seg[1]! - prevSrc) + encodeVlq(seg[2]! - prevOrigLine) + encodeVlq(seg[3]! - prevOrigCol);
        prevSrc = seg[1]!;
        prevOrigLine = seg[2]!;
        prevOrigCol = seg[3]!;
        if (seg.length >= 5) {
          s += encodeVlq(seg[4]! - prevName);
          prevName = seg[4]!;
        }
      }
      encoded.push(s);
    }
    outLines.push(encoded.join(","));
  }
  return JSON.stringify({ ...map, mappings: outLines.join(";") });
}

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

export function packTextWithMap(source: string, mapText?: string): { readonly code: string; readonly map?: string } {
  const payload = "ORBIT_PACKED_TEXT", assignment = "ORBIT_TEXT_TABLE=";
  const start = source.indexOf(payload);
  const assignAt = source.indexOf(assignment);
  if (start < 0 || start !== source.lastIndexOf(payload) || assignAt < 0 || assignAt !== source.lastIndexOf(assignment)) {
    throw new Error("Missing or ambiguous text table initializer");
  }
  let suffix = 0;
  function binding() {
    let name: string;
    do name = "$" + (suffix++).toString(36); while (source.includes(name));
    return name;
  }
  const table = binding(), copy = binding();
  const counts = new Map<string, number>();
  const candidates: { pos: number; end: number; word: string; object: boolean; bytes: number }[] = [];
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
            const bytes = Buffer.byteLength(word);
            if (bytes >= (object ? 20 : 10)) {
              counts.set(word, (counts.get(word) ?? 0) + 1);
              candidates.push({ pos: node.getStart(file.sourceFile), end: node.end, word, object, bytes });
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
  const edits = candidates.filter(c => c.object ? c.bytes >= 20 : c.bytes >= 16 || (counts.get(c.word) ?? 0) >= 2);
  const freq = new Map<string, number>();
  for (const e of edits) freq.set(e.word, (freq.get(e.word) ?? 0) + 1);
  const values = [...freq.keys()].sort((a, b) => freq.get(b)! - freq.get(a)! || (a < b ? -1 : a > b ? 1 : 0));
  const index = new Map(values.map((word, i) => [word, i]));
  const packed = gzipSync(JSON.stringify(values), { level: 9 }).toString("base64");
  const replacements: Replacement[] = [
    { start: assignAt, end: assignAt + assignment.length, text: table + "=" },
    { start, end: start + payload.length, text: JSON.stringify(packed) },
    ...edits.map(({ pos, end, word, object }) => {
      const i = index.get(word)!;
      const text = (/[\w$]/.test(source[pos - 1]!) ? " " : "") + (object ? copy + "(" + i + ")" : table + "[" + i + "]");
      return { start: pos, end, text };
    }),
  ].sort((a, b) => a.start - b.start);

  const chunks: string[] = [];
  let offset = 0;
  for (const r of replacements) {
    if (r.start < offset) throw new Error("Overlapping text table edits");
    chunks.push(source.slice(offset, r.start), r.text);
    offset = r.end;
  }
  chunks.push(source.slice(offset), `\nvar ${table};function ${copy}(i){return JSON.parse(${table}[i])}\n`);
  const code = chunks.join("");
  return mapText === undefined ? { code } : { code, map: remapSourceMap(mapText, source, code, replacements) };
}

export function packText(source: string): string {
  return packTextWithMap(source).code;
}
