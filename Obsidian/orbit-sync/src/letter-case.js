"use strict";

const { LAYOUTS, storePath } = require("../../orbit-collab-core/store-layout");
const { lsTreeNames, parseStatus, pathKey } = require("./git");
const { knownMoves } = require("./known-moves");
const { isEvent, nameKey, readRecord } = require("./new-records");

const nfc = name => name.normalize("NFC"), nameOf = path => path.slice(path.lastIndexOf("/") + 1), folderOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const placesOn = path => path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")), keysOn = path => placesOn(path).map(pathKey);

function respelt(path, names) { const keys = keysOn(path); return path.split("/").map((part, i) => names.get(keys[i]) ?? part).join("/"); }

function movesTo(names, paths) { return new Map([...paths].map(path => [path, respelt(path, names)]).filter(([from, to]) => from !== to)); }

function withoutPlace(moves, paths) {
  const stay = [...paths].filter(path => !moves.has(path)), taken = new Set(stay), folders = new Set(stay.map(folderOf).flatMap(placesOn));
  return [...moves].filter(([, to]) => folders.has(to) || placesOn(to).some(place => taken.has(place)) || !taken.add(to)).map(([from]) => from);
}

function diskNames(engine) {
  const folders = new Map(), read = async folder => {
    const found = new Map();
    for (const name of await engine.fs.readdir(engine.workFile(folder)).catch(() => [])) found.set(pathKey(name), found.has(pathKey(name)) ? "" : nfc(name));
    return found;
  };
  return async path => {
    const folder = folderOf(path), name = nameOf(path);
    if (!folders.has(folder)) folders.set(folder, read(folder));
    return (await folders.get(folder)).get(pathKey(name)) === nfc(name);
  };
}

async function treeWith(engine, tree, moves) {
  const entries = await engine.treeEntries(tree, [...moves.keys()]), [made] = await engine.treesOf([[...[...moves.keys()].map(from => [from, null]), ...[...moves].map(([from, to]) => [to, entries.get(from)])]], tree);
  return made;
}

async function newSpelling(engine, respellings, tracked) {
  const isOnDisk = diskNames(engine), places = new Map();
  for (const { from, to } of respellings) {
    const old = from.split("/");
    for (const place of placesOn(to).filter((path, i) => nameOf(path) !== old[i])) if (await isOnDisk(place)) places.set(pathKey(place), place);
  }
  const names = new Map([...places].map(([key, place]) => [key, nameOf(place)])), wanted = movesTo(names, tracked), files = new Set([...wanted.keys()].map(pathKey));
  const stay = wanted.size ? [...withoutPlace(wanted, tracked), ...await engine.keepSpelling(wanted, tracked)] : [], waiting = new Set(stay.flatMap(keysOn).filter(key => names.delete(key)));
  return { moves: waiting.size ? movesTo(names, tracked) : wanted, waits: [...waiting].map(key => places.get(key) + (files.has(key) ? "" : "/")), isWaiting: path => keysOn(path).some(key => waiting.has(key)) };
}

async function isWrittenAbout(engine, pages) {
  const status = await engine.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...LAYOUTS.map(layout => storePath(layout, "events"))]), keys = new Set([...pages].map(nameKey));
  for (const { path } of parseStatus(status)) if (isEvent(path) && !engine.held.has(path)) {
    const record = readRecord(await engine.fs.readFile(engine.workFile(path), "utf8").catch(() => ""));
    if (record && [...record.names].some(name => keys.has(name))) return true;
  }
  return false;
}

async function commitSpelling(engine, repo) {
  const { renames } = engine, { turn } = renames, { head: parent, tracked, lower } = await engine.trackedFiles(repo), folders = engine.foldersOf(tracked);
  renames.spell({ tracked, lower, spellFolders: p => engine.spellFolders(p, folders) });
  const { moves, waits, isWaiting } = await newSpelling(engine, renames.respellings(turn), tracked);
  if (moves.size && await isWrittenAbout(engine, moves.keys())) {
    engine.dirty = true;
    return { names: [], waits };
  }
  let made = null;
  if (moves.size) {
    const staged = await treeWith(engine, parent, moves), index = { parent, treeOf: async () => staged, lend: work => engine.withPrivateIndex(staged.tree, work) };
    made = await engine.commitChecked(repo, index, [], { signing: await engine.signing.mode(), needsSigning: () => false, pages: new Map() });
  }
  renames.tookSpelling({ commit: made?.commit, moves, isWaiting }, turn);
  if (made) {
    await engine.saveRenames();
    await engine.noteMade(repo, parent, made, []);
  }
  return { names: made ? [...moves.values()] : [], waits };
}

async function changesSince(engine, base, side) {
  const changes = await engine.pulledFiles(base, side), [added, deleted, modified] = [changes.added, changes.deleted, changes.modified].map(paths => paths.filter(path => !engine.isOwnFile(path))), found = new Map();
  const fixed = new Set([...changes.added, ...changes.deleted].filter(path => engine.isOwnFile(path)).flatMap(keysOn)), old = new Map(deleted.flatMap(placesOn).map(place => [pathKey(place), place]));
  for (const place of added.flatMap(placesOn)) {
    const key = pathKey(place), was = old.get(key);
    if (was && nameOf(was) !== nameOf(place) && !fixed.has(key)) found.set(key, { was, now: nameOf(place) });
  }
  const there = new Set(found.size ? [...await lsTreeNames(engine.git, side, [...found.values()].map(({ was }) => was))].flatMap(placesOn) : []);
  for (const [key, { was }] of found) if (there.has(was)) found.delete(key);
  return { side, tip: side, changes, added, modified, was: new Map([...found].map(([key, { was }]) => [key, nameOf(was)])), names: new Map([...found].map(([key, { now }]) => [key, now])) };
}

const pathsIn = (engine, tree) => engine.git.fields(["ls-tree", "-r", "-z", "--name-only", tree]);

async function withMoves(engine, tree, movesOf) {
  const paths = await pathsIn(engine, tree), moves = movesOf(paths);
  for (let left = withoutPlace(moves, paths); left.length; left = withoutPlace(moves, paths)) for (const from of left) moves.delete(from);
  return moves.size ? treeWith(engine, tree, moves) : null;
}

const withNames = (engine, tree, names) => withMoves(engine, tree, paths => movesTo(names, paths));

async function sideWith(engine, base, side, names) {
  const { changes } = side, made = names.size ? await withNames(engine, side.side, names) : null;
  if (!made) return { ...side, fork: names, paths: changes.paths };
  const [email, name] = (await engine._authorLine(side.side)).split("\0"), commitAs = env => engine.git.trimmed(["commit-tree", made.tree, "-p", side.side, "-m", "Names at the fork"], { env });
  const commit = await commitAs({ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email }).catch(() => commitAs({})), then = await engine.pulledFiles(base, commit);
  return { ...side, side: commit, fork: names, changes: then, paths: [...changes.paths, ...then.paths] };
}

function newOnBoth(ours, theirs) {
  const names = new Map(theirs.added.flatMap(path => placesOn(respelt(path, theirs.was))).map(place => [pathKey(place), nameOf(place)]));
  return new Map(ours.added.flatMap(path => placesOn(respelt(path, ours.was))).filter(place => names.has(pathKey(place)) && names.get(pathKey(place)) !== nameOf(place)).map(place => [pathKey(place), names.get(pathKey(place))]));
}

async function atFork(engine, base, ours, theirs) {
  const [mine, other] = await Promise.all([ours, theirs].map(side => changesSince(engine, base, side)));
  const sides = await Promise.all([sideWith(engine, base, mine, new Map([...mine.was, ...newOnBoth(mine, other)])), sideWith(engine, base, other, other.was)]), known = [];
  return sides.map((side, i) => ({ ...side, movesOf: () => (known[i] ||= knownMoves(engine.git, { base, ...side, told: i ? null : engine.renames })) }));
}

async function newNames(ours, theirs) {
  const own = async ({ names }, other) => {
    const changed = other.changes.entries.filter(({ path, was, now }) => was && now && names.has(pathKey(path))), left = changed.length ? await other.movesOf() : new Map(), next = new Set(changed.filter(({ path }) => left.has(path)).map(({ path }) => pathKey(path)));
    return [...names].filter(([key]) => !next.has(key));
  };
  return new Map([...await own(ours, theirs), ...await own(theirs, ours)]);
}

async function parentsOf(engine, sides, { merged, names, sign }) {
  const parents = sides.map(({ tip }) => tip);
  if (!names.size && !sides.some(({ fork }) => fork.size)) return { parents, sign };
  const there = new Set(await pathsIn(engine, merged)), at = new Date(engine.clock.now()), changed = sides.map(({ changes }) => new Set(changes.entries.filter(({ was }) => was).map(({ path }) => path)));
  const nameAfter = async (path, i) => {
    const old = respelt(path, sides[i].fork), isMet = old !== path && changed[1 - i].has(old) && !(await sides[i].movesOf()).has(old), next = isMet ? (await sides[1 - i].movesOf()).get(old) : "";
    return next === null ? path : respelt(next || old, names);
  };
  for (const [i, { tip, added, modified, movesOf }] of sides.entries()) {
    const respelled = modified.filter(path => respelt(path, names) !== path), left = respelled.length ? await movesOf() : new Map(), moves = new Map();
    for (const path of [...added, ...respelled.filter(name => left.has(name))]) { const to = await nameAfter(path, i); if (to !== path && there.has(to)) moves.set(path, to); }
    const renamed = moves.size ? await withMoves(engine, tip, () => moves) : null, made = renamed && await engine.commitTree(renamed, { parent: tip }, { hooks: [], sign, at });
    if (made) [parents[i], sign] = [made.commit, made.signed];
  }
  return { parents, sign };
}

module.exports = { atFork, commitSpelling, newNames, parentsOf, respelt, withNames };
