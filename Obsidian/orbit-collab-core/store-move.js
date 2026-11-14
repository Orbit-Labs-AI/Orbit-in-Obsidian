"use strict";
// The store move from layout 1 (Agent/collaboration/) to layout 2 (collaboration/), and the tidy pass that later carries
// legacy files written by builds before 0.0.6 into layout 2 (store-layout.js has the places). Orbit Identity runs both:
// the move once, on the tie-breaker's device while Orbit Sync is paused, so the team receives it as one commit; the tidy
// pass on every 0.0.6 device once the vault uses layout 2.
//
// Neither ever overwrites a file or rewrites a record's bytes; only a page that the store wrote itself gives way to one
// that someone changed (isPage). Markdown, canvas and Bases files move through Obsidian's file manager, so links in notes
// follow them; other files through the adapter. A name clash with a different file keeps both and is reported. Afterwards
// the relative links of the moved notes that no longer resolve point where their targets went (relink). Both are
// idempotent: run again, they continue where they stopped.
const { LEGACY_ROOT, rootOf, markerPath, storePath, placeOf, migratedPath, monthOf, MONTHLY, inLayout } = require("./store-layout");
const { generatedPage, prose } = require("./store-pages");
const { assertPhysicalPath } = require("./markdown");
const fs = require("node:fs");
const nodePath = require("node:path");

// The store's own pages (store-pages.js): the README pages of its root and of its places, and the task Bases file. Every
// device writes them where they are missing, so a copy the store wrote goes once layout 2 has its own. A page that someone
// wrote or changed survives: it moves into its layout 2 place, where a page the store wrote gives way to it, or stays
// beside a different page there and is reported.
const isPage = place => Boolean(place?.key) && (place.key === "readme" || place.key === "tasksBase" || place.rest === "README.md");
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

async function readText(adapter, path) { try { return await adapter.read(path); } catch { return null; } }
// The task Bases file names its folder in its filter; a moved copy points at layout 2's task folder.
const retargeted = text => text.split(`file.inFolder("${storePath(1, "tasks")}")`).join(`file.inFolder("${storePath(2, "tasks")}")`);
// Whether a page is one the store wrote: what either layout writes at its place (a moved copy keeps layout 1's text).
const written = (path, target, text) => typeof text === "string" && (generatedPage(1, path, text) || generatedPage(2, target, text));
// What becomes of a legacy page whose layout 2 place is taken: "remove" when the store wrote it or the page there says the
// same (the task Bases file once repointed), "replace" when the page there is one the store wrote, else "keep" both.
async function pageClash(adapter, path, target, key) {
  const [text, other] = await Promise.all([readText(adapter, path), readText(adapter, target)]);
  if (typeof text !== "string") return "keep";
  if (written(path, target, text) || (typeof other === "string" && prose(key === "tasksBase" ? retargeted(text) : text) === prose(other))) return "remove";
  return written(path, target, other) ? "replace" : "keep";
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

async function retargetBase(adapter, path) {
  try {
    const text = await adapter.read(path), next = retargeted(text);
    if (next !== text) await adapter.write(path, next);
  } catch { /* The file keeps its filter; Bases shows no tasks until it is edited. */ }
}

// ---- Links of moved notes ----
// Obsidian rewrites the links to a note it moves and most links in it, but not a link whose target went first (a copy the
// move removed) or moved through the adapter (records), nor always in a long batch. Relative link destinations: Markdown
// links and embeds, bare or in <angle brackets>, and wikilinks whose path starts with ./ or ../.
const MARKDOWN_LINK = /\]\((<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g;
const WIKILINK = /\[\[(\.{1,2}\/[^\]|#^\n]+)/g;
const NOT_RELATIVE = /^(?:[a-z][a-z0-9+.-]*:|[/#])/i;

// The relative links of a note outside code: { at, length, written } locate the path as written (an anchor after it
// stays), `path` is decoded and without a trailing slash (`folder`), `bare` when it has no extension (Obsidian adds .md).
function linksOf(text) {
  const masked = text.replace(/(`+)[\s\S]*?\1/g, code => code.replace(/[^\n]/g, " ")), links = [];
  const add = (at, written, wiki, angle) => {
    const folder = written.endsWith("/"), raw = folder ? written.slice(0, -1) : written;
    let path = raw;
    if (!wiki) { try { path = raw.split("/").map(decodeURIComponent).join("/"); } catch { path = raw; } }
    if (path) links.push({ at, length: written.length, written, path, folder, wiki, angle, bare: !folder && !/\.[^/.]+$/.test(path) });
  };
  for (const match of masked.matchAll(MARKDOWN_LINK)) {
    const angle = match[1].startsWith("<"), destination = angle ? match[1].slice(1, -1) : match[1];
    if (destination && !NOT_RELATIVE.test(destination)) add(match.index + 2 + (angle ? 1 : 0), destination.split("#")[0], false, angle);
  }
  for (const match of masked.matchAll(WIKILINK)) add(match.index + 2, match[1].trimEnd(), true, false);
  return links;
}
// The vault path a relative link names from a folder ("" when it climbs out of the vault).
function resolveLink(folder, link) {
  const parts = folder ? folder.split("/") : [];
  for (const part of link.split("/")) {
    if (part === "..") { if (!parts.length) return ""; parts.pop(); }
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
// The relative link from a folder to a vault path.
function linkFrom(folder, path) {
  const from = folder ? folder.split("/") : [], to = path.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}
async function exists(adapter, path) { try { return Boolean(path) && await adapter.exists(path); } catch { return false; } }
// The vault paths a link may name at a resolved path: Obsidian also finds a note by a link without its .md extension.
const namesOf = (link, path) => (!path ? [] : link.bare ? [`${path}.md`, path] : [path]);
async function resolves(adapter, folder, link) {
  for (const name of namesOf(link, resolveLink(folder, link.path))) if (await exists(adapter, name)) return true;
  return false;
}
// Where the target of a moved note's link is now: the link read from the note's new folder (Obsidian points links at
// legacy paths that later moved through the adapter) and from its old one, followed through this run's moves (`planned`,
// legacy path → layout 2 place) or into layout 2; "" when it is nowhere.
async function whereNow(adapter, link, from, to, planned) {
  const now = resolveLink(parentOf(to), link.path), before = resolveLink(parentOf(from), link.path);
  for (const path of [now, before]) {
    for (const name of namesOf(link, path)) {
      if (planned.has(name)) return planned.get(name);
      if (inLayout(name, 1)) {
        let next = "";
        try { next = migratedPath(name); } catch { next = ""; }
        if (await exists(adapter, next)) return next;
      } else if (path === before && await exists(adapter, name)) return name;
    }
  }
  return "";
}
// A link to `path` from a folder, written the way the link it replaces was.
function linkText(link, folder, path) {
  const value = linkFrom(folder, link.bare && /\.md$/i.test(path) ? path.slice(0, -".md".length) : path) + (link.folder ? "/" : "");
  if (link.wiki) return value.startsWith("../") ? value : `./${value}`;
  return link.angle ? value : value.replace(/[ ()]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}
// Writes a note's relinked text, unless the note changed since it was read.
async function writeNote(app, path, text, next) {
  const file = app.vault.getAbstractFileByPath(path);
  if (file && !Array.isArray(file.children) && typeof app.vault.process === "function") {
    let changed = false;
    await app.vault.process(file, current => {
      if (current !== text) return current;
      changed = true;
      return next;
    });
    return changed;
  }
  if (await app.vault.adapter.read(path) !== text) return false;
  await app.vault.adapter.write(path, next);
  return true;
}
// Points the relative links of moved notes (`moves`: [{ from, to }]) that no longer resolve where their targets went. A
// link that resolves nowhere stays as written and is listed. Returns { relinked, unresolved: [{ path, link }] }.
async function relink(app, moves, planned) {
  const adapter = app.vault.adapter, result = { relinked: 0, unresolved: [] };
  for (const { from, to } of moves) {
    try {
      const text = await adapter.read(to), folder = parentOf(to), edits = [];
      for (const link of linksOf(text)) {
        if (await resolves(adapter, folder, link)) continue;
        const target = await whereNow(adapter, link, from, to, planned), value = target ? linkText(link, folder, target) : "";
        if (!target) result.unresolved.push({ path: to, link: link.written });
        else if (value !== link.written) edits.push({ ...link, value });
      }
      if (!edits.length) continue;
      const next = edits.sort((a, b) => b.at - a.at).reduce((current, edit) => current.slice(0, edit.at) + edit.value + current.slice(edit.at + edit.length), text);
      if (await writeNote(app, to, text, next)) result.relinked += edits.length;
    } catch { /* The note keeps its links. */ }
  }
  return result;
}

// What the move would do now: files to move, legacy files that could not be filed, and whether layout 2 is in use.
async function plan(app) {
  const adapter = app.vault.adapter, { files } = await walk(adapter, LEGACY_ROOT);
  return { layout: await adapter.exists(markerPath()) ? 2 : 1, files: files.filter(path => !IGNORED.has(nameOf(path))) };
}

// The move. `progress({ done, total, path })` reports each file. Returns { moved, removed, kept: [{ path, target,
// reason }], failed: [{ path, reason }], relinked, unresolved: [{ path, link }], marker } where `relinked` counts the
// links of moved notes that now point where their targets went, `unresolved` lists those that resolve nowhere, and
// `marker` says whether store.json was written: only when every legacy file found a place (clashes kept both and count
// as placed). A file that cannot be filed (a monthly record without a valid time) stops the move before anything moves;
// a failure while moving leaves the rest for a second run.
async function moveStore(app, { actor, at = new Date().toISOString(), progress = () => {} } = {}) {
  const adapter = app.vault.adapter, result = { moved: 0, removed: 0, kept: [], failed: [], relinked: 0, unresolved: [], marker: false };
  const { files, folders } = await walk(adapter, LEGACY_ROOT);
  const work = files.filter(path => !IGNORED.has(nameOf(path))), moves = [];
  // Every file must have a place before the first one moves, so a record without a time never leaves a half move.
  const places = new Map();
  for (const path of work) {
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
      const place = places.get(path), page = isPage(placeOf(path));
      // The root README that the store wrote links layout 1 folders, and layout 2 writes its own page; untouched legacy
      // tasks.base (retired in 0.1.0-dev.8) is also removed; one that someone wrote moves like the other pages.
      if ((path === storePath(1, "readme") || place.key === "tasksBase") && written(path, place.target, await readText(adapter, path))) { await removeFile(app, path); result.removed++; continue; }
      if (await adapter.exists(place.target)) {
        const outcome = await same(adapter, path, place.target) ? "remove" : page ? await pageClash(adapter, path, place.target, place.key) : "keep";
        if (outcome === "remove") { await removeFile(app, path); result.removed++; continue; }
        if (outcome === "keep") { result.kept.push({ path, target: place.target, reason: "clash" }); continue; }
        await removeFile(app, place.target);
      }
      await moveFile(app, path, place.target);
      if (place.key === "tasksBase") await retargetBase(adapter, place.target);
      if (/\.md$/i.test(path)) moves.push({ from: path, to: place.target });
      result.moved++;
    } catch (error) { result.failed.push({ path, reason: error?.message || String(error) }); }
  }
  progress({ done, total: work.length, path: "" });
  // Before the marker, so every build that switches finds the moved notes' links in place.
  Object.assign(result, await relink(app, moves, new Map([...places].map(([path, place]) => [path, place.target]))));
  if (!result.failed.length) {
    await ensureFolder(adapter, rootOf(2));
    await adapter.write(markerPath(), `${JSON.stringify({ schema: 1, layout: 2, from: LEGACY_ROOT, movedBy: actor, movedAt: at }, null, 2)}\n`);
    result.marker = true;
    await removeEmpty(app, folders);
  }
  return result;
}

// The tidy pass in layout 2 (see the file comment). Returns { moved, removed, kept: [{ path, target, reason }], relinked,
// unresolved: [{ path, link }] } as the move does; a kept file is a record or a changed page whose layout 2 copy differs,
// or one that cannot be filed.
async function tidyLegacy(app) {
  const adapter = app.vault.adapter, result = { moved: 0, removed: 0, kept: [], relinked: 0, unresolved: [] };
  if (!await adapter.exists(markerPath())) return result;
  const { files, folders } = await walk(adapter, LEGACY_ROOT), moves = [], planned = new Map();
  for (const path of files) {
    if (IGNORED.has(nameOf(path))) continue;
    try {
      const place = placeOf(path), key = place?.key || "", page = isPage(place);
      const found = await targetOf(adapter, path);
      if (found.problem) { result.kept.push({ path, target: "", reason: found.problem }); continue; }
      planned.set(path, found.target);
      if (page && written(path, found.target, await readText(adapter, path))) { await removeFile(app, path); result.removed++; continue; }
      if (await adapter.exists(found.target)) {
        // Pages are compared by what they say; of per-device state the newer copy stays, of derived files layout 2's.
        const outcome = await same(adapter, path, found.target) ? "remove" : page ? await pageClash(adapter, path, found.target, key)
          : DERIVED.has(key) || (PER_DEVICE.has(key) && !await newerThan(adapter, path, found.target)) ? "remove" : PER_DEVICE.has(key) ? "replace" : "keep";
        if (outcome === "remove") { await removeFile(app, path); result.removed++; continue; }
        if (outcome === "keep") { result.kept.push({ path, target: found.target, reason: "clash" }); continue; }
        await removeFile(app, found.target);
      }
      await moveFile(app, path, found.target);
      if (found.key === "tasksBase") await retargetBase(adapter, found.target);
      if (/\.md$/i.test(path)) moves.push({ from: path, to: found.target });
      result.moved++;
    } catch (error) { result.kept.push({ path, target: "", reason: error?.message || String(error) }); }
  }
  Object.assign(result, await relink(app, moves, planned));
  await removeEmpty(app, folders);
  return result;
}

module.exports = { moveStore, tidyLegacy, plan, walk };
