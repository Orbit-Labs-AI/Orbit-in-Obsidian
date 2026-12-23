"use strict";

const { inStore } = require("../../orbit-collab-core/store-layout");
const { blobOid, catCheck, isObj, lfBytes } = require("./git");
const { holdsMostOf, shareOf } = require("./page-lines");
const { isGone } = require("./replace-file");

const FILE = "orbit-sync/half-moves.json", TRASH = /^\.trash\//i, TEXT_BYTES = 4 * 1048576, NOTE_BYTES = 131072, COMPARISONS = 500;
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const push = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };
const readPlaces = value => (isObj(value) && value.schema === 1 && isObj(value.moves) && Object.values(value.moves).every(to => typeof to === "string") ? new Map(Object.entries(value.moves)) : null);

async function placesOf(host, { leaving, fresh, sent }) {
  const blobs = await host.headBlobs(leaving), found = new Map(), texts = new Map(), left = [...blobs].filter(([, sha]) => !sent.has(sha));
  const sizes = (await catCheck(host.git, left.map(([, sha]) => sha), "%(objectsize)")).slice(0, left.length).map(Number), equal = new Map(), named = new Map();
  left.forEach(([p, sha], i) => { if (sizes[i]) { push(equal, sha, p); push(named, nameOf(p), p); } });
  if (!equal.size) return found;
  const known = new Set(sizes), [least, most] = [Math.min(...sizes.filter(Boolean)), Math.max(...sizes)], notes = left.filter((_, i) => sizes[i] && sizes[i] <= NOTE_BYTES).map(([p]) => p), canGuess = notes.length * fresh.length <= COMPARISONS;
  const textOf = async from => {
    if (!texts.has(from)) for (const [sha, bytes] of await host.readBlobs((canGuess ? [from, ...notes] : [from]).map(p => blobs.get(p)))) for (const page of equal.get(sha) || []) texts.set(page, bytes);
    return texts.get(from) || Buffer.alloc(0);
  };
  for (const p of fresh) {
    const file = host.workFile(p), size = await host.fs.lstat(file).then(st => (st.isFile() ? st.size : 0), () => 0), twins = named.get(nameOf(p)) || [];
    const isLike = known.has(size) || (size <= TEXT_BYTES && size >= least && size <= 2 * most);
    if (!isLike && !(twins.length && size && size <= TEXT_BYTES)) continue;
    const data = await host.fs.readFile(file).catch(() => null);
    if (!data) { for (const from of twins.length ? twins : left.map(([page]) => page)) if (!found.has(from)) found.set(from, p); continue; }
    const length = left[0][1].length;
    for (const bytes of data.includes(13) ? [data, lfBytes(data)] : [data]) for (const from of equal.get(blobOid(bytes, length)) || []) found.set(from, p);
    if (size > TEXT_BYTES) continue;
    for (const from of twins) if (holdsMostOf(data, await textOf(from))) found.set(from, p);
    if (!canGuess || [...found.values()].includes(p)) continue;
    let [best, like] = ["", 0.5];
    for (const from of notes) { const share = found.has(from) ? 0 : shareOf(data, await textOf(from)); if (share >= like) [best, like] = [from, share]; }
    if (best) found.set(best, p);
  }
  return found;
}

class HalfMoves {
  constructor() { Object.assign(this, { places: new Map(), seen: null }); }

  async load(host) { this.places = (await host.openJson(FILE, readPlaces)).value || new Map(); }

  async keep(host, places) {
    if (JSON.stringify([...places]) === JSON.stringify([...this.places])) return;
    if (places.size) await host.writeJson(FILE, { schema: 1, moves: Object.fromEntries(places) });
    else await host.fs.unlink(host._gitRel(FILE)).catch(err => { if (!isGone(err)) throw err; });
    this.places = places;
  }

  isFresh(p) { return this.seen ? !this.seen.has(p) : !p.startsWith("."); }

  async pair(host, { gone, waiting, sent = new Map(), told }) {
    const here = waiting.filter(p => !host.privatePath(p) && !TRASH.test(p)), at = new Set(here), leaving = new Set(gone.filter(p => !inStore(p))), places = new Map(), next = new Map(here.map(p => [told.get(p), p]));
    for (const [from, to] of this.places) {
      const place = at.has(to) ? to : next.get(to);
      if (place && !await host.fs.lstat(host.workFile(from)).then(Boolean, () => false)) places.set(from, place);
    }
    for (const p of here) if (leaving.has(told.get(p))) places.set(told.get(p), p);
    const went = new Set([...sent.keys()].map(p => told.get(p))), rest = [...leaving].filter(p => !places.has(p) && !went.has(p)), fresh = here.filter(p => this.isFresh(p));
    if (rest.length && fresh.length) for (const [from, to] of await placesOf(host, { leaving: rest, fresh, sent: new Set(sent.values()) })) places.set(from, to);
    return places;
  }

  async find(host, moves) {
    const places = await this.pair(host, moves);
    await this.keep(host, places);
    return new Set(moves.gone.filter(p => places.has(p)));
  }

  async end(host, waiting) {
    if (!waiting.length) await this.keep(host, new Map());
    this.seen = new Set(waiting);
  }
}

module.exports = { HalfMoves, HALF_MOVES: FILE };
