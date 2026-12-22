"use strict";

const { trimTrailingSpace } = require("../ui/diff");
const { digest } = require("../markdown/markdown");
const { extentOf, isProse } = require("./structure");
const { LINE_EVIDENCE, TEXT_EVIDENCE, letters, finish, parsedOf, leavesOf, rowsWithin, placeOf, tracesOf, isTied, inWhole, pieceOf, pairsOf, linksOf, isKnown, isPlaced, sourceOf, blockTexts } = require("./version-map");

const STRICT = new Set(["table", "code", "math", "callout", "embed", "list", "heading", "footnote", "html", "comment", "rule"]), GROWS = new Set(["list", "table", "quote", "paragraph"]);
const REACH = 64, CLEAR_LEAD = 3, PLACES_MAX = 200, WORD = /[A-Za-z0-9_]/;
const TIE = Object.freeze({ reason: "ambiguous" });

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
    if (weight >= (line ? LINE_EVIDENCE : TEXT_EVIDENCE)) found.push({ from: at, to: end, weight, same: true });
  }
  found.sort((x, y) => y.weight - x.weight || x.from - y.from);
  return found.length > 1 && found[0].weight - found[1].weight < CLEAR_LEAD ? TIE : found[0] || null;
}

function standsAgain(map, span) {
  const passage = passageAt(map.before.text, span), [first, last] = rowsWithin(map.before, span.from, span.to);
  if (last === first + 1 && map.paired.has(first) && letters(passage.own) < TEXT_EVIDENCE) return null;
  const place = onlyPlace(passage, map.after.text, (from, to) => !isKnown(map, from, to, span));
  if (!place || place === TIE) return place;
  const source = onlyPlace(passageAt(map.after.text, place), map.before.text, (from, to) => (from < span.to && span.from < to) || !isPlaced(map, from, to));
  return source?.from < span.to && span.from < source.to ? place : TIE;
}

function* inMarks(map, span) {
  const from = yield* placeOf(map, span.from, "start"), to = yield* placeOf(map, span.to, "end");
  return map.before.text.slice(span.from, span.to) === map.after.text.slice(from, to) ? { from, to, share: 1, same: true, moved: false } : null;
}

function isDoubled(map, span, from, to) {
  return onlyPlace(passageAt(map.before.text, span), map.after.text, (start, end) => (start < to && from < end) || !isKnown(map, start, end, span)) === TIE;
}

function* gathered(map, span) {
  const [first, last] = rowsWithin(map.before, span.from, span.to);
  if (first === last) return yield* inMarks(map, span);
  if (isTied(map, span.from, span.to)) return TIE;
  const before = map.before.text, after = map.after.text, own = before.slice(span.from, span.to), measure = letters(own) ? letters : text => text.trim().length;
  const leaves = leavesOf(map.before).slice(first, last), single = leaves[0] !== null && leaves.every(leaf => leaf === leaves[0]), groups = [];
  yield;
  for (const t of (yield* tracesOf(map, span.from, span.to)).sort((x, y) => x.b - y.b)) {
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
  if (head.here) from = Math.min(from, Math.max(yield* placeOf(map, span.from, "start"), block ? block.from : 0));
  else for (let a = head.a; a > span.from && from > 0 && before[a - 1] === after[from - 1]; a--) from--;
  if (tail.here) to = Math.max(to, Math.min(yield* placeOf(map, span.to, "end"), block ? Math.max(block.to, to) + (/\s$/.test(own) ? own.length - own.trimEnd().length : 0) : after.length));
  else for (let a = tail.a + tail.size; a < span.to && to < after.length && before[a] === after[to]; a++) to++;
  if (to <= from) return null;
  return best.again && isDoubled(map, span, from, to) ? TIE : { from, to, moved, lines: best.lines, share: best.weight / measure(own), same: bare(own) === bare(after.slice(from, to)) };
}

function instead(own, text, at, exactly) {
  const first = letters(own) ? text.indexOf(own) : -1, anew = text.trim(), lead = text.length - text.trimStart().length;
  if (first < 0) return exactly && anew ? { from: at + lead, to: at + lead + anew.length, rule: "C2" } : null;
  return text.indexOf(own, first + 1) === -1 ? { from: at + first, to: at + first + own.length, rule: "C1", same: true } : null;
}

function* rewritten(map, span) {
  const [first, end] = rowsWithin(map.before, span.from, span.to), x = end - first === 1 ? pieceOf(map, first) : null, own = map.before.text.slice(span.from, span.to);
  if (!x) return null;
  const links = yield* linksOf(map, x), { places, fresh } = yield* pairsOf(map, x), place = links[0]?.y || places.get(x), was = map.before.text;
  for (const link of links) {
    let a = x.from, b = link.y.from;
    for (const run of [...link.runs, { a: x.to, b: link.y.to, size: 0 }]) {
      const anew = a <= span.from && span.to <= run.a ? instead(own, map.after.text.slice(b, run.b), b, was.slice(a, run.a).trim() === own.trim()) : null;
      if (anew) return anew;
      a = run.a + run.size; b = run.b + run.size;
    }
  }
  if (place && own.trim() === x.text) return { from: place.from, to: place.to, rule: "C2" };
  const before = map.before.text.slice(x.from, span.from), after = map.before.text.slice(span.to, x.to);
  const fits = letters(before + after) ? fresh.filter(y => y.text.length > before.length + after.length && y.text.startsWith(before) && y.text.endsWith(after)) : [];
  return fits.length === 1 ? instead(own, fits[0].text.slice(before.length, fits[0].text.length - after.length), fits[0].from + before.length, true) : null;
}

function* replacement(map, span, kind) {
  const [first, end] = rowsWithin(map.before, span.from, span.to), mine = new Set();
  for (let i = first; i < end; i++) mine.add(pieceOf(map, i));
  const [x] = mine;
  if (!x || mine.has(null)) return null;
  const anew = [];
  for (const piece of mine) {
    const y = (yield* pairsOf(map, piece)).places.get(piece);
    if (y) anew.push(y);
  }
  if (anew.length) return { from: Math.min(...anew.map(y => y.from)), to: Math.max(...anew.map(y => y.to)), rule: "C2" };
  const { gone, fresh } = yield* pairsOf(map, x), now = fresh.filter(y => y.weight);
  if (!now.length || gone.some(z => z.weight && !mine.has(z))) return null;
  const [from, to] = [now[0].from, now[now.length - 1].to], block = parsedOf(map.after).blocks.findLast(b => b.kind === kind && b.from <= from && to <= b.to);
  return block && !isProse(kind) ? { from, to, rule: "C2" } : null;
}

function* lossOf(map, span) {
  const x = pieceOf(map, rowsWithin(map.before, span.from, span.to)[0]);
  return { reason: x && (yield* pairsOf(map, x)).fresh.some(y => y.weight) ? "replaced" : "removed" };
}

function coreOf(layout, span, kind) {
  if (kind !== "heading" && kind !== "item") return span;
  const [first, end] = rowsWithin(layout, span.from, span.to), leaves = leavesOf(layout);
  let last = first;
  while (last + 1 < end && leaves[last + 1] === leaves[first]) last++;
  return first < end ? { from: layout.rows[first].from, to: layout.rows[last].to } : span;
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

function isWhole(layout, place, kind) {
  const block = blockFor(layout, place.from, place.to, kind), core = block && coreOf(layout, block, block.kind);
  return Boolean(core) && bare(layout.text.slice(core.from, core.to)) === bare(layout.text.slice(place.from, place.to));
}

function isCopy(map, place, kind) {
  const block = blockFor(map.after, place.from, place.to, kind);
  return Boolean(block) && blockTexts(map.before).has(map.after.text.slice(block.from, block.to));
}

function* seek(map, span, kind) {
  const core = coreOf(map.before, span, kind), best = yield* gathered(map, core);
  if (best === TIE) return TIE;
  const follow = { from: best?.from, to: best?.to, same: best?.same, rule: best?.moved ? "C4" : "C2" };
  if (best && best.share >= 1) return best.same && !best.moved ? { ...follow, rule: "C1" } : follow;
  const again = standsAgain(map, core);
  if (again === TIE) return TIE;
  if (again && (!kind || again.weight >= TEXT_EVIDENCE || isWhole(map.after, again, kind))) return { ...again, rule: "C4" };
  if (kind) return best && (best.share >= 0.5 || !isCopy(map, best, kind)) ? follow : (yield* replacement(map, core, kind)) || (yield* lossOf(map, core));
  const whole = inWhole(map, span);
  if (whole) return whole.tie ? TIE : { ...whole, same: true, rule: "C1" };
  if (best && (best.lines || (best.share >= 0.5 && best.to - best.from <= 3 * (span.to - span.from) + 20))) return follow;
  const anew = yield* rewritten(map, span);
  if (anew) return anew;
  const block = leavesOf(map.before)[rowsWithin(map.before, span.from, span.to)[0]], found = block ? yield* seek(map, block, block.kind) : yield* lossOf(map, span);
  return found.reason ? found : { ...found, same: false, rule: "C7", kind: block.kind };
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

function covered(map, span, { from, to }, block, titled) {
  const whole = (GROWS.has(block.kind) && grown(map, span, { from, to }, block)) || (block.kind === "heading" && titled ? { from: block.from, to: block.to } : extentOf(block)), core = coreOf(map.after, whole, block.kind);
  return { from: whole.from, to: whole.to, kind: block.kind, resized: core.from === whole.from && whole.to - whole.from !== to - from };
}

const placePassage = (map, span, options) => finish(placeSteps(map, span, options));

function* placeSteps(map, span, { kind = null, titled = false } = {}) {
  const found = yield* seek(map, span, kind);
  if (found.reason) {
    const rest = found !== TIE && kind === "heading" && !titled ? yield* gathered(map, span) : null;
    return rest && rest !== TIE ? { certain: false, reason: "broken", watch: { from: rest.from, to: rest.to } } : { certain: false, reason: found.reason, watch: null };
  }
  const { from, to, rule, same } = found, as = found.kind || kind, block = as ? blockFor(map.after, from, to, as) : null;
  if (as && !block && STRICT.has(as)) return { certain: false, reason: "broken", watch: { from, to } };
  const place = block ? covered(map, span, found, block, titled || rule === "C7") : { from, to, kind: as, resized: false };
  return { certain: true, reason: "", rule: rule === "C1" && place.resized ? "C3" : rule, from: place.from, to: place.to, kind: place.kind, sought: as, same };
}

function restoredHeading(map, level, from, to) {
  const [first] = rowsWithin(map.after, from, from + 1);
  for (const row of [first, first - 1]) {
    const at = map.after.rows[row], block = at ? leavesOf(map.after)[row] : null;
    if (block?.kind !== "heading" || block.level !== level || block.sectionTo < to) continue;
    const old = sourceOf(map, row);
    if (old < 0 || leavesOf(map.before)[old]?.kind !== "heading") return block;
  }
  return null;
}

function* watchBroken(map, watch, { kind, titled = false }) {
  const seen = yield* gathered(map, watch);
  if (!seen || seen === TIE) return null;
  const block = kind === "heading" ? restoredHeading(map, watch.level, seen.from, seen.to) : blockFor(map.after, seen.from, seen.to, kind);
  return { watch: { ...watch, from: seen.from, to: seen.to }, place: block ? covered(map, watch, seen, block, titled) : null };
}

const levelOf = (layout, { from, to }) => blockFor(layout, from, to, "heading")?.level;

module.exports = { placePassage, placeSteps, watchBroken, levelOf, bare, passageKey };
