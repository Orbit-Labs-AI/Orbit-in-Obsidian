"use strict";

const { plain } = require("./note-text");

const isComposing = view => { try { return view?.editor?.cm?.composing === true; } catch { return false; } };
const holdsNothing = view => !view.saving && !view.dirty && plain(view.getViewData()) === plain(view.lastSavedData);

function smallestChange(a, b) {
  let s = 0, ea = a.length, eb = b.length;
  const max = Math.min(ea, eb), hi = c => c >= 0xd800 && c <= 0xdbff, lo = c => c >= 0xdc00 && c <= 0xdfff;
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  while (ea > s && eb > s && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) { ea--; eb--; }
  if (s > 0 && hi(a.charCodeAt(s - 1)) && (lo(a.charCodeAt(s)) || lo(b.charCodeAt(s)))) s--;
  if (ea < a.length && lo(a.charCodeAt(ea)) && ((ea > s && hi(a.charCodeAt(ea - 1))) || eb === s || hi(b.charCodeAt(eb - 1)))) { ea++; eb++; }
  return { from: s, to: ea, insert: b.slice(s, eb) };
}

function minimalChanges(a, b) {
  if (a === b) return [];
  const { diffKeys } = require("../runtime/diff-keys");
  const al = a.match(/[^\n]*\n|[^\n]+/g) || [], bl = b.match(/[^\n]*\n|[^\n]+/g) || [], starts = new Array(al.length + 1);
  starts[0] = 0;
  for (let i = 0; i < al.length; i++) starts[i + 1] = starts[i] + al[i].length;
  const changes = diffKeys(al, bl).map(h => {
    const f = starts[h.a0], sm = smallestChange(a.slice(f, starts[h.a1]), bl.slice(h.b0, h.b1).join(""));
    return { from: f + sm.from, to: f + sm.to, insert: sm.insert };
  });
  return changes.length ? changes : [smallestChange(a, b)];
}

function hostTransaction(cm) {
  if (cm?.Transaction) return cm.Transaction;
  try { const tr = cm?.state?.update?.({}); if (tr?.constructor?.addToHistory?.of) return tr.constructor; } catch {}
  try { return require("@codemirror/state").Transaction || null; } catch { return null; }
}

function changeEditor(editor, text, addToHistory) {
  const cm = editor.cm, changes = minimalChanges(editor.getValue(), text);
  if (!changes.length) return;
  if (typeof cm?.dispatch !== "function") {
    for (const c of changes.reverse()) editor.replaceRange(c.insert, editor.offsetToPos(c.from), editor.offsetToPos(c.to));
    return;
  }
  const Tr = hostTransaction(cm);
  cm.dispatch({
    changes: changes.length === 1 ? changes[0] : changes, filter: false, userEvent: "set",
    ...(Tr?.addToHistory?.of ? { annotations: [Tr.addToHistory.of(addToHistory)] } : {}),
  });
}

function showText(view, text) {
  const { editor } = view, shown = plain(view.getViewData());
  if (isComposing(view)) return shown === text;
  if (typeof editor?.getValue === "function") {
    try {
      if (!holdsNothing(view)) changeEditor(editor, shown, true);
      changeEditor(editor, text, false);
    } catch {}
  }
  if (shown === text) return true;
  view.data = text;
  try { view.setViewData(text, false); } catch {}
  if (plain(view.getViewData()) === text) return true;
  view.data = view.getViewData();
  return false;
}

module.exports = { showText, isComposing, holdsNothing };
