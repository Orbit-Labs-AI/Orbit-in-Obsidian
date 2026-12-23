import { printsAs } from "../print.mjs";
import { createUndoHistory } from "./undo-history.mjs";
import { parseYaml } from "./yaml.mjs";

export const lf = text => text.toString().replace(/\r\n?/g, "\n");
const setting = value => typeof value === "function" ? value() : value;
const range = (anchor, head = anchor) => ({ anchor, head, from: Math.min(anchor, head), to: Math.max(anchor, head), empty: anchor === head });
const selectionOf = (ranges, mainIndex = 0) => ({ ranges, mainIndex, main: ranges[mainIndex] });
const isUndoable = ({ annotations = [] }) => ![annotations].flat().some(({ type, value }) => type === "addToHistory" && value === false);

export function difference(before, after) {
  let from = 0, tail = 0;
  while (from < before.length && before[from] === after[from]) from++;
  while (tail < Math.min(before.length, after.length) - from && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  return { from, to: before.length - tail, insert: after.slice(from, after.length - tail) };
}

function documentOf(text) {
  const lines = text.split("\n");
  const starts = [0];
  for (let i = 1; i < lines.length; i++) starts.push(starts[i - 1] + lines[i - 1].length + 1);
  function line(number) {
    if (number < 1 || number > lines.length) throw new RangeError("No line " + number);
    const from = starts[number - 1], value = lines[number - 1];
    return { number, from, to: from + value.length, length: value.length, text: value };
  }
  function lineAt(offset) {
    if (offset < 0 || offset > text.length) throw new RangeError("Invalid offset " + offset);
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return line(lo + 1);
  }
  return { lines: lines.length, length: text.length, line, lineAt, toString: () => text, sliceString: (from, to) => text.slice(from, to) };
}

function mapOffset(offset, changes) {
  let delta = 0;
  for (const { from, to, insert } of changes) {
    if (offset <= from) break;
    if (offset < to) return from + delta;
    delta += insert.length - (to - from);
  }
  return offset + delta;
}

function blockEnd(text) {
  if (!text.startsWith("---\n")) return -1;
  const end = /^---$/gm;
  end.lastIndex = 4;
  const match = end.exec(text);
  return match ? match.index + 3 : -1;
}

function filterProperties(old, text, changes, ranges) {
  const end = blockEnd(old);
  if (end < 0 || ranges.every(item => item.from > end)) return { text, ranges };
  try { parseYaml(old.slice(3, end - 3)); } catch { return { text, ranges }; }
  if (changes.some(({ from, to, insert }) => (from >= 3 && to < end - 1) || (!insert && to <= end + 1))) return null;
  if (blockEnd(text) === text.length) text += "\n";
  const clip = offset => Math.min(text.length, Math.max(offset, end + 1));
  return { text, ranges: ranges.map(item => range(clip(item.anchor), clip(item.head))) };
}

export function createEditor({ text = "", livePreview = false, propertiesInDocument = "visible", onChange, contentDOM } = {}) {
  let focused = false, state, history;
  function open(text) {
    state = { doc: documentOf(lf(text)), selection: selectionOf([range(0)]) };
    history = createUndoHistory(state.doc.toString());
    if (contentDOM) contentDOM.textContent = state.doc.toString();
  }
  open(text);
  const posToOffset = ({ line, ch }) => {
    if (line < 0) return 0;
    if (line >= state.doc.lines) return state.doc.length;
    const current = state.doc.line(line + 1);
    if (!Number.isFinite(ch)) return current.to;
    return ch < 0 ? Math.max(current.from, current.to + ch) : current.from + ch;
  };
  const offsetToPos = offset => {
    const line = state.doc.lineAt(offset);
    return { line: line.number - 1, ch: offset - line.from };
  };

  function change(spec, record) {
    const old = state.doc.toString();
    const changes = [spec.changes ?? []].flat(Infinity).map(({ from, to = from, insert = "" }) => ({ from, to, insert: lf(insert) }))
      .sort((a, b) => a.from - b.from);
    let at = 0, text = "";
    for (const { from, to, insert } of changes) {
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < at || from > to || to > old.length) throw new RangeError("Invalid change range");
      text += old.slice(at, from) + insert;
      at = to;
    }
    text += old.slice(at);
    const selection = spec.selection;
    const main = selection ? selection.mainIndex ?? 0 : state.selection.mainIndex;
    let ranges = selection
      ? (selection.ranges ?? [selection]).map(item => range(item.anchor, item.head))
      : state.selection.ranges.map(({ anchor, head }) => range(mapOffset(anchor, changes), mapOffset(head, changes)));
    if (!ranges[main] || ranges.some(item => item.from < 0 || item.to > text.length)) throw new RangeError("Invalid selection");
    if (spec.filter !== false && !cm.composing && spec.userEvent !== "set" && setting(livePreview) && setting(propertiesInDocument) !== "source") {
      const result = filterProperties(old, text, changes, ranges);
      if (!result) return;
      if (result.text !== text) changes.push({ from: old.length, to: old.length, insert: result.text.slice(text.length) });
      ({ text, ranges } = result);
    }
    state = { doc: old === text ? state.doc : documentOf(text), selection: selectionOf(ranges, main) };
    if (text === old) return;
    record(changes);
    if (contentDOM) contentDOM.textContent = text;
    if (spec.userEvent !== "set") onChange?.(text, spec);
  }
  const dispatch = (spec = {}) => change(spec, changes => history.record(changes, isUndoable(spec)));
  function step(kind) {
    const text = history.move(kind);
    if (text !== null) change({ changes: difference(state.doc.toString(), text), userEvent: kind, filter: false }, () => {});
  }

  const cm = {
    get state() { return state; },
    get hasFocus() { return contentDOM ? contentDOM.ownerDocument.activeElement === contentDOM : focused; },
    composing: false,
    dom: contentDOM?.closest(".cm-editor"),
    scrollDOM: contentDOM?.parentElement,
    contentDOM,
    dispatch,
    setState: ({ doc }) => open(doc),
    focus() { focused = true; contentDOM?.focus(); },
    Transaction: { addToHistory: { of: value => ({ type: "addToHistory", value }) } },
  };
  const editor = {
    cm, posToOffset, offsetToPos,
    getValue: () => state.doc.toString(),
    setValue: insert => dispatch({ changes: { from: 0, to: state.doc.length, insert } }),
    undo: () => step("undo"),
    redo: () => step("redo"),
    getLine: n => n >= state.doc.lines ? "" : state.doc.line(n + 1).text,
    lineCount: () => state.doc.lines,
    lastLine: () => state.doc.lines - 1,
    getRange: (from, to) => state.doc.sliceString(posToOffset(from), posToOffset(to)),
    replaceRange: (insert, from, to = from, userEvent) => dispatch({ changes: { from: posToOffset(from), to: posToOffset(to), insert }, userEvent }),
    getCursor: (which = "head") => offsetToPos(state.selection.main[which]),
    setCursor: (pos, ch) => editor.setSelection(typeof pos === "number" ? { line: pos, ch } : pos),
    setSelection: (anchor, head = anchor) => editor.setSelections([{ anchor, head }]),
    setSelections: selections => dispatch({ selection: { ranges: selections.map(({ anchor, head = anchor }) => range(posToOffset(anchor), posToOffset(head))) } }),
    listSelections: () => state.selection.ranges.map(({ anchor, head }) => ({ anchor: offsetToPos(anchor), head: offsetToPos(head) })),
    getSelection: () => state.doc.sliceString(state.selection.main.from, state.selection.main.to),
    somethingSelected: () => state.selection.ranges.some(item => !item.empty),
    replaceSelection(insert, userEvent) {
      const { from, to } = state.selection.main;
      dispatch({ changes: { from, to, insert }, selection: { anchor: from + lf(insert).length }, userEvent });
    },
    focus: cm.focus,
    hasFocus: () => cm.hasFocus,
    blur() { focused = false; contentDOM?.blur(); },
    scrollIntoView() { contentDOM?.scrollIntoView(); },
  };
  printsAs(cm, () => "CodeMirror with " + state.doc.length + " characters");
  return printsAs(editor, () => "editor with " + state.doc.lines + " lines");
}
