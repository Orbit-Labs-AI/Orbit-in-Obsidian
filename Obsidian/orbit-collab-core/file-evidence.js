"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { join } = require("node:path");
const { hiddenPath } = require("./markdown");
const { isUuid } = require("../orbit-core/runtime/ids");
const { hashOf, isAt, nfc } = require("./lifecycle-steps");

const READ_BATCH = 32, PART_BYTES = 1048576, TURNS = 3;
const TEXT_FILE = /\.(?:md|canvas|base)$/i, CANVAS = /\.canvas$/i, MARKDOWN = /\.md$/i, SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const MARKS = /<!-- orbit-(?:container-)?id:[0-9a-f-]+ -->|\^orbit-[0-9a-f-]+(?=[ \t]*$)/gm;
const LINKS = /(!?\[\[)([^\]|#^\n]+)|(\]\([ \t]*)(<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)/g;

const plainText = raw => raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const nameOf = path => path.slice(path.lastIndexOf("/") + 1);
const decoded = url => { try { return decodeURIComponent(url); } catch { return url; } };
const isMissing = ({ code }) => code === "ENOENT" || code === "ENOTDIR";

function documentIdIn(properties) {
  const id = String(properties?.orbit_document_id || "").trim().toLowerCase();
  return isUuid(id) ? id : "";
}

function documentIdOf(s) {
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(s || ""));
  const m = fm && /^orbit_document_id:[ \t]*["']?([0-9a-f-]{36})["']?[ \t]*$/mi.exec(fm[1]);
  return documentIdIn({ orbit_document_id: m?.[1] });
}

function nameIn(target) {
  if (SCHEME.test(target)) return target;
  const [file, ...heading] = decoded(target.replace(/^<|>$/g, "")).split("#");
  return [nameOf(file).replace(MARKDOWN, ""), ...heading].join("#");
}

function wordsOf(raw, path) {
  const text = plainText(raw);
  if (CANVAS.test(path)) {
    try { return JSON.stringify(JSON.parse(text), (key, value) => (["file", "background"].includes(key) && typeof value === "string" ? nameIn(value) : value)); } catch { return text; }
  }
  const linked = text.replace(LINKS, (_, open, wiki, lead, url) => (open ?? lead) + nameIn(wiki ?? url));
  return linked.replace(MARKS, "").split("\n").map(line => line.trimEnd()).filter(Boolean).join("\n");
}

const onDisk = ({ vault: { adapter } }, path) => { const root = adapter.getBasePath?.(); return root ? join(root, ...path.split("/")) : ""; };
const stampIn = ({ ino, size, mtimeMs, ctimeMs }) => [ino, size, mtimeMs, ctimeMs].join(":");

async function infoAt(app, path) {
  const full = onDisk(app, path);
  if (!full) {
    const info = await app.vault.adapter.stat(path);
    return info && { isFolder: info.type === "folder", stamp: [info.size, info.mtime, info.ctime].join(":") };
  }
  try { const info = await fs.promises.stat(full); return { isFolder: info.isDirectory(), stamp: stampIn(info) }; }
  catch (error) { if (isMissing(error)) return null; throw error; }
}

async function hashOfFile(full) {
  const hash = createHash("sha256"), part = Buffer.allocUnsafe(PART_BYTES), file = await fs.promises.open(full, "r");
  try {
    for (;;) {
      const { bytesRead } = await file.read(part, 0, PART_BYTES, null);
      if (!bytesRead) return hash.digest("hex").slice(0, 32);
      hash.update(part.subarray(0, bytesRead));
    }
  } finally { await file.close(); }
}

async function evidenceAt(app, path, stamp) {
  const full = onDisk(app, path), read = async () => Buffer.from(await app.vault.adapter.readBinary(path));
  try {
    if (!TEXT_FILE.test(path)) { const bytes = full ? await hashOfFile(full) : hashOf(await read()); return { bytes, words: bytes, stamp }; }
    const data = full ? await fs.promises.readFile(full) : await read(), raw = data.toString("utf8");
    return { bytes: hashOf(data), words: hashOf(wordsOf(raw, path)), text: hashOf(plainText(raw)), id: documentIdOf(raw), stamp };
  } catch (error) { if (isMissing(error)) return {}; throw error; }
}

async function filesBelow(app, folder, onFolder = () => {}) {
  const found = new Set(), queue = [folder];
  while (queue.length) {
    const at = queue.pop(), { files, folders } = await app.vault.adapter.list(at);
    for (const file of files) if (!hiddenPath(file)) found.add(nfc(file));
    for (const child of folders) if (!hiddenPath(child) && child !== at) { queue.push(child); await onFolder(child); }
  }
  return [...found].sort();
}

async function evidenceOf(app, path) {
  const place = nfc(path), info = await infoAt(app, path), files = new Map();
  if (!info) return null;
  const stamps = new Map([[place, info.stamp]]);
  if (!info.isFolder) {
    const file = await evidenceAt(app, path, info.stamp);
    return { ...file, stamps, files: files.set(place, file) };
  }
  const note = async at => stamps.set(nfc(at), (await infoAt(app, at))?.stamp || ""), found = await filesBelow(app, path, note);
  for (let start = 0; start < found.length; start += READ_BATCH) {
    await Promise.all(found.slice(start, start + READ_BATCH).map(async at => { await note(at); files.set(at, await evidenceAt(app, at, stamps.get(at))); }));
  }
  const digest = name => hashOf(JSON.stringify(found.map(at => [at.slice(place.length), files.get(at)[name]])));
  return { words: digest("words"), bytes: digest("bytes"), stamp: hashOf(JSON.stringify([...stamps].sort())), holds: String(found.length), stamps, files };
}

function isUntouched(app, { stamps }) {
  return [...stamps].every(([path, stamp]) => { try { return stampIn(fs.statSync(onDisk(app, path))) === stamp; } catch { return false; } });
}

async function isUnchanged(app, { stamps }) {
  return (await Promise.all([...stamps].map(async ([path, stamp]) => (await infoAt(app, path))?.stamp === stamp))).every(Boolean);
}

function isTypedIn(app, { files }) {
  let isTyped = false;
  app.workspace?.iterateAllLeaves?.(({ view }) => {
    const known = MARKDOWN.test(view?.file?.path || "") && files.get(nfc(view.file.path)), isOpen = known && (view.dirty === undefined || view.dirty || view.saving);
    const text = isOpen ? view.getViewData?.() ?? view.editor?.getValue?.() : undefined;
    if (typeof text === "string" && hashOf(plainText(text)) !== known.text) isTyped = true;
  });
  return isTyped;
}

function lateWrites(app, path) {
  const { vault } = app, target = vault.getAbstractFileByPath(path), texts = new Map();
  const isInside = file => { for (let at = file; at; at = at.parent) if (at === target) return true; return false; };
  const reference = vault.on("modify", file => { if (isAt(nfc(file.path), nfc(path)) && isInside(file)) texts.set(file.path, fs.readFileSync(onDisk(app, file.path))); });
  return { texts, stop: () => vault.offref(reference) };
}

async function takeInOneTurn(app, { path, to = "" }, isRight, { mayGo, go, putBack }) {
  const isReal = Boolean(onDisk(app, path)), keepsName = !to || nameOf(to) === nameOf(path);
  for (let turn = 0; turn < TURNS; turn += 1) {
    const now = await evidenceOf(app, path);
    if (!now || !isRight(now)) return { now };
    await app.vault.adapter.exists(path);
    if (!isReal && !await isUnchanged(app, now)) continue;
    mayGo(now);
    if ((isReal && !isUntouched(app, now)) || isTypedIn(app, now)) continue;
    const late = isReal && !to ? lateWrites(app, path) : { texts: new Map(), stop() {} };
    try { await go(); } finally { late.stop(); }
    const went = (to && await evidenceOf(app, to)) || now;
    if (!late.texts.size && (!keepsName || went.words === now.words)) return { went };
    await putBack(late.texts);
    return { now: await evidenceOf(app, path) };
  }
  return { now: await evidenceOf(app, path) };
}

module.exports = { documentIdIn, documentIdOf, wordsOf, filesBelow, evidenceOf, takeInOneTurn };
