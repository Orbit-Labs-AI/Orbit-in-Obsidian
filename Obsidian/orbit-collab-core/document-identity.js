"use strict";

const { createHash } = require("node:crypto");
const { stableId, hiddenPath } = require("./markdown");
const { documentIdOf } = require("./document-lifecycle");

const READ_BATCH = 32, HASHED_BYTES = 67108864;
const TEXT_FILE = /\.(?:md|canvas|base)$/i;
const FRONT_MATTER = /^---\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;

const nfc = path => path.normalize("NFC");
const isFolder = file => Array.isArray(file?.children);
const plainText = raw => String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const contentId = text => stableId(`orbit-page\0${plainText(text)}`);
const bytesId = bytes => stableId(`orbit-file\0${createHash("sha256").update(new Uint8Array(bytes)).digest("hex")}`);
const folderId = path => stableId(`orbit-folder\0${nfc(path)}`);
const isFolderEntry = ({ path, documentId }) => Boolean(documentId) && documentId === folderId(path);

function identify(raw) {
  const text = plainText(raw), body = text.replace(FRONT_MATTER, "");
  return { mark: contentId(text), own: documentIdOf(text), body: body.trim() ? contentId(body) : "", blank: !text.trim() };
}

async function identifyFile(app, path, { whole = true } = {}) {
  const { adapter } = app.vault;
  if (TEXT_FILE.test(path)) try { return identify(await adapter.read(path)); } catch {}
  try {
    const stat = await adapter.stat(path);
    if (!stat) return { gone: true };
    if (whole && stat.size <= HASHED_BYTES) try { return { mark: bytesId(await adapter.readBinary(path)) }; } catch {}
    return { mark: `size:${stat.size}` };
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

async function identifyAll(app, paths, seen, options) {
  const list = [...new Set(paths.map(nfc))];
  for (let start = 0; start < list.length; start += READ_BATCH) {
    await Promise.all(list.slice(start, start + READ_BATCH).map(async path => { seen.set(path, await identifyFile(app, path, options)); }));
  }
}

async function surveyOf(app, roots) {
  const seen = new Map(), below = new Map();
  for (const root of roots.filter(isFolder)) {
    try { below.set(nfc(root.path), await filesBelow(app, root.path)); } catch (error) { seen.set(nfc(root.path), { error }); }
  }
  const single = roots.filter(root => !isFolder(root)).map(root => root.path);
  await identifyAll(app, single, seen);
  await identifyAll(app, [...below.values()].flat(), seen, { whole: false });
  for (const leaf of app.workspace?.getLeavesOfType?.("markdown") || []) {
    const entry = seen.get(nfc(leaf?.view?.file?.path || "")), typed = entry?.mark && leaf.view.editor?.getValue?.();
    if (typeof typed === "string") (entry.typed ||= []).push(identify(typed).body);
  }
  return { seen, below, files: [...seen.keys()] };
}

function sameFile(before, now) {
  if (!before?.mark || !now?.mark || (before.own || "") !== (now.own || "")) return false;
  return before.mark === now.mark || Boolean(now.body && (before.body === now.body || before.typed?.includes(now.body)));
}

const changedFiles = (before, now) => [...new Set([...before.files, ...now.seen.keys()])].filter(path => !sameFile(before.seen.get(path), now.seen.get(path)));

function markOf({ seen, below }, at) {
  const path = nfc(at), files = below.get(path);
  if (!files) return seen.get(path)?.mark || "";
  const rows = files.map(file => [file.slice(path.length), seen.get(file)?.mark || ""]);
  return rows.every(([, mark]) => mark) ? stableId(`orbit-folder-content\0${JSON.stringify(rows)}`) : "";
}

const markAt = async (app, file) => markOf(await surveyOf(app, [file]), file.path);

module.exports = { contentId, folderId, isFolderEntry, identify, identifyFile, identifyAll, surveyOf, sameFile, changedFiles, markOf, markAt };
