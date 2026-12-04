"use strict";

const { digest } = require("../markdown/markdown");
const { safePath, excludedFolderPath, archivedPath } = require("../storage/vault-paths");
const editionRules = () => require("../comments/edition");
const { UUID_RE: UUID } = require("../runtime/ids");
const HASH = /^[0-9a-f]{64}$/;
const normalized = text => (text.indexOf("\r") === -1 && text.charCodeAt(0) !== 0xfeff
  ? text
  : text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, ""));

let nextAnchorId = 1;
const validatedAnchors = new WeakMap();

function getValidatedMeta(anchor) {
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) return null;
  const cached = validatedAnchors.get(anchor);
  if (cached && cached.keyCount === Object.keys(anchor).length
    && cached.kind === anchor.kind && cached.path === anchor.path
    && cached.documentKey === anchor.documentKey && cached.documentHash === anchor.documentHash
    && cached.textHash === anchor.textHash && cached.from === anchor.from && cached.to === anchor.to
    && cached.quote === anchor.quote && cached.prefix === anchor.prefix && cached.suffix === anchor.suffix) {
    return cached;
  }
  return null;
}

function excludedNote(path) {
  const { edition, excludedIn } = editionRules(), installed = edition();
  return installed ? excludedIn(path, installed) : excludedFolderPath(path);
}
function archivedNote(path, app = null) {
  const { edition, archivedIn } = editionRules(), installed = edition();
  return installed ? archivedIn(path, app, installed) : archivedPath(path, app);
}
function commentPath(path) { return safePath(path, "md", { excluded: excludedNote }); }

function validateAnchor(anchor) {
  if (getValidatedMeta(anchor)) return anchor;
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)
    || Object.keys(anchor).sort().join(",") !== "documentHash,documentKey,from,kind,path,prefix,quote,suffix,textHash,to"
    || !commentPath(anchor.path) || !HASH.test(anchor.documentHash) || !HASH.test(anchor.textHash)
    || !(anchor.documentKey === "" || UUID.test(anchor.documentKey)) || !["document", "range"].includes(anchor.kind)
    || !Number.isInteger(anchor.from) || !Number.isInteger(anchor.to) || anchor.from < 0 || anchor.to < anchor.from || anchor.to > 1048576
    || ["quote", "prefix", "suffix"].some(key => typeof anchor[key] !== "string" || anchor[key].includes("\0"))
    || anchor.quote.length > 4000 || anchor.prefix.length > 64 || anchor.suffix.length > 64) throw new Error("Invalid document comment anchor.");
  if (anchor.kind === "document" ? anchor.from !== 0 || anchor.to !== 0 || anchor.quote || anchor.prefix || anchor.suffix
    : !anchor.quote.trim() || anchor.to - anchor.from !== anchor.quote.length) throw new Error("Invalid document comment range.");
  validatedAnchors.set(anchor, {
    id: nextAnchorId++,
    keyCount: 10,
    kind: anchor.kind,
    path: anchor.path,
    documentKey: anchor.documentKey,
    documentHash: anchor.documentHash,
    textHash: anchor.textHash,
    from: anchor.from,
    to: anchor.to,
    quote: anchor.quote,
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    hash: "",
  });
  return anchor;
}
function captureAnchor(path, raw, { from = 0, to = 0, documentKey = "" } = {}) {
  const text = normalized(raw), kind = from === to ? "document" : "range";
  if (to > text.length) throw new Error("Selection is outside the saved document.");
  return validateAnchor({ kind, path, documentKey, documentHash: digest(raw), textHash: digest(text),
    from: kind === "range" ? from : 0, to: kind === "range" ? to : 0,
    quote: kind === "range" ? text.slice(from, to) : "", prefix: kind === "range" ? text.slice(Math.max(0, from - 64), from) : "",
    suffix: kind === "range" ? text.slice(to, to + 64) : "" });
}

const MAX_HITS = 200, SHORT_QUOTE = 12, MIN_CONTEXT = 4, CLEAR_LEAD = 3, SIMILAR = 0.5, LIKENESS = 24, MAX_PAIRS = 400, STRONG = 8;
const EVIDENCE_MIN = 18, OWN_SHARE = 0.6, SPAN_SLACK = 3;
const TAILS = [32, 24, 16, 12, 8, 6], SKIPS = [0, 8, 16];
const HEADING_LINE = /(?:^|\n)[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/, HEADING_INSIDE = /\n[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/;
const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
const TOKEN = new RegExp(`[${CJK}]+|(?:(?![${CJK}])[\\p{L}\\p{N}_])+`, "gu"), CJK_RUN = new RegExp(`^[${CJK}]`, "u"), CJK_CHAR = new RegExp(`[${CJK}]`, "u");
const OWN_UNIT = new RegExp(`[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}_])+`, "gu");
function weightedLength(text) {
  const str = String(text || "");
  let score = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x2e80) {
      score++;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const pair = str.slice(i, i + 2);
      score += CJK_CHAR.test(pair) ? 3 : 1;
      i++;
    } else {
      score += CJK_CHAR.test(str[i]) ? 3 : 1;
    }
  }
  return score;
}
function cjkSimilarity(a, b) {
  const ca = Array.from(String(a || "").replace(/\s+/g, "")), cb = Array.from(String(b || "").replace(/\s+/g, ""));
  if (!ca.length || !cb.length) return 0;
  const counts = new Map();
  for (const ch of ca) counts.set(ch, (counts.get(ch) || 0) + 1);
  let shared = 0;
  for (const ch of cb) {
    const left = counts.get(ch) || 0;
    if (left > 0) { shared++; counts.set(ch, left - 1); }
  }
  return 2 * shared / (ca.length + cb.length);
}
const RANK = { selected: 3, mapped: 2, confirmed: 1 };
const EDGE = [24, 16, 12, 8, 6, 4, 3], ALIGNED = 6, KEEP = 0.75;
const DOC_CACHE_MAX = 32;
const DOC_CACHE_MAX_LEN = 262144;
const DOC_CACHE_MAX_CHARS = 4 * 1024 * 1024;
const LARGE_DOC_CACHE_MAX = 2;
const ANCHOR_RES_CACHE_MAX = 512;
const docCache = new Map();
const largeDocCache = new Map();
const lineStartsCache = new Map();
const cachedChars = new Map([[docCache, 0], [largeDocCache, 0], [lineStartsCache, 0]]);

function touchCached(cache, key) {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}
function rememberCached(cache, key, value, maxEntries) {
  cache.set(key, value);
  cachedChars.set(cache, cachedChars.get(cache) + key.length);
  for (const oldest of cache.keys()) {
    if (cache.size <= maxEntries && cachedChars.get(cache) <= DOC_CACHE_MAX_CHARS) break;
    if (oldest === key) break;
    cache.delete(oldest);
    cachedChars.set(cache, cachedChars.get(cache) - oldest.length);
  }
  return value;
}

function buildLineStartsArray(text) {
  let count = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count++;
  const arr = new Int32Array(count);
  let idx = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) arr[idx++] = at + 1;
  return arr;
}

function getLineStartsFor(text) {
  if (text.length > DOC_CACHE_MAX_LEN) return buildLineStartsArray(text);
  return touchCached(lineStartsCache, text) ?? rememberCached(lineStartsCache, text, buildLineStartsArray(text), DOC_CACHE_MAX);
}

function docOf(raw, knownDocumentHash = "") {
  const cache = raw.length <= DOC_CACHE_MAX_LEN ? docCache : largeDocCache;
  const hit = touchCached(cache, raw);
  if (hit) return hit;
  const text = normalized(raw);
  const hash = text === raw && HASH.test(knownDocumentHash) ? knownDocumentHash : digest(text);
  const entry = { raw, text, hash, matterEnd: frontMatterEnd(text), lineStarts: null, resolutions: new Map() };
  return rememberCached(cache, raw, entry, cache === docCache ? DOC_CACHE_MAX : LARGE_DOC_CACHE_MAX);
}
const canonical = value => value && typeof value === "object" ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
function validatedMetaOf(anchor) {
  const meta = getValidatedMeta(anchor);
  if (meta) return meta;
  try {
    validateAnchor(anchor);
  } catch {
    return null;
  }
  return getValidatedMeta(anchor);
}
function anchorHash(anchor) {
  const meta = validatedMetaOf(anchor);
  if (meta) {
    if (!meta.hash) meta.hash = digest(JSON.stringify(canonical(anchor)));
    return meta.hash;
  }
  return digest(JSON.stringify(canonical(anchor)));
}
function lineIndexIn(starts, length, offset) {
  if (offset <= 0 || !length) return 0;
  if (offset >= length) return starts.length - 1;
  let lo = 0, hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function lineAt(text, offset) {
  if (offset <= 0 || !text) return 0;
  return lineIndexIn(getLineStartsFor(text), text.length, offset);
}
function entryLineAt(entry, offset) {
  if (offset <= 0 || !entry.text) return 0;
  entry.lineStarts ??= getLineStartsFor(entry.text);
  return lineIndexIn(entry.lineStarts, entry.text.length, offset);
}
function commonSuffix(a, b) { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; }
function commonPrefix(a, b) { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; }
function frontMatterEnd(text) {
  if (!text.startsWith("---\n")) return 0;
  const close = text.indexOf("\n---", 3);
  return close === -1 ? 0 : close + 4;
}
function plausibleGap(text, from, to, basis, matterEnd) {
  if (matterEnd && from < matterEnd && to > matterEnd && !basis.quote.includes("\n---")) return false;
  const gap = (from === 0 || text[from - 1] === "\n" ? "\n" : "") + text.slice(from, to);
  return !HEADING_INSIDE.test(gap) || HEADING_LINE.test(basis.quote);
}
function lastHeadingEnd(region) {
  let end = -1;
  for (const match of region.matchAll(/(?:^|\n)[ \t]{0,3}#{1,6}(?:[ \t][^\n]*)?(?=\n|$)/g)) end = match.index + match[0].length;
  return end;
}
function tokenList(text, base = 0) {
  const tokens = [];
  for (const match of text.matchAll(TOKEN)) {
    const value = match[0], at = base + match.index;
    if (!CJK_RUN.test(value)) { tokens.push({ value, from: at, to: at + value.length }); continue; }
    const chars = Array.from(value);
    let offset = at;
    if (chars.length === 1) { tokens.push({ value, from: at, to: at + value.length }); continue; }
    for (let i = 0; i + 1 < chars.length; i++) { tokens.push({ value: chars[i] + chars[i + 1], from: offset, to: offset + chars[i].length + chars[i + 1].length }); offset += chars[i].length; }
  }
  return tokens;
}
function bag(tokens) { const counts = new Map(); for (const token of tokens) counts.set(token.value, (counts.get(token.value) || 0) + 1); return { counts, size: tokens.length }; }
function likeness(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const [value, count] of b.counts) shared += Math.min(count, a.counts.get(value) || 0);
  return 2 * shared / (a.size + b.size);
}
function attached(entry, from, to, exact, strong = exact) {
  const result = { status: "attached", from, to, line: entryLineAt(entry, from), exact, quote: entry.text.slice(from, to), strong };
  if (to === from) result.deleted = true;
  return result;
}
function validBasis(basis, hash) {
  return Boolean(basis) && typeof basis === "object" && Number.isInteger(basis.from) && Number.isInteger(basis.to) && basis.from >= 0 && basis.to >= basis.from
    && ["quote", "prefix", "suffix", "textHash"].every(key => typeof basis[key] === "string") && basis.to - basis.from === basis.quote.length
    && (basis.anchorHash === undefined || basis.anchorHash === hash);
}
function hitsOf(text, needle, keepLast) {
  const hits = [];
  for (let at = text.indexOf(needle); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(needle, at + 1)) hits.push(at);
  return { hits: hits.filter((at, i) => keepLast ? hits[i + 1] !== at + 1 : hits[i - 1] !== at - 1), overflow: hits.length >= MAX_HITS };
}
function contextEnds(text, prefix) {
  if (!prefix) return { list: [{ at: 0, size: 0 }], overflow: false };
  const tails = CJK_CHAR.test(prefix) ? [...TAILS, 4] : TAILS;
  for (const skip of SKIPS) for (const size of tails) {
    if (size + skip > prefix.length) continue;
    const piece = prefix.slice(prefix.length - size - skip, prefix.length - skip);
    if (size < TAILS.at(-1) && weightedLength(piece) < SHORT_QUOTE) continue;
    const found = hitsOf(text, piece, true);
    if (found.overflow) return { list: [], overflow: false };
    if (found.hits.length) return { list: found.hits.map(at => ({ at: at + size + skip, size: weightedLength(piece) })), overflow: false };
  }
  return { list: prefix.length < tails.at(-1) && text.startsWith(prefix) ? [{ at: prefix.length, size: weightedLength(prefix) }] : [], overflow: false };
}
function contextStarts(text, suffix) {
  if (!suffix) return { list: [{ at: text.length, size: 0 }], overflow: false };
  const tails = CJK_CHAR.test(suffix) ? [...TAILS, 4] : TAILS;
  for (const skip of SKIPS) for (const size of tails) {
    if (size + skip > suffix.length) continue;
    const piece = suffix.slice(skip, skip + size);
    if (size < TAILS.at(-1) && weightedLength(piece) < SHORT_QUOTE) continue;
    const found = hitsOf(text, piece, false);
    if (found.overflow) return { list: [], overflow: false };
    if (found.hits.length) return { list: found.hits.map(at => ({ at: Math.max(0, at - skip), size: weightedLength(piece) })), overflow: false };
  }
  return { list: suffix.length < tails.at(-1) && text.endsWith(suffix) ? [{ at: text.length - suffix.length, size: weightedLength(suffix) }] : [], overflow: false };
}
function trimmed(text, from, to, quote) {
  if (!/^\s/.test(quote)) while (from < to && /\s/.test(text[from])) from++;
  if (!/\s$/.test(quote)) while (to > from && /\s/.test(text[to - 1])) to--;
  return [from, to];
}
function aligned(text, from, to, quote) {
  const gap = text.slice(from, to), keep = Math.ceil(quote.length * KEEP), cjkQuote = CJK_CHAR.test(quote);
  if (gap === quote || (!cjkQuote && quote.length < ALIGNED) || quote.length < 2) return [from, to];
  const edges = cjkQuote ? [...EDGE, 2] : EDGE;
  let start = 0, end = gap.length;
  if (commonPrefix(gap, quote) < (cjkQuote ? 2 : ALIGNED)) for (const size of edges) {
    if (size > quote.length) continue;
    const head = quote.slice(0, size);
    if (size < 3 && !CJK_CHAR.test(head)) continue;
    const at = gap.indexOf(head);
    if (at === -1) continue;
    if (at > 0 && gap.length - at >= keep) start = at;
    break;
  }
  if (commonSuffix(gap, quote) < (cjkQuote ? 2 : ALIGNED)) for (const size of edges) {
    if (size > quote.length) continue;
    const tail = quote.slice(-size);
    if (size < 3 && !CJK_CHAR.test(tail)) continue;
    const at = gap.lastIndexOf(tail);
    if (at === -1) continue;
    if (at + size < gap.length && at + size - start >= keep) end = at + size;
    break;
  }
  return start === 0 && end === gap.length ? [from, to] : trimmed(text, from + start, from + end, quote);
}
function approximate(text, basis, quote, edge, forward) {
  if (!quote.size) return null;
  const cjkShort = CJK_CHAR.test(basis.quote) && basis.quote.trim().length < SHORT_QUOTE;
  const reach = 2 * basis.quote.length + 200;
  let region = forward ? text.slice(edge, edge + reach) : text.slice(Math.max(0, edge - reach), edge), base = forward ? edge : edge - region.length;
  if (!HEADING_LINE.test(basis.quote)) {
    if (forward) { const cut = region.search(HEADING_INSIDE); if (cut !== -1) region = region.slice(0, cut); }
    else { const cut = lastHeadingEnd(region); if (cut !== -1) { base += cut; region = region.slice(cut); } }
  }
  const tokens = tokenList(region, base);
  if (!forward) tokens.reverse();
  const seen = new Map(); let shared = 0, best = null;
  for (let i = 0; i < tokens.length && i < 2 * quote.size + 8; i++) {
    const value = tokens[i].value, count = seen.get(value) || 0;
    if (count < (quote.counts.get(value) || 0)) shared++;
    seen.set(value, count + 1);
    let dice = 2 * shared / (quote.size + i + 1);
    if (cjkShort) {
      const spanFrom = forward ? edge : tokens[i].from, spanTo = forward ? tokens[i].to : edge;
      const charSim = cjkSimilarity(basis.quote, text.slice(spanFrom, spanTo));
      if (charSim > dice) dice = charSim;
    }
    if (!best || dice > best.dice) best = { dice, at: forward ? tokens[i].to : tokens[i].from };
  }
  if (!best || best.dice < SIMILAR) return null;
  return forward ? { from: edge, to: best.at, dice: best.dice } : { from: best.at, to: edge, dice: best.dice };
}
function ownUnits(text) {
  const counts = new Map();
  for (const match of String(text || "").matchAll(OWN_UNIT)) { const unit = match[0].toLowerCase(); counts.set(unit, (counts.get(unit) || 0) + 1); }
  return counts;
}
function ownShare(quote, located) {
  const want = ownUnits(quote), have = ownUnits(located);
  let total = 0, shared = 0;
  for (const [unit, count] of want) { total += count; shared += Math.min(count, have.get(unit) || 0); }
  return total ? shared / total : 0;
}
function evidenced(text, item, quote) {
  if (!quote || !quote.trim()) return true;
  const located = text.slice(item.from, item.to);
  if (located === quote) return true;
  if (item.from === item.to) return Boolean(item.strong);
  if (weightedLength(quote.trim()) < EVIDENCE_MIN || located.length > SPAN_SLACK * quote.length + 20) return false;
  return ownShare(quote, located) >= OWN_SHARE;
}
function locateBasis(text, basis, matterEnd, memo) {
  const once = (kind, key, run) => { const id = `${kind}\0${key}`; if (!memo.has(id)) memo.set(id, run()); return memo.get(id); };
  let quoteBag = null;
  const getQuoteBag = () => (quoteBag ||= bag(tokenList(basis.quote)));
  const candidates = new Map(), short = weightedLength(basis.quote.trim()) < SHORT_QUOTE;
  const cjkShort = CJK_CHAR.test(basis.quote) && basis.quote.trim().length < SHORT_QUOTE;
  let overflow = false;
  const offer = (from, to, score, strong, exact = false) => {
    const key = `${from}:${to}`, old = candidates.get(key);
    if (!old || old.score < score) candidates.set(key, { from, to, score, strong: strong || Boolean(old?.strong), exact: exact || Boolean(old?.exact) });
    else if (exact) old.exact = true;
  };
  if (basis.quote) {
    const found = once("quote", basis.quote, () => hitsOf(text, basis.quote, false)); overflow ||= found.overflow;
    if (!overflow && found.hits.length === 1 && !short && basis.prefix.length >= TAILS[0] && basis.suffix.length >= TAILS[0]) {
      const at = found.hits[0], end = at + basis.quote.length;
      if (at >= basis.prefix.length && end + basis.suffix.length <= text.length
        && text.startsWith(basis.prefix, at - basis.prefix.length)
        && text.startsWith(basis.suffix, end)
        && !CJK_CHAR.test(basis.prefix) && !CJK_CHAR.test(basis.suffix)) {
        const pTail = basis.prefix.slice(basis.prefix.length - TAILS[0]);
        const sHead = basis.suffix.slice(0, TAILS[0]);
        const pPos = at - TAILS[0];
        if (text.indexOf(pTail) === pPos && text.indexOf(pTail, pPos + 1) === -1
          && text.indexOf(sHead) === end && text.indexOf(sHead, end + 1) === -1) {
          const context = weightedLength(basis.prefix) + weightedLength(basis.suffix);
          return { found: { from: at, to: end, score: context + LIKENESS, strong: context >= 2 * STRONG, exact: true } };
        }
      }
    }
    for (const at of found.hits) {
      const end = at + basis.quote.length;
      const rawBefore = commonSuffix(basis.prefix, text.slice(Math.max(0, at - basis.prefix.length), at));
      const rawAfter = commonPrefix(basis.suffix, text.slice(end, end + basis.suffix.length));
      const context = (rawBefore ? weightedLength(basis.prefix.slice(basis.prefix.length - rawBefore)) : 0) + (rawAfter ? weightedLength(basis.suffix.slice(0, rawAfter)) : 0);
      if (!short || context >= MIN_CONTEXT) offer(at, end, context + LIKENESS, context >= 2 * STRONG, true);
    }
  }
  const ends = once("ends", basis.prefix, () => contextEnds(text, basis.prefix)), starts = once("starts", basis.suffix, () => contextStarts(text, basis.suffix));
  const maxGap = 4 * basis.quote.length + 200;
  const sorted = [...starts.list].sort((a, b) => a.at - b.at);
  let pairs = 0;
  for (const end of ends.list) {
    let low = 0, high = sorted.length;
    while (low < high) { const mid = (low + high) >> 1; if (sorted[mid].at < end.at - 8) low = mid + 1; else high = mid; }
    for (let i = low; i < sorted.length && sorted[i].at <= end.at + maxGap && pairs < MAX_PAIRS; i++, pairs++) {
      const start = sorted[i];
      let [from, to] = start.at < end.at ? [start.at, start.at] : trimmed(text, end.at, start.at, basis.quote);
      if (to > from && basis.quote) [from, to] = aligned(text, from, to, basis.quote);
      if (to > from && !plausibleGap(text, from, to, basis, matterEnd)) continue;
      const rawBefore = commonSuffix(basis.prefix, text.slice(Math.max(0, end.at - basis.prefix.length), end.at));
      const rawAfter = commonPrefix(basis.suffix, text.slice(start.at, start.at + basis.suffix.length));
      const before = Math.max(end.size, rawBefore ? weightedLength(basis.prefix.slice(basis.prefix.length - rawBefore)) : 0);
      const after = Math.max(start.size, rawAfter ? weightedLength(basis.suffix.slice(0, rawAfter)) : 0);
      const gap = text.slice(from, to);
      let like = basis.quote ? likeness(getQuoteBag(), bag(tokenList(gap))) : gap.trim() ? 0 : 1;
      if (cjkShort && basis.quote && like < SIMILAR) like = Math.max(like, cjkSimilarity(basis.quote, gap));
      offer(from, to, before + after + LIKENESS * like, Math.min(before, after) >= STRONG);
    }
  }
  if (!candidates.size && basis.quote) {
    const qBag = getQuoteBag();
    for (const end of ends.list.slice(0, 20)) {
      const found = approximate(text, basis, qBag, end.at, true);
      if (!found) continue;
      const [from, to] = aligned(text, ...trimmed(text, found.from, found.to, basis.quote), basis.quote);
      if (to > from && plausibleGap(text, from, to, basis, matterEnd)) offer(from, to, end.size + LIKENESS * found.dice, false);
    }
    for (const start of starts.list.slice(0, 20)) {
      const found = approximate(text, basis, qBag, start.at, false);
      if (!found) continue;
      const [from, to] = aligned(text, ...trimmed(text, found.from, found.to, basis.quote), basis.quote);
      if (to > from && plausibleGap(text, from, to, basis, matterEnd)) offer(from, to, start.size + LIKENESS * found.dice, false);
    }
  }
  if (!short && [...candidates.values()].some(item => item.exact)) for (const [key, item] of candidates) if (item.from === item.to) candidates.delete(key);
  for (const hit of [...candidates.values()].filter(item => item.exact)) for (const [key, item] of candidates) {
    if (item.exact || item.from > hit.from || item.to < hit.to) continue;
    candidates.delete(key); if (item.score > hit.score) { hit.score = item.score; hit.strong ||= item.strong; }
  }
  for (const [key, item] of candidates) if (!evidenced(text, item, basis.quote)) candidates.delete(key);
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score);
  if (!ranked.length) return overflow ? { ambiguous: true } : null;
  const [best, second] = ranked;
  if (overflow || (second && best.score - second.score < CLEAR_LEAD)) return { ambiguous: true };
  return { found: best };
}
function strictly(entry, bases) {
  const text = entry.text;
  let ambiguous = false;
  for (const basis of bases) {
    if (!basis.quote) continue;
    const { hits, overflow } = hitsOf(text, basis.quote, false);
    if (hits.length > 1 || overflow) { ambiguous = true; continue; }
    const at = hits[0];
    if (at === undefined) continue;
    const end = at + basis.quote.length;
    if (text.slice(Math.max(0, at - basis.prefix.length), at) === basis.prefix && text.slice(end, end + basis.suffix.length) === basis.suffix) return attached(entry, at, end, false, true);
  }
  return { status: ambiguous ? "ambiguous" : "detached" };
}
function placeOf(text, hash, basis) {
  if (basis.textHash === hash && basis.to <= text.length && text.slice(basis.from, basis.to) === basis.quote) return { from: basis.from, to: basis.to };
  return locateBasis(text, basis, frontMatterEnd(text), new Map())?.found || null;
}
const meets = (a, b) => a.from === a.to || b.from === b.to ? a.from <= b.to && b.from <= a.to : a.from < b.to && b.from < a.to;
function afterChoice(text, hash, hints, chosen, order) {
  const pick = hints.filter(hint => hint.source === "selected" && String(hint.at || "") === chosen).sort(order)[0];
  const span = placeOf(text, hash, pick);
  return hints.filter(hint => hint === pick || (hint.source !== "selected" && String(hint.at || "") >= chosen
    && ((hint.writer === pick.writer && hint.device === pick.device) || (span && (place => place && meets(place, span))(placeOf(text, hash, hint))))));
}
function hintsCacheKey(hints) {
  if (!Array.isArray(hints) || !hints.length) return "";
  let out = "";
  for (let i = 0; i < hints.length; i++) {
    const h = hints[i];
    if (!h || typeof h !== "object") { out += "?;"; continue; }
    out += `${h.source || ""}:${h.at || ""}:${h.writer || ""}:${h.device || ""}:${h.anchorHash || ""}:${h.textHash || ""}:${h.from}:${h.to}:${h.quote?.length || 0};`;
  }
  return out;
}

function resolveAnchor(anchor, raw, hints = [], { strict = false, documentHash = "" } = {}) {
  validateAnchor(anchor);
  if (anchor.kind === "document") return { status: "attached", from: 0, to: 0, line: 0, exact: true, quote: "", strong: true };
  const docEntry = docOf(raw, documentHash);
  const { text, hash, matterEnd, resolutions } = docEntry;
  const meta = getValidatedMeta(anchor);
  const hKey = hintsCacheKey(hints);
  const resKey = meta ? `${meta.id}\0${strict ? 1 : 0}\0${hKey}` : "";
  if (resKey) {
    const hit = resolutions.get(resKey);
    if (hit) return { ...hit };
  }
  const revision = Array.isArray(hints) && hints.length ? anchorHash(anchor) : "";
  const order = (a, b) => (RANK[b.source] || 0) - (RANK[a.source] || 0) || String(b.at || "").localeCompare(String(a.at || ""));
  let valid = (Array.isArray(hints) ? hints : []).filter(hint => validBasis(hint, revision));
  const chosen = valid.filter(hint => hint.source === "selected").map(hint => String(hint.at || "")).sort().at(-1);
  if (chosen !== undefined) valid = afterChoice(text, hash, valid, chosen, order);
  const bases = [...valid.sort(order), ...(chosen === undefined ? [anchor] : [])];
  for (const basis of bases) {
    if (basis.textHash === hash && basis.to <= text.length && text.slice(basis.from, basis.to) === basis.quote) {
      const exactRes = attached(docEntry, basis.from, basis.to, true);
      if (resKey) {
        if (resolutions.size >= ANCHOR_RES_CACHE_MAX) resolutions.delete(resolutions.keys().next().value);
        resolutions.set(resKey, exactRes);
      }
      return { ...exactRes };
    }
  }
  if (strict) {
    const strictRes = strictly(docEntry, bases);
    if (resKey) {
      if (resolutions.size >= ANCHOR_RES_CACHE_MAX) resolutions.delete(resolutions.keys().next().value);
      resolutions.set(resKey, strictRes);
    }
    return { ...strictRes };
  }
  const memo = new Map();
  let ambiguous = false, best = null, verbatim = null;
  for (const basis of bases) {
    const found = locateBasis(text, basis, matterEnd, memo);
    if (found?.ambiguous) ambiguous = true;
    else if (found && (!best || found.found.score > best.score)) best = found.found;
    if (found?.found?.exact && found.found.to > found.found.from && (!verbatim || found.found.score > verbatim.score)) verbatim = found.found;
    if (best && found?.found === best && best.to > best.from && best.score >= weightedLength(basis.prefix) + weightedLength(basis.suffix) + LIKENESS) break;
  }
  if (best && best.from === best.to && verbatim) best = verbatim;
  const computed = best ? attached(docEntry, best.from, best.to, false, best.strong) : { status: ambiguous ? "ambiguous" : "detached" };
  if (resKey) {
    if (resolutions.size >= ANCHOR_RES_CACHE_MAX) resolutions.delete(resolutions.keys().next().value);
    resolutions.set(resKey, computed);
  }
  return { ...computed };
}
function commentTopic(values) {
  return values.documentId ? { kind: "document", id: values.documentId } : values.decisionId ? { kind: "decision", id: values.decisionId } : { kind: "task", id: values.taskId };
}
module.exports = { DOC_CACHE_MAX_CHARS, EVIDENCE_MIN, OWN_SHARE, ownShare, weightedLength, captureAnchor, resolveAnchor, validateAnchor, commentPath, excludedNote, archivedNote, normalized, commentTopic, lineAt, anchorHash, canonical, commonPrefix, commonSuffix };
