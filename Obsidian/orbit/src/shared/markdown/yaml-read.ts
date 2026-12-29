import { Lexer, LineCounter, isAlias, isMap, isPair, isScalar, isSeq, parseDocument } from "yaml";
import type { Document, Node, YAMLMap } from "yaml";
import {
  classifyParseErrors,
  classifyRuntimeError,
  duplicateKeyError,
  limitError,
  makeError,
  notMappingError,
  resolveLimits,
  unresolvedAliasError,
  type ParseValueResult,
  type PropertyEntry,
  type ReadYamlOptions,
  type ReadYamlResult,
  type YamlArray,
  type YamlError,
  type YamlLimits,
  type YamlMap,
  type YamlValue,
} from "./yaml-errors.ts";

function precheckText(rest: string, limits: YamlLimits, comments: Map<number, string>): YamlError | null {
  let lines = 1;
  for (const line of rest.matchAll(/\r\n?|\n/g)) {
    if (line.index + line[0].length < rest.length && ++lines > limits.maxLines) {
      return limitError("limit-lines", lines, limits.maxLines, lines);
    }
  }

  const indents: number[] = [];
  let line = 1, spaces = 0, flow = 0, aliases = 0;
  let first = true, scalar = false;
  for (const token of new Lexer().lex(rest)) {
    if (!scalar && (token === "\u0002" || token === "\u0018")) continue;
    if (!scalar && token === "\u001f") {
      scalar = true;
      continue;
    }
    if (!scalar && /^(?:\r\n?|\n)$/.test(token)) {
      first = true;
      spaces = 0;
      line++;
      continue;
    }
    if (first && !scalar && /^ +$/.test(token)) {
      spaces += token.length;
      continue;
    }
    if (!scalar && token.startsWith("#")) comments.set(line - 1, token);
    if (first && !flow && (scalar || !token.startsWith("#"))) {
      while (indents.length && indents.at(-1)! >= spaces) indents.pop();
      indents.push(spaces);
      if (indents.length > limits.maxDepth + 2) return limitError("limit-depth", indents.length - 1, limits.maxDepth, line);
    }
    first = false;
    if (scalar || token.startsWith('"') || token.startsWith("'")) {
      for (const _ of token.matchAll(/\r\n?|\n/g)) line++;
    } else if (token === "[" || token === "{") {
      if (++flow > limits.maxDepth) return limitError("limit-depth", flow, limits.maxDepth, line);
    } else if (token === "]" || token === "}") {
      if (flow) flow--;
    } else if (token.startsWith("*") && token.length > 1 && ++aliases > limits.maxAliases) {
      return limitError("limit-aliases", aliases, limits.maxAliases, line);
    }
    scalar = false;
  }
  return null;
}

function keyToString(node: unknown): string {
  return isScalar(node) ? String(node.value ?? "") : "";
}

function validateAst(doc: Document, lineCounter: LineCounter, limits: YamlLimits) {
  const anchors = new Map<string, { node: Node; owner: number }>();
  const references = new Map<number, number[]>();
  const active = new Set<Node>();
  let keys = 0;

  function visit(node: Node | null, depth: number, owner: number): YamlError | null {
    if (!node) return null;
    const { line, col } = lineCounter.linePos(node.range?.[0] ?? 0);
    if (depth > limits.maxDepth) return limitError("limit-depth", depth, limits.maxDepth, line);
    if (isAlias(node)) {
      const target = anchors.get(node.source);
      if (!target) return unresolvedAliasError(node.source, line, col);
      if (owner !== target.owner) {
        const targets = references.get(owner) ?? [];
        targets.push(target.owner);
        references.set(owner, targets);
      }
      if (active.has(target.node)) {
        return makeError("recursive-alias", line, col,
          `Line ${line} refers back to the value that contains it. Remove this circular reference first.`,
          `第 ${line} 行引用了包含它自身的值，请先移除循环引用。`);
      }
      return null;
    }
    if ((isScalar(node) && node.value !== null && typeof node.value === "object") ||
        /^tag:yaml.org,2002:(?:set|omap|pairs)$/.test(node.tag ?? "")) {
      return makeError("invalid-value", line, col,
        `Line ${line} has a special YAML type. Use a plain date, text, number or list instead.`,
        `第 ${line} 行使用了特殊的 YAML 类型。请改用普通日期、文本、数字或列表。`);
    }
    if (node.anchor) anchors.set(node.anchor, { node, owner });
    active.add(node);
    if (isMap(node)) {
      const seen = new Set<string>();
      for (const [index, item] of node.items.entries()) {
        const at = lineCounter.linePos((item.key as Node | null)?.range?.[0] ?? 0);
        if (!isScalar(item.key)) {
          return makeError("invalid-key", at.line, at.col,
            `Line ${at.line} uses a list, mapping or reference as a property name. Use a single name instead.`,
            `第 ${at.line} 行的属性名是列表、映射或引用。请改用单个名称。`);
        }
        if (++keys > limits.maxKeys) return limitError("limit-keys", keys, limits.maxKeys, at.line);
        const key = keyToString(item.key);
        if (seen.has(key)) return duplicateKeyError(key, at.line, at.col);
        seen.add(key);
        const entry = depth === 0 ? index : owner;
        const error = visit(item.key, depth + 1, entry) ?? visit(item.value as Node | null, depth + 1, entry);
        if (error) return error;
      }
    } else if (isSeq(node)) {
      for (const item of node.items) {
        const error = visit(item as Node | null, depth + 1, owner);
        if (error) return error;
      }
    }
    active.delete(node);
    return null;
  }

  return { error: visit(doc.contents as Node | null, 0, -1), references };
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
  if (raw instanceof Map) {
    const obj = Object.create(null) as YamlMap;
    seen.set(raw, obj);
    for (const [k, v] of raw.entries()) {
      obj[String(k ?? "")] = toSafeValue(v, seen);
    }
    return obj;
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

export interface ParsedCore {
  readonly bom: string;
  readonly rest: string;
  readonly doc: Document;
  readonly lineCounter: LineCounter;
  readonly references: Map<number, number[]>;
  readonly comments: Map<number, string>;
}

export function parseCore(
  text: string,
  limits: YamlLimits,
): { readonly ok: true; readonly core: ParsedCore } | { readonly ok: false; readonly error: YamlError } {
  const bom = text.charCodeAt(0) === 0xfeff ? "\uFEFF" : "";
  const rest = bom ? text.slice(1) : text;
  if (rest.length > limits.maxChars) {
    return { ok: false, error: limitError("limit-chars", rest.length, limits.maxChars) };
  }
  const normalized = rest.includes("\r") ? rest.replace(/\r(?!\n)/g, "\n") : rest;
  const comments = new Map<number, string>();
  const preErr = precheckText(normalized, limits, comments);
  if (preErr) return { ok: false, error: preErr };
  const lineCounter = new LineCounter();
  const doc = parseDocument(normalized, {
    lineCounter,
    logLevel: "error",
    prettyErrors: false,
    uniqueKeys: false,
    strict: true,
  });

  if (doc.errors.length > 0) {
    return {
      ok: false,
      error: classifyParseErrors(doc.errors, lineCounter, rest),
    };
  }

  const astCheck = validateAst(doc, lineCounter, limits);
  if (astCheck.error) return { ok: false, error: astCheck.error };

  return { ok: true, core: { bom, rest, doc, lineCounter, references: astCheck.references, comments } };
}

function convertDocValue(
  doc: Document,
  limits: YamlLimits,
): { readonly ok: true; readonly value: YamlValue } | { readonly ok: false; readonly error: YamlError } {
  try {
    const raw = doc.toJS({ mapAsMap: true, maxAliasCount: limits.maxAliases });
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
    return { ok: false, error: classifyRuntimeError(msg) };
  }
}

export function parseYamlValue(text: string, options?: ReadYamlOptions): ParseValueResult {
  const limits = resolveLimits(options?.limits);
  const parsed = parseCore(text, limits);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.core.doc.contents === null) return { ok: true, value: null };
  return convertDocValue(parsed.core.doc, limits);
}

export function readFrontmatter(text: string): YamlMap {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const parsed = match && readYaml(match[1]!);
  return parsed?.ok && parsed.values ? parsed.values : {};
}

export function readYaml(text: string, options?: ReadYamlOptions): ReadYamlResult {
  const limits = resolveLimits(options?.limits);
  const parsed = parseCore(text, limits);
  if (!parsed.ok) {
    return { ok: false, values: null, keys: [], entries: [], error: parsed.error };
  }
  return readMapping(parsed.core, limits);
}

export function readMapping(core: ParsedCore, limits: YamlLimits): ReadYamlResult {
  const { bom, rest, doc, lineCounter } = core;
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
    const endOffset =
      contentEnd > from && (rest.charCodeAt(contentEnd - 1) === 10 || rest.charCodeAt(contentEnd - 1) === 13)
        ? contentEnd - 1
        : contentEnd;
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
