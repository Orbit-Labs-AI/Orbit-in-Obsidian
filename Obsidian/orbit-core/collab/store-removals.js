"use strict";

const { createHash } = require("node:crypto");
const { canonicalPath, inStore, placeOf, temporaryPath } = require("./store-layout");

const KEY = "orbit-store-removals", SCHEMA = 1, KEPT_MS = 90 * 86400000, KEPT_MAX = 5000, STILL_THERE_MS = 60000;
const isRecord = path => inStore(path) && !temporaryPath(path);
const isRewrittenInPlace = path => placeOf(path)?.key === "anchors";
const isNote = note => Array.isArray(note) && Number.isFinite(note[0]) && typeof note[1] === "string";
const markOf = text => createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex").slice(0, 32);

function notesOf(app) {
  let stored = null;
  try { stored = app.loadLocalStorage?.(KEY); } catch {}
  return new Map(Object.entries((stored?.schema === SCHEMA && stored.files) || {}).filter(([, note]) => isNote(note)));
}

function keep(app, notes) {
  try { app.saveLocalStorage?.(KEY, notes.size ? { schema: SCHEMA, files: Object.fromEntries(notes) } : null); } catch {}
}

function drop(app, isOver) {
  const notes = notesOf(app), left = [...notes].filter(([path, [at]]) => !isOver(path, at));
  if (left.length < notes.size) keep(app, new Map(left));
}

function noteRemovals(app, files, now = Date.now()) {
  const fresh = new Map();
  for (const [path, text] of files) if (isRecord(path) && typeof text === "string") fresh.set(canonicalPath(path), [now, markOf(text)]);
  if (!fresh.size) return;
  const earlier = [...notesOf(app)].filter(([path, [at]]) => !fresh.has(path) && Math.abs(now - at) < KEPT_MS);
  keep(app, new Map([...earlier, ...fresh].slice(-KEPT_MAX)));
}

async function removeRecord(app, path, remove = p => app.vault.adapter.remove(p)) {
  if (isRecord(path)) noteRemovals(app, [[path, await app.vault.adapter.read(path).catch(() => null)]]);
  return remove(path);
}

function storeRemovals(app) {
  return {
    noted(paths) {
      const notes = notesOf(app);
      return paths.filter(p => notes.has(canonicalPath(p)));
    },
    explained(texts) {
      const notes = notesOf(app);
      return new Set([...texts].filter(([p, text]) => {
        const note = notes.get(canonicalPath(p));
        return note && (isRewrittenInPlace(p) || note[1] === markOf(text));
      }).map(([p]) => p));
    },
    forget(paths) {
      const gone = new Set(paths.map(canonicalPath));
      drop(app, path => gone.has(path));
    },
    settle(missing, now = Date.now()) {
      const gone = new Set(missing.map(canonicalPath));
      drop(app, (path, at) => !gone.has(path) && Math.abs(now - at) >= STILL_THERE_MS);
    },
  };
}

module.exports = { noteRemovals, removeRecord, storeRemovals };
