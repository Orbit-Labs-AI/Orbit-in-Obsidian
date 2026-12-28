import { Document, Scalar, stringify } from "yaml";
import type { CST, Pair, YAMLMap } from "yaml";
import {
  invalidKeyError,
  invalidValueError,
  renameConflictError,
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

export function validateKey(key: unknown): YamlError | null {
  if (typeof key !== "string") {
    return invalidKeyError("Property key must be a string.", "属性名必须是字符串。");
  }
  return null;
}

export function validateValue(value: unknown, maxDepth: number, depth = 0, seen = new Set<object>()): YamlError | null {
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
      const err = validateValue(value[i], maxDepth, depth + 1, seen);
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
    const err = validateValue((value as Record<string, unknown>)[key], maxDepth, depth + 1, seen);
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

function needsDoubleQuoteScalar(value: string): boolean {
  if (value === "---" || value === "...") return true;
  if (value.includes("\r")) return true;
  if (value.endsWith("\n\n")) return true;
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\ufeff]/.test(value)) return true;
  return false;
}

function buildSafeNode(doc: Document, value: YamlValue): unknown {
  if (typeof value === "string") {
    const node = new Scalar(value);
    if (needsDoubleQuoteScalar(value)) {
      node.type = Scalar.QUOTE_DOUBLE;
    }
    return node;
  }
  if (Array.isArray(value)) {
    return value.map((item) => buildSafeNode(doc, item));
  }
  if (value !== null && typeof value === "object") {
    const map = doc.createNode({}) as YAMLMap;
    for (const key of Object.keys(value)) {
      const kNode = new Scalar(key);
      if (!isSafePlainKey(key)) kNode.type = Scalar.QUOTE_DOUBLE;
      map.add(doc.createPair(kNode, buildSafeNode(doc, value[key]!)));
    }
    return map;
  }
  return value;
}

export function stringifyYamlValue(value: YamlValue, eol: "\n" | "\r\n" | "\r" = "\n"): string {
  const doc = new Document();
  doc.contents = doc.createNode(buildSafeNode(doc, value), { aliasDuplicateObjects: false });
  const raw = doc.toString({ nullStr: "", lineWidth: 0, singleQuote: false });
  return eol === "\n" ? raw : raw.replace(/\n/g, eol);
}

function formatBlockEntry(key: string, value: YamlValue, indent: string, eol: string): { readonly text: string; readonly multiline: boolean } {
  const doc = new Document();
  const map = doc.createNode({}) as YAMLMap;
  const kNode = new Scalar(key);
  if (!isSafePlainKey(key)) kNode.type = Scalar.QUOTE_DOUBLE;
  const vNode = doc.createNode(buildSafeNode(doc, value), { aliasDuplicateObjects: false });
  map.add(doc.createPair(kNode, vNode));
  doc.contents = map;
  let rendered = doc.toString({ nullStr: "", lineWidth: 0, singleQuote: false });
  if (rendered.endsWith("\n")) rendered = rendered.slice(0, -1);
  if (indent.length > 0) {
    rendered = rendered
      .split("\n")
      .map((line) => (line.length > 0 ? indent + line : line))
      .join("\n");
  }
  const multiline = rendered.includes("\n");
  const withEol = eol === "\n" ? rendered : rendered.replace(/\n/g, eol);
  return { text: withEol, multiline };
}

function formatFlowValue(value: YamlValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return ".nan";
    if (value === Infinity) return ".inf";
    if (value === -Infinity) return "-.inf";
    return Object.is(value, -0) ? "-0" : String(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(formatFlowValue).join(", ")}]`;
  const parts = Object.keys(value).map((k) => `${formatKey(k)}: ${formatFlowValue(value[k]!)}`);
  return `{${parts.join(", ")}}`;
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

interface BlockEntrySpan {
  readonly key: string;
  readonly keyFrom: number;
  readonly keyTo: number;
  readonly from: number;
  readonly to: number;
  readonly indent: string;
  readonly eol: string;
  readonly bodyEol: string;
  readonly inlineComment: string;
  readonly trailingLines: string;
}

function extractBlockEntries(rest: string, map: YAMLMap): BlockEntrySpan[] {
  const out: BlockEntrySpan[] = [];
  for (const rawPair of map.items) {
    const pair = rawPair as Pair;
    const kNode = pair.key as { range?: [number, number, number] | null; value?: unknown } | null;
    if (!kNode?.range) continue;
    const keyFrom = kNode.range[0];
    const keyTo = kNode.range[1];
    const key = typeof kNode.value === "string" ? kNode.value : String(kNode.value ?? "");
    const from = lineStartOf(rest, keyFrom);
    const indent = rest.slice(from, keyFrom);

    const srcTok = pair.srcToken as CST.BlockMap["items"][number] | undefined;
    const sep = srcTok?.sep ?? [];
    let sepEnd = keyTo;
    let colonEnd = keyTo;
    let sepComment = "";
    let seenNewlineInSep = false;
    for (const tok of sep) {
      const end = tok.offset + tok.source.length;
      if (end > sepEnd) sepEnd = end;
      if (tok.type === "map-value-ind") colonEnd = end;
      if (tok.type === "newline") seenNewlineInSep = true;
      if (tok.type === "comment" && !seenNewlineInSep) {
        let start = tok.offset;
        while (start > colonEnd && (rest.charCodeAt(start - 1) === 32 || rest.charCodeAt(start - 1) === 9)) start--;
        sepComment = rest.slice(start, end);
      }
    }

    const vNode = pair.value as { range?: [number, number, number] | null } | null;
    const vRange = vNode?.range ?? null;
    const rawEnd = Math.max(vRange ? vRange[2] : 0, sepEnd);
    const firstLine = lineEndAfter(rest, keyFrom);

    let inlineComment = "";
    let trailingLines = "";
    let bodyEol = firstLine.eol;
    let to = rawEnd;

    if (vRange === null) {
      inlineComment = sepComment;
      if (rawEnd > firstLine.end) {
        trailingLines = rest.slice(firstLine.end, rawEnd);
      }
    } else if (vRange[1] <= firstLine.contentEnd) {
      const afterVal = rest.slice(vRange[1], firstLine.contentEnd);
      const hashIdx = afterVal.indexOf("#");
      if (hashIdx !== -1) {
        inlineComment = afterVal;
      } else if (sepComment) {
        inlineComment = sepComment;
      }
      if (rawEnd > firstLine.end) {
        trailingLines = rest.slice(firstLine.end, rawEnd);
      }
    } else {
      const checkPos = vRange[1] > 0 && (rest.charCodeAt(vRange[1] - 1) === 10 || rest.charCodeAt(vRange[1] - 1) === 13) ? vRange[1] - 1 : vRange[1];
      const valEndLine = lineEndAfter(rest, checkPos);
      bodyEol = valEndLine.eol;
      if (rawEnd > valEndLine.end) {
        trailingLines = rest.slice(valEndLine.end, rawEnd);
      }
    }

    if (to > from && rest.charCodeAt(to - 1) !== 10 && rest.charCodeAt(to - 1) !== 13) {
      const afterTo = lineEndAfter(rest, to);
      if (afterTo.contentEnd === to) {
        to = afterTo.end;
      }
    }

    let eol = "";
    if (to >= 2 && rest.charCodeAt(to - 2) === 13 && rest.charCodeAt(to - 1) === 10) eol = "\r\n";
    else if (to >= 1 && rest.charCodeAt(to - 1) === 10) eol = "\n";
    else if (to >= 1 && rest.charCodeAt(to - 1) === 13) eol = "\r";
    if (!trailingLines) bodyEol = eol;

    out.push({ key, keyFrom, keyTo, from, to, indent, eol, bodyEol, inlineComment, trailingLines });
  }
  return out;
}

interface FlowEntrySpan {
  readonly key: string;
  readonly keyFrom: number;
  readonly keyTo: number;
  readonly valFrom: number;
  readonly valTo: number;
  readonly pairFrom: number;
  readonly pairTo: number;
  readonly commaFrom: number | null;
}

function extractFlowEntries(rest: string, map: YAMLMap): { readonly openEnd: number; readonly closeStart: number; readonly entries: FlowEntrySpan[] } | null {
  const range = map.range;
  if (!range) return null;
  const openStart = range[0];
  const closeEnd = range[1];
  if (rest[openStart] !== "{" || rest[closeEnd - 1] !== "}") return null;
  const entries: FlowEntrySpan[] = [];
  for (const rawPair of map.items) {
    const pair = rawPair as Pair;
    const kNode = pair.key as { range?: [number, number, number] | null; value?: unknown } | null;
    if (!kNode?.range) continue;
    const keyFrom = kNode.range[0];
    const keyTo = kNode.range[1];
    const key = typeof kNode.value === "string" ? kNode.value : String(kNode.value ?? "");
    const vNode = pair.value as { range?: [number, number, number] | null } | null;
    const srcTok = pair.srcToken as { start?: readonly CST.SourceToken[]; sep?: readonly CST.SourceToken[] } | undefined;

    let commaFrom: number | null = null;
    for (const tok of srcTok?.start ?? []) {
      if (tok.type === "comma") {
        commaFrom = tok.offset;
        break;
      }
    }
    let colonEnd = keyTo;
    for (const tok of srcTok?.sep ?? []) {
      if (tok.type === "map-value-ind") {
        colonEnd = tok.offset + tok.source.length;
        break;
      }
    }
    const valFrom = vNode?.range ? vNode.range[0] : colonEnd;
    const valTo = vNode?.range ? vNode.range[1] : colonEnd;
    const pairTo = Math.max(valTo, colonEnd);
    entries.push({ key, keyFrom, keyTo, valFrom, valTo, pairFrom: keyFrom, pairTo, commaFrom });
  }
  return { openEnd: openStart + 1, closeStart: closeEnd - 1, entries };
}

function computeTargetOrder(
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

function splitGapForReorder(gap: string): { readonly stay: string; readonly attached: string } {
  if (!gap) return { stay: "", attached: "" };
  const parts = gap.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? [];
  const lines = parts.filter((p) => p.length > 0);
  let cut = lines.length;
  while (cut > 0) {
    const line = lines[cut - 1]!;
    if (/^[ \t]*#/.test(line)) cut--;
    else break;
  }
  return {
    stay: lines.slice(0, cut).join(""),
    attached: lines.slice(cut).join(""),
  };
}

function endsWithEol(s: string): boolean {
  return s.endsWith("\n") || s.endsWith("\r");
}

function stripTrailingEol(s: string): { readonly body: string; readonly eol: string } {
  if (s.endsWith("\r\n")) return { body: s.slice(0, -2), eol: "\r\n" };
  if (s.endsWith("\n")) return { body: s.slice(0, -1), eol: "\n" };
  if (s.endsWith("\r")) return { body: s.slice(0, -1), eol: "\r" };
  return { body: s, eol: "" };
}

export interface ParsedForEdit {
  readonly empty: boolean;
  readonly map: YAMLMap | null;
  readonly flow: boolean;
}

export function applySingleOperation(
  rest: string,
  parsed: ParsedForEdit,
  op: YamlOperation,
  docEol: "\n" | "\r\n" | "\r",
  limits: YamlLimits,
): { readonly ok: true; readonly rest: string } | { readonly ok: false; readonly error: YamlError } {
  if (op.kind === "set") {
    const keyErr = validateKey(op.key);
    if (keyErr) return { ok: false, error: keyErr };
    const valErr = validateValue(op.value, limits.maxDepth);
    if (valErr) return { ok: false, error: valErr };
  } else if (op.kind === "remove") {
    const keyErr = validateKey(op.key);
    if (keyErr) return { ok: false, error: keyErr };
  } else if (op.kind === "rename") {
    const fromErr = validateKey(op.from);
    if (fromErr) return { ok: false, error: fromErr };
    const toErr = validateKey(op.to);
    if (toErr) return { ok: false, error: toErr };
  }

  if (parsed.empty || !parsed.map) {
    if (op.kind !== "set") return { ok: true, rest };
    const formatted = formatBlockEntry(op.key, op.value, "", docEol);
    if (rest.length === 0) {
      return { ok: true, rest: formatted.text };
    }
    const hadTrailingEol = endsWithEol(rest);
    const prefix = hadTrailingEol ? rest : rest + docEol;
    return { ok: true, rest: prefix + formatted.text + (hadTrailingEol ? docEol : "") };
  }

  if (parsed.flow) {
    const flowInfo = extractFlowEntries(rest, parsed.map);
    if (!flowInfo) return { ok: true, rest };
    const { openEnd, closeStart, entries } = flowInfo;
    if (op.kind === "set") {
      const existing = entries.find((e) => e.key === op.key);
      const valText = formatFlowValue(op.value);
      if (existing) {
        const prefix = existing.valFrom === existing.keyTo + 1 && rest[existing.keyTo] === ":" ? " " : "";
        return {
          ok: true,
          rest: rest.slice(0, existing.valFrom) + prefix + valText + rest.slice(existing.valTo),
        };
      }
      const pairText = `${formatKey(op.key)}: ${valText}`;
      const sep = entries.length > 0 ? ", " : "";
      const insertAt = entries.length > 0 ? entries[entries.length - 1]!.pairTo : closeStart;
      return {
        ok: true,
        rest: rest.slice(0, insertAt) + sep + pairText + rest.slice(insertAt),
      };
    }
    if (op.kind === "remove") {
      const idx = entries.findIndex((e) => e.key === op.key);
      if (idx === -1) return { ok: true, rest };
      const target = entries[idx]!;
      if (entries.length === 1) {
        return { ok: true, rest: rest.slice(0, openEnd) + rest.slice(closeStart) };
      }
      if (idx === 0) {
        const next = entries[1]!;
        return { ok: true, rest: rest.slice(0, target.pairFrom) + rest.slice(next.pairFrom) };
      }
      const delFrom = target.commaFrom ?? target.pairFrom;
      return { ok: true, rest: rest.slice(0, delFrom) + rest.slice(target.pairTo) };
    }
    if (op.kind === "rename") {
      if (op.from === op.to) return { ok: true, rest };
      const existing = entries.find((e) => e.key === op.from);
      if (!existing) return { ok: true, rest };
      if (entries.some((e) => e.key === op.to)) {
        return { ok: false, error: renameConflictError(op.from, op.to, null) };
      }
      return {
        ok: true,
        rest: rest.slice(0, existing.keyFrom) + formatKey(op.to) + rest.slice(existing.keyTo),
      };
    }
    const keys = entries.map((e) => e.key);
    const ordered = computeTargetOrder(keys, op.order);
    if (ordered.every((k, i) => k === keys[i])) return { ok: true, rest };
    const byKey = new Map(entries.map((e) => [e.key, rest.slice(e.pairFrom, e.pairTo)]));
    const body = ordered.map((k) => byKey.get(k)!).join(", ");
    return { ok: true, rest: rest.slice(0, openEnd) + body + rest.slice(closeStart) };
  }

  const entries = extractBlockEntries(rest, parsed.map);
  const baseIndent = entries[0]?.indent ?? "";

  if (op.kind === "set") {
    const existing = entries.find((e) => e.key === op.key);
    if (existing) {
      const formatted = formatBlockEntry(op.key, op.value, existing.indent, docEol);
      let comment = !formatted.multiline ? existing.inlineComment : "";
      if (comment.startsWith("#")) comment = " " + comment;
      const replacement = formatted.text + comment + existing.bodyEol + existing.trailingLines;
      return {
        ok: true,
        rest: rest.slice(0, existing.from) + replacement + rest.slice(existing.to),
      };
    }
    const formatted = formatBlockEntry(op.key, op.value, baseIndent, docEol);
    if (op.before !== undefined) {
      const anchor = entries.find((e) => e.key === op.before);
      if (anchor) {
        return {
          ok: true,
          rest: rest.slice(0, anchor.from) + formatted.text + docEol + rest.slice(anchor.from),
        };
      }
    }
    if (op.after !== undefined) {
      const anchor = entries.find((e) => e.key === op.after);
      if (anchor) {
        const beforePart = rest.slice(0, anchor.to);
        const afterPart = rest.slice(anchor.to);
        if (anchor.eol) {
          return { ok: true, rest: beforePart + formatted.text + docEol + afterPart };
        }
        return { ok: true, rest: beforePart + docEol + formatted.text + afterPart };
      }
    }
    const last = entries[entries.length - 1];
    if (!last) {
      const hadTrailing = endsWithEol(rest);
      const prefix = hadTrailing ? rest : rest + docEol;
      return { ok: true, rest: prefix + formatted.text + (hadTrailing ? docEol : "") };
    }
    const beforePart = rest.slice(0, last.to);
    const afterPart = rest.slice(last.to);
    if (last.eol) {
      return { ok: true, rest: beforePart + formatted.text + docEol + afterPart };
    }
    return { ok: true, rest: beforePart + docEol + formatted.text + afterPart };
  }

  if (op.kind === "remove") {
    const idx = entries.findIndex((e) => e.key === op.key);
    if (idx === -1) return { ok: true, rest };
    const target = entries[idx]!;
    return { ok: true, rest: rest.slice(0, target.from) + rest.slice(target.to) };
  }

  if (op.kind === "rename") {
    if (op.from === op.to) return { ok: true, rest };
    const target = entries.find((e) => e.key === op.from);
    if (!target) return { ok: true, rest };
    if (entries.some((e) => e.key === op.to)) {
      const line = rest.slice(0, target.keyFrom).split(/\r\n|\r|\n/).length;
      return { ok: false, error: renameConflictError(op.from, op.to, line) };
    }
    return {
      ok: true,
      rest: rest.slice(0, target.keyFrom) + formatKey(op.to) + rest.slice(target.keyTo),
    };
  }

  const keys = entries.map((e) => e.key);
  const ordered = computeTargetOrder(keys, op.order);
  if (ordered.every((k, i) => k === keys[i])) return { ok: true, rest };
  if (entries.length === 0) return { ok: true, rest };

  const header = rest.slice(0, entries[0]!.from);
  const footer = rest.slice(entries[entries.length - 1]!.to);
  const lastHadEol = entries[entries.length - 1]!.eol.length > 0;

  const chunks = new Map<string, string>();
  const strayGaps: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    let attached = "";
    if (i > 0) {
      const gap = rest.slice(entries[i - 1]!.to, entry.from);
      const split = splitGapForReorder(gap);
      if (split.stay) strayGaps.push(split.stay);
      attached = split.attached;
    }
    chunks.set(entry.key, attached + rest.slice(entry.from, entry.to));
  }

  const assembled: string[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const rawChunk = chunks.get(ordered[i]!)!;
    const isLast = i === ordered.length - 1;
    if (!isLast) {
      assembled.push(endsWithEol(rawChunk) ? rawChunk : rawChunk + docEol);
    } else if (lastHadEol) {
      assembled.push(endsWithEol(rawChunk) ? rawChunk : rawChunk + docEol);
    } else {
      const stripped = stripTrailingEol(rawChunk);
      assembled.push(footer.length > 0 ? rawChunk : stripped.body);
    }
  }
  const trailingGaps = strayGaps.join("");
  return { ok: true, rest: header + assembled.join("") + trailingGaps + footer };
}

export function buildEditFailure(text: string, error: YamlError): EditYamlResult {
  return { ok: false, changed: false, text, error };
}

export function buildEditSuccess(original: string, text: string, values: YamlMap): EditYamlResult {
  return { ok: true, changed: text !== original, text, values };
}

export function formatStandaloneYaml(value: YamlValue, eol: "\n" | "\r\n" | "\r"): string {
  if (value === null || typeof value !== "object") {
    const out = stringify(value, null, { nullStr: "", lineWidth: 0, aliasDuplicateObjects: false });
    return eol === "\n" ? out : out.replace(/\n/g, eol);
  }
  return stringifyYamlValue(value, eol);
}
