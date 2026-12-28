import { Document, Scalar, YAMLMap, YAMLSeq, isMap, isScalar, isSeq } from "yaml";
import type { CST, Node, Pair } from "yaml";
import {
  commentUnsafeError,
  invalidKeyError,
  invalidValueError,
  limitError,
  renameConflictError,
  type EditNotFound,
  type EditYamlResult,
  type YamlError,
  type YamlLimits,
  type YamlMap,
  type YamlOperation,
  type YamlValue,
} from "./yaml-errors.ts";

const PLAIN_RESERVED =
  /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE|[-+]?(?:0o[0-7]+|0x[0-9a-fA-F]+|[0-9]+(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|\.[0-9]+(?:[eE][-+]?[0-9]+)?|\.(?:inf|Inf|INF))|\.(?:nan|NaN|NAN))$/;

const UNSAFE_PLAIN_START = /^[\s,\[\]{}#&*!|>'"%@\x60]|^[?:](?:[\s]|$)|^-(?:[\s]|$)/;

export function detectEol(text: string): "\n" | "\r\n" | "\r" {
  const crlf = text.indexOf("\r\n");
  const lf = text.indexOf("\n");
  const cr = text.indexOf("\r");
  if (crlf !== -1 && (lf === -1 || crlf < lf) && (cr === -1 || crlf <= cr)) return "\r\n";
  if (lf !== -1 && (cr === -1 || lf < cr)) return "\n";
  if (cr !== -1) return "\r";
  return "\n";
}

export function deepValueEqual(a: YamlValue, b: YamlValue): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepValueEqual(a[i]!, b[i]!)) return false;
    }
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i]!;
    if (k !== kb[i] || !deepValueEqual(a[k]!, b[k]!)) return false;
  }
  return true;
}

export function validateKey(key: unknown): YamlError | null {
  if (typeof key !== "string") {
    return invalidKeyError("Property key must be a string.", "属性名必须是字符串。");
  }
  return null;
}

export function validateValue(
  value: unknown,
  maxDepth: number,
  maxValueNodes: number,
  depth = 0,
  seen = new Set<object>(),
  visited: { count: number } = { count: 0 },
): YamlError | null {
  visited.count++;
  if (visited.count > maxValueNodes) {
    return limitError("limit-value-nodes", visited.count, maxValueNodes);
  }
  if (depth > maxDepth) {
    return invalidValueError(
      `Property value exceeds maximum nesting depth (${maxDepth}).`,
      `属性值嵌套层数超过上限（${maxDepth} 层）。`,
    );
  }
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") {
    return null;
  }
  if (typeof value !== "object") {
    return invalidValueError(
      `Unsupported property value type: ${typeof value}.`,
      `不支持的属性值类型：${typeof value}。`,
    );
  }
  if (seen.has(value)) {
    return invalidValueError(
      "Property value contains a circular reference.",
      "属性值包含循环引用。",
    );
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = validateValue(value[i], maxDepth, maxValueNodes, depth + 1, seen, visited);
      if (err) {
        seen.delete(value);
        return err;
      }
    }
    seen.delete(value);
    return null;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) {
    seen.delete(value);
    return invalidValueError(
      "Property value must be a plain value, array, or object.",
      "属性值必须是基础值、数组或普通对象。",
    );
  }
  for (const key of Object.keys(value)) {
    const err = validateValue((value as Record<string, unknown>)[key], maxDepth, maxValueNodes, depth + 1, seen, visited);
    if (err) {
      seen.delete(value);
      return err;
    }
  }
  seen.delete(value);
  return null;
}

function isSafePlainKey(key: string): boolean {
  if (key.length === 0 || key.length > 512) return false;
  if (key === "---" || key === "...") return false;
  if (PLAIN_RESERVED.test(key)) return false;
  if (UNSAFE_PLAIN_START.test(key)) return false;
  if (/[\r\n\t\x00-\x1f\x7f-\x9f\u2028\u2029\ufeff]/.test(key)) return false;
  if (/^\s|\s$/.test(key)) return false;
  if (/:(?:\s|$)|[\s]#/.test(key)) return false;
  if (/[\[\]{},]/.test(key)) return false;
  return true;
}

export function formatKey(key: string): string {
  return isSafePlainKey(key) ? key : JSON.stringify(key);
}

function needsDoubleQuoteScalar(value: string, allowBlock: boolean): boolean {
  if (value === "---" || value === "...") return true;
  if (value.includes("\r")) return true;
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\ufeff]/.test(value)) return true;
  if (value.includes("\n")) {
    if (!allowBlock) return true;
    if (
      value.startsWith("\n") ||
      value.endsWith("\n\n") ||
      /^\s/.test(value) ||
      /^\n+$/.test(value) ||
      /[ \t]\n$/.test(value)
    ) {
      return true;
    }
  }
  return false;
}

function buildSafeNode(doc: Document, value: YamlValue, flow: boolean, allowBlock: boolean): Node {
  if (typeof value === "string") {
    const node = new Scalar(value);
    if (needsDoubleQuoteScalar(value, allowBlock && !flow)) {
      node.type = Scalar.QUOTE_DOUBLE;
    }
    return node;
  }
  if (Array.isArray(value)) {
    const seq = new YAMLSeq();
    if (flow) seq.flow = true;
    for (const item of value) {
      seq.items.push(buildSafeNode(doc, item, flow, allowBlock));
    }
    return seq;
  }
  if (value !== null && typeof value === "object") {
    const map = new YAMLMap();
    if (flow) map.flow = true;
    for (const key of Object.keys(value)) {
      const kNode = new Scalar(key);
      if (!isSafePlainKey(key)) kNode.type = Scalar.QUOTE_DOUBLE;
      map.add(doc.createPair(kNode, buildSafeNode(doc, value[key]!, flow, allowBlock)));
    }
    return map;
  }
  return doc.createNode(value) as Node;
}

function renderDocument(
  doc: Document,
  opts: { readonly flow: boolean; readonly indent: string; readonly eol: string; readonly stripFinalEol: boolean },
): string {
  let rendered = doc.toString({
    nullStr: opts.flow ? "null" : "",
    lineWidth: 0,
    singleQuote: false,
    flowCollectionPadding: false,
  });
  if (opts.stripFinalEol && rendered.endsWith("\n")) {
    rendered = rendered.slice(0, -1);
  }
  if (opts.indent.length > 0) {
    rendered = rendered
      .split("\n")
      .map((line) => (line.length > 0 ? opts.indent + line : line))
      .join("\n");
  }
  return opts.eol === "\n" ? rendered : rendered.replace(/\n/g, opts.eol);
}

function formatFlowValue(value: YamlValue): string {
  const doc = new Document();
  const seq = new YAMLSeq();
  seq.flow = true;
  seq.items.push(buildSafeNode(doc, value, true, false));
  doc.contents = seq;
  const rendered = renderDocument(doc, { flow: true, indent: "", eol: "\n", stripFinalEol: true });
  return rendered.slice(1, -1);
}

function formatBlockEntry(key: string, value: YamlValue, indent: string, eol: string, allowBlock: boolean): string {
  const doc = new Document();
  const map = new YAMLMap();
  const kNode = new Scalar(key);
  if (!isSafePlainKey(key)) kNode.type = Scalar.QUOTE_DOUBLE;
  map.add(doc.createPair(kNode, buildSafeNode(doc, value, false, allowBlock)));
  doc.contents = map;
  return renderDocument(doc, { flow: false, indent, eol, stripFinalEol: true });
}

function formatBlockSeqItem(value: YamlValue, indent: string, eol: string, allowBlock: boolean): string {
  const doc = new Document();
  const seq = new YAMLSeq();
  seq.items.push(buildSafeNode(doc, value, false, allowBlock));
  doc.contents = seq;
  return renderDocument(doc, { flow: false, indent, eol, stripFinalEol: true });
}

export function formatStandaloneYaml(value: YamlValue, eol: "\n" | "\r\n" | "\r"): string {
  const doc = new Document();
  doc.contents = buildSafeNode(doc, value, false, true);
  return renderDocument(doc, { flow: false, indent: "", eol, stripFinalEol: false });
}

function attachFirstLineComment(formatted: string, inlineComment: string): string {
  if (!inlineComment) return formatted;
  const comment = inlineComment.startsWith("#") ? " " + inlineComment : inlineComment;
  const lf = formatted.indexOf("\n");
  const cr = formatted.indexOf("\r");
  const nl = lf === -1 ? cr : cr === -1 ? lf : Math.min(lf, cr);
  if (nl === -1) return formatted + comment;
  return formatted.slice(0, nl) + comment + formatted.slice(nl);
}

function lineStartOf(text: string, offset: number): number {
  let i = offset;
  while (i > 0) {
    const ch = text.charCodeAt(i - 1);
    if (ch === 10 || ch === 13) break;
    i--;
  }
  return i;
}

function lineEndAfter(text: string, offset: number): { readonly contentEnd: number; readonly end: number; readonly eol: string } {
  let i = offset;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 10) return { contentEnd: i, end: i + 1, eol: "\n" };
    if (ch === 13) {
      if (text.charCodeAt(i + 1) === 10) return { contentEnd: i, end: i + 2, eol: "\r\n" };
      return { contentEnd: i, end: i + 1, eol: "\r" };
    }
    i++;
  }
  return { contentEnd: text.length, end: text.length, eol: "" };
}

function trailingEolOf(text: string, from: number, to: number): string {
  if (to >= from + 2 && text.charCodeAt(to - 2) === 13 && text.charCodeAt(to - 1) === 10) return "\r\n";
  if (to >= from + 1 && text.charCodeAt(to - 1) === 10) return "\n";
  if (to >= from + 1 && text.charCodeAt(to - 1) === 13) return "\r";
  return "";
}

function endsWithEol(s: string): boolean {
  return s.endsWith("\n") || s.endsWith("\r");
}

export function stripTrailingEol(s: string): { readonly body: string; readonly eol: string } {
  if (s.endsWith("\r\n")) return { body: s.slice(0, -2), eol: "\r\n" };
  if (s.endsWith("\n")) return { body: s.slice(0, -1), eol: "\n" };
  if (s.endsWith("\r")) return { body: s.slice(0, -1), eol: "\r" };
  return { body: s, eol: "" };
}

function trueBlockNodeEnd(rest: string, node: unknown, fallbackOffset: number): number {
  if (!node || typeof node !== "object") {
    return lineEndAfter(rest, fallbackOffset).end;
  }
  if (isSeq(node) && !node.flow) {
    if (node.items.length === 0) {
      const r = node.range;
      return lineEndAfter(rest, r ? r[0] : fallbackOffset).end;
    }
    const lastIdx = node.items.length - 1;
    const cst = node.srcToken as CST.BlockSequence | undefined;
    const dashTok = cst?.items[lastIdx]?.start.find((t) => t.type === "seq-item-ind");
    const itemFallback = dashTok ? dashTok.offset : node.range ? node.range[0] : fallbackOffset;
    return trueBlockNodeEnd(rest, node.items[lastIdx], itemFallback);
  }
  if (isMap(node) && !node.flow) {
    if (node.items.length === 0) {
      const r = node.range;
      return lineEndAfter(rest, r ? r[0] : fallbackOffset).end;
    }
    const lastPair = node.items[node.items.length - 1] as Pair;
    const kNode = lastPair.key as { range?: [number, number, number] | null } | null;
    const srcTok = lastPair.srcToken as CST.BlockMap["items"][number] | undefined;
    let colonEnd = kNode?.range ? kNode.range[1] : fallbackOffset;
    for (const tok of srcTok?.sep ?? []) {
      if (tok.type === "map-value-ind") colonEnd = tok.offset + tok.source.length;
    }
    return trueBlockNodeEnd(rest, lastPair.value, Math.max(kNode?.range ? kNode.range[1] : fallbackOffset, colonEnd));
  }
  const r = (node as { range?: [number, number, number] | null }).range;
  if (!r || r[0] === r[1]) {
    return lineEndAfter(rest, fallbackOffset).end;
  }
  if (r[1] > 0 && (rest.charCodeAt(r[1] - 1) === 10 || rest.charCodeAt(r[1] - 1) === 13)) {
    return r[1];
  }
  return lineEndAfter(rest, r[1]).end;
}

function endsWithBlockScalar(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (isScalar(node)) {
    return node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED;
  }
  if (isSeq(node) && !node.flow && node.items.length > 0) {
    return endsWithBlockScalar(node.items[node.items.length - 1]);
  }
  if (isMap(node) && !node.flow && node.items.length > 0) {
    const last = node.items[node.items.length - 1] as Pair;
    return endsWithBlockScalar(last.value);
  }
  return false;
}

function isBlockScalarKeepChomp(rest: string, node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (isScalar(node)) {
    if (node.type !== Scalar.BLOCK_LITERAL && node.type !== Scalar.BLOCK_FOLDED) return false;
    const range = node.range;
    if (!range) return false;
    const headerLine = lineEndAfter(rest, range[0]);
    const header = rest.slice(range[0], headerLine.contentEnd);
    return /^[|>][0-9]*\+/.test(header) || /^[|>]\+[0-9]*/.test(header);
  }
  if (isSeq(node) && !node.flow && node.items.length > 0) {
    return isBlockScalarKeepChomp(rest, node.items[node.items.length - 1]);
  }
  if (isMap(node) && !node.flow && node.items.length > 0) {
    const last = node.items[node.items.length - 1] as Pair;
    return isBlockScalarKeepChomp(rest, last.value);
  }
  return false;
}

function suffixStartsWithIndentedComment(suffix: string, baseIndentLen: number): boolean {
  let i = 0;
  while (i < suffix.length) {
    const lineEnd = lineEndAfter(suffix, i);
    const line = suffix.slice(i, lineEnd.contentEnd);
    let spaces = 0;
    while (spaces < line.length && line.charCodeAt(spaces) === 32) spaces++;
    if (spaces < line.length) {
      return line.charCodeAt(spaces) === 35 && spaces > baseIndentLen;
    }
    i = lineEnd.end;
  }
  return false;
}

function leadingBlankLinesLength(text: string): number {
  let i = 0;
  while (i < text.length) {
    const lineEnd = lineEndAfter(text, i);
    const line = text.slice(i, lineEnd.contentEnd);
    if (line.trim().length > 0) break;
    i = lineEnd.end;
  }
  return i;
}

function extractCommentLines(gap: string): string {
  if (!gap) return "";
  const parts = gap.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? [];
  let out = "";
  for (const part of parts) {
    if (part.length > 0 && /^[ \t]*#/.test(part)) out += part;
  }
  return out;
}

function nodeKeyToString(node: unknown): string {
  if (isScalar(node)) {
    const v = node.value;
    if (v === null || v === undefined) return "";
    return typeof v === "string" ? v : String(v);
  }
  if (node && typeof node === "object" && "toString" in node && typeof node.toString === "function") {
    return String(node.toString());
  }
  return String(node);
}

export interface BlockEntrySpan {
  readonly key: string;
  readonly keyFrom: number;
  readonly keyTo: number;
  readonly from: number;
  readonly to: number;
  readonly indent: string;
  readonly eol: string;
  readonly inlineComment: string;
  readonly isKeepBlockScalar: boolean;
  readonly isBlockScalarEnd: boolean;
  readonly valueNode: unknown;
}

export function extractBlockEntries(rest: string, map: YAMLMap): BlockEntrySpan[] {
  const out: BlockEntrySpan[] = [];
  for (const rawPair of map.items) {
    const pair = rawPair as Pair;
    const kNode = pair.key as { range?: [number, number, number] | null } | null;
    if (!kNode?.range) continue;
    const keyFrom = kNode.range[0];
    const keyTo = kNode.range[1];
    const key = nodeKeyToString(kNode);
    const srcTok = pair.srcToken as CST.BlockMap["items"][number] | undefined;

    let entryStartOffset = keyFrom;
    for (const tok of srcTok?.start ?? []) {
      if (tok.type === "explicit-key-ind") {
        entryStartOffset = tok.offset;
        break;
      }
    }
    const from = lineStartOf(rest, entryStartOffset);
    const indent = rest.slice(from, entryStartOffset);

    const sep = srcTok?.sep ?? [];
    let colonEnd = keyTo;
    let sepComment = "";
    let seenNewlineInSep = false;
    for (const tok of sep) {
      const end = tok.offset + tok.source.length;
      if (tok.type === "map-value-ind") colonEnd = end;
      if (tok.type === "newline") seenNewlineInSep = true;
      if (tok.type === "comment" && !seenNewlineInSep) {
        let start = tok.offset;
        while (start > colonEnd && (rest.charCodeAt(start - 1) === 32 || rest.charCodeAt(start - 1) === 9)) start--;
        sepComment = rest.slice(start, end);
      }
    }

    const vNode = pair.value as { range?: [number, number, number] | null; type?: string } | null;
    const vRange = vNode?.range ?? null;
    const isEmptyValue = vNode === null || (isScalar(vNode) && vRange !== null && vRange[0] === vRange[1]);
    const keyLine = lineEndAfter(rest, Math.max(keyTo, colonEnd));

    let to: number;
    let inlineComment = "";

    if (isEmptyValue) {
      to = keyLine.end;
      if (sepComment) {
        inlineComment = sepComment;
      } else {
        const tail = rest.slice(colonEnd, keyLine.contentEnd);
        if (tail.includes("#")) inlineComment = tail;
      }
    } else if (vRange !== null && vRange[1] <= keyLine.contentEnd) {
      to = keyLine.end;
      const afterVal = rest.slice(vRange[1], keyLine.contentEnd);
      if (afterVal.includes("#")) {
        inlineComment = afterVal;
      } else if (sepComment) {
        inlineComment = sepComment;
      }
    } else if (vRange !== null) {
      to = trueBlockNodeEnd(rest, vNode, Math.max(keyTo, colonEnd));
      if (sepComment) {
        inlineComment = sepComment;
      } else if (isScalar(vNode) && (vNode.type === Scalar.BLOCK_LITERAL || vNode.type === Scalar.BLOCK_FOLDED)) {
        const headerLine = lineEndAfter(rest, vRange[0]);
        const headerSlice = rest.slice(vRange[0], headerLine.contentEnd);
        const hashIdx = headerSlice.search(/[ \t]#/);
        if (hashIdx !== -1) {
          let start = hashIdx;
          while (start > 0 && (headerSlice.charCodeAt(start - 1) === 32 || headerSlice.charCodeAt(start - 1) === 9)) {
            start--;
          }
          inlineComment = headerSlice.slice(start);
        }
      }
    } else {
      to = keyLine.end;
    }

    const eol = trailingEolOf(rest, from, to);
    out.push({
      key,
      keyFrom,
      keyTo,
      from,
      to,
      indent,
      eol,
      inlineComment,
      isKeepBlockScalar: isBlockScalarKeepChomp(rest, vNode),
      isBlockScalarEnd: endsWithBlockScalar(vNode),
      valueNode: vNode,
    });
  }
  return out;
}

export interface FlowEntrySpan {
  readonly key: string;
  readonly keyFrom: number;
  readonly keyTo: number;
  readonly hasColon: boolean;
  readonly colonEnd: number;
  readonly valFrom: number;
  readonly valTo: number;
  readonly pairFrom: number;
  readonly pairTo: number;
  readonly commaFrom: number | null;
  readonly commaEnd: number | null;
  readonly valueNode: unknown;
}

export function extractFlowEntries(
  rest: string,
  map: YAMLMap,
): { readonly openEnd: number; readonly closeStart: number; readonly hasComments: boolean; readonly entries: FlowEntrySpan[] } | null {
  const range = map.range;
  if (!range) return null;
  const openStart = range[0];
  const closeEnd = range[1];
  if (rest[openStart] !== "{" || rest[closeEnd - 1] !== "}") return null;

  let hasComments = false;
  const mapTok = map.srcToken as CST.FlowCollection | undefined;
  if (mapTok?.end?.some((t) => t.type === "comment" && t.offset < closeEnd - 1)) {
    hasComments = true;
  }

  const entries: FlowEntrySpan[] = [];
  for (const rawPair of map.items) {
    const pair = rawPair as Pair;
    const kNode = pair.key as { range?: [number, number, number] | null } | null;
    if (!kNode?.range) continue;
    const keyFrom = kNode.range[0];
    const keyTo = kNode.range[1];
    const key = nodeKeyToString(kNode);
    const vNode = pair.value as { range?: [number, number, number] | null } | null;
    const srcTok = pair.srcToken as { start?: readonly CST.SourceToken[]; sep?: readonly CST.SourceToken[]; value?: { end?: readonly CST.SourceToken[] } } | undefined;

    let commaFrom: number | null = null;
    let commaEnd: number | null = null;
    let pairFrom = keyFrom;
    for (const tok of srcTok?.start ?? []) {
      if (tok.type === "comment") hasComments = true;
      if (tok.type === "comma") {
        commaFrom = tok.offset;
        commaEnd = tok.offset + tok.source.length;
      }
      if (tok.type === "explicit-key-ind" && tok.offset < pairFrom) {
        pairFrom = tok.offset;
      }
    }
    let hasColon = false;
    let colonEnd = keyTo;
    for (const tok of srcTok?.sep ?? []) {
      if (tok.type === "comment") hasComments = true;
      if (tok.type === "map-value-ind") {
        hasColon = true;
        colonEnd = tok.offset + tok.source.length;
      }
    }
    if (srcTok?.value?.end?.some((t) => t.type === "comment")) hasComments = true;
    const vRange = vNode?.range ?? null;
    const valFrom = vRange ? vRange[0] : colonEnd;
    const valTo = vRange ? vRange[1] : colonEnd;
    const pairTo = Math.max(valTo, colonEnd);
    if (!hasComments && vRange && vRange[2] > vRange[1] && rest.slice(vRange[1], vRange[2]).includes("#")) {
      hasComments = true;
    }
    entries.push({
      key,
      keyFrom,
      keyTo,
      hasColon,
      colonEnd,
      valFrom,
      valTo,
      pairFrom,
      pairTo,
      commaFrom,
      commaEnd,
      valueNode: vNode,
    });
  }
  if (!hasComments && entries.length > 0) {
    const tail = rest.slice(entries[entries.length - 1]!.pairTo, closeEnd - 1);
    if (tail.includes("#")) hasComments = true;
  }
  return { openEnd: openStart + 1, closeStart: closeEnd - 1, hasComments, entries };
}

function lcsMatches(oldItems: readonly YamlValue[], newItems: readonly YamlValue[]): Array<readonly [number, number]> {
  const m = oldItems.length;
  const n = newItems.length;
  if (m === 0 || n === 0) return [];
  if (m * n > 10000) {
    const pairs: Array<readonly [number, number]> = [];
    let prefix = 0;
    while (prefix < m && prefix < n && deepValueEqual(oldItems[prefix]!, newItems[prefix]!)) {
      pairs.push([prefix, prefix]);
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < m - prefix &&
      suffix < n - prefix &&
      deepValueEqual(oldItems[m - 1 - suffix]!, newItems[n - 1 - suffix]!)
    ) {
      suffix++;
    }
    for (let k = suffix - 1; k >= 0; k--) {
      pairs.push([m - 1 - k, n - 1 - k]);
    }
    return pairs;
  }
  const dp = new Int32Array((m + 1) * (n + 1));
  const cols = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (deepValueEqual(oldItems[i]!, newItems[j]!)) {
        dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)]! + 1;
      } else {
        const down = dp[(i + 1) * cols + j]!;
        const right = dp[i * cols + (j + 1)]!;
        dp[i * cols + j] = down >= right ? down : right;
      }
    }
  }
  const pairs: Array<readonly [number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (deepValueEqual(oldItems[i]!, newItems[j]!)) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

interface BlockSeqItemSpan {
  readonly from: number;
  readonly to: number;
  readonly indent: string;
  readonly inlineComment: string;
  readonly isKeepBlock: boolean;
}

function editBlockSequenceInPlace(
  rest: string,
  entry: BlockEntrySpan,
  seqNode: YAMLSeq,
  oldItems: readonly YamlValue[],
  newItems: readonly YamlValue[],
  docEol: string,
  allowTrailingBlock: boolean,
): string | null {
  const cst = seqNode.srcToken as CST.BlockSequence | undefined;
  if (!cst || cst.type !== "block-seq" || cst.items.length !== seqNode.items.length || oldItems.length !== seqNode.items.length) {
    return null;
  }

  const spans: BlockSeqItemSpan[] = [];
  for (let i = 0; i < cst.items.length; i++) {
    const cstItem = cst.items[i]!;
    const dashTok = cstItem.start.find((t) => t.type === "seq-item-ind");
    if (!dashTok) return null;
    const itemFrom = lineStartOf(rest, dashTok.offset);
    const itemIndent = rest.slice(itemFrom, dashTok.offset);
    const valNode = seqNode.items[i] as { range?: [number, number, number] | null } | null;
    const vRange = valNode?.range ?? null;
    const dashLine = lineEndAfter(rest, dashTok.offset);
    let itemTo: number;
    let inlineComment = "";
    if (!vRange || vRange[0] === vRange[1]) {
      itemTo = dashLine.end;
      const tail = rest.slice(dashTok.offset + 1, dashLine.contentEnd);
      if (tail.includes("#")) inlineComment = tail;
    } else if (vRange[1] <= dashLine.contentEnd) {
      itemTo = dashLine.end;
      const tail = rest.slice(vRange[1], dashLine.contentEnd);
      if (tail.includes("#")) inlineComment = tail;
    } else {
      itemTo = trueBlockNodeEnd(rest, valNode, dashTok.offset);
    }
    spans.push({
      from: itemFrom,
      to: itemTo,
      indent: itemIndent,
      inlineComment,
      isKeepBlock: isBlockScalarKeepChomp(rest, valNode),
    });
  }

  if (spans.length === 0) return null;

  if (newItems.length === 0) {
    let preservedComments = extractCommentLines(rest.slice(lineEndAfter(rest, entry.from).end, spans[0]!.from));
    for (let i = 1; i < spans.length; i++) {
      preservedComments += extractCommentLines(rest.slice(spans[i - 1]!.to, spans[i]!.from));
    }
    const base = attachFirstLineComment(formatBlockEntry(entry.key, [], entry.indent, docEol, false), entry.inlineComment);
    if (!preservedComments) return base + entry.eol;
    const tailComments = entry.eol ? preservedComments : stripTrailingEol(preservedComments).body;
    return base + docEol + tailComments;
  }

  const header = rest.slice(entry.from, spans[0]!.from);
  const defaultIndent = spans[spans.length - 1]!.indent;
  const matches = lcsMatches(oldItems, newItems);

  const outSegments: Array<{ readonly text: string; readonly keepBlock: boolean }> = [];
  let prevOld = -1;
  let prevNew = -1;

  const emitGapComments = (fromOld: number, toOld: number) => {
    const startIdx = Math.max(1, fromOld + 1);
    const endIdx = Math.min(spans.length - 1, toOld);
    for (let k = startIdx; k <= endIdx; k++) {
      const gap = rest.slice(spans[k - 1]!.to, spans[k]!.from);
      const comments = extractCommentLines(gap);
      if (comments) outSegments.push({ text: comments, keepBlock: false });
    }
  };

  const processRegion = (oldStart: number, oldEnd: number, newStart: number, newEnd: number, nextGapText: string) => {
    const oldCount = oldEnd - oldStart;
    const newCount = newEnd - newStart;
    const paired = Math.min(oldCount, newCount);
    const trailingRegion = oldEnd === oldItems.length && newEnd === newItems.length;

    if (trailingRegion && oldCount > paired && paired > 0) {
      emitGapComments(oldStart + paired - 1, oldEnd - 1);
    }

    for (let p = 0; p < paired; p++) {
      const oIdx = oldStart + p;
      const nIdx = newStart + p;
      if (oIdx > 0 && oIdx > oldStart) {
        const gap = rest.slice(spans[oIdx - 1]!.to, spans[oIdx]!.from);
        if (gap) outSegments.push({ text: gap, keepBlock: false });
      } else if (oIdx > 0 && oldStart === prevOld + 1 && prevOld >= 0) {
        const gap = rest.slice(spans[prevOld]!.to, spans[oIdx]!.from);
        if (gap) outSegments.push({ text: gap, keepBlock: false });
      }
      const oldSpan = spans[oIdx]!;
      const isFinalItem = nIdx === newItems.length - 1;
      const allowBlock = !(isFinalItem && !allowTrailingBlock) && !suffixStartsWithIndentedComment(nextGapText, oldSpan.indent.length);
      const rendered = attachFirstLineComment(
        formatBlockSeqItem(newItems[nIdx]!, oldSpan.indent, docEol, allowBlock),
        oldSpan.inlineComment,
      );
      outSegments.push({ text: rendered + docEol, keepBlock: false });
    }

    if (oldCount > paired && (!trailingRegion || paired === 0)) {
      emitGapComments(oldStart + paired - 1, oldEnd - 1);
    }

    for (let nIdx = newStart + paired; nIdx < newEnd; nIdx++) {
      const isFinalItem = nIdx === newItems.length - 1;
      const allowBlock = !(isFinalItem && !allowTrailingBlock) && !suffixStartsWithIndentedComment(nextGapText, defaultIndent.length);
      const rendered = formatBlockSeqItem(newItems[nIdx]!, defaultIndent, docEol, allowBlock);
      outSegments.push({ text: rendered + docEol, keepBlock: false });
    }
  };

  for (const [mOld, mNew] of matches) {
    const nextGap = mOld > 0 ? rest.slice(spans[mOld - 1]!.to, spans[mOld]!.from) : "";
    if (mOld > prevOld + 1 || mNew > prevNew + 1) {
      processRegion(prevOld + 1, mOld, prevNew + 1, mNew, nextGap);
      if (mOld > prevOld + 1 && mOld > 0) {
        const commentsBeforeMatch = extractCommentLines(rest.slice(spans[mOld - 1]!.to, spans[mOld]!.from));
        if (commentsBeforeMatch) outSegments.push({ text: commentsBeforeMatch, keepBlock: false });
      } else if (prevOld >= 0 && mOld === prevOld + 1) {
        const gap = rest.slice(spans[prevOld]!.to, spans[mOld]!.from);
        if (gap) outSegments.push({ text: gap, keepBlock: false });
      }
    } else if (prevOld >= 0) {
      const gap = rest.slice(spans[prevOld]!.to, spans[mOld]!.from);
      if (gap) outSegments.push({ text: gap, keepBlock: false });
    }
    const span = spans[mOld]!;
    outSegments.push({ text: rest.slice(span.from, span.to), keepBlock: span.isKeepBlock });
    prevOld = mOld;
    prevNew = mNew;
  }

  if (prevOld + 1 < oldItems.length || prevNew + 1 < newItems.length) {
    processRegion(prevOld + 1, oldItems.length, prevNew + 1, newItems.length, rest.slice(entry.to));
  }

  let body = header;
  for (let i = 0; i < outSegments.length; i++) {
    const seg = outSegments[i]!;
    const isLast = i === outSegments.length - 1;
    if (!isLast) {
      body += endsWithEol(seg.text) ? seg.text : seg.text + docEol;
    } else if (entry.eol) {
      body += endsWithEol(seg.text) ? seg.text : seg.text + entry.eol;
    } else if (seg.keepBlock) {
      body += seg.text;
    } else {
      body += stripTrailingEol(seg.text).body;
    }
  }
  return body;
}

function flowSeqHasInternalComments(seqNode: YAMLSeq, rest: string, start: number, end: number): boolean {
  const cst = seqNode.srcToken as CST.FlowCollection | undefined;
  if (cst) {
    if (cst.end.some((t) => t.type === "comment" && t.offset < end - 1)) return true;
    for (const item of cst.items) {
      if (item.start.some((t) => t.type === "comment") || item.sep?.some((t) => t.type === "comment")) {
        return true;
      }
      const vEnd = (item.value as { end?: readonly CST.SourceToken[] } | undefined)?.end;
      if (vEnd?.some((t) => t.type === "comment")) return true;
    }
    return false;
  }
  return rest.slice(start + 1, end - 1).includes("#");
}

function editFlowSequenceInPlace(
  rest: string,
  seqNode: YAMLSeq,
  oldItems: readonly YamlValue[],
  newItems: readonly YamlValue[],
): { readonly from: number; readonly to: number; readonly replacement: string } | null {
  const range = seqNode.range;
  if (!range || rest[range[0]] !== "[" || rest[range[1] - 1] !== "]") return null;
  if (oldItems.length !== seqNode.items.length) return null;

  const cst = seqNode.srcToken as CST.FlowCollection | undefined;
  const hasComments = flowSeqHasInternalComments(seqNode, rest, range[0], range[1]);

  if (!hasComments) {
    if (newItems.length === 0) {
      return { from: range[0], to: range[1], replacement: "[]" };
    }
    const oldSlices: string[] = [];
    for (const item of seqNode.items) {
      const r = (item as { range?: [number, number, number] | null } | null)?.range;
      if (!r) return null;
      oldSlices.push(rest.slice(r[0], r[1]));
    }
    const matches = lcsMatches(oldItems, newItems);
    const matchByNew = new Map<number, number>();
    for (const [oi, ni] of matches) matchByNew.set(ni, oi);
    const parts: string[] = [];
    for (let ni = 0; ni < newItems.length; ni++) {
      const oi = matchByNew.get(ni);
      parts.push(oi !== undefined ? oldSlices[oi]! : formatFlowValue(newItems[ni]!));
    }
    return { from: range[0], to: range[1], replacement: `[${parts.join(", ")}]` };
  }

  if (oldItems.length > 0 && newItems.length >= oldItems.length) {
    let prefixMatches = true;
    for (let i = 0; i < oldItems.length; i++) {
      if (!deepValueEqual(oldItems[i]!, newItems[i]!)) {
        prefixMatches = false;
        break;
      }
    }
    if (prefixMatches && newItems.length > oldItems.length) {
      const lastItem = seqNode.items[oldItems.length - 1] as { range?: [number, number, number] | null } | null;
      if (lastItem?.range) {
        const added = newItems.slice(oldItems.length).map(formatFlowValue).join(", ");
        const insertAt = lastItem.range[1];
        return { from: insertAt, to: insertAt, replacement: ", " + added };
      }
    }
  }

  if (newItems.length === oldItems.length) {
    const patches: Array<{ readonly from: number; readonly to: number; readonly replacement: string }> = [];
    for (let i = 0; i < oldItems.length; i++) {
      if (deepValueEqual(oldItems[i]!, newItems[i]!)) continue;
      const r = (seqNode.items[i] as { range?: [number, number, number] | null } | null)?.range;
      if (!r) return null;
      patches.push({ from: r[0], to: r[1], replacement: formatFlowValue(newItems[i]!) });
    }
    let next = rest.slice(range[0], range[1]);
    for (let i = patches.length - 1; i >= 0; i--) {
      const p = patches[i]!;
      next = next.slice(0, p.from - range[0]) + p.replacement + next.slice(p.to - range[0]);
    }
    return { from: range[0], to: range[1], replacement: next };
  }

  if (cst && newItems.length > 0 && newItems.length < oldItems.length) {
    const matches = lcsMatches(oldItems, newItems);
    if (matches.length === newItems.length) {
      const kept = new Set(matches.map(([oi]) => oi));
      const patches: Array<{ readonly from: number; readonly to: number; readonly replacement: string }> = [];
      for (let i = 0; i < oldItems.length; i++) {
        if (kept.has(i)) continue;
        const r = (seqNode.items[i] as { range?: [number, number, number] | null } | null)?.range;
        if (!r) return null;
        const cstItem = cst.items[i];
        const commaTok = cstItem?.start.find((t) => t.type === "comma");
        if (commaTok) {
          patches.push({ from: commaTok.offset, to: commaTok.offset + commaTok.source.length, replacement: "" });
        } else if (i + 1 < cst.items.length) {
          const nextComma = cst.items[i + 1]?.start.find((t) => t.type === "comma");
          if (nextComma) {
            patches.push({ from: nextComma.offset, to: nextComma.offset + nextComma.source.length, replacement: "" });
          }
        }
        patches.push({ from: r[0], to: r[1], replacement: "" });
      }
      patches.sort((a, b) => b.from - a.from);
      let next = rest.slice(range[0], range[1]);
      for (const p of patches) {
        next = next.slice(0, p.from - range[0]) + p.replacement + next.slice(p.to - range[0]);
      }
      return { from: range[0], to: range[1], replacement: next };
    }
  }

  return null;
}

export function computeTargetOrder(
  keys: readonly string[],
  order: readonly string[] | ((a: string, b: string) => number),
): string[] {
  if (typeof order === "function") {
    return keys
      .map((key, index) => ({ key, index }))
      .sort((a, b) => order(a.key, b.key) || a.index - b.index)
      .map((item) => item.key);
  }
  const rank = new Map<string, number>();
  for (let i = 0; i < order.length; i++) {
    const k = order[i]!;
    if (!rank.has(k)) rank.set(k, i);
  }
  return keys
    .map((key, index) => ({ key, index, r: rank.get(key) ?? order.length }))
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .map((item) => item.key);
}

function leadingSpacesOf(line: string): number {
  let i = 0;
  while (i < line.length && line.charCodeAt(i) === 32) i++;
  return i;
}

function isCommentLine(line: string): boolean {
  const s = leadingSpacesOf(line);
  return s < line.length && line.charCodeAt(s) === 35;
}

function splitLinesPreservingEol(text: string): string[] {
  if (!text) return [];
  const parts = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? [];
  return parts.filter((p) => p.length > 0);
}

function splitHeaderForReorder(header: string, baseIndentLen: number): { readonly docHeader: string; readonly attached: string } {
  if (!header) return { docHeader: "", attached: "" };
  const lines = splitLinesPreservingEol(header);
  let cut = lines.length;
  while (cut > 0) {
    const line = lines[cut - 1]!;
    if (isCommentLine(line) && leadingSpacesOf(line) <= baseIndentLen) cut--;
    else break;
  }
  return {
    docHeader: lines.slice(0, cut).join(""),
    attached: lines.slice(cut).join(""),
  };
}

function splitGapForReorder(
  gap: string,
  baseIndentLen: number,
): { readonly trailingIndented: string; readonly slotSep: string; readonly attached: string } {
  if (!gap) return { trailingIndented: "", slotSep: "", attached: "" };
  const lines = splitLinesPreservingEol(gap);
  let start = 0;
  while (start < lines.length) {
    const line = lines[start]!;
    if (isCommentLine(line) && leadingSpacesOf(line) > baseIndentLen) start++;
    else break;
  }
  let end = lines.length;
  while (end > start) {
    const line = lines[end - 1]!;
    if (isCommentLine(line) && leadingSpacesOf(line) <= baseIndentLen) end--;
    else break;
  }
  return {
    trailingIndented: lines.slice(0, start).join(""),
    slotSep: lines.slice(start, end).join(""),
    attached: lines.slice(end).join(""),
  };
}

function stripLeadingBlankLines(text: string): string {
  const skip = leadingBlankLinesLength(text);
  return skip > 0 ? text.slice(skip) : text;
}

function applyBlockSetUpdate(
  rest: string,
  entry: BlockEntrySpan,
  currentValue: YamlValue,
  newValue: YamlValue,
  docEol: string,
): { readonly from: number; readonly to: number; readonly replacement: string } | null {
  const allowTrailingBlock = !suffixStartsWithIndentedComment(rest.slice(entry.to), entry.indent.length);
  if (Array.isArray(currentValue) && Array.isArray(newValue) && isSeq(entry.valueNode)) {
    if (entry.valueNode.flow) {
      const flowEdit = editFlowSequenceInPlace(rest, entry.valueNode, currentValue, newValue);
      if (flowEdit) return flowEdit;
      const vr = entry.valueNode.range;
      if (vr && flowSeqHasInternalComments(entry.valueNode, rest, vr[0], vr[1])) {
        return null;
      }
    } else {
      const blockEdit = editBlockSequenceInPlace(
        rest,
        entry,
        entry.valueNode,
        currentValue,
        newValue,
        docEol,
        allowTrailingBlock,
      );
      if (blockEdit !== null) {
        return { from: entry.from, to: entry.to, replacement: blockEdit };
      }
    }
  }
  const formatted = formatBlockEntry(entry.key, newValue, entry.indent, docEol, allowTrailingBlock);
  const withComment = attachFirstLineComment(formatted, entry.inlineComment);
  return { from: entry.from, to: entry.to, replacement: withComment + entry.eol };
}

function applyPatchesLinear(
  rest: string,
  patches: Array<{ readonly from: number; readonly to: number; readonly replacement: string }>,
  appended: readonly string[],
  lastEntry: BlockEntrySpan | undefined,
  docEol: string,
): string {
  patches.sort((a, b) => a.from - b.from);
  const parts: string[] = [];
  let cursor = 0;
  for (const p of patches) {
    parts.push(rest.slice(cursor, p.from), p.replacement);
    cursor = p.to;
  }
  if (appended.length > 0 && lastEntry) {
    const insertAt = lastEntry.to;
    if (insertAt >= cursor) {
      parts.push(rest.slice(cursor, insertAt));
      const appendedBlock = appended.join(docEol);
      if (lastEntry.eol) {
        parts.push(appendedBlock + docEol);
      } else {
        parts.push(docEol + appendedBlock);
      }
      cursor = insertAt;
    }
  }
  parts.push(rest.slice(cursor));
  return parts.join("");
}

export interface ParsedForEdit {
  readonly empty: boolean;
  readonly map: YAMLMap | null;
  readonly flow: boolean;
  readonly values: YamlMap;
}

export function applyOperationBatch(
  rest: string,
  parsed: ParsedForEdit,
  operations: readonly YamlOperation[],
  startIndex: number,
  docEol: "\n" | "\r\n" | "\r",
  limits: YamlLimits,
): { readonly ok: true; readonly rest: string; readonly consumed: number } | { readonly ok: false; readonly error: YamlError } {
  const firstOp = operations[startIndex]!;

  if (parsed.empty || !parsed.map) {
    if (firstOp.kind !== "set") return { ok: true, rest, consumed: 1 };
    const allowBlock = !suffixStartsWithIndentedComment("", 0);
    const formatted = formatBlockEntry(firstOp.key, firstOp.value, "", docEol, allowBlock);
    if (rest.length === 0) {
      return { ok: true, rest: formatted, consumed: 1 };
    }
    const hadTrailingEol = endsWithEol(rest);
    const prefix = hadTrailingEol ? rest : rest + docEol;
    return { ok: true, rest: prefix + formatted + (hadTrailingEol ? docEol : ""), consumed: 1 };
  }

  if (parsed.flow) {
    const res = applySingleFlowOperation(rest, parsed.map, parsed.values, firstOp);
    if (!res.ok) return res;
    return { ok: true, rest: res.rest, consumed: 1 };
  }

  const entries = extractBlockEntries(rest, parsed.map);
  const baseIndent = entries[0]?.indent ?? "";
  const entryByKey = new Map<string, { readonly entry: BlockEntrySpan; readonly index: number }>();
  for (let i = 0; i < entries.length; i++) {
    entryByKey.set(entries[i]!.key, { entry: entries[i]!, index: i });
  }

  if (firstOp.kind === "order") {
    return { ok: true, rest: applyBlockOrder(rest, entries, firstOp.order, docEol), consumed: 1 };
  }

  const touchedIndices = new Set<number>();
  const touchedKeys = new Set<string>();
  const patches: Array<{ readonly from: number; readonly to: number; readonly replacement: string }> = [];
  const appended: string[] = [];
  let consumed = 0;

  for (let i = startIndex; i < operations.length; i++) {
    const op = operations[i]!;
    if (op.kind === "order") break;

    if (op.kind === "set") {
      if (touchedKeys.has(op.key)) break;
      const existing = entryByKey.get(op.key);
      if (existing) {
        if (touchedIndices.has(existing.index)) break;
        const curVal = parsed.values[op.key]!;
        if (deepValueEqual(curVal, op.value)) {
          consumed++;
          continue;
        }
        if (appended.length > 0 && existing.index === entries.length - 1) break;
        const patch = applyBlockSetUpdate(rest, existing.entry, curVal, op.value, docEol);
        if (!patch) {
          if (consumed > 0) break;
          return {
            ok: false,
            error: commentUnsafeError(
              `Cannot rewrite commented flow list "${op.key}" without losing internal comments.`,
              `无法在不丢失内部注释的前提下重写包含注释的行内列表“${op.key}”。`,
            ),
          };
        }
        patches.push(patch);
        touchedIndices.add(existing.index);
        touchedKeys.add(op.key);
        consumed++;
        continue;
      }

      if (op.before !== undefined) {
        if (consumed > 0) break;
        const anchor = entryByKey.get(op.before)?.entry;
        const allowBlock = anchor
          ? !suffixStartsWithIndentedComment(rest.slice(anchor.from), baseIndent.length)
          : !suffixStartsWithIndentedComment(rest.slice(entries[entries.length - 1]?.to ?? rest.length), baseIndent.length);
        const formatted = formatBlockEntry(op.key, op.value, baseIndent, docEol, allowBlock);
        if (anchor) {
          return { ok: true, rest: rest.slice(0, anchor.from) + formatted + docEol + rest.slice(anchor.from), consumed: 1 };
        }
        return { ok: true, rest: appendNewBlockEntry(rest, entries, formatted, docEol), consumed: 1 };
      }

      if (op.after !== undefined) {
        if (consumed > 0) break;
        const anchor = entryByKey.get(op.after)?.entry;
        const allowBlock = anchor
          ? !suffixStartsWithIndentedComment(rest.slice(anchor.to), baseIndent.length)
          : !suffixStartsWithIndentedComment(rest.slice(entries[entries.length - 1]?.to ?? rest.length), baseIndent.length);
        const formatted = formatBlockEntry(op.key, op.value, baseIndent, docEol, allowBlock);
        if (anchor) {
          const beforePart = rest.slice(0, anchor.to);
          const afterPart = rest.slice(anchor.to);
          if (anchor.eol) {
            return { ok: true, rest: beforePart + formatted + docEol + afterPart, consumed: 1 };
          }
          return { ok: true, rest: beforePart + docEol + formatted + afterPart, consumed: 1 };
        }
        return { ok: true, rest: appendNewBlockEntry(rest, entries, formatted, docEol), consumed: 1 };
      }

      if (entries.length === 0) {
        if (consumed > 0) break;
        const formatted = formatBlockEntry(op.key, op.value, baseIndent, docEol, true);
        return { ok: true, rest: appendNewBlockEntry(rest, entries, formatted, docEol), consumed: 1 };
      }

      const lastIdx = entries.length - 1;
      if (touchedIndices.has(lastIdx)) break;
      const allowBlock = !suffixStartsWithIndentedComment(rest.slice(entries[lastIdx]!.to), baseIndent.length);
      appended.push(formatBlockEntry(op.key, op.value, baseIndent, docEol, allowBlock));
      touchedKeys.add(op.key);
      consumed++;
      continue;
    }

    if (op.kind === "remove") {
      if (touchedKeys.has(op.key)) break;
      const existing = entryByKey.get(op.key);
      if (!existing) {
        consumed++;
        continue;
      }
      if (touchedIndices.has(existing.index)) break;
      if (appended.length > 0 && existing.index === entries.length - 1) break;
      const prevEntry = existing.index > 0 ? entries[existing.index - 1] : undefined;
      if (prevEntry && (prevEntry.isKeepBlockScalar || prevEntry.isBlockScalarEnd) && touchedIndices.has(existing.index - 1)) break;

      let delTo = existing.entry.to;
      if (prevEntry && prevEntry.isBlockScalarEnd) {
        const gapBefore = rest.slice(prevEntry.to, existing.entry.from);
        if (!extractCommentLines(gapBefore)) {
          const suffixAfter = rest.slice(existing.entry.to);
          if (suffixStartsWithIndentedComment(suffixAfter, prevEntry.indent.length)) {
            if (consumed > 0) break;
            return {
              ok: false,
              error: commentUnsafeError(
                `Cannot remove property "${op.key}" because the preceding block scalar "${prevEntry.key}" would absorb an indented comment below it.`,
                `无法删除属性“${op.key}”，因为前方的多行文本属性“${prevEntry.key}”会吸收其下方带缩进的注释。`,
              ),
            };
          }
          if (prevEntry.isKeepBlockScalar) {
            const blankAfter = leadingBlankLinesLength(suffixAfter);
            if (blankAfter > 0) delTo += blankAfter;
          }
        }
        touchedIndices.add(existing.index - 1);
      }
      patches.push({ from: existing.entry.from, to: delTo, replacement: "" });
      touchedIndices.add(existing.index);
      touchedKeys.add(op.key);
      consumed++;
      continue;
    }

    if (op.kind === "rename") {
      if (op.from === op.to) {
        consumed++;
        continue;
      }
      if (touchedKeys.has(op.from) || touchedKeys.has(op.to)) break;
      const existing = entryByKey.get(op.from);
      if (!existing) {
        consumed++;
        continue;
      }
      if (entryByKey.has(op.to)) {
        if (consumed > 0) break;
        const line = rest.slice(0, existing.entry.keyFrom).split(/\r\n|\r|\n/).length;
        return { ok: false, error: renameConflictError(op.from, op.to, line) };
      }
      if (touchedIndices.has(existing.index)) break;
      patches.push({ from: existing.entry.keyFrom, to: existing.entry.keyTo, replacement: formatKey(op.to) });
      touchedIndices.add(existing.index);
      touchedKeys.add(op.from);
      touchedKeys.add(op.to);
      consumed++;
      continue;
    }

    void limits;
  }

  if (consumed === 0) return { ok: true, rest, consumed: 1 };
  if (patches.length === 0 && appended.length === 0) return { ok: true, rest, consumed };

  const nextRest = applyPatchesLinear(rest, patches, appended, entries[entries.length - 1], docEol);
  return { ok: true, rest: nextRest, consumed };
}

function appendNewBlockEntry(rest: string, entries: readonly BlockEntrySpan[], formatted: string, docEol: string): string {
  const last = entries[entries.length - 1];
  if (!last) {
    const hadTrailing = endsWithEol(rest);
    const prefix = hadTrailing ? rest : rest + docEol;
    return prefix + formatted + (hadTrailing ? docEol : "");
  }
  const beforePart = rest.slice(0, last.to);
  const afterPart = rest.slice(last.to);
  if (last.eol) {
    return beforePart + formatted + docEol + afterPart;
  }
  return beforePart + docEol + formatted + afterPart;
}

function applyBlockOrder(
  rest: string,
  entries: readonly BlockEntrySpan[],
  order: readonly string[] | ((a: string, b: string) => number),
  docEol: string,
): string {
  const keys = entries.map((e) => e.key);
  const ordered = computeTargetOrder(keys, order);
  if (ordered.every((k, i) => k === keys[i]) || entries.length === 0) return rest;

  const baseIndentLen = entries[0]!.indent.length;
  const headerSplit = splitHeaderForReorder(rest.slice(0, entries[0]!.from), baseIndentLen);
  const footer = rest.slice(entries[entries.length - 1]!.to);
  const lastHadEol = entries[entries.length - 1]!.eol.length > 0;

  const attachedByIndex: string[] = new Array(entries.length).fill("");
  const trailingIndentedByIndex: string[] = new Array(entries.length).fill("");
  const slotSeps: string[] = new Array(entries.length).fill("");

  attachedByIndex[0] = headerSplit.attached;
  for (let i = 1; i < entries.length; i++) {
    const gap = rest.slice(entries[i - 1]!.to, entries[i]!.from);
    const split = splitGapForReorder(gap, baseIndentLen);
    trailingIndentedByIndex[i - 1] = split.trailingIndented;
    slotSeps[i] = split.slotSep;
    attachedByIndex[i] = split.attached;
  }

  let effectiveFooter = footer;
  if (footer) {
    const footerLines = splitLinesPreservingEol(footer);
    let cut = 0;
    while (cut < footerLines.length && isCommentLine(footerLines[cut]!) && leadingSpacesOf(footerLines[cut]!) > baseIndentLen) {
      cut++;
    }
    if (cut > 0) {
      trailingIndentedByIndex[entries.length - 1] = footerLines.slice(0, cut).join("");
      effectiveFooter = footerLines.slice(cut).join("");
    }
  }

  const chunks = new Map<
    string,
    { readonly prefix: string; readonly body: string; readonly suffix: string; readonly keepBlock: boolean }
  >();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const suffix = trailingIndentedByIndex[i]!;
    chunks.set(entry.key, {
      prefix: attachedByIndex[i]!,
      body: rest.slice(entry.from, entry.to),
      suffix,
      keepBlock: entry.isKeepBlockScalar && suffix.length === 0,
    });
  }

  const out: string[] = [headerSplit.docHeader];
  for (let i = 0; i < ordered.length; i++) {
    const chunk = chunks.get(ordered[i]!)!;
    const isLast = i === ordered.length - 1;
    const raw = chunk.prefix + chunk.body + chunk.suffix;
    if (!isLast) {
      out.push(endsWithEol(raw) ? raw : raw + docEol);
      const rawSep = slotSeps[i + 1]!;
      out.push(chunk.keepBlock ? stripLeadingBlankLines(rawSep) : rawSep);
    } else if (lastHadEol || effectiveFooter.length > 0) {
      out.push(endsWithEol(raw) ? raw : raw + docEol);
    } else if (chunk.keepBlock) {
      out.push(raw);
    } else {
      out.push(stripTrailingEol(raw).body);
    }
  }
  const lastChunk = chunks.get(ordered[ordered.length - 1]!)!;
  out.push(lastChunk.keepBlock ? stripLeadingBlankLines(effectiveFooter) : effectiveFooter);
  return out.join("");
}

function applySingleFlowOperation(
  rest: string,
  map: YAMLMap,
  values: YamlMap,
  op: YamlOperation,
): { readonly ok: true; readonly rest: string } | { readonly ok: false; readonly error: YamlError } {
  const flowInfo = extractFlowEntries(rest, map);
  if (!flowInfo) return { ok: true, rest };
  const { openEnd, closeStart, hasComments, entries } = flowInfo;

  if (op.kind === "set") {
    const existing = entries.find((e) => e.key === op.key);
    if (existing) {
      if (deepValueEqual(values[op.key]!, op.value)) return { ok: true, rest };
      if (Array.isArray(values[op.key]) && Array.isArray(op.value) && isSeq(existing.valueNode) && existing.valueNode.flow) {
        const seqPatch = editFlowSequenceInPlace(rest, existing.valueNode, values[op.key] as YamlValue[], op.value);
        if (seqPatch) {
          return { ok: true, rest: rest.slice(0, seqPatch.from) + seqPatch.replacement + rest.slice(seqPatch.to) };
        }
      }
      const valText = formatFlowValue(op.value);
      if (!existing.hasColon) {
        return { ok: true, rest: rest.slice(0, existing.keyTo) + ": " + valText + rest.slice(existing.keyTo) };
      }
      return { ok: true, rest: rest.slice(0, existing.colonEnd) + " " + valText + rest.slice(existing.pairTo) };
    }
    const pairText = `${formatKey(op.key)}: ${formatFlowValue(op.value)}`;
    if (op.before !== undefined) {
      const anchor = entries.find((e) => e.key === op.before);
      if (anchor) {
        return { ok: true, rest: rest.slice(0, anchor.pairFrom) + pairText + ", " + rest.slice(anchor.pairFrom) };
      }
    }
    if (op.after !== undefined) {
      const anchor = entries.find((e) => e.key === op.after);
      if (anchor) {
        return { ok: true, rest: rest.slice(0, anchor.pairTo) + ", " + pairText + rest.slice(anchor.pairTo) };
      }
    }
    if (entries.length === 0) {
      return { ok: true, rest: rest.slice(0, closeStart) + pairText + rest.slice(closeStart) };
    }
    const last = entries[entries.length - 1]!;
    const afterLast = rest.slice(last.pairTo, closeStart);
    const hasTrailingComma = /^\s*,/.test(afterLast);
    const sep = hasTrailingComma ? " " : ", ";
    const insertAt = hasTrailingComma ? last.pairTo + afterLast.indexOf(",") + 1 : last.pairTo;
    return { ok: true, rest: rest.slice(0, insertAt) + sep + pairText + rest.slice(insertAt) };
  }

  if (op.kind === "remove") {
    const idx = entries.findIndex((e) => e.key === op.key);
    if (idx === -1) return { ok: true, rest };
    const target = entries[idx]!;
    if (entries.length === 1) {
      if (!hasComments) return { ok: true, rest: rest.slice(0, openEnd) + rest.slice(closeStart) };
      return { ok: true, rest: rest.slice(0, target.pairFrom) + rest.slice(target.pairTo) };
    }
    if (idx === 0) {
      const next = entries[1]!;
      if (next.commaFrom !== null && next.commaEnd !== null) {
        const between = rest.slice(next.commaEnd, next.pairFrom);
        if (between.includes("#")) {
          return { ok: true, rest: rest.slice(0, target.pairFrom) + rest.slice(next.commaEnd) };
        }
      }
      return { ok: true, rest: rest.slice(0, target.pairFrom) + rest.slice(next.pairFrom) };
    }
    if (target.commaFrom !== null && target.commaEnd !== null) {
      const between = rest.slice(target.commaEnd, target.pairFrom);
      if (between.includes("#")) {
        return {
          ok: true,
          rest: rest.slice(0, target.commaFrom) + between + rest.slice(target.pairTo),
        };
      }
      return { ok: true, rest: rest.slice(0, target.commaFrom) + rest.slice(target.pairTo) };
    }
    return { ok: true, rest: rest.slice(0, target.pairFrom) + rest.slice(target.pairTo) };
  }

  if (op.kind === "rename") {
    if (op.from === op.to) return { ok: true, rest };
    const existing = entries.find((e) => e.key === op.from);
    if (!existing) return { ok: true, rest };
    if (entries.some((e) => e.key === op.to)) {
      return { ok: false, error: renameConflictError(op.from, op.to, null) };
    }
    return { ok: true, rest: rest.slice(0, existing.keyFrom) + formatKey(op.to) + rest.slice(existing.keyTo) };
  }

  const keys = entries.map((e) => e.key);
  const ordered = computeTargetOrder(keys, op.order);
  if (ordered.every((k, i) => k === keys[i])) return { ok: true, rest };
  if (hasComments) {
    return {
      ok: false,
      error: commentUnsafeError(
        "Cannot reorder a braced flow mapping that contains comments without losing comments.",
        "无法在不丢失注释的前提下重排包含注释的花括号映射。",
      ),
    };
  }
  const byKey = new Map(entries.map((e) => [e.key, rest.slice(e.pairFrom, e.pairTo)]));
  const body = ordered.map((k) => byKey.get(k)!).join(", ");
  return { ok: true, rest: rest.slice(0, openEnd) + body + rest.slice(closeStart) };
}

export function buildEditFailure(text: string, error: YamlError): EditYamlResult {
  return { ok: false, changed: false, text, error };
}

export function buildEditSuccess(
  original: string,
  text: string,
  values: YamlMap,
  notFound: readonly EditNotFound[],
): EditYamlResult {
  return { ok: true, changed: text !== original, text, values, notFound };
}
