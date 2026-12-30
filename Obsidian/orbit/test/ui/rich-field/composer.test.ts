import { signal } from "@preact/signals";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState, type Transaction, type TransactionSpec } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { App } from "obsidian";
import { fakeKeep } from "../fakes.ts";
import { installObsidianStub } from "./obsidian-stub.ts";
import { deferred, FakeClock, MemoryDraftStore, standInMergeThree } from "./test-standins.ts";

installObsidianStub();

const { Component } = await import("obsidian");
const { OrbitComposer } = await import("../../../src/ui/rich-field/composer.ts");
const { oneLine, unlocked } = await import("../../../src/ui/rich-field/core.ts");
const { Writings } = await import("../../../src/ui/rich-field/drafts.ts");
const { addPicks, dropPicks, lapsePicks, lapsedOf, picked, picksOf, repicked, retiredPicks } = await import("../../../src/ui/rich-field/picks.ts");
const { FIELD_WORDS, say } = await import("../../../src/ui/rich-field/words.ts");

import type { OrbitField } from "../../../src/ui/rich-field/field.ts";
import type { ActionButton, BannerHost, ButtonHost } from "../../../src/ui/rich-field/ports.ts";
import type {
  Asked,
  Base,
  ComposerOptions,
  FieldOptions,
  Picked,
  Sending,
  Sent,
  Trigger,
} from "../../../src/ui/rich-field/types.ts";
import type { Shared } from "../../../src/ui/rich-field/writer.ts";

class FakeDomElement {
  readonly tagName: string;
  readonly ownerDocument: {
    readonly defaultView: { readonly Event: typeof Event; readonly localStorage: { getItem(k: string): string | null }; readonly document: { readonly documentElement: { readonly lang: string } }; matchMedia(query: string): { readonly matches: boolean } };
    readonly body: object;
    activeElement: object | null;
    createElement(tag: string): FakeDomElement;
  };
  readonly classes = new Set<string>();
  readonly attrs = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly children: FakeDomElement[] = [];
  readonly #listeners = new Map<string, Array<{ fn: (event: unknown) => void; once: boolean }>>();
  parentElement: FakeDomElement | null = null;
  textContentValue = "";
  disabled = false;
  type = "";
  readonly classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): boolean;
    contains(name: string): boolean;
  };

  constructor(tagName: string, lang = "en") {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = {
      defaultView: {
        Event,
        localStorage: { getItem: key => (key === "language" ? lang : null) },
        document: { documentElement: { lang } },
        matchMedia: () => ({ matches: false }),
      },
      body: {},
      activeElement: null,
      createElement: (tag: string) => new FakeDomElement(tag, lang),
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

  get className(): string {
    return [...this.classes].join(" ");
  }

  set className(value: string) {
    this.classes.clear();
    this.addClass(value);
  }

  appendChild(child: FakeDomElement): FakeDomElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...nodes: FakeDomElement[]): void {
    this.children.length = 0;
    this.textContentValue = "";
    for (const node of nodes) this.appendChild(node);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  closest(selector: string): FakeDomElement | null {
    const cls = selector.startsWith(".") ? selector.slice(1) : "";
    let cur: FakeDomElement | null = this;
    while (cur) {
      if (cls && cur.classes.has(cls)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): FakeDomElement | null {
    const cls = selector.startsWith(".") ? selector.slice(1) : "";
    return cls ? (this.findAll(el => el.classes.has(cls))[0] ?? null) : null;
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
    if (force) this.classes.add(cls);
    else this.classes.delete(cls);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  empty(): void {
    this.children.length = 0;
    this.textContentValue = "";
  }

  remove(): void {
    if (!this.parentElement) return;
    const at = this.parentElement.children.indexOf(this);
    if (at >= 0) this.parentElement.children.splice(at, 1);
    this.parentElement = null;
  }

  createEl(
    tag: string,
    opts?: string | { cls?: string; text?: string; attr?: Record<string, string> },
  ): FakeDomElement {
    const lang = this.ownerDocument.defaultView.document.documentElement.lang;
    const child = new FakeDomElement(tag, lang);
    child.parentElement = this;
    if (typeof opts === "string") {
      child.addClass(opts);
    } else if (opts) {
      if (opts.cls) child.addClass(opts.cls);
      if (opts.text) child.textContentValue = opts.text;
      if (opts.attr) {
        for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      }
    }
    this.children.push(child);
    return child;
  }

  createDiv(opts?: string | { cls?: string; text?: string; attr?: Record<string, string> }): FakeDomElement {
    return this.createEl("div", opts);
  }

  createSpan(opts?: string | { cls?: string; text?: string; attr?: Record<string, string> }): FakeDomElement {
    return this.createEl("span", opts);
  }

  addEventListener(type: string, fn: (event: unknown) => void, opts?: { once?: boolean }): void {
    const list = this.#listeners.get(type) ?? [];
    list.push({ fn, once: Boolean(opts?.once) });
    this.#listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (event: unknown) => void): void {
    const list = this.#listeners.get(type);
    if (!list) return;
    const at = list.findIndex(entry => entry.fn === fn);
    if (at >= 0) list.splice(at, 1);
  }

  dispatchEvent(input: string | Event, event: unknown = {}): void {
    const type = typeof input === "string" ? input : input.type;
    const list = [...(this.#listeners.get(type) ?? [])];
    for (const entry of list) {
      if (entry.once) {
        const cur = this.#listeners.get(type);
        if (cur) {
          const at = cur.indexOf(entry);
          if (at >= 0) cur.splice(at, 1);
        }
      }
      entry.fn(typeof input === "string" ? event : input);
    }
  }

  click(): void {
    if (this.disabled) return;
    this.dispatchEvent("click", {});
  }

  findAll(predicate: (el: FakeDomElement) => boolean): FakeDomElement[] {
    const out: FakeDomElement[] = [];
    const walk = (node: FakeDomElement): void => {
      for (const child of node.children) {
        if (predicate(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  findByClass(cls: string): FakeDomElement | undefined {
    return this.findAll(el => el.classes.has(cls))[0];
  }

  findButton(label: string): FakeDomElement | undefined {
    return this.findAll(
      el => el.tagName === "BUTTON" && (el.textContent === label || el.getAttribute("aria-label") === label),
    )[0];
  }
}

class HeadlessField extends Component {
  readonly el: FakeDomElement;
  readonly view: EditorView;
  #state: EditorState;
  #locked = false;
  #composing = false;
  readonly #onUpdate: (typed: boolean, update: ViewUpdate) => void;
  readonly #contentDom: FakeDomElement;

  constructor(
    parent: FakeDomElement,
    options: FieldOptions,
    onUpdate: (typed: boolean, update: ViewUpdate) => void,
  ) {
    super();
    this.el = parent.createDiv("orbit-field");
    this.#contentDom = this.el.createDiv("cm-content");
    this.#onUpdate = onUpdate;
    this.#state = EditorState.create({
      doc: options.text ?? "",
      extensions: [picked, unlocked, ...(options.shape === "line" ? [oneLine] : [])],
    });
    const self = this;
    this.view = {
      get state() {
        return self.#state;
      },
      get composing() {
        return self.#composing;
      },
      get contentDOM() {
        return self.#contentDom as unknown as HTMLElement;
      },
      dispatch(spec: TransactionSpec) {
        const tr: Transaction = self.#state.update(spec);
        self.#state = tr.state;
        const pickedChanged = repicked([tr]);
        if (tr.docChanged || pickedChanged) {
          const typed = !tr.isUserEvent("set");
          self.#onUpdate(typed, {
            changes: tr.changes,
            transactions: [tr],
            view: self.view,
          } as unknown as ViewUpdate);
        }
      },
    } as unknown as EditorView;
  }

  get text(): string {
    return this.#state.doc.toString();
  }

  set text(value: string) {
    this.view.dispatch({ changes: { from: 0, to: this.#state.doc.length, insert: value }, userEvent: "set" });
  }

  get empty(): boolean {
    return !this.text.trim();
  }

  get composing(): boolean {
    return this.#composing;
  }

  set composing(value: boolean) {
    this.#composing = value;
  }

  get locked(): boolean {
    return this.#locked;
  }

  set locked(value: boolean) {
    this.#locked = value;
  }

  typeAt(from: number, to: number, insert: string, userEvent = "input.type"): void {
    this.view.dispatch({ changes: { from, to, insert }, userEvent });
  }

  append(insert: string): void {
    this.typeAt(this.#state.doc.length, this.#state.doc.length, insert);
  }

  pick(id: string, trigger: string, value: string, text: string): Picked {
    const from = this.#state.doc.length;
    const to = from + text.length;
    const item: Picked = { id, trigger, value, text, from, to };
    this.view.dispatch({
      changes: { from, to: from, insert: `${text} ` },
      effects: addPicks.of([item]),
      userEvent: "input.complete",
    });
    return item;
  }

  endComposition(): void {
    this.#composing = false;
    this.#contentDom.dispatchEvent("compositionend", {});
  }
}

class HeadlessComposer extends OrbitComposer {
  override open(parent: HTMLElement, options: FieldOptions): OrbitField {

    const field = new HeadlessField(
      parent as unknown as FakeDomElement,
      options,
      (typed, update) => {
        const proto = Object.getPrototypeOf(Object.getPrototypeOf(this));
        void proto;
        this.#mirrorUpdate(typed, update);
      },
    );
    field.load();
    const { writing } = this;
    const forced = writing.forced;
    const normal = [...writing.picks, ...writing.lapsed.filter(pick => !forced.has(pick.id))];
    const stuck = writing.lapsed.filter(pick => forced.has(pick.id));
    const effects = [
      ...(normal.length ? [addPicks.of(normal)] : []),
      ...(stuck.length ? [lapsePicks.of(stuck)] : []),
    ];
    if (writing.mine && effects.length) {
      field.view.dispatch({ effects, userEvent: "set" });
    }
    writing.views.add(field.view);
    return field as unknown as OrbitField;
  }

  #mirrorUpdate(typed: boolean, update: ViewUpdate): void {
    const { writing } = this;
    const { changes, transactions, view } = update;
    if (transactions.some(tr => tr.isUserEvent("set"))) return;
    const effects = transactions.flatMap(tr => [
      ...tr.effects.filter(effect => effect.is(addPicks) || effect.is(dropPicks)),
      ...retiredPicks(tr),
    ]);
    for (const other of writing.views) {
      if (other !== view) other.dispatch({ changes, effects, userEvent: "set" });
    }
    if (typed && !transactions.some(tr => tr.isUserEvent("input.merge"))) {
      writing.failed = undefined;
      writing.restored = undefined;
      writing.restoredSending = undefined;
      writing.mergedNotice = false;
      writing.touch();
    }
    writing.tell();
  }

  get headlessField(): HeadlessField {
    return this.field as unknown as HeadlessField;
  }

  get root(): FakeDomElement {
    return this.el as unknown as FakeDomElement;
  }

  get barText(): string {
    return this.root.findByClass("orbit-writing-bar")?.textContent ?? "";
  }

  get stripText(): string {
    return this.root.findByClass("orbit-composer-strip")?.textContent ?? "";
  }

  get sendButton(): FakeDomElement {
    const btn = this.root.findByClass("mod-cta");
    assert.ok(btn);
    return btn;
  }
}

function makeHost() {
  const owner = new Component();
  owner.load();
  const app = { vault: { getFileByPath: () => null } } as unknown as App;
  return { app, owner, language: signal<"zh" | "en">("en") };
}

function makeMentionTrigger(hooks: Partial<Trigger> = {}): Trigger {
  return {
    id: "mention.name",
    opens: "@",
    find: () => [],
    show: () => {},
    text: () => undefined,
    strip: (picks, line, change) => {
      const el = line as unknown as FakeDomElement;
      el.setText(`Asks ${picks.map(pick => pick.value).join(", ")}`);
      for (const pick of picks) {
        if (pick.value.startsWith("agent:")) {
          const btn = el.createEl("button", { text: "Opus" });
          btn.addEventListener("click", () => change(pick.id, `${pick.value}/opus`));
        }
      }
    },
    ...hooks,
  };
}

test("an embedded Reply remains available without taking the main accent", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock();
  const composer = new HeadlessComposer(makeHost(), new FakeDomElement("div") as unknown as HTMLElement, {
    label: "Comment", sendLabel: "Reply", sendTone: "quiet", draft: ["item", "comment"], send: async () => ({ done: true }),
  }, { triggers: [], writings: new Writings(new MemoryDraftStore(), clock), merge: standInMergeThree, clock });
  composer.load();
  await composer.ready;
  composer.headlessField.append("Yes");
  const reply = composer.root.findButton("Reply");
  assert.ok(reply && !reply.disabled);
  assert.equal(reply.classList.contains("mod-cta"), false);
  composer.unload();
});

test("a secondary action can show its full label and sends only its own action", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), sent: string[] = [];
  const composer = new HeadlessComposer(makeHost(), new FakeDomElement("div") as unknown as HTMLElement, {
    label: "Reason", sendLabel: "Decide", sendEmpty: "Decide", draft: ["item", "reason"],
    more: [{ id: "save", label: "Save privately" }],
    send: async (_text, { action }) => { sent.push(action); return { done: true }; },
  }, { triggers: [], writings: new Writings(new MemoryDraftStore(), clock), merge: standInMergeThree, clock });
  composer.load();
  await composer.ready;
  const save = composer.root.findButton("Save privately")!;
  assert.equal(save.textContent, "Save privately");
  assert.equal(save.classList.contains("mod-cta"), false);
  save.click();
  await clock.flushMicrotasks();
  assert.deepEqual(sent, ["save"]);
  composer.unload();
});

test("Try again after a private save fails must retry that action, not Decide", { tags: ["editor.composer"] }, async t => {
  const clock = new FakeClock(), actions: string[] = [];
  const composer = new HeadlessComposer(makeHost(), new FakeDomElement("div") as unknown as HTMLElement, {
    label: "Reason", sendLabel: "Decide", sendEmpty: "Decide", draft: ["decision", "proof"],
    base: { text: "", revision: "shown" }, more: [{ id: "decision.propose", label: "Save privately" }],
    send: async (_text, { action }) => {
      actions.push(action);
      return actions.length === 1 ? { failed: "This suggestion has changed" } : { done: true };
    },
  }, { triggers: [], writings: new Writings(new MemoryDraftStore(), clock), merge: standInMergeThree, clock });
  composer.load();
  t.after(() => composer.unload());
  await composer.ready;
  composer.headlessField.append("For my eyes only");
  composer.root.findButton("Save privately")!.click();
  await clock.flushMicrotasks();
  assert.equal(composer.state, "failed");
  composer.root.findButton("Try again")!.click();
  await clock.flushMicrotasks();
  assert.deepEqual(actions, ["decision.propose", "decision.propose"]);
});

test("an interrupted reason never guesses an action; editing retires a failed private retry and Decide is explicit", { tags: ["editor.composer"] }, async t => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), actions: string[] = [];
  const draft = ["decision", "interrupted"] as const, base = { text: "", revision: "shown" };
  store.seed({ key: draft, base, text: "Private reason", at: new Date(clock.now()).toISOString(), sending: "interrupted", question: "none" });
  const composer = new HeadlessComposer(makeHost(), new FakeDomElement("div") as unknown as HTMLElement, {
    label: "Reason", sendLabel: "Decide", sendEmpty: "Decide", draft, base,
    more: [{ id: "decision.propose", label: "Save privately" }],
    send: async (_text, { action }) => {
      actions.push(action);
      return action === "decision.propose" ? { failed: "Changed" } : { done: true };
    },
  }, { triggers: [], writings: new Writings(store, clock), merge: standInMergeThree, clock });
  composer.load();
  t.after(() => composer.unload());
  await composer.ready;
  assert.equal(composer.headlessField.text, "Private reason");
  assert.ok(!composer.root.findButton("Try again"));
  composer.root.findButton("Save privately")!.click();
  await clock.flushMicrotasks();
  const retry = composer.root.findButton("Try again")!;
  composer.headlessField.append(" revised");
  retry.click();
  await clock.flushMicrotasks();
  assert.deepEqual(actions, ["decision.propose"]);
  composer.root.findButton("Decide")!.click();
  await clock.flushMicrotasks();
  assert.deepEqual(actions, ["decision.propose", "send"]);
});

test("editor.composer: a crash on the first change after compositionend restores Hanzi even after the preedit was acknowledged", async () => {
  const clock = new FakeClock(), keep = fakeKeep(), store = new MemoryDraftStore();
  const key = ["comment", "commit"] as const;
  const reopen = async (disk: MemoryDraftStore) => {
    const box = new HeadlessComposer(
      makeHost(), new FakeDomElement("div", "en") as unknown as HTMLElement,
      { label: "Reply", draft: key, send: async () => assert.fail("Sent automatically") },
      { triggers: [], writings: new Writings(disk, clock, { keep, person: "Lin" }), clock },
    );
    box.load();
    await box.ready;
    return box;
  };
  const field = (await reopen(store)).headlessField;
  field.composing = true;
  field.append(" 我们明天去hai'bian");
  await clock.flushMicrotasks();
  const before = await store.get(key);
  assert.equal(before?.text, " 我们明天去hai'bian");
  assert.equal(keep.size, 0);
  const blocked = store.holdNextPut();
  field.endComposition();
  field.typeAt(" 我们明天去".length, field.text.length, "海边", "input.type.compose");
  const restarted = new MemoryDraftStore();
  restarted.seed(before!);
  const restored = await reopen(restarted);
  blocked.resolve();
  await clock.flushMicrotasks();
  assert.equal(restored.headlessField.text, " 我们明天去海边");
  assert.equal((await restarted.get(key))?.text, " 我们明天去海边");
  assert.equal(keep.size, 0);
});

for (const prefixSaved of [false, true]) test(`editor.composer: a crash before IME commit restores the latest preedit without sending (prefix saved: ${prefixSaved})`, async () => {
  const clock = new FakeClock(), keep = fakeKeep(), store = new MemoryDraftStore();
  const draft = ["comment", "forms"] as const;
  const prefix = " 我们明天去";
  let sent = 0;
  const reopen = async (disk: MemoryDraftStore, person = "Lin", key: string = draft[1]) => {
    const composer = new HeadlessComposer(
      makeHost(), new FakeDomElement("div", "en") as unknown as HTMLElement,
      { label: "Reply", draft: [draft[0], key], send: async () => { sent++; return { done: true }; } },
      { triggers: [], writings: new Writings(disk, clock, { keep, person }), clock },
    );
    composer.load();
    await composer.ready;
    return composer;
  };
  const original = await reopen(store);
  const first = store.holdNextPut();
  const field = original.headlessField;
  field.append(prefix);
  await clock.flushMicrotasks();
  field.composing = true;
  for (const step of ["h", "ha", "hai", "hai'b", "hai'bian"]) {
    field.typeAt(prefix.length, field.text.length, step, "input.type.compose");
  }
  const blocked = prefixSaved ? store.holdNextPut() : first;
  if (prefixSaved) {
    first.resolve();
    await clock.flushMicrotasks();
  }
  assert.equal(field.text, prefix + "hai'bian");
  assert.equal((await reopen(new MemoryDraftStore(), "Yu")).headlessField.text, "");
  assert.equal((await reopen(new MemoryDraftStore(), "Lin", "elsewhere")).headlessField.text, "");
  const restarted = new MemoryDraftStore();
  const before = await store.get(draft);
  assert.equal(before?.text, prefixSaved ? prefix : undefined);
  if (before) restarted.seed(before);
  const restored = await reopen(restarted);
  assert.equal(restored.headlessField.text, prefix + "hai'bian");
  assert.equal((await restarted.get(draft))?.text, prefix + "hai'bian");
  assert.equal(keep.size, 0);
  field.typeAt(prefix.length, field.text.length, "海边", "input.type.compose");
  field.endComposition();
  blocked.resolve();
  await clock.flushMicrotasks();
  assert.equal(field.text, prefix + "海边");
  assert.equal((await store.get(draft))?.text, prefix + "海边");
  assert.equal(keep.size, 0);
  assert.equal(sent, 0);

  const held = restarted.holdNextPut();
  restored.headlessField.composing = true;
  restored.headlessField.append("an");
  await clock.flushMicrotasks();
  assert.equal(keep.size, 1);
  const discarded = restored.discard();
  assert.equal(keep.size, 0);
  held.resolve();
  await discarded;
  assert.equal((await reopen(restarted)).headlessField.text, "");
});

test("B2.1: pressing Send before a slow disk load finishes aborts sending and preserves both old and new text", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key = ["atk", "slow-send"] as const;
  store.seed({ key, text: "IMPORTANT OLD DRAFT", at: new Date(clock.now()).toISOString() });
  const getGate = store.holdNextGet();

  const sentCalls: Array<{ text: string; sending: Sending }> = [];
  const shared: Shared = {
    triggers: [],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };
  const parent = new FakeDomElement("div", "en");
  const composer = new HeadlessComposer(
    makeHost(),
    parent as unknown as HTMLElement,
    {
      label: "Reply",
      draft: key,
      send: async (text, sending) => {
        sentCalls.push({ text, sending });
        return { done: true };
      },
    },
    shared,
  );
  composer.load();

  composer.headlessField.append("hi");
  const sendPromise = composer.send();
  await clock.flushMicrotasks();
  assert.equal(composer.state, "sending");
  assert.equal(sentCalls.length, 0);

  getGate.resolve();
  await sendPromise;

  assert.equal(sentCalls.length, 0);
  assert.equal(composer.headlessField.text, "IMPORTANT OLD DRAFT\nhi");
  assert.equal((await store.get(key))?.text, "IMPORTANT OLD DRAFT\nhi");
  assert.ok(composer.barText.includes("Loaded an earlier draft"));
  assert.equal(composer.state, "draft");

  await composer.send();
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0]?.text, "IMPORTANT OLD DRAFT\nhi");
  assert.equal(sentCalls[0]?.sending.question, "none");
  assert.equal(composer.headlessField.text, "");
  assert.equal(await store.get(key), null);
  composer.unload();
});

test("B2.5: prepending text before slow disk load resolves remaps saved picks and retains picks from both sides", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key = ["atk", "join-pick"] as const;
  const base: Base = { text: "base", revision: "1" };
  store.seed({
    key,
    text: "base @AlphainO",
    base,
    at: new Date(clock.now()).toISOString(),
    picks: [
      { id: "p1", trigger: "mention.name", value: "agent:AlphainO", text: "@AlphainO", from: 5, to: 14 },
    ],
  });
  const getGate = store.holdNextGet();

  const sentCalls: Array<{ text: string; sending: Sending }> = [];
  const shared: Shared = {
    triggers: [makeMentionTrigger()],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };
  const composer = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Edit",
      draft: key,
      base,
      send: async (text, sending) => {
        sentCalls.push({ text, sending });
        return { done: true, base: { text, revision: "2" } };
      },
    },
    shared,
  );
  composer.load();

  composer.headlessField.typeAt(0, 0, "PRE ");
  getGate.resolve();
  await composer.ready;
  await clock.flushMicrotasks();

  assert.equal(composer.headlessField.text, "PRE base @AlphainO");
  assert.ok(composer.stripText.includes("agent:AlphainO"), composer.stripText);
  const picks = picksOf(composer.field.view.state);
  assert.equal(picks.length, 1);
  assert.equal(composer.headlessField.text.slice(picks[0]!.from, picks[0]!.to), "@AlphainO");

  await composer.send();
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0]?.sending.picks.length, 1);
  assert.equal(sentCalls[0]?.sending.picks[0]?.from, 9);
  assert.equal(sentCalls[0]?.sending.picks[0]?.to, 18);
  composer.unload();
});

test("V4_fixed / B2.6: multiple failed trigger.sent() calls stay in unheard, Ask again retries all and removes only successes", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  let failMention = true;
  let failTilde = true;
  const calls: Array<[string, string]> = [];

  const mention = makeMentionTrigger({
    sent: async asked => {
      calls.push(["mention", asked.key]);
      if (failMention) throw new Error("mention down");
    },
  });
  const tilde: Trigger = {
    id: "atk.tilde",
    opens: "~",
    find: () => [],
    show: () => {},
    text: () => undefined,
    sent: async asked => {
      calls.push(["tilde", asked.key]);
      if (failTilde) throw new Error("tilde down");
    },
  };

  const shared: Shared = {
    triggers: [mention, tilde],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };
  const composer = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Comment",
      draft: ["atk", "two-sent"],
      send: async () => ({ done: true, made: "comment:9" }),
    },
    shared,
  );
  composer.load();
  await composer.ready;

  composer.headlessField.pick("p1", "mention.name", "agent:AlphainO", "@AlphainO");
  composer.headlessField.pick("p2", "atk.tilde", "tilde:Beta", "~Beta");
  await composer.send();
  await clock.flushMicrotasks();

  assert.equal(calls.length, 2);
  assert.ok(composer.barText.includes("mention down"));
  assert.ok(composer.barText.includes("tilde down"));

  failMention = false;
  composer.root.findButton("Ask again")?.click();
  await clock.flushMicrotasks();

  assert.equal(calls.filter(([who]) => who === "mention").length, 2);
  assert.equal(calls.filter(([who]) => who === "tilde").length, 2);
  assert.equal(composer.barText.includes("mention down"), false);
  assert.ok(composer.barText.includes("tilde down"));

  failTilde = false;
  composer.root.findButton("Ask again")?.click();
  await clock.flushMicrotasks();

  assert.equal(calls.filter(([who]) => who === "mention").length, 2);
  assert.equal(calls.filter(([who]) => who === "tilde").length, 3);
  assert.equal(composer.barText, "");
  assert.equal(calls[0]![1], calls[4]![1]);
  composer.unload();
});

test("Sending.question reports none, agreed, and skipped; disk holds key, picks, and question before send leaves; withoutAsking=false hides skip", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();

  let beforeMode: "yes" | "throws" | "hangs" = "yes";
  const sentHooks: Asked[] = [];
  const mention = makeMentionTrigger({
    before: async (_asked, signal) => {
      if (beforeMode === "throws") throw new Error("agent offline");
      if (beforeMode === "hangs") {
        return new Promise<boolean>(() => {
          signal.addEventListener("abort", () => {}, { once: true });
        });
      }
      return true;
    },
    sent: async asked => {
      sentHooks.push(asked);
    },
  });

  const shared: Shared = {
    triggers: [mention],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };

  const agreedKey = ["q", "agreed"] as const;
  const diskAtSend: Array<{ sending?: string; picks?: readonly Picked[]; question?: string } | null> = [];
  const received: Sending[] = [];
  const c1 = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Comment",
      draft: agreedKey,
      send: async (_text, sending) => {
        diskAtSend.push(await store.get(agreedKey));
        received.push(sending);
        return { done: true, made: "c:1" };
      },
    },
    shared,
  );
  c1.load();
  await c1.ready;
  c1.headlessField.pick("p1", "mention.name", "agent:AlphainO", "@AlphainO");
  c1.headlessField.append("hello");
  await c1.send();
  await clock.flushMicrotasks();

  assert.equal(received[0]?.question, "agreed");
  assert.equal(diskAtSend[0]?.sending, received[0]?.key);
  assert.equal(diskAtSend[0]?.question, "agreed");
  assert.equal(diskAtSend[0]?.picks?.length, 1);
  assert.equal(sentHooks.length, 1);
  c1.unload();

  beforeMode = "hangs";
  const skippedKey = ["q", "skipped"] as const;
  let failOnce = true;
  const skippedReceived: Sending[] = [];
  const diskAtSkipped: Array<{ sending?: string; picks?: readonly Picked[]; question?: string } | null> = [];
  const c2 = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Comment",
      draft: skippedKey,
      send: async (_text, sending) => {
        diskAtSkipped.push(await store.get(skippedKey));
        skippedReceived.push(sending);
        if (failOnce) {
          failOnce = false;
          return { failed: "offline" };
        }
        return { done: true, made: "c:2" };
      },
    },
    shared,
  );
  c2.load();
  await c2.ready;
  c2.headlessField.pick("p2", "mention.name", "agent:AlphainO", "@AlphainO");
  c2.headlessField.append("please");
  const send2 = c2.send();
  await clock.flushMicrotasks();
  assert.equal(c2.state, "asking");
  await clock.advance(400);
  assert.ok(c2.root.findButton("Send without asking"));
  c2.root.findButton("Send without asking")!.click();
  await send2;

  assert.equal(skippedReceived.length, 1);
  assert.equal(skippedReceived[0]?.question, "skipped");
  assert.equal(skippedReceived[0]?.picks.length, 0);
  assert.equal(diskAtSkipped[0]?.sending, skippedReceived[0]?.key);
  assert.equal(diskAtSkipped[0]?.question, "skipped");
  assert.equal(diskAtSkipped[0]?.picks ?? undefined, undefined);
  assert.equal(sentHooks.length, 1);

  c2.root.findButton("Try again")!.click();
  await clock.flushMicrotasks();
  assert.equal(skippedReceived.length, 2);
  assert.equal(skippedReceived[1]?.key, skippedReceived[0]?.key);
  assert.equal(skippedReceived[1]?.question, "skipped");
  assert.equal(skippedReceived[1]?.picks.length, 0);
  assert.equal(sentHooks.length, 1);
  c2.unload();

  beforeMode = "throws";
  const chatKey = ["chat", "agent-1"] as const;
  const chatSent: Sending[] = [];
  const c3 = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Chat",
      draft: chatKey,
      withoutAsking: false,
      send: async (_text, sending) => {
        chatSent.push(sending);
        return { done: true };
      },
    },
    shared,
  );
  c3.load();
  await c3.ready;
  c3.headlessField.pick("p3", "mention.name", "agent:AlphainO", "@AlphainO");
  c3.headlessField.append("run task");
  const send3 = c3.send();
  await clock.flushMicrotasks();

  assert.equal(c3.state, "asking");
  assert.equal(c3.root.findButton("Send without asking"), undefined);
  assert.ok(c3.root.findButton("Back to the text"));
  c3.root.findButton("Back to the text")!.click();
  await send3;
  assert.equal(chatSent.length, 0);
  assert.equal(c3.state, "draft");
  assert.equal(c3.headlessField.text, "@AlphainO run task");
  assert.equal((await store.get(chatKey))?.sending, undefined);
  c3.unload();
});

test("recovered interrupted draft never auto-sends or auto-asks, shows what happened, and re-asks on manual Send", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key = ["crash", "recovered"] as const;
  store.seed({
    key,
    text: "@AlphainO interrupted words",
    picks: [{ id: "p1", trigger: "mention.name", value: "agent:AlphainO", text: "@AlphainO", from: 0, to: 9 }],
    at: new Date(clock.now()).toISOString(),
    sending: "idem-before-crash",
    question: "agreed",
  });

  let beforeCalls = 0;
  let sendCalls = 0;
  let sentHookCalls = 0;
  const sentKeys: string[] = [];
  const mention = makeMentionTrigger({
    before: async () => {
      beforeCalls++;
      return true;
    },
    sent: async () => {
      sentHookCalls++;
    },
  });

  const shared: Shared = {
    triggers: [mention],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };
  const composer = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Reply",
      draft: key,
      send: async (_text, sending) => {
        sendCalls++;
        sentKeys.push(sending.key);
        return { done: true };
      },
    },
    shared,
  );
  composer.load();
  await composer.ready;
  await clock.advance(1000);

  assert.equal(beforeCalls, 0);
  assert.equal(sendCalls, 0);
  assert.equal(sentHookCalls, 0);
  const confirmations: boolean[] = [];
  composer.el.addEventListener("orbit-sent", event => confirmations.push(event.bubbles));
  assert.equal(composer.headlessField.text, "@AlphainO interrupted words");
  assert.ok(composer.barText.includes("Previous send was interrupted"));
  assert.ok(composer.root.findButton("Throw away"));

  await composer.send();
  await clock.flushMicrotasks();
  assert.equal(beforeCalls, 1);
  assert.equal(sendCalls, 1);
  assert.equal(sentKeys[0], "idem-before-crash");
  assert.deepEqual(confirmations, [true]);
  assert.equal(sentHookCalls, 1);
  composer.unload();
});

test("withdrawal via discard() during asking wins over a late before() resolution that ignores AbortSignal", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key = ["withdraw", "late-before"] as const;
  const lateBefore = deferred<boolean>();
  let sentCount = 0;
  let heardCount = 0;

  const mention = makeMentionTrigger({
    before: () => lateBefore.promise,
    sent: () => {
      heardCount++;
    },
  });

  const shared: Shared = {
    triggers: [mention],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };
  const composer = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Reply",
      draft: key,
      send: async () => {
        sentCount++;
        return { done: true };
      },
    },
    shared,
  );
  composer.load();
  await composer.ready;

  composer.headlessField.pick("p1", "mention.name", "agent:AlphainO", "@AlphainO");
  composer.headlessField.append("withdraw me");
  const sendPromise = composer.send();
  await clock.flushMicrotasks();
  assert.equal(composer.state, "asking");

  await composer.discard();
  lateBefore.resolve(true);
  await sendPromise;
  await clock.flushMicrotasks();

  assert.equal(sentCount, 0);
  assert.equal(heardCount, 0);
  assert.equal(composer.headlessField.text, "");
  assert.equal(await store.get(key), null);
  composer.unload();
});

test("editor.composer: reopening the empty field finishes a sent draft deletion even after close failed too", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), draft = ["comment", "sent"] as const;
  const writings = new Writings(store, clock);
  const open = async (writings: Shared["writings"]) => {
    const box = new HeadlessComposer(makeHost(), new FakeDomElement("div", "en") as unknown as HTMLElement, {
      label: "Comment", draft, send: async () => ({ done: true }),
    }, { clock, writings, triggers: [] });
    box.load();
    await box.ready;
    return box;
  };
  const first = await open(writings);
  first.headlessField.append("Sent once");
  await clock.flushMicrotasks();
  store.failDeletes("full");
  await first.send();
  first.unload();
  await clock.flushMicrotasks();
  assert.equal((await store.get(draft))?.text, "Sent once");
  store.failDeletes(null);
  const reads = () => store.events.filter(event => event.startsWith("get:start:")).length, before = reads();
  const reopened = await open(writings);
  assert.equal(reads(), before);
  assert.equal(reopened.headlessField.text, "");
  assert.equal(await store.get(draft), null);
  assert.equal(reopened.barText, "");
  const restarted = await open(new Writings(store, clock));
  assert.equal(restarted.headlessField.text, "");
  reopened.unload();
  restarted.unload();
});

test("editor.composer: failed send after close does not promise recovery of a refused merge", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), gate = deferred<Sent>();
  const notices: string[] = [];
  const draft = ["closed", "refused"] as const;
  const box = new HeadlessComposer(makeHost(), new FakeDomElement("div", "en") as unknown as HTMLElement, {
    label: "Comment", draft, base: { text: "First\n\nThird", revision: "1" }, send: () => gate.promise,
  }, { clock, writings: new Writings(store, clock), triggers: [], merge: standInMergeThree, notify: message => notices.push(message) });
  box.load();
  await box.ready;
  box.headlessField.typeAt(0, 5, "My first");
  const sending = box.send();
  await clock.flushMicrotasks();
  box.changed({ text: "First\n\nTheir third", revision: "2" });
  box.unload();
  store.failPuts("device full");
  gate.resolve({ failed: "Network down" });
  await sending;
  await clock.flushMicrotasks();
  assert.equal((await store.get(draft))?.text, "My first\n\nThird");
  assert.ok(notices[0]?.includes(say(FIELD_WORDS.keptOnlyHere, "en")));
  assert.ok(!notices[0]?.includes(say(FIELD_WORDS.keptAndReturns, "en")));
});

test("box closed while send is in flight preserves merged draft and notifies on failure, and deletes cleanly on success", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const notices: string[] = [];
  const writings = new Writings(store, clock);
  const shared: Shared = {
    triggers: [],
    writings,
    merge: standInMergeThree,
    clock,
    notify: message => notices.push(message),
  };

  const failKey = ["closed", "fail-merge"] as const;
  const base: Base = { text: "First\n\nThird", revision: "1" };
  const sendGate = deferred<Sent>();
  const c1 = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Desc",
      draft: failKey,
      base,
      send: () => sendGate.promise,
    },
    shared,
  );
  c1.load();
  await c1.ready;
  c1.headlessField.typeAt(0, 5, "My first");
  const send1 = c1.send();
  await clock.flushMicrotasks();

  c1.changed({ text: "First\n\nTheir third", revision: "2" });
  c1.unload();
  sendGate.resolve({ failed: "Network down" });
  await send1;
  await clock.flushMicrotasks();

  const kept = await store.get(failKey);
  assert.equal(kept?.text, "My first\n\nTheir third");
  assert.equal(kept?.base?.revision, "2");
  assert.equal(notices.length, 1);
  assert.ok(notices[0]!.includes("Network down"));
  assert.ok(notices[0]!.includes(say(FIELD_WORDS.keptAndReturns, "en")));

  const okKey = ["closed", "succeed"] as const;
  const okGate = deferred<Sent>();
  const c2 = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Comment",
      draft: okKey,
      send: () => okGate.promise,
    },
    shared,
  );
  c2.load();
  await c2.ready;
  c2.headlessField.append("fire and close");
  const send2 = c2.send();
  await clock.flushMicrotasks();
  c2.unload();
  okGate.resolve({ done: true });
  await send2;
  await clock.flushMicrotasks();
  assert.equal(await store.get(okKey), null);
});

test("two windows on one draft mirror text, picks, revalue, lock state, and keep one window's question alive when the other closes", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key = ["two", "windows"] as const;
  const beforeGate = deferred<boolean>();
  const mention = makeMentionTrigger({ before: () => beforeGate.promise });
  const shared: Shared = {
    triggers: [mention],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    clock,
  };

  const makeBox = () => {
    const box = new HeadlessComposer(
      makeHost(),
      new FakeDomElement("div", "en") as unknown as HTMLElement,
      {
        label: "Reply",
        draft: key,
        send: async () => ({ done: true }),
      },
      shared,
    );
    box.load();
    return box;
  };

  const winA = makeBox();
  const winB = makeBox();
  await Promise.all([winA.ready, winB.ready]);

  winA.headlessField.pick("p1", "mention.name", "agent:AlphainO", "@AlphainO");
  winA.headlessField.append("hello");
  assert.equal(winB.headlessField.text, "@AlphainO hello");
  assert.ok(winB.stripText.includes("agent:AlphainO"));

  winA.root.findButton("Opus")!.click();
  assert.ok(winA.stripText.includes("agent:AlphainO/opus"));
  assert.ok(winB.stripText.includes("agent:AlphainO/opus"));

  const sendPromise = winA.send();
  await clock.flushMicrotasks();
  assert.equal(winA.state, "asking");
  assert.equal(winB.state, "asking");
  assert.equal(winB.field.locked, true);

  winB.unload();
  await clock.flushMicrotasks();
  assert.equal(winA.state, "asking");

  beforeGate.resolve(true);
  await sendPromise;
  assert.equal(winA.headlessField.text, "");
  assert.equal(await store.get(key), null);
  winA.unload();
});

test("BannerHost, ButtonHost, RenderPreview, bilingual zh/en copy, IME-deferred changed(), and conflict retry cap work cleanly", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const bannerCalls: Array<{ tone: string; message: string; actions: readonly string[] }> = [];
  const buttonCalls: string[] = [];
  const previewCalls: string[] = [];

  const banner: BannerHost = {
    show(parent, opts) {
      bannerCalls.push({
        tone: opts.tone,
        message: opts.message,
        actions: (opts.actions ?? []).map(a => a.label),
      });
      const el = (parent as unknown as FakeDomElement).createDiv("custom-banner");
      el.createSpan({ text: opts.message });
      for (const action of opts.actions ?? []) {
        const btn = el.createEl("button", { text: action.label });
        btn.addEventListener("click", action.onClick);
      }
      return el as unknown as HTMLElement;
    },
  };
  const button: ButtonHost = {
    create(parent, action: ActionButton) {
      buttonCalls.push(action.label || action.ariaLabel || "");
      const btn = (parent as unknown as FakeDomElement).createEl("button", {
        text: action.label,
        ...(action.primary ? { cls: "mod-cta" } : {}),
        ...(action.ariaLabel ? { attr: { "aria-label": action.ariaLabel } } : {}),
      });
      btn.addEventListener("click", action.onClick);
      return btn as unknown as HTMLButtonElement;
    },
  };

  let rev = 1;
  const base: Base = { text: "First\n\nThird", revision: "1" };
  const shared: Shared = {
    triggers: [],
    writings: new Writings(store, clock),
    merge: standInMergeThree,
    banner,
    button,
    render: (_app, _parent, text) => {
      previewCalls.push(text);
    },
    clock,
  };

  const host = makeHost();
  host.language.value = "zh";
  const composer = new HeadlessComposer(
    host,
    new FakeDomElement("div", "zh") as unknown as HTMLElement,
    {
      label: "说明",
      draft: ["zh", "ports"],
      base,
      onCancel: () => {},
      send: async () => {
        rev++;
        return { changed: { text: `冲突第一段\n\nThird ${rev}`, revision: String(rev) } };
      },
    },
    shared,
  );
  composer.load();
  await composer.ready;

  assert.equal(composer.sendButton.textContent, say(FIELD_WORDS.send, "zh"));
  assert.ok(buttonCalls.includes(say(FIELD_WORDS.cancel, "zh")));

  composer.headlessField.composing = true;
  composer.headlessField.typeAt(0, 5, "我的第一段");
  const draft = composer.field.text;
  host.language.value = "en";
  assert.equal(composer.sendButton.textContent, say(FIELD_WORDS.send, "en"));
  assert.equal(composer.field.text, draft);
  host.language.value = "zh";
  composer.changed({ text: "冲突第一段\n\nThird", revision: "99" });
  assert.equal(composer.state, "draft");
  composer.headlessField.endComposition();
  await clock.advance(0);
  assert.equal(composer.state, "changed");
  assert.equal(previewCalls.at(-1), "冲突第一段\n\nThird");
  assert.equal(bannerCalls.at(-1)?.tone, "warn");
  assert.deepEqual(bannerCalls.at(-1)?.actions, [
    say(FIELD_WORDS.keepMine, "zh"),
    say(FIELD_WORDS.takeTheirs, "zh"),
  ]);

  composer.root.findButton(say(FIELD_WORDS.keepMine, "zh"))!.click();
  await composer.send();
  assert.equal(composer.state, "failed");
  assert.ok(composer.barText.includes(say(FIELD_WORDS.changingRightNow, "zh")));
  composer.unload();
});

test("lapsed picks flow into Sending.lapsed, survive draft reopen, recover when unescaped, and mirror paste retirement across two windows", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  let beforeCalls = 0;
  const mentionTrigger: Trigger = {
    id: "mention.name",
    opens: "@",
    find: () => [],
    show: () => {},
    text: () => undefined,
    before: async () => {
      beforeCalls++;
      return true;
    },
  };
  const makeShared = () => ({
    triggers: new Set<Trigger>([mentionTrigger]),
    writings: new Writings(store, clock),
    clock,
    merge: standInMergeThree,
  });

  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const key = ["chat", "lapsed-1"] as const;

  const first = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    { label: "Chat", draft: key, send: async () => ({ done: true }) },
    makeShared(),
  );
  first.load();
  await first.ready;
  first.headlessField.pick("p1", "mention.name", "agent:gh-bob/alphaino", link);
  first.headlessField.view.dispatch({ changes: { from: 0, insert: "\\" }, userEvent: "input.type" });
  assert.equal(picksOf(first.field.view.state).length, 0);
  assert.equal(lapsedOf(first.field.view.state).length, 1);
  assert.equal(lapsedOf(first.field.view.state)[0]?.from, 1);
  assert.equal(lapsedOf(first.field.view.state)[0]?.to, 1 + link.length);
  await first.settle();
  first.unload();

  const received: Sending[] = [];
  let allowDone = false;
  const reopened = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Chat",
      draft: key,
      send: async (_text, sending) => {
        received.push(sending);
        return allowDone ? { done: true } : { failed: "lapsed" };
      },
    },
    makeShared(),
  );
  reopened.load();
  await reopened.ready;
  assert.equal(picksOf(reopened.field.view.state).length, 0);
  assert.equal(lapsedOf(reopened.field.view.state).length, 1);
  assert.equal(lapsedOf(reopened.field.view.state)[0]?.from, 1);

  await reopened.send();
  assert.equal(beforeCalls, 0);
  assert.equal(received.length, 1);
  assert.equal(received[0]?.picks.length, 0);
  assert.equal(received[0]?.lapsed.length, 1);
  assert.equal(received[0]?.lapsed[0]?.id, "p1");
  assert.equal(received[0]?.lapsed[0]?.from, 1);
  assert.equal(received[0]?.lapsed[0]?.to, 1 + link.length);

  reopened.headlessField.view.dispatch({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" });
  assert.equal(picksOf(reopened.field.view.state).length, 1);
  assert.equal(lapsedOf(reopened.field.view.state).length, 0);
  allowDone = true;
  await reopened.send();
  assert.equal(beforeCalls, 1);
  assert.equal(received.length, 2);
  assert.equal(received[1]?.picks.length, 1);
  assert.equal(received[1]?.picks[0]?.from, 0);
  assert.equal(received[1]?.lapsed.length, 0);
  reopened.unload();

  const shared2 = makeShared();
  const key2 = ["chat", "mirror-paste"] as const;
  const sent2: Sending[] = [];
  const winA = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    { label: "Chat A", draft: key2, send: async (_text, s) => { sent2.push(s); return { done: true }; } },
    shared2,
  );
  const winB = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    { label: "Chat B", draft: key2, send: async (_text, s) => { sent2.push(s); return { done: true }; } },
    shared2,
  );
  winA.load();
  winB.load();
  await Promise.all([winA.ready, winB.ready]);

  winA.headlessField.pick("p2", "mention.name", "agent:gh-bob/alphaino", link);
  assert.equal(picksOf(winA.field.view.state).length, 1);
  assert.equal(picksOf(winB.field.view.state).length, 1);

  winA.headlessField.view.dispatch({ changes: { from: 0, insert: "\\" }, userEvent: "input.type" });
  assert.equal(lapsedOf(winA.field.view.state).length, 1);
  assert.equal(lapsedOf(winB.field.view.state).length, 1);

  winA.headlessField.view.dispatch({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" });
  assert.equal(picksOf(winA.field.view.state).length, 1);
  assert.equal(picksOf(winB.field.view.state).length, 1);

  winA.headlessField.view.dispatch({
    changes: { from: 0, to: link.length, insert: link },
    userEvent: "input.paste",
  });
  assert.equal(picksOf(winA.field.view.state).length, 0);
  assert.equal(lapsedOf(winA.field.view.state).length, 0);
  assert.equal(picksOf(winB.field.view.state).length, 0);
  assert.equal(lapsedOf(winB.field.view.state).length, 0);

  await winB.send();
  assert.equal(sent2.length, 1);
  assert.equal(sent2[0]?.picks.length, 0);
  assert.equal(sent2[0]?.lapsed.length, 0);
  winA.unload();
  winB.unload();
});

test("Cancel, Discard and Undo restore the real edit draft and its base without turning it into a reply", { tags: ["comment.edit", "comment.drafts", "editor.composer"] }, async t => {
  const { side, A } = await import("../../modules/comment/side-stand.ts");
  const { createFakeEditorServices } = await import("../../modules/editor/fake-host.ts");
  const editor = createFakeEditorServices();
  const h = await side(t, { services: [editor.services[0]] });
  const thread = await h.say(await h.keyOf(A), "Crossing at noon");
  await h.go(A);
  const view = await h.open();
  view.row(thread).click();
  await h.settle();
  const choose = async (label: string) => {
    await view.key(view.all("[data-entry]")[0]!, "ContextMenu");
    await view.press(label);
  };
  const clock = new FakeClock(), writings = new Writings(editor.store(), clock);
  const open = async (label: string) => {
    await choose(label);
    const options = h.write.here.find(box => box.options.draft[2] === "edit")!.options;
    const box = new HeadlessComposer(makeHost(), new FakeDomElement("div", "en") as unknown as HTMLElement, options, { clock, writings, triggers: [] });
    box.load();
    await h.world.finish(box.ready);
    return { box, options };
  };
  const { box, options } = await open("Edit");
  assert.equal(box.headlessField.text, "Crossing at noon");
  box.headlessField.typeAt(12, 16, "dawn 🌊");
  options.onCancel!();
  box.unload();
  await h.settle();
  const read = () => h.world.finish(editor.store().get(options.draft));
  assert.equal((await read())?.text, "Crossing at dawn 🌊");
  await choose("Discard edit");
  assert.equal(await read(), undefined);
  const undo = [...h.dom.win.document.querySelectorAll<HTMLButtonElement>(".orbit-toast button")].find(button => button.textContent?.trim() === "Undo");
  assert.ok(undo);
  undo.click();
  await h.settle();
  assert.equal((await read())?.base?.revision, options.base?.revision);
  const resumed = await open("Resume editing");
  assert.equal(resumed.box.headlessField.text, "Crossing at dawn 🌊");
  assert.equal(h.write.here.find(box => box.options.draft[2] === "reply")?.area.value, "");
  resumed.box.unload();
  await h.settle();
});

test("Send without asking (question=skipped) sends empty lapsed alongside empty picks, and move.drop sends lapsed across mirror and reopen", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const mentionTrigger: Trigger = {
    id: "mention.name",
    opens: "@",
    find: () => [],
    show: () => {},
    text: () => undefined,
    before: async () => new Promise<boolean>(() => {}),
  };
  const makeShared = () => ({
    triggers: new Set<Trigger>([mentionTrigger]),
    writings: new Writings(store, clock),
    clock,
    merge: standInMergeThree,
  });

  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const skipKey = ["chat", "skip-with-lapsed"] as const;
  const skippedCalls: Sending[] = [];
  let failOnce = true;
  const c1 = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    {
      label: "Chat",
      draft: skipKey,
      send: async (_text, sending) => {
        if (sending.question === "skipped") {
          const emptyPicks: readonly [] = sending.picks;
          const emptyLapsed: readonly [] = sending.lapsed;
          void emptyPicks;
          void emptyLapsed;
        }
        skippedCalls.push(sending);
        if (failOnce) {
          failOnce = false;
          return { failed: "offline" };
        }
        return { done: true };
      },
    },
    makeShared(),
  );
  c1.load();
  await c1.ready;
  c1.headlessField.pick("p1", "mention.name", "agent:gh-bob/alphaino", link);
  c1.headlessField.view.dispatch({ changes: { from: 0, insert: "\\" }, userEvent: "input.type" });
  c1.headlessField.append(" ");
  c1.headlessField.pick("p2", "mention.name", "agent:AlphainO", "@AlphainO");
  assert.equal(picksOf(c1.field.view.state).length, 1);
  assert.equal(lapsedOf(c1.field.view.state).length, 1);

  const sendingPromise = c1.send();
  await clock.flushMicrotasks();
  assert.equal(c1.state, "asking");
  await clock.advance(400);
  c1.root.findButton("Send without asking")!.click();
  await sendingPromise;

  assert.equal(skippedCalls.length, 1);
  assert.equal(skippedCalls[0]?.question, "skipped");
  assert.equal(skippedCalls[0]?.picks.length, 0);
  assert.equal(skippedCalls[0]?.lapsed.length, 0);

  c1.root.findButton("Try again")!.click();
  await clock.flushMicrotasks();
  assert.equal(skippedCalls.length, 2);
  assert.equal(skippedCalls[1]?.question, "skipped");
  assert.equal(skippedCalls[1]?.picks.length, 0);
  assert.equal(skippedCalls[1]?.lapsed.length, 0);
  c1.unload();

  const dragShared = makeShared();
  const dragKey = ["chat", "drag-lapsed"] as const;
  const dragSent: Sending[] = [];
  const winA = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    { label: "Chat A", draft: dragKey, send: async (_text, s) => { dragSent.push(s); return { done: true }; } },
    dragShared,
  );
  const winB = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    { label: "Chat B", draft: dragKey, send: async (_text, s) => { dragSent.push(s); return { done: true }; } },
    dragShared,
  );
  winA.load();
  winB.load();
  await Promise.all([winA.ready, winB.ready]);

  winA.headlessField.pick("p3", "mention.name", "agent:gh-bob/alphaino", link);
  winA.headlessField.append(" tail");
  winA.headlessField.view.dispatch({
    changes: [{ from: 0, to: link.length }, { from: link.length + 5, insert: link }],
    userEvent: "move.drop",
  });
  assert.equal(picksOf(winA.field.view.state).length, 0);
  assert.equal(lapsedOf(winA.field.view.state).length, 1);
  assert.equal(picksOf(winB.field.view.state).length, 0);
  assert.equal(lapsedOf(winB.field.view.state).length, 1);
  await winA.settle();
  winA.unload();
  winB.unload();

  const reopened = new HeadlessComposer(
    makeHost(),
    new FakeDomElement("div", "en") as unknown as HTMLElement,
    { label: "Chat Reopened", draft: dragKey, send: async (_text, s) => { dragSent.push(s); return { done: true }; } },
    makeShared(),
  );
  reopened.load();
  await reopened.ready;
  assert.equal(picksOf(reopened.field.view.state).length, 0);
  assert.equal(lapsedOf(reopened.field.view.state).length, 1);
  await reopened.send();
  assert.equal(dragSent.length, 1);
  assert.equal(dragSent[0]?.picks.length, 0);
  assert.equal(dragSent[0]?.lapsed.length, 1);
  assert.equal(dragSent[0]?.lapsed[0]?.id, "p3");
  reopened.unload();
});

test("once it is sent one can write on at once, and after a finger the keyboard stays away", { tags: ["editor.composer"] }, async () => {
  const focused = async (finger: boolean, elsewhere = false): Promise<number> => {
    const clock = new FakeClock();
    const composer = new HeadlessComposer(
      makeHost(),
      new FakeDomElement("div", "en") as unknown as HTMLElement,
      { label: "Reply", draft: ["atk", "write-on"], send: async () => ({ done: true }) },
      { triggers: [], writings: new Writings(new MemoryDraftStore(), clock), merge: standInMergeThree, clock },
    );
    composer.load();
    await composer.ready;
    const { ownerDocument: doc } = composer.el as unknown as FakeDomElement;
    let times = 0;
    Object.assign(composer.field.view, { focus: () => { times += 1; } });
    doc.defaultView.matchMedia = () => ({ matches: finger });
    doc.activeElement = elsewhere ? {} : doc.body;
    composer.headlessField.append("Fine, take number 21.");
    await composer.send();
    await clock.advance(1);
    composer.unload();
    return times;
  };
  assert.deepEqual([await focused(false), await focused(true), await focused(false, true)], [1, 0, 0]);
});

test("while what was sent is at work the button of the empty field ends it, words written meanwhile go out, and a second press for Send ends nothing", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), sent: string[] = [];
  let stopped = 0;
  const box = new HeadlessComposer(makeHost(), new FakeDomElement("div", "en") as unknown as HTMLElement, {
    label: "Chat", draft: ["alphaino", "ada", "new"], send: async text => { sent.push(text); return { done: true }; },
  }, { triggers: new Set<Trigger>(), writings: new Writings(store, clock), merge: standInMergeThree, clock });
  const write = (words: string) => { box.headlessField.view.dispatch({ changes: { from: 0, insert: words }, userEvent: "input.type" }); };
  const press = async () => { box.sendButton.click(); await box.settle(); };
  box.load();
  await box.ready;
  assert.deepEqual([box.sendButton.textContent, box.sendButton.disabled], ["Send", true]);

  write("How much is the fee?");
  await press();
  box.atWork({ label: "Stop", stop: () => { stopped += 1; } });
  assert.deepEqual([box.sendButton.textContent, box.sendButton.disabled], ["Stop", false]);
  await press();
  assert.equal(stopped, 0, "the second half of a double click was meant for Send");

  await clock.advance(600);
  write("And at night?");
  assert.equal(box.sendButton.textContent, "Send");
  await press();
  assert.deepEqual([sent, stopped], [["How much is the fee?", "And at night?"], 0]);

  await clock.advance(600);
  await press();
  assert.equal(stopped, 1);
  box.atWork(null);
  assert.deepEqual([box.sendButton.textContent, box.sendButton.disabled], ["Send", true]);
  box.unload();
});

test("a key reads the whole text only for a trigger that looks at it, and then once", { tags: ["editor.composer"] }, async () => {
  const typed = async (triggers: readonly Trigger[]): Promise<number> => {
    const clock = new FakeClock();
    const composer = new HeadlessComposer(
      makeHost(),
      new FakeDomElement("div", "en") as unknown as HTMLElement,
      { label: "Reply", draft: ["atk", "whole-text"], send: async () => ({ done: true }) },
      { triggers, writings: new Writings(new MemoryDraftStore(), clock), merge: standInMergeThree, clock },
    );
    composer.load();
    await composer.ready;
    const field = composer.headlessField, whole = Object.getOwnPropertyDescriptor(HeadlessField.prototype, "text")!.get!;
    let reads = 0;
    Object.defineProperty(field, "text", { configurable: true, get: () => { reads++; return whole.call(field); } });
    field.append("a");
    composer.unload();
    return reads;
  };
  const seen: string[] = [], looks = (id: string): Trigger => makeMentionTrigger({ id, going: now => { seen.push(now.text, now.text); return ""; } });
  const none = await typed([]);
  assert.equal(await typed([makeMentionTrigger()]), none, "a trigger that only wants its picks costs no look at the text");
  assert.equal(await typed([looks("one"), looks("two")]), none + 1, "all triggers together read it once");
  assert.deepEqual(seen.slice(-4), ["a", "a", "a", "a"]);
});

test("composer keeps the writing field and send foot inside its frame and places the strip below the frame", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock();
  const root = new FakeDomElement("div", "en");
  const composer = new HeadlessComposer(
    makeHost(),
    root as unknown as HTMLElement,
    { label: "Message", draft: ["msg", "frame"], send: async () => ({ done: true }) },
    { triggers: [makeMentionTrigger()], writings: new Writings(new MemoryDraftStore(), clock), merge: standInMergeThree, clock },
  );
  composer.load();
  await composer.ready;
  const el = composer.el as unknown as FakeDomElement;
  const frame = el.children.find(child => child.classes.has("orbit-composer-frame"));
  const strip = el.children.find(child => child.classes.has("orbit-composer-strip"));
  assert.ok(frame, "composer must have an .orbit-composer-frame child");
  assert.ok(strip, "composer must have an .orbit-composer-strip child");
  assert.equal(frame.classes.has("orbit-composer-frame"), true);
  assert.ok(frame.findByClass("orbit-composer-foot"), "send foot must stand inside .orbit-composer-frame");
  assert.equal(frame.findByClass("orbit-composer-strip"), undefined, "strip must stand outside .orbit-composer-frame");
  assert.ok(el.children.indexOf(frame) < el.children.indexOf(strip), "strip must stand below .orbit-composer-frame");
  composer.unload();
});
