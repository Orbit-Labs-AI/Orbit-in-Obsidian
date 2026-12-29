import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { history, undo as cmUndo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";

import type { AskedPassage } from "../../../src/contracts/alphaino.ts";
import type { NoteEditStep, NoteMark, NoteMarkHost, NoteViewMode } from "../../../src/contracts/editor.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { createKeptPassage, findReadingRanges, HIGHLIGHT_NAME, MARK_CLASS, resolveMarks, syncDocumentHighlights } from "../../../src/modules/alphaino/kept-passage.ts";
import { mount, state, type Child, type Ground, type Life, type Live, type Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";

class FakeNoteHost implements NoteMarkHost {
  readonly note: string;
  readonly pane: string;
  readonly mode: NoteViewMode;
  #text: string;
  #version = Symbol("v");
  #marks: readonly NoteMark[] = [];
  readonly #listeners = new Set<(changed: readonly { readonly from: number; readonly to: number }[], step: NoteEditStep) => void>();
  setCalls = 0;

  constructor(note: string, pane: string, mode: NoteViewMode, text: string) {
    this.note = note;
    this.pane = pane;
    this.mode = mode;
    this.#text = text;
  }

  get text(): string { return this.#text; }
  get length(): number { return this.#text.length; }
  get version(): symbol { return this.#version; }
  get marks(): readonly NoteMark[] { return this.#marks; }

  set(marks: readonly NoteMark[], version: symbol): boolean {
    assert.equal(version, this.#version, "must pass current host version");
    this.setCalls += 1;
    this.#marks = [...marks];
    return true;
  }

  slice(from: number, to: number): string {
    return this.#text.slice(from, to);
  }

  visible() { return [{ from: 0, to: this.#text.length }]; }
  rectOf() { return null; }
  scrollTo() {}
  onViewport() { return () => {}; }
  onChange(listener: (changed: readonly { readonly from: number; readonly to: number }[], step: NoteEditStep) => void) {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  replace(next: string): void {
    const oldLen = this.#text.length;
    this.#text = next;
    this.#version = Symbol("v");
    const step: NoteEditStep = { mapPos: p => p, get invertedDesc() { return step; } };
    for (const fn of [...this.#listeners]) fn([{ from: 0, to: Math.max(oldLen, next.length) }], step);
  }
}

function makePassage(path: string, note: string, blockIndex: number): AskedPassage {
  const tree = parse(note);
  const block = tree.roots[blockIndex]!;
  const key = `file:${path.replace(/[^a-z0-9]/gi, "").toLowerCase()}` as `file:${string}`;
  const place = placeOf(tree, key, spotOf([block]));
  const span = tree.locate(block);
  return { path, place, words: note.slice(span.from, span.to) };
}

test("marks live and source panes, second window, late-opened pane, moves with typing, vanishes on delete and returns on undo", { tags: ["alphaino.kept-passage"] }, () => {
  const NOTE = "Notes/Harbour.md";
  const initial = "# Harbour fees\n\nThe fee rises with the tide, but nobody has said by how much.\n\nTwelve boats lie here.\n";
  const passage = makePassage(NOTE, initial, 1);

  const kept = createKeptPassage();
  const paneLive = new FakeNoteHost(NOTE, "win1:pane1", "live", initial);
  const paneSource = new FakeNoteHost(NOTE, "win2:pane2", "source", initial);
  const otherNote = new FakeNoteHost("Notes/Tide.md", "win1:pane3", "live", "# Tide\n\nHigh at noon.\n");

  const stop1 = kept.marks.watch(paneLive);
  const stop2 = kept.marks.watch(paneSource);
  const stop3 = kept.marks.watch(otherNote);

  const firstOf = (pane: FakeNoteHost): NoteMark => {
    assert.equal(pane.marks.length, 1);
    return pane.marks[0]!;
  };
  assert.equal(paneLive.marks.length, 0);
  assert.equal(paneSource.marks.length, 0);

  const unmark = kept.passages.mark([passage]);
  const liveMark0 = firstOf(paneLive);
  const sourceMark0 = firstOf(paneSource);
  assert.equal(otherNote.marks.length, 0);
  assert.equal(liveMark0.className, MARK_CLASS);
  assert.equal(paneLive.slice(liveMark0.from, liveMark0.to), "The fee rises with the tide, but nobody has said by how much.");
  assert.equal(paneSource.slice(sourceMark0.from, sourceMark0.to), "The fee rises with the tide, but nobody has said by how much.");

  const paneLater = new FakeNoteHost(NOTE, "win2:pane4", "live", initial);
  const stop4 = kept.marks.watch(paneLater);
  const laterMark = firstOf(paneLater);
  assert.equal(laterMark.from, liveMark0.from);

  const inserted = "# Harbour fees\n\nAdded preamble paragraph.\n\nThe fee rises with the tide, but nobody has said by how much.\n\nTwelve boats lie here.\n";
  paneLive.replace(inserted);
  const liveMark1 = firstOf(paneLive);
  assert.equal(paneLive.slice(liveMark1.from, liveMark1.to), "The fee rises with the tide, but nobody has said by how much.");
  assert.ok(liveMark1.from > laterMark.from);

  const changed = "# Harbour fees\n\nAdded preamble paragraph.\n\nThe fee rises with the winter tide, but nobody has said by how much.\n\nTwelve boats lie here.\n";
  paneLive.replace(changed);
  const liveMark2 = firstOf(paneLive);
  assert.equal(paneLive.slice(liveMark2.from, liveMark2.to), "The fee rises with the winter tide, but nobody has said by how much.");

  const deleted = "# Harbour fees\n\nAdded preamble paragraph.\n\nTwelve boats lie here.\n";
  paneLive.replace(deleted);
  assert.equal(paneLive.marks.length, 0);

  paneLive.replace(inserted);
  const liveMark3 = firstOf(paneLive);
  assert.equal(paneLive.slice(liveMark3.from, liveMark3.to), "The fee rises with the tide, but nobody has said by how much.");

  // Ending the chat's mark removes it across all panes
  unmark();
  assert.deepEqual(paneLive.marks, []);
  assert.deepEqual(paneSource.marks, []);
  assert.deepEqual(paneLater.marks, []);

  // Re-mark and dispose module: clears everything and ignores later marks
  kept.passages.mark([passage]);
  assert.equal(paneLive.marks.length, 1);
  kept.dispose();
  assert.deepEqual(paneLive.marks, []);
  assert.deepEqual(paneSource.marks, []);
  assert.deepEqual(paneLater.marks, []);

  stop1();
  stop2();
  stop3();
  stop4();
});

test("only same and changed passages are marked; unsure and gone produce no marks", { tags: ["alphaino.kept-passage"] }, () => {
  const NOTE = "Notes/Dup.md";
  const single = "# One\n\nThe tide turns at dusk.\n";
  const passage = makePassage(NOTE, single, 1);
  assert.equal(resolveMarks(single, [passage]).length, 1);

  const duplicate = "# Intro\n\nBefore.\n\n# One\n\nThe tide turns at dusk.\n\n# One\n\nThe tide turns at dusk.\n\n# Outro\n\nAfter.\n";
  const foundDuplicate = resolveMarks(duplicate, [passage]);
  assert.deepEqual(foundDuplicate, [], "ambiguous (unsure) passage must not be marked");

  const gone = "# Copy\n\nCompletely unrelated text about mountain weather.\n";
  assert.deepEqual(resolveMarks(gone, [passage]), []);
});

test("CodeMirror EditorState with history undo updates marks on edit, delete and undo without modifying note text", { tags: ["alphaino.kept-passage"] }, () => {
  const NOTE = "Notes/Harbour.md";
  const initial = "# Harbour fees\n\nThe fee rises with the tide, but nobody has said by how much.\n\nTwelve boats lie here.\n";
  const passage = makePassage(NOTE, initial, 1);
  const kept = createKeptPassage();

  let editorState = EditorState.create({ doc: initial, extensions: [history()] });
  let currentMarks: readonly NoteMark[] = [];
  let version = Symbol("cm");
  const listeners = new Set<(changed: readonly { readonly from: number; readonly to: number }[], step: NoteEditStep) => void>();
  const dispatch = (tr: ReturnType<EditorState["update"]>) => {
    editorState = tr.state;
    if (tr.docChanged) {
      version = Symbol("cm");
      const changed: { readonly from: number; readonly to: number }[] = [];
      tr.changes.iterChangedRanges((_a, _b, from, to) => changed.push({ from, to }));
      for (const fn of [...listeners]) fn(changed, tr.changes.desc);
    }
  };
  const cmHost: NoteMarkHost = {
    note: NOTE,
    pane: "cm-1",
    mode: "live",
    get length() { return editorState.doc.length; },
    get version() { return version; },
    set(marks, v) { assert.equal(v, version); currentMarks = marks; return true; },
    slice: (from, to) => editorState.doc.sliceString(from, to),
    visible: () => [{ from: 0, to: editorState.doc.length }],
    rectOf: () => null,
    scrollTo: () => {},
    onViewport: () => () => {},
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const marksNow = (): readonly NoteMark[] => currentMarks;

  const stopWatch = kept.marks.watch(cmHost);
  const unmark = kept.passages.mark([passage]);
  assert.equal(marksNow().length, 1);
  const startFrom = marksNow()[0]!.from;
  const startTo = marksNow()[0]!.to;
  assert.equal(editorState.doc.toString(), initial, "marking never touches the note text");

  dispatch(editorState.update({ changes: { from: 0, insert: "Prefix line\n\n" } }));
  assert.equal(marksNow().length, 1);
  assert.equal(marksNow()[0]!.from, startFrom + 13);
  assert.equal(editorState.doc.sliceString(marksNow()[0]!.from, marksNow()[0]!.to), "The fee rises with the tide, but nobody has said by how much.");

  dispatch(editorState.update({ changes: { from: marksNow()[0]!.from, to: marksNow()[0]!.to, insert: "" } }));
  assert.equal(marksNow().length, 0);

  assert.equal(cmUndo({ state: editorState, dispatch }), true);
  assert.equal(marksNow().length, 1);
  assert.equal(marksNow()[0]!.from, startFrom + 13);
  assert.equal(marksNow()[0]!.to, startTo + 13);

  unmark();
  assert.equal(marksNow().length, 0);
  stopWatch();
});

test("Reading view highlights via CSS.highlights across panes and windows, clears cleanly, and is a no-op when CSS.highlights is missing", { tags: ["alphaino.kept-passage"] }, async (t: TestContext) => {
  const host1 = domHost();
  const host2 = domHost();
  t.after(() => { host1.dispose(); host2.dispose(); });

  const NOTE = "Notes/Harbour.md";
  const md = "# Harbour fees\n\nThe fee rises with the **tide**, but nobody has said by how much.\n\nTwelve boats lie here.\n";
  const passage = makePassage(NOTE, md, 1);

  const installFakeHighlightApi = (win: Window) => {
    const map = new Map<string, { readonly ranges: AbstractRange[] }>();
    class FakeHighlight {
      readonly ranges: AbstractRange[];
      constructor(...ranges: AbstractRange[]) { this.ranges = ranges; }
    }
    class FakeStaticRange {
      readonly startContainer: Node;
      readonly startOffset: number;
      readonly endContainer: Node;
      readonly endOffset: number;
      readonly collapsed: boolean;
      constructor(init: { startContainer: Node; startOffset: number; endContainer: Node; endOffset: number }) {
        this.startContainer = init.startContainer;
        this.startOffset = init.startOffset;
        this.endContainer = init.endContainer;
        this.endOffset = init.endOffset;
        this.collapsed = init.startContainer === init.endContainer && init.startOffset === init.endOffset;
      }
    }
    Object.defineProperty(win, "CSS", { value: { highlights: map }, configurable: true });
    Object.defineProperty(win, "Highlight", { value: FakeHighlight, configurable: true });
    Object.defineProperty(win, "StaticRange", { value: FakeStaticRange, configurable: true });
    return map;
  };

  const makeReadingPaneDom = (doc: Document) => {
    const wrap = doc.createElement("div");
    const top = doc.createElement("div");
    top.className = "orbit orbit-note-top";
    const slot = doc.createElement("div");
    slot.className = "orbit orbit-note-top-slot";
    top.append(slot);
    const content = doc.createElement("div");
    content.className = "view-content";
    const reading = doc.createElement("div");
    reading.className = "markdown-reading-view";
    Object.defineProperty(reading, "getClientRects", { value: () => [{ width: 400, height: 600 }], configurable: true });
    const sizer = doc.createElement("div");
    sizer.className = "markdown-preview-sizer";
    const h1 = doc.createElement("h1");
    h1.textContent = "Harbour fees";
    const p1 = doc.createElement("p");
    p1.append(doc.createTextNode("The fee rises with the "));
    const strong = doc.createElement("strong");
    strong.textContent = "tide";
    p1.append(strong, doc.createTextNode(", but nobody has said by how much."));
    const p2 = doc.createElement("p");
    p2.textContent = "Twelve boats lie here.";
    sizer.append(h1, p1, p2);
    reading.append(sizer);
    content.append(reading);
    wrap.append(top, content);
    doc.body.append(wrap);
    return { slot, sizer, reading, p1 };
  };

  // 1. Missing CSS.highlights does nothing and never throws
  const paneNoApi = makeReadingPaneDom(host1.win.document);
  const rangesDirect = findReadingRanges(paneNoApi.sizer, md, [passage]);
  assert.equal(rangesDirect.length, 1);
  assert.doesNotThrow(() => syncDocumentHighlights(host1.win.document, rangesDirect));
  paneNoApi.sizer.closest("div")?.parentElement?.remove();

  // 2. With CSS.highlights in two windows + two panes in window 1
  const map1 = installFakeHighlightApi(host1.win);
  const map2 = installFakeHighlightApi(host2.win);
  const w1p1 = makeReadingPaneDom(host1.win.document);
  const w1p2 = makeReadingPaneDom(host1.win.document);
  const w2p1 = makeReadingPaneDom(host2.win.document);

  type Setup = (path: Live<string>, ground: Ground, life: Life) => () => Child;
  const panes = [
    { slot: w1p1.slot, host: host1, path: state(NOTE) },
    { slot: w1p2.slot, host: host1, path: state(NOTE) },
    { slot: w2p1.slot, host: host2, path: state(NOTE) },
  ];
  let noteText = md;
  const fakeScreens = {
    notes: {
      picked: () => null,
      text: async () => noteText,
      show: async () => {},
    },
    noteTop(setup: Setup) {
      const ends = panes.map(p => {
        const viewLife = p.host.life.child();
        const render = setup(p.path, p.host.ground, viewLife);
        const mounted = mount(p.host.host, p.slot, render);
        return () => { mounted.end(); viewLife.end(); };
      });
      return () => { for (const stop of ends) stop(); };
    },
  } as unknown as Screens;

  const kept = createKeptPassage(() => fakeScreens);
  const unmark = kept.passages.mark([passage]);
  await new Promise(done => setTimeout(done, 30));
  host1.flushFrames();
  host2.flushFrames();

  const hl1 = map1.get(HIGHLIGHT_NAME);
  const hl2 = map2.get(HIGHLIGHT_NAME);
  assert.ok(hl1, "window 1 has CSS highlight");
  assert.equal(hl1.ranges.length, 2, "both Reading panes in window 1 are highlighted together");
  assert.ok(hl2, "window 2 has CSS highlight");
  assert.equal(hl2.ranges.length, 1, "Reading pane in window 2 is highlighted independently");

  // Verify the range covers text across inline <strong> formatting
  const r = hl2.ranges[0]!;
  assert.equal((r.startContainer as Text).data.slice(r.startOffset), "The fee rises with the ");
  assert.equal((r.endContainer as Text).data.slice(0, r.endOffset), ", but nobody has said by how much.");

  // Closing the mark removes highlights from both windows
  unmark();
  await new Promise(done => setTimeout(done, 20));
  assert.equal(map1.has(HIGHLIGHT_NAME), false);
  assert.equal(map2.has(HIGHLIGHT_NAME), false);

  // Re-mark then dispose clears everything
  kept.passages.mark([passage]);
  await new Promise(done => setTimeout(done, 30));
  assert.equal(map1.has(HIGHLIGHT_NAME), true);
  kept.dispose();
  assert.equal(map1.has(HIGHLIGHT_NAME), false);
  assert.equal(map2.has(HIGHLIGHT_NAME), false);
});

test("kept-passage stylesheet defines underline beside theme-variable background color inside @layer orbit.parts", { tags: ["alphaino.kept-passage"] }, () => {
  const orbitRoot = resolve(import.meta.dirname, "../../..");
  const cssText = readFileSync(resolve(orbitRoot, "src/modules/alphaino/kept-passage.css"), "utf8");
  assert.match(cssText, /^@layer orbit\.parts \{/);
  assert.match(cssText, /\.orbit-asked-passage[\s\S]*text-decoration-line:\s*underline/);
  assert.match(cssText, /::highlight\(orbit-asked-passage\)[\s\S]*text-decoration-line:\s*underline/);
  assert.doesNotMatch(cssText, /#[0-9a-f]{3,8}\b/i);
});

test("the invisible watch root stays hidden in the note top where the shell mounts it", { tags: ["alphaino.kept-passage"] }, () => {
  const orbitRoot = resolve(import.meta.dirname, "../../..");
  const cssText = readFileSync(resolve(orbitRoot, "src/modules/alphaino/kept-passage.css"), "utf8");
  assert.doesNotMatch(cssText, /orbit-note-top-slot/);
  assert.match(cssText, /\.orbit-note-top:has\(> orbit-root \.orbit-kept-passage-watch\)\s*\{\s*display:\s*none/);
});
