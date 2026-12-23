"use strict";

const { managedPath } = require("./access-guard");
const { blobOid, pathKey } = require("./git");
const { shareOf } = require("./page-lines");

const COMPARISONS = 500, NOTE_BYTES = 131072, OWN = 3, EQUAL = 2, MOST = 0.5, STRONGEST = ["account", "merge", "rules", "unread", "typing"];
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const add = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };

function tiedTo(ways, stopped) {
  const ends = new Map(), causes = new Map(), next = [...stopped].map(p => [pathKey(p), p]);
  for (const [from, to] of ways) { add(ends, pathKey(from), pathKey(to)); add(ends, pathKey(to), pathKey(from)); }
  for (const [key, cause] of next) {
    if (causes.has(key)) continue;
    causes.set(key, cause);
    for (const end of ends.get(key) || []) next.push([end, cause]);
  }
  return p => causes.get(pathKey(p));
}

function tiedEntries(entries, paths) {
  const causeOf = tiedTo(entries.filter(e => e.from).map(e => [e.from, e.path]), paths);
  return entries.filter(e => causeOf(e.path));
}

async function originsOf(host, files, pages) {
  const [blobs, hashes] = await Promise.all([host.headBlobs(pages), host.hashFiles(files)]), isEqual = ({ file, page }) => hashes.get(file) === blobs.get(page);
  const known = [...blobs.keys()].filter(page => blobs.get(page) !== blobOid(Buffer.alloc(0), blobs.get(page).length)), all = known.flatMap(page => files.map(file => ({ file, page }))), claimed = new Set(all.filter(isEqual).map(({ page }) => page));
  const pairs = all.length <= COMPARISONS ? all : all.filter(pair => isEqual(pair) || (pair.file === pair.page && claimed.has(pair.page))), open = pairs.filter(pair => !isEqual(pair)), read = new Map(), best = new Map(), origins = new Map(), taken = new Set();
  const texts = await host.catBlobs([...new Set(open.map(({ page }) => blobs.get(page)))], { maxBytes: NOTE_BYTES });
  for (const file of new Set(open.map(({ file }) => file))) read.set(file, await host.readBounded(file));
  for (const pair of pairs) {
    const [now, was] = [read.get(pair.file), texts.get(blobs.get(pair.page))];
    pair.share = isEqual(pair) ? EQUAL : now && was ? shareOf(now, was) : 0;
    best.set(pair.file, Math.max(best.get(pair.file) || 0, pair.share));
  }
  const rankOf = ({ file, page, share }) => (file === page && share === best.get(file) ? OWN : share);
  for (const { file, page } of pairs.filter(({ share }) => share >= MOST).sort((a, b) => rankOf(b) - rankOf(a) || (nameOf(b.file) === nameOf(b.page)) - (nameOf(a.file) === nameOf(a.page)))) {
    if (origins.has(file) || taken.has(page)) continue;
    origins.set(file, page);
    taken.add(page);
  }
  return origins;
}

class PageWays {
  constructor() { this.compared = null; }

  async of(host, { stage, actionOf, held, staged }) {
    const pages = stage.filter(p => !managedPath(p)), here = new Set(pages), byKey = new Map(pages.map(p => [pathKey(p), p])), named = p => (here.has(p) ? p : byKey.get(pathKey(p)) || "");
    const ways = new Map(), left = new Set(), reported = host.renames.ways(), recorded = [...host.heldMoves || []].map(([to, { from, at, guess }]) => ({ to, from, at, guess }));
    const take = ({ from, to, guess = false }) => {
      const [was, now] = [from, to].map(named);
      if (!was || !now || was === now || ways.has(now) || left.has(was) || actionOf(now) === "delete" || actionOf(was) === "create") return;
      ways.set(now, { from: was, guess });
      left.add(was);
    };
    const isOver = ({ to, at }) => { const chain = reported.get(to); return (chain?.steps.at(-1) || chain?.freed)?.at > at; };
    for (const [to, { first }] of reported) take({ from: first, to });
    recorded.filter(move => !move.guess && !isOver(move)).forEach(take);
    const files = pages.filter(p => !ways.has(p) && actionOf(p) !== "delete"), gone = pages.filter(p => !left.has(p) && actionOf(p) !== "create"), isTied = tiedTo([...ways].map(([to, { from }]) => [from, to]), held.keys());
    if (files.length && gone.length && [...files, ...gone].some(isTied)) {
      const found = await this.compare(host, { files, gone, actionOf });
      const renamed = staged.filter(({ from }) => actionOf(from) === "delete");
      [...found.same, ...renamed, ...recorded.filter(({ guess }) => guess), ...found.named].forEach(take);
    }
    return [...ways].map(([to, { from, guess }]) => ({ from, to, guess }));
  }

  async compare(host, { files, gone, actionOf }) {
    const stamps = await Promise.all(files.map(p => host.fs.lstat(host.workFile(p)).then(st => `${st.mtimeMs}:${st.size}`, () => "-"))), key = JSON.stringify([host.lastTips?.head || "", files, gone, stamps]);
    if (this.compared?.key !== key) {
      const origins = await originsOf(host, files, gone), same = [...origins].filter(([file, page]) => file !== page).map(([to, from]) => ({ from, to })), used = new Set(origins.values());
      const fresh = files.filter(p => actionOf(p) === "create" && !origins.has(p)), deleted = gone.filter(p => actionOf(p) === "delete" && !used.has(p));
      const named = fresh.length && deleted.length ? await host._pairByHashOrName(fresh, deleted) : [];
      this.compared = { key, same, named: named.map(([from, to, guess]) => ({ from, to, guess })) };
    }
    return this.compared;
  }
}

function holdTogether(held, ways, { stage, actionOf }) {
  const own = new Map(held), causeOf = tiedTo(ways.map(({ from, to }) => [from, to]), own.keys()), moved = new Set(ways.map(({ to }) => to)), left = new Set(ways.map(({ from }) => from));
  const entryOf = (path, action, ends, ruled) => {
    const cause = causeOf(path), known = ends.map(p => own.get(p)).filter(Boolean), told = known.length ? known : [own.get(cause)];
    return {
      path, action, owners: [...new Set(told.flatMap(({ owners }) => owners || []))], reason: STRONGEST.find(reason => told.some(entry => entry.reason === reason)) || "rules", mixed: false,
      ...(known.length ? { ruled } : { ruled: cause, because: cause }), ...(told.every(({ unjudged }) => unjudged) ? { unjudged: true } : {}),
    };
  };
  for (const { from, to, guess } of ways) {
    if (!causeOf(to)) continue;
    if (actionOf(from) === "delete") held.delete(from);
    const takesName = !own.has(from) && own.has(to) && left.has(to);
    held.set(to, { ...entryOf(to, "move", [from, to], own.has(to) ? to : from), from, ...(takesName ? { because: to } : {}), ...(guess ? { guess: true } : {}) });
  }
  for (const p of stage) if (!held.has(p) && causeOf(p) && !moved.has(p) && !(left.has(p) && actionOf(p) === "delete")) held.set(p, entryOf(p, actionOf(p), [p]));
}

module.exports = { PageWays, holdTogether, originsOf, tiedEntries, tiedTo };
