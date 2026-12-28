import { Lexer, LineCounter, isAlias, isMap, isPair, isScalar, isSeq, parseDocument } from "yaml";
import type { Document, Node, YAMLMap } from "yaml";
import {
  applyOperationBatch,
  buildEditFailure,
  buildEditSuccess,
  computeTargetOrder,
  deepValueEqual,
  detectEol,
  extractBlockEntries,
  extractFlowEntries,
  formatStandaloneYaml,
  stripTrailingEol,
  validateKey,
  validateValue,
  type BlockEntrySpan,
  type FlowEntrySpan,
} from "./yaml-edit.ts";
import {
  DEFAULT_YAML_LIMITS,
  KNOWN_OBSIDIAN_DIFFERENCES,
  aliasConflictError,
  classifyParseErrors,
  classifyRuntimeError,
  duplicateKeyError,
  invalidKeyError,
  limitError,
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
  type StringifyOptions,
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
  StringifyOptions,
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

function precheckText(rest: string, limits: YamlLimits): YamlError | null {
  if (rest.length > limits.maxChars) {
    return limitError("limit-chars", rest.length, limits.maxChars);
  }
  let lines = 1;
  let consumed = 0;
  let flowDepth = 0;
  let aliasCount = 0;
  let atLineStart = true;
  let leadingSpaces = 0;
  let prevScalarMarker = false;
  const indentStack: number[] = [];

  for (const tok of new Lexer().lex(rest)) {
    if (tok === "\u0002" || tok === "\u0018") {
      prevScalarMarker = false;
      continue;
    }
    if (tok === "\u001f") {
      prevScalarMarker = true;
      continue;
    }
    const isScalarTok = prevScalarMarker;
    prevScalarMarker = false;
    const tokStart = consumed;
    consumed += tok.length;

    if (!isScalarTok) {
      if (tok === "\n" || tok === "\r\n" || tok === "\r") {
        if (consumed < rest.length) {
          lines++;
          if (lines > limits.maxLines) {
            return limitError("limit-lines", lines, limits.maxLines, lines);
          }
        }
        atLineStart = true;
        leadingSpaces = 0;
        continue;
      }
      if (atLineStart && tok.charCodeAt(0) === 32 && /^ +$/.test(tok)) {
        leadingSpaces += tok.length;
        continue;
      }
      if (tok.charCodeAt(0) === 35) {
        atLineStart = false;
        continue;
      }
      if (atLineStart && flowDepth === 0) {
        atLineStart = false;
        while (indentStack.length > 0 && indentStack[indentStack.length - 1]! >= leadingSpaces) {
          indentStack.pop();
        }
        indentStack.push(leadingSpaces);
        if (indentStack.length > limits.maxDepth + 2) {
          return limitError("limit-depth", indentStack.length - 1, limits.maxDepth, lines);
        }
      } else {
        atLineStart = false;
      }
      if (tok === "[" || tok === "{") {
        flowDepth++;
        if (flowDepth > limits.maxDepth) {
          return limitError("limit-depth", flowDepth, limits.maxDepth, lines);
        }
      } else if (tok === "]" || tok === "}") {
        if (flowDepth > 0) flowDepth--;
      } else if (tok.charCodeAt(0) === 42 && tok.length > 1) {
        aliasCount++;
        if (aliasCount > limits.maxAliases) {
          return limitError("limit-aliases", aliasCount, limits.maxAliases, lines);
        }
      } else if (tok.charCodeAt(0) === 34 || tok.charCodeAt(0) === 39) {
        for (let i = 0; i < tok.length; i++) {
          const ch = tok.charCodeAt(i);
          if (ch === 10 || ch === 13) {
            if (ch === 13 && tok.charCodeAt(i + 1) === 10) i++;
            if (tokStart + i + 1 < rest.length) {
              lines++;
              if (lines > limits.maxLines) {
                return limitError("limit-lines", lines, limits.maxLines, lines);
              }
            }
          }
        }
      }
      continue;
    }

    if (atLineStart && flowDepth === 0) {
      atLineStart = false;
      while (indentStack.length > 0 && indentStack[indentStack.length - 1]! >= leadingSpaces) {
        indentStack.pop();
      }
      indentStack.push(leadingSpaces);
      if (indentStack.length > limits.maxDepth + 2) {
        return limitError("limit-depth", indentStack.length - 1, limits.maxDepth, lines);
      }
    } else {
      atLineStart = false;
    }

    for (let i = 0; i < tok.length; i++) {
      const ch = tok.charCodeAt(i);
      if (ch === 10 || ch === 13) {
        if (ch === 13 && tok.charCodeAt(i + 1) === 10) i++;
        if (tokStart + i + 1 < rest.length) {
          lines++;
          if (lines > limits.maxLines) {
            return limitError("limit-lines", lines, limits.maxLines, lines);
          }
        }
      }
    }
  }
  return null;
}

function keyToString(node: unknown): string {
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

function mapKeyToString(k: unknown): string {
  if (typeof k === "string") return k;
  if (k === null || k === undefined) return "";
  if (typeof k === "number" || typeof k === "boolean") return String(k);
  if (Array.isArray(k)) return `[ ${k.map(mapKeyToString).join(", ")} ]`;
  if (k instanceof Map) {
    const parts: string[] = [];
    for (const [mk, mv] of k.entries()) {
      parts.push(`${mapKeyToString(mk)}: ${mapKeyToString(mv)}`);
    }
    return `{ ${parts.join(", ")} }`;
  }
  return String(k);
}

function validateAst(
  doc: Document,
  lineCounter: LineCounter,
  limits: YamlLimits,
): { readonly error: YamlError | null; readonly hasAnchors: boolean } {
  const root = doc.contents;
  if (!root) return { error: null, hasAnchors: false };
  let totalKeys = 0;
  let aliasCount = 0;
  let hasAnchors = false;
  const anchors = new Set<string>();
  const stack: Array<{ readonly node: Node; readonly depth: number }> = [{ node: root as Node, depth: 0 }];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const node = current.node;
    if (current.depth > limits.maxDepth) {
      const pos = node.range ? lineCounter.linePos(node.range[0]) : null;
      return { error: limitError("limit-depth", current.depth, limits.maxDepth, pos?.line ?? null), hasAnchors };
    }
    const anchor = (node as { anchor?: string }).anchor;
    if (typeof anchor === "string" && anchor.length > 0) {
      anchors.add(anchor);
      hasAnchors = true;
    }
    if (isMap(node)) {
      const seen = new Set<string>();
      const toPush: Array<{ readonly node: Node; readonly depth: number }> = [];
      for (const item of node.items) {
        if (!isPair(item)) continue;
        totalKeys++;
        if (totalKeys > limits.maxKeys) {
          const kRange = (item.key as Node | null)?.range;
          const pos = kRange ? lineCounter.linePos(kRange[0]) : null;
          return { error: limitError("limit-keys", totalKeys, limits.maxKeys, pos?.line ?? null), hasAnchors };
        }
        const kStr = keyToString(item.key);
        if (seen.has(kStr)) {
          const kRange = (item.key as Node | null)?.range;
          const pos = kRange ? lineCounter.linePos(kRange[0]) : null;
          return { error: duplicateKeyError(kStr, pos?.line ?? null, pos?.col ?? null), hasAnchors };
        }
        seen.add(kStr);
        if (item.key && typeof item.key === "object") {
          toPush.push({ node: item.key as Node, depth: current.depth + 1 });
        }
        if (item.value && typeof item.value === "object") {
          toPush.push({ node: item.value as Node, depth: current.depth + 1 });
        }
      }
      for (let i = toPush.length - 1; i >= 0; i--) {
        stack.push(toPush[i]!);
      }
    } else if (isSeq(node)) {
      for (let i = node.items.length - 1; i >= 0; i--) {
        const item = node.items[i];
        if (item && typeof item === "object") {
          stack.push({ node: item as Node, depth: current.depth + 1 });
        }
      }
    } else if (isAlias(node)) {
      hasAnchors = true;
      if (!anchors.has(node.source)) {
        const pos = node.range ? lineCounter.linePos(node.range[0]) : null;
        return { error: unresolvedAliasError(node.source, pos?.line ?? null, pos?.col ?? null), hasAnchors };
      }
      aliasCount++;
      if (aliasCount > limits.maxAliases) {
        const pos = node.range ? lineCounter.linePos(node.range[0]) : null;
        return { error: limitError("limit-aliases", aliasCount, limits.maxAliases, pos?.line ?? null), hasAnchors };
      }
    }
  }
  return { error: null, hasAnchors };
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
      obj[mapKeyToString(k)] = toSafeValue(v, seen);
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
  readonly hasAnchors: boolean;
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
    return {
      ok: false,
      error: classifyParseErrors(doc.errors, lineCounter, rest),
    };
  }

  const astCheck = validateAst(doc, lineCounter, limits);
  if (astCheck.error) return { ok: false, error: astCheck.error };

  return { ok: true, core: { bom, rest, doc, lineCounter, hasAnchors: astCheck.hasAnchors } };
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

function collectCommentMultiset(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const lines = text.split(/\r\n|\r|\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
    }
  }
  return counts;
}

function verifyUntouchedBlockBytes(
  initialRest: string,
  nextRest: string,
  initialEntries: readonly BlockEntrySpan[],
  afterEntries: readonly BlockEntrySpan[],
  touchedKeys: ReadonlySet<string>,
  hadOrder: boolean,
  insertedBeforeKeys: ReadonlySet<string>,
  insertedAfterKeys: ReadonlySet<string>,
  appendedToEnd: boolean,
  removedKeys: ReadonlySet<string>,
): string | null {
  const afterByKey = new Map<string, { readonly entry: BlockEntrySpan; readonly index: number }>();
  for (let i = 0; i < afterEntries.length; i++) {
    afterByKey.set(afterEntries[i]!.key, { entry: afterEntries[i]!, index: i });
  }

  const origLastIdx = initialEntries.length - 1;
  const afterLastIdx = afterEntries.length - 1;

  for (let i = 0; i < initialEntries.length; i++) {
    const orig = initialEntries[i]!;
    if (touchedKeys.has(orig.key)) continue;
    const afterRec = afterByKey.get(orig.key);
    if (!afterRec) return `untouched property "${orig.key}" missing after edit`;
    const origSlice = initialRest.slice(orig.from, orig.to);
    const afterSlice = nextRest.slice(afterRec.entry.from, afterRec.entry.to);
    if (origSlice === afterSlice) continue;
    if (orig.isKeepBlockScalar) {
      return `untouched keep-chomp block property "${orig.key}" changed bytes`;
    }
    const origBody = stripTrailingEol(origSlice).body;
    const afterBody = stripTrailingEol(afterSlice).body;
    const crossedEofBoundary = (i === origLastIdx) !== (afterRec.index === afterLastIdx) || (i === origLastIdx && orig.eol === "");
    if (origBody !== afterBody || !crossedEofBoundary) {
      return `untouched property "${orig.key}" changed bytes`;
    }
  }

  if (!hadOrder && initialEntries.length > 0 && afterEntries.length > 0) {
    const firstOrig = initialEntries[0]!;
    if (!removedKeys.has(firstOrig.key) && !insertedBeforeKeys.has(firstOrig.key) && afterEntries[0]!.key === firstOrig.key) {
      if (initialRest.slice(0, firstOrig.from) !== nextRest.slice(0, afterEntries[0]!.from)) {
        return "header bytes before first property changed";
      }
    }
    const lastOrig = initialEntries[origLastIdx]!;
    if (!removedKeys.has(lastOrig.key) && !insertedAfterKeys.has(lastOrig.key) && !appendedToEnd && afterEntries[afterLastIdx]!.key === lastOrig.key) {
      const origFooter = initialRest.slice(lastOrig.to);
      const afterFooter = nextRest.slice(afterEntries[afterLastIdx]!.to);
      if (origFooter !== afterFooter) {
        const onlyPreservedComments =
          touchedKeys.has(lastOrig.key) &&
          afterFooter.endsWith(origFooter) &&
          afterFooter
            .slice(0, afterFooter.length - origFooter.length)
            .split(/\r\n|\r|\n/)
            .every((l) => l.length === 0 || /^[ \t]*#/.test(l));
        if (!onlyPreservedComments) {
          return "footer bytes after last property changed";
        }
      }
    }
    for (let i = 1; i < initialEntries.length; i++) {
      const prevOrig = initialEntries[i - 1]!;
      const curOrig = initialEntries[i]!;
      if (removedKeys.has(prevOrig.key) || removedKeys.has(curOrig.key)) continue;
      if (insertedAfterKeys.has(prevOrig.key) || insertedBeforeKeys.has(curOrig.key)) continue;
      const afterPrev = afterByKey.get(prevOrig.key);
      const afterCur = afterByKey.get(curOrig.key);
      if (!afterPrev || !afterCur || afterCur.index !== afterPrev.index + 1) continue;
      const origGap = initialRest.slice(prevOrig.to, curOrig.from);
      const afterGap = nextRest.slice(afterPrev.entry.to, afterCur.entry.from);
      if (origGap !== afterGap) {
        const onlyPreservedComments =
          touchedKeys.has(prevOrig.key) &&
          afterGap.endsWith(origGap) &&
          afterGap
            .slice(0, afterGap.length - origGap.length)
            .split(/\r\n|\r|\n/)
            .every((l) => l.length === 0 || /^[ \t]*#/.test(l));
        if (!onlyPreservedComments) {
          return `bytes between "${prevOrig.key}" and "${curOrig.key}" changed`;
        }
      }
    }
  }

  const preservedParts: string[] = [];
  if (initialEntries.length > 0) {
    preservedParts.push(initialRest.slice(0, initialEntries[0]!.from));
    for (let i = 1; i < initialEntries.length; i++) {
      preservedParts.push(initialRest.slice(initialEntries[i - 1]!.to, initialEntries[i]!.from));
    }
    preservedParts.push(initialRest.slice(initialEntries[origLastIdx]!.to));
  } else {
    preservedParts.push(initialRest);
  }
  const beforeComments = collectCommentMultiset(preservedParts.join("\n"));
  if (beforeComments.size > 0) {
    const afterComments = collectCommentMultiset(nextRest);
    for (const [comment, count] of beforeComments.entries()) {
      if ((afterComments.get(comment) ?? 0) < count) {
        return `comment line lost: ${comment}`;
      }
    }
  }

  return null;
}

function verifyUntouchedFlowBytes(
  initialRest: string,
  nextRest: string,
  initialFlow: { readonly openEnd: number; readonly closeStart: number; readonly entries: readonly FlowEntrySpan[] },
  afterFlow: { readonly openEnd: number; readonly closeStart: number; readonly entries: readonly FlowEntrySpan[] },
  touchedKeys: ReadonlySet<string>,
): string | null {
  if (initialRest.slice(0, initialFlow.openEnd) !== nextRest.slice(0, afterFlow.openEnd)) {
    return "bytes before flow mapping changed";
  }
  if (initialRest.slice(initialFlow.closeStart) !== nextRest.slice(afterFlow.closeStart)) {
    return "bytes after flow mapping changed";
  }
  const afterByKey = new Map(afterFlow.entries.map((e) => [e.key, e]));
  for (const orig of initialFlow.entries) {
    if (touchedKeys.has(orig.key)) continue;
    const after = afterByKey.get(orig.key);
    if (!after) return `untouched flow property "${orig.key}" missing after edit`;
    if (initialRest.slice(orig.pairFrom, orig.pairTo) !== nextRest.slice(after.pairFrom, after.pairTo)) {
      return `untouched flow property "${orig.key}" changed bytes`;
    }
  }
  return null;
}

export function editYaml(text: string, operations: readonly YamlOperation[], options?: EditYamlOptions): EditYamlResult {
  const limits = resolveLimits(options?.limits);
  if (operations.length > limits.maxOperations) {
    return buildEditFailure(text, limitError("limit-operations", operations.length, limits.maxOperations));
  }

  const initial = parseCore(text, limits, true);
  if (!initial.ok) return buildEditFailure(text, initial.error);

  const { bom, rest: initialRest, doc: initialDoc, hasAnchors: initialHasAnchors } = initial.core;
  if (initialDoc.contents !== null && !isMap(initialDoc.contents)) {
    const kind = isSeq(initialDoc.contents)
      ? "list"
      : isScalar(initialDoc.contents) && initialDoc.contents.value === null
        ? "null"
        : "scalar";
    return buildEditFailure(text, notMappingError(kind, initialRest));
  }
  const initialCheck = convertDocValue(initialDoc, limits);
  if (!initialCheck.ok) return buildEditFailure(text, initialCheck.error);

  const initialValues =
    initialDoc.contents === null ? (Object.create(null) as YamlMap) : (initialCheck.value as YamlMap);
  const initialMap = initialDoc.contents !== null ? (initialDoc.contents as YAMLMap) : null;
  const initialFlow = Boolean(initialMap?.flow);
  const initialKeys: string[] = [];
  if (initialMap) {
    for (const item of initialMap.items) {
      if (isPair(item)) initialKeys.push(keyToString(item.key));
    }
  }

  if (operations.length === 0) {
    return buildEditSuccess(text, text, initialValues, []);
  }

  for (const op of operations) {
    if (op.kind === "set") {
      const keyErr = validateKey(op.key);
      if (keyErr) return buildEditFailure(text, keyErr);
      if (op.before !== undefined && op.after !== undefined) {
        return buildEditFailure(
          text,
          invalidKeyError(
            "A set operation cannot specify both 'before' and 'after'.",
            "设置属性时不能同时指定 before 和 after。",
          ),
        );
      }
      if (op.before !== undefined) {
        const bErr = validateKey(op.before);
        if (bErr) return buildEditFailure(text, bErr);
      }
      if (op.after !== undefined) {
        const aErr = validateKey(op.after);
        if (aErr) return buildEditFailure(text, aErr);
      }
      const valErr = validateValue(op.value, limits.maxDepth, limits.maxValueNodes);
      if (valErr) return buildEditFailure(text, valErr);
    } else if (op.kind === "remove") {
      const keyErr = validateKey(op.key);
      if (keyErr) return buildEditFailure(text, keyErr);
    } else if (op.kind === "rename") {
      const fromErr = validateKey(op.from);
      if (fromErr) return buildEditFailure(text, fromErr);
      const toErr = validateKey(op.to);
      if (toErr) return buildEditFailure(text, toErr);
    }
  }

  let expectedKeys = initialKeys.slice();
  const expectedValues = Object.create(null) as YamlMap;
  for (const k of initialKeys) expectedValues[k] = initialValues[k]!;
  const touchedKeys = new Set<string>();
  const removedKeys = new Set<string>();
  const insertedBeforeKeys = new Set<string>();
  const insertedAfterKeys = new Set<string>();
  const notFound: EditNotFound[] = [];
  let hadOrder = false;
  let appendedToEnd = false;

  for (const op of operations) {
    if (op.kind === "set") {
      if (Object.hasOwn(expectedValues, op.key)) {
        if (!deepValueEqual(expectedValues[op.key]!, op.value)) {
          expectedValues[op.key] = op.value;
          touchedKeys.add(op.key);
        }
      } else {
        if (op.before !== undefined) {
          const idx = expectedKeys.indexOf(op.before);
          if (idx === -1) {
            notFound.push({ kind: "before", key: op.before });
            expectedKeys.push(op.key);
            appendedToEnd = true;
          } else {
            expectedKeys.splice(idx, 0, op.key);
            insertedBeforeKeys.add(op.before);
          }
        } else if (op.after !== undefined) {
          const idx = expectedKeys.indexOf(op.after);
          if (idx === -1) {
            notFound.push({ kind: "after", key: op.after });
            expectedKeys.push(op.key);
            appendedToEnd = true;
          } else {
            expectedKeys.splice(idx + 1, 0, op.key);
            insertedAfterKeys.add(op.after);
          }
        } else {
          expectedKeys.push(op.key);
          appendedToEnd = true;
        }
        expectedValues[op.key] = op.value;
        touchedKeys.add(op.key);
      }
    } else if (op.kind === "remove") {
      const idx = expectedKeys.indexOf(op.key);
      if (idx === -1) {
        notFound.push({ kind: "remove", key: op.key });
      } else {
        expectedKeys.splice(idx, 1);
        delete expectedValues[op.key];
        touchedKeys.add(op.key);
        removedKeys.add(op.key);
      }
    } else if (op.kind === "rename") {
      if (op.from === op.to) continue;
      const idx = expectedKeys.indexOf(op.from);
      if (idx === -1) {
        notFound.push({ kind: "rename", key: op.from });
      } else if (Object.hasOwn(expectedValues, op.to)) {
        return buildEditFailure(text, renameConflictError(op.from, op.to, null));
      } else {
        expectedKeys[idx] = op.to;
        expectedValues[op.to] = expectedValues[op.from]!;
        delete expectedValues[op.from];
        touchedKeys.add(op.from);
        touchedKeys.add(op.to);
      }
    } else {
      const nextOrder = computeTargetOrder(expectedKeys, op.order);
      if (!nextOrder.every((k, i) => k === expectedKeys[i])) {
        expectedKeys = nextOrder;
        hadOrder = true;
      }
    }
  }

  if (touchedKeys.size === 0 && !hadOrder) {
    return buildEditSuccess(text, text, initialValues, notFound);
  }

  const initialBlockEntries = initialMap && !initialFlow ? extractBlockEntries(initialRest, initialMap) : null;
  const initialFlowInfo = initialMap && initialFlow ? extractFlowEntries(initialRest, initialMap) : null;

  const docEol = options?.eol ?? detectEol(initialRest);
  let currentRest = initialRest;
  let currentDoc = initialDoc;
  let currentValues = initialValues;
  let opIndex = 0;

  while (opIndex < operations.length) {
    const map = currentDoc.contents !== null && isMap(currentDoc.contents) ? (currentDoc.contents as YAMLMap) : null;
    const step = applyOperationBatch(
      currentRest,
      { empty: currentDoc.contents === null, map, flow: Boolean(map?.flow), values: currentValues },
      operations,
      opIndex,
      docEol,
      limits,
    );
    if (!step.ok) return buildEditFailure(text, step.error);
    currentRest = step.rest;
    opIndex += step.consumed;
    if (opIndex < operations.length) {
      const nextParsed = parseCore(bom + currentRest, limits, true);
      if (!nextParsed.ok) {
        if (nextParsed.error.code === "unresolved-alias" && initialHasAnchors) {
          return buildEditFailure(text, aliasConflictError(nextParsed.error.message.en));
        }
        return buildEditFailure(text, nextParsed.error);
      }
      currentDoc = nextParsed.core.doc;
      if (currentDoc.contents === null) {
        currentValues = Object.create(null) as YamlMap;
      } else if (isMap(currentDoc.contents)) {
        const conv = convertDocValue(currentDoc, limits);
        if (!conv.ok) return buildEditFailure(text, conv.error);
        currentValues = conv.value as YamlMap;
      } else {
        return buildEditFailure(text, verificationFailedError("intermediate result is no longer a mapping"));
      }
    }
  }

  const nextText = bom + currentRest;
  if (nextText === text) {
    return buildEditSuccess(text, text, initialValues, notFound);
  }

  if (nextText.startsWith("\uFEFF") !== text.startsWith("\uFEFF")) {
    return buildEditFailure(text, verificationFailedError("byte order mark changed"));
  }

  const verifiedCore = parseCore(nextText, limits, true);
  if (!verifiedCore.ok) {
    if (verifiedCore.error.code === "unresolved-alias" && initialHasAnchors) {
      return buildEditFailure(text, aliasConflictError(verifiedCore.error.message.en));
    }
    return buildEditFailure(text, verifiedCore.error);
  }

  const verifiedDoc = verifiedCore.core.doc;
  let verifiedValues: YamlMap;
  const verifiedKeys: string[] = [];
  let verifiedMap: YAMLMap | null = null;

  if (verifiedDoc.contents === null) {
    verifiedValues = Object.create(null) as YamlMap;
  } else if (isMap(verifiedDoc.contents)) {
    verifiedMap = verifiedDoc.contents as YAMLMap;
    const conv = convertDocValue(verifiedDoc, limits);
    if (!conv.ok) return buildEditFailure(text, conv.error);
    verifiedValues = conv.value as YamlMap;
    for (const item of verifiedMap.items) {
      if (isPair(item)) verifiedKeys.push(keyToString(item.key));
    }
  } else {
    return buildEditFailure(text, verificationFailedError("result is no longer a mapping"));
  }

  if (verifiedKeys.length !== expectedKeys.length) {
    return buildEditFailure(
      text,
      verificationFailedError(`expected ${expectedKeys.length} keys but read ${verifiedKeys.length}`),
    );
  }
  for (let i = 0; i < expectedKeys.length; i++) {
    if (verifiedKeys[i] !== expectedKeys[i]) {
      return buildEditFailure(
        text,
        verificationFailedError(`key order mismatch at position ${i}: expected "${expectedKeys[i]}" but read "${verifiedKeys[i]}"`),
      );
    }
  }

  for (const key of expectedKeys) {
    if (!deepValueEqual(verifiedValues[key]!, expectedValues[key]!)) {
      if (!touchedKeys.has(key) && initialHasAnchors) {
        return buildEditFailure(text, aliasConflictError(`property "${key}" changed through a YAML alias`));
      }
      return buildEditFailure(text, verificationFailedError(`value mismatch for property "${key}"`));
    }
  }

  if (initialBlockEntries && verifiedMap && !verifiedMap.flow) {
    const afterEntries = extractBlockEntries(currentRest, verifiedMap);
    const byteErr = verifyUntouchedBlockBytes(
      initialRest,
      currentRest,
      initialBlockEntries,
      afterEntries,
      touchedKeys,
      hadOrder,
      insertedBeforeKeys,
      insertedAfterKeys,
      appendedToEnd,
      removedKeys,
    );
    if (byteErr) {
      return buildEditFailure(text, verificationFailedError(byteErr));
    }
  } else if (initialFlowInfo && verifiedMap && verifiedMap.flow) {
    const afterFlowInfo = extractFlowEntries(currentRest, verifiedMap);
    if (!afterFlowInfo) {
      return buildEditFailure(text, verificationFailedError("flow mapping structure lost"));
    }
    const byteErr = verifyUntouchedFlowBytes(initialRest, currentRest, initialFlowInfo, afterFlowInfo, touchedKeys);
    if (byteErr) {
      return buildEditFailure(text, verificationFailedError(byteErr));
    }
  } else if (initialBlockEntries && !verifiedMap && expectedKeys.length === 0) {
    const preservedParts: string[] = [initialRest.slice(0, initialBlockEntries[0]?.from ?? initialRest.length)];
    for (let i = 1; i < initialBlockEntries.length; i++) {
      preservedParts.push(initialRest.slice(initialBlockEntries[i - 1]!.to, initialBlockEntries[i]!.from));
    }
    if (initialBlockEntries.length > 0) {
      preservedParts.push(initialRest.slice(initialBlockEntries[initialBlockEntries.length - 1]!.to));
    }
    const beforeComments = collectCommentMultiset(preservedParts.join("\n"));
    if (beforeComments.size > 0) {
      const afterComments = collectCommentMultiset(currentRest);
      for (const [comment, count] of beforeComments.entries()) {
        if ((afterComments.get(comment) ?? 0) < count) {
          return buildEditFailure(text, verificationFailedError(`comment line lost: ${comment}`));
        }
      }
    }
  }

  return buildEditSuccess(text, nextText, verifiedValues, notFound);
}

export function stringifyYaml(value: YamlValue, options?: StringifyOptions): string {
  const limits = resolveLimits(options?.limits);
  const err = validateValue(value, limits.maxDepth, limits.maxValueNodes);
  if (err) throw new Error(err.message.en);
  const out = formatStandaloneYaml(value, options?.eol ?? "\n");
  const verified = parseYamlValue(out, { limits });
  if (!verified.ok || !deepValueEqual(verified.value, value)) {
    throw new Error("Post-write verification failed for stringifyYaml.");
  }
  return out;
}
