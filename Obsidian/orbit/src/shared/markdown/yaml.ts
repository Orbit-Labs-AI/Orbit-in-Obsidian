import { Lexer, LineCounter, isAlias, isMap, isPair, isScalar, isSeq, parseDocument } from "yaml";
import type { Document, Node, YAMLMap } from "yaml";
import { parse } from "./parser.ts";
import {
  DEFAULT_YAML_LIMITS,
  KNOWN_OBSIDIAN_DIFFERENCES,
  aliasConflictError,
  commentUnsafeError,
  invalidValueError,
  classifyParseErrors,
  classifyRuntimeError,
  duplicateKeyError,
  invalidKeyError,
  limitError,
  makeError,
  notMappingError,
  renameConflictError,
  resolveLimits,
  unresolvedAliasError,
  verificationFailedError,
  type EditNotFound,
  type EditYamlOptions,
  type EditYamlResult,
  type KnownObsidianDifference,
  type ParseValueResult,
  type PropertiesLineNumber,
  type PropertyEntry,
  type ReadYamlOptions,
  type ReadYamlResult,
  type SetKeyPlacement,
  type YamlArray,
  type YamlError,
  type YamlErrorCode,
  type YamlLimits,
  type YamlMap,
  type YamlMessage,
  type YamlOperation,
  type YamlScalar,
  type YamlSetOperation,
  type YamlValue,
} from "./yaml-errors.ts";

export { DEFAULT_YAML_LIMITS, KNOWN_OBSIDIAN_DIFFERENCES };
export type {
  EditNotFound,
  EditYamlOptions,
  EditYamlResult,
  KnownObsidianDifference,
  ParseValueResult,
  PropertiesLineNumber,
  PropertyEntry,
  ReadYamlOptions,
  ReadYamlResult,
  SetKeyPlacement,
  YamlArray,
  YamlError,
  YamlErrorCode,
  YamlLimits,
  YamlMap,
  YamlMessage,
  YamlOperation,
  YamlScalar,
  YamlSetOperation,
  YamlValue,
};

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

interface ParsedCore {
  readonly bom: string;
  readonly rest: string;
  readonly doc: Document;
  readonly lineCounter: LineCounter;
  readonly references: Map<number, number[]>;
  readonly comments: Map<number, string>;
}

function parseCore(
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

export function readYaml(text: string, options?: ReadYamlOptions): ReadYamlResult {
  const limits = resolveLimits(options?.limits);
  const parsed = parseCore(text, limits);
  if (!parsed.ok) {
    return { ok: false, values: null, keys: [], entries: [], error: parsed.error };
  }
  return readMapping(parsed.core, limits);
}

function readMapping(core: ParsedCore, limits: YamlLimits): ReadYamlResult {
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

type Mapping = Extract<ReadYamlResult, { ok: true }>;

interface Note {
  bom: string;
  open: string;
  raw: string;
  close: string;
  body: string;
  eol: string;
}

const newline = /\r\n?|\n/;
const possibleHead = /^---[ \t]*(?:\r\n?|\n|$)/;

function splitNote(text: string): Note {
  const bom = text.startsWith("\ufeff") ? "\ufeff" : "";
  const head = parse(text).properties;
  if (!head) return { bom, open: "", raw: "", close: "", body: text.slice(bom.length), eol: newline.exec(text)?.[0] ?? "\n" };
  const open = text.slice(bom.length, head.body.from);
  const raw = text.slice(head.body.from, head.body.to);
  const after = head.to + (/^(?:\r\n?|\n)/.exec(text.slice(head.to, head.to + 2))?.[0].length ?? 0);
  return {
    bom, open, raw, close: text.slice(head.body.to, after), body: text.slice(after),
    eol: /(?:\r\n?|\n)$/.exec(raw || open)![0],
  };
}

function readHead(note: Note, limits: YamlLimits) {
  const result = parseCore(note.raw.slice(0, -note.eol.length), limits);
  if (!result.ok) return result;
  const data = readMapping(result.core, limits);
  return data.ok ? { ok: true as const, data, core: result.core } : data;
}

function same(a: YamlValue, b: YamlValue): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length &&
    names.every(k => Object.hasOwn(b, k) && same((a as YamlMap)[k]!, (b as YamlMap)[k]!));
}

interface Change {
  key: string;
  value: YamlValue;
  source: number | null;
}

function matches(changes: Change[], data: Mapping) {
  return data.keys.length === changes.length && Object.keys(data.values).length === changes.length &&
    changes.every(({ key, value }, i) => data.keys[i] === key && Object.hasOwn(data.values, key) && same(value, data.values[key]!));
}

function scalar(value: unknown): value is YamlScalar {
  return value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number";
}

function budget(operations: readonly YamlOperation[], limits: YamlLimits) {
  if (operations.length > limits.maxOperations) return limitError("limit-operations", operations.length, limits.maxOperations);
  let chars = 0, nodes = 0;
  function visit(value: YamlValue, depth: number): YamlError | null {
    if (++nodes > limits.maxValueNodes) return limitError("limit-value-nodes", nodes, limits.maxValueNodes);
    if (depth > limits.maxDepth) return limitError("limit-depth", depth, limits.maxDepth);
    if (typeof value === "string") chars += value.length;
    if (chars > limits.maxChars) return limitError("limit-chars", chars, limits.maxChars);
    if (scalar(value)) return null;
    if (typeof value !== "object" || (!Array.isArray(value) && ![null, Object.prototype].includes(Object.getPrototypeOf(value)))) {
      return invalidValueError("Use text, a number, a date or a simple list.", "请使用文本、数字、日期或简单列表。");
    }
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
      const error = visit(item, depth + 1);
      if (error) return error;
    }
    return null;
  }
  for (const op of operations) {
    if (op.kind === "set" || op.kind === "rename") {
      const key = op.kind === "set" ? op.key : op.to;
      if (typeof key !== "string") return invalidKeyError("Use text as the property name.", "请使用文本作为属性名。");
      chars += key.length;
      if (chars > limits.maxChars) return limitError("limit-chars", chars, limits.maxChars);
    }
    if (op.kind === "set") {
      const error = visit(op.value, 0);
      if (error) return error;
    }
  }
  return null;
}

function plan(data: Mapping, gaps: string[], operations: readonly YamlOperation[]) {
  const changes: Change[] = data.entries.map(({ key, value }, source) => ({ key, value, source }));
  const notFound: EditNotFound[] = [];
  const index = (key: string) => changes.findIndex(entry => entry.key === key);
  for (const op of operations) {
    if (op.kind === "order") {
      const order = op.order;
      if (typeof order === "function") changes.sort((a, b) => order(a.key, b.key));
      else {
        const ranks = new Map([...new Set(order)].map((key, i) => [key, i]));
        const rank = (change: Change) => ranks.get(change.key) ?? ranks.size;
        changes.sort((a, b) => rank(a) - rank(b));
      }
      continue;
    }
    const key = op.kind === "rename" ? op.from : op.key;
    const i = index(key);
    if (op.kind === "set") {
      if (op.before !== undefined && op.after !== undefined) {
        return invalidKeyError("Choose either before or after, not both.", "请只选择在前或在后，不能同时指定。");
      }
      if (i >= 0) {
        changes[i]!.value = op.value;
        continue;
      }
      const anchor = op.before ?? op.after;
      let at = changes.length;
      if (anchor !== undefined) {
        const found = index(anchor);
        if (found < 0) notFound.push({ kind: op.before !== undefined ? "before" : "after", key: anchor });
        else at = found + (op.after === undefined ? 0 : 1);
      }
      changes.splice(at, 0, { key, value: op.value, source: null });
      gaps.splice(at, 0, "");
    } else if (i < 0) {
      notFound.push({ kind: op.kind, key });
    } else if (op.kind === "remove") {
      changes.splice(i, 1);
      gaps.splice(i, 2, gaps[i]! + gaps[i + 1]!);
    } else if (op.to !== key) {
      if (index(op.to) >= 0) return renameConflictError(key, op.to, data.entries[changes[i]!.source ?? -1]?.line ?? null);
      changes[i]!.key = op.to;
    }
  }
  return { changes, gaps, notFound };
}

interface Line {
  from: number;
  end: number;
  text: string;
  comment: string | undefined;
  standalone: boolean;
}

interface Item {
  id: string;
  before: string;
  text: string;
  inline: string;
}

interface Entry {
  property: PropertyEntry;
  bytes: string;
  keyStart: number;
  keyEnd: number;
  colon: number;
  lineEnd: number;
  valueStart: number;
  valueEnd: number;
  indent: string;
  eol: string;
  mode: "opaque" | "block-list" | "flow-list" | "block-text" | "scalar";
  items: Item[];
  comments: string[];
}

function itemKey(value: YamlScalar) {
  return typeof value + ":" + (Object.is(value, -0) ? "-0" : String(value));
}

function blockText(node: unknown) {
  return isScalar(node) && (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED");
}

function plain(node: unknown) {
  return isScalar(node) && !node.anchor && !node.tag && !blockText(node);
}

function listParts(node: Node, at: number, lines: Line[], lineCounter: LineCounter, raw: string) {
  if (!isSeq(node) || !node.range || !node.items.every(plain)) return null;
  const items: Item[] = [];
  const owners = new Map<number, string>();
  let [valueStart, valueEnd] = node.range;
  const seen = new Map<string, number>();
  for (const child of node.items) {
    if (!isScalar(child) || !child.range) return null;
    const [a, b] = child.range;
    const start = lineCounter.linePos(a).line - 1;
    const finish = lineCounter.linePos(Math.max(a, b - 1)).line - 1;
    const left = lines[start]!, right = lines[finish]!;
    const id = itemKey(child.value as YamlScalar);
    const count = seen.get(id) ?? 0;
    seen.set(id, count + 1);
    const owner = JSON.stringify([id, count]);
    let before = start;
    if (start > at && (!node.flow || !raw.slice(left.from, a).trim())) {
      while (before > at + 1 && lines[before - 1]!.standalone) owners.set(--before, "above" + owner);
    }
    const prefix = raw.slice(lines[before]!.from, left.from);
    if (!node.flow) {
      if (!/^ *-[ \t]*$/.test(raw.slice(left.from, a))) return null;
      if (!items.length) valueStart = lines[before]!.from;
      valueEnd = right.from + right.text.length;
    }
    let inline = "";
    if (right.comment && (!node.flow || right.from + right.text.length < node.range[1])) {
      const rest = raw.slice(b, right.from + right.text.length).replace(/^[ \t]*,/, "");
      if (rest.trimStart() === right.comment) {
        inline = rest;
        owners.set(finish, "beside" + owner);
      }
    }
    items.push({ id, before: prefix, text: raw.slice(a, b), inline });
  }
  return { items, owners, valueStart, valueEnd };
}

function layout(raw: string, core: ParsedCore, data: Mapping) {
  const { doc, comments, lineCounter } = core;
  const root = doc.contents;
  if (core.bom || data.flow || root?.tag || (isMap(root) && root.anchor) || doc.directives?.docEnd) return null;
  const lines: Line[] = [];
  for (const match of raw.matchAll(/([^\r\n]*)(?:\r\n?|\n)/g)) {
    const text = match[1]!, comment = comments.get(lines.length);
    lines.push({ from: match.index, end: match.index + match[0].length, text, comment, standalone: text.trimStart() === comment });
  }
  const entries: Entry[] = [], gaps: string[] = [];
  let cursor = 0;
  for (const [i, property] of data.entries.entries()) {
    const pair = (root as YAMLMap).items[i]!;
    const key = pair.key as Node, node = pair.value as Node;
    if (!key.range || !node?.range || !plain(key)) return null;
    const at = property.line - 1;
    const line = lines[at]!;
    const indent = raw.slice(line.from, key.range[0]);
    const colon = raw.indexOf(":", key.range[1]);
    if (!/^ *$/.test(indent) || colon < 0 || colon >= line.end || !/^[ \t]*$/.test(raw.slice(key.range[1], colon))) return null;

    let first = at, last = (data.entries[i + 1]?.line ?? lines.length + 1) - 2;
    while (first && lines[first - 1]!.standalone) first--;
    const indicator = blockText(node) ? /^[|>][1-9+-]*/.exec(raw.slice(node.range[0]))?.[0] : undefined;
    const keptEnd = indicator?.includes("+") ? node.range[1] : 0;
    while (last > at && lines[last]!.from >= keptEnd && (lines[last]!.standalone || !lines[last]!.text.trim())) last--;
    const from = lines[first]!.from, end = lines[last]!.end;
    if (from < cursor) return null;
    gaps.push(raw.slice(cursor, from));
    cursor = end;

    const list = listParts(node, at, lines, lineCounter, raw);
    const valueStart = list?.valueStart ?? node.range[0];
    const valueEnd = indicator ? valueStart + indicator.length : list?.valueEnd ?? node.range[1];
    let mode: Entry["mode"] = "opaque";
    if (!isAlias(node) && !node.anchor && !node.tag && !keptEnd) {
      if (list && isSeq(node)) mode = node.flow ? "flow-list" : "block-list";
      if (isScalar(node)) mode = indicator ? "block-text" : "scalar";
    }
    const attached: string[] = [];
    let own = 0;
    for (let n = first; n <= last; n++) {
      const token = lines[n]!.comment;
      if (!token) continue;
      const position = n < at ? "above" : lines[n]!.standalone ? "inside" : "beside";
      attached.push(JSON.stringify([list?.owners.get(n) ?? [own++, position], token]));
    }
    entries.push({
      property, bytes: raw.slice(from, end), keyStart: key.range[0] - from, keyEnd: key.range[1] - from,
      colon: colon + 1 - from, lineEnd: line.from + line.text.length - from,
      valueStart: valueStart - from, valueEnd: valueEnd - from,
      indent, eol: raw.slice(lines[last]!.from + lines[last]!.text.length, end),
      mode, items: list?.items ?? [], comments: attached.sort(),
    });
  }
  gaps.push(raw.slice(cursor));
  return { entries, gaps };
}

function literal(value: YamlScalar): string {
  if (typeof value === "number") {
    if (Object.is(value, -0)) return "-0";
    if (!Number.isFinite(value)) return Number.isNaN(value) ? ".nan" : value > 0 ? ".inf" : "-.inf";
  }
  if (typeof value !== "string") return String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (/^[\p{L}_][\p{L}\p{M}\p{N}_ .\/-]*$/u.test(value) && !value.endsWith(" ") && !/^(true|false|null)$/i.test(value)) return value;
  return JSON.stringify(value).replace(/[\u0085\u2028\u2029\ufeff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

function listText(values: YamlScalar[], old: Entry | undefined, indent: string, eol: string, flow: boolean) {
  const available = new Map<string, Item[]>();
  for (const item of old?.items.slice().reverse() ?? []) {
    const group = available.get(item.id) ?? [];
    group.push(item);
    available.set(item.id, group);
  }
  const wrapped = flow && !!old && newline.test(old.bytes.slice(old.valueStart, old.valueEnd));
  const items = values.map((value, i) => {
    const item = available.get(itemKey(value))?.pop();
    const text = item?.text ?? literal(value);
    if (flow && !wrapped) return text;
    const comma = flow && i < values.length - 1 ? "," : "";
    return (item?.before ?? "") + indent + (flow ? "" : "- ") + text + comma + (item?.inline ?? "");
  });
  if (!flow) return items.join(eol);
  return wrapped ? "[" + eol + items.join(eol) + eol + old!.indent + "]" : "[" + items.join(", ") + "]";
}

function unsupported(line: number | null) {
  return makeError("unsupported-entry", line, null,
    `${line === null ? "One property" : `The property in line ${line}`} holds more than a simple value or list, such as nested lines or a text over several lines, so it stays as it is.`,
    `${line === null ? "有一条属性" : `第 ${line} 行的属性`}不是简单的值或列表，例如含有嵌套内容或多行文字，因此保持原样。`);
}

function render(change: Change, source: Entry | undefined, indent: string, eol: string): string | YamlError {
  const { key, value } = change;
  const unchanged = source && same(source.property.value, value);
  if (source && unchanged && key === source.property.key) return source.bytes;
  if (source?.mode === "opaque" || (!scalar(value) && !(Array.isArray(value) && value.every(scalar)))) {
    return unsupported(source?.property.line ?? null);
  }

  const name = source?.property.key === key ? source.bytes.slice(source.keyStart, source.keyEnd) : literal(key);
  const prefix = source ? source.bytes.slice(0, source.keyStart) + name : indent + name;
  if (source && unchanged) return prefix + source.bytes.slice(source.keyEnd);

  const label = prefix + (source ? source.bytes.slice(source.keyEnd, source.colon) : ":");
  const lineEnd = source?.eol ?? eol;
  const block = source?.mode === "block-list";
  const onKeyLine = !source || block || source.valueStart <= source.lineEnd;
  let before = label + " ", after = lineEnd;
  if (source) {
    const { bytes, colon, keyEnd, valueStart, valueEnd } = source;
    if (block) after = bytes.slice(colon, source.lineEnd) + lineEnd;
    else if (valueStart === valueEnd) after = bytes.slice(colon);
    else {
      before = prefix + bytes.slice(keyEnd, valueStart);
      after = source.mode === "block-text" ? bytes.slice(valueEnd, source.lineEnd) + lineEnd : bytes.slice(valueEnd);
    }
  }
  if (value === null && onKeyLine) return label + after;
  if (!Array.isArray(value)) return before + literal(value) + after;
  if (!value.length) return before + "[]" + after;
  if (source?.mode === "flow-list" || !onKeyLine) {
    return before + listText(value, source, indent + "  ", lineEnd, true) + after;
  }
  const header = block ? prefix + source.bytes.slice(source.keyEnd, source.valueStart) : label + after;
  const spacing = block ? /^( *)-/.exec(source.bytes.slice(source.valueStart))?.[1] : undefined;
  return header + listText(value, source, spacing ?? indent + "  ", lineEnd, false) + lineEnd;
}

type Layout = NonNullable<ReturnType<typeof layout>>;
type Plan = Exclude<ReturnType<typeof plan>, YamlError>;

function verify(text: string, expected: Note, limits: YamlLimits, before: Layout, core: ParsedCore, intended: Plan) {
  const actual = splitNote(text);
  const next = readHead(actual, limits);
  if (!next.ok) {
    if (next.error.code === "unresolved-alias") return aliasConflictError();
    if (next.error.code.startsWith("limit-")) return next.error;
    return verificationFailedError();
  }
  const after = layout(actual.raw, next.core, next.data);
  if (actual.bom !== expected.bom || actual.open !== expected.open || actual.close !== expected.close ||
      actual.body !== expected.body || (actual.raw && actual.eol !== expected.eol) || !after ||
      !matches(intended.changes, next.data) || !same(intended.gaps, after.gaps)) return verificationFailedError();
  if (next.core.comments.size !== core.comments.size) return commentUnsafeError();
  for (const [i, change] of intended.changes.entries()) {
    const source = change.source === null ? undefined : before.entries[change.source];
    const written = after.entries[i]!;
    if (!same(source?.comments ?? [], written.comments)) return commentUnsafeError();
    if (!source || change.source === null) continue;
    if (source.property.key === change.key && same(source.property.value, change.value) && source.bytes !== written.bytes) {
      return verificationFailedError();
    }
    const targets = core.references.get(change.source);
    if (targets) {
      const rebound = next.core.references.get(i)?.map(at => intended.changes[at]!.source);
      if (!rebound || !same(targets, rebound)) return aliasConflictError();
    }
  }
  return next.data;
}

export function editYaml(text: string, operations: readonly YamlOperation[], options?: EditYamlOptions): EditYamlResult {
  const fail = (error: YamlError): EditYamlResult => ({ ok: false, changed: false, text, error });
  const limits = resolveLimits(options?.limits);
  const over = budget(operations, limits);
  if (over) return fail(over);
  const note = splitNote(text);
  if (!note.open && possibleHead.test(note.body)) {
    return fail(makeError("syntax", 1, 1, "Check the opening and closing lines of the properties.", "请检查属性区的起始行和结束行。"));
  }
  const read = readHead(note, limits);
  if (!read.ok) return fail(read.error);
  const { data, core } = read;
  if (!operations.length) return { ok: true, changed: false, text, values: data.values, keys: data.keys, notFound: [] };
  const before = layout(note.raw, core, data);
  const result = plan(data, before?.gaps.slice() ?? Array<string>(data.keys.length + 1).fill(""), operations);
  if ("code" in result) return fail(result);
  const { changes, gaps, notFound } = result;
  if (matches(changes, data)) return { ok: true, changed: false, text, values: data.values, keys: data.keys, notFound };
  if (!before) return fail(unsupported(null));
  for (const [owner, targets] of core.references) {
    if (!changes.some(c => c.source === owner)) continue;
    for (const anchor of targets) {
      const at = changes.findIndex(c => c.source === anchor);
      const moved = changes.some((c, i) => c.source !== null && (c.source < anchor) !== (i < at));
      if (at < 0 || moved || !same(changes[at]!.value, data.entries[anchor]!.value)) return fail(aliasConflictError());
    }
  }
  if (!data.keys.length && note.raw) {
    gaps[0] = note.raw + (note.raw.trim() ? note.eol : "");
    gaps[gaps.length - 1] = "";
  }
  const pieces: string[] = [];
  for (const [i, change] of changes.entries()) {
    const entry = change.source === null ? undefined : before.entries[change.source];
    const rendered = render(change, entry, before.entries[0]?.indent ?? "", note.eol);
    if (typeof rendered !== "string") return fail(rendered);
    pieces.push(gaps[i]!, rendered);
  }
  pieces.push(gaps.at(-1)!);
  const raw = pieces.join("");
  const keep = raw.length > 0 || possibleHead.test(note.body);
  const open = keep ? note.open || "---" + note.eol : "";
  const close = keep ? note.close || "---" + note.eol : "";
  const nextText = note.bom + open + raw + close + note.body;
  const checked = verify(nextText, { ...note, open, close }, limits, before, core, result);
  if ("code" in checked) return fail(checked);
  return { ok: true, changed: nextText !== text, text: nextText, values: checked.values, keys: checked.keys, notFound };
}
