"use strict";

const { inStore } = require("../../orbit-collab-core/store-layout");
const { blobOid, catCheck, lfBytes } = require("./git");
const { cameFrom } = require("./known-moves");
const { holdsMostOf } = require("./page-lines");

const TRASH = /^\.trash\//i, TEXT_BYTES = 4 * 1048576;
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const push = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };

async function halfMoves(host, { gone, waiting, sent, told }) {
  const places = waiting.filter(p => !host.privatePath(p) && !TRASH.test(p)), leaving = new Set(gone.filter(p => !inStore(p))), held = new Set(), texts = new Map();
  if (!leaving.size || !places.length) return held;
  for (const p of places) held.add(cameFrom(told, p, leaving));
  held.delete("");
  const blobs = await host.headBlobs([...leaving].filter(p => !held.has(p))), left = [...blobs].filter(([, sha]) => !sent.has(sha));
  const sizes = (await catCheck(host.git, left.map(([, sha]) => sha), "%(objectsize)")).slice(0, left.length).map(Number), equal = new Map(), named = new Map();
  left.forEach(([p, sha], i) => { if (sizes[i]) { push(equal, sha, p); push(named, nameOf(p), p); } });
  if (!equal.size) return held;
  const known = new Set(sizes), [least, most] = [Math.min(...sizes.filter(Boolean)), Math.max(...sizes)];
  for (const p of places) {
    const file = host.workFile(p), size = await host.fs.lstat(file).then(st => (st.isFile() ? st.size : 0), () => 0), twins = named.get(nameOf(p)) || [];
    const isLike = known.has(size) || (size <= TEXT_BYTES && size >= least && size <= 2 * most);
    if (!isLike && !(twins.length && size && size <= TEXT_BYTES)) continue;
    const data = await host.fs.readFile(file).catch(() => null);
    if (!data) { for (const from of twins) held.add(from); continue; }
    const length = left[0][1].length;
    for (const bytes of data.includes(13) ? [data, lfBytes(data)] : [data]) for (const from of equal.get(blobOid(bytes, length)) || []) held.add(from);
    for (const from of size <= TEXT_BYTES ? twins : []) {
      if (!texts.has(from)) texts.set(from, await host.blobAt(`HEAD:${from}`));
      if (holdsMostOf(data, texts.get(from))) held.add(from);
    }
  }
  return held;
}

module.exports = { halfMoves };
