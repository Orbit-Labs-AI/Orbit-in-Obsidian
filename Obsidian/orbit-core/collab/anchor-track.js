"use strict";

const { diffKeys, trimTrailingSpace, MAX_EDITS: DIFF_MAX_EDITS } = require("../ui/diff");
const { parseStructure, extentOf } = require("./structure");
const { ownShare, OWN_SHARE, EVIDENCE_MIN, weightedLength } = require("./comment-anchor");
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
  const pos = (starts, end, i) => (i < starts.length ? starts[i] : end);
  const lineEnds = (from, to, other) => {
    for (let i = from, j = other; i < to; i++, j++) {
      if (mA.lines[i] === mB.lines[j]) continue;
      const kept = trimTrailingSpace(mA.lines[i]).length;
      edit(mA.starts[i] + kept, mA.starts[i] + mA.lines[i].length, mB.starts[j] + kept, mB.starts[j] + mB.lines[j].length);
    }
  };
  let doneA = 0, doneB = 0;
  for (const h of diffKeys(mA.lines, mB.lines, DIFF_MAX_EDITS, trimTrailingSpace)) {
    lineEnds(doneA, h.a0, doneB);
    const aFrom = pos(mA.starts, aEnd, h.a0), aTo = pos(mA.starts, aEnd, h.a1), bFrom = pos(mB.starts, bEnd, h.b0), bTo = pos(mB.starts, bEnd, h.b1);
    hunks.push({ a0: preLines + h.a0, a1: preLines + h.a1, b0: preLines + h.b0, b1: preLines + h.b1, aFrom, aTo, bFrom, bTo });
    edit(aFrom, aTo, bFrom, bTo);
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

function movedTo(removed, regions, b) {
  const own = removed.trim();
  if (!own) return null;
  let best = null;
  for (const r of regions) {
    if (r.bTo <= r.bFrom) continue;
    const inserted = b.slice(r.bFrom, r.bTo), exact = inserted.indexOf(own);
    if (exact !== -1 && inserted.indexOf(own, exact + 1) === -1) return { from: r.bFrom + exact, to: r.bFrom + exact + own.length, exact: true };
    if (weightedLength(own) < EVIDENCE_MIN) continue;
    const share = ownShare(own, inserted);
    if (share >= OWN_SHARE && inserted.length <= 3 * own.length + 20 && (!best || share > best.share)) best = { from: r.bFrom, to: r.bTo, share };
  }
  if (!best) return null;
  const text = b.slice(best.from, best.to);
  return { from: best.from + (text.length - text.trimStart().length), to: best.to - (text.length - text.trimEnd().length), exact: false };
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

function exactlyOnce(text, needle) {
  if (!needle || !needle.trim()) return -1;
  const at = text.indexOf(needle);
  return at !== -1 && text.indexOf(needle, at + 1) === -1 ? at : -1;
}

function blocksBetween(text, line0, line1, oid = "") {
  const out = [];
  for (const block of parsedOf(text, oid).blocks) {
    if (!BASIC.has(block.kind)) continue;
    const ext = blockExtent(block);
    if (ext.line < line0 || ext.endLine >= line1) continue;
    if (out.length && out[out.length - 1].line <= ext.line && ext.endLine <= out[out.length - 1].endLine) continue;
    out.push({ kind: block.kind, ...ext, text: text.slice(ext.from, ext.to) });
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

function replaced(a, b, hunks, startsA, span, oidA = "", oidB = "") {
  const first = lineAtStarts(startsA, span.from), last = lineAtStarts(startsA, Math.max(span.from, span.to - 1));
  const touching = hunks.filter(h => h.a0 <= last && h.a1 > first);
  if (!touching.length) return null;
  for (let i = 1; i < touching.length; i++) {
    if (!blankLines(a, touching[i - 1].aTo, touching[i].aFrom)) return null;
  }
  const a0 = touching[0].a0, a1 = touching[touching.length - 1].a1;
  if (a0 > first || a1 <= last) return null;
  const b0 = touching[0].b0, b1 = touching[touching.length - 1].b1;
  const aFrom = touching[0].aFrom, aTo = touching[touching.length - 1].aTo;
  const bFrom = touching[0].bFrom, bTo = touching[touching.length - 1].bTo;
  if (blankLines(b, bFrom, bTo)) return { end: "removed" };
  if (blankLines(a, aFrom, span.from) && blankLines(a, span.to, aTo)) {
    const ins = b.slice(bFrom, bTo);
    return { from: bFrom + (ins.length - ins.trimStart().length), to: bTo - (ins.length - ins.trimEnd().length), how: "exact" };
  }
  const removed = blocksBetween(a, a0, a1, oidA), added = blocksBetween(b, b0, b1, oidB);
  const target = removed.find(bl => bl.from <= span.from && span.to <= Math.max(bl.to, bl.from + 1)) || removed.find(bl => bl.from < span.to && span.from < bl.to);
  if (!target) return { end: "replaced" };
  const taken = new Set();
  let partner = null, next = 0;
  for (const bl of removed) {
    for (let idx = next; idx < added.length; idx++) {
      if (ownShare(bl.text, added[idx].text) >= OWN_SHARE) { taken.add(idx); if (bl === target) partner = added[idx]; next = idx + 1; break; }
    }
  }
  const place = removed.indexOf(target);
  if (!partner && removed.length === added.length && !taken.has(place)) partner = added[place];
  if (!partner) return { end: "replaced" };
  return { from: partner.from, to: partner.to, how: "paired", kind: partner.kind };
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
      s.last = { text: text === null ? (s.last?.text || "") : text.slice(s.from, s.to), version: s.version };
      s.ended = { rule, version: id, reason }; s.state = "ended"; s.watch = null; note(id, rule, { reason });
    } else if (s.ended.rule === "E2" && (rule === "E1" || rule === "E3")) {
      s.ended = { rule, version: id, reason }; s.watch = null; note(id, rule, { reason });
    }
  };
  const tryResume = (after, oid, id, rule) => {
    const at = exactlyOnce(after, s.last.text);
    if (at === -1) return false;
    const to = at + s.last.text.length;
    if (s.mode === "structure" && STRICT_KINDS.has(s.kind) && !blockFor(after, at, to, s.kind, s.widened, oid)) return false;
    s.from = at; s.to = to; s.ended = null; s.watch = null; s.state = "followed"; note(id, rule);
    return true;
  };
  for (const next of versions) {
    const id = next?.id ?? "", after = next?.text, nextOid = typeof next?.blob === "string" ? next.blob : "";
    if (after === null || after === undefined) { end(id, "E3", "deleted"); advance(null, "", "", id); continue; }
    const nextKey = nextOid ? "" : textKey(after, next);
    if (text === null) { advance(after, nextOid, nextKey, id); tryResume(after, nextOid, id, "R3"); continue; }
    if (s.ended && s.ended.rule !== "E2") { tryResume(after, nextOid, id, "R1"); advance(after, nextOid, nextKey, id); continue; }
    const step = stepDiff(text, after, prevOid, nextOid, prevKey, nextKey);
    if (!step.regions.length) { advance(after, nextOid, nextKey, id); continue; }
    const { hunks, regions } = step, structure = s.mode === "structure", span = s.ended?.rule === "E2" ? s.watch : { from: s.from, to: s.to };
    let nextFrom, nextTo, rule, gone = false, reason = "removed";
    if (structure) {
      const swap = replaced(text, after, hunks, (step.startsA ??= lineStarts(text)), span, prevOid, nextOid);
      if (swap?.end) { gone = true; reason = swap.end; }
      else if (swap) { nextFrom = swap.from; nextTo = swap.to; rule = "C2"; }
      else { nextFrom = mapPosition(span.from, regions, "start"); nextTo = mapPosition(span.to, regions, "end"); rule = touched(span.from, span.to, regions) ? "C2" : "C1"; }
    } else if (!touched(span.from, span.to, regions)) {
      nextFrom = mapPosition(span.from, regions, "start", true); nextTo = mapPosition(span.to, regions, "end", true); rule = "C1";
    } else {
      const steps = regions.flatMap(r => r.aFrom < span.to && r.aTo > span.from ? charRegions(text, after, r) : [r]);
      nextFrom = mapPosition(span.from, steps, "start", true); nextTo = mapPosition(span.to, steps, "end", true); rule = touched(span.from, span.to, steps) ? "C2" : "C1";
      if (rule === "C2") {
        const own = text.slice(span.from, span.to), placed = after.slice(nextFrom, nextTo);
        const inPlace = steps.some(r => r.aFrom === span.from && r.aTo === span.to);
        if (nextTo <= nextFrom || (!inPlace && ownShare(own, placed) < CHAR_SHARE)) gone = true;
      }
    }
    if (!gone && rule === "C2") {
      const own = text.slice(span.from, span.to), moved = weightedLength(own.trim()) >= EVIDENCE_MIN && !after.slice(nextFrom, nextTo).includes(own.trim()) ? movedTo(own, regions, after) : null;
      if (moved?.exact) { nextFrom = moved.from; nextTo = moved.to; rule = "C4"; }
    }
    if (!gone && (nextTo <= nextFrom || !after.slice(nextFrom, nextTo).trim())) gone = true;
    if (gone) {
      const moved = movedTo(text.slice(span.from, span.to), regions, after);
      if (moved) { nextFrom = moved.from; nextTo = moved.to; rule = "C4"; gone = false; }
    }
    if (gone && !structure && !s.ended) {
      const block = enclosing(text, span.from, span.to, prevOid);
      const swap = block ? replaced(text, after, hunks, (step.startsA ??= lineStarts(text)), block, prevOid, nextOid) : null;
      if (block && !swap) {
        const mFrom = mapPosition(block.from, regions, "start"), mTo = mapPosition(block.to, regions, "end");
        if (mTo > mFrom && after.slice(mFrom, mTo).trim()) { nextFrom = mFrom; nextTo = mTo; gone = false; }
      } else if (swap && !swap.end) { nextFrom = swap.from; nextTo = swap.to; gone = false; }
      else if (swap?.end) reason = swap.end;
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
