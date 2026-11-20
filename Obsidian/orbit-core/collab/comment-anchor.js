"use strict";

const { digest } = require("../markdown/markdown");
const { safePath } = require("../storage/vault-paths");
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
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

function validateAnchor(anchor) {
  if (getValidatedMeta(anchor)) return anchor;
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)
    || Object.keys(anchor).sort().join(",") !== "documentHash,documentKey,from,kind,path,prefix,quote,suffix,textHash,to"
    || !safePath(anchor.path) || !HASH.test(anchor.documentHash) || !HASH.test(anchor.textHash)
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

// Finding a passage again after edits (R4, R7). Every search is indexOf-based or runs in a bounded window, so a 1 MB
// note costs a few linear scans per thread, never a quadratic one.
//
// Each basis (the record anchor or a position hint) proposes candidate spans: exact occurrences of its quote, the text
// between its surviving prefix and suffix context, or (when no pair meets) an approximate match beside one context.
// A candidate scores the context it kept plus how much its text resembles the quote. Position never decides between
// candidates: equal scores are ambiguous, so identical template blocks or copied paragraphs are never guessed.
const MAX_HITS = 200, SHORT_QUOTE = 12, MIN_CONTEXT = 4, CLEAR_LEAD = 3, SIMILAR = 0.5, LIKENESS = 24, MAX_PAIRS = 400, STRONG = 8;
const TAILS = [32, 24, 16, 12, 8, 6], SKIPS = [0, 8, 16];
const HEADING_LINE = /(?:^|\n)[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/, HEADING_INSIDE = /\n[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/;
const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
// Runs of CJK characters (compared as adjacent pairs, since CJK text has no spaces) and words.
const TOKEN = new RegExp(`[${CJK}]+|(?:(?![${CJK}])[\\p{L}\\p{N}_])+`, "gu"), CJK_RUN = new RegExp(`^[${CJK}]`, "u"), CJK_CHAR = new RegExp(`[${CJK}]`, "u");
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
// Hint sources: a range a member chose by hand ("selected", the re-select tool) outranks an editor that followed the
// text, which outranks a passage the owner's device confirmed; all outrank the anchor.
const RANK = { selected: 3, mapped: 2, confirmed: 1 };
// Edge alignment: quote head/tail lengths tried, and how much of the quote a trimmed span must keep.
const EDGE = [24, 16, 12, 8, 6, 4, 3], ALIGNED = 6, KEEP = 0.75;
const DOC_CACHE_MAX = 32;
const DOC_CACHE_MAX_LEN = 262144;
const ANCHOR_RES_CACHE_MAX = 512;
const docCache = new Map();
let largeDocEntry = null;
const lineStartsCache = new Map();

function buildLineStartsArray(text) {
  let count = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count++;
  const arr = new Int32Array(count);
  let idx = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) arr[idx++] = at + 1;
  return arr;
}

function getLineStartsFor(text) {
  if (text.length <= DOC_CACHE_MAX_LEN) {
    const hit = lineStartsCache.get(text);
    if (hit) {
      lineStartsCache.delete(text);
      lineStartsCache.set(text, hit);
      return hit;
    }
    const built = buildLineStartsArray(text);
    lineStartsCache.set(text, built);
    if (lineStartsCache.size > DOC_CACHE_MAX) {
      const oldest = lineStartsCache.keys().next().value;
      if (oldest !== undefined) lineStartsCache.delete(oldest);
    }
    return built;
  }
  return buildLineStartsArray(text);
}

function docOf(raw) {
  if (raw.length <= DOC_CACHE_MAX_LEN) {
    const hit = docCache.get(raw);
    if (hit) {
      docCache.delete(raw);
      docCache.set(raw, hit);
      return hit;
    }
    const text = normalized(raw);
    const entry = { raw, text, hash: digest(text), matterEnd: frontMatterEnd(text), lineStarts: null, resolutions: new Map() };
    docCache.set(raw, entry);
    if (docCache.size > DOC_CACHE_MAX) {
      const oldest = docCache.keys().next().value;
      if (oldest !== undefined) docCache.delete(oldest);
    }
    return entry;
  }
  if (largeDocEntry && largeDocEntry.raw === raw) return largeDocEntry;
  const text = normalized(raw);
  largeDocEntry = { raw, text, hash: digest(text), matterEnd: frontMatterEnd(text), lineStarts: null, resolutions: new Map() };
  return largeDocEntry;
}

function textOf(raw) {
  return docOf(raw);
}
const canonical = value => value && typeof value === "object" ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
// Binds a hint to one revision of the thread's anchor: a reattach makes every older hint irrelevant, whatever its clock.
function anchorHash(anchor) {
  const meta = getValidatedMeta(anchor);
  if (meta) {
    if (!meta.hash) meta.hash = digest(JSON.stringify(canonical(anchor)));
    return meta.hash;
  }
  return digest(JSON.stringify(canonical(anchor)));
}
function lineAt(text, offset) {
  if (offset <= 0 || !text) return 0;
  const starts = getLineStartsFor(text);
  if (offset >= text.length) return starts.length - 1;
  let lo = 0, hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function commonSuffix(a, b) { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; }
function commonPrefix(a, b) { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; }
// The end of front matter, so a recovered passage never spans the properties and the body.
function frontMatterEnd(text) {
  if (!text.startsWith("---\n")) return 0;
  const close = text.indexOf("\n---", 3);
  return close === -1 ? 0 : close + 4;
}
// A passage found again must not run across a heading or the front matter edge, unless the original did.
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
// Tokens with their offsets: words, and adjacent pairs of CJK characters (a lone CJK character is its own token).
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
function attached(text, from, to, exact, strong = exact) {
  const result = { status: "attached", from, to, line: lineAt(text, from), exact, quote: text.slice(from, to), strong };
  if (to === from) result.deleted = true;
  return result;
}
function validBasis(basis, hash) {
  return Boolean(basis) && typeof basis === "object" && Number.isInteger(basis.from) && Number.isInteger(basis.to) && basis.from >= 0 && basis.to >= basis.from
    && ["quote", "prefix", "suffix", "textHash"].every(key => typeof basis[key] === "string") && basis.to - basis.from === basis.quote.length
    && (basis.anchorHash === undefined || basis.anchorHash === hash);
}
// Hits of `needle` (up to MAX_HITS; `overflow` past it). In repetitive text only one edge of a run of hits counts.
function hitsOf(text, needle, keepLast) {
  const hits = [];
  for (let at = text.indexOf(needle); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(needle, at + 1)) hits.push(at);
  return { hits: hits.filter((at, i) => keepLast ? hits[i + 1] !== at + 1 : hits[i - 1] !== at - 1), overflow: hits.length >= MAX_HITS };
}
// Where the passage starts (ends of the prefix context) and ends (starts of the suffix context), each with the context
// length that matched. A quote found past the hit cap is ambiguous; a context piece found that often says nothing. Tails shrink from 32 characters, then skip a few characters next to the passage, so small edits
// there are tolerated. Context shorter than the shortest tail reached the start or end of the note when it was recorded.
function contextEnds(text, prefix) {
  if (!prefix) return { list: [{ at: 0, size: 0 }], overflow: false };
  const tails = CJK_CHAR.test(prefix) ? [...TAILS, 4] : TAILS;
  for (const skip of SKIPS) for (const size of tails) {
    if (size + skip > prefix.length) continue;
    const piece = prefix.slice(prefix.length - size - skip, prefix.length - skip);
    if (size < TAILS.at(-1) && weightedLength(piece) < SHORT_QUOTE) continue;
    const found = hitsOf(text, piece, true);
    // A context piece found everywhere (past the hit cap) locates nothing.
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
// A recovered span keeps whitespace at its edges only where the quote had it (a list passage never ends inside the
// next item's indentation).
function trimmed(text, from, to, quote) {
  if (!/^\s/.test(quote)) while (from < to && /\s/.test(text[from])) from++;
  if (!/\s$/.test(quote)) while (to > from && /\s/.test(text[to - 1])) to--;
  return [from, to];
}
// Text typed right before or after a passage never joins it (R4): a recovered span whose start (end) differs from the
// quote's is cut to where the quote's head (tail) occurs in it, as long as the rest keeps most of the quote's length.
// Edits inside the passage stay inside; a head or tail that was itself edited leaves that edge as it is.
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
// The window beside one surviving context whose tokens best match the old quote (grown one token at a time, so the cost
// stays linear in the bounded window).
function approximate(text, basis, quote, edge, forward) {
  if (!quote.size) return null;
  const cjkShort = CJK_CHAR.test(basis.quote) && basis.quote.trim().length < SHORT_QUOTE;
  const reach = 2 * basis.quote.length + 200;
  let region = forward ? text.slice(edge, edge + reach) : text.slice(Math.max(0, edge - reach), edge), base = forward ? edge : edge - region.length;
  // A passage never continues into another section.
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
// Every plausible place of one basis, scored. Returns { found } (the clear best), { ambiguous: true } or null.
function locateBasis(text, basis, matterEnd, memo) {
  // Hints of one thread mostly share their quote and context: each search runs once per resolve.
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
      // A short quote occurs by chance: it needs some of its context, even when it is unique.
      if (!short || context >= MIN_CONTEXT) offer(at, end, context + LIKENESS, context >= 2 * STRONG, true);
    }
  }
  const ends = once("ends", basis.prefix, () => contextEnds(text, basis.prefix)), starts = once("starts", basis.suffix, () => contextStarts(text, basis.suffix));
  const maxGap = 4 * basis.quote.length + 200;
  const sorted = [...starts.list].sort((a, b) => a.at - b.at);
  let pairs = 0;
  for (const end of ends.list) {
    // Starts from end.at - 8 to end.at + maxGap (binary search, then a bounded walk).
    let low = 0, high = sorted.length;
    while (low < high) { const mid = (low + high) >> 1; if (sorted[mid].at < end.at - 8) low = mid + 1; else high = mid; }
    for (let i = low; i < sorted.length && sorted[i].at <= end.at + maxGap && pairs < MAX_PAIRS; i++, pairs++) {
      const start = sorted[i];
      // Contexts that overlap by a few characters met over a deleted passage (a space next to it went too).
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
  // Only one side survived: match the quote approximately next to it.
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
  // A moved paragraph leaves its old neighbours meeting where it was: that point must never read as "deleted" while the
  // quote itself still occurs verbatim (and is long enough not to occur by chance).
  if (!short && [...candidates.values()].some(item => item.exact)) for (const [key, item] of candidates) if (item.from === item.to) candidates.delete(key);
  // Text typed at a passage's edges never extends it: a recovered span that holds an exact occurrence of the quote with
  // only additions around it is that occurrence (which then carries the span's context score).
  for (const hit of [...candidates.values()].filter(item => item.exact)) for (const [key, item] of candidates) {
    if (item.exact || item.from > hit.from || item.to < hit.to) continue;
    candidates.delete(key); if (item.score > hit.score) { hit.score = item.score; hit.strong ||= item.strong; }
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score);
  if (!ranked.length) return overflow ? { ambiguous: true } : null;
  const [best, second] = ranked;
  if (overflow || (second && best.score - second.score < CLEAR_LEAD)) return { ambiguous: true };
  return { found: best };
}
// Old-build rule, for callers that write text at the result (conflict resolution): a basis recorded for exactly this
// text, or a unique quote whose recorded context is unchanged. Nothing is ever found by similarity.
function strictly(text, bases) {
  let ambiguous = false;
  for (const basis of bases) {
    if (!basis.quote) continue;
    const { hits, overflow } = hitsOf(text, basis.quote, false);
    if (hits.length > 1 || overflow) { ambiguous = true; continue; }
    const at = hits[0];
    if (at === undefined) continue;
    const end = at + basis.quote.length;
    if (text.slice(Math.max(0, at - basis.prefix.length), at) === basis.prefix && text.slice(end, end + basis.suffix.length) === basis.suffix) return attached(text, at, end, false, true);
  }
  return { status: ambiguous ? "ambiguous" : "detached" };
}
// Where one basis is in the current text: its own offsets when recorded for this text, else its clear best place.
function placeOf(text, hash, basis) {
  if (basis.textHash === hash && basis.to <= text.length && text.slice(basis.from, basis.to) === basis.quote) return { from: basis.from, to: basis.to };
  return locateBasis(text, basis, frontMatterEnd(text), new Map())?.found || null;
}
// Ranges overlap, or contain each other; a point (deleted passage) meets a range it touches.
const meets = (a, b) => a.from === a.to || b.from === b.to ? a.from <= b.to && b.from <= a.to : a.from < b.to && b.from < a.to;
// After a range chosen by hand, only the newest choice counts, plus later hints that follow that same passage: from the
// device that chose it (its editor follows the choice), or whose place overlaps the chosen passage in the current text.
// A later hint of the old passage (a build that ignores "selected" files, or an editor that mapped the old range before
// the choice arrived) never takes the thread back, whatever its clock says.
function afterChoice(text, hash, hints, chosen, order) {
  const pick = hints.filter(hint => hint.source === "selected" && String(hint.at || "") === chosen).sort(order)[0];
  const span = placeOf(text, hash, pick);
  return hints.filter(hint => hint === pick || (hint.source !== "selected" && String(hint.at || "") >= chosen
    && ((hint.writer === pick.writer && hint.device === pick.device) || (span && (place => place && meets(place, span))(placeOf(text, hash, hint))))));
}
// Resolves a comment anchor against the current note. Bases are the record anchor plus valid position hints for this
// anchor revision (anchor-hints.js). A basis recorded for exactly this text attaches at its offsets (`exact`; an
// editor's hint before a confirmed one before the anchor). Otherwise every basis proposes its best place and the
// strongest wins (ties: chosen ranges, editor hints, confirmed ones, then the anchor; the clock decides last). A
// "selected" hint (a range a member chose by hand) retires the anchor and every hint written before it. Returns
// { status: "attached" | "ambiguous" | "detached", from, to, line, exact, quote, strong }, with `deleted` when only the
// place of a deleted passage is known; `strong` says both contexts or a well-anchored quote agreed. With
// `{ strict: true }` only exact bases and unique quotes with unchanged context attach. Pure and deterministic.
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

function resolveAnchor(anchor, raw, hints = [], { strict = false } = {}) {
  validateAnchor(anchor);
  const docEntry = docOf(raw);
  const { text, hash, matterEnd, resolutions } = docEntry;
  if (anchor.kind === "document") return { status: "attached", from: 0, to: 0, line: 0, exact: true, quote: "", strong: true };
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
  // A range chosen by hand replaces the passage: hints written before the newest choice, and the record anchor, no
  // longer say where the thread is (a chosen passage that is gone leaves the thread lost, never back on its old text).
  const chosen = valid.filter(hint => hint.source === "selected").map(hint => String(hint.at || "")).sort().at(-1);
  if (chosen !== undefined) valid = afterChoice(text, hash, valid, chosen, order);
  const bases = [...valid.sort(order), ...(chosen === undefined ? [anchor] : [])];
  for (const basis of bases) {
    if (basis.textHash === hash && basis.to <= text.length && text.slice(basis.from, basis.to) === basis.quote) {
      const exactRes = attached(text, basis.from, basis.to, true);
      if (resKey) {
        if (resolutions.size >= ANCHOR_RES_CACHE_MAX) resolutions.delete(resolutions.keys().next().value);
        resolutions.set(resKey, exactRes);
      }
      return { ...exactRes };
    }
  }
  if (strict) {
    const strictRes = strictly(text, bases);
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
    // Bases are in tie order already, so only a strictly better score replaces the current best.
    else if (found && (!best || found.found.score > best.score)) best = found.found;
    if (found?.found?.exact && found.found.to > found.found.from && (!verbatim || found.found.score > verbatim.score)) verbatim = found.found;
    // A place where this basis's whole recorded context survived cannot be beaten in a meaningful way (a point can: the
    // passage may have moved, see below).
    if (best && found?.found === best && best.to > best.from && best.score >= weightedLength(basis.prefix) + weightedLength(basis.suffix) + LIKENESS) break;
  }
  // The place of a deleted passage (a hint written after a cut, or the old neighbours meeting) never wins over the quote
  // found verbatim elsewhere: the paragraph moved.
  if (best && best.from === best.to && verbatim) best = verbatim;
  const computed = best ? attached(text, best.from, best.to, false, best.strong) : { status: ambiguous ? "ambiguous" : "detached" };
  if (resKey) {
    if (resolutions.size >= ANCHOR_RES_CACHE_MAX) resolutions.delete(resolutions.keys().next().value);
    resolutions.set(resKey, computed);
  }
  return { ...computed };
}
function commentTopic(values) {
  return values.documentId ? { kind: "document", id: values.documentId } : values.decisionId ? { kind: "decision", id: values.decisionId } : { kind: "task", id: values.taskId };
}
module.exports = { captureAnchor, resolveAnchor, validateAnchor, normalized, commentTopic, lineAt, anchorHash, canonical, commonPrefix, commonSuffix };
