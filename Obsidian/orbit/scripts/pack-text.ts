import { SourceMap, type SourceMapPayload } from "node:module";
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
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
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

interface TextEdit {
  readonly origStart: number;
  readonly origEnd: number;
  readonly outStart: number;
  readonly outEnd: number;
}

function composePackedMap(
  rawMapText: string,
  transformMapText: string,
  prefix: string,
  source: string,
  preTransform: string,
  edits: readonly TextEdit[],
): string {
  const raw = JSON.parse(rawMapText) as SourceMapPayload;
  const rawLookup = new SourceMap(raw);
  const step2 = JSON.parse(transformMapText) as { mappings: string };
  const srcStarts = lineStarts(source);
  const preStarts = lineStarts(preTransform);
  const prefixStarts = lineStarts(prefix);
  const lineShift = prefixStarts.length - 1;
  const firstColShift = prefix.length - prefixStarts[lineShift]!;

  const sourceIndex = new Map<string, number>();
  raw.sources.forEach((s, idx) => { if (s !== null) sourceIndex.set(s, idx); });
  const nameIndex = new Map<string, number>();
  (raw.names ?? []).forEach((n, idx) => nameIndex.set(n, idx));

  const mapBackToSource = (outOffset: number): number => {
    let lo = 0, hi = edits.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (edits[mid]!.outEnd <= outOffset) lo = mid + 1;
      else hi = mid;
    }
    const prev = lo > 0 ? edits[lo - 1] : undefined;
    const cur = edits[lo];
    if (cur && cur.outStart <= outOffset && outOffset < cur.outEnd) return cur.origStart;
    const delta = prev ? prev.origEnd - prev.outEnd : 0;
    return Math.max(0, Math.min(source.length, outOffset + delta));
  };

  const outLines: string[][] = [];
  for (let i = 0; i < lineShift; i++) outLines.push([]);
  const mappings = step2.mappings;
  let genLine = 0, genCol = 0, origLine = 0, origCol = 0, i = 0;
  let prevSrc = 0, prevOrigLine = 0, prevOrigCol = 0, prevName = 0;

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
      let result = 0, shift = 0, cont = true;
      while (cont) {
        const digit = VLQ_VALUE[mappings.charCodeAt(i++)]!;
        cont = (digit & 32) !== 0;
        result += (digit & 31) << shift;
        shift += 5;
      }
      fields.push((result & 1) !== 0 ? -(result >>> 1) : result >>> 1);
    }
    if (fields.length < 4) {
      if (fields.length >= 1) genCol += fields[0]!;
      continue;
    }
    genCol += fields[0]!;
    origLine += fields[2]!;
    origCol += fields[3]!;
    const outLine = genLine + lineShift;
    const outCol = genLine === 0 ? genCol + firstColShift : genCol;
    while (outLines.length <= outLine) outLines.push([]);

    const preLineStart = preStarts[origLine];
    if (preLineStart === undefined) continue;
    const srcOffset = mapBackToSource(preLineStart + origCol);
    const [srcLine, srcCol] = offsetToLineCol(srcStarts, srcOffset);
    const found = rawLookup.findEntry(srcLine, srcCol);
    if (!("originalSource" in found) || !found.originalSource) continue;
    const sIdx = sourceIndex.get(found.originalSource);
    if (sIdx === undefined) continue;
    const lineSegments = outLines[outLine]!;
    const prevGenCol = lineSegments.length ? Number(lineSegments.pop()!) : 0;
    let seg = encodeVlq(outCol - prevGenCol)
      + encodeVlq(sIdx - prevSrc)
      + encodeVlq(found.originalLine - prevOrigLine)
      + encodeVlq(found.originalColumn - prevOrigCol);
    prevSrc = sIdx;
    prevOrigLine = found.originalLine;
    prevOrigCol = found.originalColumn;
    if ("name" in found && typeof found.name === "string" && found.name) {
      const nIdx = nameIndex.get(found.name);
      if (nIdx !== undefined) {
        seg += encodeVlq(nIdx - prevName);
        prevName = nIdx;
      }
    }
    lineSegments.push(seg, String(outCol));
  }

  return JSON.stringify({
    ...raw,
    mappings: outLines.map(segs => {
      if (segs.length) segs.pop();
      return segs.join(",");
    }).join(";"),
  });
}

export function packTextWithMap(
  source: string,
  mapText?: string,
  replaced?: (offset: number, bytes: number) => void,
): { readonly code: string; readonly map?: string } {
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
  const chunks: string[] = [];
  const textEdits: TextEdit[] = [];
  let outPos = 0;
  const push = (text: string) => { chunks.push(text); outPos += text.length; };
  const pushEdit = (origStart: number, origEnd: number, text: string) => {
    const outStart = outPos;
    push(text);
    textEdits.push({ origStart, origEnd, outStart, outEnd: outPos });
  };
  if (header > 0) textEdits.push({ origStart: 0, origEnd: header, outStart: 0, outEnd: 0 });
  push(source.slice(header, prologue));
  if (constants.length) pushEdit(prologue, prologue, "var " + constants.join(",") + ";");
  let offset = prologue;
  for (const { pos, end, entry, place, width } of edits) {
    let name = entry.binding;
    if (place === "directive") name = "";
    else if (!name) {
      if (entry.index === undefined || place === "key" || pos < start || width < 14) continue;
      name = entry.reader + "(" + entry.index + ")";
    }
    if (bindings && pos >= after) {
      push(source.slice(offset, after));
      pushEdit(after, after, bindings);
      offset = after;
      bindings = "";
    }
    replaced?.(pos, width);
    push(source.slice(offset, pos));
    const rep = place === "key" ? "[" + name + "]"
      : place === "fields" ? "..." + name
      : place === "template" ? "${" + name + "}"
      : " " + name + " ";
    pushEdit(pos, end, rep);
    offset = end;
  }
  push(source.slice(offset));
  pushEdit(source.length, source.length, `\nvar ${eager},${lazy};function ${install}(t,c){${eager}=t;${lazy}=c}\n`);
  const packed = [immediate, nested].map(values => packBytes(JSON.stringify(values)));
  const rawJoined = chunks.join("");
  const packedJson = JSON.stringify(packed);
  let code = rawJoined;
  const applySimple = (needle: string, rep: string) => {
    const idx = code.indexOf(needle);
    if (idx < 0) return;
    const delta = rep.length - needle.length;
    code = code.slice(0, idx) + rep + code.slice(idx + needle.length);
    if (!mapText || delta === 0) return;
    for (let k = 0; k < textEdits.length; k++) {
      const e = textEdits[k]!;
      if (e.outStart >= idx + needle.length) {
        textEdits[k] = { origStart: e.origStart, origEnd: e.origEnd, outStart: e.outStart + delta, outEnd: e.outEnd + delta };
      } else if (e.outEnd > idx) {
        textEdits[k] = { origStart: e.origStart, origEnd: e.origEnd, outStart: e.outStart, outEnd: e.outEnd + delta };
      }
    }
  };
  applySimple(assignment, install);
  applySimple(payload, packedJson);
  const bannerPrefix = source.slice(0, header);
  const transformed = transformSync(code, {
    target: "es2022", format: "cjs", charset: "utf8", minify: true, legalComments: "inline",
    ...(mapText ? { sourcemap: true, sourcesContent: false } : {}),
  });
  const finalCode = bannerPrefix + transformed.code;
  if (!mapText) return { code: finalCode };
  return { code: finalCode, map: composePackedMap(mapText, transformed.map, bannerPrefix, source, code, textEdits) };
}

export function packText(source: string, replaced?: (offset: number, bytes: number) => void) {
  return packTextWithMap(source, undefined, replaced).code;
}
