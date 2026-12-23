import { expressionEnd, isMemberName, isName, isPunct, literalText } from "./source-walk.mjs";

export const EACH = Symbol("each element");
export const ANY = Symbol("any property");
export const KEYS = Symbol("the names of the properties");
const CALL = Symbol("the result of the call");
const REST = Symbol("the remaining arguments");
const DECLARERS = new Set(["const", "let", "var"]);
const LOOP_KEYWORDS = new Set(["if", "for", "while"]);
const PREFIX_KEYWORDS = new Set(["return", "await", "of", "in", "typeof", "void", "delete", "new", "throw", "case", "yield", "else", "if", "for", "while", "switch", "instanceof"]);
const ELEMENT_READERS = new Set(["map", "flatMap", "forEach", "filter", "some", "every", "find"]);
const KEY_READERS = new Set(["keys", "getOwnPropertyNames"]);
const SAME_ELEMENTS = new Set(["filter", "slice", "sort", "reverse", "concat"]);
const EXPRESSION_OPENERS = new Set(["(", "[", "{", ",", ";", "=", "=>", "||=", "??="]);
const ALTERNATIVES = new Set(["||", "??", "&&", "?", ":", "=", "||=", "??="]);
const JOINERS = new Set(["+"]);
const declarations = new WeakMap();
const functionStarts = new WeakMap();

const lastPartner = ({ partner }, index) => {
  let end = index;
  while (partner[end] > end) end = partner[end];
  return end;
};

export function itemsOf(model, open) {
  const { tokens, partner } = model;
  const close = partner[open];
  const items = [];
  let start = open + 1;
  for (let index = start; index <= close; index += 1) {
    if (index < close && !isPunct(tokens[index], ",")) {
      index = lastPartner(model, index);
      continue;
    }
    if (index > start) items.push({ start, end: index - 1 });
    else if (index < close) items.push(null);
    start = index + 1;
  }
  return items;
}

export function chainStart(model, end) {
  const { tokens, partner } = model;
  let index = end;
  for (;;) {
    if (isPunct(tokens[index], ")") || isPunct(tokens[index], "]")) {
      const open = partner[index];
      const before = isPunct(tokens[open - 1], "?.") ? open - 2 : open - 1;
      const continues = (isName(tokens[before]) && !PREFIX_KEYWORDS.has(tokens[before].value)) || isPunct(tokens[before], ")") || isPunct(tokens[before], "]");
      if (!continues) return open;
      index = before;
    } else if (isMemberName(model, index)) index -= 2;
    else return index;
  }
}

export function expressionStart(model, index) {
  const { tokens, partner } = model;
  let start = index;
  while (start > 0) {
    const before = tokens[start - 1];
    if (isName(before, "return") || (isPunct(before) && EXPRESSION_OPENERS.has(before.value))) break;
    start = partner[start - 1] >= 0 && partner[start - 1] < start - 1 ? partner[start - 1] : start - 1;
  }
  return start;
}

function statementEnd(model, start) {
  const { tokens, partner } = model;
  if (isPunct(tokens[start], "{")) return partner[start];
  if (isName(tokens[start]) && LOOP_KEYWORDS.has(tokens[start].value)) {
    const open = isName(tokens[start + 1], "await") ? start + 2 : start + 1;
    const end = statementEnd(model, partner[open] + 1);
    return isName(tokens[end + 1], "else") ? statementEnd(model, end + 2) : end;
  }
  let index = start;
  while (index < tokens.length - 1 && !isPunct(tokens[index], ";") && !isPunct(tokens[index], "}")) index = lastPartner(model, index) + 1;
  return index;
}

function boundNames(model, start, path = []) {
  const { tokens, partner } = model;
  const first = tokens[start];
  if (isPunct(first, "...")) return boundNames(model, start + 1, [...path, REST]);
  if (isName(first)) return [{ name: first.value, path }];
  if (isPunct(first, "[")) return itemsOf(model, start).flatMap((item, position) => (item ? boundNames(model, item.start, [...path, position]) : []));
  if (!isPunct(first, "{")) return [];
  return itemsOf(model, start).flatMap(item => {
    const key = tokens[item.start];
    if (isPunct(key, "...")) return boundNames(model, item.start + 1, path);
    const keyEnd = isPunct(key, "[") ? partner[item.start] : item.start;
    const name = isPunct(key, "[") ? ANY : literalText(key) ?? key.value;
    return boundNames(model, isPunct(tokens[keyEnd + 1], ":") ? keyEnd + 2 : item.start, [...path, name]);
  });
}

function declarationsOf(model) {
  if (declarations.has(model)) return declarations.get(model);
  const { tokens, partner, enclosing, functions, classes } = model;
  const found = new Map();
  const add = (name, from, to, source) => {
    if (!found.has(name)) found.set(name, []);
    found.get(name).push({ name, from, to, ...source });
  };
  const blockOf = index => (enclosing[index] < 0 ? [0, tokens.length - 1] : [enclosing[index], partner[enclosing[index]]]);
  tokens.forEach((token, index) => {
    if (!isName(token) || !DECLARERS.has(token.value) || isMemberName(model, index)) return;
    const open = enclosing[index];
    const inLoop = open >= 0 && isPunct(tokens[open], "(") && (isName(tokens[open - 1], "for") || isName(tokens[open - 1], "await"));
    const [from, to] = inLoop ? [open, statementEnd(model, partner[open] + 1)] : blockOf(index);
    for (let start = index + 1; start < tokens.length;) {
      const after = lastPartner(model, start) + 1;
      let end = after - 1;
      let source = { kind: "unknown" };
      if (isPunct(tokens[after], "=")) {
        end = expressionEnd(tokens, partner, after + 1);
        source = { kind: "value", range: { start: after + 1, end } };
      } else if (inLoop && isName(tokens[after], "of")) {
        end = partner[open] - 1;
        source = { kind: "each", range: { start: after + 1, end } };
      }
      for (const { name, path } of boundNames(model, start)) add(name, from, to, { ...source, path });
      if (!isPunct(tokens[end + 1], ",")) break;
      start = end + 2;
    }
  });
  for (const fn of functions) {
    const parameters = isPunct(tokens[fn.paramsStart], "(") ? itemsOf(model, fn.paramsStart) : [{ start: fn.paramsStart }];
    parameters.forEach((item, position) => {
      for (const { name, path } of item ? boundNames(model, item.start) : []) add(name, fn.paramsStart, fn.bodyEnd, { kind: "parameter", fn, position, path });
    });
    if (fn.kind === "function" && fn.name) add(fn.name, ...blockOf(fn.nameIndex), { kind: "function", fn, path: [] });
  }
  for (const cls of classes) if (isName(tokens[cls.keywordIndex + 1], cls.name)) add(cls.name, ...blockOf(cls.keywordIndex), { kind: "class", cls, path: [] });
  declarations.set(model, found);
  return found;
}

export function bindingOf(model, index) {
  const around = (declarationsOf(model).get(model.tokens[index]?.value) ?? []).filter(({ from, to }) => from <= index && index <= to);
  return around.sort((left, right) => (left.to - left.from) - (right.to - right.from))[0] ?? null;
}

function functionAt(model, start) {
  if (!functionStarts.has(model)) {
    functionStarts.set(model, new Map(model.functions.map(fn => {
      let from = fn.paramsStart;
      if (fn.kind === "function") {
        from = (fn.nameIndex < 0 ? fn.paramsStart : fn.nameIndex) - 1;
        if (isPunct(model.tokens[from], "*")) from -= 1;
      }
      return [fn.isAsync && fn.kind !== "method" ? from - 1 : from, fn];
    })));
  }
  const fn = functionStarts.get(model).get(start);
  return fn && fn.kind !== "method" ? fn : null;
}

export function returnedBy(model, fn) {
  if (fn.expression) return [{ start: fn.bodyStart, end: fn.bodyEnd }];
  const ranges = [];
  for (let index = fn.bodyStart; index <= fn.bodyEnd; index += 1) {
    if (isName(model.tokens[index], "return") && !isMemberName(model, index) && model.functionOf(index) === fn) ranges.push({ start: index + 1, end: expressionEnd(model.tokens, model.partner, index + 1) });
  }
  return ranges;
}

export function callsOf(model, name) {
  const { tokens, partner } = model;
  const calls = [];
  tokens.forEach((token, index) => {
    if (!isName(token, name)) return;
    const open = isPunct(tokens[index + 1], "?.") ? index + 2 : index + 1;
    if (!isPunct(tokens[open], "(")) return;
    const defines = !isMemberName(model, index) && isPunct(tokens[partner[open] + 1], "{");
    if (!defines) calls.push({ index, open, end: partner[open], items: itemsOf(model, open) });
  });
  return calls;
}

export function readerOf(model, fn) {
  const { tokens } = model;
  const open = fn.paramsStart - (fn.isAsync ? 2 : 1);
  const name = isPunct(tokens[open - 1], "?.") ? open - 2 : open - 1;
  if (fn.kind !== "arrow" || !isPunct(tokens[open], "(") || !isName(tokens[name]) || !isMemberName(model, name) || !ELEMENT_READERS.has(tokens[name].value)) return null;
  return { start: chainStart(model, name - 2), end: name - 2 };
}

function propertiesOf(model, open) {
  const { tokens, partner } = model;
  return itemsOf(model, open).map(item => {
    const key = tokens[item.start];
    if (isPunct(key, "...")) return { spread: { start: item.start + 1, end: item.end } };
    const keyEnd = isPunct(key, "[") ? partner[item.start] : item.start;
    if (isPunct(tokens[keyEnd + 1], ":")) return { name: isPunct(key, "[") ? "" : literalText(key) ?? key.value, value: { start: keyEnd + 2, end: item.end }, index: item.start };
    if (item.start === item.end) return { name: key.value, value: item, index: item.start };
    let open = item.start;
    while (open < item.end && !isPunct(tokens[open], "(") && !isPunct(tokens[open], "[")) open += 1;
    const accessor = open - item.start === 2 && (isName(key, "get") || isName(key, "set"));
    return { name: isPunct(tokens[open], "(") ? literalText(tokens[open - 1]) ?? tokens[open - 1].value : "", value: null, role: accessor ? key.value : "", index: item.start };
  });
}

function partsOf(model, { start, end }, separators = ALTERNATIVES) {
  const { tokens } = model;
  const parts = [];
  let from = start;
  for (let index = start; index <= end; index = lastPartner(model, index) + 1) {
    if (tokens[index].type !== "punct" || !separators.has(tokens[index].value)) continue;
    parts.push({ start: from, end: index - 1 });
    from = index + 1;
  }
  return [...parts, { start: from, end }];
}

function traceCall(model, range, path, seen) {
  const { tokens, partner } = model;
  const open = partner[range.end];
  const [first] = itemsOf(model, open);
  const callee = isPunct(tokens[open - 1], "?.") ? open - 2 : open - 1;
  const name = tokens[callee]?.value;
  if (name === "require" && callee === range.start) return first ? [{ kind: "import", specifier: literalText(tokens[first.start]), path, index: callee }] : [];
  if (name === "freeze" || (name === "Set" && isName(tokens[range.start], "new"))) return first ? trace(model, first, path, seen) : [];
  if (isName(tokens[callee - 2], "Object")) {
    if (KEY_READERS.has(name) && path[0] === EACH) return trace(model, first, [KEYS], seen);
    if (name === "entries" && path[0] === EACH && path[1] === 0) return trace(model, first, [KEYS], seen);
    if (name === "getOwnPropertyDescriptors") return trace(model, first, path, seen);
    if (name === "values" && path[0] === EACH) return trace(model, first, [ANY, ...path.slice(1)], seen);
    return name === "entries" && path[0] === EACH && path[1] === 1 ? trace(model, first, [ANY, ...path.slice(2)], seen) : [];
  }
  if (isMemberName(model, callee)) {
    const receiver = { start: range.start, end: callee - 2 };
    if (SAME_ELEMENTS.has(name)) return trace(model, receiver, path, seen);
    if (name === "split" && path[0] === EACH && path.length === 1 && first) {
      const separator = literalText(tokens[first.start]);
      return trace(model, receiver, [], seen).flatMap(leaf => (leaf.kind === "text" ? leaf.text.split(separator).map(text => ({ ...leaf, text })) : []));
    }
    if (name === "find") return trace(model, receiver, [EACH, ...path], seen);
    const made = first && name === "map" && path[0] === EACH ? functionAt(model, first.start) : null;
    return made ? returnedBy(model, made).flatMap(result => trace(model, result, path.slice(1), seen)) : [];
  }
  return callee === range.start ? trace(model, { start: callee, end: callee }, [CALL, ...path], seen) : [];
}

function traceFunction(model, fn, path, seen) {
  if (path[0] === CALL) return returnedBy(model, fn).flatMap(result => trace(model, result, path.slice(1), seen));
  return path.length ? [] : [{ kind: "function", fn, path }];
}

function traceName(model, index, path, seen) {
  const binding = bindingOf(model, index);
  if (!binding || binding.kind === "unknown" || seen.has(binding)) return [];
  const inside = new Set(seen).add(binding);
  const full = [...binding.path, ...path];
  if (binding.kind === "value") return trace(model, binding.range, full, inside);
  if (binding.kind === "each") return trace(model, binding.range, [EACH, ...full], inside);
  if (binding.kind === "function") return traceFunction(model, binding.fn, path, inside);
  if (binding.kind === "class") return [{ kind: "class", cls: binding.cls, path }];
  const reader = binding.position === 0 ? readerOf(model, binding.fn) : null;
  if (reader) return trace(model, reader, [EACH, ...full], inside);
  const rest = full[0] === REST && Number.isInteger(full[1]);
  return [{ kind: "parameter", fn: binding.fn, position: binding.position + (rest ? full[1] : 0), path: rest ? full.slice(2) : full, index }];
}

export function trace(model, range, path = [], seen = new Set()) {
  const { tokens, partner } = model;
  const { start, end } = range;
  if (start > end) return [];
  const fn = functionAt(model, start);
  if (fn && fn.bodyEnd === end) return traceFunction(model, fn, path, seen);
  const parts = partsOf(model, range);
  if (parts.length > 1) return parts.flatMap(part => trace(model, part, path, seen));
  const summands = path.length ? [] : partsOf(model, range, JOINERS);
  if (summands.length > 1) {
    return summands.map(part => trace(model, part, [], seen).filter(({ kind }) => kind === "text"))
      .reduce((joined, texts) => joined.flatMap(before => texts.map(after => ({ ...before, text: before.text + after.text }))));
  }
  const first = tokens[start];
  const last = tokens[end];
  const whole = lastPartner(model, start) === end;
  if (start === end) {
    if (isName(first)) return traceName(model, start, path, seen);
    const text = path.length ? null : literalText(first);
    return text === null ? [] : [{ kind: "text", text, index: start }];
  }
  if (whole && isPunct(first, "(")) return trace(model, { start: start + 1, end: end - 1 }, path, seen);
  if (whole && first.type === "template" && partner[start] === end && !path.length) {
    const [before, after] = [first.value.slice(1, -2), last.value.slice(1, -1)];
    return trace(model, { start: start + 1, end: end - 1 }, [], seen).flatMap(leaf => (leaf.kind === "text" ? [{ ...leaf, text: `${before}${leaf.text}${after}` }] : []));
  }
  if (whole && isPunct(first, "[")) {
    const items = itemsOf(model, start);
    const chosen = path[0] === EACH || path[0] === ANY ? items : [items[path[0]]];
    return chosen.filter(Boolean).flatMap(item => (isPunct(tokens[item.start], "...")
      ? trace(model, { start: item.start + 1, end: item.end }, path, seen)
      : trace(model, item, path.slice(1), seen)));
  }
  if (whole && isPunct(first, "{")) {
    return propertiesOf(model, start).flatMap(({ name, value, spread, role = "", index }) => {
      if (spread) return trace(model, spread, path, seen);
      if (path[0] === KEYS) return name ? [{ kind: "text", text: name, role, index }] : [];
      return value && (path[0] === ANY || path[0] === name) ? trace(model, value, path.slice(1), seen) : [];
    });
  }
  if (isPunct(last, ")")) return traceCall(model, range, path, seen);
  if (isPunct(last, "]")) {
    const open = partner[end];
    const key = open + 2 === end ? literalText(tokens[open + 1]) : null;
    return trace(model, { start, end: isPunct(tokens[open - 1], "?.") ? open - 2 : open - 1 }, [key ?? ANY, ...path], seen);
  }
  return isName(last) && isMemberName(model, end) && chainStart(model, end) === start ? trace(model, { start, end: end - 2 }, [last.value, ...path], seen) : [];
}

function exportsOf(model) {
  const { tokens, partner } = model;
  return tokens.flatMap((token, index) => {
    if (!isName(token, "module") || !isPunct(tokens[index + 1], ".") || !isName(tokens[index + 2], "exports")) return [];
    const named = isPunct(tokens[index + 3], ".") && isName(tokens[index + 4]) && isPunct(tokens[index + 5], "=");
    const equals = named ? index + 5 : index + 3;
    if (!isPunct(tokens[equals], "=")) return [];
    return [{ name: named ? tokens[index + 4].value : "", range: { start: equals + 1, end: expressionEnd(tokens, partner, equals + 1) } }];
  });
}

export function traceAcross(tree, model, range, path = [], visited = new Set()) {
  return trace(model, range, path).flatMap(leaf => {
    if (leaf.kind !== "import") return [{ ...leaf, model }];
    const target = tree.modelOf(tree.resolve(model.rel, leaf.specifier ?? ""));
    const step = `${target?.rel}:${leaf.path.map(String).join(".")}`;
    if (!target || visited.has(step)) return [];
    const inside = new Set(visited).add(step);
    return exportsOf(target).flatMap(({ name, range: value }) => {
      if (!name) return traceAcross(tree, target, value, leaf.path, inside);
      return name === leaf.path[0] ? traceAcross(tree, target, value, leaf.path.slice(1), inside) : [];
    });
  });
}
