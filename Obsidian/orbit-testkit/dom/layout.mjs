import { inside } from "./nodes.mjs";
import { SelectorError, isLive, matchesSelector, mayMatchSelector, parseSelector } from "./selectors.mjs";
import { acceptedValue, expandedDeclaration, kebab, parseDeclarations } from "./style.mjs";

export const TEXT_SIZE = Object.freeze({ width: 8, height: 20 });
const TEXT = 3;
const ELEMENT = 1;
const DISPLAYS = {
  block: "address article aside blockquote body center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend main menu nav ol optgroup option p pre search section summary ul",
  "list-item": "li",
  none: "area base datalist head link meta noscript param rp script style template title",
  "inline-block": "button input meter progress select textarea",
  table: "table", "table-row": "tr", "table-cell": "td th", "table-row-group": "tbody", "table-header-group": "thead", "table-footer-group": "tfoot",
};
const DEFAULT_DISPLAY = new Map(Object.entries(DISPLAYS).flatMap(([display, tags]) => tags.split(" ").map(tag => [tag, display])));
const INHERITED = new Set(["color", "visibility", "pointer-events", "font-size", "font-family", "font-weight", "font-style", "line-height", "letter-spacing", "cursor", "direction", "text-align", "white-space", "text-transform", "word-break", "user-select", "list-style-type"]);
const INITIAL = { position: "static", opacity: "1", visibility: "visible", "pointer-events": "auto", overflow: "visible", "overflow-x": "visible", "overflow-y": "visible", "z-index": "auto", width: "auto", height: "auto", top: "auto", left: "auto", right: "auto", bottom: "auto", "flex-direction": "row", "flex-grow": "0", "flex-shrink": "1", "flex-wrap": "nowrap", order: "0", "box-sizing": "border-box", color: "rgb(0, 0, 0)", "background-color": "rgba(0, 0, 0, 0)", "font-size": "16px", "font-weight": "400", "line-height": "normal", "text-align": "start", "white-space": "normal", cursor: "auto", float: "none", transform: "none", direction: "ltr", "animation-name": "none", "transition-duration": "0s", "animation-duration": "0s", content: "normal" };
const ZERO = /^(?:margin|padding|border)-(?:top|right|bottom|left)(?:-width)?$/;
const COLORS = { black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], gray: [128, 128, 128], grey: [128, 128, 128], orange: [255, 165, 0], purple: [128, 0, 128] };
const NOTHING = Object.freeze({ width: 0, height: 0, clientWidth: 0, clientHeight: 0, clientLeft: 0, clientTop: 0, scrollWidth: 0, scrollHeight: 0 });
const SCROLLS = new Set(["auto", "scroll", "hidden"]);
const MOST_LINEAGES = 20_000;
const NAMED_BY_PSEUDO_CLASSES = ["disabled", "href", "open"];
const MOST_SHEETS = 8;
const parsedSheets = new Map();
const compiledSheets = new Map();
const numbers = new Map();
const numberOf = text => numbers.get(text) ?? numbers.set(text, numbers.size).get(text);
const parsedLengths = new Map();

const rect = (x, y, width, height) => ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON() { return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height }; } });

function colorOf(value) {
  const lower = value.toLowerCase();
  if (Object.hasOwn(COLORS, lower)) return "rgb(" + COLORS[lower].join(", ") + ")";
  if (lower === "transparent") return "rgba(0, 0, 0, 0)";
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(lower)?.[1];
  if (!hex) return value;
  const full = hex.length === 3 ? [...hex].map(digit => digit + digit).join("") : hex;
  return "rgb(" + [0, 2, 4].map(at => Number.parseInt(full.slice(at, at + 2), 16)).join(", ") + ")";
}

const specificityOf = selector => {
  const bare = selector.replace(/:where\([^()]*\)/g, "").replace(/:(?:not|is|has)\(/g, " ").replace(/\[[^\]]*\]/g, ".a");
  return (bare.match(/#[\w-]+/g)?.length ?? 0) * 10_000 + (bare.match(/\.[\w-]+|:(?!:)[\w-]+/g)?.length ?? 0) * 100 + (bare.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g)?.length ?? 0);
};

function splitSelectors(text) {
  const parts = [];
  let depth = 0;
  let part = "";
  for (const char of text) {
    if ("([".includes(char)) depth += 1;
    if (")]".includes(char)) depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(part.trim());
      part = "";
    } else part += char;
  }
  return [...parts, part.trim()].filter(Boolean);
}

const keyOf = selector => {
  const last = selector.replace(/\([^()]*\)/g, "").split(/[\s>+~]+/).at(-1);
  return /[.#][\w-]+/.exec(last)?.[0] ?? /^[a-zA-Z][\w-]*/.exec(last)?.[0].toLowerCase() ?? "*";
};

function ruleOf(selector, declarations, media) {
  try {
    const groups = parseSelector(selector);
    return { key: keyOf(selector), groups, attributes: [...selector.matchAll(/\[\s*([-\w:]+)/g)].map(([, name]) => name.toLowerCase()), live: media.length > 0 || isLive(groups), weight: specificityOf(selector), declarations, media };
  } catch (error) {
    if (error instanceof SelectorError || /pseudo-element/.test(error.message)) return null;
    throw error;
  }
}

const nestedIn = (parents, selectors) => (parents ? parents.flatMap(parent => selectors.map(selector => (selector.includes("&") ? selector.replace(/^&/, () => parent).replace(/&/g, () => ":is(" + parent + ")") : parent + " " + selector))) : selectors);

export function parseSheet(text) {
  const known = parsedSheets.get(text);
  if (known) return known;
  const rules = [];
  const source = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const read = (from, to, media, parents = null) => {
    let start = from;
    let own = "";
    const addOwn = () => {
      const declarations = parents ? parseDeclarations(own) : [];
      own = "";
      if (declarations.length) rules.push(...parents.map(selector => ruleOf(selector, declarations, media)).filter(Boolean));
    };
    for (let index = from; index < to; index += 1) {
      if (source[index] === ";") {
        own += source.slice(start, index + 1);
        start = index + 1;
        continue;
      }
      if (source[index] !== "{") continue;
      let depth = 1;
      let end = index + 1;
      for (; end < to && depth; end += 1) depth += source[end] === "{" ? 1 : source[end] === "}" ? -1 : 0;
      const head = source.slice(start, index).trim();
      addOwn();
      if (/^@media\b/i.test(head)) read(index + 1, end - 1, [...media, head.slice(6).trim()], parents);
      else if (/^@(?:layer|supports|scope)\b/i.test(head)) read(index + 1, end - 1, media, parents);
      else if (!head.startsWith("@")) read(index + 1, end - 1, media, nestedIn(parents, splitSelectors(head)));
      index = end - 1;
      start = end;
    }
    own += source.slice(start, to);
    addOwn();
  };
  read(0, source.length, []);
  parsedSheets.set(text, rules);
  return rules;
}

const LENGTH = /^(-?[\d.]+)(px|%|em|rem|vh|vw)?$/;
const TERM = /([+-]?)\s*(-?[\d.]+(?:px|%|em|rem|vh|vw))(?:\s*\*\s*(-?[\d.]+))?/g;

function lengthOf(value) {
  const plain = LENGTH.exec(value);
  if (plain) return { number: Number(plain[1]), unit: plain[2] };
  const inner = /^calc\((.*)\)$/s.exec(value)?.[1];
  const terms = inner ? [...inner.matchAll(TERM)] : [];
  if (!terms.length || inner.replace(TERM, "").trim() !== "") return null;
  return { terms: terms.map(([, sign, part, times]) => ({ value: part, times: (sign === "-" ? -1 : 1) * Number(times ?? 1) })) };
}

function signatureOf(own, sheet) {
  if (own.signature === undefined || own.signedFor !== sheet) {
    own.signedFor = sheet;
    own.signature = own.namespace + "\n" + own.name;
    for (const [name, value] of own.attributes) if (sheet.attributes.has(name)) own.signature += "\n" + name + "=" + value.length + ":" + value;
  }
  return own.signature;
}

const isStronger = (left, right) => {
  if (left.important !== right.important) return left.important;
  return (left.weight - right.weight || left.order - right.order || left.index - right.index) > 0;
};

function declarationsOf(rules) {
  const byName = new Map();
  for (const rule of rules) {
    for (const [index, { name, value, important }] of rule.declarations.entries()) {
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push({ rule, value, important, weight: rule.weight, order: rule.order, index });
    }
  }
  for (const list of byName.values()) list.sort((left, right) => (isStronger(left, right) ? -1 : 1));
  return byName;
}

function compiledSheet(texts, added) {
  const key = JSON.stringify([texts.map(numberOf), added.map(({ text }) => text)]);
  const known = compiledSheets.get(key);
  if (known) return known;
  const buckets = new Map();
  for (const [order, rule] of [...texts.flatMap(parseSheet), ...added.map(({ rule }) => rule)].entries()) {
    if (!buckets.has(rule.key)) buckets.set(rule.key, []);
    buckets.get(rule.key).push({ ...rule, order });
  }
  const attributes = new Set(["class", "id", ...NAMED_BY_PSEUDO_CLASSES, ...[...buckets.values()].flat().flatMap(rule => rule.attributes)]);
  attributes.delete("style");
  const made = { buckets, attributes, families: new Map(), lineages: 0 };
  if (compiledSheets.size >= MOST_SHEETS) compiledSheets.delete(compiledSheets.keys().next().value);
  compiledSheets.set(key, made);
  return made;
}

export function createLayout(realm) {
  const added = [];
  const pinned = new WeakMap();
  const scrolls = new WeakMap();
  let sheet = compiledSheet([], []);
  let sheetVersion = -1;
  let moment = {};
  let version = -1;
  const sizeText = { ...TEXT_SIZE };

  const familyOf = parent => {
    if (parent?.nodeType === ELEMENT) return known(parent).lineage.below;
    const { families } = sheet, kind = parent?.nodeType ?? 0;
    if (!families.has(kind)) families.set(kind, new Map());
    return families.get(kind);
  };

  function known(element) {
    const own = inside(element);
    if (own.moment === moment) return own;
    const family = familyOf(own.parent);
    const signature = signatureOf(own, sheet);
    let lineage = family.get(signature);
    if (!lineage) {
      family.set(signature, lineage = { below: new Map(), steady: null, live: null });
      sheet.lineages += 1;
    }
    return Object.assign(own, { moment, lineage, applied: new Map(), computed: new Map(), box: null });
  }

  const applies = (element, rule) => {
    const { applied } = known(element);
    if (!applied.has(rule)) applied.set(rule, rule.media.every(query => realm.matchesMedia(query)) && matchesSelector(element, rule.groups));
    return applied.get(rule);
  };

  const declared = (element, name) => {
    if (!sheet.buckets.size) return undefined;
    const { lineage } = known(element);
    if (!lineage.steady) {
      const candidates = ["*", element.localName, "#" + element.id, ...[...element.classList].map(name => "." + name)].flatMap(key => sheet.buckets.get(key) ?? []);
      Object.assign(lineage, {
        steady: declarationsOf(candidates.filter(rule => !rule.live && matchesSelector(element, rule.groups))),
        live: declarationsOf(candidates.filter(rule => rule.live && mayMatchSelector(element, rule.groups))),
      });
    }
    const [steady] = lineage.steady.get(name) ?? [];
    return lineage.live.get(name)?.find(entry => (!steady || isStronger(entry, steady)) && applies(element, entry.rule)) ?? steady;
  };

  function rawStyle(element, name) {
    const own = declared(element, name);
    const inline = inside(element).attributes.has("style") || inside(element).style ? element.style : null;
    const written = inline?.getPropertyValue(name) ?? "";
    if (own?.important && inline?.getPropertyPriority(name) !== "important") return own.value;
    return written || own?.value || "";
  }

  function styleOf(element, name) {
    freshen();
    const { computed } = known(element);
    let value = computed.get(name);
    if (value === undefined) computed.set(name, value = resolved(element, name));
    return value;
  }

  function resolved(element, name) {
    if (Object.hasOwn(PAIRS, name)) return [...new Set(PAIRS[name].map(part => styleOf(element, part)))].join(" ");
    let value = rawStyle(element, name);
    if (value.includes("var(")) value = substituted(element, value);
    const inherits = name.startsWith("--") || INHERITED.has(name);
    if (value === "inherit" || ((value === "" || value === "unset") && inherits)) return element.parentElement ? styleOf(element.parentElement, name) : value === "inherit" || !name.startsWith("--") ? INITIAL[name] ?? "" : "";
    if (value === "" || ["initial", "unset", "revert"].includes(value)) return name === "display" ? defaultDisplay(element) : INITIAL[name] ?? (ZERO.test(name) ? "0px" : "");
    return /color$/.test(name) ? colorOf(value) : value;
  }
  const PAIRS = { overflow: ["overflow-x", "overflow-y"], gap: ["row-gap", "column-gap"] };

  function substituted(element, value, depth = 0) {
    if (depth > 20) return "";
    return value.replace(/var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\([^()]*\))*))?\)/g, (_, name, fallback) => {
      const found = styleOf(element, name);
      return found || (fallback === undefined ? "" : substituted(element, fallback.trim(), depth + 1));
    });
  }

  const defaultDisplay = element => {
    if (element.isHtml && element.hasAttribute("hidden")) return "none";
    if (!element.isHtml) return "inline";
    if (element.localName === "input" && element.type === "hidden") return "none";
    if (element.localName === "dialog" && !element.hasAttribute("open")) return "none";
    return DEFAULT_DISPLAY.get(element.localName) ?? "inline";
  };

  const drawsNothing = element => styleOf(element, "display") === "none" || (element.parentElement?.localName === "details" && !element.parentElement.hasAttribute("open") && element !== [...element.parentElement.children].find(child => child.localName === "summary"));
  const isShown = element => {
    if (!element.isConnected || !element.ownerDocument.defaultView) return false;
    for (let at = element; at; at = at.parentElement) if (drawsNothing(at)) return false;
    return true;
  };

  function pixels(value, whole = 0) {
    if (typeof value !== "string" || !value) return null;
    let length = parsedLengths.get(value);
    if (length === undefined) parsedLengths.set(value, length = lengthOf(value));
    if (length === null) return null;
    if (length.terms) return length.terms.reduce((sum, term) => sum + pixels(term.value, whole) * term.times, 0);
    switch (length.unit) {
      case "%": return whole * length.number / 100;
      case "em": case "rem": return length.number * 16;
      case "vh": return realm.viewport.height * length.number / 100;
      case "vw": return realm.viewport.width * length.number / 100;
      default: return length.number;
    }
  }

  const side = (element, name, whole) => pixels(styleOf(element, name), whole) ?? 0;
  const clampSize = (value, element, axis, whole) => {
    const low = pixels(styleOf(element, "min-" + axis), whole) ?? 0;
    const high = pixels(styleOf(element, "max-" + axis), whole) ?? Infinity;
    return Math.max(low, Math.min(value, high));
  };

  function place(element, x, y, available, { shrink = false, fixedWidth = null } = {}) {
    const pin = pinned.get(element) ?? {};
    const edge = Object.fromEntries(["left", "right", "top", "bottom"].map(name => [name, side(element, "padding-" + name, available) + side(element, "border-" + name + "-width", available)]));
    const border = { left: side(element, "border-left-width"), top: side(element, "border-top-width"), right: side(element, "border-right-width"), bottom: side(element, "border-bottom-width") };
    const wanted = pin.width ?? fixedWidth ?? pixels(styleOf(element, "width"), available);
    const width = clampSize(wanted ?? available, element, "width", available);
    const box = { element, x: pin.left ?? x, y: pin.top ?? y, width, height: 0, edge, border, kids: [], texts: [] };
    const inner = flow(element, box, box.x + edge.left, box.y + edge.top, Math.max(0, width - edge.left - edge.right));
    if (shrink && wanted === null) box.width = clampSize(Math.min(available, inner.width + edge.left + edge.right), element, "width", available);
    const natural = inner.height + edge.top + edge.bottom;
    const tall = pin.height ?? pixels(styleOf(element, "height"), box.parentHeight ?? realm.viewport.height);
    box.height = clampSize(tall ?? natural, element, "height", realm.viewport.height);
    box.content = { width: inner.width + edge.left + edge.right, height: natural };
    known(element).box = box;
    return box;
  }

  const isInline = element => /^inline|^table-cell$/.test(styleOf(element, "display")) || styleOf(element, "float") !== "none";
  const isLoose = element => ["absolute", "fixed"].includes(styleOf(element, "position"));

  function placeLoose(element, box) {
    const holder = styleOf(element, "position") === "fixed" ? { x: 0, y: 0, width: realm.viewport.width, height: realm.viewport.height } : box;
    const left = pixels(styleOf(element, "left"), holder.width);
    const top = pixels(styleOf(element, "top"), holder.height);
    const right = pixels(styleOf(element, "right"), holder.width);
    const bottom = pixels(styleOf(element, "bottom"), holder.height);
    const stretched = left !== null && right !== null ? holder.width - left - right : null;
    const placed = place(element, holder.x + (left ?? 0), holder.y + (top ?? 0), stretched ?? holder.width, { shrink: stretched === null });
    const [dx, dy] = [left === null && right !== null ? holder.x + holder.width - right - placed.width - placed.x : 0, top === null && bottom !== null ? holder.y + holder.height - bottom - placed.height - placed.y : 0];
    if (dx || dy) shift(placed, dx, dy);
    return placed;
  }

  function shift(box, dx, dy) {
    box.x += dx;
    box.y += dy;
    for (const text of box.texts) { text.x += dx; text.y += dy; }
    for (const kid of box.kids) shift(kid, dx, dy);
  }

  function flow(element, box, x, y, available) {
    const shown = inside(element).kids.filter(kid => (kid.nodeType === TEXT ? /\S/.test(kid.data) : kid.nodeType === ELEMENT && !drawsNothing(kid)));
    const loose = shown.filter(kid => kid.nodeType === ELEMENT && isLoose(kid));
    const inFlow = shown.filter(kid => !loose.includes(kid));
    const display = styleOf(element, "display");
    const inRow = /flex$/.test(display) && !styleOf(element, "flex-direction").startsWith("column");
    const extent = inRow ? row(inFlow, element, box, x, y, available) : lines(inFlow, element, box, x, y, available, /flex$/.test(display));
    for (const kid of loose) box.kids.push(placeLoose(kid, box));
    if (!inside(element).kids.length && ["input", "textarea", "select", "button", "progress", "meter"].includes(element.localName)) {
      const text = element.value || element.placeholder || "";
      return { width: element.localName === "input" && element.type === "checkbox" ? 13 : Math.max(extent.width, element.localName === "button" ? 0 : 160, sizeText.width * String(text).length), height: Math.max(extent.height, sizeText.height * (element.localName === "textarea" ? element.rows : 1)) };
    }
    if (["img", "canvas"].includes(element.localName)) return { width: Number.parseInt(element.getAttribute("width") ?? "", 10) || inside(element).image?.width || (element.localName === "canvas" ? 300 : 0), height: Number.parseInt(element.getAttribute("height") ?? "", 10) || inside(element).image?.height || (element.localName === "canvas" ? 150 : 0) };
    return extent;
  }

  function row(kids, element, box, x, y, available) {
    const gap = pixels(styleOf(element, "column-gap"), available) ?? 0;
    const items = kids.map(kid => {
      if (kid.nodeType === TEXT) return { text: kid, width: sizeText.width * kid.data.trim().length, grow: 0 };
      const basis = pixels(styleOf(kid, "flex-basis"), available);
      const margins = side(kid, "margin-left", available) + side(kid, "margin-right", available);
      const flexed = /^\s*(\d+)/.exec(rawStyle(kid, "flex"))?.[1];
      const grow = Number(flexed ?? styleOf(kid, "flex-grow")) || 0;
      const measured = basis ?? (flexed && flexed !== "0" ? 0 : place(kid, 0, 0, available, { shrink: true }).width);
      return { kid, width: measured + margins, margins, grow, measured };
    });
    const free = Math.max(0, available - items.reduce((sum, item) => sum + item.width, 0) - gap * Math.max(0, items.length - 1));
    const shares = items.reduce((sum, item) => sum + item.grow, 0);
    let at = x;
    let tallest = 0;
    for (const item of items) {
      if (item.text) {
        box.texts.push({ node: item.text, x: at, y, width: item.width, height: sizeText.height, perLine: Infinity });
        at += item.width + gap;
        tallest = Math.max(tallest, sizeText.height);
        continue;
      }
      const width = item.measured + (shares ? free * item.grow / shares : 0);
      const placed = place(item.kid, at + side(item.kid, "margin-left", available), y + side(item.kid, "margin-top", available), available, { fixedWidth: width });
      box.kids.push(placed);
      at = placed.x + placed.width + side(item.kid, "margin-right", available) + gap;
      tallest = Math.max(tallest, placed.height + side(item.kid, "margin-top", available) + side(item.kid, "margin-bottom", available));
    }
    return { width: Math.max(0, at - gap - x), height: tallest };
  }

  function lines(kids, element, box, x, y, available, stacked) {
    const gap = pixels(styleOf(element, "row-gap"), available) ?? 0;
    const isStack = stacked || /grid$/.test(styleOf(element, "display"));
    let [atX, atY, lineHeight, widest, count] = [0, y, 0, 0, 0];
    const endLine = () => {
      atY += lineHeight;
      widest = Math.max(widest, atX);
      [atX, lineHeight] = [0, 0];
    };
    for (const kid of kids) {
      if (kid.nodeType === TEXT) {
        const text = kid.data.replace(/\s+/g, " ").trim();
        const width = sizeText.width * text.length;
        const room = available || Infinity;
        if (atX && atX + width > room) endLine();
        const rows = Math.max(1, Math.ceil(width / room));
        box.texts.push({ node: kid, x: x + atX, y: atY, width: Math.min(width, room), height: rows * sizeText.height, perLine: Math.max(1, Math.floor(room / sizeText.width)) });
        widest = Math.max(widest, Math.min(width, room));
        if (rows > 1) atY += (rows - 1) * sizeText.height;
        atX += rows > 1 ? width % room : width;
        lineHeight = Math.max(lineHeight, sizeText.height);
      } else if (kid.localName === "br") {
        lineHeight = Math.max(lineHeight, sizeText.height);
        endLine();
      } else if (!isStack && isInline(kid)) {
        const [before, after] = [side(kid, "margin-left", available), side(kid, "margin-right", available)];
        let placed = place(kid, x + atX + before, atY, Math.max(0, available), { shrink: true });
        if (atX && atX + before + placed.width > available) {
          endLine();
          placed = place(kid, x + before, atY, available, { shrink: true });
        }
        box.kids.push(placed);
        atX += before + placed.width + after;
        lineHeight = Math.max(lineHeight, placed.height);
      } else {
        endLine();
        if (count) atY += gap;
        atY += side(kid, "margin-top", available);
        const [before, after] = [side(kid, "margin-left", available), side(kid, "margin-right", available)];
        const placed = place(kid, x + before, atY, Math.max(0, available - before - after));
        box.kids.push(placed);
        atY = Math.max(atY, placed.y + placed.height) + side(kid, "margin-bottom", available);
        widest = Math.max(widest, before + placed.width + after);
      }
      count += 1;
    }
    endLine();
    return { width: widest, height: atY - y };
  }

  function freshen() {
    if (version === realm.version()) return;
    version = realm.version();
    moment = {};
    if (sheetVersion !== realm.sheetVersion()) {
      sheetVersion = realm.sheetVersion();
      sheet = compiledSheet(realm.sheetTexts(), added);
    }
    if (sheet.lineages <= MOST_LINEAGES) return;
    sheet.families.clear();
    sheet.lineages = 0;
  }
  const boxOf = element => {
    freshen();
    if (!isShown(element)) return null;
    if (!known(element).box) {
      realm.counts.layouts += 1;
      place(element.ownerDocument.documentElement, 0, 0, realm.viewport.width);
    }
    return known(element).box;
  };
  const scrollableBy = (element, box) => ({
    left: SCROLLS.has(styleOf(element, "overflow-x")) ? Math.max(0, box.content.width - box.width) : 0,
    top: SCROLLS.has(styleOf(element, "overflow-y")) || element === element.ownerDocument.documentElement ? Math.max(0, box.content.height - box.height) : 0,
  });
  const scrollOf = element => {
    const box = boxOf(element);
    const at = scrolls.get(element);
    if (!box || !at) return { left: 0, top: 0 };
    const limit = scrollableBy(element, box);
    return { left: Math.min(at.left, limit.left), top: Math.min(at.top, limit.top) };
  };
  const shifted = (element, x, y) => {
    let [left, top] = [x, y];
    for (let at = element.parentElement; at; at = at.parentElement) {
      const { left: dx, top: dy } = scrolls.has(at) ? scrollOf(at) : { left: 0, top: 0 };
      left -= dx;
      top -= dy;
    }
    return [left, top];
  };
  const read = element => {
    realm.counts.layoutReads += 1;
    return boxOf(element);
  };
  const quietRect = element => {
    const box = boxOf(element);
    return box ? rect(...shifted(element, box.x, box.y), box.width, box.height) : rect(0, 0, 0, 0);
  };

  function computedOf(element, wanted) {
    const name = kebab(wanted);
    const value = styleOf(element, name);
    if ((name === "width" || name === "height") && isShown(element) && styleOf(element, "display") !== "inline") return boxOf(element)[name] + "px";
    if (name.startsWith("--") || !/^-?[\d.]+(?:em|rem|vh|vw)$|^calc\(/.test(value)) return value;
    const number = pixels(value);
    return number === null ? value : number + "px";
  }

  return {
    styleOf: (element, wanted) => styleOf(element, kebab(wanted)),
    computedOf,
    isShown,
    quietRect,
    textSize: sizeText,
    addRules(selector, declarations) {
      const pairs = Object.entries(declarations).flatMap(([name, value]) => {
        const expanded = expandedDeclaration(kebab(name), value);
        if (!expanded) throw new Error("CSS does not take " + kebab(name) + ": " + value + (acceptedValue(kebab(name), value + "px") ? "; did you mean " + value + "px?" : ""));
        return expanded.map(([longhand, accepted]) => ({ name: longhand, value: accepted, important: false }));
      });
      added.push(...splitSelectors(selector).map(part => {
        parseSelector(part);
        return { text: JSON.stringify([part, pairs]), rule: { ...ruleOf(part, pairs, []), weight: Infinity } };
      }));
      sheetVersion = -1;
    },
    pin(element, box) { pinned.set(element, { ...pinned.get(element), ...box }); },
    of(element) {
      const box = read(element);
      if (!box) return NOTHING;
      const [clientWidth, clientHeight] = [box.width - box.border.left - box.border.right, box.height - box.border.top - box.border.bottom];
      return { width: box.width, height: box.height, clientWidth, clientHeight, clientLeft: box.border.left, clientTop: box.border.top, scrollWidth: Math.max(clientWidth, box.content.width), scrollHeight: Math.max(clientHeight, box.content.height) };
    },
    rectOf: element => { realm.counts.layoutReads += 1; return quietRect(element); },
    rectsOf: element => { realm.counts.layoutReads += 1; return boxOf(element) ? [quietRect(element)] : []; },
    offsetParentOf(element) {
      realm.counts.layoutReads += 1;
      if (!isShown(element) || element === element.ownerDocument.body || styleOf(element, "position") === "fixed") return null;
      for (let at = element.parentElement; at; at = at.parentElement) if (styleOf(at, "position") !== "static" || at === at.ownerDocument.body || ["td", "th", "table"].includes(at.localName)) return at;
      return null;
    },
    offsetOf(element) {
      const [box, parent] = [read(element), this.offsetParentOf(element)];
      if (!box) return { left: 0, top: 0 };
      const holder = parent ? boxOf(parent) : { x: 0, y: 0 };
      return { left: box.x - holder.x, top: box.y - holder.y };
    },
    scrollOf,
    setScroll(element, { left, top }) {
      const box = boxOf(element);
      if (!box) return false;
      const [now, limit] = [scrollOf(element), scrollableBy(element, box)];
      const next = { left: Math.max(0, Math.min(Number(left ?? now.left) || 0, limit.left)), top: Math.max(0, Math.min(Number(top ?? now.top) || 0, limit.top)) };
      scrolls.set(element, next);
      return next.left !== now.left || next.top !== now.top;
    },
    elementsAt(doc, x, y) {
      const found = [];
      const visit = element => {
        if (drawsNothing(element)) return;
        for (const kid of inside(element).kids) if (kid.nodeType === ELEMENT) visit(kid);
        const { left, right, top, bottom } = quietRect(element);
        if (x >= left && x < right && y >= top && y < bottom && styleOf(element, "pointer-events") !== "none" && styleOf(element, "visibility") === "visible") found.push(element);
      };
      if (doc.documentElement) visit(doc.documentElement);
      const depth = element => { let steps = 0; for (let at = element; at; at = at.parentElement) steps += 1; return steps; };
      return found.map((element, index) => ({ element, index, z: Number(styleOf(element, "z-index")) || 0, depth: depth(element) })).sort((left, right) => right.z - left.z || right.depth - left.depth || right.index - left.index).map(({ element }) => element);
    },
    rangeRects(range) {
      realm.counts.layoutReads += 1;
      const found = [];
      const add = (node, from, to) => {
        const element = node.parentElement;
        const text = element && boxOf(element)?.texts.find(item => item.node === node);
        if (!text || (from === to && !range.collapsed)) return;
        const { perLine } = text;
        for (let at = from; at < to || at === from; at = (Math.floor(at / perLine) + 1) * perLine) {
          const line = perLine === Infinity ? 0 : Math.floor(at / perLine);
          const end = Math.min(to, (line + 1) * perLine);
          const [x, y] = shifted(element, text.x + (perLine === Infinity ? at : at % perLine) * sizeText.width, text.y + line * sizeText.height);
          found.push(rect(...shiftedBy(element, x, y), (end - at) * sizeText.width, sizeText.height));
          if (perLine === Infinity || from === to) break;
        }
      };
      const shiftedBy = (element, x, y) => { const own = scrolls.has(element) ? scrollOf(element) : { left: 0, top: 0 }; return [x - own.left, y - own.top]; };
      const { startContainer, endContainer, startOffset, endOffset } = range;
      if (startContainer === endContainer && startContainer.nodeType === TEXT) add(startContainer, startOffset, endOffset);
      else {
        const visit = node => {
          if (!range.intersectsNode(node)) return;
          if (node.nodeType === TEXT) add(node, node === startContainer ? startOffset : 0, node === endContainer ? endOffset : node.length);
          else for (const kid of inside(node).kids) visit(kid);
        };
        visit(range.commonAncestorContainer);
      }
      return found;
    },
    around(rects) {
      if (!rects.length) return rect(0, 0, 0, 0);
      const [left, top] = [Math.min(...rects.map(item => item.left)), Math.min(...rects.map(item => item.top))];
      return rect(left, top, Math.max(...rects.map(item => item.right)) - left, Math.max(...rects.map(item => item.bottom)) - top);
    },
  };
}
