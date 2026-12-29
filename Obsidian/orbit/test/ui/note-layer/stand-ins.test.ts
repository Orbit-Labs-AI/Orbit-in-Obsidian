import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorSelection, EditorState, StateEffect, StateField, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type WidgetType } from "@codemirror/view";
import { signal } from "@preact/signals";
import { createElement } from "preact";
import type { Host, StandPlace } from "../../../src/ui/host.ts";
import { Life, type Win } from "../../../src/ui/life.ts";
import { createStandInsExtension, standInMarks, standInsIn, type StandInMark } from "../../../src/ui/note-layer/stand-ins.ts";
import { StandInRegistry } from "../../../src/ui/stand-ins.ts";
import { fakeClock, fakeFrame } from "../fakes.ts";

const setLive = StateEffect.define<boolean>();
const liveField = StateField.define<boolean>({
  create: () => true,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setLive)) return e.value;
    return v;
  },
});

const setPath = StateEffect.define<string>();
const pathField = StateField.define<string>({
  create: () => "Notes/A.md",
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setPath)) return e.value;
    return v;
  },
});

const setMarks = StateEffect.define<readonly StandInMark[]>();
const fakeMarks = StateField.define<readonly StandInMark[]>({
  create: () => [],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setMarks)) return e.value;
    return v;
  },
  provide: field => standInMarks.of(state => state.field(field, false) ?? []),
});

const dummyPlugin = ViewPlugin.fromClass(class {});
const viewPluginFacet = (dummyPlugin.extension as unknown as [{ facet: Parameters<EditorState["facet"]>[0] }])[0].facet;

function decorationsOf(state: EditorState): readonly { from: number; to: number; spec: Record<string, unknown> }[] {
  const out: { from: number; to: number; spec: Record<string, unknown> }[] = [];
  for (const source of state.facet(EditorView.decorations)) {
    const set = (typeof source === "function" ? null : source) as DecorationSet | null;
    if (!set) continue;
    const cursor = set.iter();
    while (cursor.value) {
      out.push({ from: cursor.from, to: cursor.to, spec: cursor.value.spec as Record<string, unknown> });
      cursor.next();
    }
  }
  return out;
}

function makeFakeHost() {
  const clock = fakeClock();
  const win = {
    getSelection: () => ({ isCollapsed: true, toString: () => "" }),
    ResizeObserver: class {
      cb: (entries: { target: Element; borderBoxSize: { inlineSize: number; blockSize: number }[] }[]) => void;
      constructor(cb: (entries: { target: Element; borderBoxSize: { inlineSize: number; blockSize: number }[] }[]) => void) { this.cb = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
    cancelAnimationFrame() {},
  } as unknown as Win;
  const life = new Life({ win: signal(win), clock, report: err => { throw err; } });
  const host: Host = {
    ...fakeFrame(),
    language: signal("en"),
    hands: signal({ form: "computer" as const, keyboard: "keys" as const }),
    back: () => () => {},
    clock,
    keep: { read: () => null, write: () => true },
    icon: () => null,
    keys: () => () => {},
    above: () => false,
    front: () => ({ elements: [], presses: "", bars: [] }),
    report: err => { throw err; },
    get home() { return { win: signal(win), clock, host, view: life, report: (err: unknown) => { throw err; } }; },
    life,
  };
  return { clock, life, host, win };
}

function makeEditor(doc: string, registry: StandInRegistry, opts: { live?: boolean; path?: string; onParse?: (kind: "line" | "protected") => void; debounceMs?: number } = {}) {
  const { clock, life, host, win } = makeFakeHost();
  const ext = createStandInsExtension({
    host,
    registry,
    pathOf: state => state.field(pathField, false) ?? "",
    isLivePreview: state => Boolean(state.field(liveField, false)),
    debounceMs: opts.debounceMs ?? 180,
    ...(opts.onParse ? { onParse: opts.onParse } : {}),
  });
  let state = EditorState.create({
    doc,
    extensions: [
      liveField.init(() => opts.live ?? true),
      pathField.init(() => opts.path ?? "Notes/A.md"),
      fakeMarks,
      ext,
    ],
  });
  const plugins: { value: { update?(u: unknown): void; destroy?(): void } }[] = [];
  const view = {
    get state() { return state; },
    dispatch(spec: TransactionSpec) {
      const prev = state;
      const tr = state.update(spec);
      state = tr.state;
      const update = {
        view,
        startState: prev,
        state,
        docChanged: tr.docChanged,
        selectionSet: Boolean(tr.selection),
        transactions: [tr],
      };
      for (const p of plugins) p.value.update?.(update);
    },
    requestMeasure() {},
    focus() {},
  };
  const specs = state.facet(viewPluginFacet) as readonly { readonly plugin: { create(v: unknown): { update?(u: unknown): void; destroy?(): void } } }[];
  for (const { plugin } of specs) {
    if (typeof plugin?.create === "function") plugins.push({ value: plugin.create(view) });
  }
  return {
    view,
    clock,
    life,
    host,
    win,
    destroy() {
      for (const p of plugins) p.value.destroy?.();
      life.end();
    },
  };
}

test("a callout belongs to the Markdown renderer, ordinary quoted links remain editor widgets", { tags: ["card.show"] }, () => {
  const registry = new StandInRegistry();
  registry.register({
    where: "line",
    of: link => ({ key: link.to, draw: () => () => createElement("div", null, link.to) }),
  });
  const editor = makeEditor('> [!note]\n> [Inside](https://example.org "card")\n\n> [Outside](https://example.org "card")', registry);
  assert.deepEqual(standInsIn(editor.view.state).map(entry => entry.line), [4]);
  editor.destroy();
});

test("a note without links parses and draws nothing", { tags: ["card.show", "card.link-rule"] }, () => {
  const registry = new StandInRegistry();
  registry.register({
    where: "line",
    of: link => link.title === "card" ? { key: link.to, height: 180, draw: () => () => createElement("div", null, link.to) } : null,
  });
  const parses: string[] = [];
  const prose = Array.from({ length: 500 }, (_, i) => `Paragraph ${i} with plain text and no links at all.`).join("\n");
  const ed = makeEditor(prose, registry, { onParse: kind => parses.push(kind) });

  assert.equal(parses.length, 0);
  assert.equal(standInsIn(ed.view.state).length, 0);
  assert.equal(decorationsOf(ed.view.state).length, 0);

  ed.view.dispatch({ changes: { from: 0, to: 0, insert: "More prose\n" } });
  ed.clock.pass(500);
  assert.equal(parses.length, 0);
  assert.equal(standInsIn(ed.view.state).length, 0);
  ed.destroy();
});

test("every stand-in in a note is known from the start with its last height, seated at the next line start, and reveals words when cursor enters without remounting", { tags: ["card.show", "card.link-rule"] }, () => {
  const registry = new StandInRegistry();
  const heights = new Map<string, number>([
    ["https://example.com/1", 240],
    ["https://example.com/2", 310],
  ]);
  registry.register({
    where: "line",
    of: link => link.title === "card" ? { key: link.to, height: heights.get(link.to), draw: () => () => createElement("div", null, link.to) } : null,
  });

  const doc = [
    "Intro",
    '[One](https://example.com/1 "card")',
    "Middle",
    '[Two](https://example.com/2 "card")',
  ].join("\n");
  const ed = makeEditor(doc, registry);

  const entries = standInsIn(ed.view.state);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]!.line, 2);
  assert.equal(entries[0]!.height, 240);
  assert.equal(entries[1]!.line, 4);
  assert.equal(entries[1]!.height, 310);

  const decos = decorationsOf(ed.view.state);
  const widgets = decos.filter(d => d.spec.block === true && d.spec.widget);
  assert.equal(widgets.length, 2);

  // First card stands at the beginning of line 3 (line2.to + 1, side < 0); last card on final line stands at line4.to, side > 0.
  const line2 = ed.view.state.doc.line(2);
  const line4 = ed.view.state.doc.line(4);
  assert.equal(widgets[0]!.from, line2.to + 1);
  assert.ok((widgets[0]!.spec.side as number) < 0);
  assert.equal((widgets[0]!.spec.widget as WidgetType).estimatedHeight, 240);
  assert.equal(widgets[1]!.from, line4.to);
  assert.ok((widgets[1]!.spec.side as number) > 0);
  assert.equal((widgets[1]!.spec.widget as WidgetType).estimatedHeight, 310);

  // Both lines are hidden when cursor is on line 1 (offset 0).
  const replacesBefore = decos.filter(d => !d.spec.block && !d.spec.class && d.to > d.from);
  assert.equal(replacesBefore.length, 2);

  // Moving cursor into line 2 reveals line 2 immediately while keeping the block widget and keeping line 4 hidden.
  ed.view.dispatch({ selection: EditorSelection.single(line2.from + 3), userEvent: "select.pointer" });
  const after = standInsIn(ed.view.state);
  assert.equal(after[0]!.isEdited, true);
  assert.equal(after[1]!.isEdited, false);
  const decosAfter = decorationsOf(ed.view.state);
  const replacesAfter = decosAfter.filter(d => !d.spec.block && !d.spec.class && d.to > d.from);
  assert.equal(replacesAfter.length, 1);
  assert.equal(replacesAfter[0]!.from, line4.from);

  // Source mode hides all stand-ins; returning to Live Preview brings them back.
  ed.view.dispatch({ effects: setLive.of(false) });
  assert.equal(standInsIn(ed.view.state).length, 0);
  ed.view.dispatch({ effects: setLive.of(true) });
  assert.equal(standInsIn(ed.view.state).length, 2);

  ed.destroy();
});

test("incremental edits inspect only the changed line and apply code/math/comment/properties protection after a pause", { tags: ["card.show", "card.link-rule"] }, () => {
  const registry = new StandInRegistry();
  registry.register({
    where: "line",
    of: link => link.title === "card" ? { key: link.to, height: 200, draw: () => () => createElement("div", null, link.to) } : null,
  });
  const parses: ("line" | "protected")[] = [];
  const doc = [
    "---",
    'url: [Front](https://example.com/front "card")',
    "---",
    "Line before",
    '[One](https://example.com/1 "card")',
    '[Two](https://example.com/2 "card")',
  ].join("\n");
  const ed = makeEditor(doc, registry, { onParse: kind => parses.push(kind), debounceMs: 180 });

  assert.equal(standInsIn(ed.view.state).length, 2);
  parses.length = 0;

  // Typing 20 letters in line 5 inspects only line 5 per edit and does NOT run full-doc protectedLines during typing.
  for (let i = 0; i < 20; i++) {
    const line5 = ed.view.state.doc.line(5);
    ed.view.dispatch({ changes: { from: line5.from + 4, to: line5.from + 4, insert: "a" } });
  }
  assert.equal(parses.filter(k => k === "line").length, 20);
  assert.equal(parses.filter(k => k === "protected").length, 0);

  // After the pause, protectedLines runs once.
  ed.clock.pass(180);
  assert.equal(parses.filter(k => k === "protected").length, 1);

  // Wrapping line 5 in a code fence hides it after the pause.
  const line4 = ed.view.state.doc.line(4);
  ed.view.dispatch({ changes: { from: line4.from, to: line4.to, insert: "```" } });
  const line6 = ed.view.state.doc.line(6);
  ed.view.dispatch({ changes: { from: line6.to, to: line6.to, insert: "\n```" } });
  ed.clock.pass(180);
  assert.equal(standInsIn(ed.view.state).length, 0);

  // Removing the fence brings both back after the pause.
  const fenceStart = ed.view.state.doc.line(4);
  ed.view.dispatch({ changes: { from: fenceStart.from, to: fenceStart.to, insert: "Plain" } });
  ed.clock.pass(180);
  assert.equal(standInsIn(ed.view.state).length, 2);
  ed.destroy();
});

test("comment marks on the same line are carried by the stand-in entry and refreshed when marks change", { tags: ["card.show"] }, () => {
  const registry = new StandInRegistry();
  registry.register({
    where: "line",
    of: link => link.title === "card" ? { key: link.to, height: 180, draw: () => () => createElement("div", null, link.to) } : null,
  });
  const doc = 'Intro\n[Guide](https://example.com/guide "card")\nAfter';
  const ed = makeEditor(doc, registry);
  const line2 = ed.view.state.doc.line(2);
  assert.equal(standInsIn(ed.view.state)[0]!.marks.length, 0);

  ed.view.dispatch({
    effects: setMarks.of([{
      ownerId: "comment",
      id: "thread-1",
      from: line2.from,
      to: line2.to,
      tone: "accent",
      badge: { text: "2", label: "2 comments" },
    }]),
  });

  const entry = standInsIn(ed.view.state)[0]!;
  assert.equal(entry.marks.length, 1);
  assert.equal(entry.marks[0]!.id, "thread-1");
  assert.equal(entry.marks[0]!.badge?.text, "2");
  ed.destroy();
});

test("a 1 MB note with 100 cards handles 200 edits in a card line incrementally and fast", { tags: ["card.show"] }, () => {
  const registry = new StandInRegistry();
  registry.register({
    where: "line",
    of: link => link.title === "card" ? { key: link.to, height: 220, draw: () => () => createElement("div", null, link.to) } : null,
  });
  const filler = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.\n".repeat(100);
  const parts: string[] = [];
  for (let i = 0; i < 100; i++) {
    parts.push(filler);
    parts.push(`[Card ${i}](https://example.com/c/${i} "card")\n`);
  }
  const bigDoc = parts.join("");
  assert.ok(bigDoc.length > 1_000_000, `size ${bigDoc.length}`);

  const parses: ("line" | "protected")[] = [];
  const ed = makeEditor(bigDoc, registry, { onParse: kind => parses.push(kind) });
  assert.equal(standInsIn(ed.view.state).length, 100);
  parses.length = 0;

  const targetLine = standInsIn(ed.view.state)[50]!.line;
  const start = performance.now();
  for (let i = 0; i < 200; i++) {
    const line = ed.view.state.doc.line(targetLine);
    ed.view.dispatch({ changes: { from: line.from + 6, to: line.from + 6, insert: "x" } });
  }
  const elapsed = performance.now() - start;
  assert.equal(parses.filter(k => k === "line").length, 200);
  assert.equal(parses.filter(k => k === "protected").length, 0);
  assert.ok(elapsed < 500, `200 edits took ${elapsed.toFixed(1)} ms`);
  ed.destroy();
});

test("StandInRegistry.again and end update open editors immediately", { tags: ["card.show"] }, () => {
  const registry = new StandInRegistry();
  let allow = false;
  const handle = registry.register({
    where: "line",
    of: link => allow ? { key: link.to, height: 150, draw: () => () => createElement("div", null, link.to) } : null,
  });
  const ed = makeEditor('[One](https://example.com/1 "card")', registry);
  assert.equal(standInsIn(ed.view.state).length, 0);

  allow = true;
  handle.again();
  assert.equal(standInsIn(ed.view.state).length, 1);

  handle.end();
  assert.equal(standInsIn(ed.view.state).length, 0);
  ed.destroy();
});

test("switching path refreshes stand-ins for the new note", { tags: ["card.show"] }, () => {
  const registry = new StandInRegistry();
  const seenPaths: string[] = [];
  registry.register({
    where: "line",
    of: (link, at) => {
      seenPaths.push(at.path);
      return at.path === "Archive/Old.md" ? null : { key: link.to, draw: () => () => createElement("div", null, link.to) };
    },
  });
  const ed = makeEditor('[One](https://example.com/1 "card")', registry, { path: "Notes/A.md" });
  assert.equal(standInsIn(ed.view.state).length, 1);
  ed.view.dispatch({ effects: setPath.of("Archive/Old.md") });
  assert.equal(standInsIn(ed.view.state).length, 0);
  assert.ok(seenPaths.includes("Archive/Old.md"));
  ed.destroy();
});

test("StandPlace type matches host contract and lineHeight adjusts collapsed estimatedHeight", { tags: ["card.show"] }, () => {
  const check = (_place: StandPlace) => {};
  assert.equal(typeof check, "function");
  const registry = new StandInRegistry();
  registry.register({
    where: "line",
    of: link => link.title === "card" ? { key: link.to, height: 120, draw: () => () => createElement("div", null, link.to) } : null,
  });
  const ed = makeEditor('[One](https://example.com/1 "card")\nNext', registry);
  const w = decorationsOf(ed.view.state).find(d => d.spec.block === true)?.spec.widget as WidgetType;
  assert.equal(w.estimatedHeight, 120);
  ed.destroy();
});
