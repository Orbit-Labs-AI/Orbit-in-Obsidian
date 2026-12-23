"use strict";

const { inStore } = require("../../orbit-collab-core/store-layout");
const { pathKey, rawChanges } = require("./git");

const COMMIT = "\x01\0", FORMAT = "--format=%x01%x00%H", EMPTY = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
const isFile = entry => /^100/.test(entry?.mode || "");
const hasText = entry => isFile(entry) && !EMPTY.has(entry.sha), isPage = path => !path.startsWith(".") && !inStore(path);
const addedIn = changes => changes.entries.filter(e => !e.was && isFile(e.now)).map(e => e.path), byKey = paths => new Map(paths.map(p => [pathKey(p), p]));

function commonEnd(a, b) {
  const x = a.split("/").reverse(), y = b.split("/").reverse(), at = x.findIndex((part, i) => part !== y[i]);
  return at < 0 ? x.length : at;
}

function nearest(path, others) {
  const ends = others.map(other => commonEnd(path, other)), most = Math.max(...ends);
  return (others.length === 1 || most > 0) && ends.filter(end => end === most).length === 1 ? others[ends.indexOf(most)] : "";
}

function inOneSpelling(paths) {
  const names = new Map(), nameOf = path => { const key = pathKey(path); if (path && !names.has(key)) names.set(key, path); return names.get(key) || ""; };
  paths.forEach(nameOf);
  return {
    pages: pages => new Map([...pages].map(([to, from]) => [nameOf(to), nameOf(from)])),
    entries(entries) {
      const joined = new Map();
      for (const { path, was, now } of entries) { const name = nameOf(path), other = joined.get(name); joined.set(name, { path: name, was: other?.was || was, now: other?.now || now }); }
      return [...joined.values()].filter(({ was, now }) => was?.sha !== now?.sha || was?.mode !== now?.mode);
    },
  };
}

function seenMoves(entries, pages) {
  const left = new Set(entries.filter(e => e.was).map(e => e.path)), moves = new Map();
  for (const { path, now } of entries) { const from = pages.get(path); if (now && from !== path && left.has(from) && !moves.has(from)) moves.set(from, path); }
  return moves;
}

function pairEqual(moves, leaving, arriving) {
  const taken = new Set(moves.values()), equal = new Map(), group = sha => { if (!equal.has(sha)) equal.set(sha, { gone: [], fresh: [] }); return equal.get(sha); };
  for (const { path, was } of leaving) if (hasText(was) && !moves.has(path)) group(was.sha).gone.push(path);
  for (const { path, now } of arriving) if (hasText(now) && !taken.has(path)) group(now.sha).fresh.push(path);
  for (const { gone, fresh } of equal.values()) for (const from of fresh.length ? gone : []) {
    const to = nearest(from, fresh);
    if (to && nearest(to, gone) === from) moves.set(from, to);
  }
}

function movesIn(entries, pages) {
  const moves = seenMoves(entries, pages), fresh = entries.filter(e => !e.was), reused = entries.filter(e => e.was && e.now), asked = new Set();
  for (let leaving = entries.filter(e => !e.now); leaving.length;) {
    pairEqual(moves, leaving, fresh);
    pairEqual(moves, leaving, reused);
    const targets = new Set(moves.values());
    leaving = reused.filter(e => targets.has(e.path) && !asked.has(e.path));
    for (const { path } of leaving) asked.add(path);
  }
  return moves;
}

async function followPages(git, revisions, names, { told = null, otherPages = async () => () => false } = {}) {
  const log = await git.text(["log", "--no-show-signature", "--no-merges", "--topo-order", "--reverse", "--no-renames", "--diff-filter=ADM", "--raw", "--no-abbrev", "-z", FORMAT, ...revisions, "--"]);
  const places = new Map(), pages = new Map(), lost = new Map(), taken = new Set();
  for (const [commit, ...fields] of log.split(COMMIT).map(part => part.split("\0").filter(Boolean))) {
    const entries = names.entries(rawChanges(fields.map((field, i) => (i ? field : field.slice(1)))).entries), moves = movesIn(entries, names.pages(told?.pages(commit) || [])), targets = new Set(moves.values());
    const left = entries.filter(({ path, was, now }) => was && (!now || moves.has(path) || targets.has(path))), isOther = left.length ? await otherPages(commit) : null;
    const leaving = left.filter(({ path }) => !isOther(path)).map(({ path, was: { sha } }) => ({ from: path, sha, page: pages.has(path) ? pages.get(path) : places.has(path) ? null : path }));
    for (const { from } of leaving) { pages.delete(from); taken.delete(pathKey(from)); }
    for (const { from, sha, page } of leaving) {
      const to = moves.get(from) || "";
      if (page === null) continue;
      places.set(page, to);
      if (to) pages.set(to, page); else lost.set(pathKey(from), { page, sha });
    }
    for (const { path, was, now } of entries) {
      if (!now || (was && !targets.has(path))) continue;
      const before = targets.has(path) || !hasText(now) ? null : lost.get(pathKey(path));
      if (before?.sha !== now.sha) { taken.add(pathKey(path)); continue; }
      places.set(before.page, path);
      pages.set(path, before.page);
    }
  }
  return { places, taken };
}

async function forksOf(git, base, side) {
  const forks = new Map(), lines = (await git.text(["rev-list", "--parents", "--topo-order", "--reverse", `${base}..${side}`, "--"])).split("\n").filter(Boolean);
  for (const [commit, ...parents] of lines.map(line => line.split(" "))) {
    const from = new Set(parents.flatMap(parent => [...(forks.get(parent) || [parent])]));
    forks.set(commit, from.has(base) ? new Set([base]) : from);
  }
  return forks;
}

function pagesSinceFork(git, base, side, names) {
  const seen = new Map();
  let forks = null;
  return async commit => {
    const from = [...((await (forks ||= forksOf(git, base, side))).get(commit) || [])].sort(), key = from.join(" ");
    if (!from.length || from.includes(base)) return () => false;
    if (!seen.has(key)) seen.set(key, await followPages(git, [base, "--not", ...from], names));
    const { places, taken } = seen.get(key);
    return path => taken.has(pathKey(path)) || (places.has(path) && places.get(path) !== path);
  };
}

async function knownMoves(git, { base, side, changes, told = null }) {
  const fresh = addedIn(changes), added = new Set(fresh), named = byKey(fresh), names = inOneSpelling([...changes.entries.filter(e => e.was).map(e => e.path), ...fresh]);
  const { places, taken } = await followPages(git, [`${base}..${side}`], names, { told, otherPages: pagesSinceFork(git, base, side, names) });
  return new Map(changes.entries.filter(e => isFile(e.was)).flatMap(({ path, now }) => {
    const at = places.get(path), isGone = at !== undefined && at !== path, place = isGone ? named.get(pathKey(at)) || at : at;
    if (!added.has(place) && isGone && isPage(path) && taken.has(pathKey(path))) return [[path, null]];
    const to = added.has(place) ? place : now ? "" : named.get(pathKey(path));
    return to ? [[path, to]] : [];
  }));
}

async function likelyMoves(git, base, side) {
  const fields = await git.fields(["diff", "-z", "-M", "-l7000", "--diff-filter=R", "--name-status", base, side]), moves = new Map();
  for (let i = 0; i + 2 < fields.length; i += 3) moves.set(fields[i + 1], fields[i + 2]);
  return moves;
}

async function movesToMerge(git, { base, ours, theirs, told }) {
  const [mine, other] = [ours, theirs].map(({ changes }) => new Map(changes.entries.filter(e => isFile(e.was) && (!e.now || isFile(e.now))).map(e => [e.path, e.now])));
  const both = [...mine.keys()].filter(p => other.has(p)), left = both.filter(p => !mine.get(p) && !other.get(p) && !inStore(p)), places = new Set();
  if (!both.length) return [];
  const known = await Promise.all([knownMoves(git, { base, ...ours, told }), knownMoves(git, { base, ...theirs })]);
  if (left.some(p => !known.every(moves => moves.has(p)))) {
    const likely = await Promise.all([ours, theirs].map(({ side }) => likelyMoves(git, base, side))), taken = known.map(moves => new Set(moves.values()));
    for (const p of left) {
      const ends = known.map((moves, i) => (moves.has(p) ? moves.get(p) : taken[i].has(likely[i].get(p)) ? "" : likely[i].get(p)));
      if (ends.every(Boolean)) known.forEach((moves, i) => moves.set(p, ends[i]));
    }
  }
  const respelled = [ours, theirs].map(({ changes }) => byKey(addedIn(changes)));
  return both.map(p => {
    const next = known.every(moves => moves.get(p) === null) ? respelled.map(names => names.get(pathKey(p)) || "") : [];
    const [mine, other] = next.some(Boolean) ? next : known.map(moves => (moves.has(p) ? moves.get(p) : ""));
    return { base: p, ours: mine, theirs: other };
  }).filter(({ ours: mine, theirs: other }) => {
    const ends = [mine, other].filter(Boolean), free = [mine, other].some(place => place !== "") && !ends.some(p => places.has(p));
    if (free) ends.forEach(p => places.add(p));
    return free;
  });
}

module.exports = { hasText, isFile, isPage, knownMoves, movesToMerge };
