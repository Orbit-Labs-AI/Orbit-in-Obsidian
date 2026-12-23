"use strict";

const { getCapability } = require("../runtime/capabilities");
const { t } = require("../runtime/i18n");
const { bare, plain, isCanvas, plainIn, withoutMark } = require("./note-text");

const OPEN_NOTE_CHANGED = "This note changed a moment ago. Try again in a moment.";
const ROUNDS = 20;
const cutShort = new WeakMap();

const shownText = view => typeof view.getViewData === "function" ? view.getViewData() : view.editor?.getValue?.();
const styleOf = raw => ({ bom: raw.startsWith("\uFEFF"), crlf: raw.includes("\r\n") });
const inStyle = (text, { bom, crlf }) => (bom ? "\uFEFF" : "") + (crlf ? text.replace(/\n/g, "\r\n") : text);
const inFile = (path, raw, text) => (text === plainIn(path, raw) ? raw : inStyle(text, styleOf(raw)));
const textOf = view => plainIn(view.file?.path, view.getViewData());
const showing = (view, file) => Boolean(file) && view?.file === file && typeof view.lastSavedData === "string" && typeof view.getViewData === "function";
const openPanes = app => [...new Set(["markdown", "canvas"].flatMap(type => app.workspace?.getLeavesOfType?.(type) || []).map(leaf => leaf.view).filter(view => showing(view, view?.file)))];
const panesOf = (app, file) => openPanes(app).filter(view => view.file === file);
const isTorn = (found, { was, wanted }) => found !== was && found !== wanted && wanted.startsWith(found.replace(/\uFFFD+$/, ""));
const noteChanged = () => Object.assign(new Error(t(OPEN_NOTE_CHANGED)), { code: "CONFLICT" });

function takenIn(view, text) {
  const now = view.getViewData(), same = textOf(view) === text;
  Object.assign(view, { lastSavedData: same ? now : text, dirty: !same });
}

function savedAlone(raw, panes) {
  const disk = plain(raw), typed = panes.find(view => view.dirty && plain(view.lastSavedData) === disk && textOf(view) !== disk), text = typed ? textOf(typed) : disk;
  return panes.every(view => [disk, text].includes(textOf(view))) ? { text } : null;
}

const paneText = () => require("./pane-text");
const showInPane = (view, text) => paneText().showText(view, text);

async function meet(app, file, { join = savedAlone, show = showInPane, keep = null } = {}) {
  const { path } = file;
  for (let round = 0; round < ROUNDS; round++) {
    let met = null, open = [], shown = [], writing = false, takeBack = null;
    try {
      await app.vault.process(file, found => {
        if (file.path !== path) return found;
        const cut = cutShort.get(file), torn = cut && isTorn(found, cut) ? cut : null, raw = torn ? torn.was : found;
        const panes = panesOf(app, file), out = join(raw, panes, torn?.kept);
        met = { answer: "changed", style: styleOf(raw) };
        open = out?.open || [];
        if (!out || open.length) return found;
        const { text, whole = inFile(path, raw, text), kept = text } = out, base = bare(raw), isTyped = shown => shown !== plainIn(path, raw);
        shown = panes.map(pane => {
          const level = show(pane, text, base);
          if (level && plain(pane.data) !== text) pane.loadFrontmatter?.(text);
          Object.assign(pane, { data: pane.getViewData() }, level ? { lastSavedData: base, dirty: isTyped(text) } : {});
          return [pane, level ? text : textOf(pane)];
        });
        if (kept !== text) takeBack = pane => { if (textOf(pane) === text && show(pane, kept, base)) pane.dirty = isTyped(kept); };
        Object.assign(met, { answer: whole === raw ? "clean" : "saved", text });
        writing = whole !== found;
        if (writing) cutShort.set(file, { was: raw, wanted: whole, kept });
        return whole;
      });
    } catch (error) {
      if (writing && takeBack) for (const [pane] of shown) if (showing(pane, file)) takeBack(pane);
      throw Object.assign(error, { cut: writing });
    }
    if (!met) return { answer: "moved" };
    if (met.text !== undefined) {
      cutShort.delete(file);
      for (const [pane, text] of shown) if (showing(pane, file)) takenIn(pane, text);
    }
    if (!open.length) return met;
    await keep(open);
  }
  throw noteChanged();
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

const savesOf = (app, file) => panesOf(app, file).filter(view => view.saving).map(view => Promise.resolve(view.savePromise).catch(() => {}));

async function meetAlone(app, file, join) {
  for (let round = 0; ; round++) {
    for (const save of savesOf(app, file)) await save;
    const met = await meet(app, file, { join });
    if (met.text !== undefined || round === ROUNDS || !savesOf(app, file).length) return met;
  }
}

const keeperOf = app => getCapability(app, "openNotes") || {
  save: async file => (!isCanvas(file.path) && panesOf(app, file).length ? meetAlone(app, file) : { answer: "clean" }),
  rewrite: (file, edit) => meetAlone(app, file, (raw, panes) => {
    const { text: kept } = savedAlone(raw, panes.filter(view => !paneText().holdsNothing(view))) || {};
    if (kept === undefined) return null;
    const whole = edit(inFile(file.path, raw, kept), raw);
    return { text: plain(whole), whole, kept };
  }),
};

const saveOpenNote = async (app, file) => (await keeperOf(app).save(file)).answer;

async function rewriteNote(app, file, edit) {
  if ((await keeperOf(app).rewrite(file, edit)).text === undefined) throw noteChanged();
}

function rewriteProperties(app, file, change) {
  const vault = Object.create(app.vault, { process: { value: (note, edit) => rewriteNote(app, note, withoutMark(edit)) } });
  return app.fileManager.processFrontMatter.call(Object.create(app.fileManager, { vault: { value: vault } }), file, change);
}

module.exports = { OPEN_NOTE_CHANGED, saveOpenNote, rewriteNote, rewriteProperties, shownText, unsavedTexts, hasUnsavedText, meet, plain, inStyle, inFile, showing, openPanes, panesOf, textOf, takenIn };
