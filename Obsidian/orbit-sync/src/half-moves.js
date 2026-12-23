"use strict";

const { inStore } = require("../../orbit-collab-core/store-layout");
const { blobOid, catCheck, lfBytes } = require("./git");
const { cameFrom } = require("./known-moves");
const { holdsMostOf } = require("./page-lines");

const TRASH = /^\.trash\//i, TEXT_BYTES = 4 * 1048576;
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const push = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };

async function placesOf(host, { leaving, fresh, sent }) {
  const blobs = await host.headBlobs(leaving), found = new Map(), texts = new Map(), left = [...blobs].filter(([, sha]) => !sent.has(sha));
  const sizes = (await catCheck(host.git, left.map(([, sha]) => sha), "%(objectsize)")).slice(0, left.length).map(Number), equal = new Map(), named = new Map();
  left.forEach(([p, sha], i) => { if (sizes[i]) { push(equal, sha, p); push(named, nameOf(p), p); } });
  if (!equal.size) return found;
  const known = new Set(sizes), [least, most] = [Math.min(...sizes.filter(Boolean)), Math.max(...sizes)];
  for (const p of fresh) {
    const file = host.workFile(p), size = await host.fs.lstat(file).then(st => (st.isFile() ? st.size : 0), () => 0), twins = named.get(nameOf(p)) || [];
    const isLike = known.has(size) || (size <= TEXT_BYTES && size >= least && size <= 2 * most);
    if (!isLike && !(twins.length && size && size <= TEXT_BYTES)) continue;
    const data = await host.fs.readFile(file).catch(() => null);
    if (!data) { for (const from of twins) found.set(from, p); continue; }
    const length = left[0][1].length;
    for (const bytes of data.includes(13) ? [data, lfBytes(data)] : [data]) for (const from of equal.get(blobOid(bytes, length)) || []) found.set(from, p);
    for (const from of size <= TEXT_BYTES ? twins : []) {
      if (!texts.has(from)) texts.set(from, await host.blobAt(`HEAD:${from}`));
      if (holdsMostOf(data, texts.get(from))) found.set(from, p);
    }
  }
  return found;
}

class HalfMoves {
  constructor() { Object.assign(this, { places: new Map(), seen: null }); }

  isFresh(p) { return this.seen ? !this.seen.has(p) : !p.startsWith("."); }

  async find(host, { gone, waiting, sent, told }) {
    const here = waiting.filter(p => !host.privatePath(p) && !TRASH.test(p)), at = new Set(here), leaving = new Set(gone.filter(p => !inStore(p)));
    this.places = new Map([...this.places].filter(([, to]) => at.has(to)));
    if (!leaving.size || !here.length) return new Set();
    for (const p of here) this.places.set(cameFrom(told, p, leaving), p);
    this.places.delete("");
    const rest = [...leaving].filter(p => !this.places.has(p)), fresh = here.filter(p => this.isFresh(p));
    if (rest.length && fresh.length) for (const [from, to] of await placesOf(host, { leaving: rest, fresh, sent })) this.places.set(from, to);
    return new Set([...leaving].filter(p => this.places.has(p)));
  }

  end(waiting) { this.seen = new Set(waiting); }
}

module.exports = { HalfMoves };
