"use strict";

const { diffKeys } = require("../ui/diff");
const { parseStructure, extentOf } = require("./structure");
const { ownShare, OWN_SHARE, EVIDENCE_MIN, weightedLength } = require("./comment-anchor");

const TRACK_RULES = Object.freeze({
  C1: "Edits outside the passage shift it.",
  C2: "Edits inside the passage keep it. When one hunk removes all of a structure's lines: if the hunk removed exactly its block, the lines the hunk inserted are the passage; if the hunk covers more, the hunk's removed and inserted blocks are paired in order, first by evidence (at least 60 % of a removed block's own units in an inserted block), then by position when both sides have the same number of blocks, and the partner is the passage.",
  C3: "A followed structure grows or shrinks with its own block: items, rows and sentences added or removed stay part of it.",
  C4: "A passage removed in one version and inserted elsewhere in the same version, with its exact text or with enough of its own characters, moves there.",
  C5: "A renamed or moved note is followed through the history's renames.",
  C6: "A block of text that changes its kind among paragraph, list item and quote stays the followed structure.",
  C7: "A text selection whose own characters are gone while its enclosing block continues by the block rules is followed on that block: the scope widens from the selection to its block, and the selection stays in the trail.",
  E1: "The passage is removed in one version and nothing of it is inserted elsewhere in that version (reason removed), or its block was replaced together with its surroundings and found no partner (reason replaced): following ends.",
  E2: "The structure is broken: no block of its kind covers the followed lines any more (a table without its delimiter row, a code block or formula without its fence, a callout without its marker, an embed without its link, a list without its items, a section without its heading): following ends and its lines are still watched.",
  E3: "The note is deleted: following ends.",
  E4: "The history between the selection's version and now cannot be read: the comment is not followed, and the matcher places it or leaves it detached.",
  R1: "After an end, the last followed text appears again exactly once in a later version: following resumes there.",
  R2: "A broken structure is repaired around the lines that were still watched: following resumes.",
  R3: "A deleted note comes back and its last followed text is found exactly once: following resumes.",
});
const TEXT_KINDS = new Set(["paragraph", "item", "quote"]);
const STRICT_KINDS = new Set(["table", "code", "math", "callout", "embed", "list", "heading", "footnote", "html", "comment", "rule"]);
const MAX_EDITS = 2000, CHAR_SHARE = 0.5;

function lineStarts(text) { const starts = [0]; for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1); return starts; }

function regionsBetween(a, b) {
  if (a === b) return [];
  const linesA = a.split("\n"), linesB = b.split("\n"), startsA = lineStarts(a), startsB = lineStarts(b);
  const at = (starts, text, line) => line < starts.length ? starts[line] : text.length;
  const out = [];
  for (const hunk of diffKeys(linesA, linesB, MAX_EDITS)) {
    let aFrom = at(startsA, a, hunk.a0), aTo = at(startsA, a, hunk.a1), bFrom = at(startsB, b, hunk.b0), bTo = at(startsB, b, hunk.b1);
    while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) { aFrom++; bFrom++; }
    while (aTo > aFrom && bTo > bFrom && a[aTo - 1] === b[bTo - 1]) { aTo--; bTo--; }
    if (aFrom === aTo && bFrom === bTo) continue;
    out.push({ aFrom, aTo, bFrom, bTo });
  }
  return out;
}

function charRegions(a, b, region) {
  const left = Array.from(a.slice(region.aFrom, region.aTo)), right = Array.from(b.slice(region.bFrom, region.bTo));
  if (!left.length || !right.length || left.length + right.length > 20000) return [region];
  const offsetsA = [0], offsetsB = [0];
  for (const char of left) offsetsA.push(offsetsA[offsetsA.length - 1] + char.length);
  for (const char of right) offsetsB.push(offsetsB[offsetsB.length - 1] + char.length);
  return diffKeys(left, right, MAX_EDITS).map(hunk => ({ aFrom: region.aFrom + offsetsA[hunk.a0], aTo: region.aFrom + offsetsA[hunk.a1], bFrom: region.bFrom + offsetsB[hunk.b0], bTo: region.bFrom + offsetsB[hunk.b1] }));
}

function refined(regions, a, b, from, to) {
  return regions.flatMap(region => region.aFrom < to && region.aTo > from ? charRegions(a, b, region) : [region]);
}

function mapPosition(position, regions, side, inner = false) {
  let delta = 0;
  for (const region of regions) {
    if (position < region.aFrom || (position === region.aFrom && (side === "end" || region.aFrom < region.aTo))) return position + delta;
    if (position >= region.aTo) { delta += (region.bTo - region.bFrom) - (region.aTo - region.aFrom); continue; }
    return (side === "start") !== inner ? region.bFrom : region.bTo;
  }
  return position + delta;
}

function touched(from, to, regions) { return regions.some(region => region.aFrom < to && region.aTo > from || (region.aFrom === region.aTo && region.aFrom > from && region.aFrom < to)); }

function movedTo(removed, regions, b) {
  const own = removed.trim();
  if (!own) return null;
  let best = null;
  for (const region of regions) {
    if (region.bTo <= region.bFrom) continue;
    const inserted = b.slice(region.bFrom, region.bTo), exact = inserted.indexOf(own);
    if (exact !== -1 && inserted.indexOf(own, exact + 1) === -1) return { from: region.bFrom + exact, to: region.bFrom + exact + own.length, exact: true };
    if (weightedLength(own) < EVIDENCE_MIN) continue;
    const share = ownShare(own, inserted);
    if (share >= OWN_SHARE && inserted.length <= 3 * own.length + 20 && (!best || share > best.share)) best = { from: region.bFrom, to: region.bTo, share, exact: false };
  }
  if (!best) return null;
  const text = b.slice(best.from, best.to), lead = text.length - text.trimStart().length, tail = text.length - text.trimEnd().length;
  return { from: best.from + lead, to: best.to - tail, exact: false };
}

function blockFor(text, from, to, kind, line = false) {
  const parsed = parseStructure(text);
  let best = null, overlap = 0;
  for (const block of parsed.blocks) {
    if (block.kind === "frontmatter" || block.kind === "document") continue;
    const sameKind = block.kind === kind || (TEXT_KINDS.has(kind) && TEXT_KINDS.has(block.kind));
    if (!sameKind) continue;
    const extent = line && block.kind === "heading" ? block : extentOf(block), shared = Math.min(to, extent.to) - Math.max(from, extent.from);
    if (shared > overlap || (shared === overlap && best && extent.to - extent.from < (line && best.kind === "heading" ? best : extentOf(best)).to - (line && best.kind === "heading" ? best : extentOf(best)).from)) { best = block; overlap = shared; }
  }
  return overlap > 0 ? best : null;
}

function exactlyOnce(text, needle) {
  if (!needle || !needle.trim()) return -1;
  const at = text.indexOf(needle);
  return at !== -1 && text.indexOf(needle, at + 1) === -1 ? at : -1;
}

function lineHunks(a, b) {
  if (a === b) return [];
  const linesA = a.split("\n"), linesB = b.split("\n"), startsA = lineStarts(a), startsB = lineStarts(b);
  const at = (starts, text, line) => line < starts.length ? starts[line] : text.length;
  return diffKeys(linesA, linesB, MAX_EDITS).map(hunk => ({ ...hunk, aFrom: at(startsA, a, hunk.a0), aTo: at(startsA, a, hunk.a1), bFrom: at(startsB, b, hunk.b0), bTo: at(startsB, b, hunk.b1) }));
}

const BASIC = new Set(["paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);

function blocksBetween(text, line0, line1) {
  const out = [];
  for (const block of parseStructure(text).blocks) {
    if (!BASIC.has(block.kind)) continue;
    const extent = block.kind === "heading" ? { from: block.from, to: block.to, line: block.line, endLine: block.endLine } : extentOf(block);
    if (extent.line < line0 || extent.endLine >= line1) continue;
    if (out.length && out[out.length - 1].line <= extent.line && extent.endLine <= out[out.length - 1].endLine) continue;
    out.push({ kind: block.kind, ...extent, text: text.slice(extent.from, extent.to) });
  }
  return out;
}

function enclosing(text, offset) {
  let found = null;
  for (const block of parseStructure(text).blocks) {
    if (!BASIC.has(block.kind)) continue;
    const extent = block.kind === "heading" ? { from: block.from, to: block.to, line: block.line, endLine: block.endLine } : extentOf(block);
    if (extent.from <= offset && offset < Math.max(extent.to, extent.from + 1)) found = { kind: block.kind, ...extent };
  }
  return found;
}

const blankLines = (text, from, to) => !text.slice(from, to).trim();

function replaced(a, b, hunks, span, kind) {
  const lineOf = offset => a.slice(0, offset).split("\n").length - 1;
  const first = lineOf(span.from), last = lineOf(Math.max(span.from, span.to - 1));
  const touching = hunks.filter(hunk => hunk.a0 <= last && hunk.a1 > first);
  if (!touching.length) return null;
  const a0 = Math.min(...touching.map(hunk => hunk.a0)), a1 = Math.max(...touching.map(hunk => hunk.a1));
  if (a0 > first || a1 <= last) return null;
  const merged = { a0, a1, b0: Math.min(...touching.map(hunk => hunk.b0)), b1: Math.max(...touching.map(hunk => hunk.b1)), aFrom: Math.min(...touching.map(hunk => hunk.aFrom)), aTo: Math.max(...touching.map(hunk => hunk.aTo)), bFrom: Math.min(...touching.map(hunk => hunk.bFrom)), bTo: Math.max(...touching.map(hunk => hunk.bTo)) };
  if (blankLines(b, merged.bFrom, merged.bTo)) return { end: "removed" };
  const exact = blankLines(a, merged.aFrom, span.from) && blankLines(a, span.to, merged.aTo);
  if (exact) {
    const inserted = b.slice(merged.bFrom, merged.bTo), lead = inserted.length - inserted.trimStart().length, tail = inserted.length - inserted.trimEnd().length;
    return { from: merged.bFrom + lead, to: merged.bTo - tail, how: "exact" };
  }
  const removed = blocksBetween(a, merged.a0, merged.a1), added = blocksBetween(b, merged.b0, merged.b1);
  const target = removed.find(block => block.from <= span.from && span.to <= Math.max(block.to, block.from + 1)) || removed.find(block => block.from < span.to && span.from < block.to);
  if (!target) return { end: "replaced" };
  const taken = new Set();
  let partner = null, next = 0;
  for (const block of removed) {
    for (let index = next; index < added.length; index++) {
      if (ownShare(block.text, added[index].text) >= OWN_SHARE) { taken.add(index); if (block === target) partner = added[index]; next = index + 1; break; }
    }
  }
  const place = removed.indexOf(target);
  if (!partner && removed.length === added.length && !taken.has(place)) partner = added[place];
  if (!partner) return { end: "replaced" };
  return { from: partner.from, to: partner.to, how: "paired", kind: partner.kind };
}

function startState({ base, kind, mode }) {
  const text = String(base?.text ?? ""), from = Math.max(0, base?.from ?? 0), to = Math.min(text.length, base?.to ?? 0);
  return { mode: mode === "structure" ? "structure" : "text", kind, from, to, state: "unchanged", ended: null, watch: null, widened: false, original: text.slice(from, to), last: { text: text.slice(from, to), version: base?.id ?? "" }, version: base?.id ?? "", trail: [] };
}

function trackAnchor({ base, versions = [], kind = "paragraph", mode = "text", resume = null } = {}) {
  const s = resume ? { ...resume, trail: [...(resume.trail || [])] } : startState({ base, kind, mode });
  let text = resume && base?.text === null ? null : String(base?.text ?? "");
  const note = (id, rule, extra = {}) => { s.trail.push({ version: id, rule, ...extra }); if (s.trail.length > 200) s.trail.splice(0, s.trail.length - 200); };
  const end = (id, rule, reason) => { if (!s.ended) { s.last = { text: text.slice(s.from, s.to), version: s.version }; s.ended = { rule, version: id, reason }; s.state = "ended"; note(id, rule, { reason }); } else if (s.ended.rule === "E2" && rule === "E1") { s.ended = { rule, version: id, reason }; note(id, rule, { reason }); } };
  for (const next of versions) {
    const id = next?.id ?? "", after = next?.text;
    if (after === null || after === undefined) { end(id, "E3", "deleted"); text = null; s.version = id; continue; }
    if (text === null) {
      text = after; s.version = id;
      const at = exactlyOnce(after, s.last.text);
      if (at !== -1) { s.from = at; s.to = at + s.last.text.length; s.ended = null; s.state = "followed"; note(id, "R3"); }
      continue;
    }
    if (s.ended && s.ended.rule !== "E2") {
      const at = exactlyOnce(after, s.last.text);
      if (at !== -1) { s.from = at; s.to = at + s.last.text.length; s.ended = null; s.state = "followed"; note(id, "R1"); }
      text = after; s.version = id; continue;
    }
    const regions = regionsBetween(text, after);
    if (!regions.length) { text = after; s.version = id; continue; }
    const structure = s.mode === "structure", span = s.ended?.rule === "E2" ? s.watch : { from: s.from, to: s.to };
    const hunks = lineHunks(text, after);
    let nextFrom, nextTo, rule, gone = false, reason = "removed";
    if (structure) {
      const swap = replaced(text, after, hunks, span, s.kind);
      if (swap?.end) { gone = true; reason = swap.end; }
      else if (swap) { nextFrom = swap.from; nextTo = swap.to; rule = "C2"; }
      else { nextFrom = mapPosition(span.from, regions, "start"); nextTo = mapPosition(span.to, regions, "end"); rule = touched(span.from, span.to, regions) ? "C2" : "C1"; }
    } else {
      const steps = refined(regions, text, after, span.from, span.to);
      nextFrom = mapPosition(span.from, steps, "start", true); nextTo = mapPosition(span.to, steps, "end", true); rule = touched(span.from, span.to, steps) ? "C2" : "C1";
      if (rule === "C2") {
        const own = text.slice(span.from, span.to), placed = after.slice(nextFrom, nextTo);
        const inPlace = steps.some(region => region.aFrom === span.from && region.aTo === span.to);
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
      const block = enclosing(text, span.from);
      const swap = block ? replaced(text, after, hunks, block, block.kind) : null;
      if (block && !swap) { const mapped = { from: mapPosition(block.from, regions, "start"), to: mapPosition(block.to, regions, "end") }; if (mapped.to > mapped.from && after.slice(mapped.from, mapped.to).trim()) { nextFrom = mapped.from; nextTo = mapped.to; gone = false; } }
      else if (swap && !swap.end) { nextFrom = swap.from; nextTo = swap.to; gone = false; }
      else if (swap?.end) reason = swap.end;
      if (!gone) { s.mode = "structure"; s.kind = block.kind; s.widened = true; rule = "C7"; note(id, "C7", { selection: text.slice(span.from, span.to).slice(0, 200) }); }
    }
    if (gone) { end(id, "E1", reason); text = after; s.version = id; continue; }
    if (s.mode === "structure") {
      const block = blockFor(after, nextFrom, nextTo, s.kind, s.widened);
      if (block) {
        const extent = s.widened && block.kind === "heading" ? { from: block.from, to: block.to } : extentOf(block);
        if (block.kind !== s.kind) { note(id, "C6"); s.kind = block.kind; }
        if (extent.to - extent.from !== nextTo - nextFrom && rule !== "C4" && rule !== "C7") rule = rule === "C1" ? "C3" : rule;
        nextFrom = extent.from; nextTo = extent.to;
        if (s.ended?.rule === "E2") { s.ended = null; s.state = "followed"; note(id, "R2"); }
      } else if (STRICT_KINDS.has(s.kind)) {
        end(id, "E2", "broken"); s.watch = { from: nextFrom, to: nextTo }; text = after; s.version = id; continue;
      }
    }
    if (rule !== "C1" && rule !== "C7") note(id, rule);
    s.from = nextFrom; s.to = nextTo; s.watch = null; text = after; s.version = id;
  }
  const passage = text === null ? "" : text.slice(s.from, s.to);
  const checkpoint = { ...s, trail: s.trail.slice(-200) };
  if (s.ended) return { state: "ended", rule: s.ended.rule, reason: s.ended.reason, endedAt: s.ended.version, from: null, to: null, kind: s.kind, widened: s.widened, last: s.last, changed: true, trail: s.trail, version: s.version, checkpoint };
  const state = passage === s.original ? "unchanged" : "followed";
  return { state, rule: s.trail.length ? s.trail[s.trail.length - 1].rule : "C1", reason: "", endedAt: null, from: s.from, to: s.to, kind: s.kind, widened: s.widened, last: { text: passage, version: s.version }, changed: passage !== s.original, trail: s.trail, version: s.version, checkpoint: { ...checkpoint, state, last: { text: passage, version: s.version } } };
}

module.exports = { TRACK_RULES, trackAnchor, regionsBetween, mapPosition };
