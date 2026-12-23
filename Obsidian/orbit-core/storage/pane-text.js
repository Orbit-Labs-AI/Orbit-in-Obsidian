"use strict";

const { plain } = require("./note-text");

const isComposing = view => { try { return view?.editor?.cm?.composing === true; } catch { return false; } };
const holdsNothing = view => !view.saving && !view.dirty && plain(view.getViewData()) === plain(view.lastSavedData);
const leftBehind = new WeakMap();

function boxAround(text, at) {
  for (let from = Math.max(0, at - 3); from < at; from++) {
    const [box = ""] = /^\[[^\]\n]\] ?/.exec(text.slice(from, from + 4)) || [];
    if (from + box.length > at) return { before: at - from, after: from + box.length - at };
  }
  return { before: 0, after: 0 };
}

function smallestChange(a, b) {
  let s = 0, ea = a.length, eb = b.length;
  const max = Math.min(ea, eb), hi = c => c >= 0xd800 && c <= 0xdbff, lo = c => c >= 0xdc00 && c <= 0xdfff;
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  while (ea > s && eb > s && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) { ea--; eb--; }
  if (s > 0 && hi(a.charCodeAt(s - 1)) && (lo(a.charCodeAt(s)) || lo(b.charCodeAt(s)))) s--;
  if (ea < a.length && lo(a.charCodeAt(ea)) && ((ea > s && hi(a.charCodeAt(ea - 1))) || eb === s || hi(b.charCodeAt(eb - 1)))) { ea++; eb++; }
  const before = Math.max(boxAround(a, s).before, boxAround(b, s).before), after = Math.max(boxAround(a, ea).after, boxAround(b, eb).after);
  return { from: s - before, to: ea + after, insert: b.slice(s - before, eb + after) };
}

function splitWhereUndoLands({ from, to, insert }, rest, next) {
  const at = insert.indexOf("\n\n") + 1 || /^[^]*\[[^\]\n]\] /.exec(insert)?.[0].length;
  if (at) return [{ from, to, insert: insert.slice(0, at) }, ...(at < insert.length ? [{ from: to, to, insert: insert.slice(at) }] : [])];
  return (insert + rest).endsWith("-->\n") && next === "\n" ? { from, to: to + rest.length, insert: insert + rest } : { from, to, insert };
}

const staysItself = (line, { from, to }) => line.startsWith("<!--") || (2 * (to - from) <= line.length && !line.slice(from, to).includes("^"));

function minimalChanges(a, b) {
  if (a === b) return [];
  const { diffKeys } = require("../runtime/diff-keys");
  const al = a.match(/[^\n]*\n|[^\n]+/g) || [], bl = b.match(/[^\n]*\n|[^\n]+/g) || [], starts = new Array(al.length + 1);
  starts[0] = 0;
  for (let i = 0; i < al.length; i++) starts[i + 1] = starts[i] + al[i].length;
  const changes = diffKeys(al, bl).flatMap(({ a0, a1, b0, b1 }) => {
    const f = starts[a0], end = starts[a1], next = al[a1] || "";
    if (b0 === b1 && f > 0 && next.trim()) return { from: f - 1, to: end - 1, insert: "" };
    if (a1 - a0 === b1 - b0) {
      const lines = al.slice(a0, a1).map((line, i) => smallestChange(line, bl[b0 + i]));
      if (lines.every((change, i) => staysItself(al[a0 + i], change))) return lines.map(({ from, to, insert }, i) => ({ from: starts[a0 + i] + from, to: starts[a0 + i] + to, insert })).filter(({ from, to, insert }) => to > from || insert);
    }
    const sm = smallestChange(a.slice(f, end), bl.slice(b0, b1).join("")), change = { from: f + sm.from, to: f + sm.to, insert: sm.insert };
    return a.slice(change.from, change.to).includes("\n") ? splitWhereUndoLands(change, a.slice(change.to, end), next) : change;
  });
  return changes.length ? changes : [smallestChange(a, b)];
}

function hostTransaction(cm) {
  if (cm?.Transaction) return cm.Transaction;
  try { const tr = cm?.state?.update?.({}); if (tr?.constructor?.addToHistory?.of) return tr.constructor; } catch {}
  try { return require("@codemirror/state").Transaction || null; } catch { return null; }
}

function cursorBehindSplit({ state }, changes) {
  const { ranges = [] } = state?.selection || {}, [{ from, to } = {}] = ranges;
  const split = ranges.length === 1 ? changes.findIndex((change, i) => change.from < from && change.to === to && changes[i + 1]?.from === to) : -1;
  return split < 0 ? {} : { selection: { anchor: changes.slice(0, split + 2).reduce((at, change) => at + change.insert.length - (change.to - change.from), to) } };
}

function changeEditor({ editor }, text) {
  const cm = editor.cm, changes = minimalChanges(editor.getValue(), text);
  if (!changes.length) return;
  if (typeof cm?.dispatch !== "function") {
    for (const c of changes.reverse()) editor.replaceRange(c.insert, editor.offsetToPos(c.from), editor.offsetToPos(c.to));
    return;
  }
  const Tr = hostTransaction(cm);
  cm.dispatch({
    changes: changes.length === 1 ? changes[0] : changes, filter: false, userEvent: "set", ...cursorBehindSplit(cm, changes),
    ...(Tr?.addToHistory?.of ? { annotations: [Tr.addToHistory.of(false)] } : {}),
  });
}

function withNews(held, shown, text) {
  if (held === shown) return text;
  let ahead = 0;
  const own = minimalChanges(held, shown).map(({ from, to, insert }) => {
    const start = from + ahead;
    ahead += insert.length - (to - from);
    return { start, end: start + insert.length, ahead };
  });
  const news = minimalChanges(shown, text);
  if (news.some(({ from, to }) => own.some(({ start, end }) => from < end && to > start))) return text;
  return news.reduceRight((out, { from, to, insert }) => {
    const by = own.filter(({ end }) => end <= from).at(-1)?.ahead || 0;
    return out.slice(0, from - by) + insert + out.slice(to - by);
  }, held);
}

function bringIntoEditor(view, shown, text) {
  const isOwn = !holdsNothing(view) || leftBehind.get(view) === shown, next = isOwn ? withNews(view.editor.getValue(), shown, text) : text;
  changeEditor(view, next);
  if (next === text) leftBehind.delete(view); else leftBehind.set(view, text);
}

function showText(view, text) {
  const shown = plain(view.getViewData());
  if (isComposing(view)) return shown === text;
  if (typeof view.editor?.getValue === "function") { try { bringIntoEditor(view, shown, text); } catch {} }
  if (shown === text) return true;
  view.data = text;
  try { view.setViewData(text, false); } catch {}
  if (plain(view.getViewData()) === text) return true;
  view.data = view.getViewData();
  return false;
}

module.exports = { showText, isComposing, holdsNothing };
