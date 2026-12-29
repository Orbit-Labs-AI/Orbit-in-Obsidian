import assert from "node:assert/strict";
import { test } from "node:test";
import { installObsidianStub } from "./obsidian-stub.ts";
import type { InspectableMenuItem } from "../../../src/ui/rich-field/native.ts";

installObsidianStub();

const {
  blocksSuggestFile,
  isAllowedBuiltinMenuItem,
  isUnsafeMenuItem,
  nativeCore,
  resolvesInternalLink,
  sanitizeEditorMenu,
} = await import("../../../src/ui/rich-field/native.ts");
const { allowFieldCommand, appendFieldMenuItems } = await import(
  "../../../src/ui/rich-field/commands.ts"
);

test("blocksSuggestFile suppresses stand-in file on slash commands and footnotes while allowing / inside [[ links", () => {
  assert.equal(blocksSuggestFile("/"), true);
  assert.equal(blocksSuggestFile("/bold"), true);
  assert.equal(blocksSuggestFile("hello /bullet"), true);
  assert.equal(blocksSuggestFile("see [^1"), true);

  assert.equal(blocksSuggestFile("[[#Part 1 /"), false);
  assert.equal(blocksSuggestFile("[[#Part 1 / Part 2"), false);
  assert.equal(blocksSuggestFile("[[项目 /foo"), false);
  assert.equal(blocksSuggestFile("[[note[^1"), false);
  assert.equal(blocksSuggestFile("[[closed]] /bold"), true);
  assert.equal(blocksSuggestFile("plain words"), false);
});

test("sanitizeEditorMenu allowlists only built-in Obsidian text/link items and strips third-party, file, Bases and create items", { tags: ["editor.live-field"] }, () => {
  const withWarning = {
    section: "clipboard",
    icon: "lucide-copy",
    dom: { classList: { contains: (cls: string) => cls === "is-warning" } },
  } as unknown as InspectableMenuItem;

  const items: InspectableMenuItem[] = [
    { section: "clipboard", icon: "lucide-copy" },
    { section: "selection.format", icon: "lucide-paintbrush" },
    { section: "selection.insert.basic", icon: "lucide-table" },
    { section: "selection.insert.advanced", icon: "lucide-layout-list" },
    { section: "open", icon: "lucide-file" },
    { section: "open", icon: "lucide-file-plus" },
    { section: "info", icon: "lucide-link" },
    { section: "info.copy", icon: "lucide-clipboard" },
    { section: "danger", icon: "lucide-trash" },
    { section: "action", icon: "lucide-folder" },
    { section: "action-primary", icon: "lucide-pencil" },
    { section: "system", icon: "lucide-folder-open" },
    withWarning,
    { section: "third-party" },
    { section: "" },
    {},
  ];

  assert.equal(isAllowedBuiltinMenuItem({ section: "selection.insert.advanced", icon: "lucide-layout-list" }), false);
  assert.equal(isAllowedBuiltinMenuItem({ section: "open", icon: "lucide-file" }), false);
  assert.equal(isAllowedBuiltinMenuItem({ section: "third-party" }), false);
  assert.equal(isAllowedBuiltinMenuItem({}), false);
  assert.equal(isAllowedBuiltinMenuItem({ section: "clipboard", icon: "lucide-copy" }), true);
  assert.equal(isUnsafeMenuItem(withWarning), true);

  const menu = { items: [...items] };
  sanitizeEditorMenu(menu, "short");
  assert.deepEqual(
    menu.items.map(item => `${item.section ?? ""}:${item.icon ?? ""}`),
    [
      "clipboard:lucide-copy",
      "selection.format:lucide-paintbrush",
      "selection.insert.basic:lucide-table",
      "open:lucide-file-plus",
      "info:lucide-link",
    ],
  );

  const lineMenu = { items: [...items] };
  sanitizeEditorMenu(lineMenu, "line");
  assert.equal(lineMenu.items.some(item => item.section === "selection.insert.basic"), false);
});

test("appendFieldMenuItems adds only commands named for fields on the shared list and guards execution with canAct", () => {
  const ran: string[] = [];
  let active = true;
  const app = {
    commands: {
      editorCommands: {
        "orbit:cite": { id: "orbit:cite", name: "Insert citation", editorCallback: () => {} },
        "adversary:stamp": { id: "adversary:stamp", name: "RecordCurrentMarker", editorCallback: () => {} },
      },
      executeCommandById(id: string) {
        ran.push(id);
        return true;
      },
    },
  } as never;

  const added: Array<{ title: string; icon?: string; section?: string; click?: () => void }> = [];
  const makeMenu = () => ({
    addItem(cb: (item: { setTitle(t: string): unknown; setIcon(i: string): unknown; setSection(s: string): unknown; onClick(fn: () => void): unknown }) => void) {
      const rec: { title: string; icon?: string; section?: string; click?: () => void } = { title: "" };
      const builder = {
        setTitle(t: string) { rec.title = t; return builder; },
        setIcon(i: string) { rec.icon = i; return builder; },
        setSection(s: string) { rec.section = s; return builder; },
        onClick(fn: () => void) { rec.click = fn; return builder; },
      };
      cb(builder);
      added.push(rec);
    },
  });

  const dispose = allowFieldCommand(app, {
    id: "orbit:cite",
    shapes: ["short", "long"],
    slash: true,
    menu: { title: "Insert citation", icon: "lucide-quote" },
  });

  appendFieldMenuItems(app, makeMenu(), "line", () => active);
  assert.equal(added.length, 0);

  appendFieldMenuItems(app, makeMenu(), "short", () => active);
  assert.equal(added.length, 1);
  assert.equal(added[0]?.title, "Insert citation");

  added[0]?.click?.();
  assert.deepEqual(ran, ["orbit:cite"]);

  active = false;
  added[0]?.click?.();
  assert.deepEqual(ran, ["orbit:cite"]);

  dispose();
  added.length = 0;
  appendFieldMenuItems(app, makeMenu(), "short", () => true);
  assert.equal(added.length, 0);
});

test("resolvesInternalLink blocks unresolved internal links and missing-note heading links while allowing resolved, external and tag tokens", () => {
  const existing = new Set(["notes/a.md", "notes/owner.md"]);
  const app = {
    metadataCache: {
      getFirstLinkpathDest(linkpath: string, sourcePath: string) {
        if (linkpath === "" && sourcePath) return existing.has(sourcePath) ? { path: sourcePath } : null;
        return existing.has(linkpath) || existing.has(`${linkpath}.md`) ? { path: linkpath } : null;
      },
    },
  } as never;

  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "OrphanNote" }, "notes/owner.md"), false);
  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "OrphanNote#Section" }, "notes/owner.md"), false);
  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "#Heading" }, ""), false);
  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "" }, "notes/owner.md"), false);

  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "notes/a" }, "notes/owner.md"), true);
  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "notes/a#Part" }, "notes/owner.md"), true);
  assert.equal(resolvesInternalLink(app, { type: "internal-link", text: "#Heading" }, "notes/owner.md"), true);
  assert.equal(resolvesInternalLink(app, { type: "external-link", text: "https://example.com" }, ""), true);
  assert.equal(resolvesInternalLink(app, { type: "tag", text: "#sample" }, ""), true);
});

test("nativeCore tears down a half-made editor if set() throws and sets fresh undo history on text assignment", () => {
  const calls: string[] = [];
  const setCalls: Array<{ text: string; fresh: boolean | undefined }> = [];
  let failOnSet = true;

  class FakeObsidianEditor {
    app: unknown;
    owner: unknown;
    sourceMode = false;
    parseFrontmatter = false;
    editor = {};
    cm = {
      state: { doc: { toString: () => "doc" } },
      contentDOM: {},
      hasFocus: false,
      setTabFocusMode() {},
    };
    constructor(app: unknown, _parent: unknown, owner: unknown) {
      this.app = app;
      this.owner = owner;
    }
    get file() {
      return null;
    }
    get path() {
      return "";
    }
    load() {
      calls.push("load");
    }
    unload() {
      calls.push("unload");
      this.onunload();
    }
    onunload() {}
    destroyTableCell() {
      calls.push("destroyTableCell");
    }
    destroy() {
      calls.push("destroy");
    }
    set(text: string, fresh?: boolean) {
      setCalls.push({ text, fresh });
      if (failOnSet) throw new Error("set failed");
    }
    buildLocalExtensions() {
      return [];
    }
    onUpdate() {}
    showSearch() {}
    focus() {}
  }

  const fakeDoc = {
    activeElement: null,
    defaultView: null,
    addEventListener() {},
  };
  const fakeParent = {
    isConnected: true,
    ownerDocument: fakeDoc,
    contains: () => false,
    addEventListener() {},
    empty() {
      calls.push("empty");
    },
  };
  const fakeApp = {
    vault: { getFileByPath: () => null },
    scope: { register: () => ({}), unregister() {}, keys: [] },
    keymap: { pushScope() {}, popScope() {} },
    workspace: {
      activeEditor: null,
      containerEl: { ownerDocument: fakeDoc },
      iterateAllLeaves() {},
      on: () => ({}),
      offref() {},
    },
  };
  const coreOptions = {
    parent: fakeParent as never,
    shape: "short" as const,
    text: "init",
    hint: [],
    enterSends: false,
    sends: false,
    note: () => "",
    onChange() {},
    onSubmit: () => false,
    onEscape: () => false,
  };

  assert.throws(
    () => nativeCore(fakeApp as never, fakeParent as never, coreOptions, FakeObsidianEditor as never),
    /set failed/,
  );
  assert.deepEqual(calls, ["load", "destroyTableCell", "unload", "destroy"]);

  calls.length = 0;
  setCalls.length = 0;
  failOnSet = false;
  const core = nativeCore(fakeApp as never, fakeParent as never, coreOptions, FakeObsidianEditor as never);
  core.text = "Person B";
  assert.deepEqual(setCalls, [
    { text: "init", fresh: true },
    { text: "Person B", fresh: true },
  ]);
  assert.equal(calls.filter(c => c === "destroyTableCell").length, 2);
  core.close();
  assert.equal(calls.filter(c => c === "destroy").length, 1);

  const pastingMarker = { marker: "orbit-pasting" };
  let capturedExtensions: unknown[] = [];
  class InspectingEditor extends FakeObsidianEditor {
    override load() {
      super.load();
      capturedExtensions = this.buildLocalExtensions();
    }
  }
  const coreWithPaste = nativeCore(
    fakeApp as never,
    fakeParent as never,
    { ...coreOptions, pasting: pastingMarker as never },
    InspectingEditor as never,
  );
  assert.equal(capturedExtensions.includes(pastingMarker), true, "nativeCore includes options.pasting in buildLocalExtensions()");
  coreWithPaste.close();
});
