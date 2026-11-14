"use strict";

// Three-way file merge for Orbit Sync. Pure: no Obsidian, no Git, no file system. Inputs are Buffers (or null for a missing
// side); the result keeps the local side ("ours") wherever both sides changed the same thing, so nobody who is typing sees
// their text replaced, and every such place becomes a conflict record carrying the other side's text.
const MAX_D = 1500, CONTEXT = 64;
const CODE = new Set(["js", "mjs", "cjs", "ts", "tsx", "jsx", "css", "scss", "less", "py", "sh", "bash", "zsh", "ps1", "bat", "cmd", "rb", "go", "rs",
  "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "php", "pl", "lua", "r", "sql", "yml", "yaml", "toml", "ini", "cfg", "conf", "html", "htm", "xml", "svg",
  "vue", "svelte", "lock", "gitignore", "gitattributes", "editorconfig", "env", "base"]);
const JSON_EXT = new Set(["json", "canvas"]);
const LFS = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n/;
// Front matter keys merged as sets (contributor lists such as Author, tags) and keys merged to the later date (`updated`):
// the suite's property model (properties.js SET_KEYS / LATEST_KEYS) plus older spellings. Compared in lowercase.
const properties = require("../../orbit-collab-core/properties");
const LIST_KEYS = new Set(["tags", "tag", "aliases", "alias", "cssclasses", "cssclass", ...properties.SET_KEYS].map(key => key.toLowerCase()));
const DATE_KEY = /^(updated|modified|last_?modified|lastmod|date_?modified|date_?updated|updated_?at|modified_?at|mtime)$/i;
const LATEST = new Set(properties.LATEST_KEYS.map(key => key.toLowerCase()));
const latestKey = key => DATE_KEY.test(key) || LATEST.has(key.toLowerCase());
// Tokens for the word-level merge: one token per CJK character, runs of letters and digits, runs of spaces, each newline,
// and every other character on its own.
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff00-\\uffef";
const TOKEN = new RegExp(`\\n|[^\\S\\n]+|[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}_])+|[\\s\\S]`, "gu");

const tokens = text => text.match(TOKEN) || [];
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const join = parts => parts.join("");
const same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
const extension = path => {
  const name = String(path).split("/").at(-1).toLowerCase();
  if (name.endsWith(".excalidraw.md")) return "excalidraw.md";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1) : dot === 0 ? name.slice(1) : "";
};

// Myers' O(ND) difference algorithm; returns the matched index pairs in order. Common ends are trimmed first; a middle that
// needs more than MAX_D edits counts as replaced as a whole, which only makes the merge more cautious, never wrong.
function matches(a, b) {
  const pairs = [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) { pairs.push([start, start]); start++; }
  let endA = a.length, endB = b.length;
  const tail = [];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; tail.push([endA, endB]); }
  const middle = myers(a.slice(start, endA), b.slice(start, endB));
  if (middle) for (const [x, y] of middle) pairs.push([x + start, y + start]);
  return pairs.concat(tail.reverse());
}
function myers(a, b) {
  const n = a.length, m = b.length, max = n + m;
  if (!n || !m) return [];
  const off = max + 1, v = new Int32Array(2 * max + 3), trace = [];
  for (let d = 0; d <= max; d++) {
    if (d > MAX_D) return null;
    trace.push(v.slice(off - d, off + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1, y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, d, n, m);
    }
  }
  return [];
}
function backtrack(trace, depth, n, m) {
  const pairs = [];
  let x = n, y = m;
  for (let d = depth; d > 0; d--) {
    const snapshot = trace[d], get = k => snapshot[k + d], k = x - y;
    const prevK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1, prevX = get(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY) { pairs.push([x - 1, y - 1]); x--; y--; }
    x = prevX; y = prevY;
  }
  while (x > 0 && y > 0) { pairs.push([x - 1, y - 1]); x--; y--; }
  return pairs.reverse();
}

// diff3: splits the three sequences into stable runs (equal everywhere) and unstable chunks between them.
function chunks(base, ours, theirs) {
  const mo = new Array(base.length), mt = new Array(base.length), result = [];
  for (const [i, j] of matches(base, ours)) mo[i] = j;
  for (const [i, k] of matches(base, theirs)) mt[i] = k;
  let i = 0, j = 0, k = 0;
  for (;;) {
    if (i < base.length && mo[i] === j && mt[i] === k) {
      const last = result.at(-1);
      if (last?.stable) last.items.push(base[i]); else result.push({ stable: true, items: [base[i]] });
      i++; j++; k++; continue;
    }
    let next = i;
    while (next < base.length && (mo[next] === undefined || mt[next] === undefined)) next++;
    const endJ = next < base.length ? mo[next] : ours.length, endK = next < base.length ? mt[next] : theirs.length;
    if (next > i || endJ > j || endK > k) result.push({ stable: false, base: base.slice(i, next), ours: ours.slice(j, endJ), theirs: theirs.slice(k, endK) });
    if (next >= base.length) break;
    i = next; j = endJ; k = endK;
  }
  return result;
}
// One chunk's outcome: the side that changed, the same change once, or null for a true conflict.
function settle(chunk) {
  if (same(chunk.ours, chunk.base) || same(chunk.ours, chunk.theirs)) return chunk.theirs;
  if (same(chunk.theirs, chunk.base)) return chunk.ours;
  return null;
}
// Whether the unchanged tokens between an edit of one side and an edit of the other keep the two apart: a sentence mark
// (a line end, a CJK full stop, question mark, exclamation mark or semicolon, or the ASCII ones before a space) or at
// least two tokens that are not spaces. Less than that (one character, one space, the dot of a number) and the two edits
// read as one: "2026年11月10日" with the month changed here and the day there would become a date nobody wrote.
const STOP = /^[。！？；\n]$/, STOP_ASCII = /^[.!?;]$/;
function anchored(items) {
  let solid = 0;
  for (let index = 0; index < items.length; index++) {
    const token = items[index];
    if (STOP.test(token) || (STOP_ASCII.test(token) && index + 1 < items.length && /^\s/.test(items[index + 1]))) return true;
    if (/\S/.test(token)) solid++;
  }
  return solid >= 2;
}
// Word-level merge of one conflicting passage. Places where the same tokens changed differently keep ours. An edit of one
// side next to an edit of the other, without enough unchanged text between them (anchored), is a conflict too: the
// passage then stays exactly as ours has it.
function mergeTokens(base, ours, theirs) {
  let text = "", clean = true, last = "", between = [];
  for (const chunk of chunks(tokens(base), tokens(ours), tokens(theirs))) {
    if (chunk.stable) { text += join(chunk.items); between.push(...chunk.items); continue; }
    const settled = settle(chunk);
    if (!settled) { clean = false; text += join(chunk.ours); last = ""; between = []; continue; }
    const side = same(chunk.ours, chunk.theirs) ? "" : same(chunk.theirs, chunk.base) ? "ours" : "theirs";
    if (side && last && side !== last && !anchored(between)) return { text: ours, clean: false };
    if (side) { last = side; between = []; }
    text += join(settled);
  }
  return { text, clean };
}
// Fenced code blocks in a note: the marker character of the fence that `text` leaves open after `open` ("" for none).
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
function fenceAfter(open, text) {
  for (const line of lines(text)) {
    const marker = FENCE.exec(line)?.[1];
    if (marker) open = !open ? marker[0] : marker[0] === open ? "" : open;
  }
  return open;
}
const hasFence = text => lines(text).some(line => FENCE.test(line));
// Line-level three-way merge with an optional word-level pass over conflicting hunks. Offsets refer to the merged text.
// Inside a fenced code block of a note (and for a hunk that holds a fence line) lines merge as lines only, like a code
// file: a word merge of `timeout = 10 * 60` would write a value neither side chose.
function mergeText(base, ours, theirs, { words = true } = {}) {
  let text = "", fence = "";
  const conflicts = [];
  const add = part => { text += part; if (words) fence = fenceAfter(fence, part); };
  for (const chunk of chunks(lines(base), lines(ours), lines(theirs))) {
    if (chunk.stable) { add(join(chunk.items)); continue; }
    const settled = settle(chunk);
    if (settled) { add(join(settled)); continue; }
    const hunk = { base: join(chunk.base), ours: join(chunk.ours), theirs: join(chunk.theirs) };
    const prose = words && !fence && ![hunk.base, hunk.ours, hunk.theirs].some(hasFence);
    // Both sides added lines at the same place (two people appending to a note, two devices adding a task block): both
    // insertions stay whole, ours first. One case folds: an insertion that only continues the other (one side has the
    // other's lines and more) stands for both. Two different insertions are never woven together by the lines they
    // happen to share: two task blocks share their marker lines, and a mixture of them would be neither block.
    if (prose && !chunk.base.length && hunk.ours.endsWith("\n") && hunk.theirs.endsWith("\n")) {
      add(hunk.ours.startsWith(hunk.theirs) ? hunk.ours : hunk.theirs.startsWith(hunk.ours) ? hunk.theirs : hunk.ours + hunk.theirs);
      continue;
    }
    if (prose) {
      const merged = mergeTokens(hunk.base, hunk.ours, hunk.theirs);
      if (merged.clean) { add(merged.text); continue; }
      conflicts.push({ from: text.length, to: text.length + merged.text.length, ...hunk });
      add(merged.text); continue;
    }
    conflicts.push({ from: text.length, to: text.length + hunk.ours.length, ...hunk });
    add(hunk.ours);
  }
  return { text, conflicts };
}
// Two files added on both sides: their common lines act as the base, so additions on either side are both kept.
function syntheticBase(ours, theirs) {
  const a = lines(ours), b = lines(theirs);
  return join(matches(a, b).map(([i]) => a[i]));
}

// Front matter: a leading YAML block between --- lines, merged per top-level key.
function splitFrontMatter(text) {
  const match = /^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)/.exec(text);
  return match ? { yaml: match[1] || "", body: text.slice(match[0].length) } : null;
}
const KEY_LINE = /^(?:"([^"]+)"|'([^']+)'|([^\s#:'"\-[{][^:]*?|-[^\s:][^:]*?))[ \t]*:(?=[ \t\r\n]|$)/;
function yamlBlocks(yaml) {
  const blocks = [];
  for (const line of lines(yaml)) {
    const match = KEY_LINE.exec(line);
    if (match) blocks.push({ key: (match[1] ?? match[2] ?? match[3]).trim(), text: line });
    else if (blocks.length) blocks.at(-1).text += line;
    else blocks.push({ key: "\u0000preamble", text: line });
  }
  return blocks;
}
// Whether a front matter block is plain YAML that merges key by key: every top-level key once, and under a key only
// indented lines, list items, comments and blank lines. A note that opens with a horizontal rule, or one whose block
// repeats a key, is not: per-key merging would keep one of the repeated blocks and drop the others without a record.
function plainYaml(yaml) {
  const seen = new Set();
  for (const line of lines(yaml)) {
    const match = KEY_LINE.exec(line);
    if (match) { const key = (match[1] ?? match[2] ?? match[3]).trim(); if (seen.has(key)) return false; seen.add(key); continue; }
    if (!line.trim() || /^[ \t]*#/.test(line)) continue;
    if (!seen.size || !/^(?:[ \t]+\S|-(?:[ \t]|$))/.test(line.replace(/\r?\n$/, ""))) return false;
  }
  return true;
}
const unquote = value => value.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
function keyColon(block) {
  const first = lines(block)[0] || "";
  const match = KEY_LINE.exec(first);
  return match ? match[0].length - 1 : first.indexOf(":");
}
function flowUnsafe(item) {
  const trimmed = String(item).trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)) return false;
  return /[,[\]{}]|:(?:\s|$)|(?:^|\s)#/.test(trimmed) || !trimmed;
}
// The items of a YAML flow sequence (the text between its brackets), split at the commas outside quotes. null when an
// item nests a sequence or a mapping or a quote stays open: such a list merges as one value.
function flowItems(inner) {
  const items = [];
  let current = "", quote = "";
  for (let index = 0; index < inner.length; index++) {
    const char = inner[index];
    if (quote) {
      current += char;
      if (quote === '"' && char === "\\") current += inner[++index] ?? "";
      else if (char === quote) { if (quote === "'" && inner[index + 1] === "'") current += inner[++index]; else quote = ""; }
    } else if ((char === '"' || char === "'") && !current.trim()) { quote = char; current += char; }
    else if ("[]{}".includes(char)) return null;
    else if (char === ",") { items.push(current.trim()); current = ""; }
    else current += char;
  }
  if (quote) return null;
  items.push(current.trim());
  return items.filter(Boolean);
}
function listItems(block) {
  const value = lines(block)[0].slice(keyColon(block) + 1).trim();
  if (value.startsWith("[")) {
    if (!value.endsWith("]")) return null;
    const items = flowItems(value.slice(1, -1));
    return items ? { flow: true, items } : null;
  }
  // One value on the key's line is one item. With a comma it may be several (Obsidian reads `tags: a, b` as two tags):
  // not merged as a set, so both sides' lines never join into items nobody wrote.
  if (value && !value.startsWith("#")) return value.includes(",") ? null : { flow: false, items: [value], scalar: true };
  const items = [];
  let indent = "  ";
  for (const line of lines(block).slice(1)) {
    const match = /^([ \t]*)-[ \t]+(.*?)[ \t]*\n?$/.exec(line);
    if (match) { indent = match[1]; items.push(match[2]); } else if (line.trim()) return null;
  }
  return { flow: false, items, indent };
}
function mergeList(key, base, ours, theirs) {
  const b = base ? listItems(base) : { items: [] }, o = listItems(ours), th = listItems(theirs);
  if (!b || !o || !th) return null;
  const known = item => unquote(item), inBase = new Set(b.items.map(known)), inTheirs = new Set(th.items.map(known));
  // Ours' items without those theirs removed, then theirs' additions in their order.
  const result = o.items.filter(item => !(inBase.has(known(item)) && !inTheirs.has(known(item))));
  const present = new Set(result.map(known));
  for (const item of th.items) if (!inBase.has(known(item)) && !present.has(known(item))) { result.push(item); present.add(known(item)); }
  const head = ours.slice(0, keyColon(ours) + 1), newline = ours.endsWith("\n") ? "\n" : "";
  if (!result.length) return `${head} []${newline}`;
  const oNeutral = o.scalar || (o.flow && !o.items.length);
  const useFlow = !result.some(flowUnsafe) && ((o.flow && o.items.length > 0) || (oNeutral && th.flow && th.items.length > 0));
  if (useFlow) return `${head} [${result.join(", ")}]${newline}`;
  const indent = o.indent ?? th.indent ?? "  ";
  return `${head}\n${result.map(item => `${indent}- ${item}`).join("\n")}${newline}`;
}
function scalar(block) { return block.slice(keyColon(block) + 1).trim(); }
function later(ours, theirs) {
  const a = unquote(scalar(ours)), b = unquote(scalar(theirs)), x = Date.parse(a), y = Date.parse(b);
  if (Number.isFinite(x) && Number.isFinite(y)) return y > x ? theirs : ours;
  return b > a ? theirs : ours;
}
// Where a key that leads theirs' front matter goes: after a leading preamble (comments before the first key), if any.
const firstKey = out => (out[0]?.key === "\u0000preamble" ? 1 : 0);
function mergeFrontMatter(base, ours, theirs) {
  const map = blocks => new Map(blocks.map(block => [block.key, block.text]));
  const b = map(yamlBlocks(base)), o = yamlBlocks(ours), om = map(o), th = yamlBlocks(theirs), tm = map(th);
  const out = [], conflicts = [];
  const pick = key => {
    const bv = b.get(key), ov = om.get(key), tv = tm.get(key);
    if (ov === tv) return ov;
    // A date that merges to the later one (`updated`) takes the later side even when the other side kept the base: a
    // contribution taken back on one device never undoes a change that another device made that day or later.
    if (latestKey(key) && ov !== undefined && tv !== undefined) return later(ov, tv);
    if (ov === bv) return tv;
    if (tv === bv) return ov;
    // A list that one side deleted and the other changed merges as sets: the deleting side removed every value it had,
    // so a contributor taken back (the whole Author key, when it came with them) stays gone. Nothing left: the key goes.
    if (bv !== undefined && (ov === undefined) !== (tv === undefined) && LIST_KEYS.has(key.toLowerCase())) {
      const empty = `${(ov ?? tv).slice(0, keyColon(ov ?? tv))}: []\n`, merged = mergeList(key, bv, ov ?? empty, tv ?? empty);
      if (merged !== null) return listItems(merged)?.items.length ? merged : undefined;
    }
    // Deleted on one side and changed on the other: keep the changed value.
    if (ov === undefined) return tv;
    if (tv === undefined) return ov;
    if (latestKey(key)) return later(ov, tv);
    if (LIST_KEYS.has(key.toLowerCase())) { const merged = mergeList(key, bv, ov, tv); if (merged !== null) return merged; }
    const trim = text => (text ?? "").replace(/\n$/, "");
    conflicts.push({ key, base: trim(bv), ours: trim(ov), theirs: trim(tv) });
    return ov;
  };
  const seen = new Set();
  for (const block of o) { if (seen.has(block.key)) continue; seen.add(block.key); const value = pick(block.key); if (value !== undefined) out.push({ key: block.key, text: value }); }
  // A key only theirs has goes after the key it follows on their side (not at the end), so the canonical property order
  // that both sides write survives the merge.
  let previous = null;
  for (const block of th) {
    if (!seen.has(block.key)) {
      seen.add(block.key);
      const value = pick(block.key);
      if (value !== undefined) { const at = previous === null ? -1 : out.findIndex(entry => entry.key === previous); out.splice(at >= 0 ? at + 1 : firstKey(out), 0, { key: block.key, text: value }); }
    }
    if (out.some(entry => entry.key === block.key)) previous = block.key;
  }
  let yaml = "";
  for (const block of out) {
    if (yaml && !yaml.endsWith("\n")) yaml += "\n";
    const conflict = conflicts.find(item => item.key === block.key);
    if (conflict) { conflict.from = yaml.length; conflict.to = yaml.length + block.text.replace(/\n$/, "").length; }
    yaml += block.text;
  }
  if (yaml && !yaml.endsWith("\n")) yaml += "\n";
  return { yaml, conflicts };
}

// JSON and Canvas: structural three-way merge. Objects by key, arrays of objects with an id by id, everything else whole.
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const equal = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const byId = list => Array.isArray(list) && list.every(item => isObject(item) && (typeof item.id === "string" || typeof item.id === "number"));
const MISSING = Symbol("missing");
function mergeValue(base, ours, theirs, pointer, conflicts) {
  if (equal(ours, theirs)) return ours;
  if (base !== MISSING && equal(base, ours)) return theirs;
  if (base !== MISSING && equal(base, theirs)) return ours;
  if (ours === MISSING) return theirs;
  if (theirs === MISSING) return ours;
  if (isObject(ours) && isObject(theirs) && (base === MISSING || isObject(base))) {
    const b = base === MISSING ? {} : base, result = {};
    for (const key of [...Object.keys(ours), ...Object.keys(theirs).filter(key => !Object.hasOwn(ours, key))]) {
      const value = mergeValue(Object.hasOwn(b, key) ? b[key] : MISSING, Object.hasOwn(ours, key) ? ours[key] : MISSING,
        Object.hasOwn(theirs, key) ? theirs[key] : MISSING, [...pointer, key], conflicts);
      if (value !== MISSING) result[key] = value;
    }
    return result;
  }
  if (byId(ours) && byId(theirs) && (base === MISSING || byId(base))) {
    const index = list => new Map(list.map(item => [String(item.id), item]));
    const b = base === MISSING ? new Map() : index(base), o = index(ours), th = index(theirs), result = [];
    const merged = id => mergeValue(b.has(id) ? b.get(id) : MISSING, o.has(id) ? o.get(id) : MISSING, th.has(id) ? th.get(id) : MISSING, [...pointer, { id }], conflicts);
    for (const item of ours) { const value = merged(String(item.id)); if (value !== MISSING) result.push(value); }
    // Theirs' new items go after the item they followed on their side, so a group of nodes stays together.
    let previous = null;
    for (const item of theirs) {
      const id = String(item.id);
      if (!o.has(id)) {
        const value = merged(id);
        if (value !== MISSING) {
          const at = previous === null ? -1 : result.findIndex(entry => String(entry.id) === previous);
          if (at >= 0) result.splice(at + 1, 0, value); else result.push(value);
        }
      }
      if (result.some(entry => String(entry.id) === id)) previous = id;
    }
    return result;
  }
  conflicts.push({ pointer, base: base === MISSING ? undefined : base, ours, theirs });
  return ours;
}
function jsonIndent(text) {
  const match = /\n([ \t]+)\S/.exec(text);
  if (!match) return /\n/.test(text.trim()) ? 2 : 0;
  return match[1].startsWith("\t") ? "\t" : match[1].length;
}
// Obsidian writes Canvas files with one node or edge per line; keep that layout so the next save does not rewrite the file.
function canvasText(value) {
  if (!isObject(value)) return null;
  const entry = ([key, item]) => Array.isArray(item)
    ? `\t${JSON.stringify(key)}:[${item.length ? `\n${item.map(element => `\t\t${JSON.stringify(element)}`).join(",\n")}\n\t` : ""}]`
    : `\t${JSON.stringify(key)}:${JSON.stringify(item)}`;
  return `{\n${Object.entries(value).map(entry).join(",\n")}\n}`;
}
// JSON text in the layout of an existing file: Canvas lines, tabs or spaces, compact, and its final newline.
function formatJson(value, like) {
  const indent = jsonIndent(like);
  const layout = /^\{\n\t"[^"\n]+":\[\n\t\t\{/m.test(like) || /^\{\n\t"[^"\n]+":\[\]/.test(like) ? canvasText(value) : null;
  return (layout ?? (indent ? JSON.stringify(value, null, indent) : JSON.stringify(value))) + (like.endsWith("\n") ? "\n" : "");
}
// Numbers whose text JSON.parse cannot give back (1.0, 1e3, integers past 2^53): a structural merge would rewrite them.
function unsafeNumbers(text) {
  const bare = String(text ?? "").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  return (bare.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) || []).some(token => String(Number(token)) !== token);
}
function mergeJson(base, ours, theirs) {
  if ([base, ours, theirs].some(unsafeNumbers)) return null;
  let b, o, th;
  try { b = base === null ? MISSING : JSON.parse(base); o = JSON.parse(ours); th = JSON.parse(theirs); } catch { return null; }
  const conflicts = [], value = mergeValue(b, o, th, [], conflicts), text = formatJson(value, ours);
  return { text, conflicts: conflicts.map(item => ({ pointer: item.pointer, base: item.base === undefined ? "" : JSON.stringify(item.base, null, 2),
    ours: JSON.stringify(item.ours, null, 2), theirs: JSON.stringify(item.theirs, null, 2) })) };
}

function decode(buffer) {
  if (buffer === null) return null;
  if (buffer.subarray(0, 8000).includes(0)) return undefined;
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer); } catch { return undefined; }
}
const pad = value => String(value).padStart(2, "0");
// `<name> (conflict <login> <YYYY-MM-DD HHmm>).<ext>`; the stamp is local time and never holds a colon (Windows).
function copyPath(path, login, now = new Date()) {
  const slash = path.lastIndexOf("/"), folder = path.slice(0, slash + 1), name = path.slice(slash + 1), ext = extension(path);
  const cut = ext && name.toLowerCase().endsWith(`.${ext}`) ? name.slice(0, name.length - ext.length - 1) : name, stem = cut || name;
  const who = String(login || "unknown").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `${folder}${stem} (conflict ${who} ${stamp})${ext && stem !== name ? `.${name.slice(stem.length + 1)}` : ""}`;
}
// Where a passage sits in the merged text, with the context the resolver uses to find it again after later edits.
function locate(text, from, to) {
  from = Math.min(from, text.length); to = Math.min(Math.max(from, to), text.length);
  return { line: text.slice(0, from).split("\n").length - 1, from, to, quote: text.slice(from, to),
    prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT) };
}

// mergeFile({ path, base, ours, theirs, theirsLogin?, now? }) → { content: Buffer|null, conflicts: [...], copies: [...] }.
// content null deletes the file. Conflict entries hold kind, line, from, to, quote, prefix, suffix, base, ours, theirs (and
// pointer for JSON); offsets refer to the merged text with LF line endings.
function mergeFile({ path, base = null, ours = null, theirs = null, theirsLogin = "", now = new Date() }) {
  if (ours === null && theirs === null) return { content: null, conflicts: [], copies: [] };
  if (ours === null) return { content: base !== null && theirs.equals(base) ? null : theirs, conflicts: [], copies: [] };
  if (theirs === null) return { content: base !== null && ours.equals(base) ? null : ours, conflicts: [], copies: [] };
  if (ours.equals(theirs)) return { content: ours, conflicts: [], copies: [] };
  if (base !== null && base.equals(ours)) return { content: theirs, conflicts: [], copies: [] };
  if (base !== null && base.equals(theirs)) return { content: ours, conflicts: [], copies: [] };
  const ext = extension(path), b = decode(base), o = decode(ours), th = decode(theirs);
  const binary = () => {
    const copy = copyPath(path, theirsLogin, now);
    return { content: ours, copies: [{ path: copy, content: theirs }],
      conflicts: [{ kind: "binary", line: 0, from: 0, to: 0, quote: "", prefix: "", suffix: "", base: "", ours: "", theirs: "", copyPath: copy }] };
  };
  // Git LFS pointers are binary in effect: a merged pointer names an object that does not exist.
  if (ext === "excalidraw.md" || o === undefined || th === undefined || b === undefined || [ours, theirs].some(buffer => LFS.test(buffer.subarray(0, 64).toString("latin1")))) return binary();
  // Line endings and a byte-order mark follow ours; the merge itself runs on LF text.
  const crlf = /\r\n/.test(o), bom = o.startsWith("﻿");
  const clean = text => text === null ? null : text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  // A missing final newline (Obsidian's default) would make two appends one conflicting line: merge with one on every
  // side and take it away again when ours had none.
  const finalNewline = clean(o).endsWith("\n") || clean(o) === "", withNewline = text => (text === null || text === "" || text.endsWith("\n") ? text : `${text}\n`);
  const cb = withNewline(clean(b)), co = withNewline(clean(o)), ct = withNewline(clean(th));
  const trim = text => (!finalNewline && text.endsWith("\n") ? text.slice(0, -1) : text);
  const finish = (text, conflicts) => {
    const output = (bom ? "﻿" : "") + (crlf ? text.replace(/\n/g, "\r\n") : text);
    return { content: Buffer.from(output, "utf8"), conflicts, copies: [] };
  };
  if (JSON_EXT.has(ext)) {
    const merged = mergeJson(cb, co, ct);
    if (merged) return finish(trim(merged.text), merged.conflicts.map(item => ({ kind: "json", line: 0, from: 0, to: 0, quote: item.ours, prefix: "", suffix: "", ...item })));
    // Line merge keeps every number's text; a result that is no longer JSON keeps ours whole and records theirs.
    const lined = mergeText(cb ?? syntheticBase(co, ct), co, ct, { words: false }), text = trim(lined.text);
    let valid = true;
    try { JSON.parse(text); } catch { valid = false; }
    if (valid) return finish(text, lined.conflicts.map(item => ({ kind: "json", pointer: null, ...locate(text, item.from, item.to), base: item.base, ours: item.ours, theirs: item.theirs })));
    return finish(trim(co), [{ kind: "json", pointer: null, line: 0, from: 0, to: 0, quote: "", prefix: "", suffix: "", base: cb ?? "", ours: trim(co), theirs: trim(ct) }]);
  }
  const words = !CODE.has(ext) && !JSON_EXT.has(ext);
  const baseText = cb ?? syntheticBase(co, ct);
  const fo = words && splitFrontMatter(co), ft = words && splitFrontMatter(ct);
  const fb = fo && ft ? splitFrontMatter(baseText) ?? { yaml: "", body: baseText } : null;
  // Front matter that is not plain YAML on any side merges with the body, as text.
  if (fb && [fb, fo, ft].every(part => plainYaml(part.yaml))) {
    const head = mergeFrontMatter(fb.yaml, fo.yaml, ft.yaml), body = mergeText(fb.body, fo.body, ft.body, { words });
    const prefix = `---\n${head.yaml}---\n`, text = trim(prefix + body.text);
    const conflicts = [
      ...head.conflicts.map(item => ({ kind: "frontmatter", ...locate(text, 4 + item.from, 4 + item.to), base: item.base, ours: item.ours, theirs: item.theirs })),
      ...body.conflicts.map(item => ({ kind: "text", ...locate(text, prefix.length + item.from, prefix.length + item.to), base: item.base, ours: item.ours, theirs: item.theirs })),
    ];
    return finish(text, conflicts);
  }
  const merged = mergeText(baseText, co, ct, { words }), text = trim(merged.text);
  return finish(text, merged.conflicts.map(item => ({ kind: "text", ...locate(text, item.from, item.to), base: item.base, ours: item.ours, theirs: item.theirs })));
}

module.exports = { mergeFile, mergeText, mergeTokens, mergeJson, formatJson, mergeFrontMatter, copyPath, matches, tokens, extension, anchored, plainYaml, flowItems };
