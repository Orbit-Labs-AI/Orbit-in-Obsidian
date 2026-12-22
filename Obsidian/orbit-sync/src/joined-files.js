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

async function namesBefore(git, mergeBase, revs) {
  const names = new Map();
  for (const rev of revs) {
    const fields = await git.fields(["diff", "-z", "-M", "-l7000", "--diff-filter=R", "--name-status", mergeBase, rev]);
    for (let i = 0; i + 2 < fields.length; i += 3) names.set(fields[i + 2], fields[i + 1]);
  }
  return names;
}

async function filesToMergeAgain(git, { paths, tree, mergeBase, ours, theirs }) {
  const read = async (revs, names) => {
    const blobs = await catBlobs(git, revs.flatMap(rev => names.map(name => `${rev}:${name}`)), { maxBytes: MAX_BYTES });
    return (rev, name) => blobs.get(`${rev}:${name}`) || null;
  };
  const own = paths.filter(path => Object.hasOwn(DOUBTFUL, extension(path)));
  if (!own.length) return [];
  const joined = await read([tree], own), doubtful = own.filter(path => joined(tree, path) && DOUBTFUL[extension(path)](joined(tree, path)));
  const revs = [mergeBase, ours, theirs], now = await read(revs, doubtful), renamed = doubtful.filter(path => !revs.every(rev => now(rev, path)));
  const before = renamed.length ? await namesBefore(git, mergeBase, [ours, theirs]) : new Map(), old = await read(revs, renamed.map(path => before.get(path)).filter(Boolean));
  return doubtful.map(path => {
    const name = rev => (now(rev, path) || !before.has(path) ? path : before.get(path)), version = rev => now(rev, path) || old(rev, before.get(path));
    return { path, base: version(mergeBase), ours: version(ours), theirs: version(theirs), names: { oursPath: name(ours), theirsPath: name(theirs) } };
  }).filter(file => file.ours && file.theirs && (extension(file.path) !== "md" || [file.ours, file.theirs].every(blob => readableTaskNote(textOf(blob)))));
}

module.exports = { filesToMergeAgain };
