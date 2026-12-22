import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import util from "node:util";

export const PRINTED_PARTS_LIMIT = 4000;
export const PRINTED_CHARACTERS_LIMIT = 200_000;
export const COMPARED_LINES_LIMIT = 2000;
const ONE_LINE_LIMIT = 160;
const WALK_LIMIT = 20_000;
const INSTALLED = Symbol.for("orbit.testkit.comparisons.v1");

const isObject = value => (typeof value === "object" && value !== null) || typeof value === "function";
const cut = (text, limit = ONE_LINE_LIMIT) => (text.length > limit ? `${text.slice(0, limit - 3)}...` : text);

export function oneLine(value) {
  if (typeof value === "string") return cut(JSON.stringify(value));
  let text;
  try {
    text = util.inspect(value, { depth: 0, maxArrayLength: 3, maxStringLength: 80, breakLength: Infinity, compact: true });
  } catch (error) {
    text = `[cannot be printed: ${error?.message ?? error}]`;
  }
  return cut(text.replace(/\s+/g, " "));
}

function* partsOf(value) {
  if (value instanceof Map) for (const [key, item] of value) { yield key; yield item; }
  else if (value instanceof Set) yield* value;
  if (ArrayBuffer.isView(value)) return;
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && "value" in descriptor) yield descriptor.value;
  }
}

export function isTooLargeToPrint(value) {
  let parts = 0;
  let characters = 0;
  const above = new Set();
  const exceeds = item => {
    parts += 1;
    if (typeof item === "string") characters += item.length;
    if (parts > PRINTED_PARTS_LIMIT || characters > PRINTED_CHARACTERS_LIMIT) return true;
    if (!isObject(item) || above.has(item)) return false;
    if (ArrayBuffer.isView(item)) return item.byteLength > PRINTED_PARTS_LIMIT;
    above.add(item);
    for (const part of partsOf(item)) if (exceeds(part)) return true;
    above.delete(item);
    return false;
  };
  return exceeds(value);
}

const lineCount = text => text.split("\n", COMPARED_LINES_LIMIT + 1).length;

export function firstDifference(actual, expected) {
  let steps = 0;
  const seen = new Map();
  const report = (path, left, right) => ({ path: path || "the value itself", actual: oneLine(left), expected: oneLine(right) });
  const compare = (left, right, path) => {
    steps += 1;
    if (Object.is(left, right) || steps > WALK_LIMIT) return null;
    if (typeof left === "string" && typeof right === "string") {
      const [mine, theirs] = [left.split("\n"), right.split("\n")];
      const line = mine.findIndex((text, index) => text !== theirs[index]);
      const at = line < 0 ? mine.length : line;
      const place = path || "the text";
      return report(mine.length > 1 || theirs.length > 1 ? `${place}, line ${at + 1}` : place, mine[at], theirs[at]);
    }
    if (!isObject(left) || !isObject(right) || Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return report(path, left, right);
    if (seen.get(left) === right) return null;
    seen.set(left, right);
    if (left instanceof Map || left instanceof Set) {
      const [mine, theirs] = [[...left], [...right]];
      return compare(mine, theirs, `${path}<entries>`);
    }
    if (Array.isArray(left) && left.length !== right.length) {
      const at = left.findIndex((item, index) => index >= right.length || !util.isDeepStrictEqual(item, right[index]));
      return report(`${path}.length (${left.length} instead of ${right.length}), first at [${at < 0 ? left.length : at}]`, left[at < 0 ? left.length : at], right[at < 0 ? left.length : at]);
    }
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const found = compare(left[key], right[key], Array.isArray(left) ? `${path}[${key}]` : `${path}.${key}`);
      if (found) return found;
    }
    return null;
  };
  return compare(actual, expected, "");
}

function shortError({ actual, expected, message, operator, title }) {
  const difference = operator.startsWith("not") ? null : firstDifference(actual, expected);
  const text = [
    ...(message === undefined ? [] : [String(message)]),
    `${title}. They are too large to print, so only this is shown:`,
    `  actual:   ${oneLine(actual)}`,
    `  expected: ${oneLine(expected)}`,
    difference ? `  first difference at ${difference.path}: ${difference.actual} instead of ${difference.expected}` : `  ${operator.startsWith("not") ? "both are the same" : "they hold the same values and are two objects"}`,
  ].join("\n");
  return Object.assign(new assert.AssertionError({ message: text }), { actual: oneLine(actual), expected: oneLine(expected), operator });
}

const tooLarge = (...values) => {
  if (values.every(value => typeof value === "string")) return values.some(value => value.length > PRINTED_CHARACTERS_LIMIT) || values.reduce((sum, value) => sum + lineCount(value), 0) > COMPARED_LINES_LIMIT;
  return values.some(isTooLargeToPrint);
};

const CHECKS = [
  { names: ["equal", "strictEqual"], operator: "strictEqual", holds: Object.is, title: "Expected values to be strictly equal" },
  { names: ["deepEqual", "deepStrictEqual"], operator: "deepStrictEqual", holds: util.isDeepStrictEqual, title: "Expected values to be strictly deep-equal" },
  { names: ["notEqual", "notStrictEqual"], operator: "notStrictEqual", holds: (actual, expected) => !Object.is(actual, expected), title: "Expected values to be different" },
  { names: ["notDeepEqual", "notDeepStrictEqual"], operator: "notDeepStrictEqual", holds: (actual, expected) => !util.isDeepStrictEqual(actual, expected), title: "Expected values not to be deep-equal" },
];

export function guardComparisons(target = assert) {
  if (target[INSTALLED]) return false;
  for (const { names, operator, holds, title } of CHECKS) {
    for (const name of names) {
      const original = target[name];
      const guarded = function (actual, expected, message) {
        if (arguments.length < 2 || message instanceof Error) return original.apply(this, arguments);
        if (holds(actual, expected)) return undefined;
        let failure = null;
        if (tooLarge(actual, expected)) failure = shortError({ actual, expected, message, operator, title });
        else {
          try {
            original.apply(this, arguments);
          } catch (error) {
            failure = error;
          }
        }
        if (!failure) return undefined;
        Error.captureStackTrace(failure, guarded);
        throw failure;
      };
      Object.defineProperty(guarded, "name", { value: name });
      target[name] = guarded;
    }
  }
  Object.defineProperty(target, INSTALLED, { value: true, enumerable: false });
  syncBuiltinESMExports();
  return true;
}

guardComparisons();
