"use strict";

const { trimTrailingSpace } = require("../ui/diff");
const { digest } = require("../markdown/markdown");
const { extentOf, isProse } = require("./structure");
const { LINE_EVIDENCE, TEXT_EVIDENCE, letters, layoutOf, parsedOf, leavesOf, rowsWithin, mapVersions, placeOf, tracesOf, repeatedRow, inSplit, pieceOf, pairsOf, linksOf, isKnown, isPlaced, sourceOf, blockTexts } = require("./version-map");

const TRACK_RULES = Object.freeze({
  C1: "Edits outside the passage shift it.",
  C2: "Edits inside the passage keep it: it goes where its characters go.",
  C3: "A followed structure grows or shrinks with its block.",
  C4: "A passage that moved is followed to the one place that proves to be it.",
  C5: "A renamed or moved note is followed through renames.",
  C6: "A text block changing among paragraph, list item and quote stays followed.",
  C7: "A rewritten text selection widens to its enclosing block.",
  E1: "The passage was removed, replaced without a partner, or stands in several equal places.",
  E2: "The structure was broken; its lines remain watched.",
  E3: "The note was deleted.",
  E4: "History is unreadable; matcher fallback applies.",
  R1: "After an end, the last followed text stands in one place again.",
  R2: "A broken structure is repaired around its watched lines.",
  R3: "A deleted note returns with its last followed text in one place.",
});
const STRICT = new Set(["table", "code", "math", "callout", "embed", "list", "heading", "footnote", "html", "comment", "rule"]);
const REACH = 64, CLEAR_LEAD = 3, PLACES_MAX = 200, TRAIL_MAX = 200, WORD = /[A-Za-z0-9_]/;

const bare = text => text.split("\n").map(trimTrailingSpace).join("\n").trim();
const passageKey = text => digest(bare(text));
const lineEnd = text => text.slice(text.lastIndexOf("\n") + 1).trimStart();
const lineStart = text => text.split("\n", 1)[0].trimEnd();

function passageAt(text, { from, to }) {
  const raw = text.slice(from, to), own = raw.trim(), start = from + raw.length - raw.trimStart().length, end = start + own.length;
  return { own, before: text.slice(Math.max(0, start - REACH), start), after: text.slice(end, end + REACH) };
}

function keptBeside(was, now, by) {
  const start = by > 0 ? 0 : was.length - 1, blank = c => c !== undefined && /\s/.test(c);
  let i = start, j = by > 0 ? 0 : now.length - 1, line = null;
  for (;;) {
    while (blank(was[i])) { if (was[i] === "\n") line = i; i += by; }
    while (blank(now[j])) j += by;
    if (was[i] === undefined || was[i] !== now[j]) break;
    i += by; j += by;
  }
  const end = was[i] === undefined || line === null || line === i - by ? i : line;
  return by > 0 ? was.slice(0, end) : was.slice(end + 1);
}

function onlyPlace({ own, before, after }, text, open) {
  const found = [], joint = (x, y) => WORD.test(x || "") && WORD.test(y || "");
  let seen = 0;
  for (let at = own ? text.indexOf(own) : -1; at !== -1; at = text.indexOf(own, at + 1)) {
    if (++seen > PLACES_MAX) return null;
    const end = at + own.length;
    if (!open(at, end) || joint(text[at - 1], own[0]) !== joint(before[before.length - 1], own[0]) || joint(own[own.length - 1], text[end]) !== joint(own[own.length - 1], after[0])) continue;
    const left = text.slice(Math.max(0, at - before.length), at), right = text.slice(end, end + after.length), line = lineEnd(before) === lineEnd(left) && lineStart(after) === lineStart(right);
    const weight = letters(keptBeside(before, left, -1)) + letters(own) + letters(keptBeside(after, right, 1)) + (line && /^#{1,6}\s/.test(lineEnd(before) + own) ? LINE_EVIDENCE : 0);
    if (weight >= (line ? LINE_EVIDENCE : TEXT_EVIDENCE)) found.push({ from: at, to: end, weight });
  }
  found.sort((x, y) => y.weight - x.weight || x.from - y.from);
  return found.length > 1 && found[0].weight - found[1].weight < CLEAR_LEAD ? { tie: true } : found[0] || null;
}

function standsAgain(map, span) {
  const place = onlyPlace(passageAt(map.before.text, span), map.after.text, (from, to) => !isKnown(map, from, to, span));
  if (!(place?.from >= 0)) return place;
  const source = onlyPlace(passageAt(map.after.text, place), map.before.text, (from, to) => (from < span.to && span.from < to) || !isPlaced(map, from, to));
  return source?.from < span.to && span.from < source.to ? place : { tie: true };
}

function inMarks(map, span) {
  const from = placeOf(map, span.from, "start"), to = placeOf(map, span.to, "end");
  return map.before.text.slice(span.from, span.to) === map.after.text.slice(from, to) ? { from, to, share: 1, same: true, moved: false } : null;
}

function isDoubled(map, span, from, to) {
  return Boolean(onlyPlace(passageAt(map.before.text, span), map.after.text, (start, end) => (start < to && from < end) || !isKnown(map, start, end, span))?.tie);
}

function gathered(map, span) {
  const [first, last] = rowsWithin(map.before, span.from, span.to);
  if (first === last) return inMarks(map, span);
  const before = map.before.text, after = map.after.text, own = before.slice(span.from, span.to), measure = letters(own) ? letters : text => text.trim().length;
  const leaves = leavesOf(map.before).slice(first, last), single = leaves[0] !== null && leaves.every(leaf => leaf === leaves[0]), groups = [];
  for (const t of tracesOf(map, span.from, span.to).sort((x, y) => x.b - y.b)) {
    const weight = measure(before.slice(t.a, t.a + t.size));
    let s = single ? groups[groups.length - 1] : groups.find(x => x.last.spot === t.spot);
    if (!s || (single && t.row - s.last.row > 1 && (!t.block || t.block !== s.last.block))) groups.push((s = { first: t, last: t, weight: 0, here: 0, lines: false, again: false, seen: new Set() }));
    if (t.b + t.size > s.last.b + s.last.size) s.last = t;
    if (s.seen.has(t.a)) continue;
    s.seen.add(t.a);
    s.weight += weight; s.here += t.here ? weight : 0; s.lines ||= t.line !== ""; s.again ||= t.line === "again";
  }
  const [best] = groups.sort((x, y) => y.weight - x.weight || y.here - x.here || x.first.b - y.first.b);
  if (!best) return null;
  const { first: head, last: tail } = best, moved = best.here * 2 < best.weight, block = single && head.block && tail.block ? { from: head.block.from, to: tail.block.to } : null;
  let from = head.b, to = tail.b + tail.size;
  if (head.here) from = Math.min(from, Math.max(placeOf(map, span.from, "start"), block ? block.from : 0));
  else for (let a = head.a; a > span.from && from > 0 && before[a - 1] === after[from - 1]; a--) from--;
  if (tail.here) to = Math.max(to, Math.min(placeOf(map, span.to, "end"), block ? Math.max(block.to, to) + (/\s$/.test(own) ? own.length - own.trimEnd().length : 0) : after.length));
  else for (let a = tail.a + tail.size; a < span.to && to < after.length && before[a] === after[to]; a++) to++;
  if (to <= from || (best.again && isDoubled(map, span, from, to))) return to > from ? { tie: true } : null;
  return { from, to, moved, lines: best.lines, share: best.weight / measure(own), same: bare(own) === bare(after.slice(from, to)) };
}

function instead(own, text, at, exactly) {
  const first = letters(own) ? text.indexOf(own) : -1;
  if (first < 0) return exactly && text ? { from: at, to: at + text.length, rule: "C2" } : null;
  return text.indexOf(own, first + 1) === -1 ? { from: at + first, to: at + first + own.length, rule: "C1" } : null;
}

function rewritten(map, span) {
  const [first, end] = rowsWithin(map.before, span.from, span.to), x = end - first === 1 ? pieceOf(map, first) : null, own = map.before.text.slice(span.from, span.to);
  if (!x) return null;
  for (const link of linksOf(map, x)) {
    let a = x.from, b = link.y.from;
    for (const run of [...link.runs, { a: x.to, b: link.y.to, size: 0 }]) {
      const anew = a <= span.from && span.to <= run.a ? instead(own, map.after.text.slice(b, run.b), b, a === span.from && run.a === span.to) : null;
      if (anew) return anew;
      a = run.a + run.size; b = run.b + run.size;
    }
  }
  const before = map.before.text.slice(x.from, span.from), after = map.before.text.slice(span.to, x.to);
  const fits = letters(before + after) ? pairsOf(map, x.gap).fresh.filter(y => y.text.length > before.length + after.length && y.text.startsWith(before) && y.text.endsWith(after)) : [];
  return fits.length === 1 ? instead(own, fits[0].text.slice(before.length, fits[0].text.length - after.length), fits[0].from + before.length, true) : null;
}

function replacement(map, span, kind) {
  const [first, end] = rowsWithin(map.before, span.from, span.to), mine = new Set();
  for (let i = first; i < end; i++) mine.add(pieceOf(map, i));
  const [x] = mine;
  if (!x || mine.has(null)) return null;
  const anew = [...mine].map(piece => pairsOf(map, piece.gap).places.get(piece)).filter(Boolean);
  if (anew.length) return { from: Math.min(...anew.map(y => y.from)), to: Math.max(...anew.map(y => y.to)), rule: "C2" };
  const { gone, fresh } = pairsOf(map, x.gap), now = fresh.filter(y => y.weight);
  if (!now.length || gone.some(z => z.weight && !mine.has(z))) return null;
  const [from, to] = [now[0].from, now[now.length - 1].to], block = parsedOf(map.after).blocks.findLast(b => b.kind === kind && b.from <= from && to <= b.to);
  return block && !isProse(kind) ? { from, to, rule: "C2" } : null;
}

function lossOf(map, span) {
  const x = pieceOf(map, rowsWithin(map.before, span.from, span.to)[0]);
  return { lost: x && pairsOf(map, x.gap).fresh.some(y => y.weight) ? "replaced" : "removed" };
}

function coreOf(layout, span, kind) {
  if (kind !== "heading" && kind !== "item") return span;
  const [first, end] = rowsWithin(layout, span.from, span.to), leaves = leavesOf(layout);
  let last = first;
  while (last + 1 < end && leaves[last + 1] === leaves[first]) last++;
  return first < end ? { from: layout.rows[first].from, to: layout.rows[last].to } : span;
}

function isWhole(layout, place, kind) {
  const block = blockFor(layout, place.from, place.to, kind), core = block && coreOf(layout, block, block.kind);
  return Boolean(core) && bare(layout.text.slice(core.from, core.to)) === bare(layout.text.slice(place.from, place.to));
}

function isCopy(map, place, kind) {
  const block = blockFor(map.after, place.from, place.to, kind);
  return Boolean(block) && blockTexts(map.before).has(map.after.text.slice(block.from, block.to));
}

function seek(map, span, kind) {
  const core = coreOf(map.before, span, kind), best = repeatedRow(map, core) || gathered(map, core);
  if (best?.tie) return { lost: "ambiguous" };
  if (best && best.share >= 1) return { from: best.from, to: best.to, rule: best.moved ? "C4" : best.same ? "C1" : "C2" };
  const again = standsAgain(map, core);
  if (again?.tie) return { lost: "ambiguous" };
  if (again && (!kind || again.weight >= TEXT_EVIDENCE || isWhole(map.after, again, kind))) return { from: again.from, to: again.to, rule: "C4" };
  if (kind) {
    if (best && (best.share >= 0.5 || !isCopy(map, best, kind))) return { from: best.from, to: best.to, rule: best.moved ? "C4" : "C2" };
    return replacement(map, core, kind) || lossOf(map, core);
  }
  const split = inSplit(map, span);
  if (split) return split.tie ? { lost: "ambiguous" } : { ...split, rule: "C1" };
  if (best && (best.lines || (best.share >= 0.5 && best.to - best.from <= 3 * (span.to - span.from) + 20))) return { from: best.from, to: best.to, rule: best.moved ? "C4" : "C2" };
  const anew = rewritten(map, span);
  if (anew) return anew;
  const block = leavesOf(map.before)[rowsWithin(map.before, span.from, span.to)[0]];
  if (!block) return lossOf(map, span);
  const found = seek(map, block, block.kind);
  return found.lost ? found : { ...found, rule: "C7", kind: block.kind };
}

function blockFor(layout, from, to, kind) {
  let best = null, size = Infinity, most = 0;
  for (const block of parsedOf(layout).blocks) {
    if (block.kind !== kind && !(isProse(kind) && isProse(block.kind))) continue;
    const shared = Math.min(to, block.to) - Math.max(from, block.from), length = block.to - block.from;
    if (shared > most || (shared === most && best && length < size)) { best = block; size = length; most = shared; }
  }
  return best;
}

function grown(map, span, place, block) {
  const { rows } = map.after, [first, end] = rowsWithin(map.after, block.from, block.to), [mine, last] = rowsWithin(map.before, span.from, span.to);
  let [low, high] = rowsWithin(map.after, Math.max(place.from, block.from), Math.min(place.to, block.to));
  const joined = row => {
    const source = sourceOf(map, row), other = source < 0 || (source >= mine && source < last) ? null : blockFor(map.before, map.before.rows[source].from, map.before.rows[source].to, block.kind);
    if (!other || (other.from < span.to && span.from < other.to)) return false;
    const [from, to] = rowsWithin(map.before, other.from, other.to);
    for (let i = from; i < to; i++) if (map.image[i] < first || map.image[i] >= end) return false;
    return true;
  };
  while (low > first && !joined(low - 1)) low--;
  while (high < end && !joined(high)) high++;
  return low === first && high === end ? null : { from: low === first ? block.from : rows[low].start, to: high === end ? block.to : rows[high - 1].to };
}

function restoredHeading(map, watch, from, to) {
  const [first] = rowsWithin(map.after, from, from + 1);
  for (const row of [first, first - 1]) {
    const at = map.after.rows[row];
    if (!at) continue;
    const block = leavesOf(map.after)[row];
    if (block?.kind !== "heading" || block.level !== watch.level || block.sectionTo < to) continue;
    const old = sourceOf(map, row);
    if (old < 0 || leavesOf(map.before)[old]?.kind !== "heading") return block;
  }
  return null;
}

function startState({ base, kind, mode }) {
  const text = String(base?.text ?? ""), from = Math.max(0, base?.from ?? 0), to = Math.min(text.length, base?.to ?? 0), quote = text.slice(from, to), id = base?.id ?? "";
  return {
    mode: mode === "structure" ? "structure" : "text", kind, from, to, state: "unchanged",
    ended: null, watch: null, widened: false, original: quote, last: { text: quote, version: id }, version: id, trail: [],
  };
}

const sameOriginal = (s, passage) => (s.originalKey ? passageKey(passage) === s.originalKey : passage === s.original || bare(passage) === bare(s.original));

function trackAnchor({ base, versions = [], kind = "paragraph", mode = "text", resume = null } = {}) {
  const s = resume ? { ...resume, trail: [...(resume.trail || [])] } : startState({ base, kind, mode });
  let text = resume && base?.text === null ? null : String(base?.text ?? "");
  const note = (id, rule, extra = {}) => { s.trail.push({ version: id, rule, ...extra }); if (s.trail.length > TRAIL_MAX) s.trail.splice(0, s.trail.length - TRAIL_MAX); };
  const end = (id, rule, reason, watch = null) => {
    if (s.ended && (s.ended.rule !== "E2" || rule === "E2")) return;
    if (!s.ended && text === null) s.last = { text: s.last?.text || "", version: s.version };
    else if (!s.ended) { const { before, after } = passageAt(text, s); s.last = { text: text.slice(s.from, s.to), version: s.version, before, after }; }
    if (watch && s.kind === "heading") watch.level = blockFor(layoutOf(text), s.from, s.to, "heading")?.level;
    s.ended = { rule, version: id, reason }; s.state = "ended"; s.watch = watch; note(id, rule, { reason });
  };
  const extent = block => (block.kind === "heading" && s.widened ? { from: block.from, to: block.to } : extentOf(block));
  const take = (id, rule, from, to) => { s.from = from; s.to = to; s.ended = null; s.watch = null; s.state = "followed"; note(id, rule); };
  const resumed = (layout, id, rule, open) => {
    const whole = { own: s.last.text.trim(), before: s.last.before || "", after: s.last.after || "" }, title = s.mode === "structure" && s.kind === "heading" ? lineStart(whole.own) : "";
    const place = onlyPlace(title ? { own: title, before: whole.before, after: (whole.own.slice(title.length) + whole.after).slice(0, REACH) } : whole, layout.text, open);
    if (!(place?.from >= 0)) return;
    const block = s.mode === "structure" ? blockFor(layout, place.from, place.to, s.kind) : null;
    if (block) { const { from, to } = extent(block); s.kind = block.kind; take(id, rule, from, to); }
    else if (s.mode !== "structure" || !STRICT.has(s.kind)) take(id, rule, place.from, place.to);
  };
  const step = (map, id) => {
    const watching = s.ended?.rule === "E2", span = watching ? s.watch : { from: s.from, to: s.to }, structure = s.mode === "structure";
    const seen = watching ? gathered(map, span) : null, found = watching ? (seen?.from >= 0 ? seen : { lost: "removed" }) : seek(map, span, structure ? s.kind : null);
    if (found.lost) {
      const rest = found.lost !== "ambiguous" && structure && !watching && s.kind === "heading" && !s.widened ? gathered(map, span) : null;
      if (rest?.from >= 0) return end(id, "E2", "broken", { from: rest.from, to: rest.to });
      return end(id, "E1", found.lost);
    }
    let { from, to, rule } = found;
    if (rule === "C7") { note(id, "C7", { selection: text.slice(s.from, s.to).slice(0, 200) }); s.mode = "structure"; s.kind = found.kind; s.widened = true; }
    if (s.mode === "structure") {
      const block = watching && s.kind === "heading" ? restoredHeading(map, span, from, to) : blockFor(map.after, from, to, s.kind);
      if (!block && STRICT.has(s.kind)) return watching ? void (s.watch = { ...span, from, to }) : end(id, "E2", "broken", { from, to });
      if (block) {
        const whole = (["list", "table", "quote", "paragraph"].includes(block.kind) && grown(map, span, { from, to }, block)) || extent(block), core = coreOf(map.after, whole, block.kind);
        if (block.kind !== s.kind) { note(id, "C6"); s.kind = block.kind; }
        if (rule === "C1" && core.from === whole.from && whole.to - whole.from !== to - from) rule = "C3";
        ({ from, to } = whole);
        if (watching) return take(id, "R2", from, to);
      }
    }
    if (rule !== "C1" && rule !== "C7") note(id, rule);
    s.from = from; s.to = to; s.watch = null;
  };
  for (const next of versions) {
    const id = next?.id ?? "", after = next?.text ?? null;
    if (after === null) end(id, "E3", "deleted");
    else if (text === null) { if (s.ended?.rule === "E3") resumed(layoutOf(after), id, "R3", () => true); }
    else {
      const map = mapVersions(text, after);
      if (s.ended && s.ended.rule !== "E2") resumed(map.after, id, "R1", s.ended.reason === "ambiguous" ? () => true : (from, to) => !isKnown(map, from, to));
      else if (map.gaps.length) step(map, id);
    }
    text = after; s.version = id;
  }
  const passage = text === null ? "" : text.slice(s.from, s.to), checkpoint = { ...s, trail: s.trail.slice(-TRAIL_MAX) };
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

module.exports = { TRACK_RULES, trackAnchor, passageKey };
