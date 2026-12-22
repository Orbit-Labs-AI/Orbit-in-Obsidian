const NULL = /^(?:~|null|Null|NULL|)$/;
const BOOL = /^(?:true|True|TRUE|false|False|FALSE)$/;
const INTEGER = /^[-+]?[0-9]+$/;
const OCTAL = /^0o[0-7]+$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const FLOAT = /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*|[0-9]+(?=[eE]))(?:[eE][-+]?[0-9]+)?$/;
const SPECIAL = /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/;
const KEY = /^((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'\[\]{}#&*!|>%@`?,-](?:[^#:]|:(?!\s|$)|(?<!\s)#)*?|[-?](?!\s)(?:[^#:]|:(?!\s|$)|(?<!\s)#)*?))\s*:(?=\s|$)/;
const ESCAPES = { 0: "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b", " ": " ", "\"": "\"", "/": "/", "\\": "\\", N: "\x85", _: "\xa0", L: "\u2028", P: "\u2029" };
const CODES = { x: 2, u: 4, U: 8 };
const NOT_PLAIN = /^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :-]$/;

export class YamlError extends Error {
  constructor(message) {
    super(message);
    this.name = "YAMLParseError";
  }
}
const fail = message => { throw new YamlError(message); };

export function scalarOf(text) {
  if (NULL.test(text)) return null;
  if (BOOL.test(text)) return text.toLowerCase() === "true";
  if (INTEGER.test(text)) return Number(text) || 0;
  if (OCTAL.test(text) || HEX.test(text)) return Number(text);
  if (FLOAT.test(text)) return Number(text);
  if (SPECIAL.test(text)) return /nan/i.test(text) ? Number.NaN : text.startsWith("-") ? -Infinity : Infinity;
  return text;
}

const folded = text => text.replace(/[ \t]*\n[ \t]*((?:\n[ \t]*)*)/g, (_, more) => { const blank = (more.match(/\n/g) ?? []).length; return blank ? "\n".repeat(blank) : " "; });

function quoted(text, from) {
  const quote = text[from];
  let raw = "";
  for (let at = from + 1; at < text.length; at += 1) {
    const char = text[at];
    if (char === quote) {
      if (quote === "'" && text[at + 1] === "'") {
        raw += "'";
        at += 1;
        continue;
      }
      return { value: raw, end: at + 1 };
    }
    if (quote === "\"" && char === "\\") {
      const next = text[at + 1];
      if (next === "\n") {
        at += 1 + /^[ \t]*/.exec(text.slice(at + 2))[0].length;
        continue;
      }
      if (Object.hasOwn(CODES, next)) {
        const code = text.slice(at + 2, at + 2 + CODES[next]);
        if (!/^[0-9a-fA-F]+$/.test(code) || code.length < CODES[next]) fail("Invalid escape sequence \\" + next + code);
        raw += String.fromCodePoint(Number.parseInt(code, 16));
        at += 1 + CODES[next];
        continue;
      }
      if (!Object.hasOwn(ESCAPES, next)) fail("Invalid escape sequence \\" + next);
      raw += ESCAPES[next];
      at += 1;
      continue;
    }
    if (char === "\n" || ((char === " " || char === "\t") && /^[ \t]*\n/.test(text.slice(at)))) {
      const gap = /^[ \t]*\n[ \t]*(?:\n[ \t]*)*/.exec(text.slice(at))[0];
      raw += folded(gap);
      at += gap.length - 1;
      continue;
    }
    raw += char;
  }
  return fail("Missing closing " + quote + "quote");
}

function flow(text, from) {
  let at = from;
  const skip = () => {
    for (;;) {
      const gap = /^(?:\s+|(?<=\s|^)#[^\n]*)+/.exec(text.slice(at));
      if (!gap || !gap[0]) return;
      at += gap[0].length;
    }
  };
  const plain = () => {
    const found = /^(?:[^,\[\]{}#:\n]|:(?![\s,\[\]{}]|$)|(?<!\s)#|\n(?!\s*[,\[\]{}#]))+/.exec(text.slice(at))?.[0] ?? "";
    if (!found.trim() && text[at] !== ":") fail("Unexpected " + JSON.stringify(text[at] ?? "end") + " in a flow collection");
    if (/^[&*!|>%@`]/.test(found)) fail("The kit's YAML does not read " + JSON.stringify(found[0]) + " in a flow collection");
    at += found.length;
    return scalarOf(folded(found.trim()));
  };
  const node = () => {
    skip();
    if (text[at] === "[") return list();
    if (text[at] === "{") return map();
    if (text[at] === "\"" || text[at] === "'") {
      const { value, end } = quoted(text, at);
      at = end;
      return value;
    }
    return plain();
  };
  const hasColon = () => {
    skip();
    if (text[at] !== ":" || !/^:(?=[\s,\[\]{}]|$|["'])/.test(text.slice(at))) return false;
    at += 1;
    return true;
  };
  const valueAfterColon = () => {
    skip();
    return /[,\]}]/.test(text[at] ?? "") ? null : node();
  };
  const separated = close => {
    skip();
    if (text[at] === ",") {
      at += 1;
      skip();
    } else if (text[at] !== close) fail(at >= text.length ? "Flow collection is not closed with " + close : "Missing , between flow collection items");
  };
  function list() {
    const items = [];
    at += 1;
    skip();
    while (text[at] !== "]") {
      if (at >= text.length) fail("Flow sequence in block collection must be closed with ]");
      const item = node();
      items.push(hasColon() ? { [keyText(item)]: valueAfterColon() } : item);
      separated("]");
    }
    at += 1;
    return items;
  }
  function map() {
    const entries = {};
    at += 1;
    skip();
    while (text[at] !== "}") {
      if (at >= text.length) fail("Flow map in block collection must be closed with }");
      const key = keyText(node());
      if (Object.hasOwn(entries, key)) fail("Map keys must be unique: " + key);
      entries[key] = hasColon() ? valueAfterColon() : null;
      separated("}");
    }
    at += 1;
    return entries;
  }
  return { value: node(), end: at };
}

const keyText = key => (key === null ? "" : typeof key === "object" ? fail("The kit's YAML does not read a collection as a key") : String(key));

export function parseYaml(source) {
  const lines = String(source).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").split("\n");
  let at = 0;
  const peek = () => {
    while (at < lines.length && /^\s*(?:#.*)?$/.test(lines[at])) at += 1;
    if (at >= lines.length) return null;
    const line = lines[at];
    if (/^---(?:\s|$)/.test(line)) fail("Source contains multiple documents");
    if (/^\.\.\.\s*$/.test(line)) {
      if (lines.slice(at + 1).some(rest => rest.trim())) fail("Source contains multiple documents");
      return null;
    }
    const indent = /^ */.exec(line)[0].length;
    if (line[indent] === "\t") fail("Tabs are not allowed as indentation");
    return { indent, content: line.slice(indent) };
  };
  const endOfLine = rest => { if (rest.trim() && !/^\s+#/.test(rest)) fail("Unexpected " + JSON.stringify(rest.trim()) + " after a value"); };
  const fromHere = column => [lines[at].slice(column), ...lines.slice(at + 1)].join("\n");
  const moveTo = (rest, end) => {
    const used = rest.slice(0, end);
    const tail = rest.slice(end).split("\n")[0];
    endOfLine(tail);
    at += used.split("\n").length;
  };

  function blockText(header, limit) {
    const [, style, first, second] = /^([|>])([-+1-9]?)([-+1-9]?)\s*(?:\s#.*)?$/.exec(header) ?? fail("Block scalar header includes extra characters: " + header);
    const chomp = [first, second].find(mark => mark === "-" || mark === "+") ?? "";
    const given = [first, second].find(mark => /[1-9]/.test(mark));
    at += 1;
    const start = at;
    let indent = given ? Math.max(0, limit) + Number(given) : 0;
    if (!given) {
      const next = lines.slice(at).find(line => line.trim());
      indent = next ? /^ */.exec(next)[0].length : 0;
      if (indent <= limit) indent = Infinity;
    }
    while (at < lines.length && (!lines[at].trim() || /^ */.exec(lines[at])[0].length >= indent)) at += 1;
    const body = lines.slice(start, at).map(line => line.slice(indent === Infinity ? line.length : indent));
    let last = body.length;
    while (last && body[last - 1] === "") last -= 1;
    const trailing = body.length - last - (at >= lines.length && body.length > last ? 1 : 0);
    const kept = body.slice(0, last);
    let value = "";
    if (style === "|") value = kept.join("\n");
    else {
      kept.forEach((line, index) => {
        if (index === 0) value = line;
        else {
          const before = kept[index - 1];
          const loose = /^\s/.test(line) || /^\s/.test(before);
          value += line === "" || before === "" || loose ? (line === "" && before !== "" && !loose ? "" : "\n") + line : " " + line;
        }
      });
    }
    if (!kept.length) return chomp === "+" ? "\n".repeat(Math.max(0, trailing)) : "";
    return value + (chomp === "-" ? "" : chomp === "+" ? "\n".repeat(1 + Math.max(0, trailing)) : "\n");
  }

  function plainText(first, limit) {
    const cutComment = text => { const comment = /(?:^|\s)#.*$/.exec(text); return { text: (comment ? text.slice(0, comment.index) : text).trimEnd(), ended: Boolean(comment) }; };
    const check = text => { if (/:(?:\s|$)/.test(text)) fail("Nested mappings are not allowed in compact mappings: " + text); };
    let { text, ended } = cutComment(first);
    check(text);
    at += 1;
    let blanks = 0;
    while (!ended && at < lines.length) {
      const line = lines[at];
      if (!line.trim()) {
        blanks += 1;
        at += 1;
        continue;
      }
      const indent = /^ */.exec(line)[0].length;
      if (indent <= limit || /^\s*#/.test(line) || /^(?:---|\.\.\.)(?:\s|$)/.test(line)) break;
      const more = cutComment(line.trim());
      check(more.text);
      text += (blanks ? "\n".repeat(blanks) : " ") + more.text;
      ({ ended } = more);
      blanks = 0;
      at += 1;
    }
    return text;
  }

  function valueAt(column, limit, { inMap = false } = {}) {
    const content = lines[at].slice(column);
    const start = column + /^\s*/.exec(content)[0].length;
    const rest = lines[at].slice(start);
    if (!rest || rest.startsWith("#")) {
      at += 1;
      const next = peek();
      if (next && next.indent > limit) return block(next.indent);
      return next && inMap && next.indent === limit && /^-(?:\s|$)/.test(next.content) ? sequence(limit) : null;
    }
    const tag = /^!(?:!?[^\s,\[\]{}]*)(?:\s+|$)/.exec(rest);
    if (tag) {
      if (/^!!(?!str\b)/.test(rest)) fail("The kit's YAML does not read the tag " + tag[0].trim());
      const text = rest.slice(tag[0].length);
      if (!text || text.startsWith("#")) {
        const value = valueAt(start + tag[0].length, limit, { inMap });
        return value ?? "";
      }
      if (/^["'|>\[{]/.test(text)) return valueAt(start + tag[0].length, limit, { inMap });
      return plainText(text, limit);
    }
    if (inMap && /^-\s*$/.test(rest)) {
      at += 1;
      const next = peek();
      return [null, ...(next && next.indent === limit && /^-(?:\s|$)/.test(next.content) ? sequence(limit) : [])];
    }
    if (/^[|>]/.test(rest)) return blockText(rest, limit);
    if (/^[\[{]/.test(rest)) {
      const text = fromHere(start);
      const { value, end } = flow(text, 0);
      moveTo(text, end);
      return value;
    }
    if (/^["']/.test(rest)) {
      const text = fromHere(start);
      const { value, end } = quoted(text, 0);
      moveTo(text, end);
      return value;
    }
    if (inMap && /^-(?:\s|$)/.test(rest)) fail("A block sequence may not be used as an implicit map value on the same line");
    if (/^[&*!%@`,\]}]/.test(rest)) fail("Plain value cannot start with " + rest[0]);
    return scalarOf(plainText(rest, limit));
  }

  function sequence(indent) {
    const items = [];
    for (let line = peek(); line && line.indent === indent && /^-(?:\s|$)/.test(line.content); line = peek()) {
      const rest = line.content.slice(1);
      const column = indent + 1 + /^\s*/.exec(rest)[0].length;
      const inner = lines[at].slice(column);
      if (inner && !inner.startsWith("#") && (/^-(?:\s|$)/.test(inner) || KEY.test(inner))) {
        lines[at] = " ".repeat(column) + inner;
        items.push(block(column));
      } else items.push(valueAt(indent + 1, indent));
    }
    const next = peek();
    if (next && next.indent > indent) fail("All sequence items must start at the same column");
    return items;
  }

  function mapping(indent) {
    const entries = {};
    for (let line = peek(); line && line.indent >= indent; line = peek()) {
      if (line.indent > indent) fail("All mapping items must start at the same column");
      if (/^-(?:\s|$)/.test(line.content)) break;
      let key;
      let column;
      if (/^\?\s/.test(line.content)) {
        key = scalarOf(line.content.slice(1).trim());
        at += 1;
        const next = peek();
        if (!next || next.indent !== indent || !next.content.startsWith(":")) {
          entries[keyText(key)] = null;
          continue;
        }
        column = indent + 1;
      } else {
        const found = KEY.exec(line.content) ?? fail("Implicit map keys need to be followed by map values: " + line.content);
        key = /^["']/.test(found[1]) ? quoted(found[1], 0).value : scalarOf(found[1].trim());
        column = indent + found[0].length;
      }
      const name = keyText(key);
      if (Object.hasOwn(entries, name)) fail("Map keys must be unique: " + name);
      entries[name] = valueAt(column, indent, { inMap: true });
    }
    return entries;
  }

  function block(indent) {
    const line = peek();
    if (/^-(?:\s|$)/.test(line.content)) return sequence(line.indent);
    if (KEY.test(line.content) || /^\?\s/.test(line.content)) return mapping(line.indent);
    return valueAt(line.indent, indent - 1);
  }

  if (!peek()) return null;
  const value = block(peek().indent);
  if (peek()) fail("Unexpected content after the value: " + peek().content);
  return value;
}

function textOf(value, indent, { isKey = false } = {}) {
  const double = () => JSON.stringify(value).replace(/\u2028/g, "\\L").replace(/\u2029/g, "\\P");
  const quotedText = () => (value.includes("\"") && !value.includes("'") && !value.includes("\n") ? "'" + value + "'" : double());
  if (value.includes("\n") && !isKey) return blockTextOf(value, indent);
  if (value === "" || NOT_PLAIN.test(value) || (isKey && value.includes("\n"))) return quotedText();
  return typeof scalarOf(value) === "string" ? value : quotedText();
}

function blockTextOf(value, indent) {
  const pad = " ".repeat(Math.max(indent, 1));
  const body = value.replace(/\n+$/, "");
  const ending = value.length - body.length;
  const mark = ending === 0 ? "-" : ending === 1 ? "" : "+";
  const lines = body.split("\n");
  const first = lines.find(line => line.trim());
  const lead = first !== undefined && /^\s/.test(first) ? "2" : "";
  return "|" + lead + mark + "\n" + pad + body.replace(/\n+/g, "$&" + pad) + "\n".repeat(Math.max(0, ending - 1));
}

function written(value, indent) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return textOf(value, indent);
  if (typeof value === "number") return Number.isNaN(value) ? ".nan" : Number.isFinite(value) ? String(value) : value < 0 ? "-.inf" : ".inf";
  if (typeof value !== "object") return String(value);
  if (value instanceof Date) return value.toISOString();
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return value.map(item => {
      const isDeep = item !== null && typeof item === "object" && (Array.isArray(item) ? item.length : Object.keys(item).length) > 0;
      return pad + "- " + (isDeep ? written(item, indent + 2).slice(indent + 2) : written(item, indent + 2));
    }).join("\n");
  }
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  if (!entries.length) return "{}";
  return entries.map(([key, item]) => {
    const name = pad + textOf(key, indent, { isKey: true }) + ":";
    if (item === null) return name;
    const isDeep = typeof item === "object" && !(item instanceof Date) && (Array.isArray(item) ? item.length : Object.keys(item).length) > 0;
    return name + (isDeep ? "\n" + written(item, indent + 2) : " " + written(item, indent + 2));
  }).join("\n");
}

export const stringifyYaml = value => written(value, 0) + "\n";
