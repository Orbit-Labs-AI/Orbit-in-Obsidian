"use strict";

const { LAYOUTS, storePath } = require("../../orbit-collab-core/store-layout");
const { lsTreeNames, parseStatus, pathKey } = require("./git");
const { isEvent, nameKey, readRecord } = require("./new-records");

const nfc = name => name.normalize("NFC"), nameOf = path => path.slice(path.lastIndexOf("/") + 1), folderOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const placesOn = path => path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")), keysOn = path => placesOn(path).map(pathKey);

function respelt(path, names) { const keys = keysOn(path); return path.split("/").map((part, i) => names.get(keys[i]) ?? part).join("/"); }

function movesTo(names, paths) { return new Map([...paths].map(path => [path, respelt(path, names)]).filter(([from, to]) => from !== to)); }

function withoutPlace(moves, paths) {
  const taken = new Set([...paths].filter(path => !moves.has(path)));
  return [...moves].filter(([, to]) => taken.has(to) || !taken.add(to)).map(([from]) => from);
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
  const changes = await engine.pulledFiles(base, side), [added, deleted] = [changes.added, changes.deleted].map(paths => paths.filter(path => !engine.isOwnFile(path))), found = new Map();
  const fixed = new Set([...changes.added, ...changes.deleted].filter(path => engine.isOwnFile(path)).flatMap(keysOn)), old = new Map(deleted.flatMap(placesOn).map(place => [pathKey(place), place]));
  for (const place of added.flatMap(placesOn)) {
    const key = pathKey(place), was = old.get(key);
    if (was && nameOf(was) !== nameOf(place) && !fixed.has(key)) found.set(key, { was, now: nameOf(place) });
  }
  const there = new Set(found.size ? [...await lsTreeNames(engine.git, side, [...found.values()].map(({ was }) => was))].flatMap(placesOn) : []);
  for (const [key, { was }] of found) if (there.has(was)) found.delete(key);
  return { side, changes, added, was: new Map([...found].map(([key, { was }]) => [key, nameOf(was)])), names: new Map([...found].map(([key, { now }]) => [key, now])) };
}

async function withNames(engine, tree, names) {
  const paths = await engine.git.fields(["ls-tree", "-r", "-z", "--name-only", tree]), moves = movesTo(names, paths);
  for (const from of withoutPlace(moves, paths)) moves.delete(from);
  return moves.size ? treeWith(engine, tree, moves) : null;
}

async function sideWith(engine, base, side, names) {
  const { changes } = side, made = names.size ? await withNames(engine, side.side, names) : null;
  if (!made) return { ...side, paths: changes.paths };
  const [email, name] = (await engine._authorLine(side.side)).split("\0"), commitAs = env => engine.git.trimmed(["commit-tree", made.tree, "-p", side.side, "-m", "Names at the fork"], { env });
  const commit = await commitAs({ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email }).catch(() => commitAs({})), then = await engine.pulledFiles(base, commit);
  return { ...side, side: commit, changes: then, paths: [...changes.paths, ...then.paths] };
}

function newOnBoth(ours, theirs) {
  const names = new Map(theirs.added.flatMap(path => placesOn(respelt(path, theirs.was))).map(place => [pathKey(place), nameOf(place)]));
  return new Map(ours.added.flatMap(path => placesOn(respelt(path, ours.was))).filter(place => names.has(pathKey(place)) && names.get(pathKey(place)) !== nameOf(place)).map(place => [pathKey(place), names.get(pathKey(place))]));
}

async function atFork(engine, base, ours, theirs) {
  const [mine, other] = await Promise.all([ours, theirs].map(side => changesSince(engine, base, side)));
  return Promise.all([sideWith(engine, base, mine, new Map([...mine.was, ...newOnBoth(mine, other)])), sideWith(engine, base, other, other.was)]);
}

function newNames(ours, theirs, moves) {
  const hasNext = ({ changes }, path) => changes.entries.some(entry => entry.path === path && entry.now);
  const own = (side, other, place) => { const next = new Set(moves.filter(move => move[place] !== "" && hasNext(other, move.base)).map(move => pathKey(move.base))); return [...side.names].filter(([key]) => !next.has(key)); };
  return new Map([...own(ours, theirs, "theirs"), ...own(theirs, ours, "ours")]);
}

module.exports = { atFork, commitSpelling, newNames, respelt, withNames };
