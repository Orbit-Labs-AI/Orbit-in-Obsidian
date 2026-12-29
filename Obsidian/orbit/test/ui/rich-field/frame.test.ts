import { signal } from "@preact/signals";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { App, Component } from "obsidian";
import { installObsidianStub } from "./obsidian-stub.ts";
import { FakeClock, MemoryDraftStore, standInMergeThree } from "./test-standins.ts";

installObsidianStub();

const {
  bindFrameControl,
  frameBarParent,
  resolveFrame,
  syncFrameError,
} = await import("../../../src/ui/rich-field/frame.ts");
const { Writings } = await import("../../../src/ui/rich-field/drafts.ts");
const { Writer } = await import("../../../src/ui/rich-field/writer.ts");
import type { FieldFrame, FieldFrameStatus } from "../../../src/ui/rich-field/ports.ts";
import type { Base, DraftKey, Sending, Sent, WritingOptions } from "../../../src/ui/rich-field/types.ts";
import type { BarRenderer, Shared } from "../../../src/ui/rich-field/writer.ts";

class SimpleEl {
  readonly tagName: string;
  readonly classes = new Set<string>();
  readonly attrs = new Map<string, string>();
  readonly children: SimpleEl[] = [];
  parentElement: SimpleEl | null = null;
  textContent = "";
  type = "";
  disabled = false;
  readonly ownerDocument: {
    readonly defaultView: { readonly localStorage: { getItem(k: string): string | null }; readonly document: { readonly documentElement: { readonly lang: string } } };
    createElement(tag: string): SimpleEl;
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
        localStorage: { getItem: key => (key === "language" ? lang : null) },
        document: { documentElement: { lang } },
      },
      createElement: (nextTag: string) => new SimpleEl(nextTag, lang),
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
    for (const part of value.split(/\s+/).filter(Boolean)) this.classes.add(part);
  }

  appendChild(child: SimpleEl): SimpleEl {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...nodes: SimpleEl[]): void {
    this.children.length = 0;
    this.textContent = "";
    for (const node of nodes) this.appendChild(node);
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

  addEventListener(): void {}
  removeEventListener(): void {}

  closest(selector: string): SimpleEl | null {
    const cls = selector.startsWith(".") ? selector.slice(1) : "";
    let cur: SimpleEl | null = this;
    while (cur) {
      if (cls && cur.classes.has(cls)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): SimpleEl | null {
    const cls = selector.startsWith(".") ? selector.slice(1) : "";
    const stack = [...this.children];
    while (stack.length) {
      const next = stack.shift()!;
      if (cls && next.classes.has(cls)) return next;
      stack.push(...next.children);
    }
    return null;
  }
}

test("resolveFrame discovers enclosing ui/field Field DOM structure and bindFrameControl wires ARIA ids", () => {
  const frameRoot = new SimpleEl("div");
  frameRoot.className = "orbit-field-frame";
  const head = frameRoot.appendChild(new SimpleEl("div"));
  head.className = "orbit-field-frame-head";
  const label = head.appendChild(new SimpleEl("label"));
  label.className = "orbit-field-frame-label";
  label.setAttribute("id", "f-label");
  label.setAttribute("for", "f-control");
  const note = frameRoot.appendChild(new SimpleEl("p"));
  note.className = "orbit-field-frame-note";
  note.setAttribute("id", "f-note");
  const controlSlot = frameRoot.appendChild(new SimpleEl("div"));
  controlSlot.className = "orbit-field-frame-control";
  const problem = frameRoot.appendChild(new SimpleEl("p"));
  problem.className = "orbit-field-frame-problem";
  problem.setAttribute("id", "f-problem");

  const discovered = resolveFrame(controlSlot as unknown as HTMLElement);
  assert.deepEqual(discovered?.ids, {
    control: "f-control",
    label: "f-label",
    note: "f-note",
    problem: "f-problem",
  });

  const textbox = new SimpleEl("div");
  bindFrameControl(textbox as unknown as HTMLElement, "Title", false, undefined, discovered);
  assert.equal(textbox.getAttribute("id"), "f-control");
  assert.equal(textbox.getAttribute("role"), "textbox");
  assert.equal(textbox.getAttribute("aria-multiline"), "false");
  assert.equal(textbox.getAttribute("aria-labelledby"), "f-label");
  assert.equal(textbox.getAttribute("aria-label"), null);
  assert.equal(textbox.getAttribute("aria-describedby"), "f-note f-problem");

  syncFrameError(textbox as unknown as HTMLElement, discovered, true);
  assert.equal(textbox.getAttribute("aria-invalid"), "true");
  assert.equal(textbox.getAttribute("aria-errormessage"), "f-problem");

  syncFrameError(textbox as unknown as HTMLElement, discovered, false);
  assert.equal(textbox.getAttribute("aria-invalid"), null);
  assert.equal(textbox.getAttribute("aria-errormessage"), null);
});

test("bindFrameControl uses aria-labelledby with an unseen label and never aria-label when standalone", () => {
  const standalone = new SimpleEl("div");
  assert.equal(resolveFrame(standalone as unknown as HTMLElement), undefined);

  const textbox = standalone.appendChild(new SimpleEl("div"));
  bindFrameControl(textbox as unknown as HTMLElement, "Comment", true, "Tab indents.", undefined, standalone as unknown as HTMLElement);
  assert.equal(textbox.getAttribute("id"), null);
  assert.equal(textbox.getAttribute("aria-label"), null);
  const labelId = textbox.getAttribute("aria-labelledby");
  assert.ok(labelId);
  const hiddenLabel = standalone.children.find(child => child.getAttribute("id") === labelId);
  assert.equal(hiddenLabel?.textContent, "Comment");
  assert.equal(hiddenLabel?.getAttribute("data-unseen"), "");
  assert.equal(textbox.getAttribute("aria-multiline"), "true");
  assert.equal(textbox.getAttribute("aria-description"), "Tab indents.");
  assert.equal(frameBarParent(standalone as unknown as HTMLElement, undefined), standalone);
});

class FramedWriter extends Writer {
  protected readonly action = "save";
  readonly showBar: BarRenderer;
  readonly sentBases: Array<Base | undefined> = [];

  constructor(parent: SimpleEl, options: WritingOptions, shared: Shared) {
    super({ app: { vault: { getFileByPath: () => null } } as unknown as App, owner: {} as Component, language: signal("en" as const) }, options, shared);
    this.attachFrame(parent as unknown as HTMLElement);
    this.showBar = this.bar(parent as unknown as HTMLElement);
  }

  get currentWriting() {
    return this.writing;
  }

  protected refresh(): void {
    this.say(this.showBar);
  }

  protected sent(base: Base | undefined): void {
    this.sentBases.push(base);
  }

  closeWithoutSaving(): void {
    this.goodbye();
  }
}

test("Writer.bar delegates status to FieldFrame.onStatus and routes fallback bar into FieldFrame.barParent", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const statuses: Array<FieldFrameStatus | null> = [];
  const frame: FieldFrame = {
    ids: { control: "c1", label: "l1", problem: "p1" },
    onStatus(status) {
      statuses.push(status);
      return true;
    },
  };
  const hostEl = new SimpleEl("div", "en");
  const writer = new FramedWriter(
    hostEl,
    {
      label: "Description",
      draft: ["task", "frame-1", "description"],
      base: { text: "Old", revision: "1" },
      frame,
      send: async (): Promise<Sent> => ({ failed: "Server offline" }),
    },
    { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} },
  );
  await writer.ready;
  writer.currentWriting.text = "New";
  writer.currentWriting.touch();
  await writer.send();

  assert.equal(statuses.at(-1)?.tone, "error");
  assert.equal(statuses.at(-1)?.message, "Not saved: Server offline");
  const fallbackBar = hostEl.querySelector(".orbit-writing-bar");
  assert.equal(fallbackBar?.classList.contains("is-empty"), true);
  writer.closeWithoutSaving();

  const customBarHost = new SimpleEl("div", "en");
  const boxEl = new SimpleEl("div", "en");
  const writerWithSlot = new FramedWriter(
    boxEl,
    {
      label: "Title",
      draft: ["task", "frame-2", "title"],
      base: { text: "Old", revision: "1" },
      frame: { barParent: customBarHost as unknown as HTMLElement },
      send: async (): Promise<Sent> => ({ failed: "Conflict" }),
    },
    { triggers: [], writings, clock, merge: standInMergeThree, notify: () => {} },
  );
  await writerWithSlot.ready;
  writerWithSlot.currentWriting.text = "Edited";
  writerWithSlot.currentWriting.touch();
  await writerWithSlot.send();

  const barInSlot = customBarHost.querySelector(".orbit-writing-bar");
  assert.ok(barInSlot);
  assert.equal(barInSlot.classList.contains("is-empty"), false);
  assert.equal(barInSlot.children[0]?.textContent, "Not saved: Conflict");
  writerWithSlot.closeWithoutSaving();
});

test("Writer on OrbitText path aborts slow-disk send with mergedNotice, commits question: none before send, and passes safe draw preview", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["task", "merged-text-1", "description"];
  store.seed({ key, text: "OLDER SAVED", at: new Date(clock.now()).toISOString(), base: { text: "Base", revision: "1" } });
  const gate = store.holdNextGet();
  const writings = new Writings(store, clock);
  const calls: Array<{ readonly text: string; readonly sending: Sending }> = [];
  let previewArgs: unknown[] | null = null;

  const parent = new SimpleEl("div", "en");
  const writer = new FramedWriter(
    parent,
    {
      label: "Description",
      draft: key,
      base: { text: "Base", revision: "1" },
      send: async (text, sending): Promise<Sent> => {
        calls.push({ text, sending });
        const disk = await store.get(key);
        assert.equal(disk?.sending, sending.key);
        assert.equal(disk?.question, "none");
        return { done: true, base: { text, revision: "2" } };
      },
    },
    {
      triggers: [],
      writings,
      clock,
      merge: standInMergeThree,
      render: (_app, _el, text, shape, note) => {
        previewArgs = [text, shape, note];
      },
      notify: () => {},
    },
  );

  await clock.flushMicrotasks();
  writer.currentWriting.text = "NEW TYPED";
  writer.currentWriting.touch();
  const firstSend = writer.send();
  gate.resolve();
  await firstSend;

  assert.equal(calls.length, 0);
  assert.equal(writer.currentWriting.mergedNotice, true);
  assert.equal(writer.currentWriting.text, "OLDER SAVED\nNEW TYPED");

  const conflictOk = writer.changed({ text: "COMPLETELY DIFFERENT", revision: "3" });
  assert.equal(conflictOk, false);
  assert.deepEqual(previewArgs, ["COMPLETELY DIFFERENT", "short", ""]);

  writer.currentWriting.theirs = undefined;
  await writer.send();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.sending.question, "none");
  assert.equal(calls[0]?.text, "OLDER SAVED\nNEW TYPED");
  writer.closeWithoutSaving();
});
