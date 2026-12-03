"use strict";

const { archivedPath } = require("./markdown");

const PROMPTS = Object.freeze(["promptForDeletion", "promptForFileDeletion", "promptForFolderDeletion"]);
const BATCH_MS = 5000;

function installIntercept(app, { intercept, disposed = () => false } = {}) {
  const fm = app?.fileManager;
  const undo = [], originals = {}, passing = new Set();
  const remove = () => { for (const step of undo.splice(0)) { try { step(); } catch {} } };
  remove.originals = originals;
  if (!fm || typeof intercept !== "function") return remove;
  const wrap = (name, build) => {
    const original = fm[name];
    if (typeof original !== "function") return;
    originals[name] = original;
    const state = { inert: false };
    const wrapper = build(original, state);
    fm[name] = wrapper;
    undo.push(() => { if (fm[name] === wrapper) fm[name] = original; else state.inert = true; });
  };
  const ask = async (action, files, options) => {
    try { return await intercept(action, files, options); } catch { return "native"; }
  };
  const through = async (path, run) => {
    passing.add(path);
    try { return await run(); } finally { passing.delete(path); }
  };
  const selectionOf = file => {
    let found = null;
    try {
      app.workspace?.iterateAllLeaves?.(leaf => {
        const doms = leaf?.view?.tree?.selectedDoms;
        if (found || !doms || doms.size < 2) return;
        const files = [...doms].map(dom => dom?.file).filter(entry => entry && typeof entry.path === "string");
        if (files.length > 1 && files.some(entry => entry.path === file.path)) found = files;
      });
    } catch {}
    return found;
  };
  let batch = null;
  for (const name of PROMPTS) {
    wrap(name, (original, state) => async function prompt(file, ...rest) {
      const path = file?.path;
      if (state.inert || disposed() || typeof path !== "string" || passing.has(path)) return original.call(this, file, ...rest);
      let outcome;
      if (batch?.paths.has(path)) {
        batch.paths.delete(path);
        outcome = await batch.outcome;
      } else {
        const group = selectionOf(file);
        if (group) {
          const current = { paths: new Set(group.map(entry => entry.path).filter(entry => entry !== path)), outcome: ask("delete", group, {}) };
          batch = current;
          outcome = await current.outcome;
          setTimeout(() => { if (batch === current) batch = null; }, BATCH_MS);
        } else outcome = await ask("delete", [file], {});
      }
      if (outcome === "native") return through(path, () => original.call(this, file, ...rest));
      return outcome === "applied";
    });
  }
  wrap("trashFile", (original, state) => async function trashFile(file, ...rest) {
    const path = file?.path;
    if (state.inert || disposed() || typeof path !== "string" || passing.has(path) || archivedPath(path, app)) return original.call(this, file, ...rest);
    const outcome = await ask("delete", [file], { quiet: true });
    if (outcome === "native") return through(path, () => original.call(this, file, ...rest));
    return undefined;
  });
  wrap("renameFile", (original, state) => async function renameFile(file, newPath, ...rest) {
    if (state.inert || disposed()) return original.call(this, file, newPath, ...rest);
    const from = file?.path;
    if (typeof from === "string" && typeof newPath === "string" && !passing.has(from) && !archivedPath(from, app) && archivedPath(newPath, app)) {
      const outcome = await ask("archive", [file], { to: newPath });
      if (outcome !== "native") return undefined;
    }
    return original.call(this, file, newPath, ...rest);
  });
  return remove;
}

module.exports = { installIntercept, PROMPTS };
