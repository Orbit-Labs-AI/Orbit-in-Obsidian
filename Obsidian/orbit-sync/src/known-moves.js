"use strict";

const { inStore } = require("../../orbit-collab-core/store-layout");
const { pathKey, rawChanges } = require("./git");

const COMMIT = "\x01\0", FORMAT = "--format=%x01%x00%H", STEPS = 6, EMPTY = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
const isFile = entry => /^100/.test(entry?.mode || "");
const isPage = entry => isFile(entry) && !EMPTY.has(entry.sha);

function commonEnd(a, b) {
  const x = a.split("/").reverse(), y = b.split("/").reverse(), at = x.findIndex((part, i) => part !== y[i]);
  return at < 0 ? x.length : at;
}

function nearest(path, others) {
  const ends = others.map(other => commonEnd(path, other)), most = Math.max(...ends);
  return (others.length === 1 || most > 0) && ends.filter(end => end === most).length === 1 ? others[ends.indexOf(most)] : "";
}

function cameFrom(told, to, left, commit = "") {
  const before = p => { const seen = told.get(p); return seen && (!seen.commit || seen.commit === commit) ? seen.from : ""; };
  let from = before(to);
  for (let step = 1; from && !left.has(from) && step < STEPS; step++) from = before(from);
  return left.has(from) ? from : "";
}

function seenMoves(entries, told, commit) {
  const left = new Set(entries.filter(e => e.was).map(e => e.path)), moves = new Map();
  for (const { path: to, was } of entries) {
    const from = was ? "" : cameFrom(told, to, left, commit);
    if (from) moves.set(from, to);
  }
  return moves;
}

function movesIn(entries, told, commit) {
  const moves = seenMoves(entries, told, commit), taken = new Set(moves.values()), equal = new Map();
  for (const { path, was, now } of entries) {
    if ((was && now) || !isPage(was || now) || moves.has(path) || taken.has(path)) continue;
    const { sha } = was || now;
    if (!equal.has(sha)) equal.set(sha, { gone: [], fresh: [] });
    equal.get(sha)[now ? "fresh" : "gone"].push(path);
  }
  for (const { gone, fresh } of equal.values()) for (const from of fresh.length ? gone : []) {
    const to = nearest(from, fresh);
    if (to && nearest(to, gone) === from) moves.set(from, to);
  }
  return moves;
}

async function knownMoves(git, { base, side, changes, told = new Map() }) {
  const fresh = changes.entries.filter(e => !e.was && isFile(e.now)).map(e => e.path), added = new Set(fresh), named = new Map(fresh.map(p => [pathKey(p), p]));
  if (!fresh.length) return new Map();
  const log = await git.text(["log", "--no-show-signature", "--no-merges", "--topo-order", "--reverse", "--no-renames", `--diff-filter=AD${told.size ? "M" : ""}`, "--raw", "--no-abbrev", "-z", FORMAT, `${base}..${side}`, "--"]);
  const places = new Map(), pages = new Map();
  for (const [commit, ...fields] of log.split(COMMIT).map(part => part.split("\0").filter(Boolean))) {
    const { entries } = rawChanges(fields.map((field, i) => (i ? field : field.slice(1)))), moves = movesIn(entries, told, commit);
    for (const { path: from, now } of entries) {
      if (now && !moves.has(from)) continue;
      const page = pages.has(from) ? pages.get(from) : places.has(from) ? null : from, to = moves.get(from) || "";
      if (page === null) continue;
      pages.delete(from);
      places.set(page, to);
      if (to) pages.set(to, page);
    }
  }
  return new Map(changes.entries.filter(e => isFile(e.was)).flatMap(({ path, now }) => {
    const place = places.get(path), to = added.has(place) ? place : now ? "" : named.get(pathKey(path));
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
      const ends = known.map((moves, i) => moves.get(p) || (taken[i].has(likely[i].get(p)) ? "" : likely[i].get(p)));
      if (ends.every(Boolean)) known.forEach((moves, i) => moves.set(p, ends[i]));
    }
  }
  return both.map(p => ({ base: p, ours: known[0].get(p) || "", theirs: known[1].get(p) || "" })).filter(move => {
    const ends = [move.ours, move.theirs].filter(Boolean), free = ends.length > 0 && !ends.some(p => places.has(p));
    if (free) ends.forEach(p => places.add(p));
    return free;
  });
}

module.exports = { cameFrom, knownMoves, movesToMerge };
