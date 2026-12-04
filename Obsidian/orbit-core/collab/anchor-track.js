"use strict";

const { diffKeys } = require("../ui/diff");
const { parseStructure, extentOf } = require("./structure");
const { ownShare, OWN_SHARE, EVIDENCE_MIN, weightedLength } = require("./comment-anchor");

const TRACK_RULES = Object.freeze({
  C1: "Edits outside the passage shift it.",
  C2: "Edits inside the passage, up to a complete rewrite of its lines in place, keep it: the passage is then what replaced it.",
  C3: "A followed structure grows or shrinks with its own block: items, rows and sentences added or removed stay part of it.",
  C4: "A passage removed in one version and inserted elsewhere in the same version, with its exact text or with enough of its own characters, moves there.",
  C5: "A renamed or moved note is followed through the history's renames.",
  C6: "A block of text that changes its kind among paragraph, list item and quote stays the followed structure.",
  E1: "Every character of the passage is removed in one version and nothing of it is inserted elsewhere in that version: following ends.",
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

function mapPosition(position, regions, side) {
  let delta = 0;
  for (const region of regions) {
    if (position < region.aFrom || (position === region.aFrom && (side === "end" || region.aFrom < region.aTo))) return position + delta;
    if (position >= region.aTo) { delta += (region.bTo - region.bFrom) - (region.aTo - region.aFrom); continue; }
    return side === "start" ? region.bFrom : region.bTo;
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

function blockFor(text, from, to, kind) {
  const parsed = parseStructure(text);
  let best = null, overlap = 0;
  for (const block of parsed.blocks) {
    if (block.kind === "frontmatter" || block.kind === "document") continue;
    const sameKind = block.kind === kind || (TEXT_KINDS.has(kind) && TEXT_KINDS.has(block.kind));
    if (!sameKind) continue;
    const extent = extentOf(block), shared = Math.min(to, extent.to) - Math.max(from, extent.from);
    if (shared > overlap || (shared === overlap && best && extent.to - extent.from < extentOf(best).to - extentOf(best).from)) { best = block; overlap = shared; }
  }
  return overlap > 0 ? best : null;
}

function exactlyOnce(text, needle) {
  if (!needle || !needle.trim()) return -1;
  const at = text.indexOf(needle);
  return at !== -1 && text.indexOf(needle, at + 1) === -1 ? at : -1;
}

function trackAnchor({ base, versions = [], kind = "paragraph", mode = "text" } = {}) {
  const structure = mode === "structure";
  let text = String(base?.text ?? ""), from = Math.max(0, base?.from ?? 0), to = Math.min(text.length, base?.to ?? 0);
  const original = text.slice(from, to);
  let state = "unchanged", current = kind, ended = null, watch = null, last = { text: original, version: base?.id ?? "" }, version = base?.id ?? "";
  const trail = [], note = (id, rule) => { if (trail.length < 200) trail.push({ version: id, rule }); };
  for (const next of versions) {
    const id = next?.id ?? "", after = next?.text;
    if (after === null || after === undefined) {
      if (!ended) { ended = { rule: "E3", version: id }; state = "ended"; last = { text: text.slice(from, to), version }; note(id, "E3"); }
      text = null; continue;
    }
    if (text === null) {
      text = after; version = id;
      const at = exactlyOnce(after, last.text);
      if (at !== -1) { from = at; to = at + last.text.length; ended = null; state = "followed"; note(id, "R3"); }
      continue;
    }
    const regions = regionsBetween(text, after);
    if (ended && ended.rule !== "E2") {
      const at = exactlyOnce(after, last.text);
      if (at !== -1) { from = at; to = at + last.text.length; ended = null; state = "followed"; note(id, "R1"); }
      text = after; version = id; continue;
    }
    if (!regions.length) { text = after; version = id; continue; }
    const span = ended?.rule === "E2" ? watch : { from, to };
    const steps = structure ? regions : refined(regions, text, after, span.from, span.to);
    let nextFrom = mapPosition(span.from, steps, "start"), nextTo = mapPosition(span.to, steps, "end"), rule = touched(span.from, span.to, steps) ? "C2" : "C1";
    if (!structure && rule === "C2" && nextTo > nextFrom) {
      const own = text.slice(span.from, span.to), placed = after.slice(nextFrom, nextTo);
      const inPlace = steps.some(region => region.aFrom === span.from && region.aTo === span.to);
      if (!inPlace && ownShare(own, placed) < CHAR_SHARE) nextFrom = nextTo;
    }
    if (rule === "C2") {
      const own = text.slice(span.from, span.to), moved = weightedLength(own.trim()) >= EVIDENCE_MIN && !after.slice(nextFrom, nextTo).includes(own.trim()) ? movedTo(own, regions, after) : null;
      if (moved?.exact) { nextFrom = moved.from; nextTo = moved.to; rule = "C4"; }
    }
    if (nextTo <= nextFrom || !after.slice(nextFrom, nextTo).trim()) {
      const moved = movedTo(text.slice(span.from, span.to), regions, after);
      if (moved) { nextFrom = moved.from; nextTo = moved.to; rule = "C4"; }
      else {
        if (!ended) { last = { text: text.slice(from, to), version }; ended = { rule: "E1", version: id }; state = "ended"; note(id, "E1"); }
        else if (ended.rule === "E2") { ended = { rule: "E1", version: id }; note(id, "E1"); }
        text = after; version = id; continue;
      }
    }
    if (structure) {
      const block = blockFor(after, nextFrom, nextTo, current);
      if (block) {
        const extent = extentOf(block);
        if (block.kind !== current) { note(id, "C6"); current = block.kind; }
        if (extent.to - extent.from !== nextTo - nextFrom && rule !== "C4") rule = "C3";
        nextFrom = extent.from; nextTo = extent.to;
        if (ended?.rule === "E2") { ended = null; state = "followed"; note(id, "R2"); }
      } else if (STRICT_KINDS.has(current)) {
        if (!ended) { last = { text: text.slice(from, to), version }; ended = { rule: "E2", version: id }; state = "ended"; note(id, "E2"); }
        watch = { from: nextFrom, to: nextTo }; text = after; version = id; continue;
      }
    }
    if (rule !== "C1") note(id, rule);
    from = nextFrom; to = nextTo; watch = null; text = after; version = id;
    if (!ended) state = after.slice(from, to) === original ? "unchanged" : "followed";
  }
  const passage = text === null ? "" : text.slice(from, to);
  if (ended) return { state: "ended", rule: ended.rule, endedAt: ended.version, from: null, to: null, kind: current, last, changed: true, trail, version };
  return { state: passage === original ? "unchanged" : "followed", rule: trail.length ? trail[trail.length - 1].rule : "C1", endedAt: null, from, to, kind: current, last: { text: passage, version }, changed: passage !== original, trail, version };
}

module.exports = { TRACK_RULES, trackAnchor, regionsBetween, mapPosition };
