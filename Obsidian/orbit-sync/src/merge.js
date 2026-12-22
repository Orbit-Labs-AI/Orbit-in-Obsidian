"use strict";

const { diffKeys } = require("../../orbit-core/ui/diff");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const properties = require("../../orbit-collab-core/properties");
const { isObj, lf } = require("./git");

const MAX_D = 4000, CONTEXT = 64, MISSING = Symbol("missing");
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const CODE = new Set((
  "js mjs cjs ts tsx jsx css scss less py sh bash zsh ps1 bat cmd rb go rs java kt swift c h cc cpp hpp cs php pl lua r sql "
  + "yml yaml toml ini cfg conf html htm xml svg vue svelte lock gitignore gitattributes editorconfig env base"
).split(" "));
const JSON_EXT = new Set(["json", "canvas"]), TASK_REGION = "<!-- orbit-tasks:", LFS = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n/;
const LIST_KEYS = new Set(["tags", "tag", "aliases", "alias", "cssclasses", "cssclass", ...properties.SET_KEYS].map(k => k.toLowerCase()));
const DATE_KEY = /^(updated|modified|last_?modified|lastmod|date_?modified|date_?updated|updated_?at|modified_?at|mtime)$/i;
const LATEST = new Set(properties.LATEST_KEYS.map(k => k.toLowerCase()));
const latestKey = k => DATE_KEY.test(k) || LATEST.has(k.toLowerCase());
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff00-\\uffef";
const TOKEN = new RegExp(`\\n|[^\\S\\n]+|[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}_])+|[\\s\\S]`, "gu");
const tokens = text => text.match(TOKEN) || [];
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const join = parts => parts.join("");
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const extension = path => {
  const n = String(path).split("/").at(-1).toLowerCase();
  if (n.endsWith(".excalidraw.md")) return "excalidraw.md";
  const d = n.lastIndexOf(".");
  return d > 0 ? n.slice(d + 1) : d === 0 ? n.slice(1) : "";
};

function slidDown(hunks, a, b) {
  let endA = a.length, endB = b.length;
  return hunks.map(h => ({ ...h })).reverse().map(h => {
    const slides = () => (h.a0 === h.a1 ? b[h.b0] === b[h.b1] : h.b0 === h.b1 && a[h.a0] === a[h.a1]);
    while (h.a1 < endA && h.b1 < endB && slides()) { h.a0++; h.a1++; h.b0++; h.b1++; }
    endA = h.a0; endB = h.b0;
    return h;
  }).reverse();
}

function matches(a, b) {
  const pairs = [];
  let i = 0, j = 0;
  for (const h of slidDown(diffKeys(a, b, MAX_D), a, b)) {
    while (i < h.a0 && j < h.b0) pairs.push([i++, j++]);
    i = h.a1;
    j = h.b1;
  }
  while (i < a.length && j < b.length) pairs.push([i++, j++]);
  return pairs;
}

function chunks(base, ours, theirs) {
  const mo = new Array(base.length), mt = new Array(base.length), res = [];
  for (const [i, j] of matches(base, ours)) mo[i] = j;
  for (const [i, k] of matches(base, theirs)) mt[i] = k;
  for (let i = 0, j = 0, k = 0;;) {
    if (i < base.length && mo[i] === j && mt[i] === k) {
      const last = res.at(-1);
      if (last?.stable) last.items.push(base[i]);
      else res.push({ stable: true, items: [base[i]] });
      i++; j++; k++;
      continue;
    }
    let next = i;
    while (next < base.length && (mo[next] === undefined || mt[next] === undefined)) next++;
    const endJ = next < base.length ? mo[next] : ours.length, endK = next < base.length ? mt[next] : theirs.length;
    if (next > i || endJ > j || endK > k) res.push({ stable: false, base: base.slice(i, next), ours: ours.slice(j, endJ), theirs: theirs.slice(k, endK) });
    if (next >= base.length) break;
    i = next; j = endJ; k = endK;
  }
  return res;
}

const holds = (all, part) => all.some((_, at) => at + part.length <= all.length && part.every((v, i) => v === all[at + i]));
const settle = c => (same(c.ours, c.base) || same(c.ours, c.theirs) ? c.theirs : same(c.theirs, c.base) ? c.ours : null);
const STOP = /^[。！？；\n]$/, STOP_ASCII = /^[.!?;]$/;

function anchored(items) {
  let solid = 0;
  for (let i = 0; i < items.length; i++) {
    const t = items[i];
    if (STOP.test(t) || (STOP_ASCII.test(t) && i + 1 < items.length && /^\s/.test(items[i + 1]))) return true;
    if (/\S/.test(t)) solid++;
  }
  return solid >= 2;
}

function mergeTokens(base, ours, theirs) {
  let text = "", clean = true, last = "", between = [];
  for (const c of chunks(tokens(base), tokens(ours), tokens(theirs))) {
    if (c.stable) { text += join(c.items); between.push(...c.items); continue; }
    const s = settle(c);
    if (!s) { clean = false; text += join(c.ours); last = ""; between = []; continue; }
    const side = same(c.ours, c.theirs) ? "" : same(c.theirs, c.base) ? "ours" : "theirs";
    if (side && last && side !== last && !anchored(between)) return { text: ours, clean: false };
    if (side) { last = side; between = []; }
    text += join(s);
  }
  return { text, clean };
}

function fenceAfter(open, text) {
  for (const raw of lines(text)) {
    const l = raw.replace(/\r?\n$/, "");
    open = !open ? parseFenceOpen(l) : isFenceClose(l, open) ? null : open;
  }
  return open;
}
const hasFence = text => (text.includes("`") || text.includes("~")) && lines(text).some(raw => {
  const l = raw.replace(/\r?\n$/, "");
  return Boolean(parseFenceOpen(l)) || /^ {0,3}(?:`{3,}|~{3,})[ \t]*$/.test(l);
});

function mergeText(base, ours, theirs, { words = true } = {}) {
  let text = "", fence = null;
  const conflicts = [];
  const add = part => { text += part; if (words && (fence || part.includes("`") || part.includes("~"))) fence = fenceAfter(fence, part); };
  for (const c of chunks(lines(base), lines(ours), lines(theirs))) {
    if (c.stable) { add(join(c.items)); continue; }
    const s = settle(c);
    if (s) { add(join(s)); continue; }
    const hunk = { base: join(c.base), ours: join(c.ours), theirs: join(c.theirs) };
    const prose = words && !fence && ![hunk.base, hunk.ours, hunk.theirs].some(hasFence);
    if (prose && !c.base.length && hunk.ours.endsWith("\n") && hunk.theirs.endsWith("\n")) {
      add(holds(c.ours, c.theirs) ? hunk.ours : holds(c.theirs, c.ours) ? hunk.theirs : hunk.ours + hunk.theirs);
      continue;
    }
    const m = prose ? mergeTokens(hunk.base, hunk.ours, hunk.theirs) : null;
    if (m?.clean) { add(m.text); continue; }
    const kept = m ? m.text : hunk.ours;
    conflicts.push({ from: text.length, to: text.length + kept.length, base: hunk.base, ours: kept, theirs: hunk.theirs });
    add(kept);
  }
  return { text, conflicts };
}

const syntheticBase = (ours, theirs) => { const a = lines(ours); return join(matches(a, lines(theirs)).map(([i]) => a[i])); };
const splitFrontMatter = text => { const m = /^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)/.exec(text); return m ? { yaml: m[1] || "", body: text.slice(m[0].length) } : null; };
const KEY_LINE = /^(?:"([^"]+)"|'([^']+)'|([^\s#:'"\-[{][^:]*?|-[^\s:][^:]*?))[ \t]*:(?=[ \t\r\n]|$)/;
const unquote = v => v.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
const keyColon = b => { const first = lines(b)[0] || "", m = KEY_LINE.exec(first); return m ? m[0].length - 1 : first.indexOf(":"); };

function yamlBlocks(yaml) {
  const blocks = [];
  for (const l of lines(yaml)) {
    const m = KEY_LINE.exec(l);
    if (m) blocks.push({ key: (m[1] ?? m[2] ?? m[3]).trim(), text: l });
    else if (blocks.length) blocks.at(-1).text += l;
    else blocks.push({ key: "\u0000preamble", text: l });
  }
  return blocks;
}

function plainYaml(yaml) {
  const seen = new Set();
  for (const l of lines(yaml)) {
    const m = KEY_LINE.exec(l);
    if (m) {
      const k = (m[1] ?? m[2] ?? m[3]).trim();
      if (seen.has(k)) return false;
      seen.add(k);
      continue;
    }
    if (!l.trim() || /^[ \t]*#/.test(l)) continue;
    if (!seen.size || !/^(?:[ \t]+\S|-(?:[ \t]|$))/.test(l.replace(/\r?\n$/, ""))) return false;
  }
  return true;
}

function flowUnsafe(item) {
  const s = String(item).trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) return false;
  return /[,[\]{}]|:(?:\s|$)|(?:^|\s)#/.test(s) || !s;
}

function flowItems(inner) {
  const items = [];
  let cur = "", q = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (q) {
      cur += ch;
      if (q === '"' && ch === "\\") cur += inner[++i] ?? "";
      else if (ch === q) { if (q === "'" && inner[i + 1] === "'") cur += inner[++i]; else q = ""; }
    } else if ((ch === '"' || ch === "'") && !cur.trim()) { q = ch; cur += ch; }
    else if ("[]{}".includes(ch)) return null;
    else if (ch === ",") { items.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  if (q) return null;
  items.push(cur.trim());
  return items.filter(Boolean);
}

function listItems(block) {
  const ls = lines(block), v = ls[0].slice(keyColon(block) + 1).trim();
  if (v.startsWith("[")) { const items = v.endsWith("]") ? flowItems(v.slice(1, -1)) : null; return items ? { flow: true, items } : null; }
  if (v && !v.startsWith("#")) return v.includes(",") ? null : { flow: false, items: [v], scalar: true };
  const items = [];
  let indent = "  ";
  for (const l of ls.slice(1)) {
    const m = /^([ \t]*)-[ \t]+(.*?)[ \t]*\n?$/.exec(l);
    if (m) { indent = m[1]; items.push(m[2]); }
    else if (l.trim()) return null;
  }
  return { flow: false, items, indent };
}

function mergeList(base, ours, theirs) {
  const b = base ? listItems(base) : { items: [] }, o = listItems(ours), th = listItems(theirs);
  if (!b || !o || !th) return null;
  const inBase = new Set(b.items.map(unquote)), inTheirs = new Set(th.items.map(unquote));
  const res = o.items.filter(x => !(inBase.has(unquote(x)) && !inTheirs.has(unquote(x))));
  const present = new Set(res.map(unquote));
  for (const x of th.items) if (!inBase.has(unquote(x)) && !present.has(unquote(x))) { res.push(x); present.add(unquote(x)); }
  const head = ours.slice(0, keyColon(ours) + 1), nl = ours.endsWith("\n") ? "\n" : "";
  if (!res.length) return `${head} []${nl}`;
  const oNeutral = o.scalar || (o.flow && !o.items.length);
  if (!res.some(flowUnsafe) && ((o.flow && o.items.length > 0) || (oNeutral && th.flow && th.items.length > 0))) return `${head} [${res.join(", ")}]${nl}`;
  return `${head}\n${res.map(x => `${o.indent ?? th.indent ?? "  "}- ${x}`).join("\n")}${nl}`;
}

function later(ours, theirs) {
  const a = unquote(ours.slice(keyColon(ours) + 1).trim()), b = unquote(theirs.slice(keyColon(theirs) + 1).trim());
  const x = Date.parse(a), y = Date.parse(b);
  return (Number.isFinite(x) && Number.isFinite(y) ? y > x : b > a) ? theirs : ours;
}

function mergeOrdered(oursKeys, theirsKeys, pick, keyOf, fallbackIdx) {
  const out = [], seen = new Set();
  for (const k of oursKeys) {
    if (seen.has(k)) continue;
    seen.add(k);
    const v = pick(k);
    if (v !== MISSING) out.push(v);
  }
  let prev = null;
  for (const k of theirsKeys) {
    if (!seen.has(k)) {
      seen.add(k);
      const v = pick(k);
      if (v !== MISSING) {
        const at = prev === null ? -1 : out.findIndex(e => keyOf(e) === prev);
        out.splice(at >= 0 ? at + 1 : fallbackIdx(out), 0, v);
      }
    }
    if (out.some(e => keyOf(e) === k)) prev = k;
  }
  return out;
}

function mergeFrontMatter(base, ours, theirs) {
  const toMap = bs => new Map(bs.map(b => [b.key, b.text]));
  const b = toMap(yamlBlocks(base)), o = yamlBlocks(ours), om = toMap(o), th = yamlBlocks(theirs), tm = toMap(th);
  const conflicts = [];
  const pick = key => {
    const bv = b.get(key), ov = om.get(key), tv = tm.get(key);
    if (ov === tv) return ov;
    if (latestKey(key) && ov !== undefined && tv !== undefined) return later(ov, tv);
    if (ov === bv) return tv;
    if (tv === bv) return ov;
    if (bv !== undefined && (ov === undefined) !== (tv === undefined) && LIST_KEYS.has(key.toLowerCase())) {
      const empty = `${(ov ?? tv).slice(0, keyColon(ov ?? tv))}: []\n`;
      const m = mergeList(bv, ov ?? empty, tv ?? empty);
      if (m !== null) return listItems(m)?.items.length ? m : undefined;
    }
    if (ov === undefined) return tv;
    if (tv === undefined) return ov;
    if (LIST_KEYS.has(key.toLowerCase())) { const m = mergeList(bv, ov, tv); if (m !== null) return m; }
    const trim = s => (s ?? "").replace(/\n$/, "");
    conflicts.push({ key, base: trim(bv), ours: trim(ov), theirs: trim(tv) });
    return ov;
  };
  const out = mergeOrdered(
    o.map(x => x.key), th.map(x => x.key),
    k => { const v = pick(k); return v === undefined ? MISSING : { key: k, text: v }; },
    e => e.key, list => (list[0]?.key === "\u0000preamble" ? 1 : 0),
  );
  let yaml = "";
  for (const blk of out) {
    if (yaml && !yaml.endsWith("\n")) yaml += "\n";
    const c = conflicts.find(x => x.key === blk.key);
    if (c) { c.from = yaml.length; c.to = yaml.length + blk.text.replace(/\n$/, "").length; }
    yaml += blk.text;
  }
  return { yaml: yaml && !yaml.endsWith("\n") ? `${yaml}\n` : yaml, conflicts };
}

function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const arr = Array.isArray(a);
  if (arr !== Array.isArray(b)) return false;
  if (arr) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
}

function byId(list) {
  if (!Array.isArray(list)) return false;
  const seen = new Set();
  for (const x of list) {
    if (!isObj(x) || (typeof x.id !== "string" && typeof x.id !== "number")) return false;
    const k = String(x.id);
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

function mergeValue(base, ours, theirs, ptr, conflicts) {
  if (equal(ours, theirs)) return ours;
  if (base !== MISSING && equal(base, ours)) return theirs;
  if (base !== MISSING && equal(base, theirs)) return ours;
  if (ours === MISSING) return theirs;
  if (theirs === MISSING) return ours;
  if (isObj(ours) && isObj(theirs) && (base === MISSING || isObj(base))) {
    const b = base === MISSING ? {} : base, res = {};
    const val = (o, k) => (Object.hasOwn(o, k) ? o[k] : MISSING);
    for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
      const v = mergeValue(val(b, k), val(ours, k), val(theirs, k), [...ptr, k], conflicts);
      if (v !== MISSING) res[k] = v;
    }
    return res;
  }
  if (byId(ours) && byId(theirs) && (base === MISSING || byId(base))) {
    const idx = l => new Map(l.map(x => [String(x.id), x]));
    const b = base === MISSING ? new Map() : idx(base), o = idx(ours), th = idx(theirs);
    const get = (m, id) => (m.has(id) ? m.get(id) : MISSING);
    return mergeOrdered(
      ours.map(x => String(x.id)), theirs.map(x => String(x.id)),
      id => mergeValue(get(b, id), get(o, id), get(th, id), [...ptr, { id }], conflicts),
      e => String(e.id), list => list.length,
    );
  }
  conflicts.push({ pointer: ptr, base: base === MISSING ? undefined : base, ours, theirs });
  return ours;
}

function formatJson(value, like) {
  const m = /\n([ \t]+)\S/.exec(like), indent = !m ? (/\n/.test(like.trim()) ? 2 : 0) : m[1][0] === "\t" ? "\t" : m[1].length;
  let layout = null;
  if (isObj(value) && (/^\{\n\t"[^"\n]+":\[\n\t\t\{/m.test(like) || /^\{\n\t"[^"\n]+":\[\]/.test(like))) {
    const row = ([k, v]) => (Array.isArray(v)
      ? `\t${JSON.stringify(k)}:[${v.length ? `\n${v.map(e => `\t\t${JSON.stringify(e)}`).join(",\n")}\n\t` : ""}]`
      : `\t${JSON.stringify(k)}:${JSON.stringify(v)}`);
    layout = `{\n${Object.entries(value).map(row).join(",\n")}\n}`;
  }
  return (layout ?? (indent ? JSON.stringify(value, null, indent) : JSON.stringify(value))) + (like.endsWith("\n") ? "\n" : "");
}

const unsafeNumbers = text => (String(text ?? "").replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) || []).some(t => String(Number(t)) !== t);

function mergeJson(base, ours, theirs) {
  if ([base, ours, theirs].some(unsafeNumbers)) return null;
  let b, o, th;
  try { b = base === null ? MISSING : JSON.parse(base); o = JSON.parse(ours); th = JSON.parse(theirs); } catch { return null; }
  const conflicts = [], val = mergeValue(b, o, th, [], conflicts);
  return {
    text: formatJson(val, ours),
    conflicts: conflicts.map(x => ({
      pointer: x.pointer, base: x.base === undefined ? "" : JSON.stringify(x.base, null, 2),
      ours: JSON.stringify(x.ours, null, 2), theirs: JSON.stringify(x.theirs, null, 2),
    })),
  };
}

function decode(buf) {
  if (buf === null) return null;
  if (buf.subarray(0, 8000).includes(0)) return undefined;
  try { return UTF8_FATAL.decode(buf); } catch { return undefined; }
}
const pad = v => String(v).padStart(2, "0");

function aroundMark(path) {
  const slash = path.lastIndexOf("/"), name = path.slice(slash + 1), ext = extension(path);
  const stem = (ext && name.toLowerCase().endsWith(`.${ext}`) ? name.slice(0, name.length - ext.length - 1) : name) || name;
  return [`${path.slice(0, slash + 1)}${stem} (conflict `, `)${ext && stem !== name ? `.${name.slice(stem.length + 1)}` : ""}`];
}

function copyPath(path, login, now = new Date()) {
  const [before, after] = aroundMark(path);
  const who = String(login || "unknown").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `${before}${who} ${stamp}${after}`;
}

function isCopyOf(copy, path) {
  const [before, after] = aroundMark(path);
  return copy.startsWith(before) && copy.endsWith(after) && /^[^/]+ \d{4}-\d\d-\d\d \d{4}$/.test(copy.slice(before.length, copy.length - after.length));
}

function passageAt(text, from, to) {
  return {
    from, to, quote: text.slice(from, to),
    prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT),
  };
}

function locate(text, from, to) {
  from = Math.min(from, text.length);
  to = Math.min(Math.max(from, to), text.length);
  return { line: text.slice(0, from).split("\n").length - 1, ...passageAt(text, from, to) };
}
const mkConflict = (kind, extra = {}) => ({ kind, line: 0, from: 0, to: 0, quote: "", prefix: "", suffix: "", base: "", ours: "", theirs: "", ...extra });

function mergeNote(base, ours, theirs, { words = true } = {}) {
  const baseText = base ?? syntheticBase(ours, theirs), fo = words && splitFrontMatter(ours), ft = words && splitFrontMatter(theirs);
  const fb = (fo || ft) && splitFrontMatter(baseText), added = !fb && Boolean(fo) !== Boolean(ft);
  const parts = fo && ft ? [fb ?? { yaml: "", body: baseText }, fo, ft] : null;
  const separate = added || parts?.every(p => plainYaml(p.yaml));
  const head = added ? { yaml: (fo || ft).yaml, conflicts: [] }
    : separate ? mergeFrontMatter(...parts.map(p => p.yaml)) : { yaml: "", conflicts: [] };
  const body = separate ? mergeText(fb?.body ?? baseText, fo?.body ?? ours, ft?.body ?? theirs, { words }) : mergeText(baseText, ours, theirs, { words });
  const pre = separate ? `---\n${head.yaml}---\n` : "";
  const placed = (kind, list, at) => list.map(x => ({ kind, from: at + x.from, to: at + x.to, base: x.base, ours: x.ours, theirs: x.theirs }));
  return { text: pre + body.text, conflicts: [...placed("frontmatter", head.conflicts, 4), ...placed("text", body.conflicts, pre.length)] };
}

function mergeFile({ path, base = null, ours = null, theirs = null, theirsLogin = "", now = new Date() }) {
  if (ours === null && theirs === null) return { content: null, conflicts: [], copies: [] };
  if (ours === null) return { content: base !== null && theirs.equals(base) ? null : theirs, conflicts: [], copies: [] };
  if (theirs === null) return { content: base !== null && ours.equals(base) ? null : ours, conflicts: [], copies: [] };
  if (ours.equals(theirs) || (base !== null && base.equals(theirs))) return { content: ours, conflicts: [], copies: [] };
  if (base !== null && base.equals(ours)) return { content: theirs, conflicts: [], copies: [] };
  const ext = extension(path), b = decode(base), o = decode(ours), th = decode(theirs);
  if (ext === "excalidraw.md" || o === undefined || th === undefined || b === undefined || [ours, theirs].some(buf => LFS.test(buf.subarray(0, 64).toString("latin1")))) {
    const copy = copyPath(path, theirsLogin, now);
    return { content: ours, copies: [{ path: copy, content: theirs }], conflicts: [mkConflict("binary", { copyPath: copy })] };
  }
  const crlf = /\r\n/.test(o), bom = o.startsWith("\uFEFF"), clean = s => (s === null ? null : lf(s));
  const co0 = clean(o), finalNl = co0.endsWith("\n") || co0 === "", withNl = s => (s === null || s === "" || s.endsWith("\n") ? s : `${s}\n`);
  const texts = [withNl(clean(b)), withNl(co0), withNl(clean(th))], trim = s => (!finalNl && s.endsWith("\n") ? s.slice(0, -1) : s);
  const [cb, co, ct] = ext === "md" && texts[0]?.includes("|orbit-review-") ? require("./review-merge").alignReviewBanners(texts) : texts;
  const finish = (text, conflicts) => ({ content: Buffer.from((bom ? "\uFEFF" : "") + (crlf ? text.replace(/\n/g, "\r\n") : text), "utf8"), conflicts, copies: [] });
  if (JSON_EXT.has(ext)) {
    const m = mergeJson(cb, co, ct);
    if (m) return finish(trim(m.text), m.conflicts.map(x => mkConflict("json", { quote: x.ours, ...x })));
    const lined = mergeText(cb ?? syntheticBase(co, ct), co, ct, { words: false }), text = trim(lined.text);
    try { JSON.parse(text); return finish(text, lined.conflicts.map(x => mkConflict("json", { pointer: null, ...locate(text, x.from, x.to), base: x.base, ours: x.ours, theirs: x.theirs }))); }
    catch { return finish(trim(co), [mkConflict("json", { pointer: null, base: cb ?? "", ours: trim(co), theirs: trim(ct) })]); }
  }
  const words = !CODE.has(ext), tasks = words && [co, ct].every(s => s.includes(TASK_REGION));
  const m = (tasks && require("../../orbit-core/collab/task-note-merge").mergeTaskNotes(cb, co, ct, { path, mergeNote, mergeText, matches })) || mergeNote(cb, co, ct, { words });
  const text = trim(m.text);
  return finish(text, m.conflicts.map(({ kind, from, to, ...x }) => mkConflict(kind, { ...locate(text, from, to), ...x })));
}

module.exports = { mergeFile, mergeNote, mergeText, passageAt, formatJson, mergeFrontMatter, copyPath, isCopyOf, matches, tokens, extension };
