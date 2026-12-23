"use strict";

const { isRecord } = require("./deletions");
const { isPage } = require("./known-moves");
const { blobOid, catCheck, isObj, lfBytes } = require("./git");
const { holdsMostOf, shareOf } = require("./page-lines");
const { originsOf, tiedTo } = require("./page-ways");

const FILE = "orbit-sync/half-moves.json", TRASH = /^\.trash\//i, TEXT_BYTES = 4 * 1048576, NOTE_BYTES = 131072, COMPARISONS = 500;
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const isAway = (host, p) => host.privatePath(p) || TRASH.test(p);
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
    else await host.removeJson(FILE);
    this.places = places;
  }

  isFresh(p) { return this.seen ? !this.seen.has(p) : !p.startsWith("."); }

  async pair(host, { gone, changed = [], waiting, sent = new Map(), told }) {
    const here = waiting.filter(p => !isAway(host, p)), at = new Set([...here, ...changed]), leaving = new Set(gone.filter(p => !isRecord(p))), places = new Map(), next = new Map(here.map(p => [told.get(p), p]));
    for (const [from, to] of this.places) {
      const place = at.has(to) ? to : this.places.has(to) ? "" : next.get(to);
      if (place && (at.has(from) || !await host.fs.lstat(host.workFile(from)).then(Boolean, () => false))) places.set(from, place);
    }
    const waitsAt = tiedTo([...places], here);
    for (const from of [...places.keys()]) if (!waitsAt(from)) places.delete(from);
    for (const p of here) if (leaving.has(told.get(p))) places.set(told.get(p), p);
    const went = new Set([...sent.keys()].map(p => told.get(p))), rest = [...leaving].filter(p => !places.has(p) && !went.has(p)), known = changed.length ? new Set((await host.headBlobs(changed.filter(isPage))).values()) : new Set(), texts = known.size ? await host.hashFiles(here) : new Map(), fresh = here.filter(p => this.isFresh(p) && !at.has(told.get(p)) && !known.has(texts.get(p)));
    if (rest.length && fresh.length) for (const [from, to] of await placesOf(host, { leaving: rest, fresh, sent: new Set(sent.values()) })) places.set(from, to);
    return places;
  }

  async find(host, moves) {
    const places = await this.pair(host, moves), here = new Set(moves.waiting), half = new Set(moves.gone.filter(p => here.has(places.get(p))));
    const stays = new Set([...moves.stays, ...half]), ways = await this.waysOf(host, moves, places, stays), causeOf = tiedTo([...ways], stays), waitsAt = tiedTo([...ways], moves.waiting.filter(p => !isAway(host, p)));
    await this.keep(host, new Map([...ways].filter(([from]) => places.has(from) || waitsAt(from))));
    return { half, tied: moves.going.filter(p => !half.has(p) && causeOf(p)) };
  }

  async waysOf(host, { gone, changed, waiting, sent, told, tracked }, places, stays) {
    const ways = new Map(places), taken = new Set(places.values()), isFree = (from, to) => from !== to && !ways.has(from) && !taken.has(to);
    const take = (from, to) => { if (isFree(from, to)) { ways.set(from, to); taken.add(to); } };
    for (const [to, from] of told) if (tracked.has(from) && isPage(from) && !isRecord(to) && !isAway(host, to)) take(from, to);
    const near = changed.filter(p => isPage(p) && (gone.length || !stays.has(p))), fresh = [];
    if (!near.length) return ways;
    for (const p of waiting) if (this.isFresh(p) && !isAway(host, p) && await host.fs.lstat(host.workFile(p)).then(st => st.isFile() && st.size <= host.settings.maxBytes, () => false)) fresh.push(p);
    const files = [...sent.size > COMPARISONS ? [] : sent.keys(), ...fresh, ...near].filter(p => !taken.has(p)), pages = [...gone.filter(isPage), ...near].filter(p => !ways.has(p));
    if (files.length && pages.length && [...files, ...pages].some(tiedTo([...ways], stays))) for (const [to, from] of await originsOf(host, files, pages)) take(from, to);
    return ways;
  }

  async end(host, waiting) {
    if (!waiting.length) await this.keep(host, new Map());
    this.seen = new Set(waiting);
  }
}

module.exports = { HalfMoves, HALF_MOVES: FILE, isAway };
