"use strict";

const { catBlobs, lf } = require("./git");
const { extension } = require("./merge");
const { readableTaskNote } = require("../../orbit-core/collab/task-note-merge");

const MAX_BYTES = 50 * 1048576;
const textOf = blob => lf(blob.toString("utf8"));
const isJson = blob => { try { JSON.parse(textOf(blob)); return true; } catch { return false; } };
const DOUBTFUL = {
  md: blob => blob.includes("<!-- orbit-tasks:"), json: blob => !isJson(blob), canvas: blob => !isJson(blob), "excalidraw.md": () => true,
};

async function filesToMergeAgain(git, { paths, tree, mergeBase, ours, theirs }) {
  const read = async (revs, names) => {
    const blobs = await catBlobs(git, revs.flatMap(rev => names.map(name => `${rev}:${name}`)), { maxBytes: MAX_BYTES });
    return (rev, name) => blobs.get(`${rev}:${name}`) || null;
  };
  const own = paths.filter(path => Object.hasOwn(DOUBTFUL, extension(path)));
  if (!own.length) return [];
  const joined = await read([tree], own), doubtful = own.filter(path => joined(tree, path) && DOUBTFUL[extension(path)](joined(tree, path)));
  const version = await read([mergeBase, ours, theirs], doubtful);
  return doubtful.map(path => ({ path, base: version(mergeBase, path), ours: version(ours, path), theirs: version(theirs, path) })).filter(file => file.ours && file.theirs && (extension(file.path) !== "md" || [file.ours, file.theirs].every(blob => readableTaskNote(textOf(blob)))));
}

module.exports = { filesToMergeAgain };
