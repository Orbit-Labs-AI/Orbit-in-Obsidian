"use strict";

const { diffKeys, trimTrailingSpace, MAX_EDITS: DIFF_MAX_EDITS } = require("../ui/diff");
const { parseStructure, extentOf } = require("./structure");
const { ownShare, unitsOf, sharedUnits, OWN_SHARE, EVIDENCE_MIN, weightedLength, commonPrefix, commonSuffix } = require("./comment-anchor");
const { lineStarts, lineAt: lineAtStarts } = require("./excerpt");

const TRACK_RULES = Object.freeze({
  C1: "Edits outside the passage shift it.",
  C2: "Edits inside the passage keep it, pairing replaced blocks by evidence or position.",
  C3: "A followed structure grows or shrinks with its block.",
  C4: "A passage removed and inserted elsewhere in the same version moves there.",
  C5: "A renamed or moved note is followed through renames.",
  C6: "A text block changing among paragraph, list item and quote stays followed.",
  C7: "A rewritten text selection widens to its enclosing block.",
  E1: "The passage was removed or replaced without a partner.",
  E2: "The structure was broken; its lines remain watched.",
  E3: "The note was deleted.",
  E4: "History is unreadable; matcher fallback applies.",
  R1: "After an end, the last followed text reappears uniquely.",
  R2: "A broken structure is repaired around its watched lines.",
  R3: "A deleted note returns with its last followed text found uniquely.",
});
const TEXT_KINDS = new Set(["paragraph", "item", "quote"]);
const STRICT_KINDS = new Set(["table", "code", "math", "callout", "embed", "list", "heading", "footnote", "html", "comment", "rule"]);
const BASIC = new Set(["paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);
const MAX_EDITS = 2000, CHAR_SHARE = 0.5, STRUCT_CACHE_MAX = 256, STEP_CACHE_MAX = 256;
const REACH = 64, LINE_EVIDENCE = 12, CLEAR_LEAD = 3, LIKE_LEAD = 0.1, PLACES_MAX = 200, PAIRS_MAX = 14400;

const structCache = new Map();
const stepCache = new Map();
const versionKeys = new WeakMap();

function textKey(text, entry) {
  if (entry && typeof entry === "object") {
    const hit = versionKeys.get(entry);
    if (hit && hit.text === text) return hit.key;
    const key = fastKey(text);
    versionKeys.set(entry, { text, key });
    return key;
  }
  return fastKey(text);
}

function fastKey(text) {
  const len = text.length;
  let h1 = 2166136261, h2 = 16777619;
  const step = len > 2048 ? Math.max(1, (len / 1024) | 0) : 1;
  for (let i = 0; i < len; i += step) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

function lruSet(map, key, value, max) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
  return value;
}

function parsedOf(text, oid = "") {
  const key = oid ? `o:${oid}` : `t:${fastKey(text)}`;
  const hit = structCache.get(key);
  if (hit && (oid || hit.text === text)) return lruSet(structCache, key, hit, STRUCT_CACHE_MAX).parsed;
  const parsed = parseStructure(text);
  return lruSet(structCache, key, { text: oid ? "" : text, parsed }, STRUCT_CACHE_MAX).parsed;
}

const blockExtent = (b, line = true) => (line && b.kind === "heading" ? { from: b.from, to: b.to, line: b.line, endLine: b.endLine } : extentOf(b));

function midLines(text, from, to, atEnd) {
  if (!atEnd && to === from) return { lines: [], starts: [] };
  const lines = (atEnd ? text.slice(from, to) : text.slice(from, to - 1)).split("\n"), starts = new Array(lines.length);
  for (let i = 0, off = from; i < lines.length; i++) { starts[i] = off; off += lines[i].length + 1; }
  return { lines, starts };
}

const blank = line => !line.trim();

function slide(h, own, other, text, rows, low, high) {
  const from = own + "0", to = own + "1", same = (x, y) => trimTrailingSpace(text[x]) === trimTrailingSpace(text[y]);
  const edges = (x, y) => (x === 0 || rows[x] > rows[x - 1] + 1 ? 1 : 0) + (y === rows.length || rows[y] > rows[y - 1] + 1 ? 1 : 0);
  let best = 0, score = edges(h[from], h[to]);
  for (let by = -1; h[from] + by >= low && same(h[from] + by, h[to] + by); by--) if (edges(h[from] + by, h[to] + by) > score) { best = by; score = edges(h[from] + by, h[to] + by); }
  for (let by = 1; h[to] + by <= high && same(h[from] + by - 1, h[to] + by - 1); by++) if (edges(h[from] + by, h[to] + by) > score) { best = by; score = edges(h[from] + by, h[to] + by); }
  for (const key of [from, to, other + "0", other + "1"]) h[key] += best;
}

function contentHunks(a, b) {
  const rowsA = [], rowsB = [], out = [];
  a.forEach((line, i) => { if (!blank(line)) rowsA.push(i); });
  b.forEach((line, i) => { if (!blank(line)) rowsB.push(i); });
  let fromA = 0, fromB = 0, i = 0, j = 0;
  const close = (toA, toB) => {
    let a0 = fromA, b0 = fromB, a1 = toA, b1 = toB;
    while (a0 < a1 && b0 < b1 && blank(a[a0]) && blank(b[b0])) { a0++; b0++; }
    while (a1 > a0 && b1 > b0 && blank(a[a1 - 1]) && blank(b[b1 - 1])) { a1--; b1--; }
    if (a0 < a1 || b0 < b1) out.push({ a0, a1, b0, b1 });
  };
  const keep = until => {
    while (i < until) { close(rowsA[i], rowsB[j]); fromA = rowsA[i++] + 1; fromB = rowsB[j++] + 1; }
  };
  const textA = rowsA.map(r => a[r]), textB = rowsB.map(r => b[r]);
  let low = 0, lowOther = 0;
  const found = diffKeys(textA, textB, DIFF_MAX_EDITS, trimTrailingSpace);
  found.forEach((h, index) => {
    const next = found[index + 1];
    if (h.b0 === h.b1) slide(h, "a", "b", textA, rowsA, low, next ? next.a0 : rowsA.length);
    else if (h.a0 === h.a1) slide(h, "b", "a", textB, rowsB, lowOther, next ? next.b0 : rowsB.length);
    low = h.a1; lowOther = h.b1;
  });
  for (const h of found) { keep(h.a0); i = h.a1; j = h.b1; }
  keep(rowsA.length);
  close(a.length, b.length);
  return out;
}

function stepDiff(a, b, oidA = "", oidB = "", keyA = "", keyB = "") {
  if (a === b) return { hunks: [], regions: [], startsA: null };
  const byOid = Boolean(oidA && oidB), key = byOid ? `o:${oidA}\0${oidB}` : `t:${keyA || fastKey(a)}\0${keyB || fastKey(b)}`;
  const hit = stepCache.get(key);
  if (hit && (byOid || (hit.a === a && hit.b === b))) return lruSet(stepCache, key, hit, STEP_CACHE_MAX);
  const hunks = [], regions = [];
  const edit = (aFrom, aTo, bFrom, bTo) => {
    while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) { aFrom++; bFrom++; }
    while (aTo > aFrom && bTo > bFrom && a[aTo - 1] === b[bTo - 1]) { aTo--; bTo--; }
    if (aFrom !== aTo || bFrom !== bTo) regions.push({ aFrom, aTo, bFrom, bTo });
  };
  let p = 0, aEnd = a.length, bEnd = b.length, preLines = 0;
  const minLen = Math.min(aEnd, bEnd);
  while (p < minLen && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  const preEnd = p === 0 ? 0 : a.lastIndexOf("\n", p - 1) + 1;
  while (aEnd > preEnd && bEnd > preEnd && a.charCodeAt(aEnd - 1) === b.charCodeAt(bEnd - 1)) { aEnd--; bEnd--; }
  while (aEnd < a.length && ((aEnd > preEnd && a.charCodeAt(aEnd - 1) !== 10) || (bEnd > preEnd && b.charCodeAt(bEnd - 1) !== 10))) { aEnd++; bEnd++; }
  for (let i = a.indexOf("\n"); i !== -1 && i < preEnd; i = a.indexOf("\n", i + 1)) preLines++;
  const atEnd = aEnd === a.length, mA = midLines(a, preEnd, aEnd, atEnd), mB = midLines(b, preEnd, bEnd, atEnd);
  const lineEnds = (from, to, other) => {
    for (let i = from, j = other; i < to; i++, j++) {
      if (mA.lines[i] === mB.lines[j]) continue;
      const kept = trimTrailingSpace(mA.lines[i]).length;
      edit(mA.starts[i] + kept, mA.starts[i] + mA.lines[i].length, mB.starts[j] + kept, mB.starts[j] + mB.lines[j].length);
    }
  };
  const at = (m, end, i) => (i < m.starts.length ? m.starts[i] : end);
  const compare = h => {
    let i = h.a0, j = h.b0;
    for (const x of diffKeys(mA.lines.slice(h.a0, h.a1), mB.lines.slice(h.b0, h.b1), DIFF_MAX_EDITS, trimTrailingSpace)) {
      lineEnds(i, h.a0 + x.a0, j);
      edit(at(mA, aEnd, h.a0 + x.a0), at(mA, aEnd, h.a0 + x.a1), at(mB, bEnd, h.b0 + x.b0), at(mB, bEnd, h.b0 + x.b1));
      i = h.a0 + x.a1; j = h.b0 + x.b1;
    }
    lineEnds(i, h.a1, j);
  };
  let doneA = 0, doneB = 0;
  for (const h of contentHunks(mA.lines, mB.lines)) {
    lineEnds(doneA, h.a0, doneB);
    hunks.push({
      a0: preLines + h.a0, a1: preLines + h.a1, b0: preLines + h.b0, b1: preLines + h.b1,
      aFrom: at(mA, aEnd, h.a0), aTo: at(mA, aEnd, h.a1), bFrom: at(mB, bEnd, h.b0), bTo: at(mB, bEnd, h.b1), pairs: null,
    });
    compare(h);
    doneA = h.a1; doneB = h.b1;
  }
  lineEnds(doneA, mA.lines.length, doneB);
  return lruSet(stepCache, key, { a: byOid ? "" : a, b: byOid ? "" : b, hunks, regions, startsA: null }, STEP_CACHE_MAX);
}

function regionsBetween(a, b) { return stepDiff(a, b).regions; }

function charRegions(a, b, region) {
  const left = Array.from(a.slice(region.aFrom, region.aTo)), right = Array.from(b.slice(region.bFrom, region.bTo));
  if (!left.length || !right.length || left.length + right.length > 20000) return [region];
  const offA = [0], offB = [0];
  for (const c of left) offA.push(offA[offA.length - 1] + c.length);
  for (const c of right) offB.push(offB[offB.length - 1] + c.length);
  return diffKeys(left, right, MAX_EDITS).map(h => ({ aFrom: region.aFrom + offA[h.a0], aTo: region.aFrom + offA[h.a1], bFrom: region.bFrom + offB[h.b0], bTo: region.bFrom + offB[h.b1] }));
}

function mapPosition(position, regions, side, inner = false) {
  let delta = 0;
  for (const r of regions) {
    if (position < r.aFrom || (position === r.aFrom && (side === "end" || r.aFrom < r.aTo))) return position + delta;
    if (position >= r.aTo) { delta += (r.bTo - r.bFrom) - (r.aTo - r.aFrom); continue; }
    return (side === "start") !== inner ? r.bFrom : r.bTo;
  }
  return position + delta;
}

const touched = (from, to, regions) => regions.some(r => (r.aFrom < to && r.aTo > from) || (r.aFrom === r.aTo && r.aFrom > from && r.aFrom < to));

const meaning = text => weightedLength(text.replace(/[^\p{L}\p{N}]+/gu, ""));
const lineEnd = text => text.slice(text.lastIndexOf("\n") + 1).trimStart();
const lineStart = text => text.split("\n", 1)[0].trimEnd();

function passageAt(text, from, to) {
  const raw = text.slice(from, to), own = raw.trim(), start = from + raw.length - raw.trimStart().length, end = start + own.length;
  return { own, before: text.slice(Math.max(0, start - REACH), start), after: text.slice(end, end + REACH) };
}

function keptBefore(before, left) {
  const from = before.length - commonSuffix(before, left), kept = before.slice(from);
  return from > 0 && before[from - 1] !== "\n" && kept.includes("\n") ? kept.slice(kept.indexOf("\n") + 1) : kept;
}
function keptAfter(after, right) {
  const to = commonPrefix(after, right), kept = after.slice(0, to);
  return to < after.length && after[to] !== "\n" && kept.includes("\n") ? kept.slice(0, kept.lastIndexOf("\n")) : kept;
}

function standsAgain({ own, before, after }, text, ranges) {
  const found = [];
  for (const [from, to] of own ? ranges : []) {
    for (let at = text.indexOf(own, from); at !== -1 && at + own.length <= to; at = text.indexOf(own, at + 1)) {
      const end = at + own.length, left = text.slice(Math.max(0, at - before.length), at), right = text.slice(end, end + after.length);
      const sameLine = lineEnd(before) === lineEnd(left) && lineStart(after) === lineStart(right), weight = meaning(keptBefore(before, left) + own + keptAfter(after, right));
      found.push({ from: at, to: end, weight, enough: weight >= (sameLine ? LINE_EVIDENCE : EVIDENCE_MIN) });
      if (found.length > PLACES_MAX) return null;
    }
  }
  found.sort((x, y) => y.weight - x.weight || x.from - y.from);
  const [best, other] = found;
  return best?.enough && !(other && best.weight - other.weight < CLEAR_LEAD) ? { from: best.from, to: best.to } : null;
}

const insertedIn = hunks => hunks.filter(h => h.bTo > h.bFrom).map(h => [h.bFrom, h.bTo]);

function similarIn(own, kind, b, hunks, oidB, pairsIn) {
  if (weightedLength(own) < EVIDENCE_MIN) return null;
  const mine = unitsOf(own), found = [];
  const weigh = (from, to) => {
    const raw = b.slice(from, to), text = raw.trim(), start = from + raw.length - raw.trimStart().length;
    if (!text || text.length > 3 * own.length + 20) return;
    const share = sharedUnits(mine, unitsOf(text));
    if (share.own >= OWN_SHARE) found.push({ from: start, to: start + text.length, like: share.like });
  };
  for (const h of hunks) {
    if (h.bTo <= h.bFrom) continue;
    const { all, added, kept } = pairsIn(h), used = kept.map(k => added[k.j]);
    const others = all.filter(x => used.includes(x) || (x.moved && !own.includes(b.slice(x.from, x.to).trim())));
    const clear = (from, to) => !others.some(x => x.from < to && from < x.to);
    for (const x of [{ from: h.bFrom, to: h.bTo }, ...all, ...blocksBetween(b, h.b0, h.b1, oidB, kind)]) if (clear(x.from, x.to)) weigh(x.from, x.to);
  }
  found.sort((x, y) => y.like - x.like || (x.to - x.from) - (y.to - y.from));
  const best = found[0], other = best && found.find(x => x.to <= best.from || x.from >= best.to);
  return best && !(other && best.like - other.like < LIKE_LEAD) ? { from: best.from, to: best.to } : null;
}

function blockFor(text, from, to, kind, line = false, oid = "") {
  let best = null, bestLen = Infinity, overlap = 0;
  for (const block of parsedOf(text, oid).blocks) {
    if (block.kind === "frontmatter" || block.kind === "document") continue;
    if (block.kind !== kind && !(TEXT_KINDS.has(kind) && TEXT_KINDS.has(block.kind))) continue;
    const ext = blockExtent(block, line), shared = Math.min(to, ext.to) - Math.max(from, ext.from), len = ext.to - ext.from;
    if (shared > overlap || (shared === overlap && best && len < bestLen)) { best = block; bestLen = len; overlap = shared; }
  }
  return overlap > 0 ? best : null;
}

function blocksBetween(text, line0, line1, oid = "", kind = "") {
  const out = [];
  for (const block of parsedOf(text, oid).blocks) {
    if (kind ? block.kind !== kind : !BASIC.has(block.kind)) continue;
    const ext = blockExtent(block);
    if (ext.line < line0 || ext.endLine >= line1) continue;
    if (out.length && out[out.length - 1].line <= ext.line && ext.endLine <= out[out.length - 1].endLine) continue;
    out.push({ kind: block.kind, ...ext });
  }
  return out;
}

function enclosing(text, from, to = from, oid = "") {
  let offset = from;
  while (offset < to && /\s/.test(text[offset])) offset++;
  let found = null;
  for (const block of parsedOf(text, oid).blocks) {
    if (!BASIC.has(block.kind)) continue;
    const ext = blockExtent(block);
    if (ext.from <= offset && offset < Math.max(ext.to, ext.from + 1)) found = { kind: block.kind, ...ext };
  }
  return found;
}

const blankLines = (text, from, to) => !text.slice(from, to).trim();

function standsAsLines(text, part, ranges) {
  for (const [from, to] of ranges) for (let at = text.indexOf(part, from); at !== -1 && at + part.length <= to; at = text.indexOf(part, at + 1)) {
    if (lineEnd(text.slice(Math.max(0, at - REACH), at)) === "" && lineStart(text.slice(at + part.length, at + part.length + REACH)) === "") return true;
  }
  return false;
}

function pairsOf(a, b, hunk, hunks, oidA, oidB) {
  const moves = (blocks, own, other, ranges) => blocks.map(x => {
    const part = own.slice(x.from, x.to).trim();
    return { ...x, moved: standsAsLines(other, part, meaning(part) < LINE_EVIDENCE ? ranges : [[0, other.length]]) };
  });
  const gone = moves(blocksBetween(a, hunk.a0, hunk.a1, oidA), a, b, insertedIn(hunks)), removed = gone.filter(x => !x.moved), links = [], kept = [];
  const all = moves(blocksBetween(b, hunk.b0, hunk.b1, oidB), b, a, hunks.filter(h => h.aTo > h.aFrom).map(h => [h.aFrom, h.aTo])), added = all.filter(x => !x.moved);
  if (removed.length * added.length <= PAIRS_MAX) {
    const units = added.map(y => unitsOf(b.slice(y.from, y.to)));
    removed.forEach((x, i) => {
      const mine = unitsOf(a.slice(x.from, x.to));
      units.forEach((theirs, j) => { const share = sharedUnits(mine, theirs); if (share.own >= OWN_SHARE) links.push({ i, j, like: share.like }); });
    });
  }
  links.sort((p, q) => q.like - p.like);
  const free = p => !kept.some(k => k.i === p.i || k.j === p.j);
  for (const p of links) {
    if (!free(p) || kept.some(k => (k.i < p.i) !== (k.j < p.j))) continue;
    if (!links.some(q => q !== p && (q.i === p.i || q.j === p.j) && p.like - q.like < LIKE_LEAD && free(q))) kept.push(p);
  }
  return { gone, removed, all, added, kept };
}

function partnerIn({ removed, added, kept }, target) {
  const own = kept.find(k => k.i === target);
  if (own) return { ...added[own.j], sure: true };
  let low = { i: -1, j: -1 }, high = { i: removed.length, j: added.length };
  for (const k of kept) { if (k.i < target && k.i > low.i) low = k; if (k.i > target && k.i < high.i) high = k; }
  return high.i - low.i === high.j - low.j ? added[low.j + target - low.i] : null;
}

function replaced(a, b, hunks, startsA, span, oidA = "", oidB = "") {
  const first = lineAtStarts(startsA, span.from), last = lineAtStarts(startsA, Math.max(span.from, span.to - 1));
  const hunk = hunks.find(h => h.a0 <= first && h.a1 > last);
  if (!hunk) return null;
  if (blankLines(b, hunk.bFrom, hunk.bTo)) return { end: "removed" };
  const pairs = (hunk.pairs ??= pairsOf(a, b, hunk, hunks, oidA, oidB)), { gone, removed, all, added, kept } = pairs;
  let target = removed.findIndex(x => x.from <= span.from && span.to <= Math.max(x.to, x.from + 1));
  if (target === -1) target = removed.findIndex(x => x.from < span.to && span.from < x.to);
  const alone = blankLines(a, hunk.aFrom, span.from) && blankLines(a, span.to, hunk.aTo);
  if (alone && !removed.length && gone.length) return { end: "replaced" };
  if (alone && !kept.some(k => k.i === target) && added.length !== 1) {
    if (!added.length && all.length) return { end: "replaced" };
    const [from, to] = added.length ? [added[0].from, added[added.length - 1].to] : [hunk.bFrom, hunk.bTo], text = b.slice(from, to);
    const sure = ownShare(a.slice(span.from, span.to), text) >= OWN_SHARE;
    return { from: from + text.length - text.trimStart().length, to: to - (text.length - text.trimEnd().length), sure };
  }
  const partner = target === -1 ? null : partnerIn(pairs, target);
  return partner ? { from: partner.from, to: partner.to, sure: partner.sure === true } : { end: "replaced" };
}

const withoutLineEnds = text => text.split("\n").map(trimTrailingSpace).join("\n");
const passageKey = text => fastKey(withoutLineEnds(text));

function sameOriginal(s, passage) {
  if (s.originalKey) return passageKey(passage) === s.originalKey;
  return passage === s.original || withoutLineEnds(passage) === withoutLineEnds(s.original);
}

function startState({ base, kind, mode }) {
  const text = String(base?.text ?? ""), from = Math.max(0, base?.from ?? 0), to = Math.min(text.length, base?.to ?? 0);
  const quote = text.slice(from, to), id = base?.id ?? "";
  return {
    mode: mode === "structure" ? "structure" : "text", kind, from, to, state: "unchanged",
    ended: null, watch: null, widened: false, original: quote, last: { text: quote, version: id }, version: id, trail: [],
  };
}

function trackAnchor({ base, versions = [], kind = "paragraph", mode = "text", resume = null } = {}) {
  const s = resume ? { ...resume, trail: [...(resume.trail || [])] } : startState({ base, kind, mode });
  let text = resume && base?.text === null ? null : String(base?.text ?? ""), prevOid = typeof base?.blob === "string" ? base.blob : "";
  let prevKey = text === null ? "" : textKey(text, base);
  const advance = (t, oid, key, id) => { text = t; prevOid = oid; prevKey = key; s.version = id; };
  const note = (id, rule, extra = {}) => { s.trail.push({ version: id, rule, ...extra }); if (s.trail.length > 200) s.trail.splice(0, s.trail.length - 200); };
  const end = (id, rule, reason) => {
    if (!s.ended) {
      if (text === null) s.last = { text: s.last?.text || "", version: s.version };
      else { const { before, after } = passageAt(text, s.from, s.to); s.last = { text: text.slice(s.from, s.to), version: s.version, before, after }; }
      s.ended = { rule, version: id, reason }; s.state = "ended"; s.watch = null; note(id, rule, { reason });
    } else if (s.ended.rule === "E2" && (rule === "E1" || rule === "E3")) {
      s.ended = { rule, version: id, reason }; s.watch = null; note(id, rule, { reason });
    }
  };
  const tryResume = (after, oid, id, rule, ranges) => {
    const { from, to } = standsAgain({ own: s.last.text.trim(), before: s.last.before || "", after: s.last.after || "" }, after, ranges) || {};
    if (to === undefined) return false;
    if (s.mode === "structure" && STRICT_KINDS.has(s.kind) && !blockFor(after, from, to, s.kind, s.widened, oid)) return false;
    s.from = from; s.to = to; s.ended = null; s.watch = null; s.state = "followed"; note(id, rule);
    return true;
  };
  for (const next of versions) {
    const id = next?.id ?? "", after = next?.text, nextOid = typeof next?.blob === "string" ? next.blob : "";
    if (after === null || after === undefined) { end(id, "E3", "deleted"); advance(null, "", "", id); continue; }
    const nextKey = nextOid ? "" : textKey(after, next);
    if (text === null) { advance(after, nextOid, nextKey, id); if (s.ended?.rule === "E3") tryResume(after, nextOid, id, "R3", [[0, after.length]]); continue; }
    const step = stepDiff(text, after, prevOid, nextOid, prevKey, nextKey);
    if (s.ended && s.ended.rule !== "E2") { tryResume(after, nextOid, id, "R1", insertedIn(step.hunks)); advance(after, nextOid, nextKey, id); continue; }
    if (!step.regions.length) { advance(after, nextOid, nextKey, id); continue; }
    const { hunks, regions } = step, structure = s.mode === "structure", span = s.ended?.rule === "E2" ? s.watch : { from: s.from, to: s.to };
    const own = passageAt(text, span.from, span.to), rewriteOf = part => replaced(text, after, hunks, (step.startsA ??= lineStarts(text)), part, prevOid, nextOid);
    let nextFrom, nextTo, rule, gone = false, reason = "removed", unsure = false;
    if (structure) {
      const swap = rewriteOf(span);
      if (swap?.end) { gone = true; reason = swap.end; }
      else if (swap) { nextFrom = swap.from; nextTo = swap.to; rule = "C2"; unsure = !swap.sure; }
      else { nextFrom = mapPosition(span.from, regions, "start"); nextTo = mapPosition(span.to, regions, "end"); rule = touched(span.from, span.to, regions) ? "C2" : "C1"; }
    } else if (!hunks.some(h => h.aFrom < span.to && h.aTo > span.from)) {
      nextFrom = mapPosition(span.from, regions, "start", true); nextTo = mapPosition(span.to, regions, "end", true); rule = "C1";
    } else {
      const block = enclosing(text, span.from, span.to, prevOid), part = block && block.from <= span.from && span.to <= block.to ? rewriteOf(block) : null;
      const hunk = hunks.find(h => h.aFrom <= span.from && span.to <= h.aTo), place = part ? [part.from, part.to] : hunk && [hunk.bFrom, hunk.bTo];
      const near = hunk ? regions.filter(r => r.aFrom >= hunk.aFrom && r.aTo <= hunk.aTo) : [], around = hunk ? text.slice(hunk.aFrom, span.from) + text.slice(span.to, hunk.aTo) : "";
      const alike = (meaning(around) > 0 && near.every(r => r.aFrom >= span.from && r.aTo <= span.to))
        || (part ? part.sure : !hunk || ownShare(text.slice(hunk.aFrom, hunk.aTo), after.slice(hunk.bFrom, hunk.bTo)) >= OWN_SHARE);
      if (part?.end) { gone = true; reason = part.end; }
      else if (!alike) {
        const again = standsAgain(own, after, [place]);
        if (again) { nextFrom = again.from; nextTo = again.to; rule = "C1"; }
        else gone = true;
      } else {
        const [fromA, fromB] = part ? [block.from, part.from] : [0, 0];
        const steps = part ? charRegions(text.slice(block.from, block.to), after.slice(part.from, part.to), { aFrom: 0, aTo: block.to - block.from, bFrom: 0, bTo: part.to - part.from })
          : regions.flatMap(r => r.aFrom < span.to && r.aTo > span.from ? charRegions(text, after, r) : [r]);
        const from = span.from - fromA, to = span.to - fromA;
        nextFrom = fromB + mapPosition(from, steps, "start", true); nextTo = fromB + mapPosition(to, steps, "end", true); rule = touched(from, to, steps) ? "C2" : "C1";
        if (rule === "C2" && (nextTo <= nextFrom || (!steps.some(r => r.aFrom === from && r.aTo === to) && ownShare(own.own, after.slice(nextFrom, nextTo)) < CHAR_SHARE))) gone = true;
      }
    }
    if (!gone && (nextTo <= nextFrom || !after.slice(nextFrom, nextTo).trim())) gone = true;
    if (gone || (rule === "C2" && !after.slice(nextFrom, nextTo).includes(own.own))) {
      const moved = standsAgain(own, after, insertedIn(hunks))
        || (gone || unsure ? similarIn(own.own, structure ? s.kind : "", after, hunks, nextOid, h => (h.pairs ??= pairsOf(text, after, h, hunks, prevOid, nextOid))) : null);
      if (moved) { nextFrom = moved.from; nextTo = moved.to; rule = "C4"; gone = false; }
    }
    if (gone && !structure && !s.ended) {
      const block = enclosing(text, span.from, span.to, prevOid), part = block ? rewriteOf(block) : null;
      if (block && !part) {
        const mFrom = mapPosition(block.from, regions, "start"), mTo = mapPosition(block.to, regions, "end");
        if (mTo > mFrom && after.slice(mFrom, mTo).trim()) { nextFrom = mFrom; nextTo = mTo; gone = false; }
      } else if (part && !part.end) { nextFrom = part.from; nextTo = part.to; gone = false; }
      else if (part?.end) reason = part.end;
      if (!gone) { s.mode = "structure"; s.kind = block.kind; s.widened = true; rule = "C7"; note(id, "C7", { selection: text.slice(span.from, span.to).slice(0, 200) }); }
    }
    if (gone) { end(id, "E1", reason); advance(after, nextOid, nextKey, id); continue; }
    if (s.mode === "structure") {
      const block = blockFor(after, nextFrom, nextTo, s.kind, s.widened, nextOid);
      if (block) {
        const ext = blockExtent(block, s.widened);
        if (block.kind !== s.kind) { note(id, "C6"); s.kind = block.kind; }
        if (ext.to - ext.from !== nextTo - nextFrom && rule !== "C4" && rule !== "C7") rule = rule === "C1" ? "C3" : rule;
        nextFrom = ext.from; nextTo = ext.to;
        if (s.ended?.rule === "E2") { s.ended = null; s.state = "followed"; note(id, "R2"); }
      } else if (STRICT_KINDS.has(s.kind)) {
        end(id, "E2", "broken"); s.watch = { from: nextFrom, to: nextTo }; advance(after, nextOid, nextKey, id); continue;
      }
    }
    if (rule !== "C1" && rule !== "C7") note(id, rule);
    s.from = nextFrom; s.to = nextTo; s.watch = null; advance(after, nextOid, nextKey, id);
  }
  const passage = text === null ? "" : text.slice(s.from, s.to), checkpoint = { ...s, trail: s.trail.slice(-200) };
  if (s.ended) return {
    state: "ended", rule: s.ended.rule, reason: s.ended.reason, endedAt: s.ended.version, from: null, to: null,
    kind: s.kind, widened: s.widened, last: s.last, changed: true, trail: s.trail, version: s.version, checkpoint,
  };
  const unchanged = sameOriginal(s, passage), state = unchanged ? "unchanged" : "followed", last = { text: passage, version: s.version };
  return {
    state, rule: s.trail.length ? s.trail[s.trail.length - 1].rule : "C1", reason: "", endedAt: null, from: s.from, to: s.to,
    kind: s.kind, widened: s.widened, last, changed: !unchanged, trail: s.trail, version: s.version, checkpoint: { ...checkpoint, state, last },
  };
}

function clearTrackCaches() { structCache.clear(); stepCache.clear(); }

module.exports = { TRACK_RULES, trackAnchor, regionsBetween, mapPosition, fastKey, passageKey, clearTrackCaches };
