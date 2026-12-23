"use strict";

const { placeOf, inStore, temporaryPath, canonicalPath, migratedPath } = require("../../orbit-collab-core/store-layout");
const { packedIds } = require("../../orbit-core/collab/packed-ids");

const MASS_DELETE = 100, STORE_BLOB_BYTES = 16 * 1048576;
const PACKED_IN = new Map([["events", "packs"], ["history", "historyPacks"]]), PACKS = new Set(PACKED_IN.values());
const place = p => placeOf(p)?.key;
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const isPage = p => !/\.jsonl?$/i.test(p), isRecord = p => inStore(p) && !isPage(p);
const indexOf = body => body.replace(/\.json$/, ".index.json");

function doubtful(deleted) {
  const pages = [], records = [];
  for (const p of deleted) if (!temporaryPath(p)) (inStore(p) ? records : pages).push(p);
  return pages.length > MASS_DELETE ? [...pages, ...records] : records;
}

async function removedByOrbit(engine, records, was) {
  const { removals } = engine.hooks, noted = removals?.noted(records) || [];
  if (!noted.length) return new Set();
  const blobs = await engine.catBlobs(noted.map(p => was.get(p)).filter(Boolean), { maxBytes: STORE_BLOB_BYTES });
  return removals.explained(new Map(noted.map(p => [p, blobs.get(was.get(p))?.toString("utf8")]).filter(([, text]) => text !== undefined)));
}

function packBodies(paths) {
  const all = new Set(paths.filter(p => p.includes("/packs/") && PACKS.has(place(p))));
  return [...all].filter(p => !p.endsWith(".index.json") && all.has(indexOf(p)));
}

async function recordsIn(engine, bodies, written) {
  const pairs = bodies.flatMap(p => [p, indexOf(p)]), shas = new Map([...await engine.headBlobs(pairs.filter(p => !written.has(p))), ...written]);
  const known = (engine.packedCache ||= new Map()), keyOf = p => [p, indexOf(p)].map(file => shas.get(file) || "").join(" ");
  const blobs = await engine.catBlobs(bodies.filter(p => !known.has(keyOf(p))).flatMap(p => keyOf(p).split(" ")).filter(Boolean), { maxBytes: STORE_BLOB_BYTES });
  const read = p => blobs.get(shas.get(p))?.toString("utf8") ?? "";
  return new Set(bodies.flatMap(file => {
    const key = keyOf(file), ids = known.get(key) || packedIds({ file, index: read(indexOf(file)), body: read(file) });
    known.set(key, ids);
    return ids;
  }));
}

async function afterRestores(engine, lost, staying, written) {
  const missing = new Set();
  for (const p of lost) {
    const key = place(p);
    if (key === "purged" || key === "flags") missing.add(canonicalPath(p));
  }
  if (!missing.size) return lost;
  const { restoredRecords } = require("../../orbit-collab-core/lifecycle-records");
  const operation = p => p.endsWith(".json") && p.includes("/lifecycle/") && place(p) === "lifecycle";
  const explained = new Set();
  const check = (p, source) => {
    let paths;
    try { paths = restoredRecords(p, source); } catch { return; }
    for (const key of paths.map(canonicalPath)) if (missing.has(key)) explained.add(key);
  };
  const operations = [...[...written].filter(([p]) => operation(p)), ...staying.filter(p => !written.has(p) && operation(p)).map(p => [p, `HEAD:${p}`])];
  for (let i = 0; i < operations.length && explained.size < missing.size; i += 32) {
    const batch = operations.slice(i, i + 32), blobs = await engine.catBlobs(batch.map(([, spec]) => spec), { maxBytes: STORE_BLOB_BYTES });
    for (const [p, spec] of batch) check(p, blobs.get(spec)?.toString("utf8"));
  }
  return lost.filter(p => !explained.has(canonicalPath(p)));
}

function sameRecord(from, to) {
  if (canonicalPath(from) === canonicalPath(to)) return true;
  const target = placeOf(to);
  if (isPage(from) && isPage(to) && target?.key && target.key === place(from)) return true;
  if (target?.layout !== 2 || placeOf(from)?.layout !== 1) return false;
  const month = target.rest.split("/")[0];
  try { return canonicalPath(migratedPath(from, month)) === canonicalPath(to); } catch { return false; }
}

function missingRecords(was, ...replacements) {
  const paths = new Map();
  for (const files of replacements) for (const [p, sha] of files) {
    if (!inStore(p)) continue;
    if (!paths.has(sha)) paths.set(sha, []);
    paths.get(sha).push(p);
  }
  return p => !paths.get(was.get(p))?.some(to => sameRecord(p, to));
}

function movedPages({ half, moves }, was, added) {
  const isTaskPage = p => place(p) === "tasks";
  return p => half.has(p) || (moves.has(p) ? !isTaskPage(p) || isTaskPage(moves.get(p)) : !isTaskPage(p) && added.has(was.get(p)));
}

async function lostFiles(engine, { deleted, half, moves, written, tracked }) {
  const doubted = doubtful(deleted), gone = new Set(deleted), was = await engine.headBlobs(doubted), now = new Map([...written].filter(([p]) => !tracked.has(p)));
  const added = new Set(now.values()), stored = doubted.filter(inStore), own = await removedByOrbit(engine, stored, was);
  const records = stored.filter(p => !own.has(p)), isMoved = movedPages({ half, moves }, was, added);
  let lost = doubted.filter(p => !inStore(p) && !isMoved(p));
  if (!records.length) return lost;
  const names = new Set(records.map(nameOf)), staying = [...tracked].filter(p => !gone.has(p));
  const twins = staying.filter(p => names.has(nameOf(p)) && inStore(p) && !written.has(p));
  lost = lost.concat(records.filter(missingRecords(was, now, await engine.headBlobs(twins))));
  lost = await afterRestores(engine, lost, staying, written);
  const packs = packBodies([...staying, ...written.keys()]), isFresh = p => written.has(p) || written.has(indexOf(p));
  for (const bodies of [packs.filter(isFresh), packs.filter(p => !isFresh(p))]) {
    if (!lost.some(p => PACKED_IN.has(place(p)))) break;
    const ids = await recordsIn(engine, bodies, written);
    lost = lost.filter(p => !PACKED_IN.has(place(p)) || !ids.has(nameOf(p).replace(/\.json$/, "")));
  }
  return lost.some(isRecord) ? lost : lost.filter(p => !isMoved(p));
}

module.exports = { MASS_DELETE, doubtful, isRecord, lostFiles };
