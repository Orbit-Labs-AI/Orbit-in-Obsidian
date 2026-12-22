"use strict";

const { createHash } = require("node:crypto");
const { createReadStream, promises: { stat } } = require("node:fs");
const { join } = require("node:path");
const { stableId, hiddenPath } = require("./markdown");
const { bytesId, identify, isSame } = require("./document-identity");

const READ_BATCH = 32, HASHED_BYTES = 67108864, SETTLE_TURNS = 3;
const TEXT_FILE = /\.(?:md|canvas|base)$/i;

const nfc = path => path.normalize("NFC");
const isFolder = file => Array.isArray(file?.children);
const onDisk = (adapter, path) => { const root = adapter.getBasePath?.(); return root ? join(root, ...path.split("/")) : ""; };

async function inBatches(list, work) {
  for (let start = 0; start < list.length; start += READ_BATCH) await Promise.all(list.slice(start, start + READ_BATCH).map(work));
}

async function stampAt({ vault: { adapter } }, path) {
  const file = onDisk(adapter, path), found = (file && await stat(file).catch(() => null)) || await adapter.stat?.(path);
  return found ? [found.ino, found.size, found.mtimeMs ?? found.mtime, found.ctimeMs ?? found.ctime].join(":") : "";
}

async function digestOf({ vault: { adapter } }, path) {
  const file = onDisk(adapter, path), hash = createHash("sha256");
  if (file) for await (const part of createReadStream(file, { highWaterMark: 1048576 })) hash.update(part);
  else hash.update(new Uint8Array(await adapter.readBinary(path)));
  return bytesId(hash.digest("hex"));
}

async function identifyFile(app, path, options) {
  try {
    const stamp = await stampAt(app, path);
    if (TEXT_FILE.test(path)) return { ...identify(await app.vault.adapter.read(path), { ...options, path }), stamp };
    if (!stamp) return { stamp };
    const mark = Number(stamp.split(":")[1]) <= HASHED_BYTES ? await digestOf(app, path).catch(() => "") : "";
    return { mark: mark || `file:${stamp}`, stamp };
  } catch (error) { return { error }; }
}

async function filesBelow(app, folder) {
  const found = new Set(), queue = [folder];
  while (queue.length) {
    const at = queue.pop(), { files, folders } = await app.vault.adapter.list(at);
    for (const file of files) if (!hiddenPath(file)) found.add(nfc(file));
    for (const child of folders) if (!hiddenPath(child) && child !== at) queue.push(child);
  }
  return [...found].sort();
}

function placesOf(app, places) {
  return (link, source) => {
    const path = app.metadataCache?.getFirstLinkpathDest?.(link, source)?.path || "";
    for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
      const place = places.get(path.slice(0, end));
      if (place) return place + path.slice(end);
    }
    return "";
  };
}

async function addFiles(app, survey, paths) {
  await inBatches([...new Set(paths.map(nfc))], async path => { survey.seen.set(path, await identifyFile(app, path, survey.options)); });
}

async function surveyOf(app, roots, scope = {}) {
  const survey = { seen: new Map(), below: new Map(), stamps: new Map(), scope, options: { actor: scope.actor, placeOf: scope.places && placesOf(app, scope.places) } };
  for (const { path } of roots.filter(isFolder)) {
    try {
      survey.stamps.set(nfc(path), await stampAt(app, path));
      survey.below.set(nfc(path), await filesBelow(app, path));
    } catch (error) { survey.seen.set(nfc(path), { error }); }
  }
  await addFiles(app, survey, [...roots.filter(root => !isFolder(root)).map(root => root.path), ...[...survey.below.values()].flat()]);
  for (const leaf of app.workspace?.getLeavesOfType?.("markdown") || []) {
    const path = leaf?.view?.file?.path || "", entry = survey.seen.get(nfc(path)), typed = entry?.mark && leaf.view.editor?.getValue?.();
    if (typeof typed === "string") (entry.typed ||= []).push(identify(typed, { ...survey.options, path }));
  }
  return { ...survey, files: [...survey.seen.keys()] };
}

const filesAt = ({ below }, at) => below.get(nfc(at)) || [nfc(at)];
const changedAmong = (before, now, paths) => [...new Set(paths)].filter(path => !isSame(before.seen.get(path), now.seen.get(path)));
const changedFiles = (before, now) => changedAmong(before, now, [...before.files, ...now.seen.keys()]);

async function isSettled(app, { seen, below }) {
  let settled = true;
  try {
    for (const [folder, files] of below) if (String(await filesBelow(app, folder)) !== String(files)) return false;
    await inBatches([...seen], async ([path, { stamp }]) => { if (await stampAt(app, path) !== stamp) settled = false; });
  } catch { return false; }
  return settled;
}

async function changedSince(app, survey, root) {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
    const now = await surveyOf(app, [root], survey.scope);
    const changed = changedAmong(survey, now, [...filesAt(survey, root.path), ...filesAt(now, root.path)]);
    if (changed.length) return changed;
    if (!await isSettled(app, now)) continue;
    for (const part of ["seen", "below", "stamps"]) for (const [path, value] of now[part]) survey[part].set(path, value);
    return [];
  }
  return [root.path];
}

function joined(survey, at, field, name) {
  const path = nfc(at), files = survey.below.get(path);
  if (!files) return survey.seen.get(path)?.[field] || "";
  const rows = files.map(file => [file.slice(path.length), survey.seen.get(file)?.[field] || ""]);
  return rows.every(([, value]) => value) ? stableId(`${name}\0${JSON.stringify(rows)}`) : "";
}

const markOf = (survey, at) => joined(survey, at, "mark", "orbit-folder-content");

function stampOf(survey, at) {
  const stamp = joined(survey, at, "stamp", "orbit-folder-stamps");
  return stamp && stableId(JSON.stringify([stamp, survey.stamps.get(nfc(at)) || ""]));
}

const markAt = async (app, file) => markOf(await surveyOf(app, [file]), file.path);

module.exports = { identifyFile, filesBelow, surveyOf, addFiles, filesAt, changedFiles, changedSince, markOf, stampOf, markAt };
