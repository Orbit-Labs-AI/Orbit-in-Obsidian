const NAME = /^(?:--|-?(?:[_a-zA-Z\u0080-\uffff]|\\[0-9a-fA-F]{1,6}\s?|\\[^\n0-9a-fA-F]))(?:[-\w\u0080-\uffff]|\\[0-9a-fA-F]{1,6}\s?|\\[^\n0-9a-fA-F])*/;
const HASH = /^#((?:[-\w\u0080-\uffff]|\\[0-9a-fA-F]{1,6}\s?|\\[^\n0-9a-fA-F])+)/;
const NTH = /^\s*(?:(odd|even)|([+-]?\d*)n(?:\s*([+-])\s*(\d+))?|([+-]?\d+))\s*$/i;
const FORM_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "OPTION", "OPTGROUP", "FIELDSET"]);
const cache = new Map();

export class SelectorError extends Error {}

const unescaped = text => text.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|(.))/gs, (_, code, char) => (code ? String.fromCodePoint(Number.parseInt(code, 16)) : char));
const bad = selector => new SelectorError("'" + selector + "' is not a valid selector.");

function closing(text, from, open, close) {
  let depth = 0;
  let quote = "";
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (quote) quote = char === quote ? "" : quote;
    else if (char === "\"" || char === "'") quote = char;
    else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitList(text, whole) {
  const parts = [];
  let start = 0;
  let quote = "";
  let depth = 0;
  for (let index = 0; index <= text.length; index += 1) {
    const char = text[index];
    if (index < text.length) {
      if (char === "\\") { index += 1; continue; }
      if (quote) { quote = char === quote ? "" : quote; continue; }
      if (char === "\"" || char === "'") { quote = char; continue; }
      if ("([".includes(char)) depth += 1;
      if (")]".includes(char)) depth -= 1;
      if (char !== "," || depth) continue;
    }
    const part = text.slice(start, index).trim();
    if (!part) throw bad(whole);
    parts.push(part);
    start = index + 1;
  }
  return parts;
}

const elementIndex = (element, sameTag, fromEnd) => {
  const step = fromEnd ? "nextElementSibling" : "previousElementSibling";
  let position = 1;
  for (let at = element[step]; at; at = at[step]) if (!sameTag || at.localName === element.localName) position += 1;
  return position;
};

function nthTest(text, sameTag, fromEnd, whole) {
  const parts = NTH.exec(text);
  if (!parts) throw bad(whole);
  const [, word, step, sign, offset, only] = parts;
  const a = word ? 2 : only !== undefined ? 0 : step === "" || step === "+" ? 1 : step === "-" ? -1 : Number(step);
  const b = word ? Number(word.toLowerCase() === "odd") : only !== undefined ? Number(only) : offset ? Number(sign + offset) : 0;
  return element => {
    const distance = elementIndex(element, sameTag, fromEnd) - b;
    return a === 0 ? distance === 0 : distance % a === 0 && distance / a >= 0;
  };
}

const isDisabled = element => FORM_TAGS.has(element.tagName) && (element.hasAttribute("disabled") || Boolean(element.closest("fieldset[disabled]")));
const SIMPLE = {
  "first-child": element => !element.previousElementSibling,
  "last-child": element => !element.nextElementSibling,
  "only-child": element => !element.previousElementSibling && !element.nextElementSibling,
  "first-of-type": element => elementIndex(element, true, false) === 1,
  "last-of-type": element => elementIndex(element, true, true) === 1,
  "only-of-type": element => elementIndex(element, true, false) === 1 && elementIndex(element, true, true) === 1,
  empty: element => [...element.childNodes].every(node => node.nodeType === 8 || (node.nodeType === 3 && node.data === "")),
  root: element => element === element.ownerDocument.documentElement,
  checked: element => element.checked === true || (element.tagName === "OPTION" && element.selected),
  disabled: isDisabled,
  enabled: element => FORM_TAGS.has(element.tagName) && !isDisabled(element),
  indeterminate: element => element.indeterminate === true,
  "read-only": element => !("readOnly" in element) || element.readOnly,
  "placeholder-shown": element => Boolean(element.placeholder) && element.value === "",
  focus: element => element.ownerDocument.activeElement === element && element !== element.ownerDocument.body,
  "focus-visible": element => element.ownerDocument.activeElement === element && element !== element.ownerDocument.body,
  "focus-within": element => element.ownerDocument.activeElement !== element.ownerDocument.body && element.contains(element.ownerDocument.activeElement),
  hover: element => element.ownerDocument.defaultView?.document === element.ownerDocument && element.contains(element.ownerDocument.hoveredElement ?? null),
  active: () => false,
  link: element => element.tagName === "A" && element.hasAttribute("href"),
  "any-link": element => element.tagName === "A" && element.hasAttribute("href"),
  open: element => element.hasAttribute("open"),
};
const STEADY = new Set(["root", "disabled", "enabled", "active", "link", "any-link", "open"]);
const NESTED = new Set(["not", "is", "where", "has", "matches"]);

function attributeTest(text, whole) {
  const parts = /^\s*([-\w:\u0080-\uffff]+)\s*(?:([~|^$*]?=)\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([-\w\u0080-\uffff\\]+))\s*([iIsS])?)?\s*$/s.exec(text);
  if (!parts) throw bad(whole);
  const [, name, operator, double, single, bare, flag] = parts;
  if (!operator) return element => element.hasAttribute(name);
  const fold = flag?.toLowerCase() === "i" ? value => value.toLowerCase() : value => value;
  const wanted = fold(unescaped(double ?? single ?? bare));
  const compare = {
    "=": value => value === wanted,
    "~=": value => wanted !== "" && !/\s/.test(wanted) && value.split(/\s+/).includes(wanted),
    "|=": value => value === wanted || value.startsWith(wanted + "-"),
    "^=": value => wanted !== "" && value.startsWith(wanted),
    "$=": value => wanted !== "" && value.endsWith(wanted),
    "*=": value => wanted !== "" && value.includes(wanted),
  }[operator];
  return element => element.hasAttribute(name) && compare(fold(element.getAttribute(name)));
}

const isBeside = combinator => combinator === "+" || combinator === "~";
export const isLive = groups => groups.some(steps => steps.some(({ combinator, tests, steady }) => isBeside(combinator) || steady.length < tests.length));

function parseCompound(text, whole) {
  const tests = [];
  const steady = [];
  const add = (test, live = false) => {
    tests.push(test);
    if (!live) steady.push(test);
  };
  let rest = text;
  const tag = rest[0] === "*" ? "*" : NAME.exec(rest)?.[0];
  if (tag) {
    rest = rest.slice(tag.length);
    const wanted = unescaped(tag);
    if (tag !== "*") add(element => element.localName === (element.isHtml ? wanted.toLowerCase() : wanted));
  }
  while (rest) {
    if (rest[0] === "#") {
      const found = HASH.exec(rest);
      if (!found || /^\d|^-\d/.test(found[1])) throw bad(whole);
      const id = unescaped(found[1]);
      add(element => element.getAttribute("id") === id);
      rest = rest.slice(found[0].length);
    } else if (rest[0] === ".") {
      const found = NAME.exec(rest.slice(1));
      if (!found) throw bad(whole);
      const name = unescaped(found[0]);
      add(element => element.classList.contains(name));
      rest = rest.slice(found[0].length + 1);
    } else if (rest[0] === "[") {
      const end = closing(rest, 0, "[", "]");
      if (end < 0) throw bad(whole);
      const inner = rest.slice(1, end);
      add(attributeTest(inner, whole), /^\s*style\b/i.test(inner));
      rest = rest.slice(end + 1);
    } else if (rest[0] === ":") {
      const found = /^:([-\w]+)(\()?/.exec(rest);
      if (!found) throw rest.startsWith("::") ? new Error("The kit's DOM has no pseudo-elements: " + whole) : bad(whole);
      const name = found[1].toLowerCase();
      if (!found[2]) {
        if (name === "scope") add((element, scope) => element === scope, true);
        else if (Object.hasOwn(SIMPLE, name)) add(SIMPLE[name], !STEADY.has(name));
        else throw bad(whole);
        rest = rest.slice(found[0].length);
        continue;
      }
      const end = closing(rest, found[0].length - 1, "(", ")");
      if (end < 0) throw bad(whole);
      const inner = rest.slice(found[0].length, end);
      const nth = /^nth-(last-)?(child|of-type)$/.exec(name);
      if (nth) add(nthTest(inner, nth[2] === "of-type", Boolean(nth[1]), whole), true);
      else if (!NESTED.has(name)) throw bad(whole);
      else if (name === "has") {
        const relative = splitList(inner, whole).map(part => (/^[>+~]/.test(part) ? ":scope " + part : ":scope " + part)).map(part => parseComplex(part, whole));
        add(element => relative.some(steps => candidatesFor(element, steps).some(node => matchesSteps(node, steps, element))), true);
      } else {
        const groups = splitList(inner, whole).map(part => parseComplex(part, whole));
        const wanted = name !== "not";
        add((element, scope) => groups.some(steps => matchesSteps(element, steps, scope)) === wanted, isLive(groups));
      }
      rest = rest.slice(end + 1);
    } else throw bad(whole);
  }
  if (!tag && !tests.length) throw bad(whole);
  return { tests, steady };
}

const candidatesFor = (element, steps) => (steps.some(step => step.combinator === "+" || step.combinator === "~") ? [...(element.parentNode?.querySelectorAll("*") ?? [])] : [...element.querySelectorAll("*")]);

function parseComplex(text, whole) {
  const steps = [];
  let combinator = null;
  let index = 0;
  while (index < text.length) {
    const gap = /^\s*([>+~])?\s*/.exec(text.slice(index));
    index += gap[0].length;
    if (steps.length) {
      if (!gap[0]) throw bad(whole);
      combinator = gap[1] ?? " ";
    } else if (gap[1]) throw bad(whole);
    if (index >= text.length) {
      if (gap[1]) throw bad(whole);
      break;
    }
    let end = index;
    for (; end < text.length; end += 1) {
      const char = text[end];
      if (char === "\\") {
        const code = /^\\[0-9a-fA-F]{1,6}\s?/.exec(text.slice(end));
        end += code ? code[0].length - 1 : 1;
      } else if (char === "[" || char === "(") {
        const close = closing(text, end, char, char === "[" ? "]" : ")");
        if (close < 0) throw bad(whole);
        end = close;
      } else if (/[\s>+~]/.test(char)) break;
    }
    steps.push({ combinator, ...parseCompound(text.slice(index, end), whole) });
    index = end;
  }
  if (!steps.length) throw bad(whole);
  return steps;
}

export function parseSelector(selector) {
  const text = String(selector);
  let groups = cache.get(text);
  if (!groups) {
    groups = splitList(text, text).map(part => parseComplex(part, text));
    cache.set(text, groups);
  }
  return groups;
}

function matchesSteps(element, steps, scope, last = steps.length - 1) {
  const { tests, combinator } = steps[last];
  if (!tests.every(test => test(element, scope))) return false;
  if (last === 0) return true;
  if (combinator === ">") return Boolean(element.parentElement) && matchesSteps(element.parentElement, steps, scope, last - 1);
  if (combinator === "+") return Boolean(element.previousElementSibling) && matchesSteps(element.previousElementSibling, steps, scope, last - 1);
  const step = combinator === "~" ? "previousElementSibling" : "parentElement";
  for (let at = element[step]; at; at = at[step]) if (matchesSteps(at, steps, scope, last - 1)) return true;
  return false;
}

export const matchesSelector = (element, groups, scope = element) => groups.some(steps => matchesSteps(element, steps, scope));

function mayMatchSteps(element, steps, last = steps.length - 1) {
  const { steady, combinator } = steps[last];
  if (!steady.every(test => test(element, element))) return false;
  if (last === 0 || isBeside(combinator)) return true;
  for (let at = element.parentElement; at; at = combinator === ">" ? null : at.parentElement) if (mayMatchSteps(at, steps, last - 1)) return true;
  return false;
}

export const mayMatchSelector = (element, groups) => groups.some(steps => mayMatchSteps(element, steps));

export function escapeSelector(value) {
  const text = String(value);
  return [...text].map((char, index) => {
    const code = char.codePointAt(0);
    if (code === 0) return "\ufffd";
    const hex = "\\" + code.toString(16) + " ";
    if (code < 0x20 || code === 0x7f) return hex;
    if (/\d/.test(char) && (index === 0 || (index === 1 && text[0] === "-"))) return hex;
    if (char === "-" && text.length === 1) return "\\-";
    return code >= 0x80 || /[-\w]/.test(char) ? char : "\\" + char;
  }).join("");
}
