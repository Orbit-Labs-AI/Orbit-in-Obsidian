"use strict";

const { pathsIn, respelt, withMoves } = require("./letter-case");

async function parentsOf(engine, sides, { merged, names, aside, sign }) {
  const parents = sides.map(({ tip }) => tip);
  if (!names.size && ![...sides.map(({ fork }) => fork), ...aside].some(({ size }) => size)) return { parents, sign };
  const there = new Set(await pathsIn(engine, merged)), at = new Date(engine.clock.now()), changed = sides.map(({ changes }) => new Set(changes.entries.filter(({ was }) => was).map(({ path }) => path)));
  const nameAfter = async (path, i) => {
    const old = respelt(path, sides[i].fork), copy = aside[i].get(old), isMet = !copy && old !== path && changed[1 - i].has(old) && !(await sides[i].movesOf()).has(old), next = isMet ? (await sides[1 - i].movesOf()).get(old) : copy;
    return next === null ? path : respelt(next || old, names);
  };
  for (const [i, { tip, added, modified, movesOf }] of sides.entries()) {
    const renamed = modified.filter(path => aside[i].has(path) || respelt(path, names) !== path), left = renamed.length ? await movesOf() : new Map(), moves = new Map();
    for (const path of [...added, ...renamed.filter(name => left.has(name))]) { const to = await nameAfter(path, i); if (to !== path && there.has(to)) moves.set(path, to); }
    const tree = moves.size ? await withMoves(engine, tip, () => moves) : null, made = tree && await engine.commitTree(tree, { parent: tip }, { hooks: [], sign, at });
    if (made) [parents[i], sign] = [made.commit, made.signed];
  }
  return { parents, sign };
}

module.exports = { parentsOf };
