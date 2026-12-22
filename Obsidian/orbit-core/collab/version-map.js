"use strict";

const { diffKeys } = require("../ui/diff");
const { parseStructure, isProse } = require("./structure");
const { weightedLength, unitList } = require("./comment-anchor");

const MARKS = /^(?:\s|>|[-*+](?=\s)|\d{1,9}[.)](?=\s)|\[[ xX]\](?=\s))*/, HASHES = /^#{1,6}\s+/, BULLET = /[^\s>]/;
const LEAVES = new Set(["frontmatter", "paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);
const ROWS = new Set(["item", "table"]);
const LINE_EVIDENCE = 12, TEXT_EVIDENCE = 18, OWN_SHARE = 0.6, NEAR_SHARE = 0.4, LEAD = 0.1, SHINGLES = 0.3, BREAK = 3;
const MAX_EDITS = 2000, TEXT_MAX = 20000, PAIRS_MAX = 14400, REPEATS = 16, SURE_MAX = 4e6, CACHE_CHARS = 16 * 1024 * 1024, CACHE_MAX = 256;
const HERE = "here", STOPS = /[。！？；.!?;]/, PAUSES = /[\s，、：,:]/;

const letters = text => weightedLength(text.replace(/[^\p{L}\p{N}]+/gu, ""));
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

function rowsOf(text) {
  const rows = [];
  for (let at = 0, line = 0; at <= text.length; line++) {
    const next = text.indexOf("\n", at), end = next === -1 ? text.length : next, raw = text.slice(at, end);
    const marks = MARKS.exec(raw)[0].length, hashes = HASHES.exec(raw.slice(marks))?.[0].length || 0, body = raw.slice(marks + hashes).trimEnd(), from = at + marks + hashes;
    if (body) rows.push({ start: at, from, to: from + body.length, line, key: hashes ? "# " + body : body, heading: hashes > 0, opens: hashes > 0 || BULLET.test(raw.slice(0, marks)) || line === 0 || rows[rows.length - 1]?.line !== line - 1 || rows[rows.length - 1].heading, weight: -1 });
    at = end + 1;
  }
  return rows;
}

const weightOf = row => (row.weight < 0 ? (row.weight = letters(row.key) + (row.heading ? LINE_EVIDENCE : 0)) : row.weight);

function layoutOf(text) {
  const key = sampled(text), hit = layouts.get(key);
  if (hit?.text === text) return hit;
  return keep(layouts, key, { key, text, size: text.length, rows: rowsOf(text), keys: null, texts: null, parsed: null, leaves: null });
}

const blockTexts = layout => (layout.texts ??= new Set(leavesOf(layout).filter(Boolean).map(block => layout.text.slice(block.from, block.to))));
function keysOf(layout) {
  if (!layout.keys) {
    layout.keys = new Map();
    layout.rows.forEach((row, i) => {
      const entries = layout.keys.get(row.key);
      if (entries) entries.push(i);
      else layout.keys.set(row.key, [i]);
    });
  }
  return layout.keys;
}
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

function heaviest(list, shared) {
  const tree = new Array(list.length + 1).fill(null), side = shared ? 1 : -1;
  list.sort((x, y) => x.i - y.i || side * (x.j - y.j));
  [...list].sort((x, y) => x.j - y.j || side * (x.i - y.i)).forEach((x, n) => { x.rank = n + 1; });
  let best = null;
  for (const x of list) {
    x.last = null;
    for (let k = x.rank - 1; k > 0; k -= k & -k) if (tree[k] && (!x.last || tree[k].sum > x.last.sum)) x.last = tree[k];
    x.sum = x.weight + (x.last ? x.last.sum : 0);
    for (let k = x.rank; k < tree.length; k += k & -k) if (!tree[k] || x.sum > tree[k].sum) tree[k] = x;
    if (!best || x.sum > best.sum) best = x;
  }
  const chain = [];
  for (let x = best; x; x = x.last) chain.push(x);
  return chain.reverse();
}

function fixedPoints(a, b, a0, a1, b0, b1, doubtful) {
  const seen = new Map(), pairs = [];
  for (let i = a0; i < a1; i++) { const x = seen.get(a[i].key); if (x) x.old.push(i); else seen.set(a[i].key, { old: [i], now: [] }); }
  for (let j = b0; j < b1; j++) seen.get(b[j].key)?.now.push(j);
  for (const { old, now } of seen.values()) {
    const weight = now.length && old.length * now.length <= REPEATS ? weightOf(a[old[0]]) : 0;
    if (weight) for (const i of old) for (const j of now) if (!doubtful.has(i + " " + j)) pairs.push({ i, j, weight, lone: old.length === 1 && now.length === 1 });
  }
  const chain = heaviest(pairs, false), most = chain.length ? chain[chain.length - 1].sum : 0, mirrored = pairs.map(x => ({ i: -x.i, j: -x.j, weight: x.weight, of: x }));
  heaviest(mirrored, false);
  for (const x of mirrored) x.of.total = x.of.sum + x.sum - x.weight;
  const sure = x => pairs.every(y => y === x || (y.i - x.i) * (y.j - x.j) > 0 || most - y.total >= Math.min(x.weight, LINE_EVIDENCE));
  return chain.filter(x => {
    const certain = (x.lone && x.weight >= LINE_EVIDENCE) || (chain.length * pairs.length <= SURE_MAX && sure(x));
    if (!certain) doubtful.add(x.i + " " + x.j);
    return certain;
  });
}

function keptRows(a, b) {
  const image = new Int32Array(a.length).fill(-1), work = [[0, a.length, 0, b.length]], doubtful = new Set();
  while (work.length) {
    let [a0, a1, b0, b1] = work.pop();
    while (a0 < a1 && b0 < b1 && a[a0].key === b[b0].key) image[a0++] = b0++;
    while (a1 > a0 && b1 > b0 && a[a1 - 1].key === b[b1 - 1].key) image[--a1] = --b1;
    if (a0 === a1 || b0 === b1) continue;
    const points = fixedPoints(a, b, a0, a1, b0, b1, doubtful);
    if (!points.length) continue;
    for (const { i, j } of points) { work.push([a0, i, b0, j]); image[i] = j; a0 = i + 1; b0 = j + 1; }
    work.push([a0, a1, b0, b1]);
  }
  return image;
}

function bestSlide(down, up, edges) {
  let best = -down, score = edges(-down);
  for (let by = 1 - down; by <= up; by++) if (edges(by) > score) { best = by; score = edges(by); }
  return best;
}

function settle(a, b, image) {
  let i = 0, j = 0;
  for (let at = 0; at <= a.length; at++) {
    const to = at < a.length ? image[at] : b.length;
    if (to < 0) continue;
    if ((at === i) !== (to === j)) {
      const [rows, from, end] = to === j ? [a, i, at] : [b, j, to];
      let up = 0, down = 0;
      while (i - up > 0 && image[i - up - 1] === j - up - 1 && rows[from - up - 1].key === rows[end - up - 1].key) up++;
      while (at + down < a.length && image[at + down] === to + down && rows[from + down].key === rows[end + down].key) down++;
      const by = bestSlide(down, up, n => (rows[from - n].opens ? 1 : 0) + (end - n === rows.length || rows[end - n].opens ? 1 : 0));
      for (let row = Math.min(i, i - by); row < Math.max(at, at - by); row++) image[row] = row < i - by ? row - i + j : row < at - by ? -1 : row - at + to;
      at -= by; i = at + 1; j = to - by + 1;
      continue;
    }
    i = at + 1; j = to + 1;
  }
}

function mapVersions(before, after) {
  const old = layoutOf(before), now = layoutOf(after), key = old.key + "\0" + now.key, hit = maps.get(key);
  if (hit && hit.before === old && hit.after === now) return hit;
  const a = old.rows, b = now.rows, image = keptRows(a, b), source = new Int32Array(b.length).fill(-1), gaps = [];
  settle(a, b, image);
  let i = 0, j = 0, aFrom = 0, bFrom = 0;
  const close = (a1, b1, aTo, bTo) => {
    if (a1 > i || b1 > j || before.slice(aFrom, aTo) !== after.slice(bFrom, bTo)) gaps.push({ a0: i, a1, b0: j, b1, aFrom, aTo, bFrom, bTo, pairs: null, regions: null });
  };
  for (let at = 0; at < a.length; at++) {
    const to = image[at];
    if (to < 0) continue;
    source[to] = at;
    close(at, to, a[at].from, b[to].from);
    i = at + 1; j = to + 1; aFrom = a[at].to; bFrom = b[to].to;
  }
  close(a.length, b.length, before.length, after.length);
  return keep(maps, key, { before: old, after: now, size: before.length + after.length, image, source, gaps, moves: null, pieces: null });
}

const gapOf = (map, side, row) => map.gaps.find(g => (side === "a" ? g.a0 <= row && row < g.a1 : g.b0 <= row && row < g.b1));

function movesOf(map) {
  if (map.moves) return map.moves;
  const a = map.before.rows, b = map.after.rows, seen = new Map(), to = new Map(), from = new Map(), set = (i, j) => { to.set(i, j); from.set(j, i); };
  a.forEach((row, i) => { if (map.image[i] < 0) { const x = seen.get(row.key); if (x) x.old++; else seen.set(row.key, { i, j: -1, old: 1, now: 0 }); } });
  b.forEach((row, j) => { const x = map.source[j] < 0 ? seen.get(row.key) : null; if (x) { x.j = j; x.now++; } });
  const sameList = (i, j) => gapOf(map, "a", i) === gapOf(map, "b", j) && ROWS.has(leavesOf(map.before)[i]?.kind) && ROWS.has(leavesOf(map.after)[j]?.kind);
  const again = [...seen.values()].filter(x => x.old === 1 && x.now === 1 && weightOf(a[x.i]) > 0);
  for (const { i, j } of again) if (weightOf(a[i]) >= LINE_EVIDENCE || sameList(i, j)) set(i, j);
  for (const [i, j] of [...to]) for (const by of [-1, 1]) {
    for (let x = i + by, y = j + by; x >= 0 && y >= 0 && x < a.length && y < b.length && map.image[x] < 0 && map.source[y] < 0 && !to.has(x) && !from.has(y) && a[x].key === b[y].key; x += by, y += by) set(x, y);
  }
  return (map.moves = { to, from, again });
}

function cut(layout, first, end, gap, skip) {
  const leaves = leavesOf(layout), out = [];
  for (let row = first; row < end; row++) {
    if (skip(row)) continue;
    const last = out[out.length - 1], { from, to } = layout.rows[row];
    if (last && last.r1 === row && last.block === leaves[row]) { last.r1 = row + 1; last.to = to; }
    else out.push({ block: leaves[row], kind: leaves[row]?.kind || "paragraph", r0: row, r1: row + 1, from, to, gap, index: out.length });
  }
  for (const x of out) { x.text = layout.text.slice(x.from, x.to); x.weight = letters(x.text); }
  return out;
}

function piecesOf(map) {
  if (map.pieces) return map.pieces;
  const { to, from } = movesOf(map), gone = new Map(), fresh = new Map();
  for (const gap of map.gaps) {
    gone.set(gap, cut(map.before, gap.a0, gap.a1, gap, row => to.has(row)));
    fresh.set(gap, cut(map.after, gap.b0, gap.b1, gap, row => from.has(row)));
  }
  return (map.pieces = { gone, fresh, allGone: [...gone.values()].flat(), allFresh: [...fresh.values()].flat() });
}

function shingles(piece) {
  if (piece.shingles) return piece.shingles;
  const units = unitList(piece.text), counts = new Map();
  const add = key => counts.set(key, (counts.get(key) || 0) + 1);
  if (units.length === 1) add(units[0]);
  for (let n = 0; n + 1 < units.length; n++) add(units[n] + "\0" + units[n + 1]);
  return (piece.shingles = { counts, total: Math.max(1, units.length - 1) });
}

function resembles(x, y) {
  if (x.text.length + y.text.length <= 64) return true;
  const mine = shingles(x), theirs = shingles(y), [few, many] = mine.counts.size <= theirs.counts.size ? [mine, theirs] : [theirs, mine];
  let shared = 0;
  for (const [key, count] of few.counts) shared += Math.min(count, many.counts.get(key) || 0);
  return shared / Math.min(mine.total, theirs.total) >= SHINGLES;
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
  const size = h => Math.max(h.a1 - h.a0, h.b1 - h.b0), out = [], mute = (from, to) => !letters(left.slice(from, to).join("")), first = hunks[0], end = hunks[hunks.length - 1];
  if (first && first.a0 < size(first) && mute(0, first.a0)) first.a0 = first.b0 = 0;
  if (end && left.length - end.a1 < size(end) && mute(end.a1, left.length)) { end.a1 = left.length; end.b1 = right.length; }
  for (const h of hunks) {
    out.push({ ...h });
    while (out.length > 1) {
      const [p, q] = out.slice(-2), between = q.a0 - p.a1;
      if (between > size(p) || between > size(q) || letters(left.slice(p.a1, q.a0).join("")) >= LINE_EVIDENCE) break;
      out.splice(-2, 2, { a0: p.a0, a1: q.a1, b0: p.b0, b1: q.b1 });
    }
  }
  return out;
}

function commonRuns(x, y) {
  const left = Array.from(x), right = Array.from(y), runs = [];
  if (left.length + right.length > TEXT_MAX) return runs;
  let i = 0, j = 0, a = 0, b = 0;
  for (const h of [...joined(diffKeys(left, right, MAX_EDITS), left, right), { a0: left.length, a1: left.length, b0: right.length, b1: right.length }]) {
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

function compared(x, y) {
  const runs = commonRuns(x.text, y.text), parts = runs.map(r => letters(x.text.slice(r.a, r.a + r.size))).filter(Boolean), weight = Math.max(0, parts.reduce((sum, part) => sum + part, 0) - BREAK * Math.max(0, parts.length - 1));
  return { x, y, like: 2 * weight / (x.weight + y.weight), weight, runs: runs.map(r => ({ a: x.from + r.a, b: y.from + r.b, size: r.size })) };
}

function linked(map, x, y) {
  const near = x.gap === y.gap;
  if (!x.weight || !y.weight || !resembles(x, y) || (!near && y.text.length > 3 * x.text.length + 20) || y.text.indexOf(x.text) !== y.text.lastIndexOf(x.text)) return null;
  const link = compared(x, y), { like, weight: kept } = link, own = kept / x.weight, theirs = kept / y.weight, much = kept >= TEXT_EVIDENCE;
  const proven = near ? (Math.max(own, theirs) >= OWN_SHARE && (much || like >= OWN_SHARE)) || (much && own >= NEAR_SHARE) || (kept >= LINE_EVIDENCE / 2 && sameBlock(map, x, y)) : much && own >= OWN_SHARE;
  return proven ? link : null;
}

function claimsSame(p, q) {
  const side = p.x === q.x ? "a" : p.y === q.y ? "b" : "";
  if (!side) return false;
  let shared = 0;
  for (const r of p.runs) for (const s of q.runs) shared += Math.max(0, Math.min(r[side] + r.size, s[side] + s.size) - Math.max(r[side], s[side]));
  const total = runs => runs.reduce((sum, r) => sum + r.size, 0);
  return shared * 2 >= Math.min(total(p.runs), total(q.runs));
}

function chosen(links) {
  const out = [], free = p => !out.some(q => claimsSame(p, q));
  links.sort((p, q) => q.like - p.like);
  for (const p of links) {
    if (!free(p)) continue;
    if (links.some(q => q !== p && p.like - q.like < LEAD && claimsSame(p, q) && free(q))) p.x.torn = true;
    else out.push(p);
  }
  return out;
}

function holds(x, y) {
  if (y.text.includes(x.text)) return true;
  if (!resembles(x, y)) return false;
  const { weight } = compared(x, y);
  return weight >= LINE_EVIDENCE / 2 && weight >= OWN_SHARE * x.weight;
}

function placed(map, gap, old, now) {
  const { allGone, allFresh } = piecesOf(map), before = keysOf(map.before), after = keysOf(map.after);
  const own = (list, known) => { const anew = list.filter(x => !known.has(x.text)); return anew.length ? anew : list.filter(x => x.weight < LINE_EVIDENCE); };
  const xs = own(old, after).filter(x => !allFresh.some(z => z.gap !== gap && holds(x, z))), ys = own(now, before).filter(y => !allGone.some(z => z.gap !== gap && z.weight >= LINE_EVIDENCE / 2 && holds(z, y)));
  const sort = x => (isProse(x.kind) ? "prose" : x.kind), pairs = [];
  if (xs.length === ys.length && xs.every((x, n) => sort(x) === sort(ys[n]))) return xs.map((x, n) => [x, ys[n]]);
  for (const fits of [...new Set(xs.map(x => x.kind))].map(kind => x => x.kind === kind).concat(x => isProse(x.kind))) {
    const free = (list, side) => list.filter(x => fits(x) && !pairs.some(p => p[side] === x)), x = free(xs, 0), y = free(ys, 1);
    if (x.length === 1 && y.length === 1) pairs.push([x[0], y[0]]);
  }
  return pairs;
}

function pairsOf(map, gap) {
  if (gap.pairs) return gap.pairs;
  const { gone: allGone, fresh: allFresh } = piecesOf(map), gone = allGone.get(gap), fresh = allFresh.get(gap), links = [];
  if (gone.length * fresh.length <= PAIRS_MAX) for (const x of gone) for (const y of fresh) { const link = linked(map, x, y); if (link) links.push(link); }
  const picked = chosen(links).map(link => ({ ...link, i: link.x.index, j: link.y.index })), chain = heaviest(picked, true), places = new Map();
  let [i, j] = [-1, -1];
  const meant = (list, low, high, side) => list.filter(x => x.index > low && x.index < high && x.weight && !picked.some(p => p[side] === x));
  for (const next of [...chain, { i: gone.length, j: fresh.length }]) {
    for (const [x, y] of placed(map, gap, meant(gone, i, next.i, "x"), meant(fresh, j, next.j, "y"))) {
      const link = compared(x, y);
      if (link.weight * 2 >= x.weight) { const pair = { ...link, i: x.index, j: y.index }; picked.push(pair); chain.push(pair); }
      else places.set(x, y);
    }
    i = next.i; j = next.j;
  }
  chain.sort((p, q) => p.i - q.i || p.j - q.j);
  return (gap.pairs = { gone, fresh, links: picked, chain, places });
}

function farLink(map, x) {
  if (x.far !== undefined) return x.far;
  const { allGone, allFresh } = piecesOf(map), free = (list, own) => list.filter(p => p.gap !== own && !pairsOf(map, p.gap).links.some(l => l.x === p || l.y === p));
  const found = free(allFresh, x.gap).map(y => linked(map, x, y)).filter(Boolean).sort((p, q) => q.like - p.like), best = found[0];
  if (!best) return (x.far = null);
  const rivals = [...found.slice(1), ...free(allGone, best.y.gap).filter(z => z !== x).map(z => linked(map, z, best.y)).filter(Boolean)];
  if (rivals.some(q => best.like - q.like < LEAD && claimsSame(best, q))) { x.torn = true; return (x.far = null); }
  return (x.far = best);
}

function linksOf(map, x) {
  const { links, chain } = pairsOf(map, x.gap), near = links.filter(l => l.x === x), like = Math.max(0, ...near.map(l => l.like)), far = like < 1 - LEAD ? farLink(map, x) : null;
  if (far && far.like >= like + LEAD) return [{ ...far, spot: "far" }];
  return near.map(l => ({ ...l, spot: chain.includes(l) ? HERE : "crossed " + l.y.index }));
}

function pieceOf(map, row) {
  const gap = gapOf(map, "a", row);
  return gap ? pairsOf(map, gap).gone.find(x => x.r0 <= row && row < x.r1) || null : null;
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
  const { chain, places } = gap.a0 === gap.a1 && gap.b0 === gap.b1 ? { chain: [], places: new Map() } : pairsOf(map, gap);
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

function placeOf(map, position, side) {
  let low = 0, high = map.gaps.length;
  while (low < high) { const mid = (low + high) >> 1; if (map.gaps[mid].aTo < position) low = mid + 1; else high = mid; }
  const gap = map.gaps[low], last = map.gaps[low - 1];
  if (!gap || position < gap.aFrom) return position + (last ? last.bTo - last.aTo : 0);
  let delta = gap.bFrom - gap.aFrom;
  for (const r of regionsOf(map, gap)) {
    if (position < r.aFrom || (position === r.aFrom && (side === "end" || (r.own && r.aFrom < r.aTo)))) return position + delta;
    if (position > r.aTo || (position === r.aTo && (side === "start" || r.own))) { delta = r.bTo - r.aTo; continue; }
    return side === "start" ? r.bTo : r.bFrom;
  }
  return position + delta;
}

function peer(layout, i, other, choices) {
  const row = layout.rows[i], headings = leavesOf(layout)[i]?.headings, path = headings?.length ? JSON.stringify(headings) : "";
  let best = 0, at = -1;
  for (const j of choices) {
    const beside = by => layout.rows[i + by]?.key !== row.key && layout.rows[i + by] && layout.rows[i + by].key === other.rows[j + by]?.key;
    const score = (path && JSON.stringify(leavesOf(other)[j]?.headings) === path ? 4 : 0) + (beside(-1) ? 2 : 0) + (beside(1) ? 1 : 0);
    if (score > best) { best = score; at = j; }
    else if (score === best) at = -1;
  }
  return at;
}

function repeatedRow(map, span) {
  const { before, after } = map, [i, end] = rowsWithin(before, span.from, span.to), row = before.rows[i];
  if (end !== i + 1 || span.from < row.from || span.to > row.to) return null;
  const now = keysOf(after).get(row.key) || [];
  if (!now.length) return null;
  const old = keysOf(before).get(row.key);
  if (old.length === 1 && now.length === 1) return null;
  const j = peer(before, i, after, now);
  if (j < 0 || peer(after, j, before, old) !== i) return map.image[i] >= 0 || movesOf(map).to.has(i) ? { tie: true } : null;
  const by = after.rows[j].from - row.from;
  return { from: span.from + by, to: span.to + by, moved: map.image[i] !== j, same: true, share: 1 };
}

function inSplit(map, span) {
  const [i, end] = rowsWithin(map.before, span.from, span.to), x = end === i + 1 && pieceOf(map, i);
  if (!x) return null;
  const { gone, fresh } = pairsOf(map, x.gap);
  if (gone.length !== 1 || fresh.length < 2) return null;
  const from = fresh[0].from, text = map.after.text.slice(from, fresh.at(-1).to), own = map.before.text.slice(span.from, span.to);
  if (!letters(own) || !text.includes(own) || x.text.indexOf(own) !== x.text.lastIndexOf(own)) return null;
  if (text.indexOf(own) !== text.lastIndexOf(own)) return { tie: true };
  const runs = commonRuns(x.text, text), run = runs.find(r => x.from + r.a <= span.from && x.from + r.a + r.size >= span.to);
  if (!run) return null;
  const kept = y => runs.reduce((sum, r) => sum + letters(text.slice(Math.max(r.b, y.from - from), Math.min(r.b + r.size, y.to - from))), 0);
  if (fresh.some(y => !y.weight || kept(y) * 2 < y.weight)) return null;
  const at = from + run.b + span.from - x.from - run.a;
  return { from: at, to: at + own.length };
}

function tracesOf(map, from, to) {
  const [first, end] = rowsWithin(map.before, from, to), a = map.before.rows, b = map.after.rows, { to: moved } = movesOf(map), theirs = leavesOf(map.after), out = [], seen = new Set();
  const add = (low, high, at, spot, j, line) => { if (high > low) out.push({ a: low, b: at, size: high - low, here: spot === HERE, spot, row: j, block: theirs[j], line }); };
  const line = (i, j, spot) => { const low = Math.max(from, a[i].from); add(low, Math.min(to, a[i].to), b[j].from + low - a[i].from, spot, j, spot === HERE && !isCrossed(map, i, j) ? "still" : "again"); };
  const around = (i, last, j, spot) => {
    for (let k = i - 1, m = j - 1; k >= first && m >= 0 && a[k].key === b[m].key && map.image[k] !== m && !seen.has(k + " " + m); k--, m--) { seen.add(k + " " + m); line(k, m, spot); }
    for (let k = last + 1, m = j + last - i + 1; k < end && m < b.length && a[k].key === b[m].key && map.image[k] !== m && !seen.has(k + " " + m); k++, m++) { seen.add(k + " " + m); line(k, m, spot); }
  };
  for (let i = first; i < end; i++) {
    if (map.image[i] >= 0) { line(i, map.image[i], HERE); continue; }
    if (moved.has(i)) {
      const j = moved.get(i), spot = "moved " + (j - i);
      if (seen.has(i + " " + j)) continue;
      seen.add(i + " " + j);
      line(i, j, spot);
      around(i, i, j, spot);
      continue;
    }
    const x = pieceOf(map, i);
    if (!x || seen.has(x)) continue;
    seen.add(x);
    for (const l of linksOf(map, x)) {
      for (const r of l.runs) { const low = Math.max(from, r.a); add(low, Math.min(to, r.a + r.size), r.b + low - r.a, l.spot, l.y.r0, ""); }
      if (x.r1 - x.r0 === l.y.r1 - l.y.r0) around(x.r0, x.r1 - 1, l.y.r0, l.spot);
    }
  }
  return out;
}

function isKnown(map, from, to, spared = null) {
  const [first, end] = rowsWithin(map.after, from, to), { from: moved } = movesOf(map), mine = spared ? rowsWithin(map.before, spared.from, spared.to) : [0, 0];
  for (let j = first; j < end; j++) {
    const i = map.source[j] >= 0 ? map.source[j] : moved.has(j) ? moved.get(j) : -1;
    if (i < 0 || (i >= mine[0] && i < mine[1])) return false;
  }
  return true;
}

function isCrossed(map, i, j) {
  return movesOf(map).again.some(x => (x.i - i) * (x.j - j) < 0);
}

function sourceOf(map, row) {
  return map.source[row] >= 0 ? map.source[row] : movesOf(map).from.get(row) ?? -1;
}

function isPlaced(map, from, to) {
  const [first, end] = rowsWithin(map.before, from, to), { to: moved } = movesOf(map);
  for (let i = first; i < end; i++) if (map.image[i] < 0 && !moved.has(i)) return false;
  return true;
}

module.exports = { LINE_EVIDENCE, TEXT_EVIDENCE, letters, layoutOf, parsedOf, leavesOf, rowsWithin, mapVersions, placeOf, tracesOf, repeatedRow, inSplit, pieceOf, pairsOf, linksOf, isKnown, isPlaced, sourceOf, blockTexts };
