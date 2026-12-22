"use strict";

const { placeOf, inStore, temporaryPath, canonicalPath, markerPath, migratedPath } = require("../../orbit-collab-core/store-layout");
const { blobOid, lfBytes } = require("./git");
const { packedIds } = require("../../orbit-core/collab/packed-ids");

const MASS_DELETE = 100, STORE_DELETE = 20, STORE_BLOB_BYTES = 16 * 1048576;
const NEVER_LOOSE = new Set(["events", "packs", "historyPacks", "scope", "team", "members", "memberFolders"]);
const REMOVABLE = new Set(["flags", "purged", "conflicts", "history"]);
const EXPIRING = new Set(["anchors", "index", "diagnostics", "explorer", "staging", "notices", "noticeAddresses"]);
const PACKED_IN = new Map([["events", "packs"], ["history", "historyPacks"]]), PACKS = new Set(PACKED_IN.values());
const place = p => placeOf(p)?.key;
const nameOf = p => p.slice(p.lastIndexOf("/") + 1);
const parentOf = p => p.slice(0, p.lastIndexOf("/"));
const manyRecords = records => records.filter(p => !EXPIRING.has(place(p))).length > STORE_DELETE;
const indexOf = body => body.replace(/\.json$/, ".index.json");

function removalOf(p, source, length) {
  if (typeof source !== "string" || !["conflicts", "purged", "flags"].includes(place(p))) return null;
  try {
    const rec = JSON.parse(source);
    if (rec?.schema !== 1 || !rec.id || nameOf(p) !== `${rec.id}.json`) return null;
  } catch { return null; }
  const raw = Buffer.from(source);
  return new Set([blobOid(raw, length), blobOid(lfBytes(raw), length)]);
}

function protectedRecord(p) {
  const entry = placeOf(p);
  return NEVER_LOOSE.has(entry?.key) || canonicalPath(p) === canonicalPath(markerPath())
    || (entry?.layout === 2 && entry.rest.startsWith("team/"));
}

function recordFolder(p) {
  const entry = placeOf(p);
  return entry?.key && entry.rest && !EXPIRING.has(entry.key) ? canonicalPath(parentOf(p)) : "";
}

function doubtful(deleted, tracked) {
  const pages = [], records = [];
  for (const p of deleted) if (!temporaryPath(p)) (inStore(p) ? records : pages).push(p);
  const held = pages.length > MASS_DELETE ? pages : [];
  if (manyRecords(records)) return [...held, ...records];
  const gone = new Set(records), whole = new Set(records.filter(p => !protectedRecord(p)).map(recordFolder).filter(Boolean));
  if (whole.size) for (const p of tracked) {
    if (!gone.has(p) && inStore(p)) whole.delete(canonicalPath(parentOf(p)));
    if (!whole.size) break;
  }
  return [...held, ...records.filter(p => protectedRecord(p) || whole.has(recordFolder(p)))];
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

async function lostFiles(engine, { deleted, written, tracked }) {
  const doubted = doubtful(deleted, tracked), gone = new Set(deleted), was = await engine.headBlobs(doubted), now = new Map([...written].filter(([p]) => !tracked.has(p)));
  const added = new Set(now.values());
  let records = doubted.filter(p => inStore(p) && !engine.removedRecords?.get(p)?.has(was.get(p)));
  let lost = doubted.filter(p => !inStore(p) && !added.has(was.get(p)));
  if (!records.length) return lost;
  if (!manyRecords(records)) {
    const folders = new Set(records.filter(p => REMOVABLE.has(place(p))).map(parentOf));
    for (const dir of folders) {
      const present = await engine.fs.lstat(engine.workFile(dir)).then(st => st.isDirectory(), () => false);
      if (!present) folders.delete(dir);
    }
    records = records.filter(p => !folders.has(parentOf(p)));
    if (!records.length) return lost;
  }
  const names = new Set(records.map(nameOf)), staying = [...tracked].filter(p => !gone.has(p));
  const twins = staying.filter(p => names.has(nameOf(p)) && inStore(p) && !written.has(p));
  lost = lost.concat(records.filter(missingRecords(was, now, await engine.headBlobs(twins))));
  lost = await afterRestores(engine, lost, staying, written);
  const packs = packBodies([...staying, ...written.keys()]), isFresh = p => written.has(p) || written.has(indexOf(p));
  const compacting = new Set(packs.filter(p => now.has(p)).map(place));
  for (const bodies of [packs.filter(isFresh), packs.filter(p => !isFresh(p))]) {
    if (!lost.some(p => PACKED_IN.has(place(p)))) break;
    const ids = await recordsIn(engine, bodies, written);
    lost = lost.filter(p => !PACKED_IN.has(place(p)) || !ids.has(nameOf(p).replace(/\.json$/, "")));
  }
  return compacting.has("historyPacks") ? lost.filter(p => place(p) !== "history") : lost;
}

module.exports = { MASS_DELETE, STORE_DELETE, doubtful, lostFiles, removalOf };
