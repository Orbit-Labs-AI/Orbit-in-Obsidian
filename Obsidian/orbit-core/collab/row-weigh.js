"use strict";

const { LINE_EVIDENCE, BOND, weightOf, unitsOf, likeOf, isValue } = require("./text-rows");

const LONE = 8, SINGLE = 8, COMMON = 4, SIMILAR = 12, LIKE_MIN = 0.3, SAME_SLOT = 12, SAME_OWNER = 4, OTHER_OWNER = 12, SMALL = 4096, NEVER = -Infinity;

const heldWeight = row => Math.min(weightOf(row), 2 * LINE_EVIDENCE);
const ownerWorth = (r, s, theirs) => (r.owner === s.owner ? SAME_OWNER : theirs.has(r.owner) ? -OTHER_OWNER : 0);
const loneWorth = (r, s, theirs) => LONE + heldWeight(r) + ownerWorth(r, s, theirs);

function countKeys(rows, list) {
  const counts = new Map();
  for (const i of list) counts.set(rows[i].key, (counts.get(rows[i].key) || 0) + 1);
  return counts;
}

function rarityOf(rows) {
  const spread = new Map();
  for (const row of rows) for (const unit of unitsOf(row).counts.keys()) spread.set(unit, (spread.get(unit) || 0) + 1);
  return unit => Math.min(1, 2 / spread.get(unit));
}

function* weighRows({ a, b, bond, lone, theirs, slotted }, old, now, edge) {
  const n = old.length, m = now.length, width = m + 1, size = (n + 1) * width, table = value => new Float64Array(size).fill(value);
  const known = countKeys(b, now), mine = countKeys(a, old), small = n * m <= SMALL, rarity = small ? rarityOf([...old.map(x => a[x]), ...now.map(y => b[y])]) : null, sources = new Set(old.map(lone).filter(y => y >= 0));
  const homes = new Set(now.map(y => b[y].owner + "\0" + b[y].key));
  const equalWorth = (r, s, alone) => {
    if (!weightOf(r)) return 1;
    return Math.max(1, alone ? loneWorth(r, s, theirs) : (mine.get(r.key) === 1 && known.get(r.key) === 1 ? SINGLE : COMMON) + heldWeight(r) / 4 + ownerWorth(r, s, theirs));
  };
  const worth = table(NEVER), link = table(0), swap = table(NEVER), gap = table(NEVER), pair = table(NEVER), rest = table(NEVER), next = table(NEVER);
  link[0] = edge.top; link[size - 1] = edge.end;
  for (let p = 0; p < n; p++) {
    const x = old[p], r = a[x], home = homes.has(r.owner + "\0" + r.key), elsewhere = lone(x), value = isValue(a, x);
    for (let q = 0; q < m; q++) {
      const y = now[q], at = p * width + q, s = b[y];
      if ((at & 255) === 0) yield;
      if (p > 0 && q > 0 && old[p - 1] === x - 1 && now[q - 1] === y - 1) link[at] = bond(x, y);
      if (r.key === s.key) { worth[at] = equalWorth(r, s, elsewhere === y); continue; }
      if (home || !(small || !(known.has(r.key) || mine.has(s.key)))) continue;
      const slot = r.named && slotted(x, y), like = slot || (elsewhere < 0 && !sources.has(y)) || link[at] >= BOND.joined ? likeOf(r, s, rarity) : 0;
      if (slot || like >= LIKE_MIN) worth[at] = Math.max(slot ? SAME_SLOT : 0, SIMILAR * like);
      else if (link[at] >= BOND.joined && value && isValue(b, y)) swap[at] = link[at];
    }
  }
  pair[0] = 0; rest[size - 1] = 0; next[size - 1] = edge.end;
  for (let p = 0; p <= n; p++) for (let q = 0; q <= m; q++) {
    const at = p * width + q, before = at - width - 1;
    if (p) gap[at] = Math.max(gap[at - width], pair[at - width]);
    if (q) gap[at] = Math.max(gap[at], gap[at - 1], pair[at - 1]);
    if (p && q) { gap[at] = Math.max(gap[at], pair[before] + swap[before]); pair[at] = worth[before] + Math.max(gap[before], pair[before] + link[before]); }
  }
  for (let p = n; p >= 0; p--) for (let q = m; q >= 0; q--) {
    const at = p * width + q, inside = p < n && q < m, after = at + width + 1, apart = Math.max(p < n ? rest[at + width] : NEVER, q < m ? rest[at + 1] : NEVER);
    if (p === n && q === m) continue;
    rest[at] = inside ? Math.max(apart, worth[at] + next[after]) : apart;
    next[at] = inside ? Math.max(apart, worth[at] + link[at] + next[after], swap[at] + rest[after]) : apart;
  }
  const path = [];
  for (let p = 0, q = 0, linked = true; p < n || q < m;) {
    const at = p * width + q, inside = p < n && q < m, after = at + width + 1, sums = [inside ? worth[at] + (linked ? link[at] : 0) + next[after] : NEVER, inside && linked ? swap[at] + rest[after] : NEVER, p < n ? rest[at + width] : NEVER, q < m ? rest[at + 1] : NEVER], way = sums.indexOf(Math.max(...sums));
    if (way < 2) path.push({ p, q, equal: a[old[p]].key === b[now[q]].key, held: linked ? link[at] : 0, worth: way ? 0 : worth[at] });
    linked = way === 0;
    if (way !== 3) p++;
    if (way !== 2) q++;
  }
  const through = (p, q) => { const at = p * width + q, after = at + width + 1; return Math.max(pair[after] + next[after], pair[at] + swap[at] + rest[after]); };
  return { most: next[0], path, through };
}

module.exports = { SAME_SLOT, loneWorth, weighRows };
