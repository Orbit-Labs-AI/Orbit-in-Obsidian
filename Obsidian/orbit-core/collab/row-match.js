"use strict";

const { LINE_EVIDENCE, BOND, weightOf, isValue, placesOf } = require("./text-rows");
const { SAME_SLOT, loneWorth, weighRows } = require("./row-weigh");

const REPEATS = 16, SURE_MAX = 4e6, WINDOW_MAX = 40000, CROSSED_MAX = 4096, COPY_MAX = 400, SAFE = 2 * LINE_EVIDENCE, ORDER = 2, CLEAR = 2, LIKE_WORTH = 6, SAME = 1000;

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

function slackOf({ a, b, image }, i, at, j, to) {
  const [rows, from, end] = to === j ? [a, i, at] : [b, j, to];
  let up = 0, down = 0;
  while (i - up > 0 && image[i - up - 1] === j - up - 1 && rows[from - up - 1].key === rows[end - up - 1].key) up++;
  while (at + down < a.length && image[at + down] === to + down && rows[from + down].key === rows[end + down].key) down++;
  return { rows, from, end, up, down };
}

function settle(match) {
  const { a, b, image } = match;
  let i = 0, j = 0;
  for (let at = 0; at <= a.length; at++) {
    const to = at < a.length ? image[at] : b.length;
    if (to < 0) continue;
    if ((at === i) !== (to === j)) {
      const { rows, from, end, up, down } = slackOf(match, i, at, j, to);
      const by = bestSlide(down, up, n => (rows[from - n].opens ? 1 : 0) + (end - n === rows.length || rows[end - n].opens ? 1 : 0));
      for (let row = Math.min(i, i - by); row < Math.max(at, at - by); row++) image[row] = row < i - by ? row - i + j : row < at - by ? -1 : row - at + to;
      at -= by; i = at + 1; j = to - by + 1;
      continue;
    }
    i = at + 1; j = to + 1;
  }
}

const isListed = row => row.bullet || row.table;
const nearAfter = (rows, i) => rows[i + 1]?.near === true;
function sourcesOf({ b, image }) {
  const source = new Int32Array(b.length).fill(-1);
  image.forEach((j, i) => { if (j >= 0) source[j] = i; });
  return source;
}

function firmRows({ a, b, image, lone, theirs }) {
  const pairs = [], firm = new Uint8Array(a.length);
  let crossed = false;
  for (let i = 0; i < a.length; i++) {
    const j = lone(i);
    if (j < 0) continue;
    pairs.push({ i, j, weight: weightOf(a[i]) });
    if (image[i] !== j) crossed = true;
    else firm[i] = weightOf(a[i]) >= SAFE || a[i].owner === b[j].owner || !theirs.has(a[i].owner) ? 1 : 0;
  }
  if (!crossed) return firm;
  const mirrored = pairs.map(x => ({ i: -x.i, j: -x.j, weight: x.weight, of: x })), chain = heaviest(pairs, false), most = chain[chain.length - 1].sum;
  heaviest(mirrored, false);
  for (const x of mirrored) x.of.total = x.of.sum + x.sum - x.weight;
  for (const by of [1, -1]) {
    let edge = -Infinity;
    for (let n = by > 0 ? 0 : pairs.length - 1; n >= 0 && n < pairs.length; n += by) {
      const x = pairs[n];
      if (by * x.j < edge) firm[x.i] = 0;
      if (image[x.i] !== x.j && most - x.total < SAFE) edge = Math.max(edge, by * x.j);
    }
  }
  return firm;
}

function supportOf({ a, b, image, lone, bond, held }) {
  const above = new Int8Array(a.length), below = new Int8Array(a.length), last = [a.length - 1, b.length - 1];
  for (let x = 0; x < a.length; x++) {
    const y = image[x];
    if (y < 0) continue;
    if (!x || !y) above[x] = x === y ? BOND.apart : 0;
    else if (image[x - 1] === y - 1) above[x] = lone(x - 1) >= 0 ? held(x, y) : above[x - 1] && (a[x].heading ? BOND.apart : Math.max(held(x, y), above[x - 1]));
  }
  for (let x = last[0]; x >= 0; x--) {
    const y = image[x];
    if (y < 0) continue;
    if (x === last[0] || y === last[1]) below[x] = x === last[0] && y === last[1] ? BOND.apart : 0;
    else if (image[x + 1] === y + 1 && (lone(x + 1) >= 0 || below[x + 1])) below[x] = Math.min(bond(x + 1, y + 1), BOND.joined);
  }
  return x => ORDER + above[x] + below[x];
}

function offersOf({ a, b, lone, bond, held }, i, j) {
  const offers = [];
  let weight = weightOf(a[i]);
  for (const by of [1, -1]) {
    let near = true, strength = 0;
    for (let x = i + by, y = j + by; x >= 0 && y >= 0 && x < a.length && y < b.length && a[x].key === b[y].key; x += by, y += by) {
      weight += weightOf(a[x]);
      near &&= lone(x) < 0;
      if (!near && weight >= LINE_EVIDENCE) break;
      if (!near) continue;
      strength = by < 0 ? Math.min(bond(x + 1, y + 1), BOND.joined) : a[x].heading ? BOND.apart : Math.max(held(x, y), strength);
      offers.push({ x, y, strength });
    }
  }
  return { offers, weight };
}

function sameList({ a, b, image }, i, j) {
  const listOf = (rows, n) => { let [low, high] = [n, n]; while (low > 0 && rows[low].near && isListed(rows[low - 1])) low--; while (rows[high + 1]?.near && isListed(rows[high + 1])) high++; return [low, high]; };
  if (!isListed(a[i]) || !isListed(b[j])) return false;
  const [low, high] = listOf(a, i), [first, last] = listOf(b, j);
  for (let n = low; n <= high; n++) if (image[n] >= first && image[n] <= last) return true;
  return false;
}

function takeMoves(match) {
  const { a, b, image, lone, theirs, slotted, to, from, paired, contested, moved, ousted } = match, source = sourcesOf(match), wanted = new Map(), found = [];
  const slots = new Map(b.map((row, j) => [row.slot, j])), stays = i => Math.max(paired.get(i)?.worth ?? 0, a[i].slot && slotted(i, slots.get(a[i].slot)) ? (a[i].named ? SAME_SLOT : BOND.label) : 0);
  for (let i = 0; i < a.length; i++) {
    const j = image[i] < 0 ? lone(i) : -1, lead = j < 0 || a[i].slot === b[j].slot ? CLEAR : loneWorth(a[i], b[j], theirs) - stays(i);
    if (j >= 0 && lead >= CLEAR) found.push([i, j]);
    else if (j >= 0 && lead > -CLEAR) contested.add(i);
  }
  if (!found.length) return;
  let anchors = 0;
  const firm = firmRows(match), zone = Int32Array.from(image, (j, i) => (firm[i] ? ++anchors : anchors));
  anchors = 0;
  const place = Int32Array.from(source, i => (i >= 0 && firm[i] ? ++anchors : anchors)), support = supportOf(match);
  for (const [i, j] of found) {
    const { offers, weight } = offersOf(match, i, j), allowed = weight >= LINE_EVIDENCE || zone[i] === place[j] || sameList(match, i, j);
    moved.push({ i, j });
    if (allowed) { to.set(i, j); from.set(j, i); } else contested.add(i);
    for (const { x, y, strength } of offers) {
      const known = wanted.get(x) || wanted.set(x, new Map()).get(x), offer = known.get(y) || { x, y, strength: 0, allowed: false };
      known.set(y, { ...offer, strength: offer.strength + strength, allowed: offer.allowed || allowed });
    }
  }
  const claims = [];
  for (const [x, places] of wanted) {
    const [best, next] = [...places.values()].sort((p, q) => q.strength - p.strength || p.y - q.y);
    if (image[x] === best.y) continue;
    const held = paired.has(x) ? paired.get(x).worth : image[x] >= 0 ? support(x) : theirs.get(a[x].key).some(y => source[y] < 0 && place[y] === zone[x] && y !== best.y) ? ORDER : 0;
    if (best.strength < held) continue;
    if (best.strength === held || !best.allowed || next?.strength === best.strength) contested.add(x);
    else claims.push(best);
  }
  for (const { x, y, strength } of claims.sort((p, q) => q.strength - p.strength || p.x - q.x)) {
    const holder = source[y];
    if (from.has(y) || (holder >= 0 && support(holder) >= strength)) { contested.add(x); continue; }
    if (image[x] >= 0) source[image[x]] = -1;
    if (holder >= 0) { image[holder] = -1; ousted.push({ x, holder }); }
    image[x] = source[y] = -1;
    to.set(x, y); from.set(y, x);
  }
}

function* weigh(match, old, now, edge) {
  const { a, b, image, tied, standing, paired } = match, { most, path, through } = yield* weighRows(match, old, now, edge);
  for (const x of old) { image[x] = -1; tied.delete(x); standing.delete(x); paired.delete(x); }
  for (const { p, q, equal, held, worth } of path) {
    if (equal) image[old[p]] = now[q];
    else if (match.slotted(old[p], now[q])) paired.set(old[p], { row: now[q], worth: worth + held });
    else if (isValue(a, old[p]) ? held >= BOND.joined || worth >= LIKE_WORTH : isListed(a[old[p]]) && isListed(b[now[q]]) && worth >= LIKE_WORTH) paired.set(old[p], { row: now[q], worth: worth + held });
  }
  const places = new Map();
  now.forEach((y, q) => { const known = places.get(b[y].key); if (known) known.push(q); else places.set(b[y].key, [q]); });
  old.forEach((x, p) => {
    const equal = weightOf(a[x]) ? places.get(a[x].key) : null;
    if (!equal) return;
    let best = null, second = -Infinity;
    for (let q = 0; q < now.length; q++) {
      const sum = through(p, q);
      if (!best || sum > best.sum) { second = best ? best.sum : second; best = { q, sum }; } else if (sum > second) second = sum;
    }
    if (best.sum <= most - CLEAR) return;
    if (best.sum - second < CLEAR) { if (equal.some(q => through(p, q) > best.sum - CLEAR)) tied.add(x); }
    else if (equal.includes(best.q) && image[x] !== now[best.q]) standing.set(x, now[best.q]);
  });
}

function edgesOf({ a, b, bond }, old, now, a0, a1, b0, b1) {
  const top = old[0] === a0 && now[0] === b0 ? (a0 && b0 ? bond(a0, b0) : BOND.apart) : 0;
  const end = old[old.length - 1] === a1 - 1 && now[now.length - 1] === b1 - 1 ? (a1 < a.length && b1 < b.length ? bond(a1, b1) : BOND.apart) : 0;
  return { top, end };
}

function between(low, high, taken) {
  const out = [];
  for (let n = low; n < high; n++) if (!taken.has(n)) out.push(n);
  return out;
}

function* windows({ a, b, image }, borders) {
  for (let i = 0, a0 = 0, b0 = 0; i <= a.length; i++) {
    if (i < a.length && (image[i] < 0 || !borders(i))) continue;
    const j = i < a.length ? image[i] : b.length;
    if (a0 < i && b0 < j) yield [a0, i, b0, j];
    a0 = i + 1; b0 = j + 1;
  }
}

function* reorder(match) {
  const { a, image, lone } = match, firm = firmRows(match), spots = [];
  for (const [a0, a1, b0, b1] of windows(match, i => firm[i] === 1)) {
    let crossed = false;
    for (let i = a0; !crossed && i < a1; i++) crossed = image[i] < 0 ? lone(i) >= b0 && lone(i) < b1 : lone(i) >= 0;
    if (crossed && (a1 - a0) * (b1 - b0) <= CROSSED_MAX) spots.push([a0, a1, b0, b1]);
  }
  for (const [a0, a1, b0, b1] of spots) {
    const old = between(a0, a1, match.to), now = between(b0, b1, match.from);
    yield* weigh(match, old, now, edgesOf(match, old, now, a0, a1, b0, b1));
  }
}

function* settleWindow(match, a0, a1, b0, b1) {
  const { a, b, image, to, from, tied, paired, theirs } = match, old = between(a0, a1, to), now = between(b0, b1, from);
  const known = new Set(now.map(y => b[y].key));
  if (old.every(x => image[x] < 0 && !known.has(a[x].key) && !a[x].slot && !isValue(a, x) && !isListed(a[x]) && !tied.has(x) && !match.standing.has(x) && !paired.has(x))) return;
  const mine = old.filter(x => known.has(a[x].key) && weightOf(a[x]) > 0), keys = new Set(mine.map(x => a[x].key)), other = now.filter(y => keys.has(b[y].key));
  const alike = mine.length === other.length && mine.every((x, n) => a[x].key === b[other[n]].key), oneSided = mine.length === old.length || other.length === now.length;
  const settled = alike && oneSided && mine.every((x, n) => a[x].owner === b[other[n]].owner || !theirs.has(a[x].owner));
  if (!settled && old.length * now.length <= WINDOW_MAX) return yield* weigh(match, old, now, edgesOf(match, old, now, a0, a1, b0, b1));
  if (!alike) { for (const x of mine) tied.add(x); return; }
  if (mine.every((x, n) => image[x] === other[n])) return;
  for (const x of old) { image[x] = -1; paired.delete(x); }
  mine.forEach((x, n) => { image[x] = other[n]; });
}

function tellAdded(match) {
  const { a, b, image, to, from, tied, standing } = match, source = sourcesOf(match), free = y => y >= 0 && y < b.length && source[y] < 0 && !from.has(y), placed = x => (image[x] >= 0 ? image[x] : to.get(x) ?? -1);
  const surplus = (x, y, by) => {
    let room = 0;
    for (let n = y + by; free(n); n += by) room++;
    if (image[x] >= 0) for (let n = x + by; n >= 0 && n < a.length && placed(n) < 0; n += by) room--;
    return Math.min(room, COPY_MAX);
  };
  const torn = (first, last, y, end) => (a[first].near && !b[y].near) || (nearAfter(a, last) && !nearAfter(b, end));
  const compare = (x0, x1, y0, y1, by) => {
    const [edge, start] = by > 0 ? [y1 - 1, x1 - 1] : [y0, x0], rows = x1 - x0, room = surplus(start, edge, by);
    for (let size = 1; size <= room; size++) {
      let run = 0;
      while (run < rows && b[edge - by * run].key === b[edge - by * run + by * size]?.key) run++;
      const copies = Math.floor(run / size);
      if (!copies) continue;
      const [first, last] = by > 0 ? [start - size + 1, start] : [start, start + size - 1], [y, end] = by > 0 ? [edge - size + 1, edge] : [edge, edge + size - 1], here = torn(first, last, y, end), there = torn(first, last, y + by * size, end + by * size);
      for (let n = 0; n < copies * size; n++) {
        const x = start - by * n;
        if (copies > 1 || here === there) tied.add(x);
        else if (here) { tied.delete(x); standing.set(x, edge - by * n + by * size); }
      }
    }
  };
  for (let x0 = 0; x0 < a.length;) {
    const y0 = placed(x0);
    let x1 = x0 + 1;
    if (y0 >= 0) {
      while (x1 < a.length && placed(x1) === y0 + x1 - x0) x1++;
      compare(x0, x1, y0, y0 + x1 - x0, 1); compare(x0, x1, y0, y0 + x1 - x0, -1);
    }
    x0 = x1;
  }
}

function repeatOf(rows, from, end) {
  const size = end - from;
  for (let n = 1; n <= size / 2; n++) {
    if (size % n) continue;
    let at = from + n;
    while (at < end && rows[at].key === rows[at - n].key) at++;
    if (at === end) return n;
  }
  return size;
}

function tellRemoved(match) {
  const { a, image, to: gone, tied, standing } = match;
  for (let at = 0, i = 0, j = 0; at <= a.length; at++) {
    const to = at < a.length ? image[at] : match.b.length;
    if (to < 0) continue;
    let pure = to === j && at > i;
    for (let x = i; pure && x < at; x++) pure = !gone.has(x);
    if (pure) {
      const { rows, from, end, up, down } = slackOf(match, i, at, j, to), size = repeatOf(rows, from, end), above = Math.floor(up / size), now = above + Math.floor(down / size), old = now + (at - i) / size;
      const shape = copy => { const start = i + (copy - above) * size; return a[start].near + "|" + nearAfter(a, start + size - 1); }, alike = now > 0 && Array.from({ length: old }, (_, copy) => shape(copy)).every((x, _, all) => x === all[0] || size > 1);
      if (alike) for (let copy = 0; copy < old; copy++) for (let n = 0, low = Math.max(0, copy - old + now), high = Math.min(copy, now - 1); n < size; n++) {
        const x = i + (copy - above) * size + n;
        if (low < high) { tied.add(x); continue; }
        tied.delete(x);
        if (image[x] < 0) standing.set(x, j + (low - above) * size + n);
      }
    }
    i = at + 1; j = to + 1;
  }
}

function fillSlots({ a, b, image, to, from, paired, standing, tied, slotted }) {
  const source = new Set(image), partners = new Set([...paired.values()].map(x => x.row)), open = new Map();
  b.forEach((row, j) => { if (row.slot && !source.has(j) && !from.has(j) && !partners.has(j)) open.set(row.slot, j); });
  a.forEach((row, i) => {
    const j = image[i] < 0 && !to.has(i) && !paired.has(i) && !standing.has(i) ? open.get(row.slot) : undefined;
    if (j !== undefined && slotted(i, j)) { paired.set(i, { row: j, worth: SAME }); tied.delete(i); }
  });
}

function tellStrays({ a, b, mine, image, to, from, paired, standing, tied }, source) {
  const spare = new Set();
  b.forEach((row, j) => { if (source[j] < 0 && !from.has(j)) spare.add(row.key); });
  a.forEach((row, i) => { if (image[i] < 0 && spare.has(row.key) && mine.get(row.key).length > 1 && weightOf(row) >= LINE_EVIDENCE && !to.has(i) && !paired.has(i) && !standing.has(i)) tied.add(i); });
}

function slotsOf(rows) {
  const slots = new Map();
  for (const { slot } of rows) if (slot) slots.set(slot, (slots.get(slot) || 0) + 1);
  return slots;
}

function* matchRows(old, now) {
  const a = old.rows, b = now.rows, mine = (old.places ??= placesOf(a)), theirs = (now.places ??= placesOf(b));
  const lone = i => { const place = theirs.get(a[i].key); return place?.length === 1 && mine.get(a[i].key).length === 1 && weightOf(a[i]) > 0 ? place[0] : -1; };
  const mySlots = (old.slots ??= slotsOf(a)), theirSlots = (now.slots ??= slotsOf(b)), slotted = (i, j) => a[i].slot !== "" && a[i].slot === b[j]?.slot && mySlots.get(a[i].slot) === 1 && theirSlots.get(b[j].slot) === 1;
  const bond = (i, j) => Math.min(a[i].bond, b[j].bond), match = {
    a, b, mine, theirs, lone, slotted, bond, held: (i, j) => (a[i].owner && a[i].owner === a[i - 1]?.key && b[j].owner === b[j - 1]?.key ? BOND.label : bond(i, j)), image: keptRows(a, b),
    to: new Map(), from: new Map(), paired: new Map(), standing: new Map(), tied: new Set(), contested: new Set(), moved: [], ousted: [],
  };
  const { image, to, from, paired, standing, tied, contested, moved } = match;
  settle(match);
  yield;
  yield* reorder(match);
  yield;
  takeMoves(match);
  yield;
  const firm = firmRows(match);
  for (const spot of windows(match, i => firm[i] === 1)) {
    yield* settleWindow(match, ...spot);
    yield;
  }
  for (const x of contested) if (!to.has(x)) tied.add(x);
  for (const { x, holder } of match.ousted) if (image[holder] < 0 && !to.has(holder) && !standing.has(holder)) { tied.add(x); tied.add(holder); }
  fillSlots(match);
  tellRemoved(match);
  tellAdded(match);
  tellStrays(match, sourcesOf(match));
  image.forEach((j, i) => { if (j >= 0 && a[i].body !== b[j].body) { image[i] = -1; paired.set(i, { row: j, worth: SAME }); } });
  return { image, source: sourcesOf(match), to, from, paired, standing, tied, moved };
}

module.exports = { heaviest, bestSlide, matchRows };
