import { LineCounter, isAlias, isMap, isPair, isScalar, isSeq, parseDocument } from "yaml";
import type { Document, Node, YAMLMap } from "yaml";
import {
  applySingleOperation,
  buildEditFailure,
  buildEditSuccess,
  detectEol,
  formatStandaloneYaml,
  validateValue,
} from "./yaml-edit.ts";
import {
  DEFAULT_YAML_LIMITS,
  classifyParseError,
  duplicateKeyError,
  limitError,
  notMappingError,
  resolveLimits,
  unresolvedAliasError,
  type EditYamlOptions,
  type EditYamlResult,
  type ParseValueResult,
  type PropertyEntry,
  type ReadYamlOptions,
  type ReadYamlResult,
  type SetPropertyOptions,
  type StringifyOptions,
  type YamlArray,
  type YamlError,
  type YamlErrorCode,
  type YamlLimits,
  type YamlMap,
  type YamlMessage,
  type YamlOperation,
  type YamlScalar,
  type YamlValue,
} from "./yaml-errors.ts";

export { DEFAULT_YAML_LIMITS };
export type {
  EditYamlOptions,
  EditYamlResult,
  ParseValueResult,
  PropertyEntry,
  ReadYamlOptions,
  ReadYamlResult,
  SetPropertyOptions,
  StringifyOptions,
  YamlArray,
  YamlError,
  YamlErrorCode,
  YamlLimits,
  YamlMap,
  YamlMessage,
  YamlOperation,
  YamlScalar,
  YamlValue,
};

function precheckText(text: string, limits: YamlLimits): YamlError | null {
  if (text.length > limits.maxBytes) {
    return limitError("limit-bytes", text.length, limits.maxBytes);
  }
  let lines = 1;
  let flowDepth = 0;
  let quote = 0;
  let escaped = false;
  let inComment = false;
  let atLineStart = true;
  let leadingSpaces = 0;
  const indentStack: number[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 10 || ch === 13) {
      if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
      if (i + 1 < text.length) {
        lines++;
        if (lines > limits.maxLines) {
          return limitError("limit-lines", lines, limits.maxLines, lines);
        }
      }
      inComment = false;
      escaped = false;
      atLineStart = true;
      leadingSpaces = 0;
      continue;
    }
    if (atLineStart) {
      if (ch === 32) {
        leadingSpaces++;
        continue;
      }
      atLineStart = false;
      if (ch !== 35 && flowDepth === 0 && quote === 0) {
        while (indentStack.length > 0 && indentStack[indentStack.length - 1]! >= leadingSpaces) {
          indentStack.pop();
        }
        indentStack.push(leadingSpaces);
        if (indentStack.length > limits.maxDepth + 2) {
          return limitError("limit-depth", indentStack.length - 1, limits.maxDepth, lines);
        }
      }
    }
    if (inComment) continue;
    if (quote !== 0) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (quote === 34 && ch === 92) {
        escaped = true;
        continue;
      }
      if (ch === quote) {
        if (quote === 39 && text.charCodeAt(i + 1) === 39) {
          i++;
          continue;
        }
        quote = 0;
      }
      continue;
    }
    if (ch === 35 && (i === 0 || text.charCodeAt(i - 1) === 32 || text.charCodeAt(i - 1) === 9 || text.charCodeAt(i - 1) === 10 || text.charCodeAt(i - 1) === 13)) {
      inComment = true;
      continue;
    }
    if (ch === 34 || ch === 39) {
      quote = ch;
      continue;
    }
    if (ch === 91 || ch === 123) {
      flowDepth++;
      if (flowDepth > limits.maxDepth) {
        return limitError("limit-depth", flowDepth, limits.maxDepth, lines);
      }
    } else if (ch === 93 || ch === 125) {
      if (flowDepth > 0) flowDepth--;
    }
  }
  return null;
}

function keyToString(node: unknown): string {
  if (isScalar(node)) {
    const v = node.value;
    return typeof v === "string" ? v : String(v);
  }
  if (node && typeof node === "object" && "toString" in node && typeof node.toString === "function") {
    return String(node.toString());
  }
  return String(node);
}

function validateAst(doc: Document, lineCounter: LineCounter, limits: YamlLimits): YamlError | null {
  const root = doc.contents;
  if (!root) return null;
  let totalKeys = 0;
  const stack: Array<{ readonly node: Node; readonly depth: number }> = [{ node: root as Node, depth: 0 }];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > limits.maxDepth) {
      const pos = current.node.range ? lineCounter.linePos(current.node.range[0]) : null;
      return limitError("limit-depth", current.depth, limits.maxDepth, pos?.line ?? null);
    }
    if (isMap(current.node)) {
      const seen = new Set<string>();
      for (const item of current.node.items) {
        if (!isPair(item)) continue;
        totalKeys++;
        if (totalKeys > limits.maxKeys) {
          const kRange = (item.key as Node | null)?.range;
          const pos = kRange ? lineCounter.linePos(kRange[0]) : null;
          return limitError("limit-keys", totalKeys, limits.maxKeys, pos?.line ?? null);
        }
        const kStr = keyToString(item.key);
        if (seen.has(kStr)) {
          const kRange = (item.key as Node | null)?.range;
          const pos = kRange ? lineCounter.linePos(kRange[0]) : null;
          return duplicateKeyError(kStr, pos?.line ?? null, pos?.col ?? null);
        }
        seen.add(kStr);
        if (item.value && typeof item.value === "object") {
          stack.push({ node: item.value as Node, depth: current.depth + 1 });
        }
      }
    } else if (isSeq(current.node)) {
      for (const item of current.node.items) {
        if (item && typeof item === "object") {
          stack.push({ node: item as Node, depth: current.depth + 1 });
        }
      }
    } else if (isAlias(current.node)) {
      if (!current.node.resolve(doc)) {
        const pos = current.node.range ? lineCounter.linePos(current.node.range[0]) : null;
        return unresolvedAliasError(current.node.source, pos?.line ?? null, pos?.col ?? null);
      }
    }
  }
  return null;
}

function toSafeValue(raw: unknown, seen = new WeakMap<object, YamlValue>()): YamlValue {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") return raw;
  if (typeof raw !== "object") return String(raw);
  const cached = seen.get(raw);
  if (cached !== undefined) return cached;
  if (Array.isArray(raw)) {
    const arr: YamlArray = [];
    seen.set(raw, arr);
    for (let i = 0; i < raw.length; i++) {
      arr.push(toSafeValue(raw[i], seen));
    }
    return arr;
  }
  const obj = Object.create(null) as YamlMap;
  seen.set(raw, obj);
  for (const key of Object.keys(raw)) {
    const desc = Object.getOwnPropertyDescriptor(raw, key);
    if (desc && desc.enumerable) {
      obj[key] = toSafeValue(desc.value, seen);
    }
  }
  return obj;
}

interface ParsedCore {
  readonly bom: string;
  readonly rest: string;
  readonly doc: Document;
  readonly lineCounter: LineCounter;
}

function parseCore(
  text: string,
  limits: YamlLimits,
  keepSourceTokens: boolean,
): { readonly ok: true; readonly core: ParsedCore } | { readonly ok: false; readonly error: YamlError } {
  const bom = text.charCodeAt(0) === 0xfeff ? "\uFEFF" : "";
  const rest = bom ? text.slice(1) : text;
  const preErr = precheckText(rest, limits);
  if (preErr) return { ok: false, error: preErr };

  const normalized = rest.includes("\r") ? rest.replace(/\r(?!\n)/g, "\n") : rest;
  const lineCounter = new LineCounter();
  const doc = parseDocument(normalized, {
    lineCounter,
    keepSourceTokens,
    logLevel: "error",
    prettyErrors: false,
    uniqueKeys: false,
    strict: true,
  });

  if (doc.errors.length > 0) {
    const first = doc.errors[0]!;
    const pos = first.pos ? lineCounter.linePos(first.pos[0]) : null;
    return {
      ok: false,
      error: classifyParseError(first.code, first.message, pos?.line ?? null, pos?.col ?? null, rest),
    };
  }

  const astErr = validateAst(doc, lineCounter, limits);
  if (astErr) return { ok: false, error: astErr };

  return { ok: true, core: { bom, rest, doc, lineCounter } };
}

function convertDocValue(doc: Document, limits: YamlLimits): { readonly ok: true; readonly value: YamlValue } | { readonly ok: false; readonly error: YamlError } {
  try {
    const raw = doc.toJS({ maxAliasCount: limits.maxAliases });
    return { ok: true, value: toSafeValue(raw) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Excessive alias count/i.test(msg)) {
      return { ok: false, error: limitError("limit-aliases", limits.maxAliases + 1, limits.maxAliases) };
    }
    const aliasMatch = /Unresolved alias.*?:\s*(.+)$/.exec(msg);
    if (aliasMatch) {
      return { ok: false, error: unresolvedAliasError(aliasMatch[1]!.trim(), null, null) };
    }
    return { ok: false, error: classifyParseError(undefined, msg, null, null, "") };
  }
}

export function parseYamlValue(text: string, options?: ReadYamlOptions): ParseValueResult {
  const limits = resolveLimits(options?.limits);
  const parsed = parseCore(text, limits, false);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.core.doc.contents === null) return { ok: true, value: null };
  return convertDocValue(parsed.core.doc, limits);
}

export function readYaml(text: string, options?: ReadYamlOptions): ReadYamlResult {
  const limits = resolveLimits(options?.limits);
  const parsed = parseCore(text, limits, false);
  if (!parsed.ok) {
    return { ok: false, values: null, keys: [], entries: [], error: parsed.error };
  }
  const { bom, rest, doc, lineCounter } = parsed.core;
  if (doc.contents === null) {
    return { ok: true, empty: true, values: Object.create(null) as YamlMap, keys: [], entries: [], flow: false };
  }
  if (!isMap(doc.contents)) {
    const kind = isSeq(doc.contents) ? "list" : isScalar(doc.contents) && doc.contents.value === null ? "null" : "scalar";
    return { ok: false, values: null, keys: [], entries: [], error: notMappingError(kind, rest) };
  }
  const converted = convertDocValue(doc, limits);
  if (!converted.ok) {
    return { ok: false, values: null, keys: [], entries: [], error: converted.error };
  }
  const values = converted.value as YamlMap;
  const bomShift = bom.length;
  const keys: string[] = [];
  const entries: PropertyEntry[] = [];
  const map = doc.contents as YAMLMap;

  for (const item of map.items) {
    if (!isPair(item)) continue;
    const key = keyToString(item.key);
    keys.push(key);
    const kRange = (item.key as Node | null)?.range;
    const vRange = (item.value as Node | null)?.range;
    const from = kRange ? kRange[0] : 0;
    const contentEnd = vRange ? Math.max(vRange[1], kRange ? kRange[1] : 0) : kRange ? kRange[1] : from;
    const to = vRange ? vRange[2] : contentEnd;
    const startPos = lineCounter.linePos(from);
    const endOffset = contentEnd > from && (rest.charCodeAt(contentEnd - 1) === 10 || rest.charCodeAt(contentEnd - 1) === 13) ? contentEnd - 1 : contentEnd;
    const endPos = lineCounter.linePos(endOffset);
    entries.push({
      key,
      value: values[key]!,
      line: startPos.line,
      endLine: Math.max(startPos.line, endPos.line),
      from: from + bomShift,
      to: to + bomShift,
    });
  }

  return { ok: true, empty: false, values, keys, entries, flow: Boolean(map.flow) };
}

export function editYaml(text: string, operations: readonly YamlOperation[], options?: EditYamlOptions): EditYamlResult {
  const limits = resolveLimits(options?.limits);
  const initial = parseCore(text, limits, true);
  if (!initial.ok) return buildEditFailure(text, initial.error);

  const { bom } = initial.core;
  if (initial.core.doc.contents !== null && !isMap(initial.core.doc.contents)) {
    const kind = isSeq(initial.core.doc.contents) ? "list" : isScalar(initial.core.doc.contents) && initial.core.doc.contents.value === null ? "null" : "scalar";
    return buildEditFailure(text, notMappingError(kind, initial.core.rest));
  }
  const initialCheck = convertDocValue(initial.core.doc, limits);
  if (!initialCheck.ok) return buildEditFailure(text, initialCheck.error);

  if (operations.length === 0) {
    const emptyMap = initial.core.doc.contents === null ? (Object.create(null) as YamlMap) : (initialCheck.value as YamlMap);
    return buildEditSuccess(text, text, emptyMap);
  }

  const docEol = options?.eol ?? detectEol(initial.core.rest);
  let currentRest = initial.core.rest;
  let currentDoc = initial.core.doc;

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i]!;
    const map = currentDoc.contents !== null && isMap(currentDoc.contents) ? (currentDoc.contents as YAMLMap) : null;
    const step = applySingleOperation(
      currentRest,
      { empty: currentDoc.contents === null, map, flow: Boolean(map?.flow) },
      op,
      docEol,
      limits,
    );
    if (!step.ok) return buildEditFailure(text, step.error);
    currentRest = step.rest;
    if (i + 1 < operations.length) {
      const nextParsed = parseCore(bom + currentRest, limits, true);
      if (!nextParsed.ok) return buildEditFailure(text, nextParsed.error);
      currentDoc = nextParsed.core.doc;
    }
  }

  const nextText = bom + currentRest;
  const verified = readYaml(nextText, { limits });
  if (!verified.ok) return buildEditFailure(text, verified.error);
  return buildEditSuccess(text, nextText, verified.values);
}

export function setProperty(text: string, key: string, value: YamlValue, options?: SetPropertyOptions): EditYamlResult {
  const op: YamlOperation =
    options?.before !== undefined
      ? { kind: "set", key, value, before: options.before }
      : options?.after !== undefined
        ? { kind: "set", key, value, after: options.after }
        : { kind: "set", key, value };
  return editYaml(text, [op], options);
}

export function removeProperty(text: string, key: string, options?: EditYamlOptions): EditYamlResult {
  return editYaml(text, [{ kind: "remove", key }], options);
}

export function renameProperty(text: string, from: string, to: string, options?: EditYamlOptions): EditYamlResult {
  return editYaml(text, [{ kind: "rename", from, to }], options);
}

export function orderProperties(
  text: string,
  order: readonly string[] | ((a: string, b: string) => number),
  options?: EditYamlOptions,
): EditYamlResult {
  return editYaml(text, [{ kind: "order", order }], options);
}

export function stringifyYaml(value: YamlValue, options?: StringifyOptions): string {
  const err = validateValue(value, DEFAULT_YAML_LIMITS.maxDepth);
  if (err) throw new Error(err.message.en);
  return formatStandaloneYaml(value, options?.eol ?? "\n");
}
