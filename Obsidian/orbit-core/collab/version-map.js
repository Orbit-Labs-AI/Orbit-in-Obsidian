"use strict";

const { diffKeys } = require("../ui/diff");
const { parseStructure, isProse } = require("./structure");
const { resembles, otherPieces } = require("./piece-index");
const { LINE_EVIDENCE, letters, rowsOf, placesOf } = require("./text-rows");
const { heaviest, bestSlide, matchRows } = require("./row-match");

const LEAVES = new Set(["frontmatter", "paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);
const TEXT_EVIDENCE = 18, OWN_SHARE = 0.6, NEAR_SHARE = 0.4, LEAD = 0.1, BREAK = 3;
const MAX_EDITS = 2000, TEXT_MAX = 20000, PAIRS_MAX = 14400, CACHE_CHARS = 16 * 1024 * 1024, CACHE_MAX = 256;
const HERE = "here", STOPS = /[。！？；.!?;]/, PAUSES = /[\s，、：,:]/;

const layouts = new Map(), maps = new Map();

function sampled(text) {
  const step = text.length > 2048 ? Math.max(1, (text.length / 1024) | 0) : 1;
  let one = 2166136261, two = 16777619;
  for (let i = 0; i < text.length; i += step) {
    one = Math.imul(one ^ text.charCodeAt(i), 16777619);
    two = Math.imul(two ^ (text.charCodeAt(i) + i), 2246822519);
  }
  return text.length + ":" + (one >>> 0) + ":" + (two >>> 0);
}

function keep(cache, key, value) {
  cache.delete(key); cache.set(key, value);
  let chars = 0;
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  for (const entry of cache.values()) chars += entry.size;
  for (const [old, entry] of cache) { if (chars <= CACHE_CHARS || old === key) break; cache.delete(old); chars -= entry.size; }
  return value;
}

function layoutOf(text) {
  const key = sampled(text), hit = layouts.get(key);
  if (hit?.text === text) return hit;
  return keep(layouts, key, { key, text, size: text.length, rows: rowsOf(text), places: null, texts: null, parsed: null, leaves: null });
}

const placesIn = layout => (layout.places ??= placesOf(layout.rows));
const blockTexts = layout => (layout.texts ??= new Set(leavesOf(layout).filter(Boolean).map(block => layout.text.slice(block.from, block.to))));
const parsedOf = layout => (layout.parsed ??= parseStructure(layout.text));

function leavesOf(layout) {
  if (layout.leaves) return layout.leaves;
  const { blocks } = parsedOf(layout), open = [];
  let next = 0;
  return (layout.leaves = layout.rows.map(row => {
    for (; next < blocks.length && blocks[next].from <= row.from; next++) if (LEAVES.has(blocks[next].kind)) open.push(blocks[next]);
    while (open.length && open[open.length - 1].to < row.from) open.pop();
    return open[open.length - 1] || null;
  }));
}

function rowsWithin(layout, from, to) {
  const { rows } = layout;
  let low = 0, high = rows.length;
  while (low < high) { const mid = (low + high) >> 1; if (rows[mid].to <= from) low = mid + 1; else high = mid; }
  let end = low;
  while (end < rows.length && rows[end].from < to) end++;
  return [low, end];
}

function finish(steps) {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

const mapVersions = (before, after) => finish(versionSteps(before, after));

function* versionSteps(before, after) {
  const old = layoutOf(before);
  yield;
  const now = layoutOf(after), key = old.key + "\0" + now.key, hit = maps.get(key);
  if (hit && hit.before === old && hit.after === now) return hit;
  yield;
  const a = old.rows, b = now.rows, rows = yield* matchRows(old, now), { image } = rows, gaps = [];
  yield;
  let i = 0, j = 0, aFrom = 0, bFrom = 0;
  const close = (a1, b1, aTo, bTo) => {
    if (a1 > i || b1 > j || before.slice(aFrom, aTo) !== after.slice(bFrom, bTo)) gaps.push({ a0: i, a1, b0: j, b1, aFrom, aTo, bFrom, bTo, pairs: null, regions: null });
  };
  for (let at = 0; at < a.length; at++) {
    const to = image[at];
    if (to < 0) continue;
    close(at, to, a[at].from, b[to].from);
    i = at + 1; j = to + 1; aFrom = a[at].to; bFrom = b[to].to;
  }
  close(a.length, b.length, before.length, after.length);
  return keep(maps, key, { before: old, after: now, size: before.length + after.length, ...rows, gaps, pieces: null });
}

const gapOf = (map, side, row) => map.gaps.find(g => (side === "a" ? g.a0 <= row && row < g.a1 : g.b0 <= row && row < g.b1));

function cut(layout, first, end, gap, skip, alone) {
  const leaves = leavesOf(layout), out = [];
  for (let row = first; row < end; row++) {
    if (skip(row)) continue;
    const last = out[out.length - 1], { from, to } = layout.rows[row];
    if (last && last.r1 === row && last.block === leaves[row] && !alone(row) && !alone(row - 1)) { last.r1 = row + 1; last.to = to; }
    else out.push({ block: leaves[row], kind: leaves[row]?.kind || "paragraph", r0: row, r1: row + 1, from, to, gap, index: out.length });
  }
  for (const x of out) { x.text = layout.text.slice(x.from, x.to); x.weight = letters(x.text); }
  return out;
}

function piecesOf(map) {
  if (map.pieces) return map.pieces;
  const { to, from, paired } = map, gone = new Map(), fresh = new Map(), partners = new Set([...paired.values()].map(x => x.row));
  for (const gap of map.gaps) {
    gone.set(gap, cut(map.before, gap.a0, gap.a1, gap, row => to.has(row), row => paired.has(row)));
    fresh.set(gap, cut(map.after, gap.b0, gap.b1, gap, row => from.has(row), row => partners.has(row)));
  }
  const allGone = [...gone.values()].flat(), allFresh = [...fresh.values()].flat();
  return (map.pieces = { gone, fresh, allGone, allFresh, others: otherPieces(allGone, allFresh) });
}

function edgeAt(text, at) {
  if (at === 0 || at === text.length || text[at - 1] === "\n" || text[at] === "\n") return 3;
  return STOPS.test(text[at - 1]) ? 2 : PAUSES.test(text[at - 1]) || PAUSES.test(text[at]) ? 1 : 0;
}

function joined(hunks, left, right) {
  for (let n = hunks.length - 1; n >= 0; n--) {
    const h = hunks[n], last = hunks[n - 1], next = hunks[n + 1], room = [h.a0 - (last ? last.a1 : 0), (next ? next.a0 : left.length) - h.a1];
    if (h.a0 !== h.a1 && h.b0 !== h.b1) continue;
    const [text, from, to] = h.a0 === h.a1 ? [right, h.b0, h.b1] : [left, h.a0, h.a1];
    let up = 0, down = 0;
    while (up < room[0] && text[from - up - 1] === text[to - up - 1]) up++;
    while (down < room[1] && text[from + down] === text[to + down]) down++;
    const by = bestSlide(down, up, n => edgeAt(text, from - n) + edgeAt(text, to - n));
    h.a0 -= by; h.a1 -= by; h.b0 -= by; h.b1 -= by;
  }
  const size = h => Math.max(h.a1 - h.a0, h.b1 - h.b0), out = [], mute = (from, to) => { const text = left.slice(from, to).join(""); return !letters(text) && !text.includes("|"); }, first = hunks[0], end = hunks[hunks.length - 1];
  if (first && first.a0 < size(first) && mute(0, first.a0)) first.a0 = first.b0 = 0;
  if (end && left.length - end.a1 < size(end) && mute(end.a1, left.length)) { end.a1 = left.length; end.b1 = right.length; }
  for (const h of hunks) {
    out.push({ ...h });
    while (out.length > 1) {
      const [p, q] = out.slice(-2), between = q.a0 - p.a1;
      if (between > size(p) || between > size(q) || left.slice(p.a1, q.a0).includes("|") || letters(left.slice(p.a1, q.a0).join("")) >= LINE_EVIDENCE) break;
      out.splice(-2, 2, { a0: p.a0, a1: q.a1, b0: p.b0, b1: q.b1 });
    }
  }
  return out;
}

const tooLong = (x, y) => x.length + y.length > 2 * TEXT_MAX;

function commonRuns(x, y) {
  if (tooLong(x, y)) return [];
  const left = Array.from(x), right = Array.from(y), runs = [];
  if (left.length + right.length > TEXT_MAX) return runs;
  let i = 0, j = 0, a = 0, b = 0;
  for (const h of [...joined(diffKeys(left, right, Math.abs(left.length - right.length) > MAX_EDITS ? 0 : MAX_EDITS), left, right), { a0: left.length, a1: left.length, b0: right.length, b1: right.length }]) {
    const run = { a, b, size: 0 };
    for (; i < h.a0; i++) run.size += left[i].length;
    if (run.size) runs.push(run);
    a += run.size; b += run.size; j = h.b0;
    for (; i < h.a1; i++) a += left[i].length;
    for (; j < h.b1; j++) b += right[j].length;
  }
  return runs;
}

function sameBlock(map, x, y) {
  const mine = leavesOf(map.before), theirs = leavesOf(map.after);
  return x.block !== null && [x.r0 - 1, x.r1].some(row => mine[row] === x.block && map.image[row] >= 0 && theirs[map.image[row]] === y.block);
}

function duosOf(piece) {
  if (piece.duos) return piece.duos;
  const chars = Array.from(piece.text.replace(/[^\p{L}\p{N}]+/gu, "")), duos = (piece.duos = new Map());
  for (let n = 1; n < chars.length; n++) {
    const duo = chars[n - 1] + chars[n], known = duos.get(duo);
    if (known) known.count++; else duos.set(duo, { count: 1, weight: letters(chars[n]) });
  }
  return duos;
}

function mostKept(x, y) {
  const [few, many] = [duosOf(x), duosOf(y)].sort((p, q) => p.size - q.size);
  let most = BREAK;
  for (const [duo, { count, weight }] of few) most += Math.min(count, many.get(duo)?.count || 0) * weight;
  return most;
}

function compared(x, y, most = tooLong(x.text, y.text) ? 0 : mostKept(x, y)) {
  const runs = most * 2 < Math.min(x.weight, y.weight) * NEAR_SHARE ? [] : commonRuns(x.text, y.text), parts = runs.map(r => letters(x.text.slice(r.a, r.a + r.size))).filter(Boolean), weight = Math.max(0, parts.reduce((sum, part) => sum + part, 0) - BREAK * Math.max(0, parts.length - 1));
  return { x, y, like: 2 * weight / (x.weight + y.weight), weight, runs: runs.map(r => ({ a: x.from + r.a, b: y.from + r.b, size: r.size })) };
}

function linked(map, x, y) {
  const near = x.gap === y.gap;
  if (!x.weight || !y.weight || tooLong(x.text, y.text) || (!near && (x.weight < TEXT_EVIDENCE || y.weight < TEXT_EVIDENCE || y.text.length > 3 * x.text.length + 20)) || !resembles(x, y) || y.text.indexOf(x.text) !== y.text.lastIndexOf(x.text)) return null;
  const proven = kept => {
    const own = kept / x.weight, theirs = kept / y.weight, much = kept >= TEXT_EVIDENCE;
    if (!near) return much && own >= OWN_SHARE;
    return (Math.max(own, theirs) >= OWN_SHARE && (much || 2 * kept / (x.weight + y.weight) >= OWN_SHARE)) || (much && own >= NEAR_SHARE) || (kept >= LINE_EVIDENCE / 2 && sameBlock(map, x, y));
  };
  const most = mostKept(x, y), link = proven(most) ? compared(x, y, most) : null;
  return link && proven(link.weight) ? link : null;
}

function claimsSame(p, q) {
  const side = p.x === q.x ? "a" : p.y === q.y ? "b" : "";
  if (!side) return false;
  let shared = 0;
  for (let i = 0, j = 0; i < p.runs.length && j < q.runs.length;) {
    const r = p.runs[i], s = q.runs[j], end = r[side] + r.size, last = s[side] + s.size;
    shared += Math.max(0, Math.min(end, last) - Math.max(r[side], s[side]));
    if (end <= last) i++;
    if (last <= end) j++;
  }
  const total = runs => runs.reduce((sum, r) => sum + r.size, 0);
  return shared * 2 >= Math.min(total(p.runs), total(q.runs));
}

function* chosen(links) {
  const out = [], free = p => !out.some(q => claimsSame(p, q));
  links.sort((p, q) => q.like - p.like);
  for (const p of links) {
    yield;
    if (!free(p)) continue;
    if (!links.some(q => q !== p && p.like - q.like < LEAD && claimsSame(p, q) && free(q))) out.push(p);
  }
  return out;
}

function holds(x, y) {
  if (y.text.includes(x.text)) return true;
  const enough = weight => weight >= LINE_EVIDENCE / 2 && weight >= OWN_SHARE * x.weight;
  if (tooLong(x.text, y.text) || !resembles(x, y)) return false;
  const most = mostKept(x, y);
  return enough(most) && enough(compared(x, y, most).weight);
}

function* placed(map, gap, old, now) {
  const { allGone, allFresh, gone, fresh, others } = piecesOf(map);
  const xs = [], ys = [];
  source: for (const x of old) {
    if (allFresh.length !== fresh.get(gap).length) for (const y of yield* others.targets(x)) {
      yield;
      if (y.gap !== gap && holds(x, y)) continue source;
    }
    xs.push(x);
  }
  target: for (const y of now) {
    if (allGone.length !== gone.get(gap).length) for (const x of yield* others.sources(y)) {
      yield;
      if (x.gap !== gap && x.weight >= LINE_EVIDENCE / 2 && holds(x, y)) continue target;
    }
    ys.push(y);
  }
  const sort = x => (isProse(x.kind) ? "prose" : x.kind), pairs = [];
  if (xs.length === ys.length && xs.every((x, n) => sort(x) === sort(ys[n]))) return xs.map((x, n) => [x, ys[n]]);
  for (const fits of [...new Set(xs.map(x => x.kind))].map(kind => x => x.kind === kind).concat(x => isProse(x.kind))) {
    const free = (list, side) => list.filter(x => fits(x) && !pairs.some(p => p[side] === x)), x = free(xs, 0), y = free(ys, 1);
    if (x.length === 1 && y.length === 1) pairs.push([x[0], y[0]]);
  }
  return pairs;
}

const nearEnough = link => link.weight * 2 >= link.x.weight;

function pairInOrder({ gone, fresh }, n) {
  const x = gone[n], y = fresh[n], { gap } = x;
  if (x.part) return x.part;
  const link = compared(x, y), chain = nearEnough(link) ? [link] : [];
  return (x.part = {
    aFrom: gone[n - 1]?.to ?? gap.aFrom, bFrom: fresh[n - 1]?.to ?? gap.bFrom,
    aTo: gone[n + 1]?.from ?? gap.aTo, bTo: fresh[n + 1]?.from ?? gap.bTo,
    pairs: { gone, fresh, links: chain, chain, places: chain.length ? new Map() : new Map([[x, y]]) },
  });
}

function* pairsOf(map, piece) {
  const pairs = yield* gapPairs(map, piece.gap);
  return pairs.ordered ? pairInOrder(pairs, piece.index).pairs : pairs;
}

function* gapPairs(map, gap) {
  if (gap.pairs) return gap.pairs;
  const { gone: allGone, fresh: allFresh } = piecesOf(map), gone = allGone.get(gap), fresh = allFresh.get(gap), links = [], picked = [], places = new Map(), taken = new Set();
  const pick = (x, y) => {
    const link = compared(x, y), near = nearEnough(link);
    if (near) picked.push({ ...link, i: x.index, j: y.index }); else places.set(x, y);
    return near;
  };
  if (gone.length > 1 && gone.length === fresh.length && gone.every((x, n) => x.weight && map.paired.get(x.r0)?.row === fresh[n].r0)) return (gap.pairs = { gone, fresh, ordered: true });
  const byRow = new Map(fresh.map(y => [y.r0, y]));
  for (const x of gone) {
    const y = byRow.get(map.paired.get(x.r0)?.row);
    if (y) { taken.add(x).add(y); pick(x, y); yield; }
  }
  const [left, right] = [gone, fresh].map(list => list.filter(z => !taken.has(z)));
  if (left.length * right.length <= PAIRS_MAX) for (const x of left) for (const y of right) {
    const link = linked(map, x, y);
    if (link) links.push(link);
    yield;
  }
  for (const link of yield* chosen(links)) picked.push({ ...link, i: link.x.index, j: link.y.index });
  const chain = heaviest([...picked], true);
  let [i, j] = [-1, -1];
  for (const { x, y } of picked) taken.add(x).add(y);
  const meant = (list, low, high) => list.slice(low + 1, high).filter(x => x.weight && !taken.has(x));
  for (const next of [...chain, { i: gone.length, j: fresh.length }]) {
    const pairs = yield* placed(map, gap, meant(gone, i, next.i), meant(fresh, j, next.j));
    if (pairs.length > 1 && pairs.length === gone.length && pairs.length === fresh.length && pairs.every(([x, y]) => x.index === y.index)) return (gap.pairs = { gone, fresh, ordered: true });
    for (const [x, y] of pairs) {
      if (pick(x, y)) chain.push(picked[picked.length - 1]);
      yield;
    }
    i = next.i; j = next.j;
  }
  chain.sort((p, q) => p.i - q.i || p.j - q.j);
  return (gap.pairs = { gone, fresh, links: picked, chain, places });
}

function* farLink(map, x) {
  if (x.far !== undefined) return x.far;
  const { allFresh, fresh, others } = piecesOf(map), row = map.paired.get(x.r0)?.row, told = row === undefined ? null : allFresh.find(y => y.r0 === row && y.gap !== x.gap);
  if (told) return (x.far = { ...compared(x, told), told: true });
  if (x.weight < TEXT_EVIDENCE || allFresh.length === fresh.get(x.gap).length) return (x.far = null);
  const free = function* (p) { return !(yield* pairsOf(map, p)).links.some(l => l.x === p || l.y === p); };
  const found = [];
  for (const y of yield* others.targets(x)) {
    if (y.gap === x.gap) continue;
    const link = linked(map, x, y);
    if (link && (yield* free(y))) found.push(link);
    yield;
  }
  const [best, ...rivals] = found.sort((p, q) => q.like - p.like || p.y.from - q.y.from);
  if (!best) return (x.far = null);
  for (const z of yield* others.sources(best.y)) {
    if (z === x || z.gap === best.y.gap) continue;
    const link = linked(map, z, best.y);
    if (link && (yield* free(z))) rivals.push(link);
    yield;
  }
  return (x.far = rivals.some(q => best.like - q.like < LEAD && claimsSame(best, q)) ? null : best);
}

function* linksOf(map, x) {
  const { links, chain } = yield* pairsOf(map, x), near = links.filter(l => l.x === x), like = Math.max(0, ...near.map(l => l.like)), far = like < 1 - LEAD ? yield* farLink(map, x) : null;
  if (far && (far.told || far.like >= like + LEAD)) return [{ ...far, spot: "far" }];
  return near.map(l => ({ ...l, spot: chain.includes(l) ? HERE : "crossed " + l.y.index }));
}

function pieceOf(map, row) {
  const gap = gapOf(map, "a", row);
  return gap ? piecesOf(map).gone.get(gap).find(x => x.r0 <= row && row < x.r1) || null : null;
}

function regionsOf(map, gap) {
  if (gap.regions) return gap.regions;
  const before = map.before.text, after = map.after.text, out = [];
  let a = gap.aFrom, b = gap.bFrom;
  const body = (layout, from, to) => { const [first, end] = rowsWithin(layout, from, to); return first < end ? [layout.rows[first].start, layout.rows[end - 1].to] : null; };
  const change = (toA, toB, size, inside) => {
    if (toA < a || toB < b) return;
    let [aFrom, aTo, bFrom, bTo] = [a, toA, b, toB];
    const old = inside ? null : body(map.before, a, toA), now = inside ? null : body(map.after, b, toB);
    if (!inside) {
      while (aFrom < (old ? old[0] : aTo) && bFrom < (now ? now[0] : bTo) && before[aFrom] === after[bFrom]) { aFrom++; bFrom++; }
      while (aTo > Math.max(aFrom, old ? old[1] : 0) && bTo > Math.max(bFrom, now ? now[1] : 0) && before[aTo - 1] === after[bTo - 1]) { aTo--; bTo--; }
    }
    if (aFrom < aTo || bFrom < bTo) out.push({ aFrom, aTo, bFrom, bTo, own: !old && !now });
    a = toA + size; b = toB + size;
  };
  const { chain, places } = gap.pairs ?? { chain: [], places: new Map() };
  const pairs = [...chain, ...[...places].map(([x, y]) => ({ x, y, runs: [], i: x.index, j: y.index }))].sort((p, q) => p.i - q.i || p.j - q.j);
  const sound = new Set(heaviest(chain.flatMap(l => l.runs.map(run => ({ run, i: run.a, j: run.b, weight: run.size }))), false).map(x => x.run));
  pairs.forEach(({ x, y, runs }, n) => {
    const last = pairs[n - 1], next = pairs[n + 1];
    if (last?.x !== x && last?.y !== y) change(x.from, y.from, 0, false);
    for (const run of runs) if (sound.has(run)) change(run.a, run.b, run.size, true);
    if (next?.x !== x && next?.y !== y) change(x.to, y.to, 0, true);
  });
  change(gap.aTo, gap.bTo, 0, false);
  return (gap.regions = out);
}

function* placeOf(map, position, side) {
  let low = 0, high = map.gaps.length;
  while (low < high) { const mid = (low + high) >> 1; if (map.gaps[mid].aTo < position) low = mid + 1; else high = mid; }
  const last = map.gaps[low - 1];
  let gap = map.gaps[low];
  if (!gap || position < gap.aFrom) return position + (last ? last.bTo - last.aTo : 0);
  if (gap.a0 !== gap.a1 || gap.b0 !== gap.b1) {
    const pairs = yield* gapPairs(map, gap);
    if (pairs.ordered) {
      const n = pairs.gone.findIndex(x => x.to >= position);
      gap = pairInOrder(pairs, n < 0 ? pairs.gone.length - 1 : n);
    }
  }
  let delta = gap.bFrom - gap.aFrom;
  for (const r of regionsOf(map, gap)) {
    if (position < r.aFrom || (position === r.aFrom && (side === "end" || (r.own && r.aFrom < r.aTo)))) return position + delta;
    if (position > r.aTo || (position === r.aTo && (side === "start" || r.own))) { delta = r.bTo - r.aTo; continue; }
    return side === "start" ? r.bTo : r.bFrom;
  }
  return position + delta;
}

function inWhole(map, span) {
  const [i, end] = rowsWithin(map.before, span.from, span.to), x = end === i + 1 && pieceOf(map, i);
  if (!x) return null;
  const pieces = piecesOf(map), gone = pieces.gone.get(x.gap), fresh = pieces.fresh.get(x.gap), whole = (pieces, text) => text.slice(pieces[0].from, pieces.at(-1).to);
  if (!fresh.length || (gone.length > 1) === (fresh.length > 1)) return null;
  const was = whole(gone, map.before.text), text = whole(fresh, map.after.text), own = map.before.text.slice(span.from, span.to);
  if (!letters(own) || !text.includes(own) || was.indexOf(own) !== was.lastIndexOf(own)) return null;
  if (text.indexOf(own) !== text.lastIndexOf(own)) return { tie: true };
  const [a0, b0] = [gone[0].from, fresh[0].from], runs = commonRuns(was, text), run = runs.find(r => a0 + r.a <= span.from && a0 + r.a + r.size >= span.to);
  if (!run) return null;
  const kept = (piece, start, side) => runs.reduce((sum, r) => sum + letters((side === "a" ? was : text).slice(Math.max(r[side], piece.from - start), Math.min(r[side] + r.size, piece.to - start))), 0);
  const [parts, start, side] = gone.length > 1 ? [gone, a0, "a"] : [fresh, b0, "b"];
  if (parts.some(piece => !piece.weight || kept(piece, start, side) * 2 < piece.weight)) return null;
  const at = b0 + run.b + span.from - a0 - run.a;
  return { from: at, to: at + own.length };
}

function* tracesOf(map, from, to) {
  const [first, end] = rowsWithin(map.before, from, to), a = map.before.rows, b = map.after.rows, { to: moved, standing, tied } = map, theirs = leavesOf(map.after), out = [], seen = new Set();
  const add = (low, high, at, spot, j, line, sure = true) => { if (high > low) out.push({ a: low, b: at, size: high - low, here: spot === HERE, spot, row: j, block: theirs[j], line, sure }); };
  const line = (i, j, spot) => {
    const how = spot === HERE && !isCrossed(map, i, j) ? "still" : "again", runs = a[i].body === b[j].body ? [{ a: 0, b: 0, size: a[i].to - a[i].from }] : commonRuns(map.before.text.slice(a[i].from, a[i].to), map.after.text.slice(b[j].from, b[j].to));
    for (const run of runs) { const low = Math.max(from, a[i].from + run.a); add(low, Math.min(to, a[i].from + run.a + run.size), b[j].from + run.b + low - a[i].from - run.a, spot, j, how, !tied.has(i)); }
  };
  const around = (i, last, j, spot) => {
    for (let k = i - 1, m = j - 1; k >= first && m >= 0 && a[k].key === b[m].key && map.image[k] !== m && !seen.has(k + " " + m); k--, m--) { seen.add(k + " " + m); line(k, m, spot); }
    for (let k = last + 1, m = j + last - i + 1; k < end && m < b.length && a[k].key === b[m].key && map.image[k] !== m && !seen.has(k + " " + m); k++, m++) { seen.add(k + " " + m); line(k, m, spot); }
  };
  for (let i = first; i < end; i++) {
    if (map.image[i] >= 0) { line(i, map.image[i], HERE); continue; }
    if (moved.has(i) || standing.has(i)) {
      const j = moved.get(i) ?? standing.get(i), spot = "moved " + (j - i);
      if (seen.has(i + " " + j)) continue;
      seen.add(i + " " + j);
      line(i, j, spot);
      around(i, i, j, spot);
      continue;
    }
    const x = pieceOf(map, i);
    if (!x || seen.has(x)) continue;
    seen.add(x);
    yield;
    for (const l of yield* linksOf(map, x)) {
      for (const r of l.runs) { const low = Math.max(from, r.a); add(low, Math.min(to, r.a + r.size), r.b + low - r.a, l.spot, l.y.r0, ""); }
      if (x.r1 - x.r0 === l.y.r1 - l.y.r0) around(x.r0, x.r1 - 1, l.y.r0, l.spot);
    }
  }
  return out;
}

function isKnown(map, from, to, spared = null) {
  const [first, end] = rowsWithin(map.after, from, to), { from: moved } = map, mine = spared ? rowsWithin(map.before, spared.from, spared.to) : [0, 0];
  for (let j = first; j < end; j++) {
    const i = map.source[j] >= 0 ? map.source[j] : moved.has(j) ? moved.get(j) : -1;
    if (i < 0 || (i >= mine[0] && i < mine[1])) return false;
  }
  return true;
}

function isCrossed(map, i, j) {
  return map.moved.some(x => (x.i - i) * (x.j - j) < 0);
}

function sourceOf(map, row) {
  return map.source[row] >= 0 ? map.source[row] : map.from.get(row) ?? -1;
}

function isTied(map, from, to) {
  const [first, end] = rowsWithin(map.before, from, to), { rows } = map.before;
  let tied = false;
  for (let i = first; i < end; i++) if (map.tied.has(i)) tied = true; else if (letters(rows[i].key)) return false;
  return tied;
}

function isPlaced(map, from, to) {
  const [first, end] = rowsWithin(map.before, from, to), { to: moved } = map;
  for (let i = first; i < end; i++) if (map.image[i] < 0 && !moved.has(i)) return false;
  return true;
}

module.exports = { LINE_EVIDENCE, TEXT_EVIDENCE, letters, layoutOf, parsedOf, leavesOf, rowsWithin, finish, mapVersions, versionSteps, placeOf, tracesOf, isTied, inWhole, pieceOf, pairsOf, linksOf, isKnown, isPlaced, sourceOf, blockTexts };
