export interface YamlLimits {
  readonly maxBytes: number;
  readonly maxLines: number;
  readonly maxDepth: number;
  readonly maxKeys: number;
  readonly maxAliases: number;
}

export const DEFAULT_YAML_LIMITS: Readonly<YamlLimits> = Object.freeze({
  maxBytes: 256 * 1024,
  maxLines: 2000,
  maxDepth: 32,
  maxKeys: 2000,
  maxAliases: 50,
});

export type YamlErrorCode =
  | "syntax"
  | "tab-indent"
  | "duplicate-key"
  | "missing-space-after-colon"
  | "chinese-colon"
  | "nested-mapping"
  | "unclosed-quote"
  | "unclosed-collection"
  | "bad-indent"
  | "unresolved-alias"
  | "multiple-documents"
  | "not-a-mapping"
  | "limit-bytes"
  | "limit-lines"
  | "limit-depth"
  | "limit-keys"
  | "limit-aliases"
  | "rename-conflict"
  | "invalid-key"
  | "invalid-value";

export interface YamlMessage {
  readonly en: string;
  readonly zh: string;
}

export interface YamlError {
  readonly code: YamlErrorCode;
  readonly line: number | null;
  readonly column: number | null;
  readonly message: YamlMessage;
  readonly detail?: string;
}

export type YamlScalar = string | number | boolean | null;
export type YamlValue = YamlScalar | YamlArray | YamlMap;
export type YamlArray = YamlValue[];
export type YamlMap = { [key: string]: YamlValue };

export interface PropertyEntry {
  readonly key: string;
  readonly value: YamlValue;
  readonly line: number;
  readonly endLine: number;
  readonly from: number;
  readonly to: number;
}

export interface ReadYamlOptions {
  readonly limits?: Partial<YamlLimits>;
}

export type ReadYamlResult =
  | {
      readonly ok: true;
      readonly empty: boolean;
      readonly values: YamlMap;
      readonly keys: readonly string[];
      readonly entries: readonly PropertyEntry[];
      readonly flow: boolean;
    }
  | {
      readonly ok: false;
      readonly values: null;
      readonly keys: readonly [];
      readonly entries: readonly [];
      readonly error: YamlError;
    };

export type ParseValueResult =
  | { readonly ok: true; readonly value: YamlValue }
  | { readonly ok: false; readonly error: YamlError };

export type YamlOperation =
  | {
      readonly kind: "set";
      readonly key: string;
      readonly value: YamlValue;
      readonly before?: string;
      readonly after?: string;
    }
  | { readonly kind: "remove"; readonly key: string }
  | { readonly kind: "rename"; readonly from: string; readonly to: string }
  | { readonly kind: "order"; readonly order: readonly string[] | ((a: string, b: string) => number) };

export interface EditYamlOptions {
  readonly limits?: Partial<YamlLimits>;
  readonly eol?: "\n" | "\r\n" | "\r";
}

export interface SetPropertyOptions extends EditYamlOptions {
  readonly before?: string;
  readonly after?: string;
}

export type EditYamlResult =
  | {
      readonly ok: true;
      readonly changed: boolean;
      readonly text: string;
      readonly values: YamlMap;
    }
  | {
      readonly ok: false;
      readonly changed: false;
      readonly text: string;
      readonly error: YamlError;
    };

export interface StringifyOptions {
  readonly eol?: "\n" | "\r\n" | "\r";
}

function clampLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

export function resolveLimits(partial?: Partial<YamlLimits>): YamlLimits {
  if (!partial) return DEFAULT_YAML_LIMITS;
  return {
    maxBytes: clampLimit(partial.maxBytes, DEFAULT_YAML_LIMITS.maxBytes),
    maxLines: clampLimit(partial.maxLines, DEFAULT_YAML_LIMITS.maxLines),
    maxDepth: clampLimit(partial.maxDepth, DEFAULT_YAML_LIMITS.maxDepth),
    maxKeys: clampLimit(partial.maxKeys, DEFAULT_YAML_LIMITS.maxKeys),
    maxAliases: clampLimit(partial.maxAliases, DEFAULT_YAML_LIMITS.maxAliases),
  };
}

export function makeError(
  code: YamlErrorCode,
  line: number | null,
  column: number | null,
  en: string,
  zh: string,
  detail?: string,
): YamlError {
  if (detail !== undefined) {
    return { code, line, column, message: { en, zh }, detail };
  }
  return { code, line, column, message: { en, zh } };
}

function linePrefix(line: number | null): { readonly en: string; readonly zh: string } {
  if (line === null) return { en: "Properties", zh: "属性" };
  return { en: `Line ${line}`, zh: `第 ${line} 行` };
}

function lineAt(source: string, line: number): string {
  const lines = source.split(/\r\n|\r|\n/);
  return lines[line - 1] ?? "";
}

function firstContentLine(source: string): { readonly line: number; readonly text: string } {
  const lines = source.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !trimmed.startsWith("#")) {
      return { line: i + 1, text: raw };
    }
  }
  return { line: 1, text: lines[0] ?? "" };
}

function inspectLineHint(lineText: string, line: number): YamlError | null {
  const trimmed = lineText.trim();
  const cnIdx = lineText.indexOf("\uFF1A");
  if (cnIdx > 0) {
    const before = lineText.slice(0, cnIdx);
    if (!before.includes(":") && !/^\s*["']/.test(before)) {
      return makeError(
        "chinese-colon",
        line,
        cnIdx + 1,
        `Line ${line} uses a full-width colon "："; use an ASCII colon ": " after the property name.`,
        `第 ${line} 行使用了中文冒号“：”，属性名后请改用英文冒号“: ”。`,
      );
    }
  }
  if (/^[^\s#"'\[{}-][^:\r\n]*:[^\s\r\n]/.test(trimmed) && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    const colonIdx = lineText.indexOf(":");
    return makeError(
      "missing-space-after-colon",
      line,
      colonIdx >= 0 ? colonIdx + 1 : 1,
      `Line ${line} is missing a space after ":" in the property.`,
      `第 ${line} 行属性的冒号“:”后缺少空格。`,
    );
  }
  return null;
}

export function limitError(
  kind: "limit-bytes" | "limit-lines" | "limit-depth" | "limit-keys" | "limit-aliases",
  actual: number,
  limit: number,
  line: number | null = null,
): YamlError {
  switch (kind) {
    case "limit-bytes":
      return makeError(
        kind,
        line,
        null,
        `Properties exceed the size limit (${actual} > ${limit} characters).`,
        `属性内容超过大小上限（${actual} > ${limit} 个字符）。`,
      );
    case "limit-lines":
      return makeError(
        kind,
        line,
        null,
        `Properties exceed the line limit (${actual} > ${limit} lines).`,
        `属性行数超过上限（${actual} > ${limit} 行）。`,
      );
    case "limit-depth":
      return makeError(
        kind,
        line,
        null,
        `Properties are nested too deeply (limit is ${limit} levels).`,
        `属性嵌套层数过深（上限为 ${limit} 层）。`,
      );
    case "limit-keys":
      return makeError(
        kind,
        line,
        null,
        `Properties have too many keys (limit is ${limit}).`,
        `属性键数量超过上限（上限为 ${limit} 个）。`,
      );
    case "limit-aliases":
      return makeError(
        kind,
        line,
        null,
        `Properties expand too many YAML aliases (limit is ${limit}).`,
        `属性展开的 YAML 别名过多（上限为 ${limit} 次）。`,
      );
  }
}

export function duplicateKeyError(key: string, line: number | null, column: number | null): YamlError {
  const p = linePrefix(line);
  return makeError(
    "duplicate-key",
    line,
    column,
    `${p.en} repeats the property "${key}"; each property name can appear only once.`,
    `${p.zh}的属性“${key}”重复出现，每个属性名只能出现一次。`,
  );
}

export function unresolvedAliasError(aliasName: string, line: number | null, column: number | null): YamlError {
  const p = linePrefix(line);
  return makeError(
    "unresolved-alias",
    line,
    column,
    `${p.en} references an unknown alias "*${aliasName}".`,
    `${p.zh}引用了未定义的别名“*${aliasName}”。`,
  );
}

export function renameConflictError(from: string, to: string, line: number | null): YamlError {
  return makeError(
    "rename-conflict",
    line,
    null,
    `Cannot rename property "${from}" to "${to}" because "${to}" already exists.`,
    `无法将属性“${from}”重命名为“${to}”，因为属性“${to}”已存在。`,
  );
}

export function invalidKeyError(reasonEn: string, reasonZh: string): YamlError {
  return makeError("invalid-key", null, null, reasonEn, reasonZh);
}

export function invalidValueError(reasonEn: string, reasonZh: string): YamlError {
  return makeError("invalid-value", null, null, reasonEn, reasonZh);
}

export function notMappingError(kind: "list" | "scalar" | "null", source: string): YamlError {
  const first = firstContentLine(source);
  const hint = inspectLineHint(first.text, first.line);
  if (hint) return hint;
  const labels =
    kind === "list"
      ? { en: "a list", zh: "列表" }
      : kind === "null"
        ? { en: "an empty scalar", zh: "空值" }
        : { en: "a single value", zh: "单个值" };
  return makeError(
    "not-a-mapping",
    first.line,
    1,
    `Line ${first.line}: properties must be "name: value" pairs, not ${labels.en}.`,
    `第 ${first.line} 行：属性必须是“名称: 值”的键值对，不能是${labels.zh}。`,
  );
}

function adjustLineForTrailingEof(source: string, line: number, column: number): { readonly line: number; readonly column: number } {
  const lines = source.split(/\r\n|\r|\n/);
  if (line > 1 && column === 1 && (lines[line - 1] ?? "") === "") {
    let prev = line - 1;
    while (prev > 1 && (lines[prev - 1] ?? "").trim() === "") prev--;
    return { line: prev, column: (lines[prev - 1]?.length ?? 0) + 1 };
  }
  return { line, column };
}

export function classifyParseError(
  code: string | undefined,
  rawMessage: string,
  line: number | null,
  column: number | null,
  source: string,
): YamlError {
  if (code === "TAB_AS_INDENT" || /Tabs are not allowed as indentation/i.test(rawMessage)) {
    const p = linePrefix(line);
    return makeError(
      "tab-indent",
      line,
      column,
      `${p.en} uses a tab for indentation; properties must be indented with spaces.`,
      `${p.zh}使用了制表符（Tab）缩进，属性缩进必须使用空格。`,
      rawMessage,
    );
  }
  if (code === "MULTIPLE_DOCS" || /multiple documents/i.test(rawMessage)) {
    const p = linePrefix(line);
    return makeError(
      "multiple-documents",
      line,
      column,
      `${p.en} starts a second YAML document; note properties can contain only one.`,
      `${p.zh}开始了第二个 YAML 文档，笔记属性只能包含一个文档。`,
      rawMessage,
    );
  }
  if (code === "DUPLICATE_KEY") {
    const p = linePrefix(line);
    return makeError(
      "duplicate-key",
      line,
      column,
      `${p.en} repeats a property name; each property name can appear only once.`,
      `${p.zh}重复了属性名，每个属性名只能出现一次。`,
      rawMessage,
    );
  }
  if (/Missing closing ["']quote/i.test(rawMessage) || code === "UNCLOSED_QUOTE") {
    const adj = line !== null && column !== null ? adjustLineForTrailingEof(source, line, column) : { line, column };
    const p = linePrefix(adj.line);
    return makeError(
      "unclosed-quote",
      adj.line,
      adj.column,
      `${p.en} has an unclosed quote.`,
      `${p.zh}存在未闭合的引号。`,
      rawMessage,
    );
  }
  if (/end with a [\]}]|Missing closing [\]}]|Flow (?:sequence|map)/i.test(rawMessage)) {
    const adj = line !== null && column !== null ? adjustLineForTrailingEof(source, line, column) : { line, column };
    const p = linePrefix(adj.line);
    return makeError(
      "unclosed-collection",
      adj.line,
      adj.column,
      `${p.en} has an unclosed bracket or brace.`,
      `${p.zh}存在未闭合的方括号或花括号。`,
      rawMessage,
    );
  }
  if (line !== null) {
    const hint = inspectLineHint(lineAt(source, line), line);
    if (hint) return hint;
  }
  if (code === "BLOCK_AS_IMPLICIT_KEY" || /Nested mappings are not allowed/i.test(rawMessage)) {
    const p = linePrefix(line);
    return makeError(
      "nested-mapping",
      line,
      column,
      `${p.en} has an unquoted ": " inside a property value; wrap the value in quotes.`,
      `${p.zh}的属性值中包含未加引号的“: ”，请用引号将值括起来。`,
      rawMessage,
    );
  }
  if (code === "BAD_INDENT" || /indent/i.test(rawMessage)) {
    const p = linePrefix(line);
    return makeError(
      "bad-indent",
      line,
      column,
      `${p.en} has inconsistent indentation.`,
      `${p.zh}的缩进不一致。`,
      rawMessage,
    );
  }
  const p = linePrefix(line);
  return makeError(
    "syntax",
    line,
    column,
    `${p.en} has invalid YAML syntax.`,
    `${p.zh}的 YAML 语法无效。`,
    rawMessage,
  );
}
