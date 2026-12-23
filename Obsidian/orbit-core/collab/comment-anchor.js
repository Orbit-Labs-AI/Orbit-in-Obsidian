"use strict";

const { closesFrontmatter } = require("../markdown/frontmatter");
const { digest } = require("../markdown/markdown");
const { safePath, excludedFolderPath, archivedPath } = require("../storage/vault-paths");
const editionRules = () => require("../runtime/comment-edition");
const { UUID_RE: UUID } = require("../runtime/ids");

const HASH = /^[0-9a-f]{64}$/;
const ANCHOR_KEYS = ["documentHash", "documentKey", "from", "kind", "path", "prefix", "quote", "suffix", "textHash", "to"];
const ANCHOR_KEY_STR = ANCHOR_KEYS.join(",");
const ANCHOR_CONTEXT = 64, MAX_HITS = 200, SHORT_QUOTE = 12, MIN_CONTEXT = 4, CLEAR_LEAD = 3, SIMILAR = 0.5, LIKENESS = 24, MAX_PAIRS = 400, STRONG = 8;
const EVIDENCE_MIN = 18, OWN_SHARE = 0.6, SPAN_SLACK = 3, ALIGNED = 6, KEEP = 0.75;
const TAILS = [32, 24, 16, 12, 8, 6], SKIPS = [0, 8, 16], EDGE = [24, 16, 12, 8, 6, 4, 3];
const RANK = { selected: 3, mapped: 2, confirmed: 1 };
const HEADING_LINE = /(?:^|\n)[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/, HEADING_INSIDE = /\n[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/;
const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
const TOKEN = new RegExp(`[${CJK}]+|(?:(?![${CJK}])[\\p{L}\\p{N}_])+`, "gu");
const CJK_RUN = new RegExp(`^[${CJK}]`, "u"), CJK_CHAR = new RegExp(`[${CJK}]`, "u");
const OWN_UNIT = new RegExp(`[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}_])+`, "gu");
const DOC_CACHE_MAX = 32, DOC_CACHE_MAX_LEN = 262144, DOC_CACHE_MAX_CHARS = 4 * 1024 * 1024;
const LARGE_DOC_MAX_LEN = 2 * 1024 * 1024, LARGE_DOC_CACHE_MAX = 4, ANCHOR_RES_CACHE_MAX = 512;

const normalized = text => (text.indexOf("\r") === -1 && text.charCodeAt(0) !== 0xfeff ? text : text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, ""));
const excludedNote = path => { const { edition, excludedIn } = editionRules(), ed = edition(); return ed ? excludedIn(path, ed) : excludedFolderPath(path); };
const archivedNote = (path, app = null) => { const { edition, archivedIn } = editionRules(), ed = edition(); return ed ? archivedIn(path, app, ed) : archivedPath(path, app); };
const commentPath = path => safePath(path, "md", { excluded: excludedNote });

let nextAnchorId = 1;
const validatedAnchors = new WeakMap();
function getValidatedMeta(a) {
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  const c = validatedAnchors.get(a);
  return c && Object.keys(a).length === 10 && ANCHOR_KEYS.every(k => c[k] === a[k]) ? c : null;
}

function validateAnchor(a) {
  if (getValidatedMeta(a)) return a;
  if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).sort().join(",") !== ANCHOR_KEY_STR
    || !commentPath(a.path) || !HASH.test(a.documentHash) || !HASH.test(a.textHash)
    || !(a.documentKey === "" || UUID.test(a.documentKey)) || (a.kind !== "document" && a.kind !== "range")
    || !Number.isInteger(a.from) || !Number.isInteger(a.to) || a.from < 0 || a.to < a.from || a.to > 1048576
    || ["quote", "prefix", "suffix"].some(k => typeof a[k] !== "string" || a[k].includes("\0"))
    || a.quote.length > 4000 || a.prefix.length > ANCHOR_CONTEXT || a.suffix.length > ANCHOR_CONTEXT) throw new Error("Invalid document comment anchor.");
  if (a.kind === "document" ? a.from || a.to || a.quote || a.prefix || a.suffix : !a.quote.trim() || a.to - a.from !== a.quote.length) throw new Error("Invalid document comment range.");
  validatedAnchors.set(a, { id: nextAnchorId++, hash: "", ...a });
  return a;
}

function cutAt(text, at) {
  const end = Math.max(0, Math.min(text.length, at));
  return text.codePointAt(end - 1) > 0xffff ? end - 1 : end;
}

function safeSlice(text, start, end) {
  const from = Math.max(0, start);
  return text.slice(text.codePointAt(from - 1) > 0xffff ? from + 1 : from, cutAt(text, end));
}

function captureAnchor(path, raw, { from = 0, to = 0, documentKey = "" } = {}) {
  const text = normalized(raw), kind = from === to ? "document" : "range", r = kind === "range";
  if (to > text.length) throw new Error("Selection is outside the saved document.");
  return validateAnchor({
    kind, path, documentKey, documentHash: digest(raw), textHash: digest(text),
    from: r ? from : 0, to: r ? to : 0, quote: r ? text.slice(from, to) : "",
    prefix: r ? safeSlice(text, from - ANCHOR_CONTEXT, from) : "", suffix: r ? safeSlice(text, to, to + ANCHOR_CONTEXT) : "",
  });
}

function weightedLength(text) {
  const s = String(text || "");
  let score = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x2e80) score++;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) { score += CJK_CHAR.test(s.slice(i, i + 2)) ? 3 : 1; i++; }
    else score += CJK_CHAR.test(s[i]) ? 3 : 1;
  }
  return score;
}

function cjkSimilarity(a, b) {
  const ca = Array.from(String(a || "").replace(/\s+/g, "")), cb = Array.from(String(b || "").replace(/\s+/g, ""));
  if (!ca.length || !cb.length) return 0;
  const counts = new Map();
  for (const ch of ca) counts.set(ch, (counts.get(ch) || 0) + 1);
  let shared = 0;
  for (const ch of cb) { const n = counts.get(ch) || 0; if (n > 0) { shared++; counts.set(ch, n - 1); } }
  return 2 * shared / (ca.length + cb.length);
}

const makeCache = max => ({ map: new Map(), chars: 0, max });
const docCache = makeCache(DOC_CACHE_MAX), largeDocCache = makeCache(LARGE_DOC_CACHE_MAX), lineStartsCache = makeCache(DOC_CACHE_MAX);
function cacheGet(c, key) { const v = c.map.get(key); if (v !== undefined) { c.map.delete(key); c.map.set(key, v); } return v; }
function cacheSet(c, key, val) {
  c.map.set(key, val); c.chars += key.length;
  for (const old of c.map.keys()) {
    if ((c.map.size <= c.max && c.chars <= DOC_CACHE_MAX_CHARS) || old === key) break;
    c.map.delete(old); c.chars -= old.length;
  }
  return val;
}

function buildLineStarts(text) {
  let n = 1; for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  const arr = new Int32Array(n); let idx = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) arr[idx++] = i + 1;
  return arr;
}
const getLineStarts = text => text.length > DOC_CACHE_MAX_LEN ? buildLineStarts(text) : cacheGet(lineStartsCache, text) ?? cacheSet(lineStartsCache, text, buildLineStarts(text));
function makeDoc(raw, knownHash) {
  const text = normalized(raw), hash = text === raw && HASH.test(knownHash) ? knownHash : digest(text);
  return { raw, text, hash, matterEnd: frontMatterEnd(text), lineStarts: null, resolutions: new Map() };
}
function docOf(raw, knownHash = "") {
  const small = raw.length <= DOC_CACHE_MAX_LEN;
  if (!small && raw.length > LARGE_DOC_MAX_LEN) return makeDoc(raw, knownHash);
  const c = small ? docCache : largeDocCache;
  return cacheGet(c, raw) || cacheSet(c, raw, makeDoc(raw, knownHash));
}

const canonical = v => v && typeof v === "object" ? (Array.isArray(v) ? v.map(canonical) : Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]))) : v;
function anchorHash(a) {
  let meta = getValidatedMeta(a);
  if (!meta) { try { validateAnchor(a); meta = getValidatedMeta(a); } catch { meta = null; } }
  if (meta) return (meta.hash ||= digest(JSON.stringify(canonical(a))));
  return digest(JSON.stringify(canonical(a)));
}
function lineIndexIn(starts, len, offset) {
  if (offset <= 0 || !len) return 0;
  if (offset >= len) return starts.length - 1;
  let lo = 0, hi = starts.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (starts[mid] <= offset) lo = mid + 1; else hi = mid; }
  return lo - 1;
}
const lineAt = (text, off) => off <= 0 || !text ? 0 : lineIndexIn(getLineStarts(text), text.length, off);
const entryLineAt = (e, off) => off <= 0 || !e.text ? 0 : lineIndexIn((e.lineStarts ??= getLineStarts(e.text)), e.text.length, off);
const commonSuffix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
const commonPrefix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
function frontMatterEnd(text) {
  if (!text.startsWith("---\n")) return 0;
  for (let pos = 4; pos <= text.length;) {
    const nl = text.indexOf("\n", pos), end = nl === -1 ? text.length : nl;
    if (closesFrontmatter(text.slice(pos, end))) return end;
    if (nl === -1) break;
    pos = nl + 1;
  }
  return 0;
}
const plausibleGap = (text, from, to, basis, matterEnd) =>
  !(matterEnd && from < matterEnd && to > matterEnd && !basis.quote.includes("\n---"))
  && (!HEADING_INSIDE.test((from === 0 || text[from - 1] === "\n" ? "\n" : "") + text.slice(from, to)) || HEADING_LINE.test(basis.quote));

function tokenList(text, base = 0) {
  const out = [];
  for (const m of text.matchAll(TOKEN)) {
    const v = m[0], at = base + m.index;
    if (!CJK_RUN.test(v)) { out.push({ value: v, from: at, to: at + v.length }); continue; }
    const chars = Array.from(v);
    if (chars.length === 1) { out.push({ value: v, from: at, to: at + v.length }); continue; }
    for (let i = 0, off = at; i + 1 < chars.length; off += chars[i].length, i++) out.push({ value: chars[i] + chars[i + 1], from: off, to: off + chars[i].length + chars[i + 1].length });
  }
  return out;
}
const bag = tokens => { const counts = new Map(); for (const tk of tokens) counts.set(tk.value, (counts.get(tk.value) || 0) + 1); return { counts, size: tokens.length }; };
function likeness(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const [v, c] of b.counts) shared += Math.min(c, a.counts.get(v) || 0);
  return 2 * shared / (a.size + b.size);
}
function attached(entry, from, to, exact, strong = exact) {
  const res = { status: "attached", from, to, line: entryLineAt(entry, from), exact, quote: entry.text.slice(from, to), strong };
  if (to === from) res.deleted = true;
  return res;
}
const validBasis = (b, hash) => Boolean(b) && typeof b === "object" && Number.isInteger(b.from) && Number.isInteger(b.to) && b.from >= 0 && b.to >= b.from
  && ["quote", "prefix", "suffix", "textHash"].every(k => typeof b[k] === "string") && b.to - b.from === b.quote.length && (b.anchorHash === undefined || b.anchorHash === hash);

function hitsOf(text, needle, keepLast) {
  const hits = [];
  for (let at = text.indexOf(needle); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(needle, at + 1)) hits.push(at);
  return { hits: hits.filter((at, i) => keepLast ? hits[i + 1] !== at + 1 : hits[i - 1] !== at - 1), overflow: hits.length >= MAX_HITS };
}

function contextEdges(text, edge, isPrefix) {
  if (!edge) return { list: [{ at: isPrefix ? 0 : text.length, size: 0 }], overflow: false };
  const tails = CJK_CHAR.test(edge) ? [...TAILS, 4] : TAILS;
  for (const skip of SKIPS) for (const size of tails) {
    if (size + skip > edge.length) continue;
    const piece = isPrefix ? edge.slice(edge.length - size - skip, edge.length - skip) : edge.slice(skip, skip + size);
    if (size < TAILS.at(-1) && weightedLength(piece) < SHORT_QUOTE) continue;
    const found = hitsOf(text, piece, isPrefix);
    if (found.overflow) return { list: [], overflow: false };
    if (found.hits.length) {
      const w = weightedLength(piece);
      return { list: found.hits.map(at => ({ at: isPrefix ? at + size + skip : Math.max(0, at - skip), size: w })), overflow: false };
    }
  }
  const ok = edge.length < tails.at(-1) && (isPrefix ? text.startsWith(edge) : text.endsWith(edge));
  return { list: ok ? [{ at: isPrefix ? edge.length : text.length - edge.length, size: weightedLength(edge) }] : [], overflow: false };
}

function trimmed(text, from, to, quote) {
  if (!/^\s/.test(quote)) while (from < to && /\s/.test(text[from])) from++;
  if (!/\s$/.test(quote)) while (to > from && /\s/.test(text[to - 1])) to--;
  return [from, to];
}
function aligned(text, from, to, quote) {
  const gap = text.slice(from, to), keep = Math.ceil(quote.length * KEEP), cjk = CJK_CHAR.test(quote);
  if (gap === quote || (!cjk && quote.length < ALIGNED) || quote.length < 2) return [from, to];
  const edges = cjk ? [...EDGE, 2] : EDGE, minMatch = cjk ? 2 : ALIGNED;
  let start = 0, end = gap.length;
  const scan = (isEnd, common) => {
    if (common >= minMatch) return;
    for (const sz of edges) {
      if (sz > quote.length) continue;
      const piece = isEnd ? quote.slice(-sz) : quote.slice(0, sz);
      if (sz < 3 && !CJK_CHAR.test(piece)) continue;
      const at = isEnd ? gap.lastIndexOf(piece) : gap.indexOf(piece);
      if (at === -1) continue;
      if (isEnd) { if (at + sz < gap.length && at + sz - start >= keep) end = at + sz; }
      else if (at > 0 && gap.length - at >= keep) start = at;
      break;
    }
  };
  scan(false, commonPrefix(gap, quote));
  scan(true, commonSuffix(gap, quote));
  return start === 0 && end === gap.length ? [from, to] : trimmed(text, from + start, from + end, quote);
}

function approximate(text, basis, quote, edge, forward) {
  if (!quote.size) return null;
  const cjkShort = CJK_CHAR.test(basis.quote) && basis.quote.trim().length < SHORT_QUOTE, reach = 2 * basis.quote.length + 200;
  let region = forward ? text.slice(edge, edge + reach) : text.slice(Math.max(0, edge - reach), edge), base = forward ? edge : edge - region.length;
  if (!HEADING_LINE.test(basis.quote)) {
    if (forward) { const cut = region.search(HEADING_INSIDE); if (cut !== -1) region = region.slice(0, cut); }
    else { let cut = -1; for (const m of region.matchAll(/(?:^|\n)[ \t]{0,3}#{1,6}(?:[ \t][^\n]*)?(?=\n|$)/g)) cut = m.index + m[0].length; if (cut !== -1) { base += cut; region = region.slice(cut); } }
  }
  const tokens = tokenList(region, base); if (!forward) tokens.reverse();
  const seen = new Map(); let shared = 0, best = null;
  for (let i = 0; i < tokens.length && i < 2 * quote.size + 8; i++) {
    const v = tokens[i].value, c = seen.get(v) || 0;
    if (c < (quote.counts.get(v) || 0)) shared++;
    seen.set(v, c + 1);
    let dice = 2 * shared / (quote.size + i + 1);
    if (cjkShort) dice = Math.max(dice, cjkSimilarity(basis.quote, text.slice(forward ? edge : tokens[i].from, forward ? tokens[i].to : edge)));
    if (!best || dice > best.dice) best = { dice, at: forward ? tokens[i].to : tokens[i].from };
  }
  return best && best.dice >= SIMILAR ? (forward ? { from: edge, to: best.at, dice: best.dice } : { from: best.at, to: edge, dice: best.dice }) : null;
}

const unitList = text => Array.from(String(text || "").matchAll(OWN_UNIT), x => x[0].toLowerCase());
function unitsOf(text) {
  const counts = new Map(), units = unitList(text);
  for (const u of units) counts.set(u, (counts.get(u) || 0) + 1);
  return { counts, total: units.length };
}
function sharedUnits(a, b) {
  let shared = 0;
  for (const [u, c] of a.counts) shared += Math.min(c, b.counts.get(u) || 0);
  return { own: a.total ? shared / a.total : 0, like: a.total + b.total ? 2 * shared / (a.total + b.total) : 0 };
}
const ownShare = (quote, located) => sharedUnits(unitsOf(quote), unitsOf(located)).own;
function evidenced(text, item, quote) {
  if (!quote || !quote.trim()) return true;
  const located = text.slice(item.from, item.to);
  if (located === quote) return true;
  if (item.from === item.to) return Boolean(item.strong);
  return weightedLength(quote.trim()) >= EVIDENCE_MIN && located.length <= SPAN_SLACK * quote.length + 20 && ownShare(quote, located) >= OWN_SHARE;
}

function locateBasis(text, basis, matterEnd, memo) {
  const once = (kind, key, run) => { const id = `${kind}\0${key}`; if (!memo.has(id)) memo.set(id, run()); return memo.get(id); };
  let qBag = null; const getBag = () => (qBag ||= bag(tokenList(basis.quote)));
  const cands = new Map(), short = weightedLength(basis.quote.trim()) < SHORT_QUOTE;
  const cjkShort = CJK_CHAR.test(basis.quote) && basis.quote.trim().length < SHORT_QUOTE;
  let overflow = false;
  const offer = (from, to, score, strong, exact = false) => {
    const key = `${from}:${to}`, old = cands.get(key);
    if (!old || old.score < score) cands.set(key, { from, to, score, strong: strong || Boolean(old?.strong), exact: exact || Boolean(old?.exact) });
    else if (exact) old.exact = true;
  };
  const edgeScore = (at, end) => {
    const rb = commonSuffix(basis.prefix, text.slice(Math.max(0, at - basis.prefix.length), at));
    const ra = commonPrefix(basis.suffix, text.slice(end, end + basis.suffix.length));
    return [rb ? weightedLength(basis.prefix.slice(basis.prefix.length - rb)) : 0, ra ? weightedLength(basis.suffix.slice(0, ra)) : 0];
  };
  if (basis.quote) {
    const found = once("quote", basis.quote, () => hitsOf(text, basis.quote, false)); overflow ||= found.overflow;
    const pLen = TAILS.find(s => s <= basis.prefix.length), sLen = TAILS.find(s => s <= basis.suffix.length);
    if (!overflow && found.hits.length === 1 && !short && pLen && sLen) {
      const at = found.hits[0], end = at + basis.quote.length, pPos = at - pLen;
      if (at >= basis.prefix.length && end + basis.suffix.length <= text.length
        && text.startsWith(basis.prefix, at - basis.prefix.length) && text.startsWith(basis.suffix, end)) {
        const pt = basis.prefix.slice(-pLen), sh = basis.suffix.slice(0, sLen);
        if (text.indexOf(pt) === pPos && text.indexOf(pt, pPos + 1) === -1 && text.indexOf(sh) === end && text.indexOf(sh, end + 1) === -1) {
          const ctx = weightedLength(basis.prefix) + weightedLength(basis.suffix);
          return { found: { from: at, to: end, score: ctx + LIKENESS, strong: ctx >= 2 * STRONG, exact: true } };
        }
      }
    }
    for (const at of found.hits) {
      const end = at + basis.quote.length, [b, a] = edgeScore(at, end), ctx = b + a;
      if (!short || ctx >= MIN_CONTEXT) offer(at, end, ctx + LIKENESS, ctx >= 2 * STRONG, true);
    }
  }
  const ends = once("ends", basis.prefix, () => contextEdges(text, basis.prefix, true));
  const starts = once("starts", basis.suffix, () => contextEdges(text, basis.suffix, false));
  const maxGap = 4 * basis.quote.length + 200, sorted = [...starts.list].sort((a, b) => a.at - b.at);
  let pairs = 0;
  for (const end of ends.list) {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].at < end.at - 8) lo = mid + 1; else hi = mid; }
    for (let i = lo; i < sorted.length && sorted[i].at <= end.at + maxGap && pairs < MAX_PAIRS; i++, pairs++) {
      const st = sorted[i];
      let [from, to] = st.at < end.at ? [st.at, st.at] : trimmed(text, end.at, st.at, basis.quote);
      if (to > from && basis.quote) [from, to] = aligned(text, from, to, basis.quote);
      if (to > from && !plausibleGap(text, from, to, basis, matterEnd)) continue;
      const [rb, ra] = edgeScore(end.at, st.at), before = Math.max(end.size, rb), after = Math.max(st.size, ra), gap = text.slice(from, to);
      let like = basis.quote ? likeness(getBag(), bag(tokenList(gap))) : gap.trim() ? 0 : 1;
      if (cjkShort && basis.quote && like < SIMILAR) like = Math.max(like, cjkSimilarity(basis.quote, gap));
      offer(from, to, before + after + LIKENESS * like, Math.min(before, after) >= STRONG);
    }
  }
  if (!cands.size && basis.quote) {
    const qb = getBag();
    for (const [list, fwd] of [[ends.list, true], [starts.list, false]]) for (const edge of list.slice(0, 20)) {
      const found = approximate(text, basis, qb, edge.at, fwd);
      if (!found) continue;
      const [from, to] = aligned(text, ...trimmed(text, found.from, found.to, basis.quote), basis.quote);
      if (to > from && plausibleGap(text, from, to, basis, matterEnd)) offer(from, to, edge.size + LIKENESS * found.dice, false);
    }
  }
  if (!short && [...cands.values()].some(x => x.exact)) for (const [k, x] of cands) if (x.from === x.to) cands.delete(k);
  for (const hit of [...cands.values()].filter(x => x.exact)) for (const [k, x] of cands) {
    if (x.exact || x.from > hit.from || x.to < hit.to) continue;
    cands.delete(k); if (x.score > hit.score) { hit.score = x.score; hit.strong ||= x.strong; }
  }
  for (const [k, x] of cands) if (!evidenced(text, x, basis.quote)) cands.delete(k);
  const ranked = [...cands.values()].sort((a, b) => b.score - a.score);
  if (!ranked.length) return overflow ? { ambiguous: true } : null;
  if (overflow || (ranked[1] && ranked[0].score - ranked[1].score < CLEAR_LEAD)) return { ambiguous: true };
  return { found: ranked[0] };
}

function strictly(entry, bases) {
  const text = entry.text; let ambiguous = false;
  for (const b of bases) {
    if (!b.quote) continue;
    const { hits, overflow } = hitsOf(text, b.quote, false);
    if (hits.length > 1 || overflow) { ambiguous = true; continue; }
    const at = hits[0]; if (at === undefined) continue;
    const end = at + b.quote.length;
    if (text.slice(Math.max(0, at - b.prefix.length), at) === b.prefix && text.slice(end, end + b.suffix.length) === b.suffix) return attached(entry, at, end, false, true);
  }
  return { status: ambiguous ? "ambiguous" : "detached" };
}

const placeOf = (text, hash, b) => (b.textHash === hash && b.to <= text.length && text.slice(b.from, b.to) === b.quote)
  ? { from: b.from, to: b.to } : locateBasis(text, b, frontMatterEnd(text), new Map())?.found || null;
const meets = (a, b) => a.from === a.to || b.from === b.to ? a.from <= b.to && b.from <= a.to : a.from < b.to && b.from < a.to;
const strongestFirst = (a, b) => (RANK[b.source] || 0) - (RANK[a.source] || 0) || String(b.at || "").localeCompare(String(a.at || ""));
function chosenHint(hints, revision) {
  return (Array.isArray(hints) ? hints : []).filter(h => h?.source === "selected" && validBasis(h, revision)).sort(strongestFirst)[0] || null;
}
function afterChoice(text, hash, hints, pick) {
  const span = placeOf(text, hash, pick);
  return hints.filter(h => h === pick || (h.source !== "selected" && String(h.at || "") >= String(pick.at || "")
    && ((h.writer === pick.writer && h.device === pick.device) || (span && (p => p && meets(p, span))(placeOf(text, hash, h))))));
}
const hintsCacheKey = hints => Array.isArray(hints) && hints.length
  ? hints.map(h => h && typeof h === "object"
    ? `${h.source || ""}:${h.at || ""}:${h.writer || ""}:${h.device || ""}:${h.anchorHash || ""}:${h.documentHash || ""}:${h.textHash || ""}:${h.from}:${h.to}:${h.quote?.length || 0}`
    : "?").join(";")
  : "";

function resolveAnchor(anchor, raw, hints = [], { strict = false, documentHash = "" } = {}) {
  validateAnchor(anchor);
  if (anchor.kind === "document") return { status: "attached", from: 0, to: 0, line: 0, exact: true, quote: "", strong: true };
  const entry = docOf(raw, documentHash), { text, hash, matterEnd, resolutions } = entry, meta = getValidatedMeta(anchor);
  const resKey = meta ? `${meta.id}\0${strict ? 1 : 0}\0${hintsCacheKey(hints)}` : "";
  const remember = res => {
    if (resKey) { if (resolutions.size >= ANCHOR_RES_CACHE_MAX) resolutions.delete(resolutions.keys().next().value); resolutions.set(resKey, res); }
    return { ...res };
  };
  if (resKey && resolutions.has(resKey)) return { ...resolutions.get(resKey) };
  const rev = Array.isArray(hints) && hints.length ? anchorHash(anchor) : "";
  let valid = (Array.isArray(hints) ? hints : []).filter(h => validBasis(h, rev));
  const chosen = chosenHint(valid, rev);
  if (chosen) valid = afterChoice(text, hash, valid, chosen);
  const bases = [...valid.sort(strongestFirst), ...(chosen ? [] : [anchor])];
  for (const b of bases) if (b.textHash === hash && b.to <= text.length && text.slice(b.from, b.to) === b.quote) return remember(attached(entry, b.from, b.to, true));
  if (strict) return remember(strictly(entry, bases));
  const memo = new Map(); let ambiguous = false, best = null, verbatim = null;
  for (const b of bases) {
    const found = locateBasis(text, b, matterEnd, memo);
    if (found?.ambiguous) ambiguous = true;
    else if (found && (!best || found.found.score > best.score)) best = found.found;
    if (found?.found?.exact && found.found.to > found.found.from && (!verbatim || found.found.score > verbatim.score)) verbatim = found.found;
    if (best && found?.found === best && best.to > best.from && best.score >= weightedLength(b.prefix) + weightedLength(b.suffix) + LIKENESS) break;
  }
  if (best && best.from === best.to && verbatim) best = verbatim;
  return remember(best ? attached(entry, best.from, best.to, false, best.strong) : { status: ambiguous ? "ambiguous" : "detached" });
}

const commentTopic = v => v.documentId ? { kind: "document", id: v.documentId } : v.decisionId ? { kind: "decision", id: v.decisionId } : { kind: "task", id: v.taskId };

module.exports = {
  ANCHOR_CONTEXT, DOC_CACHE_MAX_CHARS, EVIDENCE_MIN, OWN_SHARE, ownShare, unitList, weightedLength, captureAnchor, resolveAnchor, chosenHint, hintsCacheKey, validateAnchor,
  commentPath, excludedNote, archivedNote, normalized, commentTopic, lineAt, anchorHash, canonical, commonPrefix, commonSuffix, cutAt, safeSlice,
};
