export function countScannedCharacters(work) {
  const counter = { characters: 0 };
  const { indexOf, slice } = String.prototype, exec = RegExp.prototype.exec;
  String.prototype.indexOf = function (search, from = 0) {
    const at = indexOf.call(this, search, from), start = Math.min(this.length, Math.max(0, Math.trunc(Number(from)) || 0));
    counter.characters += (at < 0 ? this.length : at + String(search).length) - start;
    return at;
  };
  RegExp.prototype.exec = function (text) {
    const from = this.global || this.sticky ? this.lastIndex : 0, found = exec.call(this, text);
    counter.characters += found ? found.index + found[0].length - from : String(text).length - from;
    return found;
  };
  String.prototype.slice = function (start, end) {
    const part = slice.call(this, start, end);
    counter.characters += part.length;
    return part;
  };
  let result;
  try { result = work(); }
  finally { String.prototype.indexOf = indexOf; RegExp.prototype.exec = exec; String.prototype.slice = slice; }
  return { characters: counter.characters, result };
}

export async function countScannedCharactersAsync(work) {
  const counter = { characters: 0 };
  const { indexOf, slice } = String.prototype, exec = RegExp.prototype.exec;
  String.prototype.indexOf = function (search, from = 0) {
    const at = indexOf.call(this, search, from), start = Math.min(this.length, Math.max(0, Math.trunc(Number(from)) || 0));
    counter.characters += (at < 0 ? this.length : at + String(search).length) - start;
    return at;
  };
  RegExp.prototype.exec = function (text) {
    const from = this.global || this.sticky ? this.lastIndex : 0, found = exec.call(this, text);
    counter.characters += found ? found.index + found[0].length - from : String(text).length - from;
    return found;
  };
  String.prototype.slice = function (start, end) {
    const part = slice.call(this, start, end);
    counter.characters += part.length;
    return part;
  };
  let result;
  try { result = await work(); }
  finally { String.prototype.indexOf = indexOf; RegExp.prototype.exec = exec; String.prototype.slice = slice; }
  return { characters: counter.characters, result };
}

const ITERABLES = [Map.prototype, Set.prototype, Array.prototype];
const CALLBACK_METHODS = ["find", "findIndex", "findLast", "findLastIndex", "filter", "some", "every", "map", "forEach", "reduce", "flatMap"];

export function countVisits(work) {
  const counter = { visits: 0 };
  const restore = [];
  for (const proto of ITERABLES) {
    for (const name of [Symbol.iterator, "entries", "values", "keys"]) {
      const original = proto[name];
      if (typeof original !== "function") continue;
      proto[name] = function (...args) {
        const iterator = original.apply(this, args), next = iterator.next.bind(iterator);
        return { next: () => { const step = next(); if (!step.done) counter.visits++; return step; }, [Symbol.iterator]() { return this; } };
      };
      restore.push(() => { proto[name] = original; });
    }
  }
  for (const name of CALLBACK_METHODS) {
    const original = Array.prototype[name];
    Array.prototype[name] = function (callback, ...rest) {
      if (typeof callback !== "function") return original.call(this, callback, ...rest);
      return original.call(this, function (...args) { counter.visits++; return callback.apply(this, args); }, ...rest);
    };
    restore.push(() => { Array.prototype[name] = original; });
  }
  let result;
  try { result = work(); }
  finally { for (const undo of restore.reverse()) undo(); }
  return { visits: counter.visits, result };
}
