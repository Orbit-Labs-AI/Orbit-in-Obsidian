"use strict";
// The store move from layout 1 (Agent/collaboration/) to layout 2 (collaboration/), and the tidy pass that later carries
// legacy files written by builds before 0.0.6 into layout 2 (store-layout.js has the places). Orbit Identity runs both:
// the move once, on the tie-breaker's device while Orbit Sync is paused, so the team receives it as one commit; the tidy
// pass on every 0.0.6 device once the vault uses layout 2.
//
// Neither ever overwrites a file or rewrites a record's bytes. Markdown, canvas and Bases files move through Obsidian's
// file manager, so links in notes follow them; other files through the adapter. A name clash with a different file keeps
// both and is reported. Both are idempotent: run again, they continue where they stopped.
const { LEGACY_ROOT, ROOT, MARKER, PLACES, storePath, placeOf, migratedPath, monthOf, MONTHLY } = require("./store-layout");
const { assertPhysicalPath } = require("./markdown");
const fs = require("node:fs");
const nodePath = require("node:path");

// Files every device writes when missing (README pages and the task Bases file): layout 2 has its own, so legacy copies go.
const SEED = new Set(["readme", "tasksBase"]);
// Per-device state: one device writes each file, so the newer copy (by modification time) wins; an older device that
// still writes the legacy folder keeps its marks. Derived files: the layout 2 copy wins, a later scan rewrites it. Either
// moves when layout 2 has no copy yet.
const PER_DEVICE = new Set(["accounts", "devices", "anchors"]);
const DERIVED = new Set(["index", "members", "memberFolders"]);
const IGNORED = new Set([".DS_Store", "Thumbs.db"]);
const FOLLOW_LINKS = /\.(?:md|canvas|base)$/i;
const MAX_JSON = 8 * 1048576;

const parentOf = path => path.slice(0, path.lastIndexOf("/"));
// The folders around a store file must resolve inside the vault; the file's own name may be a dot file (a .gitkeep that
// keeps an empty folder in Git), which the note-path rules would refuse.
const checkPlace = (base, path) => assertPhysicalPath(base, parentOf(path));
const nameOf = path => path.slice(path.lastIndexOf("/") + 1);

// Every file below a folder (adapter listing, so files Obsidian does not index are included), deepest folders listed too.
async function walk(adapter, root) {
  const files = [], folders = [];
  if (!await adapter.exists(root)) return { files, folders };
  const queue = [root];
  while (queue.length) {
    const folder = queue.shift(), listing = await adapter.list(folder);
    folders.push(folder);
    files.push(...listing.files);
    queue.push(...listing.folders);
  }
  return { files: files.sort(), folders: folders.sort((a, b) => b.length - a.length) };
}

// The record time a monthly file is filed by (`at` of an event or observation), "" when it has none.
async function recordTime(adapter, path) {
  const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
  if (stat && stat.size > MAX_JSON) return "";
  try { const value = JSON.parse(await adapter.read(path)); return monthOf(value?.at) ? value.at : ""; } catch { return ""; }
}

// Where a legacy file goes: { target, key } or { problem } when it cannot be filed (a monthly record without a time).
async function targetOf(adapter, path) {
  const place = placeOf(path);
  if (!place || place.layout !== 1) return { problem: "outside" };
  const monthly = MONTHLY.includes(place.key) && /^[^/]+\.json$/.test(place.rest);
  const at = monthly ? await recordTime(adapter, path) : "";
  if (monthly && !at) return { key: place.key, problem: "time" };
  try { return { key: place.key, rest: place.rest, target: migratedPath(path, at) }; }
  catch { return { key: place.key, problem: "time" }; }
}

async function same(adapter, a, b) {
  try {
    if (typeof adapter.readBinary === "function") {
      const [x, y] = await Promise.all([adapter.readBinary(a), adapter.readBinary(b)]);
      return Buffer.from(x).equals(Buffer.from(y));
    }
    return await adapter.read(a) === await adapter.read(b);
  } catch { return false; }
}

// Whether file `a` was modified after file `b` (false when either has no time).
async function newerThan(adapter, a, b) {
  try { const [x, y] = await Promise.all([adapter.stat(a), adapter.stat(b)]); return Number(x?.mtime) > Number(y?.mtime); } catch { return false; }
}

async function ensureFolder(adapter, folder) {
  const parts = folder.split("/");
  for (let index = 1; index <= parts.length; index++) {
    const path = parts.slice(0, index).join("/");
    if (await adapter.exists(path)) continue;
    try { await adapter.mkdir(path); } catch (error) { if (!await adapter.exists(path)) throw error; }
  }
}

// Moves one file; Markdown, canvas and Bases files through the file manager so links follow.
async function moveFile(app, from, to) {
  const adapter = app.vault.adapter, base = adapter.getBasePath?.();
  checkPlace(base, from); checkPlace(base, to);
  await ensureFolder(adapter, parentOf(to));
  const file = FOLLOW_LINKS.test(from) ? app.vault.getAbstractFileByPath(from) : null;
  if (file && !Array.isArray(file.children) && typeof app.fileManager?.renameFile === "function") await app.fileManager.renameFile(file, to);
  else await adapter.rename(from, to);
}

async function removeFile(app, path) {
  const adapter = app.vault.adapter;
  checkPlace(adapter.getBasePath?.(), path);
  const file = app.vault.getAbstractFileByPath(path);
  // Git keeps the history of every removed copy; the vault's trash setting decides where Obsidian puts indexed ones.
  if (file && !Array.isArray(file.children) && typeof app.fileManager?.trashFile === "function") await app.fileManager.trashFile(file);
  else await adapter.remove(path);
}

// Removes legacy folders left empty (deepest first), then Agent/ when nothing is left in it. Ignored system files go. The
// folders are listed again here, because pulls and the tidy pass change them after the caller listed them, and removed
// with Node's rmdir, which refuses a folder that is not empty (so a file that arrived meanwhile is never lost); the
// adapter's own removal refused empty folders when it was not asked to remove recursively.
async function removeEmpty(app, folders) {
  const adapter = app.vault.adapter, base = adapter.getBasePath?.();
  let current = [];
  try { current = (await walk(adapter, LEGACY_ROOT)).folders; } catch { current = []; }
  const all = [...new Set([...folders, ...current])].sort((a, b) => b.length - a.length);
  for (const folder of [...all, ...(await adapter.exists("Agent") ? ["Agent"] : [])]) {
    try {
      if (!await adapter.exists(folder)) continue;
      const listing = await adapter.list(folder);
      if (listing.folders.some(path => !path.split("/").pop().startsWith(".")) || listing.files.some(path => !IGNORED.has(nameOf(path)))) continue;
      for (const path of listing.files) await adapter.remove(path);
      if (base) await fs.promises.rmdir(nodePath.join(base, ...folder.split("/")));
      else await adapter.rmdir(folder, false);
    } catch { /* A folder that is not empty stays. */ }
  }
}

// The task Bases file names its folder in its filter; a moved copy points at layout 2's task folder.
async function retargetBase(adapter, path) {
  try {
    const text = await adapter.read(path), next = text.split(`file.inFolder("${storePath(1, "tasks")}")`).join(`file.inFolder("${storePath(2, "tasks")}")`);
    if (next !== text) await adapter.write(path, next);
  } catch { /* The file keeps its filter; Bases shows no tasks until it is edited. */ }
}

// What the move would do now: files to move, legacy files that could not be filed, and whether layout 2 is in use.
async function plan(app) {
  const adapter = app.vault.adapter, { files } = await walk(adapter, LEGACY_ROOT);
  return { layout: await adapter.exists(MARKER) ? 2 : 1, files: files.filter(path => !IGNORED.has(nameOf(path))) };
}

// The move. `progress({ done, total, path })` reports each file. Returns { moved, removed, kept: [{ path, target,
// reason }], failed: [{ path, reason }], marker } where `marker` says whether store.json was written: only when every
// legacy file found a place (clashes kept both and count as placed). A file that cannot be filed (a monthly record
// without a valid time) stops the move before anything moves; a failure while moving leaves the rest for a second run.
async function moveStore(app, { actor, at = new Date().toISOString(), progress = () => {} } = {}) {
  const adapter = app.vault.adapter, result = { moved: 0, removed: 0, kept: [], failed: [], marker: false };
  const { files, folders } = await walk(adapter, LEGACY_ROOT);
  const work = files.filter(path => !IGNORED.has(nameOf(path)));
  // Every file must have a place before the first one moves, so a record without a time never leaves a half move.
  const places = new Map();
  for (const path of work) {
    if (path === storePath(1, "readme")) continue;
    const place = await targetOf(adapter, path);
    if (!place.problem) { try { checkPlace(adapter.getBasePath?.(), path); checkPlace(adapter.getBasePath?.(), place.target); } catch (error) { place.problem = error.message; } }
    if (place.problem) result.failed.push({ path, reason: place.problem }); else places.set(path, place);
  }
  if (result.failed.length) return result;
  let done = 0;
  for (const path of work) {
    progress({ done, total: work.length, path });
    done++;
    try {
      // The legacy store's own README links layout 1 folders; layout 2 writes its own page.
      if (path === storePath(1, "readme")) { await removeFile(app, path); result.removed++; continue; }
      const place = places.get(path);
      if (await adapter.exists(place.target)) {
        if (await same(adapter, path, place.target)) { await removeFile(app, path); result.removed++; }
        else result.kept.push({ path, target: place.target, reason: "clash" });
        continue;
      }
      await moveFile(app, path, place.target);
      if (place.key === "tasksBase") await retargetBase(adapter, place.target);
      result.moved++;
    } catch (error) { result.failed.push({ path, reason: error?.message || String(error) }); }
  }
  progress({ done, total: work.length, path: "" });
  if (!result.failed.length) {
    await ensureFolder(adapter, ROOT);
    await adapter.write(MARKER, `${JSON.stringify({ schema: 1, layout: 2, from: LEGACY_ROOT, movedBy: actor, movedAt: at }, null, 2)}\n`);
    result.marker = true;
    await removeEmpty(app, folders);
  }
  return result;
}

// The tidy pass in layout 2 (see the file comment). Returns { moved, removed, kept: [{ path, target, reason }] }; a kept
// file is an immutable record whose layout 2 copy differs, or one that cannot be filed.
async function tidyLegacy(app) {
  const adapter = app.vault.adapter, result = { moved: 0, removed: 0, kept: [] };
  if (!await adapter.exists(MARKER)) return result;
  const { files, folders } = await walk(adapter, LEGACY_ROOT);
  for (const path of files) {
    if (IGNORED.has(nameOf(path))) continue;
    try {
      const place = placeOf(path), key = place?.key || "";
      if (SEED.has(key) || (key && PLACES[key] && nameOf(path) === "README.md" && !place.rest.includes("/"))) { await removeFile(app, path); result.removed++; continue; }
      const found = await targetOf(adapter, path);
      if (found.problem) { result.kept.push({ path, target: "", reason: found.problem }); continue; }
      if (await adapter.exists(found.target)) {
        if (await same(adapter, path, found.target) || DERIVED.has(key) || (PER_DEVICE.has(key) && !await newerThan(adapter, path, found.target))) { await removeFile(app, path); result.removed++; }
        else if (PER_DEVICE.has(key)) { await removeFile(app, found.target); await moveFile(app, path, found.target); result.moved++; }
        else result.kept.push({ path, target: found.target, reason: "clash" });
        continue;
      }
      await moveFile(app, path, found.target);
      if (found.key === "tasksBase") await retargetBase(adapter, found.target);
      result.moved++;
    } catch (error) { result.kept.push({ path, target: "", reason: error?.message || String(error) }); }
  }
  await removeEmpty(app, folders);
  return result;
}

module.exports = { moveStore, tidyLegacy, plan, walk };
