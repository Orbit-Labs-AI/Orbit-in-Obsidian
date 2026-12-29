import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { history, undo } from "@codemirror/commands";
import { Compartment, EditorState, Text, type Extension, type StateField, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type WidgetType } from "@codemirror/view";
import { installObsidianStub } from "./obsidian-stub.ts";
import type {
  ContributedNoteMarks,
  ContributedNotePanels,
  NoteMarkClick,
  NoteMarkHost,
  NotePanelContext,
  NotePanelHost,
  NotePickRun,
  PicksUpdate,
} from "../../../src/contracts/editor.ts";
import type { Trigger } from "../../../src/ui/rich-field/types.ts";

installObsidianStub();
const { EditorCalls } = await import("../../../src/ui/rich-field/editor-calls.ts");

const { editorInfoField, editorLivePreviewField, Platform } = await import("../../../src/ui/rich-field/internals.ts");
const { createNoteHost } = await import("../../../src/ui/rich-field/note-host.ts");
const { paragraphAt } = await import("../../../src/ui/rich-field/paragraph.ts");
const { addPicks, picksOf } = await import("../../../src/ui/rich-field/picks.ts");
const { choose } = await import("../../../src/ui/rich-field/triggers.ts");

const dummyPlugin = ViewPlugin.fromClass(class {});
const viewPluginFacet = (dummyPlugin.extension as unknown as [{ facet: Parameters<EditorState["facet"]>[0] }])[0].facet;

class MiniNode {
  nodeType: number;
  parentNode: MiniEl | null = null;
  ownerDocument: MiniDoc;
  data = "";
  constructor(nodeType: number, doc: MiniDoc) {
    this.nodeType = nodeType;
    this.ownerDocument = doc;
  }
  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? this.parentNode.childNodes[i + 1] ?? null : null;
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
}

class MiniText extends MiniNode {
  constructor(text: string, doc: MiniDoc) {
    super(3, doc);
    this.data = text;
  }
  get textContent(): string {
    return this.data;
  }
  set textContent(v: string) {
    this.data = v;
  }
}

class MiniEl extends MiniNode {
  readonly tagName: string;
  readonly childNodes: MiniNode[] = [];
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<string, Set<(e: MiniEvent) => void>>();
  readonly classes = new Set<string>();
  type = "";
  tabIndex = 0;
  contentEditable = "inherit";
  title = "";
  rect: DOMRect = {
    x: 12,
    y: 24,
    left: 12,
    right: 92,
    top: 24,
    bottom: 44,
    width: 80,
    height: 20,
    toJSON() {
      return { x: 12, y: 24, left: 12, right: 92, top: 24, bottom: 44, width: 80, height: 20 };
    },
  };

  constructor(tag: string, doc: MiniDoc) {
    super(1, doc);
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return [...this.classes].join(" ");
  }
  set className(value: string) {
    this.classes.clear();
    for (const part of value.split(/\s+/).filter(Boolean)) this.classes.add(part);
  }

  readonly classList = {
    add: (...names: string[]) => {
      for (const n of names) this.classes.add(n);
    },
    remove: (...names: string[]) => {
      for (const n of names) this.classes.delete(n);
    },
    contains: (name: string) => this.classes.has(name),
  };

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get textContent(): string {
    return this.childNodes.map(c => (c instanceof MiniText ? c.data : (c as MiniEl).textContent)).join("");
  }
  set textContent(value: string) {
    for (const child of [...this.childNodes]) child.parentNode = null;
    this.childNodes.length = 0;
    if (value) this.appendChild(this.ownerDocument.createTextNode(value));
  }

  appendChild<T extends MiniNode>(node: T): T {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore<T extends MiniNode>(node: T, ref: MiniNode | null): T {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    const idx = ref ? this.childNodes.indexOf(ref) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, node);
    else this.childNodes.push(node);
    return node;
  }

  removeChild<T extends MiniNode>(node: T): T {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentNode = null;
    }
    return node;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  addEventListener(type: string, fn: (e: MiniEvent) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: (e: MiniEvent) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event: MiniEvent): boolean {
    event.target ??= this;
    let cur: MiniEl | null = this;
    while (cur && !event.propagationStopped) {
      for (const fn of [...(cur.listeners.get(event.type) ?? [])]) fn(event);
      cur = cur.parentNode;
    }
    return !event.defaultPrevented;
  }

  contains(other: MiniNode | null): boolean {
    let cur: MiniNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  matches(selector: string): boolean {
    for (const part of selector.split(",").map(s => s.trim()).filter(Boolean)) {
      const withoutAttrs = part.replace(/\[[^\]]*\]/g, "");
      const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(withoutAttrs);
      const classMatches = [...withoutAttrs.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
      const attrMatches = [...part.matchAll(/\[([a-zA-Z0-9_-]+)(?:=['"]([^'"]*)['"])?\]/g)];
      if (!tagMatch && !classMatches.length && !attrMatches.length) continue;
      if (tagMatch && this.tagName !== tagMatch[1]!.toUpperCase()) continue;
      if (classMatches.some(m => !this.classes.has(m[1]!))) continue;
      if (attrMatches.some(m => {
        const name = m[1]!;
        if (!this.attrs.has(name)) return true;
        return m[2] !== undefined && this.attrs.get(name) !== m[2];
      })) continue;
      return true;
    }
    return false;
  }

  closest(selector: string): MiniEl | null {
    let cur: MiniEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelector(selector: string): MiniEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): MiniEl[] {
    const out: MiniEl[] = [];
    const walk = (el: MiniEl): void => {
      for (const child of el.childNodes) {
        if (child instanceof MiniEl) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }

  getClientRects(): DOMRect[] {
    return [this.rect];
  }
  getBoundingClientRect(): DOMRect {
    return this.rect;
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  scrollIntoView(): void {}
}

class MiniEvent {
  readonly type: string;
  target: MiniEl | null = null;
  relatedTarget: MiniEl | null = null;
  defaultPrevented = false;
  propagationStopped = false;
  key = "";
  metaKey = false;
  ctrlKey = false;
  altKey = false;
  shiftKey = false;
  isComposing = false;
  keyCode = 0;
  detail = 1;
  clientX = 25;
  clientY = 32;

  constructor(type: string, init: Partial<MiniEvent> = {}) {
    this.type = type;
    Object.assign(this, init);
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.propagationStopped = true;
  }
}

class MiniDoc {
  readonly name: string;
  activeElement: MiniEl | null = null;
  readonly defaultView = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener() {},
    removeEventListener() {},
  };
  constructor(name: string) {
    this.name = name;
  }
  createElement(tag: string): MiniEl {
    return new MiniEl(tag, this);
  }
  createTextNode(text: string): MiniText {
    return new MiniText(text, this);
  }
}

interface ActiveWidgetEntry {
  readonly from: number;
  readonly to: number;
  readonly widget: WidgetType;
  readonly el: MiniEl;
  readonly block: boolean;
}

class NotePaneHarness {
  readonly doc: MiniDoc;
  readonly dom: MiniEl;
  readonly scrollDOM: MiniEl;
  readonly #infoComp = new Compartment();
  readonly #liveComp = new Compartment();
  readonly #plugins: Array<{ spec: any; value: any }> = [];
  readonly #mountedWidgets: ActiveWidgetEntry[] = [];
  readonly scrolled: unknown[] = [];
  state: EditorState;
  composing = false;
  #updating = true;
  #charsRead = 0;
  readonly view: EditorView;

  constructor(
    initialDoc: string,
    extension: Extension,
    options: { note?: string | { path: string }; live?: boolean; orbitField?: boolean; docName?: string } = {},
  ) {
    this.doc = new MiniDoc(options.docName ?? "main");
    this.dom = this.doc.createElement("div");
    this.scrollDOM = this.doc.createElement("div");
    this.dom.appendChild(this.scrollDOM);

    const infoValue = options.orbitField
      ? { file: null, orbitField: true as const }
      : { file: typeof options.note === "object" ? options.note : { path: options.note ?? "Note.md" } };

    this.state = EditorState.create({
      doc: initialDoc,
      extensions: [
        history(),
        this.#infoComp.of(editorInfoField.init(() => infoValue as never)),
        this.#liveComp.of(editorLivePreviewField.init(() => options.live ?? true)),
        extension,
      ],
    });

    const self = this;
    this.view = {
      dom: this.dom as unknown as HTMLElement,
      scrollDOM: this.scrollDOM as unknown as HTMLElement,
      contentDOM: this.scrollDOM as unknown as HTMLElement,
      get updateState() { return self.#updating ? 2 : 0; },
      get composing() {
        return self.composing;
      },
      get state() {
        return self.state;
      },
      get visibleRanges() {
        return [{ from: 0, to: self.state.doc.length }];
      },
      get hasFocus() {
        return self.doc.activeElement === self.scrollDOM;
      },
      focus() {
        self.doc.activeElement = self.scrollDOM;
      },
      coordsAtPos(pos: number) {
        return { left: 10 + pos, right: 20 + pos, top: 30, bottom: 50 };
      },
      plugin(spec: unknown) {
        return self.#plugins.find(entry => entry.spec === spec)?.value ?? null;
      },
      dispatch(spec: TransactionSpec) {
        self.dispatch(spec);
      },
    } as unknown as EditorView;

    const specs = this.state.facet(viewPluginFacet) as readonly { readonly plugin: any }[];
    for (const { plugin } of specs) {
      if (typeof plugin?.create === "function") {
        this.#plugins.push({ spec: plugin, value: plugin.create(this.view) });
      }
    }
    this.#renderDecorations();
    this.#updating = false;
  }

  dispatch(spec: TransactionSpec): void {
    if (this.#updating) throw new Error("Calls to EditorView.update are not allowed while an update is in progress");
    this.#updating = true;
    try {
      this.#update(spec);
    } finally {
      this.#updating = false;
    }
  }

  #update(spec: TransactionSpec): void {
    const prev = this.state;
    const tr = prev.update(spec);
    this.state = tr.state;
    for (const effect of tr.effects) {
      if (String(effect).includes("scroll") || effect.value && typeof effect.value === "object" && "range" in (effect.value as object)) {
        this.scrolled.push(effect.value);
      }
    }
    const update = {
      view: this.view,
      state: this.state,
      startState: prev,
      transactions: [tr],
      changes: tr.changes,
      docChanged: tr.docChanged,
      selectionSet: tr.selection !== undefined,
      viewportChanged: false,
      geometryChanged: false,
    };
    for (const entry of this.#plugins) {
      entry.value?.update?.(update);
    }
    this.#renderDecorations();
  }

  switchNote(note: string | { path: string }, newDoc?: string): void {
    this.dispatch({
      ...(newDoc !== undefined ? { changes: { from: 0, to: this.state.doc.length, insert: newDoc } } : {}),
      effects: this.#infoComp.reconfigure(editorInfoField.init(() => ({ file: typeof note === "string" ? { path: note } : note }) as never)),
    });
  }

  setMode(live: boolean): void {
    this.dispatch({
      effects: this.#liveComp.reconfigure(editorLivePreviewField.init(() => live)),
    });
  }

  setVimNormal(enabled: boolean): void {
    const existing = this.dom.querySelector(".cm-fat-cursor");
    if (enabled && !existing) {
      const cursor = this.doc.createElement("div");
      cursor.className = "cm-fat-cursor";
      this.dom.appendChild(cursor);
    } else if (!enabled && existing) {
      existing.remove();
    }
  }

  collectDecorations(): {
    marks: Array<{ from: number; to: number; spec: any }>;
    lines: Array<{ from: number; spec: any }>;
    widgets: Array<{ from: number; widget: WidgetType; block: boolean }>;
  } {
    const marks: Array<{ from: number; to: number; spec: any }> = [];
    const lines: Array<{ from: number; spec: any }> = [];
    const widgets: Array<{ from: number; widget: WidgetType; block: boolean }> = [];
    const sets: DecorationSet[] = [];
    for (const provider of this.state.facet(EditorView.decorations) as readonly any[]) {
      const set = typeof provider === "function" ? provider(this.view) : provider;
      if (set) sets.push(set);
    }
    for (const set of sets) {
      const cursor = set.iter();
      while (cursor.value) {
        const spec = (cursor.value as unknown as { spec: any }).spec;
        if (spec?.widget) {
          widgets.push({ from: cursor.from, widget: spec.widget, block: Boolean(spec.block) });
        } else if (cursor.from === cursor.to && spec?.attributes) {
          lines.push({ from: cursor.from, spec });
        } else {
          marks.push({ from: cursor.from, to: cursor.to, spec });
        }
        cursor.next();
      }
    }
    return { marks, lines, widgets };
  }

  #renderDecorations(): void {
    const { marks, lines, widgets } = this.collectDecorations();
    const kept: ActiveWidgetEntry[] = [];
    const prevPool = [...this.#mountedWidgets];
    this.#mountedWidgets.length = 0;

    for (const el of [...this.scrollDOM.childNodes]) {
      if (el instanceof MiniEl && el.attrs.has("data-orbit-mark-rendered")) {
        el.remove();
      }
    }

    for (const m of marks) {
      const span = this.doc.createElement("span");
      span.setAttribute("data-orbit-mark-rendered", "1");
      if (m.spec.class) span.className = m.spec.class;
      for (const [k, v] of Object.entries((m.spec.attributes ?? {}) as Record<string, string>)) {
        span.setAttribute(k, v);
      }
      span.textContent = this.state.doc.sliceString(m.from, m.to);
      this.scrollDOM.appendChild(span);
    }
    for (const l of lines) {
      const div = this.doc.createElement("div");
      div.setAttribute("data-orbit-mark-rendered", "1");
      for (const [k, v] of Object.entries((l.spec.attributes ?? {}) as Record<string, string>)) {
        if (k === "class") div.className = v;
        else div.setAttribute(k, v);
      }
      this.scrollDOM.appendChild(div);
    }

    for (const w of widgets) {
      const reusedIdx = prevPool.findIndex(p => p.widget.eq(w.widget));
      if (reusedIdx >= 0) {
        const reused = prevPool.splice(reusedIdx, 1)[0]!;
        kept.push({ ...reused, from: w.from, to: w.from });
      } else {
        const el = w.widget.toDOM(this.view) as unknown as MiniEl;
        this.scrollDOM.appendChild(el);
        kept.push({ from: w.from, to: w.from, widget: w.widget, el, block: w.block });
      }
    }
    for (const dead of prevPool) {
      dead.widget.destroy(dead.el as unknown as HTMLElement);
      dead.el.remove();
    }
    this.#mountedWidgets.push(...kept);
  }

  get mountedWidgets(): readonly ActiveWidgetEntry[] {
    return this.#mountedWidgets;
  }

  fireDom(type: string, event: MiniEvent): boolean {
    event.target ??= this.scrollDOM;
    const specs = this.state.facet(viewPluginFacet) as readonly { readonly plugin: any }[];
    for (const { plugin } of specs) {
      const handler = plugin?.domEventHandlers?.[type];
      if (typeof handler === "function") {
        const handled = handler.call(this, event, this.view);
        if (handled) return true;
      }
    }
    return false;
  }

  destroy(): void {
    for (const dead of this.#mountedWidgets.splice(0)) {
      dead.widget.destroy(dead.el as unknown as HTMLElement);
      dead.el.remove();
    }
    for (const entry of this.#plugins) {
      entry.value?.destroy?.();
    }
    this.#plugins.length = 0;
  }

  wrapDocReads(fn: () => void): number {
    this.#charsRead = 0;
    const orig = this.state.doc.sliceString.bind(this.state.doc);
    const self = this;
    (this.state.doc as unknown as { sliceString: Text["sliceString"] }).sliceString = (from, to, lineSep) => {
      const res = orig(from, to, lineSep);
      self.#charsRead += res.length;
      return res;
    };
    try {
      fn();
      return this.#charsRead;
    } finally {
      (this.state.doc as unknown as { sliceString: Text["sliceString"] }).sliceString = orig;
    }
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

test(
  "paragraphAt reads only the current paragraph on a 1 MB note, never from offset 0",
  { tags: ["editor.live-field"] },
  () => {
    const big = ("line of text ".repeat(10) + "\n\n").repeat(8_000) + "Target paragraph line 1\nTarget paragraph line 2\n\nTail";
    assert.ok(big.length > 1_000_000);
    const doc = Text.of(big.split("\n"));
    let read = 0;
    const orig = doc.sliceString.bind(doc);
    (doc as unknown as { sliceString: Text["sliceString"] }).sliceString = (from, to, lineSep) => {
      const out = orig(from, to, lineSep);
      read += out.length;
      return out;
    };
    const pos = big.indexOf("Target paragraph line 2") + 4;
    const para = paragraphAt(doc, pos);
    assert.equal(para.text, "Target paragraph line 1\nTarget paragraph line 2");
    assert.equal(read, para.text.length);
  },
);

const mention: Trigger<string> = {
  id: "mention.at", opens: "@", find: () => ["Ada"], show() {}, text: name => "@" + name, value: name => name,
  waiting: () => ({ label: "Ask" }),
};
const ada = { id: "ada", trigger: mention.id, value: "Ada", text: "@Ada", from: 0, to: 4 };

for (const method of ["waiting", "onPicks"] as const) {
  test(`a throwing ${method} doesn't take another module's button or flood the log`, { tags: ["editor.live-field"] }, () => {
    const faults: string[] = [];
    const host = createNoteHost(new EditorCalls(where => faults.push(where)));
    const bad = { ...mention, id: "bad.name", [method]() { throw Error(method); } };
    host.activate({ triggers: () => [bad, mention], noteMarks: () => [], notePanels: () => [], isSuggestOpen: () => false });
    const pane = new NotePaneHarness("@Ada @Ada", host.extension);
    pane.dispatch({ effects: addPicks.of([{ ...ada, id: "bad", trigger: bad.id }, { ...ada, from: 5, to: 9 }]) });
    pane.dispatch({ changes: { from: 0, insert: " " } });
    assert.ok(pane.mountedWidgets.some(w => w.el.getAttribute("data-orbit-pick-id") === ada.id));
    assert.deepEqual(faults, ["bad.name." + method]);
    pane.destroy();
  });
}

for (const [source, accepts, end] of [
  ["- @Ada here\n- Other", false, 1],
  ["## @Ada here\nOther", false, 1],
  ["1. @Ada here\n   - Other", false, 1],
  ["@Ada here\nOther", true, 2],
] as const) {
  test(`Mod+Enter and the panel use the same Markdown block: ${JSON.stringify(source)}`, { tags: ["editor.submit-keys"] }, async () => {
    const host = createNoteHost();
    const runs: NotePickRun[] = [];
    const trigger: Trigger<string> = { ...mention, act: run => { runs.push(run); } };
    let panels!: NotePanelHost;
    const contributor: ContributedNotePanels = {
      id: "mention.box", data: {}, code: { watch(h) { panels = h; return () => {}; } },
    };
    host.activate({ triggers: () => [trigger], noteMarks: () => [], notePanels: () => [contributor], isSuggestOpen: () => false });
    const pane = new NotePaneHarness(source, host.extension);
    const from = source.indexOf(ada.text);
    pane.dispatch({ effects: addPicks.of([{ ...ada, from, to: from + ada.text.length }]), selection: { anchor: source.length } });
    const key = () => new MiniEvent("keydown", { key: "Enter", metaKey: Platform.isMacOS, ctrlKey: !Platform.isMacOS });
    const other = key();
    assert.equal(pane.fireDom("keydown", other), accepts);
    assert.equal(other.defaultPrevented, accepts);
    assert.equal(runs.length, Number(accepts));
    panels.set([{ id: "box", at: from, pickId: ada.id, render() {} }]);
    await flushMicrotasks();
    assert.equal(pane.mountedWidgets.find(w => w.block)?.from, end === 1 ? source.indexOf("\n") + 1 : source.length);
    pane.dispatch({ selection: { anchor: source.indexOf("\n") } });
    assert.equal(pane.fireDom("keydown", key()), true, "end of the line with the pick");
    pane.destroy();
  });
}

test("moving the same file keeps the waiting name, and reusing its old path does not inherit it", { tags: ["editor.live-field"] }, async () => {
  const updates: PicksUpdate[] = [];
  const runs: string[] = [];
  const trigger: Trigger<string> = { ...mention, onPicks: update => updates.push(update), act: run => { runs.push(run.note); } };
  const host = createNoteHost();
  host.activate({ triggers: () => [trigger], noteMarks: () => [], notePanels: () => [], isSuggestOpen: () => false });
  const pane = new NotePaneHarness("@Ada ", host.extension);
  const file = pane.state.field(editorInfoField as unknown as StateField<{ file: { path: string } }>).file;
  pane.dispatch({ effects: addPicks.of([ada]) });
  file.path = "Folder/Moved.md";
  pane.dispatch({ changes: { from: 5, insert: "x" } });
  await flushMicrotasks();
  assert.equal(pane.mountedWidgets.length, 1);
  assert.equal(updates.at(-1)?.note, file.path);
  assert.ok(!updates.some(update => update.why === "closed"));
  const event = new MiniEvent("keydown", { key: "Enter", metaKey: Platform.isMacOS, ctrlKey: !Platform.isMacOS });
  assert.ok(pane.fireDom("keydown", event));
  assert.deepEqual(runs, [file.path]);
  pane.switchNote(file.path, "@Ada x");
  await flushMicrotasks();
  assert.equal(picksOf(pane.state).length, 0);
  file.path = "Another.md";
  pane.switchNote(file, "@Ada x");
  await flushMicrotasks();
  assert.equal(picksOf(pane.state)[0]?.id, ada.id);
  assert.equal(updates.at(-1)?.note, file.path);
  pane.destroy();
});

for (const exit of ["switch", "destroy"] as const) {
  test(`Obsidian clearing the old file before a ${exit} does not consume a waiting name`, { tags: ["editor.live-field"] }, async () => {
    const host = createNoteHost();
    host.activate({ triggers: () => [mention], noteMarks: () => [], notePanels: () => [], isSuggestOpen: () => false });
    const file = { path: "A.md" };
    const original = new NotePaneHarness("@Ada why?", host.extension, { note: file });
    original.dispatch({ effects: addPicks.of([ada]) });
    original.destroy();
    const blank = new NotePaneHarness("", host.extension, { note: file });
    await flushMicrotasks();
    assert.equal(picksOf(blank.state).length, 0);
    if (exit === "switch") blank.switchNote("Other.md", "untouched");
    blank.destroy();
    const reopened = new NotePaneHarness("@Ada why?", host.extension, { note: file });
    await flushMicrotasks();
    assert.equal(picksOf(reopened.state)[0]?.id, ada.id);
    assert.equal(reopened.mountedWidgets.length, 1);
    reopened.destroy();
  });
}

for (const when of ["before restore", "after restore", "changed question"] as const) {
  test(`a pick missing on reopen cannot authorize a paste: ${when}`, { tags: ["editor.live-field", "editor.submit-keys"] }, async () => {
    const host = createNoteHost();
    let asked = 0;
    host.activate({
      triggers: () => [{ ...mention, act() { asked++; } }],
      noteMarks: () => [], notePanels: () => [], isSuggestOpen: () => false,
    });
    const pane = new NotePaneHarness("@Ada old", host.extension);
    const file = pane.state.field(editorInfoField as unknown as StateField<{ file: { path: string } }>).file;
    pane.dispatch({ effects: addPicks.of([ada]) });
    pane.switchNote("Other.md", "plain");
    await flushMicrotasks();
    pane.switchNote(file, when === "changed question" ? "@Ada new" : "");
    if (when === "after restore") await flushMicrotasks();
    if (when !== "changed question") {
      pane.dispatch({ changes: { from: 0, insert: "@Ada old" }, userEvent: "input.paste" });
    }
    await flushMicrotasks();
    assert.equal(picksOf(pane.state).length, 0);
    const key = new MiniEvent("keydown", { key: "Enter", metaKey: Platform.isMacOS, ctrlKey: !Platform.isMacOS });
    assert.equal(pane.fireDom("keydown", key), false);
    assert.equal(asked, 0);
    pane.switchNote("Other.md", "plain");
    pane.switchNote(file, "@Ada old");
    await flushMicrotasks();
    assert.equal(picksOf(pane.state).length, 0, "a later reopen cannot retry a discarded pick");
    pane.destroy();
  });
}

test("onPicks can set a panel during an update and a failed watcher leaves no panel", { tags: ["editor.live-field"] }, async () => {
  const faults: string[] = [];
  const host = createNoteHost(new EditorCalls(where => faults.push(where)));
  let panels: NotePanelHost;
  const box = { id: "ask", at: 0, render() {} };
  const watcher: ContributedNotePanels = {
    id: "mention.box", data: {}, code: { watch(h) { panels = h; return () => {}; } },
  };
  const bad: ContributedNotePanels = {
    id: "bad.box", data: {}, code: { watch(h) { h.set([box]); throw Error("failed after set"); } },
  };
  const trigger = { ...mention, onPicks() { panels.set([box]); } };
  host.activate({ triggers: () => [trigger], noteMarks: () => [], notePanels: () => [watcher, bad], isSuggestOpen: () => false });
  const pane = new NotePaneHarness("@Ada", host.extension);
  pane.dispatch({ effects: addPicks.of([ada]) });
  await flushMicrotasks();
  assert.deepEqual(pane.mountedWidgets.filter(w => w.block).map(w => w.el.getAttribute("data-orbit-panel-owner")), [watcher.id]);
  assert.deepEqual(faults, ["bad.box.watch"]);
  pane.destroy();
});

test(
  "note picks fire onPicks with picked/edited/restored/closed, show quiet Ask button & Mod+Enter only while waiting, and write nothing extra into note",
  { tags: ["editor.live-field", "editor.insert-menu", "editor.submit-keys"] },
  async () => {
    const pickEvents: PicksUpdate[] = [];
    const runs: NotePickRun[] = [];
    const asked = new Set<string>();
    const host = createNoteHost();

    const mentionTrigger: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      find: () => ["AlphainO"],
      show: () => {},
      text: name => `@${name} `,
      value: name => `agent:${name}`,
      onPicks(update) {
        pickEvents.push(update);
      },
      waiting({ pick, paragraph }) {
        if (asked.has(pick.id)) return null;
        if (paragraph.text.includes(`\`${pick.text}\``)) return null;
        return { label: "Ask", ariaLabel: "Ask AlphainO" };
      },
      act(run) {
        runs.push(run);
        for (const p of run.picks) asked.add(p.id);
        run.refresh();
      },
    };

    let suggestOpen = false;
    host.activate({
      triggers: () => [mentionTrigger],
      noteMarks: () => [],
      notePanels: () => [],
      isSuggestOpen: () => suggestOpen,
    });

    const pane = new NotePaneHarness("First para.\n\nPlease @Al check this.\n\nOther para.", host.extension, {
      note: "Chapter3.md",
    });

    const atPos = pane.state.doc.toString().indexOf("@Al");
    choose(
      pane.view,
      { trigger: mentionTrigger, item: "AlphainO" },
      { query: "Al", note: "Chapter3.md", where: "note", sends: false, inside: [], signal: new AbortController().signal },
      atPos,
      atPos + 3,
    );

    assert.equal(pane.state.doc.toString(), "First para.\n\nPlease @AlphainO  check this.\n\nOther para.");
    assert.equal(pickEvents.length, 1);
    assert.equal(pickEvents[0]?.where, "note");
    assert.equal(pickEvents[0]?.why, "picked");
    assert.equal(pickEvents[0]?.picks.length, 1);

    const askButtons = pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action"));
    assert.equal(askButtons.length, 1, "quiet Ask button must appear beside waiting pick");
    assert.equal((askButtons[0]?.el.firstChild as MiniEl | null)?.textContent, "Ask");
    assert.ok(askButtons[0]?.el.getAttribute("aria-labelledby"));

    const modKey = Platform.isMacOS ? { metaKey: true } : { ctrlKey: true };
    pane.dispatch({ selection: { anchor: 2 } });
    const otherParaEvent = new MiniEvent("keydown", { key: "Enter", ...modKey });
    assert.equal(pane.fireDom("keydown", otherParaEvent), false, "Mod+Enter in another paragraph must not fire");
    assert.equal(runs.length, 0);

    pane.dispatch({ selection: { anchor: atPos + 5 } });
    pane.composing = true;
    assert.equal(pane.fireDom("keydown", new MiniEvent("keydown", { key: "Enter", ...modKey })), false, "IME composing must block Mod+Enter");
    pane.composing = false;

    suggestOpen = true;
    assert.equal(pane.fireDom("keydown", new MiniEvent("keydown", { key: "Enter", ...modKey })), false, "open suggest list must block note Mod+Enter");
    suggestOpen = false;

    pane.setVimNormal(true);
    assert.equal(pane.fireDom("keydown", new MiniEvent("keydown", { key: "Enter", ...modKey })), false, "Vim normal mode must block note Mod+Enter");
    pane.setVimNormal(false);

    for (const [parent, tag] of [[pane.dom, "title"], [pane.dom, "property"], [pane.scrollDOM, "textarea"]] as const) {
      const target = pane.doc.createElement(tag);
      parent.appendChild(target);
      const elsewhere = new MiniEvent("keydown", { key: "Enter", target, ...modKey });
      assert.equal(host.handleModEnter(elsewhere as unknown as KeyboardEvent), false, tag);
      assert.equal(pane.fireDom("keydown", elsewhere), false, tag);
      assert.equal(elsewhere.defaultPrevented, false);
      target.remove();
    }
    assert.equal(runs.length, 0);
    const scopeEvent = new MiniEvent("keydown", { key: "Enter", target: pane.scrollDOM, ...modKey });
    assert.equal(host.handleModEnter(scopeEvent as unknown as KeyboardEvent), true, "app.scope Mod+Enter must fire before Obsidian checklist hotkey");
    assert.equal(scopeEvent.defaultPrevented, true);
    assert.equal(pane.fireDom("keydown", scopeEvent), false, "already-handled scope Mod+Enter must not double-fire in CM6 domEventHandlers");
    assert.equal(runs.length, 1);
    asked.clear();
    runs[0]!.refresh();
    runs.length = 0;

    const keyEvent = new MiniEvent("keydown", { key: "Enter", ...modKey });
    assert.equal(pane.fireDom("keydown", keyEvent), true, "Mod+Enter in waiting paragraph must trigger act");
    assert.equal(keyEvent.defaultPrevented, true);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]?.how, "key");
    assert.equal(runs[0]?.event, keyEvent);
    assert.equal(runs[0]?.paragraph.text, "Please @AlphainO  check this.");
    assert.equal(pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action")).length, 0, "Ask button must vanish once no longer waiting");

    asked.clear();
    runs[0]!.refresh();
    const askButtonsAgain = pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action"));
    assert.equal(askButtonsAgain.length, 1, "Ask button must reappear when back to waiting");

    const clickEv = new MiniEvent("click");
    askButtonsAgain[0]!.el.dispatchEvent(clickEv);
    assert.equal(runs.length, 2);
    assert.equal(runs[1]?.how, "button");
    assert.equal(runs[1]?.event, clickEv);
    assert.equal(runs[1]?.target, askButtonsAgain[0]!.el as unknown as HTMLElement);
    assert.equal(pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action")).length, 0);

    asked.clear();
    runs[1]!.refresh();
    const pick = picksOf(pane.state)[0]!;
    pane.dispatch({ changes: { from: pick.from, to: pick.to }, userEvent: "delete" });
    assert.equal(pickEvents.at(-1)?.why, "edited");
    assert.equal(pickEvents.at(-1)?.picks.length, 0);

    undo({ state: pane.state, dispatch: tr => pane.dispatch(tr as never) });
    assert.equal(pickEvents.at(-1)?.why, "restored");
    assert.equal(pickEvents.at(-1)?.picks.length, 1);
    assert.equal(pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action")).length, 1);

    const restoredPick = picksOf(pane.state)[0]!;
    pane.dispatch({
      changes: [
        { from: restoredPick.from, insert: "`" },
        { from: restoredPick.to, insert: "`" },
      ],
      userEvent: "input.type",
    });
    assert.equal(pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action")).length, 0, "wrapped-in-code pick stops waiting");

    pane.switchNote("Another.md", "Fresh note");
    await flushMicrotasks();
    assert.equal(pickEvents.at(-1)?.why, "closed");
    assert.deepEqual(pickEvents.at(-1)?.picks, []);
    assert.equal(picksOf(pane.state).length, 0, "picks must not leak across note switch");

    const bigText = "paragraph ".repeat(100_000);
    const bigPane = new NotePaneHarness(bigText, host.extension, { note: "Huge.md" });
    const reads = bigPane.wrapDocReads(() => {
      bigPane.dispatch({ changes: { from: bigText.length, insert: "!" }, userEvent: "input.type" });
      bigPane.fireDom("keydown", new MiniEvent("keydown", { key: "Enter", ...modKey }));
    });
    assert.equal(reads, 0, "1 MB note with 0 picks must read 0 characters");

    bigPane.destroy();
    pane.destroy();
    host.deactivate();
  },
);

function watchMarks(contributors: ContributedNoteMarks[], faults: string[] = []) {
  const host = createNoteHost(new EditorCalls(where => faults.push(where)));
  host.activate({ triggers: () => [], noteMarks: () => contributors, notePanels: () => [], isSuggestOpen: () => false });
  return host;
}

test("a failed watcher leaves neither marks nor subscriptions", { tags: ["editor.live-field"] }, async () => {
  const faults: string[] = [];
  const host = watchMarks([{
    id: "broken", data: {}, code: { watch(h) {
      h.set([{ id: "half", from: 0, to: 3 }], h.version);
      h.onChange(() => faults.push("leaked"));
      throw new Error("boom");
    } },
  }], faults);
  const pane = new NotePaneHarness("one", host.extension, { note: "Test.md" });
  await flushMicrotasks();
  assert.equal(pane.collectDecorations().marks.length, 0);
  pane.dispatch({ changes: { from: 0, insert: "new " } });
  assert.deepEqual(faults, ["broken.watch"]);
  assert.equal(pane.collectDecorations().marks.length, 0);
  pane.destroy();
  host.deactivate();
});

test("only the innermost listener under the pointer receives a click, never a selection or a deletion", { tags: ["editor.live-field"] }, async () => {
  const clicks: string[] = [];
  const host = watchMarks(["outer", "inner", "silent"].map(id => ({
    id, data: {}, code: {
      watch(h) {
        h.set([{ id, from: 0, to: 3 }], h.version);
        return () => {};
      },
      ...(id === "silent" ? {} : { onClick() { clicks.push(id); } }),
    },
  })));
  const pane = new NotePaneHarness("one", host.extension, { note: "Test.md" });
  await flushMicrotasks();
  const span = (id: string) => pane.dom.querySelector("[data-orbit-mark-owner='" + id + "']")!;
  const inner = span("inner");
  const silent = span("silent");
  inner.remove();
  silent.remove();
  span("outer").appendChild(inner);
  inner.appendChild(silent);
  pane.fireDom("click", new MiniEvent("click", { target: silent }));
  assert.deepEqual(clicks, ["inner"]);
  (pane.view as unknown as { posAtCoords: () => number }).posAtCoords = () => 3;
  for (const point of [{ clientX: 240 }, { clientY: 310 }, { clientY: 50 }]) {
    pane.fireDom("click", new MiniEvent("click", { target: pane.dom, ...point }));
  }
  pane.dispatch({ selection: { anchor: 0, head: 2 } });
  pane.fireDom("click", new MiniEvent("click", { target: span("outer") }));
  pane.dispatch({ changes: { from: 0, to: 3 } });
  (pane.view as unknown as { posAtCoords: () => number }).posAtCoords = () => 0;
  pane.fireDom("click", new MiniEvent("click", { target: pane.dom }));
  assert.deepEqual(clicks, ["inner"]);
  pane.destroy();
  host.deactivate();
});

test("marks queued by a change listener follow the next edits before the view flushes", { tags: ["editor.live-field"] }, async () => {
  const host = createNoteHost();
  const accepted: boolean[] = [];
  const watcher: ContributedNoteMarks = {
    id: "mark.burst", data: {}, code: { watch(h) {
      return h.onChange(() => {
        if (accepted.length) return;
        const from = h.slice(0, h.length).indexOf("gamma");
        accepted.push(h.set([{ id: "g", from, to: from + 5, badge: { text: "1" } }], h.version));
      });
    } },
  };
  host.activate({ triggers: () => [], noteMarks: () => [watcher], notePanels: () => [], isSuggestOpen: () => false });
  const pane = new NotePaneHarness("alpha beta gamma", host.extension, { note: "A.md" });
  pane.dispatch({ changes: { from: 0, insert: "first " } });
  pane.dispatch({ changes: { from: 0, insert: "next " } });
  pane.dispatch({ changes: { from: 0, to: 3 } });
  await flushMicrotasks();
  assert.deepEqual(accepted, [true]);
  assert.deepEqual(pane.collectDecorations().marks.map(m => pane.state.sliceDoc(m.from, m.to)), ["gamma"]);
  assert.equal(pane.mountedWidgets.length, 1);
  pane.dispatch({ changes: { from: 0, to: pane.state.doc.length, insert: "gamma from disk" } });
  assert.equal(pane.collectDecorations().marks.length, 0);
  assert.equal(pane.mountedWidgets.length, 0);
  pane.destroy();
  host.deactivate();
});

test("note marks name the source version and changes map both ways", { tags: ["editor.live-field"] }, async () => {
  const faults: string[] = [];
  const host = createNoteHost(new EditorCalls(where => faults.push(where)));
  let seen!: NoteMarkHost;
  const watcher: ContributedNoteMarks = {
    id: "mark.version",
    data: {},
    code: { watch(h) { seen = h; return () => {}; } },
  };
  host.activate({ triggers: () => [], noteMarks: () => [watcher], notePanels: () => [], isSuggestOpen: () => false });
  const pane = new NotePaneHarness("one two", host.extension, { note: "A.md" });
  await flushMicrotasks();
  const before = seen.version;
  const offsets: number[] = [];
  seen.onChange((_spans, step) => {
    if (step) offsets.push(step.mapPos(4), step.invertedDesc.mapPos(8));
    seen.set([{ id: "two", from: 8, to: 11 }], seen.version);
  });
  pane.dispatch({ changes: { from: 0, insert: "new " } });
  await flushMicrotasks();
  assert.deepEqual(offsets, [8, 4]);
  assert.notEqual(seen.version, before);
  assert.equal(seen.set([{ id: "two", from: 4, to: 7 }], before), false);
  assert.deepEqual(faults, ["mark.version.set"]);
  assert.deepEqual(pane.collectDecorations().marks.map(m => m.from), [8]);
  pane.destroy();
  host.deactivate();
});

test(
  "editor.note-marks draws inline/line/block marks and badges, survives typing, works in two panes and popout, exposes no CodeMirror, and clears on module off and 10x toggle",
  { tags: ["editor.live-field"] },
  async () => {
    const host = createNoteHost();
    const seenHosts: NoteMarkHost[] = [];
    const clicks: NoteMarkClick[] = [];
    let stopCount = 0;

    const commentMarks: ContributedNoteMarks = {
      id: "comment.marks",
      data: { order: 1 },
      code: {
        watch(markHost) {
          seenHosts.push(markHost);
          assert.equal("dispatch" in markHost, false, "NoteMarkHost must never expose CodeMirror dispatch");
          assert.equal("state" in markHost, false, "NoteMarkHost must never expose CodeMirror state");
          markHost.set([
            {
              id: "anchor:1",
              from: 6,
              to: 11,
              tone: "accent",
              title: "Thread 1",
              badge: { text: "2", label: "2 comments" },
              data: { thread: "thread:1" },
            },
            {
              id: "anchor:2",
              from: 18,
              to: 24,
              kind: "line",
              tone: "warn",
              data: { thread: "thread:2", uncertain: true },
            },
          ], markHost.version);
          return () => {
            stopCount++;
          };
        },
        onClick(click) {
          clicks.push(click);
        },
      },
    };

    let activeMarks: readonly ContributedNoteMarks[] = [commentMarks];
    host.activate({
      triggers: () => [],
      noteMarks: () => activeMarks,
      notePanels: () => [],
      isSuggestOpen: () => false,
    });

    const initial = "Hello world today\nSecond line here";
    const pane1 = new NotePaneHarness(initial, host.extension, { note: "Shared.md", docName: "main-win" });
    const pane2 = new NotePaneHarness(initial, host.extension, { note: "Shared.md", docName: "popout-win" });
    const fieldPane = new NotePaneHarness(initial, host.extension, { orbitField: true, docName: "dialog-field" });
    await flushMicrotasks();

    assert.equal(seenHosts.length, 2, "two note panes watched; orbitField ignored");
    assert.notEqual(seenHosts[0]!.pane, seenHosts[1]!.pane);
    assert.equal(pane1.state.doc.toString(), initial, "marks never write into note text");
    assert.equal(pane1.collectDecorations().marks.length, 1);
    assert.equal(pane1.collectDecorations().lines.length, 1);
    assert.equal(pane2.collectDecorations().marks.length, 1);
    assert.equal(fieldPane.collectDecorations().marks.length, 0);

    const popoutBadge = pane2.mountedWidgets.find(w => w.el.classList.contains("orbit-note-mark-badge"));
    assert.ok(popoutBadge, "badge must render in popout pane");
    assert.equal(popoutBadge.el.ownerDocument, pane2.doc, "popout widget must use popout ownerDocument");

    const changesSeen: number[] = [];
    const unsubChange = seenHosts[0]!.onChange(spans => {
      changesSeen.push(spans.length);
    });
    pane1.dispatch({ changes: { from: 0, insert: "PREFIX " }, userEvent: "input.type" });
    assert.equal(changesSeen.length, 1);
    assert.equal(seenHosts[0]!.slice(13, 18), "world");
    assert.equal(pane1.collectDecorations().marks[0]?.from, 13, "mark shifts with typing before it");
    assert.equal(pane1.collectDecorations().marks[0]?.to, 18);

    const markEl = pane1.dom.querySelector("[data-orbit-mark-owner][data-orbit-mark-id]");
    assert.ok(markEl);
    const clickEv = new MiniEvent("click", { target: markEl });
    pane1.fireDom("click", clickEv);
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0]?.mark.from, 13, "onClick reports live mapped range");
    assert.equal(clicks[0]?.mark.to, 18);
    assert.deepEqual(clicks[0]?.mark.data, { thread: "thread:1" });
    assert.equal(clicks[0]?.pane, seenHosts[0]!.pane);

    const popoutClick = new MiniEvent("click", { target: popoutBadge.el });
    pane2.fireDom("click", popoutClick);
    assert.equal(clicks.length, 2);
    assert.equal(clicks[1]?.pane, seenHosts[1]!.pane, "click in popout identifies popout pane");

    for (const key of ["Enter", " "]) {
      const down = new MiniEvent("keydown", { key, target: popoutBadge.el });
      assert.ok(popoutBadge.widget.ignoreEvent(down as unknown as Event), "leave badge keys to the native button");
      const activation = new MiniEvent("click", { target: popoutBadge.el, detail: 0, clientX: 0, clientY: 0 });
      assert.equal(popoutBadge.widget.ignoreEvent(activation as unknown as Event), false);
      pane2.fireDom("click", activation);
    }
    assert.equal(clicks.length, 4);
    assert.ok(seenHosts[0]!.rectOf("anchor:1"));
    seenHosts[0]!.scrollTo(13, 18);
    assert.ok(pane1.scrolled.length >= 1);
    unsubChange();

    pane1.setMode(false);
    await flushMicrotasks();
    assert.equal(seenHosts.at(-1)?.mode, "source", "mode toggle to Source mode keeps marks active");
    assert.equal(pane1.collectDecorations().marks.length, 1);

    for (let round = 0; round < 10; round++) {
      activeMarks = [];
      host.syncNoteMarks();
      assert.equal(pane1.collectDecorations().marks.length, 0);
      assert.equal(pane2.collectDecorations().marks.length, 0);
      activeMarks = [commentMarks];
      host.syncNoteMarks();
      assert.equal(pane1.collectDecorations().marks.length, 1);
      assert.equal(pane2.collectDecorations().marks.length, 1);
    }

    activeMarks = [];
    host.syncNoteMarks();
    assert.ok(stopCount >= 22);
    assert.equal(pane1.collectDecorations().marks.length, 0);
    assert.equal(pane1.collectDecorations().lines.length, 0);
    assert.equal(pane2.collectDecorations().marks.length, 0);

    pane1.destroy();
    pane2.destroy();
    fieldPane.destroy();
    host.deactivate();
  },
);

for (const [language, message] of [["zh", "无法显示此面板。"], ["en", "This panel couldn’t be displayed."]] as const) {
  test(`a broken panel reports once and leaves the note editable (${language})`, { tags: ["editor.live-field"] }, async () => {
    const faults: string[] = [];
    const host = createNoteHost(new EditorCalls(where => faults.push(where)));
    let panels!: NotePanelHost;
    const contributor: ContributedNotePanels = {
      id: "mention.box", data: {}, code: { watch(h) { panels = h; return () => {}; } },
    };
    host.activate({ triggers: () => [], noteMarks: () => [], notePanels: () => [contributor], isSuggestOpen: () => false });
    const pane = new NotePaneHarness("first\n\nsecond ", host.extension);
    Object.assign(pane.doc.defaultView, { localStorage: { getItem: () => language } });
    let ended = 0;
    let draws = 0;
    panels.set([{ id: "box", at: 2, render(body) { draws++; body.textContent = "words in the box"; } }]);
    for (const c of "abcd") pane.dispatch({ changes: { from: pane.state.doc.length, insert: c } });
    assert.equal(draws, 1, "a panel without a key keeps its input by id");
    for (const key of ["two", "three"]) {
      panels.set([{ id: "box", key, at: 2, render(body, ctx) {
        body.textContent = "unfinished";
        ctx.life.own(() => { ended++; });
        ctx.life.own(() => { throw Error("cleanup"); });
        throw Error("render");
      } }]);
      assert.equal(pane.mountedWidgets[0]?.el.textContent, message);
      pane.dispatch({ changes: { from: pane.state.doc.length, insert: "." } });
    }
    assert.equal(pane.state.doc.toString(), "first\n\nsecond abcd..");
    assert.equal(ended, 2);
    assert.deepEqual(faults, ["mention.box.render", "mention.box.cleanup"]);
    pane.destroy();
  });
}

test(
  "editor.note-panels draws a block widget below a paragraph, preserves DOM across edits with key, never writes into note, and cleans up on close/module-off/10x toggle",
  { tags: ["editor.live-field"] },
  async () => {
    const host = createNoteHost();
    const panelHosts = new Map<string, NotePanelHost>();
    const mountedCtxs: NotePanelContext[] = [];
    let renderCalls = 0;
    let cleanups = 0;
    let watchStops = 0;

    const askPanels: ContributedNotePanels = {
      id: "mention.panels",
      data: { order: 1 },
      code: {
        watch(panelHost) {
          panelHosts.set(panelHost.pane, panelHost);
          return () => {
            watchStops++;
            panelHosts.delete(panelHost.pane);
          };
        },
      },
    };

    let activePanels: readonly ContributedNotePanels[] = [askPanels];
    host.activate({
      triggers: () => [],
      noteMarks: () => [],
      notePanels: () => activePanels,
      isSuggestOpen: () => false,
    });

    const initial = "Para one\n\nPara two with @AlphainO here\n\nPara three";
    const pane1 = new NotePaneHarness(initial, host.extension, { note: "Plan.md", docName: "win-1" });
    const pane2 = new NotePaneHarness(initial, host.extension, { note: "Plan.md", docName: "win-2" });
    await flushMicrotasks();

    assert.equal(panelHosts.size, 2);
    const [pane1Id, pane2Id] = [...panelHosts.keys()];
    const p1Host = panelHosts.get(pane1Id!)!;
    const p2Host = panelHosts.get(pane2Id!)!;

    const atIdx = initial.indexOf("@AlphainO");
    pane1.dispatch({
      effects: addPicks.of([
        { id: "pick-1", trigger: "mention.at", value: "agent:alphaino", text: "@AlphainO", from: atIdx, to: atIdx + 9 },
      ]),
    });

    p1Host.set([
      {
        id: "ask-box-1",
        at: atIdx,
        pickId: "pick-1",
        key: "v1",
        label: "Model and thinking",
        render(el, ctx) {
          renderCalls++;
          mountedCtxs.push(ctx);
          const box = el.ownerDocument.createElement("div");
          box.textContent = "Claude · High";
          el.appendChild(box);
          ctx.life.own(() => {
            cleanups++;
          });
          return () => {
            cleanups++;
          };
        },
      },
    ]);

    assert.equal(pane1.state.doc.toString(), initial, "panel must never write into note text");
    const widgets1 = pane1.mountedWidgets.filter(w => w.block && w.el.classList.contains("orbit-note-panel"));
    assert.equal(widgets1.length, 1);
    assert.equal(widgets1[0]?.el.ownerDocument, pane1.doc);
    const body1 = widgets1[0]?.el.querySelector(".orbit-note-panel-body");
    assert.equal(body1?.textContent, "Claude · High");
    assert.ok(widgets1[0]?.el.getAttribute("aria-labelledby"), "accessible label survives render()");
    assert.equal(mountedCtxs[0]?.paragraph.text, "Para two with @AlphainO here");
    assert.equal(renderCalls, 1);

    pane1.dispatch({ changes: { from: 0, insert: "Header\n\n" }, userEvent: "input.type" });
    const widgetsAfterEdit = pane1.mountedWidgets.filter(w => w.block && w.el.classList.contains("orbit-note-panel"));
    assert.equal(widgetsAfterEdit.length, 1);
    assert.equal(renderCalls, 1, "unchanged key preserves mounted panel DOM across edits");
    assert.equal(widgetsAfterEdit[0]?.from, pane1.state.doc.toString().indexOf("here") + 5, "at the beginning of the next line, since Obsidian takes the line breaks behind a box at the end of a line away");

    p2Host.set([
      {
        id: "refusal-1",
        at: 2,
        key: "r1",
        render(el) {
          el.textContent = "Agent unavailable";
        },
      },
    ]);
    const widgets2 = pane2.mountedWidgets.filter(w => w.block && w.el.classList.contains("orbit-note-panel"));
    assert.equal(widgets2.length, 1);
    assert.equal(widgets2[0]?.el.ownerDocument, pane2.doc);

    mountedCtxs[0]!.close();
    assert.equal(pane1.mountedWidgets.filter(w => w.block).length, 0);
    assert.equal(mountedCtxs[0]!.life.ended, true);
    assert.equal(cleanups, 2);

    for (let i = 0; i < 10; i++) {
      activePanels = [];
      host.syncNotePanels();
      assert.equal(pane2.mountedWidgets.filter(w => w.block).length, 0);
      activePanels = [askPanels];
      host.syncNotePanels();
      panelHosts.get(pane2Id!)?.set([
        {
          id: `box-${i}`,
          at: 2,
          key: `k-${i}`,
          render(el) {
            el.textContent = `Round ${i}`;
          },
        },
      ]);
      assert.equal(pane2.mountedWidgets.filter(w => w.block).length, 1);
    }

    activePanels = [];
    host.syncNotePanels();
    assert.equal(pane2.mountedWidgets.filter(w => w.block).length, 0);
    assert.ok(watchStops >= 20);

    pane1.destroy();
    pane2.destroy();
    host.deactivate();
  },
);

test(
  "clicking quiet Ask button on a picked name opens a below-paragraph panel on the same NotePaneId without writing into the note",
  { tags: ["editor.live-field", "editor.insert-menu"] },
  async () => {
    const host = createNoteHost();
    const panelHosts = new Map<string, NotePanelHost>();
    const openedPanels: string[] = [];

    const panelsContributor: ContributedNotePanels = {
      id: "mention.ask-box",
      data: {},
      code: {
        watch(panelHost) {
          panelHosts.set(panelHost.pane, panelHost);
          return () => {
            panelHosts.delete(panelHost.pane);
          };
        },
      },
    };

    const atTrigger: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      find: () => ["AlphainO"],
      show: () => {},
      text: name => `@${name} `,
      value: name => `agent:${name}`,
      waiting: ({ pick }) => (openedPanels.includes(pick.id) ? null : { label: "Ask" }),
      act(run) {
        const panelHost = panelHosts.get(run.pane);
        assert.ok(panelHost, "act() pane ID must match notePanels NotePaneId");
        const pick = run.pick ?? run.picks[0]!;
        openedPanels.push(pick.id);
        panelHost.set([
          {
            id: `ask-${pick.id}`,
            at: run.paragraph.to,
            pickId: pick.id,
            key: `open-${pick.id}`,
            render(el, ctx) {
              el.textContent = "Model: default · Thinking: standard";
              ctx.life.own(() => {
                const idx = openedPanels.indexOf(pick.id);
                if (idx >= 0) openedPanels.splice(idx, 1);
                run.refresh();
              });
            },
          },
        ]);
        run.refresh();
      },
    };

    host.activate({
      triggers: () => [atTrigger],
      noteMarks: () => [],
      notePanels: () => [panelsContributor],
      isSuggestOpen: () => false,
    });

    const pane = new NotePaneHarness("Check @Al please", host.extension, { note: "Work.md" });
    await flushMicrotasks();

    choose(
      pane.view,
      { trigger: atTrigger, item: "AlphainO" },
      { query: "Al", note: "Work.md", where: "note", sends: false, inside: [], signal: new AbortController().signal },
      6,
      9,
    );

    const beforeClickDoc = pane.state.doc.toString();
    assert.equal(beforeClickDoc, "Check @AlphainO  please");
    const askBtn = pane.mountedWidgets.find(w => w.el.classList.contains("orbit-note-pick-action"));
    assert.ok(askBtn);

    askBtn.el.dispatchEvent(new MiniEvent("click"));
    assert.equal(pane.state.doc.toString(), beforeClickDoc, "opening panel never writes into note");
    assert.equal(pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action")).length, 0);
    const panel = pane.mountedWidgets.find(w => w.block && w.el.classList.contains("orbit-note-panel"));
    assert.ok(panel, "panel opens directly below the paragraph in the same pane");
    assert.equal(panel.el.querySelector(".orbit-note-panel-body")?.textContent, "Model: default · Thinking: standard");

    pane.destroy();
    host.deactivate();
  },
);

test(
  "note-marks sanitizes multi-class names, isolates hover per pane, cleans leaked owner listeners, cancels pending sets on teardown, and clears on note switch",
  { tags: ["editor.live-field"] },
  async () => {
    const host = createNoteHost();
    let changeCallsA = 0;
    let changeCallsB = 0;
    const hovers: Array<{ pane: string; id: string } | null> = [];

    const ownerA: ContributedNoteMarks = {
      id: "mod.a",
      data: { order: 1 },
      code: {
        watch(h) {
          h.onChange(() => {
            changeCallsA++;
          });
          h.set([
            {
              id: "m1",
              from: 0,
              to: 5,
              className: "first-cls second-cls",
            },
          ], h.version);
          return () => {};
        },
        onHover(click) {
          hovers.push(click ? { pane: click.pane, id: click.mark.id } : null);
        },
      },
    };
    const ownerB: ContributedNoteMarks = {
      id: "mod.b",
      data: { order: 2 },
      code: {
        watch(h) {
          h.onChange(() => {
            changeCallsB++;
          });
          h.set([{ id: "m2", from: 6, to: 11 }], h.version);
          return () => {};
        },
      },
    };

    let active: readonly ContributedNoteMarks[] = [ownerA, ownerB];
    host.activate({
      triggers: () => [],
      noteMarks: () => active,
      notePanels: () => [],
      isSuggestOpen: () => false,
    });

    const pane1 = new NotePaneHarness("Hello world here", host.extension, { note: "A.md" });
    const pane2 = new NotePaneHarness("Hello world here", host.extension, { note: "A.md" });
    active = [ownerB];
    host.syncNoteMarks();
    await flushMicrotasks();

    assert.equal(pane1.collectDecorations().marks.length, 1, "pending set from torn-down ownerA must never resurrect");
    assert.equal(pane1.collectDecorations().marks[0]?.spec.attributes["data-orbit-mark-owner"], "mod.b");

    pane1.dispatch({ changes: { from: 16, insert: "!" }, userEvent: "input.type" });
    assert.equal(changeCallsA, 0, "ownerA change listener must be cleaned automatically on teardown");
    assert.equal(changeCallsB, 1);

    active = [ownerA];
    host.syncNoteMarks();
    await flushMicrotasks();
    const markA = pane1.collectDecorations().marks[0];
    assert.ok(String(markA?.spec.class ?? "").includes("first-cls second-cls"), "multi-class mark.className must be preserved");

    const mkTarget = (pane: NotePaneHarness) => {
      const el = pane.doc.createElement("span");
      el.setAttribute("data-orbit-mark-owner", "mod.a");
      el.setAttribute("data-orbit-mark-id", "m1");
      pane.dom.appendChild(el);
      return el;
    };
    const el1 = mkTarget(pane1);
    const el2 = mkTarget(pane2);
    pane1.fireDom("mouseover", new MiniEvent("mouseover", { target: el1 }));
    pane2.fireDom("mouseover", new MiniEvent("mouseover", { target: el2 }));
    assert.equal(hovers.length, 2, "hovering same mark ID in second pane must fire onHover with second pane ID");
    assert.notEqual(hovers[0]?.pane, hovers[1]?.pane);

    const posClicks: NoteMarkClick[] = [];
    const ownerPos: ContributedNoteMarks = {
      id: "mod.pos",
      data: { order: 3 },
      code: {
        watch(h) {
          h.set([{ id: "m-pos", from: 0, to: 5 }], h.version);
          return () => {};
        },
        onClick(click) {
          posClicks.push(click);
        },
      },
    };
    active = [ownerA, ownerPos];
    host.syncNoteMarks();
    await flushMicrotasks();
    (pane1.view as unknown as { posAtCoords: () => number }).posAtCoords = () => 2;
    pane1.fireDom("click", new MiniEvent("click", { target: pane1.dom }));
    assert.equal(posClicks.length, 1, "posAtCoords fallback delivers onClick when CM6 re-renders mark span between mousedown and mouseup");
    assert.equal(posClicks[0]?.mark.id, "m-pos");

    pane1.switchNote("B.md", "Different note");
    assert.equal(pane1.collectDecorations().marks.length, 0, "note switch clears previous note marks immediately");

    pane1.destroy();
    pane2.destroy();
    host.deactivate();
  },
);

test(
  "note-picks defers synchronous refresh() called inside onPicks without re-entrant CM6 update",
  { tags: ["editor.live-field", "editor.insert-menu"] },
  async () => {
    const host = createNoteHost();
    let ready = false;
    let onPicksCount = 0;
    const at: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      find: () => ["AlphainO"],
      show: () => {},
      text: name => `@${name} `,
      value: name => `agent:${name}`,
      onPicks(update) {
        onPicksCount++;
        ready = true;
        update.refresh();
      },
      waiting: () => (ready ? { label: "Ask" } : null),
    };

    host.activate({
      triggers: () => [at],
      noteMarks: () => [],
      notePanels: () => [],
      isSuggestOpen: () => false,
    });

    const pane = new NotePaneHarness("Check @Al", host.extension, { note: "Note.md" });
    choose(
      pane.view,
      { trigger: at, item: "AlphainO" },
      { query: "Al", note: "Note.md", where: "note", sends: false, inside: [], signal: new AbortController().signal },
      6,
      9,
    );
    await flushMicrotasks();
    assert.equal(onPicksCount, 1);
    assert.equal(pane.mountedWidgets.filter(w => w.el.classList.contains("orbit-note-pick-action")).length, 1);
    const chipMarks = pane.collectDecorations().marks.filter(m => String(m.spec.class ?? "").includes("orbit-pick-chip"));
    assert.equal(chipMarks.length, 1, "active pick must carry shared .orbit-pick-chip Decoration.mark");

    pane.destroy();
    host.deactivate();
  },
);

test(
  "resolved note marks stay solid while muted possible places stay dotted",
  { tags: ["editor.live-field"] },
  () => {
    const css = readFileSync(new URL("../../../src/ui/rich-field/field.css", import.meta.url), "utf8");
    const ruleFor = (tone: string): string => {
      const re = new RegExp(`\\.orbit-note-mark\\[data-orbit-tone="${tone}"\\][^{]*\\{([^}]*)\\}`);
      const match = re.exec(css);
      assert.ok(match, `missing rule for tone ${tone}`);
      return match[1]!;
    };
    const resolvedRule = ruleFor("resolved");
    const mutedRule = ruleFor("muted");
    assert.match(resolvedRule, /text-decoration-style:\s*solid\s*;/);
    assert.doesNotMatch(resolvedRule, /text-decoration-style:\s*dotted\s*;/);
    assert.match(mutedRule, /text-decoration-style:\s*dotted\s*;/);
  },
);

test(
  "Live Preview marks replaced table, cell, formula, and callout widgets without taxing notes without marks",
  { tags: ["editor.live-field"] },
  async () => {
    const body = [
      "| Boat | Fee |",
      "| --- | --- |",
      "| Anna | 40 |",
      "| Bera | 45 |",
      "",
      "$$",
      "a^2+b^2=c^2",
      "$$",
      "",
      "> [!note] Ropes",
      "> Every rope is counted twice.",
      "",
      "Plain paragraph.",
    ].join("\n");
    const tableFrom = 0;
    const tableTo = body.indexOf("\n\n$$");
    const annaFrom = body.indexOf("Anna");
    const annaTo = annaFrom + "Anna".length;
    const formulaFrom = body.indexOf("$$");
    const formulaTo = body.indexOf("$$", formulaFrom + 2) + 2;
    const calloutFrom = body.indexOf("> [!note]");
    const calloutTo = body.indexOf("\n\nPlain");
    const plainFrom = body.indexOf("Plain");
    const plainTo = plainFrom + "Plain".length;

    const clicks: NoteMarkClick[] = [];
    const markState: { host: NoteMarkHost | null } = { host: null };
    const owner: ContributedNoteMarks = {
      id: "comment.marks",
      data: { order: 1 },
      code: {
        watch(h) {
          markState.host = h;
          return () => { markState.host = null; };
        },
        onClick(click) {
          clicks.push(click);
        },
      },
    };
    const host = createNoteHost();
    host.activate({
      triggers: () => [],
      noteMarks: () => [owner],
      notePanels: () => [],
      isSuggestOpen: () => false,
    });

    const pane = new NotePaneHarness(body, host.extension, { note: "Harbour.md", live: true });

    const mkCell = (tag: string, text: string) => {
      const cell = pane.doc.createElement(tag);
      cell.textContent = text;
      return cell;
    };
    const mkRow = (tag: string, values: string[]) => {
      const tr = pane.doc.createElement("tr");
      for (const value of values) tr.appendChild(mkCell(tag, value));
      return tr;
    };
    const tableWidget = pane.doc.createElement("div");
    tableWidget.className = "cm-embed-block cm-table-widget markdown-rendered";
    const tableEl = pane.doc.createElement("table");
    tableEl.appendChild(mkRow("th", ["Boat", "Fee"]));
    tableEl.appendChild(mkRow("td", ["Anna", "40"]));
    tableEl.appendChild(mkRow("td", ["Bera", "45"]));
    tableWidget.appendChild(tableEl);

    const formulaWidget = pane.doc.createElement("div");
    formulaWidget.className = "math math-block cm-embed-block";
    formulaWidget.textContent = "a^2+b^2=c^2";

    const calloutWidget = pane.doc.createElement("div");
    calloutWidget.className = "cm-embed-block cm-callout";
    const calloutBody = pane.doc.createElement("p");
    calloutBody.textContent = "Every rope is counted twice.";
    calloutWidget.appendChild(calloutBody);

    pane.scrollDOM.appendChild(tableWidget);
    pane.scrollDOM.appendChild(formulaWidget);
    pane.scrollDOM.appendChild(calloutWidget);

    const widgetStarts = new Map<unknown, number>([
      [tableWidget, tableFrom],
      [formulaWidget, formulaFrom],
      [calloutWidget, calloutFrom],
    ]);
    let posAtDomCalls = 0;
    const viewAny = pane.view as unknown as Record<string, unknown>;
    viewAny["posAtDOM"] = (node: unknown) => {
      posAtDomCalls++;
      return widgetStarts.get(node) ?? -1;
    };
    viewAny["viewportLineBlocks"] = [
      { from: tableFrom, to: tableTo, type: 3 },
      { from: formulaFrom, to: formulaTo, type: 3 },
      { from: calloutFrom, to: calloutTo, type: 3 },
      { from: plainFrom, to: body.length, type: 0 },
    ];

    pane.dispatch({ selection: { anchor: plainFrom } });
    assert.equal(posAtDomCalls, 0, "a note without marks must not inspect widget DOM");

    assert.ok(markState.host);
    const activeMarkHost = markState.host;
    activeMarkHost.set(
      [
        { id: "m-table", from: tableFrom, to: tableTo, kind: "block", tone: "accent", title: "Whole table" },
        { id: "m-cell", from: annaFrom, to: annaTo, kind: "block", tone: "accent", title: "Anna cell" },
        { id: "m-formula", from: formulaFrom, to: formulaTo, kind: "block", tone: "resolved", title: "Formula" },
        { id: "m-callout", from: calloutFrom, to: calloutTo, kind: "block", tone: "muted", title: "Callout" },
        { id: "m-plain", from: plainFrom, to: plainTo, kind: "inline", tone: "accent" },
      ],
      activeMarkHost.version,
    );
    await flushMicrotasks();

    const annaCell = tableEl.querySelectorAll("td")[0]!;
    assert.equal(tableWidget.getAttribute("data-orbit-mark-owner"), "comment.marks");
    assert.equal(tableWidget.getAttribute("data-orbit-mark-id"), "m-table");
    assert.equal(tableWidget.getAttribute("data-orbit-tone"), "accent");
    assert.ok(tableWidget.classList.contains("orbit-note-mark-widget"));
    assert.equal(annaCell.getAttribute("data-orbit-mark-owner"), "comment.marks");
    assert.equal(annaCell.getAttribute("data-orbit-mark-id"), "m-cell");
    assert.ok(annaCell.classList.contains("orbit-note-mark"));
    assert.equal(formulaWidget.getAttribute("data-orbit-mark-id"), "m-formula");
    assert.equal(formulaWidget.getAttribute("data-orbit-tone"), "resolved");
    assert.equal(calloutWidget.getAttribute("data-orbit-mark-id"), "m-callout");
    assert.equal(calloutWidget.getAttribute("data-orbit-tone"), "muted");

    pane.fireDom("click", new MiniEvent("click", { target: annaCell }));
    pane.fireDom("click", new MiniEvent("click", { target: formulaWidget }));
    pane.fireDom("click", new MiniEvent("click", { target: calloutWidget }));
    assert.deepEqual(clicks.map(c => c.mark.id), ["m-cell", "m-formula", "m-callout"]);

    const plainMark = pane.collectDecorations().marks.find(m => m.spec.attributes?.["data-orbit-mark-id"] === "m-plain");
    assert.ok(plainMark, "normal inline marks outside replaced widgets must remain unchanged");

    activeMarkHost.set([], activeMarkHost.version);
    await flushMicrotasks();
    assert.equal(tableWidget.getAttribute("data-orbit-mark-owner"), null, "clearing marks strips widget attributes cleanly");
    assert.equal(annaCell.getAttribute("data-orbit-mark-owner"), null);
    assert.equal(formulaWidget.getAttribute("data-orbit-mark-owner"), null);
    assert.equal(calloutWidget.getAttribute("data-orbit-mark-owner"), null);
    assert.ok(tableWidget.classList.contains("cm-table-widget"), "Obsidian widget classes must survive cleanup");

    pane.destroy();
    host.deactivate();
  },
);

test(
  "F6 enters a panel without changing Tab; Escape and close return focus, but closing the note never refocuses a dying view",
  { tags: ["editor.submit-keys", "editor.live-field"] },
  async () => {
    const body = "First paragraph.\n\nSecond paragraph.";
    const panelState: { host: NotePanelHost | null } = { host: null };
    let stopBtn: MiniEl | null = null;
    let undoBtn: MiniEl | null = null;
    let secondBtn: MiniEl | null = null;
    let panelClose: (() => void) | null = null;

    const contributor: ContributedNotePanels = {
      id: "mention.panel",
      data: { order: 1 },
      code: {
        watch(h) {
          panelState.host = h;
          return () => { panelState.host = null; };
        },
      },
    };
    const host = createNoteHost();
    host.activate({
      triggers: () => [],
      noteMarks: () => [],
      notePanels: () => [contributor],
      isSuggestOpen: () => false,
    });

    const pane = new NotePaneHarness(body, host.extension, { note: "Harbour.md" });
    pane.view.focus();
    pane.dispatch({ selection: { anchor: 5 } });

    const f6NoPanel = new MiniEvent("keydown", { key: "F6", target: pane.scrollDOM });
    assert.equal(pane.fireDom("keydown", f6NoPanel), false, "F6 must not consume key when no panel is open");
    assert.equal(f6NoPanel.defaultPrevented, false);

    assert.ok(panelState.host);
    panelState.host.set([
      {
        id: "p-1",
        at: 5,
        label: "Agent answer",
        render(el, ctx) {
          panelClose = ctx.close;
          const doc = el.ownerDocument as unknown as MiniDoc;
          stopBtn = doc.createElement("button");
          stopBtn.textContent = "Stop";
          undoBtn = doc.createElement("button");
          undoBtn.textContent = "Undo";
          el.appendChild(stopBtn as unknown as Node);
          el.appendChild(undoBtn as unknown as Node);
        },
      },
      {
        id: "p-2",
        at: body.indexOf("Second") + 2,
        label: "Second answer",
        render(el) {
          const doc = el.ownerDocument as unknown as MiniDoc;
          secondBtn = doc.createElement("button");
          secondBtn.textContent = "Stop 2";
          el.appendChild(secondBtn as unknown as Node);
        },
      },
    ]);
    await flushMicrotasks();

    const tabEvent = new MiniEvent("keydown", { key: "Tab", target: pane.scrollDOM });
    assert.equal(pane.fireDom("keydown", tabEvent), false, "Tab must stay ordinary Tab in editor text");
    assert.equal(tabEvent.defaultPrevented, false);
    assert.equal(pane.state.doc.toString(), body);

    const f6Enter = new MiniEvent("keydown", { key: "F6", target: pane.scrollDOM });
    assert.equal(pane.fireDom("keydown", f6Enter), true, "F6 enters the current paragraph panel");
    assert.equal(f6Enter.defaultPrevented, true);
    assert.ok(pane.doc.activeElement === stopBtn, "focus must land on Stop in the current paragraph panel");
    assert.equal(pane.state.doc.toString(), body, "entering panel must never edit the note");

    const f6Next = new MiniEvent("keydown", { key: "F6", target: stopBtn! });
    stopBtn!.dispatchEvent(f6Next);
    assert.equal(f6Next.defaultPrevented, true);
    assert.ok(pane.doc.activeElement === secondBtn, "F6 inside a panel cycles to the next panel");

    const escEvent = new MiniEvent("keydown", { key: "Escape", target: secondBtn! });
    secondBtn!.dispatchEvent(escEvent);
    assert.equal(escEvent.defaultPrevented, true);
    assert.ok(pane.doc.activeElement === pane.scrollDOM, "Escape inside a panel returns focus to the editor");
    assert.equal(pane.state.selection.main.head, 5, "cursor position must be preserved");

    assert.equal((host as unknown as { focusPanel(): boolean }).focusPanel(), true, "command focusPanel enters panel");
    assert.ok(pane.doc.activeElement === stopBtn);

    panelClose!();
    await flushMicrotasks();
    assert.ok(pane.doc.activeElement === pane.scrollDOM, "closing a focused panel returns focus to the editor");

    const prevMobile = Platform.isMobile;
    (Platform as { isMobile: boolean }).isMobile = true;
    try {
      const f6Mobile = new MiniEvent("keydown", { key: "F6", target: pane.scrollDOM });
      assert.equal(pane.fireDom("keydown", f6Mobile), false, "mobile leaves F6 alone");
    } finally {
      (Platform as { isMobile: boolean }).isMobile = prevMobile;
    }

    secondBtn!.focus();
    pane.destroy();
    await flushMicrotasks();
    assert.equal(pane.view.hasFocus, false, "a focused panel must not focus an editor being destroyed");
    host.deactivate();
  },
);

test("two names in a line share one action at its end, and a panel beside the text is a sign there and no line below", { tags: ["editor.live-field"] }, async () => {
  const host = createNoteHost(), hosts: NotePanelHost[] = [];
  const at: Trigger<string> = { id: "mention.at", opens: "@", find: () => [], show: () => {}, text: name => name, value: name => name, waiting: () => ({ label: "Ask" }), act: () => {} };
  host.activate({
    triggers: () => [at], noteMarks: () => [], isSuggestOpen: () => false,
    notePanels: () => [{ id: "mention.box", data: {}, code: { watch(panelHost) { hosts.push(panelHost); return () => {}; } } }],
  });
  const line = "@Ada and @Bob: which paper?", text = line + "\nIts second line\n\nAfterwards", pane = new NotePaneHarness(text, host.extension, { note: "Work.md" });
  await flushMicrotasks();
  pane.dispatch({ effects: addPicks.of([
    { id: "ada", trigger: "mention.at", value: "Ada", text: "@Ada", from: 0, to: 4 }, { id: "bob", trigger: "mention.at", value: "Bob", text: "@Bob", from: 9, to: 13 },
  ]) });
  const placed = (of: string) => pane.mountedWidgets.filter(({ el }) => el.classList.contains(of));
  assert.deepEqual(placed("orbit-note-pick-action").map(({ from }) => from), [line.length]);
  const panel = { id: "undo", at: 4, pickId: "ada", render(el: HTMLElement) { el.textContent = "Undo"; } };
  hosts[0]!.set([{ ...panel, beside: true }]);
  assert.deepEqual(placed("orbit-note-panel").map(({ from, block, el }) => [from, Boolean(block), el.tagName.toLowerCase()]), [[line.length, false, "span"]]);
  hosts[0]!.set([panel]);
  assert.deepEqual(placed("orbit-note-panel").map(({ block }) => Boolean(block)), [true], "the same panel with something to say stands below again");
  assert.equal(pane.state.doc.toString(), text);
  pane.destroy();
});
