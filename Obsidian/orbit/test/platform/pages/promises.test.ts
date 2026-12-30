import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { protection } from "../../../src/platform/host/protection.ts";
import { isolateHistory } from "@codemirror/commands";
import { ChangeSet, Transaction, type StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { App, EventRef, TAbstractFile, TFile } from "obsidian";
import { OriginTracker } from "../../../src/platform/services/index.ts";
import { pageChanged, type PageChange } from "../../../src/contracts/services.ts";
import { createObsidianPages, deviceClashes, type ObsidianPagesController, pages, plain, type Origin, type Pages, type Pane } from "../../../src/platform/pages/index.ts";
import { MemoryPages, MemoryPane } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

interface HarnessPane {
  readonly pane: Pane;
  readonly windowId: string;
  text(): string;
  cursor(): number;
  setCursor(at: number): void;
  type(insert: string, from?: number, to?: number): void;
  paste(insert: string, from?: number, to?: number): void;
  pluginInsert(insert: string, from?: number, to?: number): void;
  setComposing(value: boolean): void;
  undo(): boolean;
  redo(): boolean;
  setRefuses(value: boolean): void;
  focus(): void;
}

interface PagesHarness {
  readonly name: string;
  readonly service: Pages;
  readonly events: PageChange[];
  readonly world: World;
  seed(path: string, raw: string): void;
  readDisk(path: string): string | undefined;
  diskBase(path: string): string | undefined;
  openPane(path: string, windowId?: string): HarnessPane;
  openDialogField(path: string, text?: string): HarnessPane;
  closePane(pane: HarnessPane): Promise<boolean>;
  save(path: string): Promise<boolean>;
  externalWrite(path: string, raw: string): Promise<void>;
  carrierWrite(path: string, raw: string): Promise<void>;
  setRawDiskQuietly(path: string, raw: string): void;
  setBeforeProcess(fn: ((path: string) => void | Promise<void>) | null): void;
  advance(ms: number): Promise<void>;
  dispose(): void;
}

function createMemoryHarness(): PagesHarness {
  const world = new World(1);
  const device = new Device(world, []);
  const kit = new MemoryPages({ clock: device.clock, restMs: 100, composePollMs: 10 });
  const paneMap = new Map<HarnessPane, MemoryPane>();
  const wrap = (mp: MemoryPane): HarnessPane => {
    const h: HarnessPane = {
      pane: mp,
      windowId: mp.windowId,
      text: () => mp.text,
      cursor: () => mp.cursor,
      setCursor: at => mp.setCursor(at),
      type: (ins, from, to) => mp.type(ins, from, to),
      paste: (ins, from, to) => mp.paste(ins, from, to),
      pluginInsert: (ins, from, to) => mp.pluginInsert(ins, from, to),
      setComposing: v => mp.setComposing(v),
      undo: () => mp.undo(),
      redo: () => mp.redo(),
      setRefuses: v => { mp.refuses = v; },
      focus: () => kit.focusPane(mp),
    };
    paneMap.set(h, mp);
    return h;
  };
  return {
    name: "MemoryPages (test/kit)",
    service: kit.service,
    events: kit.events,
    world,
    seed: (path, raw) => kit.seed(path, raw),
    readDisk: path => kit.readRaw(path),
    diskBase: path => kit.engine.diskBase(path),
    openPane: (path, windowId = "main") => wrap(kit.openPane(path, windowId)),
    openDialogField: (path, text = "") => wrap(kit.openDialogField(path, text)),
    closePane: h => kit.closePane(paneMap.get(h)!),
    save: path => kit.save(path),
    externalWrite: (path, raw) => kit.externalWrite(path, raw),
    carrierWrite: (path, raw) => kit.carrierWrite(path, raw),
    setRawDiskQuietly: (path, raw) => { kit.files.set(path, raw); },
    setBeforeProcess: fn => { kit.beforeProcess = fn; },
    advance: ms => world.run(world.now + ms),
    dispose: () => kit.dispose(),
  };
}

/** Also shows a note as a page to read. What it gives reads the text in the editor behind the page, in the view, and on the page. */
class EmbeddedSection {
  readonly subpath = "#Afternoon";
  editMode?: object;
  dirty = false;
  data: string;
  lastSavedData: string;
  shown: string;
  constructor(text: string) { this.shown = this.data = this.lastSavedData = text; }
  refresh(text: string) {
    if (!this.dirty && text !== this.data) this.loadFileInternal(text);
  }
  loadFileInternal(text: string) { this.shown = this.lastSavedData = text; }
  writeData() { assert.fail("The embedded preview must not write by itself"); }
}

function createObsidianHarness(keep: (path: string, bytes: Uint8Array, reason: string) => Promise<void> = async () => {}, mobile = true, guarded?: { root?: string }): PagesHarness & Pick<ObsidianPagesController, "note"> & { read(pane: HarnessPane): () => readonly string[]; embed(path: string): EmbeddedSection } {
  const world = new World(2);
  const device = new Device(world, []);
  const lifetime = new AbortController();
  const origins = new OriginTracker(device.clock);
  const files = new Map<string, string>();
  const fileObjects = new Map<string, TFile>();
  const vaultListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const wsListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const events: PageChange[] = [];
  let beforeProcess: ((path: string) => void | Promise<void>) | null = null;

  const ensureFile = (path: string): TFile => {
    let f = fileObjects.get(path);
    if (!f) {
      f = { path, name: path.split("/").at(-1) ?? path, stat: { size: 0, mtime: 0 } } as unknown as TFile;
      fileObjects.set(path, f);
    }
    return f;
  };

  const emitMap = (map: Map<string, Set<(...args: unknown[]) => void>>, name: string, ...args: unknown[]) => {
    for (const fn of [...(map.get(name) ?? [])]) fn(...args);
  };

  class FakeMarkdownView {
    app: App;
    file: TFile | null = null;
    data = "";
    lastSavedData: string | null = null;
    dirty = false;
    containerEl = { isConnected: true, contains: () => true } as unknown as HTMLElement;
    editor: { cm: MemoryPane & { hasFocus: boolean; contentDOM?: { closest: () => null }; scrollSnapshot(): StateEffect<unknown> } };
    /** Obsidian's own view has one too, not only a card of a canvas. */
    readonly editMode = {};
    mode: "source" | "preview" = "source";
    page = "";
    windowId: string;
    constructor(app: App, mp: MemoryPane, file: TFile, windowId: string) {
      this.app = app;
      this.file = file;
      this.data = mp.text;
      this.lastSavedData = files.get(file.path) ?? mp.text;
      this.windowId = windowId;
      this.editor = {
        cm: Object.assign(mp, { hasFocus: false, contentDOM: { closest: () => null }, scrollSnapshot: () => EditorView.scrollIntoView(0) }),
      };
    }
    getViewType() { return "markdown"; }
    getMode() { return this.mode; }
    getViewData() { return this.mode === "preview" ? this.page : this.editor.cm.text; }
    setViewData(data: string, clear: boolean) { if (!clear && this.data === data) return; this.data = data; if (this.mode === "preview") this.page = data; }
    requestSave() { this.dirty = true; }
    async save(clear = false) {
      this.dirty = false;
      const { file } = this;
      const data = this.getViewData();
      if (!file || this.lastSavedData === null || this.lastSavedData === data) return;
      const before = this.lastSavedData;
      this.lastSavedData = data;
      await this.writeData(file, data, before);
      if (clear) this.lastSavedData = null;
    }
    async writeData(file: TFile, data: string, before: string) {
      try { await this.app.vault.modify(file, data); }
      catch (error) { this.lastSavedData = before; throw error; }
    }
    async loadFileInternal(file: TFile, clear: boolean) {
      if (clear) {
        this.file = file;
        const raw = files.get(file.path) ?? "";
        this.lastSavedData = raw;
        this.data = plain(raw);
      }
    }
    async onClose() {
      await this.save(true);
      this.containerEl = { isConnected: false, contains: () => false } as unknown as HTMLElement;
    }
  }

  const leaves: { view: FakeMarkdownView }[] = [];
  const dialogFields: { view: { file: TFile | null; containerEl: HTMLElement; editor: { cm: MemoryPane } } }[] = [];
  let activeView: FakeMarkdownView | null = null;

  const embedByExtension = {
    md: (file: TFile, data: string) => Object.assign(new EmbeddedSection(data), { file }),
  };
  const app = {
    embedRegistry: { embedByExtension },
    vault: {
      adapter: {
        ...(guarded?.root ? { getBasePath: () => guarded.root } : {}),
        exists: async (p: string) => p === "Archive" || files.has(p),
        writeBinary: async (p: string, bytes: ArrayBuffer) => { files.set(p, new TextDecoder().decode(bytes)); },
        readBinary: async (p: string) => new TextEncoder().encode(files.get(p)).buffer,
        read: async (p: string) => {
          const v = files.get(p);
          if (v === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
          return v;
        },
      },
      getAbstractFileByPath: (p: string): TAbstractFile | null => (files.has(p) ? ensureFile(p) : null),
      readBinary: async (f: TFile) => new TextEncoder().encode(files.get(f.path)).buffer,
      read: async (f: TFile) => {
        const v = files.get(f.path);
        if (v === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        return v.replace(/^\uFEFF/, "");
      },
      modify: async (f: TFile, text: string) => {
        files.set(f.path, text);
      },
      process: async (f: TFile, fn: (data: string) => string) => {
        if (beforeProcess) await beforeProcess(f.path);
        const found = files.get(f.path);
        if (found === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        const next = fn(found);
        if (next !== found) files.set(f.path, next);
        return next;
      },
      on: (name: string, fn: (...args: unknown[]) => void): EventRef => {
        let set = vaultListeners.get(name);
        if (!set) { set = new Set(); vaultListeners.set(name, set); }
        set.add(fn);
        return { map: vaultListeners, name, fn } as unknown as EventRef;
      },
      offref: (ref: EventRef) => {
        const r = ref as unknown as { map: Map<string, Set<(...args: unknown[]) => void>>; name: string; fn: (...args: unknown[]) => void };
        r.map?.get(r.name)?.delete(r.fn);
      },
    },
    workspace: {
      getLeavesOfType: (type: string) => (type === "markdown" ? [...leaves] : []),
      iterateAllLeaves: (cb: (leaf: unknown) => void) => { for (const l of leaves) cb(l); },
      getActiveViewOfType: () => activeView,
      on: (name: string, fn: (...args: unknown[]) => void): EventRef => {
        let set = wsListeners.get(name);
        if (!set) { set = new Set(); wsListeners.set(name, set); }
        set.add(fn);
        return { map: wsListeners, name, fn } as unknown as EventRef;
      },
      offref: (ref: EventRef) => {
        const r = ref as unknown as { map: Map<string, Set<(...args: unknown[]) => void>>; name: string; fn: (...args: unknown[]) => void };
        r.map?.get(r.name)?.delete(r.fn);
      },
    },
  } as unknown as App;

  const ctrl = createObsidianPages({
    app, mobile,
    clock: device.clock,
    emit: (_sig, change) => { events.push(change); },
    signal: lifetime.signal,
    restMs: 100,
    composePollMs: 10,
    viewPrototype: FakeMarkdownView.prototype as unknown as Record<string, unknown>,
    origins,
    protection: guarded ? {
      ...protection(app, () => undefined, device.clock.now, path => path.startsWith("Private/")),
      keep,
    } : {
      excluded: path => path.startsWith("Archive/"),
      check(path) { if (this.excluded(path)) throw new Error("read only"); },
      keep,
    },
    clashes: deviceClashes(() => ({
      read: async keys => new Map(keys.map(k => [k, files.get("device:" + k)])),
      async write(put, remove = []) {
        for (const k of remove) files.delete("device:" + k);
        for (const [k, v] of put) files.set("device:" + k, String(v));
      },
      keys: async prefix => [...files.keys()].filter(k => k.startsWith("device:" + prefix)).map(k => k.slice("device:".length)),
    })),
    keptAside: () => {},
    outlived: () => {},
  });

  const path = (view: FakeMarkdownView) => view.file?.path ?? "";
  const externalWrite = async (at: string, raw: string) => {
    files.set(at, raw);
    emitMap(vaultListeners, "modify", ensureFile(at));
    await ctrl.engine.settled();
  };
  const viewMap = new Map<HarnessPane, FakeMarkdownView>();
  const wrapView = (view: FakeMarkdownView): HarnessPane => {
    const mp = view.editor.cm;
    const h: HarnessPane = {
      pane: mp,
      windowId: view.windowId,
      text: () => mp.text,
      cursor: () => mp.cursor,
      setCursor: at => mp.setCursor(at),
      type: (ins, from, to) => {
        activeView = view;
        mp.hasFocus = true;
        mp.type(ins, from, to);
        view.dirty = true;
      },
      paste: (ins, from, to) => {
        activeView = view;
        mp.hasFocus = true;
        mp.paste(ins, from, to);
        view.dirty = true;
      },
      pluginInsert: (ins, from, to) => {
        mp.pluginInsert(ins, from, to);
        view.dirty = true;
      },
      setComposing: v => mp.setComposing(v),
      undo: () => mp.undo(),
      redo: () => mp.redo(),
      setRefuses: v => { mp.refuses = v; },
      focus: () => {
        for (const l of leaves) l.view.editor.cm.hasFocus = false;
        activeView = view;
        mp.hasFocus = true;
        emitMap(wsListeners, "active-leaf-change", { view });
      },
    };
    viewMap.set(h, view);
    return h;
  };

  return {
    name: "createObsidianPages (adapter)",
    service: ctrl.service,
    note: ctrl.note,
    embed: path => embedByExtension.md(ensureFile(path), files.get(path)!),
    events,
    world,
    seed: (path, raw) => {
      files.set(path, raw);
      ensureFile(path);
    },
    readDisk: path => files.get(path),
    diskBase: path => ctrl.engine.diskBase(path),
    openPane: (path, windowId = "main") => {
      const diskRaw = files.get(path);
      if (diskRaw === undefined) throw new Error(`No page seeded at ${path}`);
      const existing = leaves.find(l => l.view.file?.path === path);
      const initialText = existing ? existing.view.editor.cm.text : plain(diskRaw);
      const file = ensureFile(path);
      const mp = new MemoryPane({
        path,
        text: initialText,
        windowId,
        onChange: (target, tr) => ctrl.engine.onPaneChanged(path, target, tr),
        onEdit: (target, nextText, typed) => {
          if (!ctrl.engine.isInTurn(path)) {
            ctrl.engine.onPaneEdited(path, target, nextText, typed, false);
          }
        },
        onComposeEnd: () => ctrl.engine.onCompositionEnd(path),
      });
      const view = new FakeMarkdownView(app, mp, file, windowId);
      leaves.unshift({ view });
      activeView = view;
      view.editor.cm.hasFocus = true;
      ctrl.engine.onPaneOpened(path, {
        pane: mp,
        view,
        text: () => mp.text,
        holds: () => true,
        isComposing: () => mp.composing,
        apply: () => true, withdraw: () => false,
      }, diskRaw);
      return wrapView(view);
    },
    openDialogField: (path, text = "") => {
      const file = ensureFile(path);
      const mp = new MemoryPane({
        path,
        text,
        windowId: "dialog",
        isDialog: true,
        onEdit: () => {},
        onComposeEnd: () => {},
      });
      dialogFields.push({
        view: {
          file,
          containerEl: { isConnected: true, contains: () => true } as unknown as HTMLElement,
          editor: { cm: mp },
        },
      });
      return {
        pane: mp,
        windowId: "dialog",
        text: () => mp.text,
        cursor: () => mp.cursor,
        setCursor: at => mp.setCursor(at),
        type: (ins, from, to) => mp.type(ins, from, to),
        paste: (ins, from, to) => mp.paste(ins, from, to),
        pluginInsert: (ins, from, to) => mp.pluginInsert(ins, from, to),
        setComposing: v => mp.setComposing(v),
        undo: () => mp.undo(),
        redo: () => mp.redo(),
        setRefuses: v => { mp.refuses = v; },
        focus: () => {},
      };
    },
    closePane: async h => {
      const view = viewMap.get(h)!;
      await view.onClose();
      const idx = leaves.findIndex(l => l.view === view);
      if (idx >= 0) leaves.splice(idx, 1);
      if (activeView === view) activeView = leaves[0]?.view ?? null;
      ctrl.engine.onPaneClosed(path(view));
      return !view.dirty;
    },
    save: async path => {
      const leaf = leaves.find(l => l.view.file?.path === path);
      if (!leaf) return await ctrl.engine.saveOpen(path);
      await leaf.view.save();
      return !leaf.view.dirty;
    },
    externalWrite,
    carrierWrite: async (path, raw) => {
      const end = origins.beginCarrier();
      try { await externalWrite(path, raw); }
      finally { end(); }
    },
    setRawDiskQuietly: (path, raw) => { files.set(path, raw); },
    setBeforeProcess: fn => { beforeProcess = fn; },
    advance: ms => world.run(world.now + ms),
    read: pane => {
      const view = viewMap.get(pane)!;
      view.page = view.editor.cm.text;
      view.mode = "preview";
      return () => [view.editor.cm.text, view.data, view.page];
    },
    dispose: () => {
      lifetime.abort();
      ctrl.dispose();
    },
  };
}

const requested: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel", via: "window" };

for (const mode of ["editing", "preview to editing", "preview Undo"] as const) {
  it("a clean embedded preview cannot undo a new source row: " + mode, { tags: ["component.add-row"] }, async t => {
    const h = createObsidianHarness(), path = "Source.md";
    t.after(() => h.dispose());
    const before = "# Morning\n\nKept\n\n# Afternoon\n\n| Species |\n| --- |\n| Curlew |\n\nForm\n";
    const after = before.replace("| Curlew |", "| Curlew |\n| Plover |");
    h.seed(path, before);
    const section = h.embed(path);
    const read = () => h.service.turn(path, requested, now => ({ write: null, then: () => now.raw }), t.signal);
    const write = (text: string) => h.service.turn(path, requested, () => ({ write: text, then: ok => ok }), t.signal);
    if (mode === "editing") section.editMode = {};
    assert.equal(await write(after), true);
    section.refresh(after);
    if (mode === "preview to editing") section.editMode = {};
    assert.equal(await read(), after);
    assert.equal(h.readDisk(path), after);
    if (mode === "preview Undo") {
      assert.equal(await write(before), true);
      section.refresh(before);
      assert.equal(section.shown, before);
      assert.equal(await read(), before);
      return;
    }
    section.data = after.replace("Curlew", "Dunlin");
    section.dirty = true;
    h.setRawDiskQuietly(path, after.replace("Kept", "New morning edit"));
    const both = after.replace("Kept", "New morning edit").replace("Curlew", "Dunlin");
    assert.equal(await read(), both);
    assert.equal(h.readDisk(path), both);
  });
}

it("asked writes: ticking a private task uses the latest words on desktop and phone, open and closed", async t => {
  const root = await mkdtemp(join(process.env.ORBIT_GATE_OUT ?? tmpdir(), "orbit-asked-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = "Private/Plan.md", disk = "- [ ] Draft\n";
  for (const device of ["desktop", "phone"]) for (const open of [true, false]) {
    const kept: string[] = [];
    const h = createObsidianHarness(async (_, bytes) => {
      kept.push(new TextDecoder().decode(bytes));
    }, device === "phone", device === "phone" ? {} : { root });
    try {
      h.seed(path, disk);
      const pane = open ? h.openPane(path) : undefined;
      const extra = open ? "正在写的文字\n" : "";
      pane?.type(extra, disk.length);
      let processes = 0;
      h.setBeforeProcess(() => { processes++; });
      const saved: boolean | null = await h.service.turn<boolean>(path, requested, now => {
        assert.equal(now.raw, disk + extra);
        return { write: now.raw.replace("[ ]", "[x]"), then: ok => ok };
      }, t.signal);
      assert.equal(saved, true);
      assert.equal(h.readDisk(path), "- [x] Draft\n" + extra);
      if (pane) assert.equal(pane.text(), h.readDisk(path));
      assert.equal(processes, 1);
      assert.deepEqual(kept, [disk]);
    } finally {
      h.dispose();
    }
  }
});

it("asked writes: ending the caller while the old version is being kept stops the pending private edit", async t => {
  const path = "Private/Plan.md", turn = new AbortController();
  const kept: string[] = [];
  const h = createObsidianHarness(async (_, bytes) => {
    kept.push(new TextDecoder().decode(bytes));
    turn.abort();
  }, true, {});
  t.after(() => h.dispose());
  h.seed(path, "last good");
  const done = await h.service.turn(path, requested, () => ({ write: "new", then: saved => saved }), turn.signal);
  assert.deepEqual(kept, ["last good"]);
  assert.equal(h.readDisk(path), "last good");
  assert.notEqual(done, true);
});

const ORBIT: Origin = { is: "orbit", by: { person: "ada", agent: { id: "helper" } }, module: "docmodel" };

for (const open of [false, true]) it("a desktop carrier stages the whole " + (open ? "open" : "closed") + " note and a stop leaves the old words intact", { tags: ["guard.kept-versions", "sync.delivery-status"] }, async t => {
  const path = "Plan.md", next = new TextEncoder().encode("arrived");
  const h = createObsidianHarness(async () => assert.fail("no second copy"), false);
  t.after(() => h.dispose());
  h.seed(path, "before");
  const pane = open ? h.openPane(path) : null;
  const saved: string[] = [];
  const guard = { async beforeWrite(file: string, bytes: Uint8Array, reason: string) {
    saved.push([file, new TextDecoder().decode(bytes), reason].join(":"));
  } };
  const seen = (bytes: Uint8Array | null) => bytes !== null && new TextDecoder().decode(bytes) === "before";
  assert.equal(await h.note(path, seen, next), false);
  await assert.rejects(h.note(path, seen, next, { guard, async install() { throw new Error("stopped after staging"); } }), /stopped after staging/);
  assert.equal(h.readDisk(path), "before");
  if (pane) assert.equal(pane.text(), "before");
  assert.deepEqual(saved, ["Plan.md:before:carrier"]);
  assert.equal(await h.note(path, seen, next, { guard, async install(ready) {
    assert.equal(ready(), true);
    h.setRawDiskQuietly(path, "arrived");
  } }), true);
  assert.equal(h.readDisk(path), "arrived");
  if (pane) assert.equal(pane.text(), "arrived");
});

it("checks typing and composition again after keeping and before the staged deletion", { tags: ["guard.kept-versions", "sync.delivery-status"] }, async t => {
  const h = createObsidianHarness(undefined, false), path = "Plan.md";
  t.after(() => h.dispose());
  h.seed(path, "before");
  const pane = h.openPane(path);
  const seen = () => true;
  assert.equal(await h.note(path, seen, null, {
    guard: { async beforeWrite() { pane.setComposing(true); } },
    async install() { assert.fail("a character is being composed"); },
  }), false);
  pane.setComposing(false);
  await assert.rejects(h.note(path, seen, null, {
    guard: { async beforeWrite() {} },
    async install(ready) {
      pane.type("!", 6);
      assert.equal(ready(), false);
      throw new Error("stopped before displacement");
    },
  }), /stopped before displacement/);
  assert.equal(h.readDisk(path), "before");
  assert.equal(pane.text(), "before!");
});

it("a carrier may replace an archived note but not a newer revision arriving while the copy is made", { tags: ["guard.kept-versions", "guard.excluded-folders"] }, async t => {
  const path = "Archive/X.md", next = new TextEncoder().encode("remote"), saved: string[] = [];
  let race = true;
  const h = createObsidianHarness(async (file, bytes, reason) => {
    saved.push(reason + ":" + new TextDecoder().decode(bytes));
    if (race) h.setRawDiskQuietly(file, "later");
  });
  t.after(() => h.dispose());
  h.seed(path, "old");
  const seen = (text: string) => (bytes: Uint8Array | null) => bytes && new TextDecoder().decode(bytes) === text ? true : false;
  assert.equal(await h.note(path, seen("old"), next), false);
  assert.equal(h.readDisk(path), "later");
  race = false;
  assert.equal(await h.note(path, seen("later"), next), true);
  assert.equal(h.readDisk(path), "remote");
  assert.deepEqual(saved, ["carrier:old", "carrier:later"]);
});

it("a closed or open excluded note can be read, but only its owner can type and save", { tags: ["guard.excluded-folders"] }, async t => {
  const h = createObsidianHarness(), path = "Archive/X.md", signal = new AbortController().signal;
  t.after(() => h.dispose());
  h.seed(path, "start");
  const edit = () => h.service.turn(path, ORBIT, () => ({ write: "bad", then: () => true }), signal);
  await assert.rejects(edit(), /read only/);
  const pane = h.openPane(path);
  pane.type("!", 5);
  assert.equal(await h.service.turn(path, ORBIT, now => ({ write: null, then: () => now.raw }), signal), "start!");
  await assert.rejects(edit(), /read only/);
  assert.equal(pane.text(), "start!");
  assert.equal(h.readDisk(path), "start");
  await h.save(path);
  assert.equal(h.readDisk(path), "start!");
});

it("ten saves of my words need no space, even on close; joining a foreign edit still keeps it", { tags: ["guard.kept-versions"] }, async t => {
  const path = "Notes/Writer.md", kept: string[] = [];
  let full = true;
  const h = createObsidianHarness(async (_, bytes) => {
    kept.push(new TextDecoder().decode(bytes));
    if (full) throw new Error("full");
  });
  t.after(() => h.dispose());
  h.seed(path, "\uFEFFone\r\n\r\ntwo");
  const pane = h.openPane(path);
  for (let i = 0; i < 10; i++) {
    pane.type("x", 0);
    await h.save(path);
    assert.equal(plain(h.readDisk(path)!), pane.text());
  }
  assert.equal(kept.length, 0);
  full = false;
  pane.type("y", 0);
  const remote = h.readDisk(path)!.replace("two", "theirs");
  await h.externalWrite(path, remote);
  await h.save(path);
  assert.deepEqual(kept, [remote.replace(/^\uFEFF/, "")]);
  assert.ok(h.readDisk(path)!.includes("theirs"));
  full = true;
  pane.type("z", 0);
  await h.closePane(pane);
  assert.equal(kept.length, 1);
  assert.ok(plain(h.readDisk(path)!).startsWith("z"));
});

it("the complete bytes before a note edit and a clash are kept, and a full disk changes neither pane nor file", { tags: ["guard.kept-versions"] }, async t => {
  const seen: string[] = [], path = "Notes/X.md", signal = new AbortController().signal;
  let full = false;
  const h = createObsidianHarness(async (name, bytes, reason) => {
    assert.equal(name, path);
    seen.push(reason + ":" + new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes));
    if (full) throw new Error("no space");
  });
  t.after(() => h.dispose());
  h.seed(path, "\uFEFFstart\r\nnext");
  const edit = () => h.service.turn(path, ORBIT, () => ({ write: "edit\nnext", then: () => true }), signal);
  assert.equal(await edit(), true);
  assert.deepEqual(seen, ["module:\uFEFFstart\r\nnext"]);
  const pane = h.openPane(path);
  pane.type("mine", 0, 4);
  h.setRawDiskQuietly(path, "theirs\nnext");
  full = true;
  await assert.rejects(h.save(path), /no space/);
  assert.equal(seen.at(-1), "merge:theirs\nnext");
  assert.equal(pane.text(), "mine\nnext");
  assert.equal(h.readDisk(path), "theirs\nnext");
});

describe("Pages contract tokens", () => {
  it("exposes service host.pages restricted to docmodel and signal host.pageChanged", () => {
    assert.equal(pages.id, "host.pages");
    assert.deepEqual(pages.only, ["docmodel"]);
    assert.equal(pageChanged.id, "host.pageChanged");
  });
});

for (const prefix of ["", "Log: "]) it(`closing the other split during a write cannot restore an undone answer${prefix ? ", even with a separate edit" : ""}`, async t => {
  const h = createObsidianHarness();
  t.after(() => h.dispose());
  const path = "notes/answer.md", question = "How many boats pay?", answer = "\n\nNine boats pay.";
  h.seed(path, question);
  const other = h.openPane(path), active = h.openPane(path);
  active.focus();
  let closing: Promise<boolean> | undefined;
  h.setBeforeProcess(() => {
    h.setBeforeProcess(null);
    assert.equal(active.undo(), true);
    assert.equal(active.text(), question);
    if (prefix) other.type(prefix, 0, 0);
    closing = h.closePane(other);
  });
  const saved = await h.service.turn(path, ORBIT, now => {
    now.panes.forEach((pane, i) => pane.dispatch({
      changes: { from: question.length, insert: answer },
      userEvent: i ? "orbit.mirror" : "orbit.write",
      annotations: i ? Transaction.addToHistory.of(false) : isolateHistory.of("full"),
    }));
    return { write: question + answer, then: done => done };
  }, new AbortController().signal);
  assert.equal(saved, true);
  assert.equal(await closing, true);
  await h.save(path);
  assert.equal(h.readDisk(path), prefix + question, "file after saving the undo");
  assert.equal(active.text(), prefix + question, "editor after the split has closed");
  await h.closePane(active);
  assert.equal(h.openPane(path).text(), prefix + question, "reopened note");
});

for (const isDispatched of [true, false]) for (const end of ["written", "cancelled", "refused by the disk"]) {
  it(`a note that is open as a page to read: what is ${end}${isDispatched ? " by a module that changes the editor itself" : ""} ${end === "written" ? "stands everywhere" : "stays nowhere"}`, async t => {
    const h = createObsidianHarness();
    t.after(() => h.dispose());
    h.seed("notes/read.md", "one\n");
    const parts = h.read(h.openPane("notes/read.md"));
    const stop = new AbortController();
    let waiting: readonly string[] = [];
    h.setBeforeProcess(() => {
      waiting = parts();
      if (end === "cancelled") stop.abort();
      if (end === "refused by the disk") throw new Error("EBUSY");
    });
    const turn = h.service.turn("notes/read.md", ORBIT, now => {
      if (isDispatched) for (const pane of now.panes) pane.dispatch({ changes: { from: 0, insert: "ORBIT\n" }, annotations: isolateHistory.of("full") });
      return { write: "ORBIT\n" + now.raw, then: saved => saved };
    }, stop.signal);
    if (end === "refused by the disk") await assert.rejects(turn, /EBUSY/);
    else assert.equal(await turn, end === "written" ? true : null);
    const text = end === "written" ? "ORBIT\none\n" : "one\n";
    assert.deepEqual([...waiting, ...parts(), h.readDisk("notes/read.md")], ["ORBIT\none\n", "ORBIT\none\n", "ORBIT\none\n", text, text, text, text]);
  });
}

for (const make of [createMemoryHarness, createObsidianHarness]) {
  describe(`Pages promises on ${make().name}`, () => {
    it("Promise 1 (closed): compares and replaces atomically; retries work if text changed meanwhile", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/closed.md", "v1\n");

      let calls = 0;
      let injected = false;
      h.setBeforeProcess(() => {
        if (!injected) {
          injected = true;
          h.setRawDiskQuietly("notes/closed.md", "v2\n");
        }
      });

      const out = await h.service.turn("notes/closed.md", ORBIT, now => {
        calls++;
        assert.deepEqual(now.panes, []);
        return {
          write: now.raw + "added\n",
          then: saved => ({ saved, saw: now.raw }),
        };
      }, new AbortController().signal);

      assert.equal(calls, 2);
      assert.deepEqual(out, { saved: true, saw: "v2\n" });
      assert.equal(h.readDisk("notes/closed.md"), "v2\nadded\n");

      const missing = await h.service.turn("notes/missing.md", ORBIT, () => ({
        write: "x",
        then: () => "never",
      }), new AbortController().signal);
      assert.equal(missing, null);
    });

    it("Promise 1 (open) + composing + cursor + undo: waits for IME composing, keeps cursor and user undo", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/ime.md", "Alpha\n\nBeta\n\nGamma\n");
      const p1 = h.openPane("notes/ime.md", "win-1");
      const p2 = h.openPane("notes/ime.md", "win-2");
      p1.focus();

      const betaPos = p1.text().indexOf("Beta") + 4;
      p1.setCursor(betaPos);
      p1.type(" typed");
      const cursorAfterType = p1.cursor();
      assert.equal(p1.text().slice(cursorAfterType - 6, cursorAfterType), " typed");

      p1.setComposing(true);
      let workRan = false;
      const pending = h.service.turn("notes/ime.md", ORBIT, now => {
        workRan = true;
        return {
          write: now.raw.replace("Alpha", "Alpha Orbit"),
          then: saved => saved,
        };
      }, new AbortController().signal);

      await h.advance(50);
      assert.equal(workRan, false, "must not run turn while pane is composing");

      p1.setComposing(false);
      const saved = await h.world.finish(pending);
      assert.equal(saved, true);
      assert.equal(workRan, true);

      const expected = "Alpha Orbit\n\nBeta typed\n\nGamma\n";
      assert.equal(p1.text(), expected);
      assert.equal(p2.text(), expected);
      assert.equal(h.readDisk("notes/ime.md"), expected);
      assert.equal(p1.text().slice(p1.cursor() - 6, p1.cursor()), " typed", "cursor tracks text across edit above it");

      assert.equal(p1.undo(), true);
      assert.equal(p1.text(), "Alpha Orbit\n\nBeta\n\nGamma\n", "undo takes back user typing and keeps Orbit edit");
      assert.equal(p1.redo(), true);
      assert.equal(p1.text(), expected);
    });

    it("Promise 1 (docmodel pattern): honors caller-dispatched isolateHistory without double-dispatching", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/docmodel.md", "Line 1\nLine 2\n");
      const p1 = h.openPane("notes/docmodel.md", "win-1");
      const p2 = h.openPane("notes/docmodel.md", "win-2");
      p1.focus();

      p1.setCursor(6);
      p1.type(" mine");

      const res = await h.service.turn("notes/docmodel.md", ORBIT, now => {
        const text = now.panes[0]!.state.doc.toString();
        const at = text.indexOf("Line 2");
        const cs = ChangeSet.of({ from: at, to: at + 6, insert: "Line 2 agent" }, text.length);
        now.panes.forEach((pane, idx) => {
          pane.dispatch({
            changes: cs,
            userEvent: idx === 0 ? "orbit.write" : "orbit.mirror",
            annotations: idx === 0 ? isolateHistory.of("full") : Transaction.addToHistory.of(false),
          });
        });
        return {
          write: now.panes[0]!.state.doc.toString(),
          then: saved => saved,
        };
      }, new AbortController().signal);

      assert.equal(res, true);
      assert.equal(p1.text(), "Line 1 mine\nLine 2 agent\n");
      assert.equal(p2.text(), "Line 1 mine\nLine 2 agent\n");
      assert.equal(h.readDisk("notes/docmodel.md"), "Line 1 mine\nLine 2 agent\n");

      assert.equal(p1.undo(), true);
      assert.equal(p1.text(), "Line 1 mine\nLine 2\n", "first undo reverts isolated agent step alone");
      assert.equal(p1.undo(), true);
      assert.equal(p1.text(), "Line 1\nLine 2\n", "second undo reverts user typing");
      assert.equal(p2.undo(), false, "second pane keeps no mirrored undo step");
    });

    it("Promise 2: unsaved editor text counts instead of older file, preserving BOM and CRLF", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/win.md", "\uFEFFLine 1\r\nLine 2\r\n");
      const p = h.openPane("notes/win.md");
      p.setCursor(6);
      p.type(" unsaved");

      assert.equal(h.readDisk("notes/win.md"), "\uFEFFLine 1\r\nLine 2\r\n");
      const sawRaw = await h.service.turn("notes/win.md", ORBIT, now => ({
        write: now.raw.replace("Line 2", "Line 2 orbit"),
        then: saved => ({ saved, raw: now.raw }),
      }), new AbortController().signal);

      assert.deepEqual(sawRaw, { saved: true, raw: "Line 1 unsaved\r\nLine 2\r\n" });
      assert.equal(h.readDisk("notes/win.md"), "\uFEFFLine 1 unsaved\r\nLine 2 orbit\r\n");
    });

    it("Promise 3 + @docmodel-simplify #1: reconciles disk change before turn, refuses unmergeable conflict", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/sync.md", "Para 1\n\nPara 2\n\nPara 3\n");
      const p = h.openPane("notes/sync.md");

      p.setCursor(p.text().length);
      p.type("User tail\n");

      h.setRawDiskQuietly("notes/sync.md", "Para 1 colleague\n\nPara 2\n\nPara 3\n");

      const ok = await h.service.turn("notes/sync.md", ORBIT, now => ({
        write: now.raw.replace("Para 2", "Para 2 agent"),
        then: saved => saved,
      }), new AbortController().signal);

      assert.equal(ok, true);
      const expected = "Para 1 colleague\n\nPara 2 agent\n\nPara 3\nUser tail\n";
      assert.equal(p.text(), expected);
      assert.equal(h.readDisk("notes/sync.md"), expected);

      const baseBeforeClash = h.readDisk("notes/sync.md")!;
      p.type("Para 1 local clash", 0, "Para 1 colleague".length);
      h.setRawDiskQuietly("notes/sync.md", baseBeforeClash.replace("Para 1 colleague", "Para 1 remote clash"));

      let ran = false;
      const refused = await h.service.turn("notes/sync.md", ORBIT, () => {
        ran = true;
        return { write: "clobber", then: () => true };
      }, new AbortController().signal);

      assert.equal(refused, null, "conflicting disk change must refuse turn");
      assert.equal(ran, false, "work must not run when reconciliation fails");
      assert.equal(h.readDisk("notes/sync.md"), baseBeforeClash.replace("Para 1 colleague", "Para 1 remote clash"));
      assert.equal(p.text(), baseBeforeClash.replace("Para 1 colleague", "Para 1 local clash"));
      assert.equal(h.diskBase("notes/sync.md"), baseBeforeClash, "disk base must remain previous clean base");
    });

    it("Promise 3 + @docmodel-simplify #2 & #3: disk change during open turn -> disk untouched, then(false), old base kept; later save & close join instead of overwriting", async t => {
      const h = make();
      t.after(() => h.dispose());
      const initial = "Line A\n\nLine B\n\nLine C\n";
      h.seed("notes/race.md", initial);
      const p = h.openPane("notes/race.md");

      let slipped = false;
      h.setBeforeProcess(() => {
        if (!slipped) {
          slipped = true;
          h.setRawDiskQuietly("notes/race.md", "Line A synced\n\nLine B\n\nLine C\n");
        }
      });

      const saved = await h.service.turn("notes/race.md", ORBIT, now => ({
        write: now.raw.replace("Line C", "Line C orbit"),
        then: s => s,
      }), new AbortController().signal);

      assert.equal(saved, false, "then(false) must run when disk changed underneath open note");
      assert.equal(h.readDisk("notes/race.md"), "Line A synced\n\nLine B\n\nLine C\n", "disk must remain untouched");
      assert.equal(h.diskBase("notes/race.md"), initial, "known disk base must remain the old base");
      assert.equal(p.text(), "Line A\n\nLine B\n\nLine C orbit\n");

      h.setBeforeProcess(null);
      const savedLater = await h.save("notes/race.md");
      assert.equal(savedLater, true);
      const mergedAfterSave = "Line A synced\n\nLine B\n\nLine C orbit\n";
      assert.equal(h.readDisk("notes/race.md"), mergedAfterSave, "later save must join intervening disk change");
      assert.equal(p.text(), mergedAfterSave);

      p.setCursor(p.text().indexOf("Line B") + 6);
      p.type(" closing-edit");
      h.setRawDiskQuietly("notes/race.md", mergedAfterSave.replace("Line A synced", "Line A synced-2"));
      await h.closePane(p);

      assert.equal(
        h.readDisk("notes/race.md"),
        "Line A synced-2\n\nLine B closing-edit\n\nLine C orbit\n",
        "closing pane must reconcile intervening disk change instead of overwriting",
      );
    });

    it("Promise 4: panes returns all editors across windows and never a dialog field", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/multi.md", "hello\n");
      const w1 = h.openPane("notes/multi.md", "window-1");
      const w2 = h.openPane("notes/multi.md", "window-2");
      const w3 = h.openPane("notes/multi.md", "window-3");
      const dialog = h.openDialogField("notes/multi.md", "comment draft");

      const list = h.service.panes("notes/multi.md");
      assert.equal(list.length, 3);
      assert.ok(list.includes(w1.pane));
      assert.ok(list.includes(w2.pane));
      assert.ok(list.includes(w3.pane));
      assert.ok(!list.includes(dialog.pane), "dialog field must never appear in panes()");

      w2.focus();
      assert.equal(h.service.panes("notes/multi.md")[0], w2.pane, "focused pane is ordered first");

      dialog.type("typed inside comment dialog");
      await h.advance(300);
      assert.equal(h.events.length, 0, "dialog typing must never emit pageChanged for the note behind it");
    });

    it("Promise 5 + #2584: pageChanged emits once after rest with before, after, and honest origin (never typed after paste/plugin)", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/origin.md", "start\n");
      const p = h.openPane("notes/origin.md");
      assert.equal(h.events.length, 0, "opening must not emit pageChanged");

      p.setCursor(5);
      p.type(" a");
      await h.advance(40);
      p.type("b");
      await h.advance(40);
      p.type("c");
      assert.equal(h.events.length, 0, "must wait until text rests");
      await h.advance(120);
      assert.equal(h.events.length, 1);
      assert.deepEqual(h.events[0], {
        path: "notes/origin.md",
        origin: { is: "typed" },
        before: "start\n",
        after: "start abc\n",
        saved: false,
      });

      await h.save("notes/origin.md");
      await h.advance(200);
      assert.equal(h.events.length, 1, "saving identical text must not emit duplicate pageChanged");

      p.paste(" pasted");
      await h.advance(30);
      p.type("!");
      await h.advance(150);
      assert.equal(h.events.length, 2);
      assert.deepEqual(h.events[1], {
        path: "notes/origin.md",
        origin: { is: "other" },
        before: "start abc\n",
        after: "start abc pasted!\n",
        saved: false,
      });

      p.type("x");
      await h.advance(20);
      p.pluginInsert(" plugin");
      await h.advance(150);
      assert.equal(h.events.length, 3);
      assert.equal(h.events[2]!.origin.is, "other", "typed + plugin burst must be other, never typed");

      await h.save("notes/origin.md");
      const afterSave = h.readDisk("notes/origin.md")!;
      await h.carrierWrite("notes/origin.md", afterSave + "from sync\n");
      await h.advance(150);
      assert.equal(h.events.length, 4);
      assert.equal(h.events[3]!.origin.is, "carrier");
      assert.equal(h.events[3]!.after, afterSave + "from sync\n");
      assert.equal(h.events[3]!.saved, true);

      await h.service.turn("notes/origin.md", ORBIT, now => ({
        write: now.raw + "by orbit\n",
        then: saved => saved,
      }), new AbortController().signal);
      assert.equal(h.events.length, 5);
      assert.deepEqual(h.events[4]!.origin, ORBIT);
      assert.equal(h.events[4]!.saved, true);
    });

    it("Promise 6: signal checked before turn, during compose wait, and right before writing", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/abort.md", "original\n");

      const already = new AbortController();
      already.abort();
      let ran = false;
      const r1 = await h.service.turn("notes/abort.md", ORBIT, () => {
        ran = true;
        return { write: "nope\n", then: () => true };
      }, already.signal);
      assert.equal(r1, null);
      assert.equal(ran, false);

      const beforeWrite = new AbortController();
      h.setBeforeProcess(() => { beforeWrite.abort(); });
      const r2 = await h.service.turn("notes/abort.md", ORBIT, now => ({
        write: now.raw + "should not land\n",
        then: () => true,
      }), beforeWrite.signal);
      assert.equal(r2, null);
      assert.equal(h.readDisk("notes/abort.md"), "original\n", "aborted right before write must leave disk untouched");
      h.setBeforeProcess(null);

      const p = h.openPane("notes/abort.md");
      p.setComposing(true);
      const duringCompose = new AbortController();
      const pending = h.service.turn("notes/abort.md", ORBIT, now => ({
        write: now.raw + "never\n",
        then: () => true,
      }), duringCompose.signal);
      await h.advance(30);
      duringCompose.abort();
      const r3 = await h.world.finish(pending);
      assert.equal(r3, null);
      assert.equal(p.text(), "original\n");
      assert.equal(h.readDisk("notes/abort.md"), "original\n");

      p.setComposing(false);
      const openAbort = new AbortController();
      h.setBeforeProcess(() => { openAbort.abort(); });
      const r4 = await h.service.turn("notes/abort.md", ORBIT, now => ({
        write: now.raw + "open-aborted\n",
        then: () => true,
      }), openAbort.signal);
      h.setBeforeProcess(null);
      assert.equal(r4, null, "aborted open turn right before write must return null");
      assert.equal(p.text(), "original\n", "aborted open turn must roll back pane mutations");
      assert.equal(h.readDisk("notes/abort.md"), "original\n", "aborted open turn must leave disk untouched");
    });

    it("clears diskBase on last-pane close so external sync while closed and reopen never falsely conflict", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/reopen.md", "Line 1\nLine 2\n");
      const p1 = h.openPane("notes/reopen.md");
      assert.equal(h.diskBase("notes/reopen.md"), "Line 1\nLine 2\n");
      await h.closePane(p1);
      assert.equal(h.diskBase("notes/reopen.md"), undefined, "closing last pane must drop diskBase");

      await h.carrierWrite("notes/reopen.md", "Line 1 synced\nLine 2\n");
      const p2 = h.openPane("notes/reopen.md");
      assert.equal(h.diskBase("notes/reopen.md"), "Line 1 synced\nLine 2\n");
      p2.type("Line 1 edited", 0, "Line 1 synced".length);

      const saved = await h.service.turn("notes/reopen.md", ORBIT, now => ({
        write: now.raw.replace("Line 2", "Line 2 orbit"),
        then: s => s,
      }), new AbortController().signal);
      assert.equal(saved, true, "turn after reopen must not conflict against stale closed diskBase");
      assert.equal(h.readDisk("notes/reopen.md"), "Line 1 edited\nLine 2 orbit\n");
      assert.equal(p2.text(), "Line 1 edited\nLine 2 orbit\n");
    });

    it("keeps typed origin and marks saved true when saving during a typing burst before rest", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/fast-save.md", "start\n");
      const p = h.openPane("notes/fast-save.md");
      p.setCursor(5);
      p.type(" fast");
      await h.advance(30);
      assert.equal(h.events.length, 0);
      assert.equal(await h.save("notes/fast-save.md"), true);
      await h.advance(150);
      assert.equal(h.events.length, 1);
      assert.deepEqual(h.events[0], {
        path: "notes/fast-save.md",
        origin: { is: "typed" },
        before: "start\n",
        after: "start fast\n",
        saved: true,
      });
    });

    it("emits unbroken before->after pageChanged chain when turn reconciles unseen disk edits", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/chain.md", "A\n\nB\n");
      const p = h.openPane("notes/chain.md");
      p.setCursor(p.text().length);
      p.type("typed\n");
      h.setRawDiskQuietly("notes/chain.md", "A synced\n\nB\n");

      const seen = await h.service.turn("notes/chain.md", ORBIT, now => ({
        write: null,
        then: () => now.raw,
      }), new AbortController().signal);
      assert.equal(seen, "A synced\n\nB\ntyped\n");
      assert.equal(h.events.length, 2);
      assert.equal(h.events[0]!.origin.is, "typed");
      assert.equal(h.events[0]!.before, "A\n\nB\n");
      assert.equal(h.events[0]!.after, "A\n\nB\ntyped\n");
      assert.equal(h.events[1]!.origin.is, "other");
      assert.equal(h.events[1]!.before, "A\n\nB\ntyped\n");
      assert.equal(h.events[1]!.after, "A synced\n\nB\ntyped\n");
    });

    it("keeps typed and carrier bursts as separate honest pageChanged events", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/split-origin.md", "Para 1\n\nPara 2\n");
      const p = h.openPane("notes/split-origin.md");
      p.setCursor(p.text().length);
      p.type("mine\n");
      await h.advance(30);
      await h.carrierWrite("notes/split-origin.md", "Para 1 team\n\nPara 2\n");
      await h.advance(150);

      assert.equal(h.events.length, 2);
      assert.equal(h.events[0]!.origin.is, "typed");
      assert.equal(h.events[0]!.after, "Para 1\n\nPara 2\nmine\n");
      assert.equal(h.events[1]!.origin.is, "carrier");
      assert.equal(h.events[1]!.before, "Para 1\n\nPara 2\nmine\n");
      assert.equal(h.events[1]!.after, "Para 1 team\n\nPara 2\nmine\n");
    });

    it("rolls back earlier panes if a sibling pane refuses during multi-pane turn", async t => {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/rollback.md", "orig\n");
      const p1 = h.openPane("notes/rollback.md", "win-1");
      const p2 = h.openPane("notes/rollback.md", "win-2");
      p1.focus();
      p2.setRefuses(true);

      const out = await h.service.turn("notes/rollback.md", ORBIT, now => ({
        write: now.raw + "mutated\n",
        then: saved => saved,
      }), new AbortController().signal);
      assert.equal(out, null);
      assert.equal(p1.text(), "orig\n", "first pane must be rolled back when second pane refuses");
      assert.equal(p2.text(), "orig\n");
      assert.equal(h.readDisk("notes/rollback.md"), "orig\n");
    });
  });
}

describe("Pages integration with Orbit kernel and #2584 mixed-revision taint", () => {
  it("delivers pageChanged over SignalBridge when MemoryPages attaches to Orbit", async t => {
    const { contract, implement, Orbit } = await import("../../../src/kernel/index.ts");
    const world = new World(7);
    const device = new Device(world, []);
    const kit = new MemoryPages({ clock: device.clock, restMs: 50, composePollMs: 10 });
    t.after(() => kit.dispose());

    const seen: PageChange[] = [];
    const docContract = contract({ id: "docmodel" });
    const listener = {
      of: docContract,
      async load() {
        return {
          default: implement(docContract, ctx => {
            assert.equal(ctx.use(pages), kit.service);
            ctx.hear(pageChanged, ev => { seen.push(ev); });
            return {};
          }),
        };
      },
    };

    const orbit = await world.finish(
      Orbit.open(device.host(), [...kit.modules, listener], kit.setup({ person: "ada" })),
    );
    await world.finish(orbit.caughtUp());
    await world.finish(kit.attach(orbit));
    await world.finish(orbit.part("docmodel").start());

    kit.seed("notes/k.md", "hello\n");
    const pane = kit.openPane("notes/k.md");
    pane.setCursor(5);
    pane.type(" world");
    await world.run(world.now + 100);

    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0], {
      path: "notes/k.md",
      origin: { is: "typed" },
      before: "hello\n",
      after: "hello world\n",
      saved: false,
    });
    await world.finish(orbit.close());
  });

  it("never marks a revision typed after a paste or plugin change until saved (#2584)", async t => {
    const world = new World(8);
    const device = new Device(world, []);
    const kit = new MemoryPages({ clock: device.clock, restMs: 50 });
    t.after(() => kit.dispose());
    kit.seed("notes/mix.md", "base\n");
    const pane = kit.openPane("notes/mix.md");

    pane.setCursor(4);
    pane.type("a");
    pane.paste("PASTE");
    await world.run(world.now + 100);
    assert.equal(kit.events.length, 1);
    assert.equal(kit.events[0]!.origin.is, "other");

    pane.paste("P2");
    pane.type("b");
    await world.run(world.now + 100);
    assert.equal(kit.events.length, 2);
    assert.equal(kit.events[1]!.origin.is, "other");

    pane.type("z");
    pane.replace(pane.cursor - 1, pane.cursor, "", true);
    await world.run(world.now + 100);
    assert.equal(kit.events.length, 2, "net zero edit before rest emits no pageChanged");
  });

  it("flushes a pending first-sight (before: null) carrier change before an immediate Orbit write", async t => {
    const world = new World(9);
    const device = new Device(world, []);
    const kit = new MemoryPages({ clock: device.clock, restMs: 100 });
    t.after(() => kit.dispose());
    kit.seed("notes/first.md", "v0\n");
    await kit.carrierWrite("notes/first.md", "v1\n");
    await world.run(world.now + 20);
    assert.equal(kit.events.length, 0);

    await kit.service.turn("notes/first.md", ORBIT, now => ({
      write: now.raw + "orbit\n",
      then: saved => saved,
    }), new AbortController().signal);

    assert.equal(kit.events.length, 2);
    assert.equal(kit.events[0]!.origin.is, "carrier");
    assert.equal(kit.events[0]!.before, null);
    assert.equal(kit.events[0]!.after, "v1\n");
    assert.equal(kit.events[1]!.origin.is, "orbit");
    assert.equal(kit.events[1]!.before, "v1\n");
    assert.equal(kit.events[1]!.after, "v1\norbit\n");
  });

  it("does not let opening a stale third pane outrank an active edit, and recognizes mirrored pane text", async t => {
    const world = new World(10);
    const device = new Device(world, []);
    const kit = new MemoryPages({ clock: device.clock, restMs: 50 });
    t.after(() => kit.dispose());
    kit.seed("notes/rank.md", "A\n");
    const p1 = kit.openPane("notes/rank.md", "win-1");
    p1.setCursor(1);
    p1.type("1");
    const p2 = kit.openPane("notes/rank.md", "win-2");
    assert.equal(kit.engine.isMirroredText("notes/rank.md", p2, "A1\n"), true);
    p1.type("2");
    const p3 = kit.openPane("notes/rank.md", "win-3");
    p3.dispatchInternal({ changes: { from: 0, to: p3.text.length, insert: "A1\n" } });
    kit.engine.onPaneOpened("notes/rank.md", {
      pane: p3,
      text: () => p3.text,
      holds: () => true,
      isComposing: () => false,
      apply: () => true, withdraw: () => false,
    }, "A\n");
    assert.equal(await kit.save("notes/rank.md"), true);
    assert.equal(kit.readRaw("notes/rank.md"), "A12\n");
  });

  it("Reading view refreshes on carrier update, and Source plus Reading panes never erase a colleague's words", { tags: ["sync.delivery-status"] }, async t => {
    const h = createObsidianHarness(undefined, false);
    t.after(() => h.dispose());
    const init = "Para one.\n\nPara two.\n";
    const remote = "Para one.\n\nPara two from Ann.\n";
    const seen = (raw: string) => (bytes: Uint8Array | null) => bytes !== null && new TextDecoder().decode(bytes) === raw;
    const encode = (text: string) => new TextEncoder().encode(text);

    h.seed("notes/reading.md", init);
    const readingOnly = h.openPane("notes/reading.md", "win-r");
    const readingState = h.read(readingOnly);
    assert.equal(await h.note("notes/reading.md", seen(init), encode(remote), {
      guard: { async beforeWrite() {} },
      async install() { h.setRawDiskQuietly("notes/reading.md", remote); },
    }), true);
    assert.deepEqual(readingState(), [remote, remote, remote]);

    h.seed("notes/both.md", init);
    const sourcePane = h.openPane("notes/both.md", "win-s");
    const previewPane = h.openPane("notes/both.md", "win-p");
    const previewState = h.read(previewPane);
    sourcePane.type(" from Ben", 8);
    assert.equal(await h.note("notes/both.md", seen(init), encode(remote), {
      guard: { async beforeWrite() {} },
      async install() { h.setRawDiskQuietly("notes/both.md", remote); },
    }), true);
    assert.equal(await h.save("notes/both.md"), true);
    const expected = "Para one from Ben.\n\nPara two from Ann.\n";
    assert.equal(h.readDisk("notes/both.md"), expected);
    assert.equal(sourcePane.text(), expected);
    assert.deepEqual(previewState(), [expected, expected, expected]);
  });
});
for (const make of [createMemoryHarness, createObsidianHarness]) {
  it("undo after another device deletes a typed line keeps every line break the person did not write: " + make.name, async t => {
    for (const order of ["words-then-enter", "enter-then-words"] as const) {
      const h = make();
      t.after(() => h.dispose());
      h.seed("notes/line.md", "a\nb");
      const pane = h.openPane("notes/line.md");
      if (order === "words-then-enter") {
        pane.setCursor(2);
        pane.type("x");
        await h.advance(600);
        pane.type("\n");
      } else {
        pane.setCursor(1);
        pane.type("\n");
        pane.type("x");
      }
      assert.equal(pane.text(), "a\nx\nb");
      assert.equal(await h.save("notes/line.md"), true);
      await h.advance(300);
      await h.externalWrite("notes/line.md", "a\nb");
      await h.advance(300);
      assert.equal(pane.text(), "a\nb");
      for (let step = 0; step < 3; step++) {
        pane.undo();
        assert.match(pane.text(), /^a\n[\s\S]*b$/, order + " " + step + " must not join a and b: " + JSON.stringify(pane.text()));
      }
    }
  });
}
