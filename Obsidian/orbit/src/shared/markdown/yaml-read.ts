import { isMap, isPair, isScalar, isSeq } from "yaml";
import { convertValue, keyToString, parseDocumentCore, type ParsedCore, type YamlIssue } from "./yaml-core.ts";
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
  type YamlError,
  type YamlLimits,
  type YamlMap,
} from "./yaml-errors.ts";

export type { ParsedCore };

function describe(issue: YamlIssue): YamlError {
  if (issue.code === "syntax") return classifyParseErrors(issue.doc.errors, issue.lineCounter, issue.rest);
  const { line } = issue;
  switch (issue.code) {
    case "limit": return limitError(issue.kind, issue.actual, issue.max, line);
    case "duplicate-key": return duplicateKeyError(issue.key, line, issue.col);
    case "unresolved-alias": return unresolvedAliasError(issue.name, line, issue.col);
    case "recursive-alias":
      return makeError(issue.code, line, issue.col,
        `Line ${line} refers back to the value that contains it. Remove this circular reference first.`,
        `第 ${line} 行引用了包含它自身的值，请先移除循环引用。`);
    case "invalid-value":
      return makeError(issue.code, line, issue.col,
        `Line ${line} has a special YAML type. Use a plain date, text, number or list instead.`,
        `第 ${line} 行使用了特殊的 YAML 类型。请改用普通日期、文本、数字或列表。`);
    case "invalid-key":
      return makeError(issue.code, line, issue.col,
        `Line ${line} uses a list, mapping or reference as a property name. Use a single name instead.`,
        `第 ${line} 行的属性名是列表、映射或引用。请改用单个名称。`);
  }
}

export function parseCore(
  text: string,
  limits: YamlLimits,
): { readonly ok: true; readonly core: ParsedCore } | { readonly ok: false; readonly error: YamlError } {
  const parsed = parseDocumentCore(text, limits);
  return parsed.ok ? parsed : { ok: false, error: describe(parsed.error) };
}

function convertDocValue(doc: Document, limits: YamlLimits): ParseValueResult {
  const converted = convertValue(doc, limits);
  if (converted.ok) return converted;
  const { error } = converted;
  const msg = error instanceof Error ? error.message : String(error);
  if (/Excessive alias count/i.test(msg)) {
    return { ok: false, error: limitError("limit-aliases", limits.maxAliases + 1, limits.maxAliases) };
  }
  const aliasMatch = /Unresolved alias.*?:\s*(.+)$/.exec(msg);
  if (aliasMatch) {
    return { ok: false, error: unresolvedAliasError(aliasMatch[1]!.trim(), null, null) };
  }
  return { ok: false, error: classifyRuntimeError(msg) };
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
