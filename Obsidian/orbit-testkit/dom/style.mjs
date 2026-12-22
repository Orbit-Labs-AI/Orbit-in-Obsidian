import { readFileSync } from "node:fs";
import path from "node:path";

const NAMES = new Set(JSON.parse(readFileSync(path.join(import.meta.dirname, "style-names.json"), "utf8")));
const GLOBAL_WORDS = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);
const UNITS = "px|em|rem|ex|ch|lh|rlh|vw|vh|vmin|vmax|dvh|dvw|svh|lvh|cqw|cqh|cqi|cqb|pt|pc|cm|mm|in|q|fr|%";
const LENGTH = new RegExp("^[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?(?:" + UNITS + ")$", "i");
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const FUNCTION = /^-?[a-z][\w-]*\(.*\)$/is;
const LENGTH_WORDS = new Set(["auto", "none", "normal", "min-content", "max-content", "fit-content", "stretch", "thin", "medium", "thick", "content", "smaller", "larger", "small", "large", "x-small", "x-large", "xx-small", "xx-large"]);
const SIDES = ["top", "right", "bottom", "left"];
const LENGTHS = new Set([
  "width", "height", "min-width", "min-height", "max-width", "max-height", "inline-size", "block-size", "row-gap", "column-gap", "font-size", "letter-spacing", "word-spacing", "text-indent", "flex-basis", "outline-width", "outline-offset", "column-width",
  ...SIDES, ...SIDES.flatMap(side => ["margin-" + side, "padding-" + side, "border-" + side + "-width", "scroll-margin-" + side]), "margin-inline-start", "margin-inline-end", "padding-inline-start", "padding-inline-end",
]);
const NUMBERS = new Set(["opacity", "z-index", "order", "flex-grow", "flex-shrink", "-webkit-line-clamp", "orphans", "widows", "zoom"]);
const WHOLE = new Set(["z-index", "order", "-webkit-line-clamp"]);
const WORDS = {
  display: "block inline inline-block flex inline-flex grid inline-grid none contents list-item flow-root table inline-table table-row table-cell table-row-group table-header-group -webkit-box",
  position: "static relative absolute fixed sticky",
  visibility: "visible hidden collapse",
  "overflow-x": "visible hidden clip scroll auto",
  "overflow-y": "visible hidden clip scroll auto",
  "pointer-events": "auto none all fill stroke painted visible visiblepainted visiblefill visiblestroke",
  "box-sizing": "border-box content-box",
  "flex-direction": "row row-reverse column column-reverse",
  "flex-wrap": "nowrap wrap wrap-reverse",
  float: "none left right inline-start inline-end",
  clear: "none left right both inline-start inline-end",
  "user-select": "auto text none all contain",
  "white-space": "normal nowrap pre pre-wrap pre-line break-spaces",
  "text-align": "left right center justify start end match-parent",
};
for (const [name, words] of Object.entries(WORDS)) WORDS[name] = new Set(words.split(" "));
const FOUR_SIDES = { margin: side => "margin-" + side, padding: side => "padding-" + side, inset: side => side, "border-width": side => "border-" + side + "-width" };
const PAIRS = { overflow: ["overflow-x", "overflow-y"], gap: ["row-gap", "column-gap"] };
const PREFIXED = { cssFloat: "float", webkitLineClamp: "-webkit-line-clamp", webkitBoxOrient: "-webkit-box-orient", webkitUserSelect: "user-select", webkitAppRegion: "-webkit-app-region", webkitMaskImage: "-webkit-mask-image", webkitFontSmoothing: "-webkit-font-smoothing" };

const kebabs = new Map();
export function kebab(name) {
  let found = kebabs.get(name);
  if (found === undefined) kebabs.set(name, found = name.startsWith("--") || name.includes("-") ? name : Object.hasOwn(PREFIXED, name) ? PREFIXED[name] : name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase()));
  return found;
}
const camel = name => Object.keys(PREFIXED).find(key => PREFIXED[key] === name) ?? name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
export const isStyleName = name => NAMES.has(camel(kebab(name)));

const trimmedNumber = text => text.replace(/^([+-]?)\./, "$10.").replace(/(\.\d*?)0+(?=\D|$)/, "$1").replace(/\.(?=\D|$)/, "");
const words = text => {
  const found = [];
  let depth = 0;
  let word = "";
  for (const char of text + " ") {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (word) found.push(word);
      word = "";
    } else word += char;
  }
  return found;
};

function lengthOf(text) {
  if (NUMBER.test(text)) return Number(text) === 0 ? "0px" : null;
  if (LENGTH.test(text)) return trimmedNumber(text);
  if (FUNCTION.test(text)) return sumOf(text) ?? text;
  return LENGTH_WORDS.has(text.toLowerCase()) ? text.toLowerCase() : null;
}

function sumOf(text) {
  const parts = /^calc\(\s*(-?[\d.]+)px\s*([+-])\s*([\d.]+)px\s*\)$/.exec(text);
  return parts ? "calc(" + (Number(parts[1]) + Number(parts[2] + parts[3])) + "px)" : null;
}

export function acceptedValue(name, value) {
  const text = String(value).trim().replace(/\s+/g, " ");
  if (name.startsWith("--")) return text;
  const lower = text.toLowerCase();
  if (!text || /!/.test(text) || /[;{}]/.test(text)) return null;
  if (GLOBAL_WORDS.has(lower)) return lower;
  if (/\bvar\(/.test(text)) return text;
  if (LENGTHS.has(name)) return lengthOf(text);
  if (NUMBERS.has(name)) {
    if (NUMBER.test(text)) return WHOLE.has(name) && !Number.isInteger(Number(text)) ? null : trimmedNumber(text);
    return ["auto", "none"].includes(lower) || FUNCTION.test(text) ? lower : null;
  }
  if (name === "line-height") return NUMBER.test(text) ? trimmedNumber(text) : lengthOf(text);
  if (Object.hasOwn(WORDS, name)) return WORDS[name].has(lower) ? lower : null;
  return text;
}

export function expandedDeclaration(name, value) {
  if (Object.hasOwn(FOUR_SIDES, name)) {
    const parts = words(String(value).trim());
    if (!parts.length || parts.length > 4) return null;
    const [top, right = top, bottom = top, left = right] = parts;
    const values = [top, right, bottom, left].map((part, index) => [FOUR_SIDES[name](SIDES[index]), acceptedValue(FOUR_SIDES[name](SIDES[index]), part)]);
    return values.some(([, part]) => part === null) ? null : values;
  }
  if (Object.hasOwn(PAIRS, name)) {
    const parts = words(String(value).trim());
    const values = PAIRS[name].map((longhand, index) => [longhand, acceptedValue(longhand, parts[index] ?? parts[0] ?? "")]);
    return parts.length > 2 || values.some(([, part]) => part === null) ? null : values;
  }
  const accepted = acceptedValue(name, value);
  return accepted === null ? null : [[name, accepted]];
}

export function parseDeclarations(text) {
  const found = [];
  let start = 0;
  let depth = 0;
  let quote = "";
  const source = String(text ?? "").replace(/\/\*[\s\S]*?\*\//g, "") + ";";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quote) quote = char === quote && source[index - 1] !== "\\" ? "" : quote;
    else if (char === "\"" || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === ";" && depth === 0) {
      const declaration = source.slice(start, index);
      start = index + 1;
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const name = declaration.slice(0, colon).trim();
      const important = /\s*!\s*important\s*$/i;
      const value = declaration.slice(colon + 1);
      const lower = name.startsWith("--") ? name : name.toLowerCase();
      for (const [longhand, accepted] of expandedDeclaration(lower, value.replace(important, "")) ?? []) found.push({ name: longhand, value: accepted, important: important.test(value) });
    }
  }
  return found;
}

const longhandsOf = name => (Object.hasOwn(FOUR_SIDES, name) ? SIDES.map(FOUR_SIDES[name]) : Object.hasOwn(PAIRS, name) ? PAIRS[name] : [name]);

export function createStyle(written) {
  const values = new Map();
  const text = () => [...values].map(([name, { value, important }]) => name + ": " + value + (important ? " !important" : "") + ";").join(" ");
  const set = (name, value, important = false) => {
    const wanted = kebab(name);
    if (value === null || value === "") return remove(wanted);
    const pairs = expandedDeclaration(wanted, value);
    if (!pairs) return undefined;
    for (const [longhand, accepted] of pairs) values.set(longhand, { value: accepted, important });
    written(text());
    return undefined;
  };
  const get = name => {
    const parts = longhandsOf(kebab(name)).map(longhand => values.get(longhand)?.value);
    if (parts.includes(undefined)) return "";
    return new Set(parts).size === 1 ? parts[0] : parts.join(" ");
  };
  const remove = name => {
    const before = get(name);
    let changed = false;
    for (const longhand of longhandsOf(kebab(name))) changed = values.delete(longhand) || changed;
    if (changed) written(text());
    return before;
  };
  const read = source => {
    values.clear();
    for (const { name, value, important } of parseDeclarations(source)) values.set(name, { value, important });
  };
  const methods = {
    setProperty: (name, value, priority = "") => {
      if (priority !== "" && String(priority).toLowerCase() !== "important") return;
      set(name.startsWith("--") ? name : name.toLowerCase(), value === undefined ? "undefined" : value, priority !== "");
    },
    getPropertyValue: name => get(String(name)),
    getPropertyPriority: name => (values.get(kebab(String(name)))?.important ? "important" : ""),
    removeProperty: name => remove(String(name)),
    item: index => [...values.keys()][index] ?? "",
  };
  const style = new Proxy(methods, {
    get(target, name) {
      if (typeof name === "symbol") return name === Symbol.iterator ? () => values.keys() : undefined;
      if (Object.hasOwn(methods, name)) return methods[name];
      if (name === "cssText") return text();
      if (name === "length") return values.size;
      if (/^\d+$/.test(name)) return [...values.keys()][Number(name)];
      return isStyleName(name) ? get(name) : undefined;
    },
    set(target, name, value) {
      if (name === "cssText") {
        read(value);
        written(text());
      } else if (isStyleName(String(name))) set(String(name), value);
      else throw new Error("CSS has no property " + String(name) + ", so a browser would ignore it");
      return true;
    },
    has: (target, name) => Object.hasOwn(methods, name) || name === "cssText" || isStyleName(String(name)),
    ownKeys: () => [...values.keys()],
    getOwnPropertyDescriptor: (target, name) => (values.has(name) ? { value: values.get(name).value, enumerable: true, configurable: true } : undefined),
  });
  return { style, read, text, values };
}
