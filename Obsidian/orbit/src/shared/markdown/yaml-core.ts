import { Lexer, LineCounter, isAlias, isMap, isScalar, isSeq, parseDocument } from "yaml";
import type { Document, Node } from "yaml";
import type { YamlArray, YamlLimits, YamlMap, YamlValue } from "./yaml-errors.ts";

export const DEFAULT_YAML_LIMITS: Readonly<YamlLimits> = Object.freeze({
  maxChars: 256 * 1024,
  maxLines: 2000,
  maxDepth: 32,
  maxKeys: 2000,
  maxAliases: 50,
  maxOperations: 1000,
  maxValueNodes: 10000,
});

type Limit = "limit-chars" | "limit-lines" | "limit-depth" | "limit-keys" | "limit-aliases";

export type YamlIssue =
  | { code: "limit"; kind: Limit; actual: number; max: number; line: number | null }
  | { code: "syntax"; doc: Document; lineCounter: LineCounter; rest: string }
  | { code: "duplicate-key"; key: string; line: number; col: number }
  | { code: "unresolved-alias"; name: string; line: number; col: number }
  | { code: "invalid-key" | "invalid-value" | "recursive-alias"; line: number; col: number };

function limit(kind: Limit, actual: number, max: number, line: number | null = null): YamlIssue {
  return { code: "limit", kind, actual, max, line };
}

function precheckText(rest: string, limits: YamlLimits, comments: Map<number, string>): YamlIssue | null {
  let lines = 1;
  for (const line of rest.matchAll(/\r\n?|\n/g)) {
    if (line.index + line[0].length < rest.length && ++lines > limits.maxLines) {
      return limit("limit-lines", lines, limits.maxLines, lines);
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
      if (indents.length > limits.maxDepth + 2) return limit("limit-depth", indents.length - 1, limits.maxDepth, line);
    }
    first = false;
    if (scalar || token.startsWith('"') || token.startsWith("'")) {
      for (const _ of token.matchAll(/\r\n?|\n/g)) line++;
    } else if (token === "[" || token === "{") {
      if (++flow > limits.maxDepth) return limit("limit-depth", flow, limits.maxDepth, line);
    } else if (token === "]" || token === "}") {
      if (flow) flow--;
    } else if (token.startsWith("*") && token.length > 1 && ++aliases > limits.maxAliases) {
      return limit("limit-aliases", aliases, limits.maxAliases, line);
    }
    scalar = false;
  }
  return null;
}

export function keyToString(node: unknown): string {
  return isScalar(node) ? String(node.value ?? "") : "";
}

function validateAst(doc: Document, lineCounter: LineCounter, limits: YamlLimits) {
  const anchors = new Map<string, { node: Node; owner: number }>();
  const references = new Map<number, number[]>();
  const active = new Set<Node>();
  let keys = 0;

  function visit(node: Node | null, depth: number, owner: number): YamlIssue | null {
    if (!node) return null;
    const { line, col } = lineCounter.linePos(node.range?.[0] ?? 0);
    if (depth > limits.maxDepth) return limit("limit-depth", depth, limits.maxDepth, line);
    if (isAlias(node)) {
      const target = anchors.get(node.source);
      if (!target) return { code: "unresolved-alias", name: node.source, line, col };
      if (owner !== target.owner) {
        const targets = references.get(owner) ?? [];
        targets.push(target.owner);
        references.set(owner, targets);
      }
      if (active.has(target.node)) {
        return { code: "recursive-alias", line, col };
      }
      return null;
    }
    if ((isScalar(node) && node.value !== null && typeof node.value === "object") ||
        /^tag:yaml.org,2002:(?:set|omap|pairs)$/.test(node.tag ?? "")) {
      return { code: "invalid-value", line, col };
    }
    if (node.anchor) anchors.set(node.anchor, { node, owner });
    active.add(node);
    if (isMap(node)) {
      const seen = new Set<string>();
      for (const [index, item] of node.items.entries()) {
        const at = lineCounter.linePos((item.key as Node | null)?.range?.[0] ?? 0);
        if (!isScalar(item.key)) {
          return { code: "invalid-key", line: at.line, col: at.col };
        }
        if (++keys > limits.maxKeys) return limit("limit-keys", keys, limits.maxKeys, at.line);
        const key = keyToString(item.key);
        if (seen.has(key)) return { code: "duplicate-key", key, line: at.line, col: at.col };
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

export function parseDocumentCore(
  text: string,
  limits: YamlLimits,
): { readonly ok: true; readonly core: ParsedCore } | { readonly ok: false; readonly error: YamlIssue } {
  const bom = text.charCodeAt(0) === 0xfeff ? "\uFEFF" : "";
  const rest = bom ? text.slice(1) : text;
  if (rest.length > limits.maxChars) {
    return { ok: false, error: limit("limit-chars", rest.length, limits.maxChars) };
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
      error: { code: "syntax", doc, lineCounter, rest },
    };
  }

  const astCheck = validateAst(doc, lineCounter, limits);
  if (astCheck.error) return { ok: false, error: astCheck.error };

  return { ok: true, core: { bom, rest, doc, lineCounter, references: astCheck.references, comments } };
}

export function convertValue(doc: Document, limits: YamlLimits):
  | { readonly ok: true; readonly value: YamlValue }
  | { readonly ok: false; readonly error: unknown } {
  try {
    const raw = doc.toJS({ mapAsMap: true, maxAliasCount: limits.maxAliases });
    return { ok: true, value: toSafeValue(raw) };
  } catch (error) {
    return { ok: false, error };
  }
}

export function readYamlValues(text: string): YamlMap | null {
  const parsed = parseDocumentCore(text, DEFAULT_YAML_LIMITS);
  if (!parsed.ok || !isMap(parsed.core.doc.contents)) return null;
  const converted = convertValue(parsed.core.doc, DEFAULT_YAML_LIMITS);
  return converted.ok ? converted.value as YamlMap : null;
}
