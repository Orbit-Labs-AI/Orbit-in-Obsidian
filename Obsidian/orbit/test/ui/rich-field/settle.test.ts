import { signal } from "@preact/signals";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { App } from "obsidian";
import { installObsidianStub } from "./obsidian-stub.ts";
import { deferred, FakeClock, MemoryDraftStore, standInMergeThree } from "./test-standins.ts";

installObsidianStub();

const { Component } = await import("obsidian");
const { OrbitComposer } = await import("../../../src/ui/rich-field/composer.ts");
const { byOrbit, oneLine, setLocked, unlocked } = await import("../../../src/ui/rich-field/core.ts");
const { Writings } = await import("../../../src/ui/rich-field/drafts.ts");
const { addPicks, picked } = await import("../../../src/ui/rich-field/picks.ts");
const { OrbitText } = await import("../../../src/ui/rich-field/text.ts");
const { FIELD_WORDS, say } = await import("../../../src/ui/rich-field/words.ts");
const { SETTLE_TIMEOUT_MS } = await import("../../../src/ui/rich-field/writer.ts");

import type { Inner, OrbitField } from "../../../src/ui/rich-field/field.ts";
import type { Base, ComposerOptions, DraftKey, FieldOptions, Picked, Sent, TextOptions, Trigger } from "../../../src/ui/rich-field/types.ts";
import type { Shared } from "../../../src/ui/rich-field/writer.ts";

class TestEl {
  readonly tagName: string;
  readonly classes = new Set<string>();
  readonly attrs = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly children: TestEl[] = [];
  parentElement: TestEl | null = null;
  textContentValue = "";
  disabled = false;
  type = "";
  scrollTop = 0;
  clientHeight = 0;
  scrollHeight = 0;
  rectTop = 0;
  overflowY = "visible";
  readonly ownerDocument: {
    readonly defaultView: {
      readonly Event: typeof Event;
      readonly localStorage: { getItem(k: string): string | null };
      readonly document: { readonly documentElement: { readonly lang: string } };
      getSelection(): { readonly isCollapsed: boolean } | null;
      getComputedStyle(): { readonly overflowY: string };
      matchMedia(): { readonly matches: boolean };
    };
    readonly body: object;
    readonly activeElement: TestEl | null;
    hasFocus(): boolean;
    createElement(tag: string): TestEl;
  };
  readonly classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): boolean;
    contains(name: string): boolean;
  };

  constructor(tag: string, lang = "en") {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = {
      defaultView: {
        Event,
        localStorage: { getItem: key => (key === "language" ? lang : null) },
        document: { documentElement: { lang } },
        getSelection: () => ({ isCollapsed: true }),
        getComputedStyle: (target?: TestEl) => ({ overflowY: target?.overflowY ?? "visible" }),
        matchMedia: () => ({ matches: false }),
      },
      body: {},
      activeElement: null,
      hasFocus: () => true,
      createElement: (nextTag: string) => new TestEl(nextTag, lang),
    };
    this.classList = {
      add: (...names: string[]) => {
        for (const name of names) this.classes.add(name);
      },
      remove: (...names: string[]) => {
        for (const name of names) this.classes.delete(name);
      },
      toggle: (name: string, force?: boolean) => {
        const on = force === undefined ? !this.classes.has(name) : force;
        if (on) this.classes.add(name);
        else this.classes.delete(name);
        return on;
      },
      contains: (name: string) => this.classes.has(name),
    };
  }

  get childNodes(): TestEl[] {
    return this.children;
  }

  get className(): string {
    return [...this.classes].join(" ");
  }

  set className(value: string) {
    this.classes.clear();
    for (const part of value.split(/\s+/).filter(Boolean)) this.classes.add(part);
  }

  get textContent(): string {
    return this.textContentValue + this.children.map(child => child.textContent).join("");
  }

  set textContent(value: string) {
    this.children.length = 0;
    this.textContentValue = value;
  }

  setText(value: string): void {
    this.textContent = value;
  }

  addClass(cls: string): void {
    for (const part of cls.split(/\s+/).filter(Boolean)) this.classes.add(part);
  }

  toggleClass(cls: string, force: boolean): void {
    this.classList.toggle(cls, force);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  appendChild(child: TestEl): TestEl {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  prepend(child: TestEl): void {
    child.parentElement = this;
    this.children.unshift(child);
  }

  replaceChildren(...nodes: TestEl[]): void {
    this.children.length = 0;
    this.textContentValue = "";
    for (const node of nodes) this.appendChild(node);
  }

  empty(): void {
    this.replaceChildren();
  }

  remove(): void {
    if (!this.parentElement) return;
    const at = this.parentElement.children.indexOf(this);
    if (at >= 0) this.parentElement.children.splice(at, 1);
    this.parentElement = null;
  }

  createEl(tag: string, opts?: string | { cls?: string; text?: string; attr?: Record<string, string> }): TestEl {
    const child = new TestEl(tag, this.ownerDocument.defaultView.document.documentElement.lang);
    if (typeof opts === "string") child.addClass(opts);
    else if (opts) {
      if (opts.cls) child.addClass(opts.cls);
      if (opts.text) child.textContentValue = opts.text;
      if (opts.attr) {
        for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      }
    }
    return this.appendChild(child);
  }

  createDiv(opts?: string | { cls?: string; text?: string; attr?: Record<string, string> }): TestEl {
    return this.createEl("div", opts);
  }

  createSpan(opts?: string | { cls?: string; text?: string; attr?: Record<string, string> }): TestEl {
    return this.createEl("span", opts);
  }

  contains(other: TestEl | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number; width: number; height: number } {
    return { top: this.rectTop, bottom: this.rectTop + this.clientHeight, left: 0, right: 600, width: 600, height: this.clientHeight };
  }
  focus(): void {}
  readonly #listeners = new Map<string, Array<(e: unknown) => void>>();
  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(fn);
    this.#listeners.set(type, list);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.#listeners.get(type);
    if (!list) return;
    const at = list.indexOf(fn);
    if (at >= 0) list.splice(at, 1);
  }
  dispatchEvent(event: { readonly type: string }): void {
    for (const fn of [...(this.#listeners.get(event.type) ?? [])]) fn(event);
  }
  click(): void { this.dispatchEvent({ type: "click" }); }
  closest(): TestEl | null { return null; }
  querySelector(): TestEl | null { return null; }
  querySelectorAll(): TestEl[] { return []; }
}

class HeadlessField extends Component {
  readonly el: TestEl;
  readonly view: EditorView;
  readonly kind = "plain" as const;
  readonly options: FieldOptions;
  #locked = false;
  #state: EditorState;
  readonly #onUpdate: (typed: boolean, update: ViewUpdate) => void;

  constructor(
    parent: TestEl,
    options: FieldOptions,
    onUpdate: (typed: boolean, update: ViewUpdate) => void,
  ) {
    super();
    this.options = options;
    this.el = parent.createDiv("orbit-field");
    this.#onUpdate = onUpdate;
    const shape = options.shape ?? "short";
    const raw = options.text ?? "";
    const doc = shape === "line" ? raw.replace(/\r?\n[ \t]*/g, " ") : raw.replace(/\r\n?/g, "\n");
    this.#state = EditorState.create({
      doc,
      extensions: [picked, unlocked, ...(shape === "line" ? [oneLine] : [])],
    });
    const scroller = this.el.createDiv("cm-scroller");
    scroller.overflowY = "auto";
    const contentDOM = scroller.createDiv("cm-content");
    const self = this;
    const measureQueue: Array<() => void> = [];
    this.view = {
      get state() {
        return self.#state;
      },
      composing: false,
      scrollDOM: scroller as unknown as HTMLElement,
      contentDOM: contentDOM as unknown as HTMLElement,
      lineBlockAt: (pos: number) => {
        const ratio = self.#state.doc.length ? pos / self.#state.doc.length : 0;
        return { top: Math.round(ratio * Math.max(0, scroller.scrollHeight - 22)), height: 22 };
      },
      coordsAtPos: (pos: number) => {
        if (!scroller.scrollHeight) return null;
        const ratio = self.#state.doc.length ? pos / self.#state.doc.length : 0;
        const docY = Math.round(ratio * Math.max(0, scroller.scrollHeight - 22));
        const top = scroller.rectTop + docY - scroller.scrollTop;
        return { top, bottom: top + 22, left: 10, right: 20 };
      },
      requestMeasure: (spec?: { read?: (v: EditorView) => unknown; write?: (m: unknown, v: EditorView) => void }) => {
        if (!spec) return;
        measureQueue.push(() => {
          const m = spec.read?.(self.view);
          spec.write?.(m, self.view);
        });
        queueMicrotask(() => {
          const next = measureQueue.shift();
          next?.();
        });
      },
      dispatch(...specs: TransactionSpec[]) {
        const tr = self.#state.update(...specs);
        const startState = self.#state;
        self.#state = tr.state;
        const update = {
          view: self.view,
          state: self.#state,
          startState,
          docChanged: tr.docChanged,
          changes: tr.changes,
          transactions: [tr],
        } as unknown as ViewUpdate;
        self.#onUpdate(tr.docChanged, update);
      },
    } as unknown as EditorView;
  }

  get text(): string {
    return this.#state.doc.toString();
  }

  get empty(): boolean {
    return !this.text.trim();
  }

  get composing(): boolean {
    return false;
  }

  get locked(): boolean {
    return this.#locked;
  }

  set locked(value: boolean) {
    if (value === this.#locked) return;
    this.#locked = value;
    setLocked(this.view, value);
  }

  focus(at: "end" | number | { readonly x: number; readonly y: number } = "end"): void {
    const len = this.#state.doc.length;
    const pos =
      at === "end"
        ? len
        : typeof at === "number"
          ? Math.max(0, Math.min(at, len))
          : len;
    this.view.dispatch({ selection: { anchor: pos }, userEvent: "select" });
  }

  type(text: string): void {
    const end = this.#state.doc.length;
    this.view.dispatch({ changes: { from: end, to: end, insert: text }, userEvent: "input.type" });
  }
}

class TestableText extends OrbitText {
  onFieldCreated?: (field: HeadlessField) => void;
  protected override createField(parent: HTMLElement, options: FieldOptions, inner: Inner): OrbitField {
    const made = new HeadlessField(
      parent as unknown as TestEl,
      options,
      (typed, update) => inner.onUpdate?.(typed, update),
    );
    this.onFieldCreated?.(made);
    return made as unknown as OrbitField;
  }

  get headlessField(): HeadlessField | null {
    return this.field as unknown as HeadlessField | null;
  }
}

class TestableComposer extends OrbitComposer {
  protected override createField(parent: HTMLElement, options: FieldOptions, inner: Inner): OrbitField {
    return new HeadlessField(
      parent as unknown as TestEl,
      options,
      (typed, update) => inner.onUpdate?.(typed, update),
    ) as unknown as OrbitField;
  }

  get headlessField(): HeadlessField {
    return this.field as unknown as HeadlessField;
  }
}

function makeHost() {
  const owner = new Component();
  owner.load();
  const app = { vault: { getFileByPath: () => null } } as unknown as App;
  return { app, owner, language: signal("en" as const) };
}

test("OrbitText.settle saves clean edits, awaits in-flight saves including changed retries, and avoids double-send on onunload", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const calls: string[] = [];
  let attempt = 0;

  const host = makeHost();
  const parent = new TestEl("div", "en");
  const key: DraftKey = ["detail", "p1", "w1", "task-1", "title"];
  const text = host.owner.addChild(
    new TestableText(
      host,
      parent as unknown as HTMLElement,
      {
        shape: "line",
        label: "Title",
        draft: key,
        base: { text: "Alpha", revision: "1" },
        send: async value => {
          calls.push(value);
          attempt++;
          if (attempt === 1) return { changed: { text: "Remote: Alpha", revision: "2" } };
          return { done: true, base: { text: value, revision: "3" } };
        },
      } satisfies TextOptions,
      shared,
    ),
  );
  await text.ready;

  assert.equal(await text.settle(), "saved");
  assert.deepEqual(calls, []);

  text.edit();
  assert.equal(await text.settle(), "saved");
  assert.deepEqual(calls, []);

  text.edit();
  text.headlessField!.type(" Beta");
  const outcome = await text.settle();
  assert.equal(outcome, "saved");
  assert.equal(calls.length, 2);
  assert.equal(await store.get(key), null);

  host.owner.unload();
  await clock.flushMicrotasks();
  assert.equal(calls.length, 2);
});

test("OrbitText.settle returns kept on conflict, failure, restored draft, or 10-second timeout without hanging", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };

  {
    const host = makeHost();
    const key: DraftKey = ["detail", "p1", "w1", "task-2", "desc"];
    let calls = 0;
    const text = host.owner.addChild(
      new TestableText(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Description",
          draft: key,
          base: { text: "Line 1", revision: "1" },
          send: async () => {
            calls++;
            return { done: true };
          },
        },
        shared,
      ),
    );
    await text.ready;
    text.edit();
    text.headlessField!.type(" mine");
    assert.equal(text.changed({ text: "Line 1 theirs", revision: "2" }), false);
    assert.equal(await text.settle(), "kept");
    assert.equal(calls, 0);
    assert.equal((await store.get(key))?.text, "Line 1 mine");
    host.owner.unload();
  }

  {
    const host = makeHost();
    const key: DraftKey = ["detail", "p1", "w1", "task-3", "title"];
    const text = host.owner.addChild(
      new TestableText(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          shape: "line",
          label: "Title",
          draft: key,
          base: { text: "Old", revision: "1" },
          send: async (): Promise<Sent> => ({ failed: "Offline" }),
        },
        shared,
      ),
    );
    await text.ready;
    text.edit();
    text.headlessField!.type(" New");
    assert.equal(await text.settle(), "kept");
    assert.equal((await store.get(key))?.text, "Old New");
    host.owner.unload();
  }

  {
    const host = makeHost();
    const key: DraftKey = ["detail", "p1", "w1", "task-4", "desc"];
    const hang = deferred<Sent>();
    const text = host.owner.addChild(
      new TestableText(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Description",
          draft: key,
          base: { text: "Start", revision: "1" },
          send: () => hang.promise,
        },
        shared,
      ),
    );
    await text.ready;
    text.edit();
    text.headlessField!.type(" Hanging");
    let settled: string | null = null;
    const settling = text.settle().then(res => {
      settled = res;
      return res;
    });
    await clock.advance(SETTLE_TIMEOUT_MS - 1);
    assert.equal(settled, null);
    await clock.advance(1);
    assert.equal(await settling, "kept");
    assert.equal((await store.get(key))?.text, "Start Hanging");
    assert.ok((await store.get(key))?.sending);
    hang.resolve({ failed: "Late" });
    await clock.flushMicrotasks();
    host.owner.unload();
  }
});

test("OrbitComposer.settle keeps unsent drafts without sending, awaits in-flight sends, and times out at 10 seconds", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const hangBefore: Trigger = {
    id: "hang",
    opens: "@",
    find: () => [],
    show: () => {},
    text: () => "",
    before: () => new Promise<boolean>(() => {}),
  };
  const shared: Shared = { triggers: [hangBefore], writings, clock, merge: standInMergeThree, notify: () => {} };

  {
    const host = makeHost();
    const key: DraftKey = ["comment", "p1", "new", "c1"];
    let calls = 0;
    const composer = host.owner.addChild(
      new TestableComposer(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Reply",
          draft: key,
          send: async () => {
            calls++;
            return { done: true };
          },
        } satisfies ComposerOptions,
        shared,
      ),
    );
    await composer.ready;
    assert.equal(await composer.settle(), "saved");

    composer.headlessField.type("Unsent words");
    assert.equal(await composer.settle(), "kept");
    assert.equal(calls, 0);
    assert.equal((await store.get(key))?.text, "Unsent words");
    host.owner.unload();
  }

  {
    const host = makeHost();
    const key: DraftKey = ["comment", "p1", "new", "c2"];
    const gate = deferred<Sent>();
    const composer = host.owner.addChild(
      new TestableComposer(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Reply",
          draft: key,
          send: () => gate.promise,
        },
        shared,
      ),
    );
    await composer.ready;
    composer.headlessField.type("In flight");
    const sending = composer.send();
    await clock.flushMicrotasks();
    const settling = composer.settle();
    gate.resolve({ done: true });
    await sending;
    assert.equal(await settling, "saved");
    assert.equal(await store.get(key), null);
    host.owner.unload();
  }

  {
    const host = makeHost();
    const key: DraftKey = ["comment", "p1", "new", "c3"];
    const gate = deferred<Sent>();
    const composer = host.owner.addChild(
      new TestableComposer(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Reply",
          draft: key,
          send: () => gate.promise,
        },
        shared,
      ),
    );
    await composer.ready;
    composer.headlessField.type("Slow send");
    void composer.send();
    await clock.flushMicrotasks();
    const settling = composer.settle();
    await clock.advance(SETTLE_TIMEOUT_MS);
    assert.equal(await settling, "kept");
    assert.equal((await store.get(key))?.text, "Slow send");
    gate.resolve({ failed: "Late" });
    await clock.flushMicrotasks();
    host.owner.unload();
  }
});

test("blocker 1: a field opened while its text is being saved is locked immediately across reopen and second place", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const key: DraftKey = ["task", "b1-lock", "desc"];
  const gate = deferred<Sent>();
  const sentTexts: string[] = [];

  const host1 = makeHost();
  const text1 = host1.owner.addChild(
    new TestableText(
      host1,
      new TestEl("div", "en") as unknown as HTMLElement,
      {
        label: "Description",
        draft: key,
        base: { text: "Old text.", revision: "1" },
        send: text => {
          sentTexts.push(text);
          return gate.promise;
        },
      },
      shared,
    ),
  );
  await text1.ready;
  text1.edit();
  text1.headlessField!.type(" Mine.");
  host1.owner.unload();
  await clock.flushMicrotasks();

  const host2 = makeHost();
  const text2 = host2.owner.addChild(
    new TestableText(
      host2,
      new TestEl("div", "en") as unknown as HTMLElement,
      {
        label: "Description",
        draft: key,
        base: { text: "Old text.", revision: "1" },
        send: async () => ({ done: true }),
      },
      shared,
    ),
  );
  await text2.ready;
  const opened = text2.edit() as unknown as HeadlessField;
  assert.equal(opened.locked, true);
  opened.type(" Second thought.");
  assert.equal(opened.text, "Old text. Mine.");

  const host3 = makeHost();
  const text3 = host3.owner.addChild(
    new TestableText(
      host3,
      new TestEl("div", "en") as unknown as HTMLElement,
      {
        label: "Description",
        draft: key,
        base: { text: "Old text.", revision: "1" },
        send: async () => ({ done: true }),
      },
      shared,
    ),
  );
  await text3.ready;
  const secondPlace = text3.edit() as unknown as HeadlessField;
  assert.equal(secondPlace.locked, true);
  secondPlace.type(" A whole pasted paragraph.");
  assert.equal(secondPlace.text, "Old text. Mine.");

  gate.resolve({ done: true, base: { text: "Old text. Mine.", revision: "2" } });
  await clock.flushMicrotasks();
  assert.deepEqual(sentTexts, ["Old text. Mine."]);
  assert.equal(text2.field, null);
  assert.equal(text3.field, null);
  assert.equal(await store.get(key), null);

  host2.owner.unload();
  host3.owner.unload();
});

test("blocker 2: only-here drafts stay in memory across close, retry read and write, and settle returns only here", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };

  {
    const key: DraftKey = ["comment", "b2-put-fail"];
    store.failPuts("QuotaExceededError");
    const host1 = makeHost();
    const c1 = host1.owner.addChild(
      new TestableComposer(
        host1,
        new TestEl("div", "en") as unknown as HTMLElement,
        { label: "Reply", draft: key, send: async () => ({ done: true }) },
        shared,
      ),
    );
    await c1.ready;
    c1.headlessField.type("Ten minutes of work");
    assert.equal(await c1.settle(), "only here");
    host1.owner.unload();
    await clock.flushMicrotasks();

    const host2 = makeHost();
    const c2 = host2.owner.addChild(
      new TestableComposer(
        host2,
        new TestEl("div", "en") as unknown as HTMLElement,
        { label: "Reply", draft: key, send: async () => ({ done: true }) },
        shared,
      ),
    );
    await c2.ready;
    assert.equal(c2.headlessField.text, "Ten minutes of work");
    assert.equal(await c2.settle(), "only here");

    store.failPuts(null);
    assert.equal(await c2.settle(), "kept");
    assert.equal((await store.get(key))?.text, "Ten minutes of work");
    host2.owner.unload();
    await clock.flushMicrotasks();
  }

  {
    const key: DraftKey = ["comment", "b2-get-once"];
    store.failNextGet("IDB transient");
    const host1 = makeHost();
    const c1 = host1.owner.addChild(
      new TestableComposer(
        host1,
        new TestEl("div", "en") as unknown as HTMLElement,
        { label: "Reply", draft: key, send: async () => ({ done: true }) },
        shared,
      ),
    );
    await c1.ready;
    c1.headlessField.type("Ten minutes of work");
    assert.equal(await c1.settle(), "kept");
    assert.equal((await store.get(key))?.text, "Ten minutes of work");
    host1.owner.unload();
    await clock.flushMicrotasks();
  }

  {
    const key: DraftKey = ["task", "b2-text-get-fail", "desc"];
    store.seed({ key, text: "Earlier on disk", at: new Date(clock.now()).toISOString() });
    store.failGets("IDB offline");
    const host1 = makeHost();
    const t1 = host1.owner.addChild(
      new TestableText(
        host1,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Description",
          draft: key,
          base: { text: "Base", revision: "1" },
          send: async () => ({ failed: "Offline" }),
        },
        shared,
      ),
    );
    await t1.ready;
    t1.edit();
    t1.headlessField!.type(" + unsaved");
    assert.equal(await t1.settle(), "only here");
    assert.equal(store.data.get(JSON.stringify(key))?.text, "Earlier on disk");
    host1.owner.unload();
    await clock.flushMicrotasks();

    const host2 = makeHost();
    const t2 = host2.owner.addChild(
      new TestableText(
        host2,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          label: "Description",
          draft: key,
          base: { text: "Base", revision: "1" },
          send: async () => ({ failed: "Offline" }),
        },
        shared,
      ),
    );
    await t2.ready;
    assert.ok(t2.headlessField, "OrbitText should reopen with its in-memory only-here draft");
    assert.equal(t2.headlessField!.text, "Base + unsaved");

    store.failGets(null);
    assert.equal(await t2.settle(), "kept");
    assert.equal((await store.get(key))?.text, "Earlier on disk + unsaved");
    host2.owner.unload();
    await clock.flushMicrotasks();
  }
});

test("blocker 3: a scrolled long text keeps its scroll place when entering edit and when leaving again", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const host = makeHost();
  const parent = new TestEl("div", "en");
  const longText = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} with words`).join("\n\n") + "\n\nThe LAST words.";

  const text = host.owner.addChild(
    new TestableText(
      host,
      parent as unknown as HTMLElement,
      {
        shape: "long",
        label: "Description",
        draft: ["task", "b3-scroll", "desc"],
        base: { text: longText, revision: "1" },
        send: async value => ({ done: true, base: { text: value, revision: "2" } }),
      },
      shared,
    ),
  );
  await text.ready;

  const rest = (text.el as unknown as TestEl).children.find(c => c.classes.has("orbit-shown"))!;
  rest.overflowY = "auto";
  rest.clientHeight = 509;
  rest.scrollHeight = 2782;
  rest.rectTop = 120;
  rest.scrollTop = 2272;

  text.onFieldCreated = made => {
    const scroller = made.view.scrollDOM as unknown as TestEl;
    scroller.clientHeight = 509;
    scroller.scrollHeight = 2467;
    scroller.rectTop = 120;
  };

  const field = text.edit({ x: 100, y: 618 }) as unknown as HeadlessField;
  await clock.flushMicrotasks();
  const scroller = field.view.scrollDOM as unknown as TestEl;
  assert.ok(scroller.scrollTop > 1500, `expected editor scrollTop to follow scrolled rest, got ${scroller.scrollTop}`);
  const caret = field.view.coordsAtPos(field.view.state.selection.main.head)!;
  assert.ok(Math.abs((caret.top + caret.bottom) / 2 - 618) < 2, `expected caret near y=618, got ${caret.top}..${caret.bottom}`);

  scroller.scrollTop = 1958;
  assert.equal(await text.settle(), "saved");
  await clock.flushMicrotasks();
  assert.equal(text.field, null);
  assert.ok(rest.scrollTop > 2000, `expected rest scrollTop preserved on leave, got ${rest.scrollTop}`);
  host.owner.unload();
});

test("smaller points: returning nothing from send fails instead of dropping the draft", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const host = makeHost();
  const key: DraftKey = ["comment", "void-send"];
  const composer = host.owner.addChild(
    new TestableComposer(
      host,
      new TestEl("div", "en") as unknown as HTMLElement,
      {
        label: "Reply",
        draft: key,
        send: (async () => undefined) as unknown as ComposerOptions["send"],
      },
      shared,
    ),
  );
  await composer.ready;
  composer.headlessField.type("Must not disappear");
  await composer.send();
  assert.equal(composer.state, "failed");
  assert.equal(composer.headlessField.text, "Must not disappear");
  assert.equal((await store.get(key))?.text, "Must not disappear");
  host.owner.unload();
});

test("smaller points: Escape on a line conflict adopts theirs and clears conflict buttons", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const host = makeHost();
  const parent = new TestEl("div", "en");
  const key: DraftKey = ["task", "esc-conflict", "title"];
  const text = host.owner.addChild(
    new TestableText(
      host,
      parent as unknown as HTMLElement,
      {
        shape: "line",
        label: "Title",
        draft: key,
        base: { text: "Old title", revision: "1" },
        send: async value => ({ done: true, base: { text: value, revision: "3" } }),
      },
      shared,
    ),
  );
  await text.ready;
  text.edit();
  text.headlessField!.view.dispatch({
    changes: { from: 0, to: text.headlessField!.text.length, insert: "Mine" },
    userEvent: "input.type",
  });
  assert.equal(text.changed({ text: "Theirs", revision: "2" }), false);
  const bar = (text.el as unknown as TestEl).children.find(c => c.classes.has("orbit-writing-bar"))!;
  assert.ok(bar.children.some(c => c.textContent === "Take theirs"));

  text.headlessField!.options.onEscape?.();
  await clock.flushMicrotasks();

  assert.equal(text.field, null);
  assert.equal(bar.classes.has("is-empty"), true);
  assert.equal(bar.children.length, 0);
  assert.equal(await store.get(key), null);
  const reopened = text.edit() as unknown as HeadlessField;
  assert.equal(reopened.text, "Theirs");
  assert.equal(await text.settle(), "saved");
  host.owner.unload();
});

test("smaller points: clicking in and out never sends when source has CRLF or a line break in a title", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const calls: string[] = [];

  for (const [shape, source] of [
    ["short", "Line one\r\n\r\nLine two"],
    ["line", "One\nTwo"],
  ] as const) {
    const host = makeHost();
    const text = host.owner.addChild(
      new TestableText(
        host,
        new TestEl("div", "en") as unknown as HTMLElement,
        {
          shape,
          label: "Field",
          draft: ["task", `crlf-${shape}`, "x"],
          base: { text: source, revision: "1" },
          send: async value => {
            calls.push(value);
            return { done: true, base: { text: value, revision: "2" } };
          },
        },
        shared,
      ),
    );
    await text.ready;
    text.edit();
    assert.equal(await text.settle(), "saved");
    assert.equal(text.field, null);
    host.owner.unload();
  }
  assert.deepEqual(calls, []);
});

test("smaller points: a hanging send warns after a few seconds and lets the person go back with the same key", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} };
  const keys: string[] = [];
  let attempt = 0;
  const host1 = makeHost();
  const key: DraftKey = ["comment", "hang-send"];
  const c1 = host1.owner.addChild(
    new TestableComposer(
      host1,
      new TestEl("div", "en") as unknown as HTMLElement,
      {
        label: "Reply",
        draft: key,
        send: (_text, sending) => {
          keys.push(sending.key);
          attempt++;
          if (attempt === 1) return new Promise<Sent>(() => {});
          return Promise.resolve({ done: true });
        },
      },
      shared,
    ),
  );
  await c1.ready;
  c1.headlessField.type("Stuck message");
  void c1.send();
  await clock.flushMicrotasks();
  assert.equal(c1.state, "sending");
  assert.equal(c1.headlessField.locked, true);

  await clock.advance(4_000);
  const bar1 = (c1.el as unknown as TestEl).children.flatMap(c => [c, ...c.children]).find(c => c.classes.has("orbit-writing-bar"))!;
  assert.ok(bar1.textContent.includes("Still sending"), `expected Still sending in bar, got ${bar1.textContent}`);
  host1.owner.unload();
  await clock.flushMicrotasks();

  const host2 = makeHost();
  const c2 = host2.owner.addChild(
    new TestableComposer(
      host2,
      new TestEl("div", "en") as unknown as HTMLElement,
      {
        label: "Reply",
        draft: key,
        send: (_text, sending) => {
          keys.push(sending.key);
          return Promise.resolve({ done: true });
        },
      },
      shared,
    ),
  );
  await c2.ready;
  assert.equal(c2.state, "sending");
  assert.equal(c2.headlessField.locked, true);
  const bar2 = (c2.el as unknown as TestEl).children.flatMap(c => [c, ...c.children]).find(c => c.classes.has("orbit-writing-bar"))!;
  const backBtn = bar2.children.find(c => c.tagName === "BUTTON" && c.textContent === "Back to the text");
  assert.ok(backBtn, `expected Back to the text button, got ${bar2.textContent}`);

  backBtn!.click();
  await clock.flushMicrotasks();
  assert.equal(c2.state, "draft");
  assert.equal(c2.headlessField.locked, false);

  await c2.send();
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.equal(await store.get(key), null);
  host2.owner.unload();
});

interface Sender {
  readonly box: TestableComposer;
  close(): void;
}

function senders(store: MemoryDraftStore, clock: FakeClock, triggers: readonly Trigger[], send: ComposerOptions["send"]) {
  const writings = new Writings(store, clock);
  const shared: Shared = { triggers, writings, clock, merge: standInMergeThree, notify: () => {} };
  const mount = (draft: DraftKey): Sender => {
    const host = makeHost();
    const parent = new TestEl("div", "en") as unknown as HTMLElement;
    const box = host.owner.addChild(new TestableComposer(host, parent, { label: "Reply", draft, send }, shared));
    return { box, close: () => host.owner.unload() };
  };
  const open = async (draft: DraftKey) => {
    const sender = mount(draft);
    await sender.box.ready;
    return sender;
  };
  return { writings, open, mount };
}

test("editor.composer: typing during the refused close save's retry survives reopening", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "retry"];
  const { open, mount } = senders(store, clock, [], async () => ({ done: true }));
  const first = await open(key);
  first.box.headlessField.type("Hello");
  await clock.flushMicrotasks();
  store.failPuts("no space");
  first.box.headlessField.type(" world");
  first.close();
  await clock.advance(300);
  assert.equal((await store.get(key))?.text, "Hello");
  store.failPuts(null);
  const retry = store.holdNextPut();
  const second = mount(key);
  await clock.flushMicrotasks();
  second.box.headlessField.type(", typed after reopening");
  const typed = "Hello world, typed after reopening";
  assert.equal(second.box.headlessField.text, typed);
  retry.resolve();
  await second.box.ready;
  assert.equal(second.box.headlessField.text, typed);
  assert.equal(await second.box.settle(), "kept");
  assert.equal((await store.get(key))?.text, typed);
  second.close();
  await clock.flushMicrotasks();
});

test("editor.composer: sending new words does not mark an older unread draft as seen", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "unseen"];
  store.seed({ key, text: "Earlier", at: new Date(clock.now()).toISOString() });
  store.failGets("offline");
  const { open } = senders(store, clock, [], async () => ({ done: true }));
  const first = await open(key);
  first.box.headlessField.type("Sent");
  await first.box.send();
  assert.equal(first.box.headlessField.text, "");
  const second = await open(key);
  second.box.headlessField.type("Next");
  assert.equal(await second.box.settle(), "only here");
  store.failGets(null);
  assert.equal((await store.get(key))?.text, "Earlier");
  assert.equal(await second.box.settle(), "kept");
  assert.equal(first.box.headlessField.text, "Earlier\nNext");
  assert.equal((await store.get(key))?.text, "Earlier\nNext");
  first.close();
  second.close();
  await clock.flushMicrotasks();
});

for (const earlier of ["", "Earlier"]) {
  test(`editor.composer: timeout never acknowledges a blocked edit after "${earlier}"`, { tags: ["editor.composer"] }, async () => {
    const clock = new FakeClock(), store = new MemoryDraftStore();
    const key: DraftKey = ["comment", "blocked"];
    const { box, close } = await senders(store, clock, [], async () => ({ done: true })).open(key);
    if (earlier) {
      box.headlessField.type(earlier);
      await clock.flushMicrotasks();
    }
    const held = store.holdNextPut();
    box.headlessField.type("New");
    const result = box.settle();
    await clock.advance(SETTLE_TIMEOUT_MS + 1);
    assert.equal(await result, "only here");
    assert.equal((await store.get(key))?.text, earlier || undefined);
    held.resolve();
    assert.equal(await box.settle(), "kept");
    assert.equal((await store.get(key))?.text, earlier + "New");
    close();
    await clock.flushMicrotasks();
  });
}

const mentions = (id: string, before: NonNullable<Trigger["before"]>): Trigger => ({
  id,
  opens: "@",
  find: () => [],
  show: () => {},
  text: () => "",
  before,
});

const pickOf = (trigger: string, text: string, from: number): Picked => ({
  id: `pick-${trigger}`,
  trigger,
  value: `agent:${text}`,
  text,
  from,
  to: from + text.length,
});

test("an earlier draft that the disk gives back before a sending leaves stops it: the joined draft is reviewed and goes out once, with its key", async () => {
  for (const moment of ["draft being written", "question open", "answer being written"] as const) {
    const clock = new FakeClock();
    const store = new MemoryDraftStore();
    const key: DraftKey = ["comment", "recovered", moment];
    const calls: Array<{ readonly text: string; readonly key: string | undefined }> = [];
    let first = true;
    const ask = mentions("mention.name", async () => {
      if (!first || moment === "draft being written") return true;
      first = false;
      store.failGets(null);
      if (moment === "answer being written") return true;
      await writings.flush();
      return false;
    });
    const { writings, open } = senders(store, clock, [ask], async (text, sending) => {
      calls.push({ text, key: sending.key });
      return { done: true };
    });
    store.seed({ key, text: "Earlier", at: new Date(clock.now()).toISOString() });
    store.failGets("unavailable");
    const { box, close } = await open(key);
    box.headlessField.type("New @AlphainO");
    box.headlessField.view.dispatch({ effects: addPicks.of([pickOf("mention.name", "@AlphainO", 4)]) });
    assert.equal(await box.settle(), "only here", moment);
    if (moment === "draft being written") store.failGets(null);

    await box.send();
    assert.equal(calls.length, 0, moment);
    assert.equal(box.headlessField.text, "Earlier\nNew @AlphainO", moment);
    assert.equal(box.state, "draft", moment);
    assert.equal(box.headlessField.locked, false, moment);
    assert.ok(box.el.textContent?.includes(say(FIELD_WORDS.loadedEarlierDraft, "en")), moment);
    const kept = await store.get(key);
    assert.equal(kept?.text, "Earlier\nNew @AlphainO", moment);
    assert.equal(kept?.sending, undefined, moment);
    assert.deepEqual(kept?.picks?.map(({ from }) => from), [12], moment);

    await box.send();
    assert.deepEqual(calls.map(({ text }) => text), ["Earlier\nNew @AlphainO"], moment);
    assert.ok(calls[0]?.key, moment);
    assert.equal(await store.get(key), null, moment);
    close();
    await clock.flushMicrotasks();
  }
});

test("what the disk gives back while a sending is on its way waits until it has arrived, so sent words are not kept to be sent again", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["comment", "recovered", "on its way"];
  const arrived = deferred<Sent>();
  const calls: string[] = [];
  const { writings, open } = senders(store, clock, [], text => {
    calls.push(text);
    return calls.length === 1 ? arrived.promise : Promise.resolve({ done: true });
  });
  store.seed({ key, text: "Earlier", at: new Date(clock.now()).toISOString() });
  store.failGets("unavailable");
  const one = await open(key);
  one.box.headlessField.type("New");
  const sending = one.box.send();
  await clock.flushMicrotasks();
  assert.deepEqual(calls, ["New"]);

  store.failGets(null);
  await assert.rejects(writings.flush(), /Unwritten drafts: 1/);
  const two = await open(key);
  assert.equal(two.box.headlessField.text, "New");
  arrived.resolve({ done: true });
  await sending;
  assert.equal(one.box.headlessField.text, "");
  assert.equal(two.box.headlessField.text, "");
  assert.equal((await store.get(key))?.text, "Earlier");

  two.box.headlessField.type("Next");
  await two.box.settle();
  assert.equal(one.box.headlessField.text, "Earlier\nNext");
  one.close();
  two.close();
  await clock.flushMicrotasks();
});

test("a box closed at any moment before its questions are answered asks nothing more and leaves the draft free in every window", async () => {
  const seen = new Set<string>();
  for (let turns = 0; turns < 80; turns++) {
    const clock = new FakeClock();
    const store = new MemoryDraftStore();
    const key: DraftKey = ["comment", "closed", String(turns)];
    let closed = false;
    let sent = 0;
    const asked: string[] = [];
    const tooLate: string[] = [];
    const ask = (id: string, answer: () => Promise<boolean>): Trigger =>
      mentions(id, () => {
        (closed ? tooLate : asked).push(id);
        return answer();
      });
    const { open } = senders(
      store,
      clock,
      [ask("mention.name", async () => true), ask("mention.task", () => new Promise<boolean>(() => {}))],
      async () => {
        sent++;
        return { done: true };
      },
    );
    store.seed({
      key,
      text: "@AlphainO #42",
      picks: [pickOf("mention.name", "@AlphainO", 0), pickOf("mention.task", "#42", 10)],
      at: new Date(clock.now()).toISOString(),
    });
    const one = await open(key);
    const other = await open(key);
    void one.box.send();
    await clock.flushMicrotasks(turns);
    closed = true;
    one.close();
    await clock.flushMicrotasks(80);
    const again = await open(key);
    await clock.advance(15_000);
    for (const { box } of [other, again]) {
      assert.equal(box.state, "draft", String(turns));
      assert.equal(box.headlessField.locked, false, String(turns));
      assert.equal(box.headlessField.text, "@AlphainO #42", String(turns));
    }
    assert.deepEqual(tooLate, [], String(turns));
    assert.equal(sent, 0);
    assert.equal((await store.get(key))?.sending, undefined, String(turns));
    seen.add(asked.join(" "));
    other.close();
    again.close();
    await clock.flushMicrotasks();
  }
  assert.deepEqual([...seen], ["", "mention.name", "mention.name mention.task"]);
});
