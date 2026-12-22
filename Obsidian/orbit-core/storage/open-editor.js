"use strict";

const { bare, plain } = require("./note-text");

const OPEN_NOTE_CHANGED = "This note changed a moment ago. Try again in a moment.";
const ROUNDS = 20;
const cutShort = new WeakMap();

const shownText = view => typeof view.getViewData === "function" ? view.getViewData() : view.editor?.getValue?.();
const styleOf = raw => ({ bom: raw.startsWith("\uFEFF"), crlf: raw.includes("\r\n") });
const inStyle = (text, { bom, crlf }) => (bom ? "\uFEFF" : "") + (crlf ? text.replace(/\n/g, "\r\n") : text);
const textOf = view => plain(view.getViewData());
const showing = (view, file) => Boolean(file) && view?.file === file && typeof view.lastSavedData === "string" && typeof view.getViewData === "function";
const panesOf = (app, file) => app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => showing(view, file));
const isTorn = (found, { was, wanted }) => found !== was && found !== wanted && wanted.startsWith(found.replace(/\uFFFD+$/, ""));

function takenIn(view, text) {
  const now = view.getViewData(), same = plain(now) === text;
  Object.assign(view, { lastSavedData: same ? now : text, dirty: !same });
}

function savedAlone(raw, panes) {
  const disk = plain(raw), typed = panes.find(view => view.dirty && plain(view.lastSavedData) === disk && textOf(view) !== disk), text = typed ? textOf(typed) : disk;
  return panes.every(view => [disk, text].includes(textOf(view))) ? { text } : null;
}

const showInPane = (view, text) => require("./pane-text").showText(view, text);

async function meet(app, file, { join = savedAlone, show = showInPane, keep = null } = {}) {
  const { path } = file;
  for (let round = 0; round < ROUNDS; round++) {
    let met = null, open = [], shown = [], writing = false;
    try {
      await app.vault.process(file, found => {
        if (file.path !== path) return found;
        const cut = cutShort.get(file), torn = cut && isTorn(found, cut) ? cut : null, raw = torn ? torn.was : found;
        const panes = [...new Set(panesOf(app, file))], out = join(raw, panes, torn?.wanted);
        met = { answer: "changed", style: styleOf(raw) };
        open = out?.open || [];
        if (!out || open.length) return found;
        const { text } = out, same = text === plain(raw), next = same ? raw : inStyle(text, met.style), base = bare(raw);
        shown = panes.map(pane => {
          const level = show(pane, text, base);
          if (level && plain(pane.data) !== text) pane.loadFrontmatter?.(text);
          Object.assign(pane, { data: pane.getViewData() }, level ? { lastSavedData: base, dirty: !same } : {});
          return [pane, level ? text : textOf(pane)];
        });
        Object.assign(met, { answer: same ? "clean" : "saved", text });
        writing = next !== found;
        if (writing) cutShort.set(file, { was: raw, wanted: next });
        return next;
      });
    } catch (error) { throw Object.assign(error, { cut: writing }); }
    if (!met) return { answer: "moved" };
    if (met.text !== undefined) {
      cutShort.delete(file);
      for (const [pane, text] of shown) if (showing(pane, file)) takenIn(pane, text);
    }
    if (!open.length) return met;
    await keep(open);
  }
  throw Object.assign(new Error(OPEN_NOTE_CHANGED), { code: "BUSY" });
}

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
  return (await meet(app, file)).answer;
}

module.exports = { OPEN_NOTE_CHANGED, saveOpenNote, shownText, hasUnsavedText, unsavedTexts, meet, plain, inStyle, showing, panesOf, takenIn };
