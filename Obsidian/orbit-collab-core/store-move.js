"use strict";
const { LEGACY_ROOT, rootOf, markerPath, storePath, placeOf, migratedPath, monthOf, MONTHLY, inLayout } = require("./store-layout");
const { generatedPage, prose } = require("./store-pages");
const { assertPhysicalPath } = require("./markdown");
const fs = require("node:fs");
const nodePath = require("node:path");

const isPage = place => Boolean(place?.key) && (place.key === "readme" || place.key === "tasksBase" || place.rest === "README.md");
const PER_DEVICE = new Set(["accounts", "devices", "anchors"]);
const DERIVED = new Set(["index", "members", "memberFolders"]);
const IGNORED = new Set([".DS_Store", "Thumbs.db"]);
const FOLLOW_LINKS = /\.(?:md|canvas|base)$/i;
const MAX_JSON = 8 * 1048576;

const parentOf = path => path.slice(0, path.lastIndexOf("/"));
const checkPlace = (base, path) => assertPhysicalPath(base, parentOf(path));
const nameOf = path => path.slice(path.lastIndexOf("/") + 1);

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

async function recordTime(adapter, path) {
  const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
  if (stat && stat.size > MAX_JSON) return "";
  try { const value = JSON.parse(await adapter.read(path)); return monthOf(value?.at) ? value.at : ""; } catch { return ""; }
}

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
const retargeted = text => text.split(`file.inFolder("${storePath(1, "tasks")}")`).join(`file.inFolder("${storePath(2, "tasks")}")`);
const written = (path, target, text) => typeof text === "string" && (generatedPage(1, path, text) || generatedPage(2, target, text));
async function pageClash(adapter, path, target, key) {
  const [text, other] = await Promise.all([readText(adapter, path), readText(adapter, target)]);
  if (typeof text !== "string") return "keep";
  if (written(path, target, text) || (typeof other === "string" && prose(key === "tasksBase" ? retargeted(text) : text) === prose(other))) return "remove";
  return written(path, target, other) ? "replace" : "keep";
}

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
  if (file && !Array.isArray(file.children) && typeof app.fileManager?.trashFile === "function") await app.fileManager.trashFile(file);
  else await adapter.remove(path);
}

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
    } catch {}
  }
}

async function retargetBase(adapter, path) {
  try {
    const text = await adapter.read(path), next = retargeted(text);
    if (next !== text) await adapter.write(path, next);
  } catch {}
}

const MARKDOWN_LINK = /\]\((<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g;
const WIKILINK = /\[\[(\.{1,2}\/[^\]|#^\n]+)/g;
const NOT_RELATIVE = /^(?:[a-z][a-z0-9+.-]*:|[/#])/i;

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
function resolveLink(folder, link) {
  const parts = folder ? folder.split("/") : [];
  for (const part of link.split("/")) {
    if (part === "..") { if (!parts.length) return ""; parts.pop(); }
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
function linkFrom(folder, path) {
  const from = folder ? folder.split("/") : [], to = path.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}
async function exists(adapter, path) { try { return Boolean(path) && await adapter.exists(path); } catch { return false; } }
const namesOf = (link, path) => (!path ? [] : link.bare ? [`${path}.md`, path] : [path]);
async function resolves(adapter, folder, link) {
  for (const name of namesOf(link, resolveLink(folder, link.path))) if (await exists(adapter, name)) return true;
  return false;
}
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
function linkText(link, folder, path) {
  const value = linkFrom(folder, link.bare && /\.md$/i.test(path) ? path.slice(0, -".md".length) : path) + (link.folder ? "/" : "");
  if (link.wiki) return value.startsWith("../") ? value : `./${value}`;
  return link.angle ? value : value.replace(/[ ()]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}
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
    } catch {}
  }
  return result;
}

async function plan(app) {
  const adapter = app.vault.adapter, { files } = await walk(adapter, LEGACY_ROOT);
  return { layout: await adapter.exists(markerPath()) ? 2 : 1, files: files.filter(path => !IGNORED.has(nameOf(path))) };
}

async function moveStore(app, { actor, at = new Date().toISOString(), progress = () => {} } = {}) {
  const adapter = app.vault.adapter, result = { moved: 0, removed: 0, kept: [], failed: [], relinked: 0, unresolved: [], marker: false };
  const { files, folders } = await walk(adapter, LEGACY_ROOT);
  const work = files.filter(path => !IGNORED.has(nameOf(path))), moves = [];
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
  Object.assign(result, await relink(app, moves, new Map([...places].map(([path, place]) => [path, place.target]))));
  if (!result.failed.length) {
    await ensureFolder(adapter, rootOf(2));
    await adapter.write(markerPath(), `${JSON.stringify({ schema: 1, layout: 2, from: LEGACY_ROOT, movedBy: actor, movedAt: at }, null, 2)}\n`);
    result.marker = true;
    await removeEmpty(app, folders);
  }
  return result;
}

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
