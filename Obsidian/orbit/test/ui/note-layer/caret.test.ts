import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { EditorSelection, EditorState, StateEffect, StateField, Transaction, type TransactionSpec } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";
import { signal } from "@preact/signals";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "orbit-test://caret-obsidian", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "orbit-test://caret-obsidian") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class FileView { file = null; containerEl = null; contentEl = null; }
          export class MarkdownView extends FileView { editor = null; getMode() { return "source"; } getViewData() { return ""; } getViewType() { return "markdown"; } setEphemeralState() {} }
          export class TFile { constructor(path) { this.path = path; } }
          export const Platform = { isMobile: true };
        `,
      };
    }
    return next(url, context);
  },
});

const { MarkdownView, TFile } = await import("obsidian");
const { caretLayer, caretOf, caretSource, clearCaret, touchCaret } = await import("../../../src/ui/note-layer/caret.ts");
const { asMirror, asOneStep, noteLayer } = await import("../../../src/ui/note-layer/index.ts");
const { openNote } = await import("../../../src/ui/shell/note.ts");
const { Sections } = await import("../../../src/ui/shell/reading.ts");
const { Life } = await import("../../../src/ui/life.ts");
const { fakeClock } = await import("../fakes.ts");

const setFile = StateEffect.define<object | null>();
const fakeInfo = StateField.define<{ readonly file: object | null }>({
  create: () => ({ file: null }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFile)) return { file: e.value };
    return value;
  },
});

function makePane(doc: string, file: object | null = null) {
  let state = EditorState.create({
    doc,
    extensions: [
      fakeInfo.init(() => ({ file })),
      caretSource(fakeInfo),
      noteLayer,
    ],
  });
  return {
    get state() { return state; },
    dispatch(spec: TransactionSpec) { state = state.update(spec).state; },
  };
}

class FakeWorkspace {
  leaves: FakeLeaf[] = [];
  activeLeaf: FakeLeaf | null = null;
  readonly #handlers = new Map<string, Set<(...args: unknown[]) => void>>();

  on(name: string, fn: (...args: unknown[]) => void) {
    let set = this.#handlers.get(name);
    if (!set) this.#handlers.set(name, set = new Set());
    set.add(fn);
    return { name, fn };
  }
  offref(ref: { name: string; fn: (...args: unknown[]) => void }) {
    this.#handlers.get(ref.name)?.delete(ref.fn);
  }
  emit(name: string, ...args: unknown[]) {
    for (const fn of [...(this.#handlers.get(name) ?? [])]) fn(...args);
  }
  onLayoutReady(fn: () => void) { fn(); }
  getMostRecentLeaf() { return this.activeLeaf; }
  getActiveViewOfType(Type: unknown) {
    return this.activeLeaf && this.activeLeaf.view instanceof (Type as new (...a: never[]) => object) ? this.activeLeaf.view : null;
  }
  getLeavesOfType(type: string) {
    return type === "markdown" ? this.leaves.filter(l => l.view instanceof MarkdownView) : [];
  }
  iterateAllLeaves(fn: (leaf: FakeLeaf) => void) {
    for (const leaf of this.leaves) fn(leaf);
  }
  leftSplit = {};
  rightSplit = {};
}

class FakeDoc {
  addEventListener() {}
  removeEventListener() {}
  getSelection() { return null; }
}

class FakeLeaf {
  view: InstanceType<typeof MarkdownView>;
  constructor(file: InstanceType<typeof TFile>, cm: ReturnType<typeof makePane>, mode: "source" | "preview" = "source") {
    const view = new (MarkdownView as unknown as new () => InstanceType<typeof MarkdownView>)();
    const doc = new FakeDoc();
    let currentMode = mode;
    Object.assign(view, {
      file,
      leaf: this,
      containerEl: { ownerDocument: doc, isShown: () => true },
      contentEl: { contains: () => false },
      getMode: () => currentMode,
      setMode: (next: "source" | "preview") => { currentMode = next; },
      getViewData: () => cm.state.doc.toString(),
      editor: {
        cm,
        somethingSelected: () => !cm.state.selection.main.empty,
        getValue: () => cm.state.doc.toString(),
        listSelections: () => cm.state.selection.ranges.map(r => ({ anchor: r.anchor, head: r.head })),
        posToOffset: (p: number) => p,
      },
    });
    this.view = view;
  }
  getRoot() { return {}; }
  getViewState() { return { pinned: false }; }
}

function makeApp() {
  const workspace = new FakeWorkspace();
  const vaultHandlers = new Set<() => void>();
  const vault = {
    on(_name: string, fn: () => void) { vaultHandlers.add(fn); return fn; },
    offref(fn: () => void) { vaultHandlers.delete(fn); },
    emitRename() { for (const fn of vaultHandlers) fn(); },
  };
  const clock = fakeClock();
  const life = new Life({ win: signal({} as never), clock, report: err => { throw err; } });
  const { notes } = openNote({ workspace, vault } as never, { life }, new Sections(), () => { throw new Error("nobody points here"); });
  return { workspace, vault, life, notes };
}

test("a mobile window request opens the PDF in a new tab at the requested page", { tags: ["search.open-place"] }, async () => {
  const { workspace, vault, life, notes } = makeApp();
  const file = new (TFile as unknown as new (path: string) => InstanceType<typeof TFile>)("Harbour/Tides.pdf");
  const opened: unknown[] = [];
  Object.assign(vault, { getAbstractFileByPath: (path: string) => path === file.path ? file : null });
  Object.assign(workspace, {
    getLeaf: (where: string) => ({ view: {}, openFile: (at: { path: string }, options: unknown) => opened.push([where, at.path, options]) }),
    revealLeaf() {}, setActiveLeaf() {},
  });
  try {
    await notes.show(file.path, undefined, undefined, { beside: "window", page: 12 });
    assert.deepEqual(opened, [["tab", "Harbour/Tides.pdf", { active: true, eState: { subpath: "#page=12" } }]]);
  } finally { life.end(); }
});

test("detail.open-mode: a plain click takes the current tab, never a pinned one or one beside; a fresh one takes a new tab", { tags: ["detail.open-mode"] }, async () => {
  const setup = () => {
    const { workspace, vault, life, notes } = makeApp();
    const TFileCtor = TFile as unknown as new (p: string) => InstanceType<typeof TFile>;
    const fileA = new TFileCtor("Notes/A.md"), fileB = new TFileCtor("Notes/B.md");
    const leafA = new FakeLeaf(fileA, makePane("A", fileA), "source");
    const acted: unknown[] = [], opened: unknown[] = [];
    Object.assign(leafA, { openFile: async (file: InstanceType<typeof TFile>) => { acted.push(["openFile", file.path]); leafA.view.file = file; } });
    workspace.leaves = [leafA];
    workspace.activeLeaf = leafA;
    workspace.emit("active-leaf-change", leafA);
    Object.assign(workspace, {
      getLeaf: (where: string | boolean) => { opened.push(where); return { view: {}, openFile: async (file: InstanceType<typeof TFile>) => { opened.push(file.path); } }; },
      revealLeaf() {}, setActiveLeaf() {},
    });
    Object.assign(vault, { getAbstractFileByPath: (path: string) => path === fileA.path ? fileA : path === fileB.path ? fileB : null });
    return { workspace, life, notes, fileA, fileB, leafA, opened, acted };
  };
  const plain = setup();
  await plain.notes.show("Notes/B.md");
  assert.deepEqual([plain.opened, plain.acted], [[], [["openFile", "Notes/B.md"]]], "the current tab takes the note");
  plain.life.end();
  const shown = setup();
  await shown.notes.show("Notes/A.md");
  assert.deepEqual([shown.opened, shown.acted], [[], []], "the note that the current tab shows stays");
  shown.life.end();
  const fresh = setup();
  await fresh.notes.show("Notes/A.md", undefined, { fresh: true });
  assert.deepEqual(fresh.opened, ["tab", "Notes/A.md"], "a new tab even when the note is showing");
  fresh.life.end();
  const pinned = setup();
  Object.assign(pinned.leafA, { getViewState: () => ({ pinned: true }) });
  await pinned.notes.show("Notes/B.md");
  assert.deepEqual([pinned.opened, pinned.acted], [["tab", "Notes/B.md"], []], "a pinned tab is left alone");
  pinned.life.end();
  const aside = setup();
  Object.assign(aside.leafA, { view: {}, getRoot: () => aside.workspace.leftSplit });
  await aside.notes.show("Notes/B.md");
  assert.deepEqual([aside.opened, aside.acted], [["tab", "Notes/B.md"], []], "a tab in the side stays");
  aside.life.end();
});

test("caret is null before anyone sets a cursor and never guesses 0", () => {
  const fileA = new (TFile as unknown as new (p: string) => InstanceType<typeof TFile>)("Notes/A.md");
  const pane = makePane("Hello world\nSecond line", fileA);
  assert.equal(caretOf(pane)?.at, null);

  pane.dispatch({
    changes: { from: 0, to: pane.state.doc.length, insert: "Loaded from disk" },
    selection: EditorSelection.single(0),
    annotations: Transaction.addToHistory.of(false),
  });
  assert.equal(caretOf(pane)?.at, null);

  pane.dispatch({ selection: EditorSelection.single(0) });
  assert.equal(caretOf(pane)?.at, null);

  pane.dispatch({ selection: EditorSelection.single(0), userEvent: "select.pointer" });
  assert.equal(caretOf(pane)?.at, 0);

  const fileB = new (TFile as unknown as new (p: string) => InstanceType<typeof TFile>)("Notes/B.md");
  pane.dispatch({
    effects: setFile.of(fileB),
    changes: { from: 0, to: pane.state.doc.length, insert: "Another note" },
    selection: EditorSelection.single(0),
    annotations: Transaction.addToHistory.of(false),
  });
  assert.equal(caretOf(pane)?.at, null);
});

test("caret follows edits from typing, sync, and docmodel, landing behind insertions at the caret", () => {
  const file = new (TFile as unknown as new (p: string) => InstanceType<typeof TFile>)("Notes/A.md");
  const pane = makePane("alpha beta gamma", file);
  pane.dispatch({ selection: EditorSelection.single(6), userEvent: "select.pointer" });
  assert.equal(caretOf(pane)?.at, 6);

  pane.dispatch(asMirror({ from: 0, to: 0, insert: "prefix " }));
  assert.equal(caretOf(pane)?.at, 13);

  pane.dispatch(asOneStep({ from: 13, to: 13, insert: "[^1]" }));
  assert.equal(caretOf(pane)?.at, 17);

  pane.dispatch(asMirror({ from: pane.state.doc.length, to: pane.state.doc.length, insert: "\nfooter" }));
  assert.equal(caretOf(pane)?.at, 17);

  pane.dispatch(asMirror({ from: 10, to: 20, insert: "" }));
  assert.equal(caretOf(pane)?.at, 10);

  pane.dispatch({ effects: clearCaret.of(null) });
  assert.equal(caretOf(pane)?.at, null);
  pane.dispatch(asOneStep({ from: 0, to: 0, insert: "x" }));
  assert.equal(caretOf(pane)?.at, null);
});

test("caret activity plugin records a click or arrow key at offset 0 and ignores non-editable widgets", () => {
  const dummy = ViewPlugin.fromClass(class {});
  const viewPluginFacet = (dummy.extension as unknown as [{ facet: Parameters<EditorState["facet"]>[0] }])[0].facet;
  const pane = makePane("abc", new (TFile as unknown as new (p: string) => InstanceType<typeof TFile>)("Notes/A.md"));
  const specs = pane.state.facet(viewPluginFacet) as readonly { readonly plugin: { create(v: unknown): Record<string, (...a: unknown[]) => void> } }[];
  const inst = specs.map(({ plugin }) => plugin.create(pane)).find(v => typeof v.onDown === "function")!;

  inst.onDown!({ target: { closest: (sel: string) => sel.includes("contenteditable") ? {} : null } });
  inst.onUp!();
  assert.equal(caretOf(pane)?.at, null);

  inst.onDown!({ target: { closest: () => null } });
  inst.onUp!();
  assert.equal(caretOf(pane)?.at, 0);

  pane.dispatch({ effects: clearCaret.of(null) });
  assert.equal(caretOf(pane)?.at, null);
  inst.onKey!({ key: "ArrowLeft", isComposing: false });
  assert.equal(caretOf(pane)?.at, 0);
});

test("caret counts LF offsets without BOM", () => {
  const pane = makePane("\uFEFFline1\nline2", new (TFile as unknown as new (p: string) => InstanceType<typeof TFile>)("Notes/Bom.md"));
  pane.dispatch({ selection: EditorSelection.single(7), userEvent: "select.pointer" });
  assert.equal(caretOf(pane)?.at, 6);
  pane.dispatch({ effects: touchCaret.of(0) });
  assert.equal(caretOf(pane)?.at, 0);
});

test("Notes.caret picks the last-used pane across panes/windows, keeps across dialogs, and returns null in Reading view or when closed", () => {
  const { workspace, vault, life, notes } = makeApp();
  const TFileCtor = TFile as unknown as new (p: string) => InstanceType<typeof TFile>;
  const fileA = new TFileCtor("Notes/A.md");
  const fileB = new TFileCtor("Notes/B.md");
  const cm1 = makePane("first pane of note A", fileA);
  const cm2 = makePane("first pane of note A", fileA);
  const cmB = makePane("note B", fileB);
  const leaf1 = new FakeLeaf(fileA, cm1, "source");
  const leaf2 = new FakeLeaf(fileA, cm2, "source");
  const leafB = new FakeLeaf(fileB, cmB, "source");
  workspace.leaves = [leaf1, leaf2, leafB];
  workspace.activeLeaf = leaf1;
  workspace.emit("active-leaf-change", leaf1);

  assert.equal(notes.caret!("Notes/A.md"), null);

  cm1.dispatch({ selection: EditorSelection.single(5), userEvent: "select.pointer" });
  assert.equal(notes.caret!("Notes/A.md"), 5);

  workspace.activeLeaf = leaf2;
  workspace.emit("active-leaf-change", leaf2);
  cm2.dispatch({ selection: EditorSelection.single(14), userEvent: "select.pointer" });
  assert.equal(notes.caret!("Notes/A.md"), 14);

  workspace.activeLeaf = leaf1;
  workspace.emit("active-leaf-change", leaf1);
  cm1.dispatch({ effects: touchCaret.of(5) });
  assert.equal(notes.caret!("Notes/A.md"), 5);

  workspace.activeLeaf = leafB;
  workspace.emit("active-leaf-change", leafB);
  assert.equal(notes.caret!("Notes/A.md"), 5);

  workspace.leaves = [leaf2, leafB];
  assert.equal(notes.caret!("Notes/A.md"), 14);

  (leaf2.view as unknown as { setMode(m: "source" | "preview"): void }).setMode("preview");
  workspace.activeLeaf = leaf2;
  workspace.emit("active-leaf-change", leaf2);
  workspace.emit("layout-change");
  assert.equal(notes.caret!("Notes/A.md"), null);

  (leaf2.view as unknown as { setMode(m: "source" | "preview"): void }).setMode("source");
  workspace.emit("layout-change");
  assert.equal(notes.caret!("Notes/A.md"), 14);

  fileA.path = "Notes/Renamed.md";
  vault.emitRename();
  assert.equal(notes.caret!("Notes/A.md"), null);
  assert.equal(notes.caret!("Notes/Renamed.md"), 14);

  workspace.leaves = [leafB];
  workspace.activeLeaf = leafB;
  workspace.emit("active-leaf-change", leafB);
  assert.equal(notes.caret!("Notes/Renamed.md"), null);

  fileA.path = "Notes/A.md";
  const cm3 = makePane("hello world", fileA);
  const cm4 = makePane("hello world", fileA);
  const srcLeaf = new FakeLeaf(fileA, cm3, "source");
  const readLeaf = new FakeLeaf(fileA, cm4, "preview");
  workspace.leaves = [srcLeaf, readLeaf, leafB];
  workspace.activeLeaf = srcLeaf;
  workspace.emit("active-leaf-change", srcLeaf);
  cm3.dispatch({ selection: EditorSelection.single(3), userEvent: "select.pointer" });
  assert.equal(notes.caret!("Notes/A.md"), 3);
  workspace.activeLeaf = readLeaf;
  workspace.emit("active-leaf-change", readLeaf);
  assert.equal(notes.caret!("Notes/A.md"), null);
  workspace.activeLeaf = leafB;
  workspace.emit("active-leaf-change", leafB);
  assert.equal(notes.caret!("Notes/A.md"), null);

  life.end();
});

test("caretLayer exports a valid CodeMirror extension without obsidian", () => {
  const state = EditorState.create({ doc: "abc", extensions: [caretLayer] });
  assert.equal(caretOf({ state })?.at, null);
});
