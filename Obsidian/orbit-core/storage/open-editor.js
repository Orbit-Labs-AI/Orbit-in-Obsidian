"use strict";

const OPEN_NOTE_CHANGED = "This note changed a moment ago. Try again in a moment.";
const plain = text => String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");

async function saveOpenEditor(view, read) {
  const file = view?.file;
  if (!file || view.lastSavedData === null || typeof view.getViewData !== "function") return "clean";
  if (view.saving) await Promise.resolve(view.savePromise).catch(() => {});
  const disk = plain(await read(file.path));
  if (view.file !== file) return "changed";
  if (plain(view.getViewData()) === disk) return "clean";
  if (!view.dirty || plain(view.lastSavedData) !== disk) return "changed";
  await view.save();
  return "saved";
}

async function saveOpenNote(app, file) {
  const read = path => app.vault.adapter.read(path);
  let result = "clean";
  for (const { view } of app.workspace.getLeavesOfType("markdown")) {
    if (view?.file !== file) continue;
    const answer = await saveOpenEditor(view, read);
    if (answer === "changed") return answer;
    if (answer === "saved") result = answer;
  }
  return result;
}

module.exports = { OPEN_NOTE_CHANGED, saveOpenEditor, saveOpenNote };
