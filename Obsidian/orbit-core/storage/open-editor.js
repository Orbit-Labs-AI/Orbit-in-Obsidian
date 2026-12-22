"use strict";

const OPEN_NOTE_CHANGED = "This note changed a moment ago. Try again in a moment.";
const plain = text => String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const shownText = view => typeof view.getViewData === "function" ? view.getViewData() : view.editor?.getValue?.();
const likeFile = (text, raw) => (raw.startsWith("\uFEFF") ? "\uFEFF" : "") + (/\r\n/.test(raw) ? plain(text).replace(/\n/g, "\r\n") : plain(text));
const agree = (view, raw) => Object.assign(view, { lastSavedData: raw.replace(/^\uFEFF/, ""), dirty: false });

const panesOf = (app, file) => app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view)
  .filter(view => view?.file === file && typeof view.lastSavedData === "string" && typeof view.getViewData === "function");

function hasUnsavedText(leaves, file, raw) {
  const expected = plain(raw);
  return leaves.some(leaf => {
    const view = leaf?.view;
    if (view?.file?.path !== file.path) return false;
    const shown = shownText(view);
    return typeof shown === "string" ? plain(shown) !== expected : typeof view.getViewData === "function" || typeof view.editor?.getValue === "function";
  });
}

function unsavedTexts(app) {
  const texts = [];
  app.workspace?.iterateAllLeaves?.(({ view }) => {
    if (!view?.file || !((view.dirty ?? true) || view.saving)) return;
    const text = shownText(view);
    if (typeof text === "string") texts.push({ path: view.file.path, text });
  });
  return texts;
}

async function saveOpenNote(app, file) {
  const open = panesOf(app, file);
  if (!open.length) return "clean";
  for (const view of open) if (view.saving) await Promise.resolve(view.savePromise).catch(() => {});
  let answer = "clean", before = [];
  try {
    await app.vault.process(file, raw => {
      const disk = plain(raw), panes = panesOf(app, file).filter(view => plain(view.getViewData()) !== disk);
      if (!panes.length) return raw;
      const typed = panes.find(view => view.dirty && plain(view.lastSavedData) === disk), text = typed && plain(typed.getViewData());
      if (!typed || panes.some(view => plain(view.getViewData()) !== text)) { answer = "changed"; return raw; }
      const next = likeFile(text, raw);
      before = panes.map(view => [view, { lastSavedData: view.lastSavedData, dirty: true }]);
      for (const view of panes) agree(view, next);
      answer = "saved";
      return next;
    });
  } catch (error) {
    for (const [view, state] of before) Object.assign(view, state);
    throw error;
  }
  return answer;
}

module.exports = { OPEN_NOTE_CHANGED, saveOpenNote, shownText, hasUnsavedText, unsavedTexts, plain, likeFile, agree };
