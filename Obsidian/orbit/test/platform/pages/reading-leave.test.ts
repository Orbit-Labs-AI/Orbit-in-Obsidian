import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { App, TFile } from "obsidian";
import type { Local } from "../../../src/platform/host/local.ts";
import { OriginTracker } from "../../../src/platform/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

class MemoryLocal implements Local {
  readonly data = new Map<string, unknown>();
  async read(keys: readonly string[]) {
    const out = new Map<string, unknown>();
    for (const key of keys) if (this.data.has(key)) out.set(key, this.data.get(key));
    return out;
  }
  async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
    for (const key of remove) this.data.delete(key);
    for (const [key, value] of put) this.data.set(key, value);
  }
  async keys(prefix: string) {
    return [...this.data.keys()].filter(key => key.startsWith(prefix));
  }
}

test("core-128: leaving a reading-view note with an orbit-decision fence never throws device storage not open after startup conflict read", { tags: ["sync.conflict-card"] }, async t => {
  const stubUrl = new URL("./__stub-obsidian-core128.mjs", import.meta.url).href;
  const stubSource = `
    import { StateField } from "@codemirror/state";
    export const editorInfoField = StateField.define({ create: () => null, update: v => v });
    export class Notice {}
    export class MarkdownView {
      constructor(app) {
        this.app = app;
        this.file = null;
        this.data = "";
        this.lastSavedData = null;
        this.dirty = false;
        this.mode = "preview";
      }
      getMode() { return this.mode; }
      getViewData() { return this.data; }
      setViewData(data) { this.data = data; }
      async loadFileInternal(file) {
        this.file = file;
        this.data = await this.app.vault.read(file);
        this.lastSavedData = this.data;
      }
      async writeData(file, data) {
        await this.app.vault.modify(file, data);
      }
      async save() {
        if (this.file) await this.writeData(this.file, this.data, this.lastSavedData ?? this.data);
      }
    }
  `;
  const hooks = registerHooks({
    resolve: (specifier, context, next) => specifier === "obsidian" ? { url: stubUrl, shortCircuit: true } : next(specifier, context),
    load: (url, context, next) => url === stubUrl ? { format: "module", shortCircuit: true, source: stubSource } : next(url, context),
  });
  t.after(() => hooks.deregister());

  const obs = await import("obsidian");
  const { createObsidianPages } = await import("../../../src/platform/pages/obsidian.ts");

  const fixture = '# Lighthouse chart\n\nNext voyage\n\n```orbit-decision\n{"id":"bad input"}\n```\n\nSafe return\n';
  const disk = new Map<string, string>([
    ["Lighthouse.md", fixture],
    ["Harbour.md", "# Harbour\n\nThe ferry leaves at dusk.\n"],
  ]);
  const files = new Map<string, TFile>();
  for (const [path, text] of disk) {
    files.set(path, { path, stat: { ctime: 1, mtime: 10, size: text.length } } as unknown as TFile);
  }
  const leaves: { view: unknown }[] = [];
  const app = {
    vault: {
      configDir: ".obsidian",
      on() { return {}; },
      offref() {},
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      getFileByPath: (path: string) => files.get(path) ?? null,
      read: async (file: TFile) => disk.get(file.path)!,
      readBinary: async (file: TFile) => new TextEncoder().encode(disk.get(file.path)!).buffer,
      process: async (file: TFile, fn: (data: string) => string) => {
        const next = fn(disk.get(file.path)!);
        disk.set(file.path, next);
        return next;
      },
      modify: async (file: TFile, data: string) => { disk.set(file.path, data); },
      adapter: {
        exists: async (path: string) => disk.has(path),
        read: async (path: string) => disk.get(path)!,
        readBinary: async (path: string) => new TextEncoder().encode(disk.get(path)!).buffer,
        stat: async (path: string) => files.get(path)?.stat ?? null,
      },
    },
    workspace: {
      on() { return {}; },
      offref() {},
      getLeavesOfType: () => leaves,
      iterateAllLeaves(fn: (leaf: { view: unknown }) => void) { for (const leaf of leaves) fn(leaf); },
    },
  } as unknown as App;

  const world = new World(128);
  const clock = new Device(world, []).clock;
  const pages = createObsidianPages({
    app,
    language: () => "en",
    clock,
    mobile: false,
    emit() {},
    origins: new OriginTracker(clock),
    protection: { excluded: () => false, check() {}, async keep() {}, async list() { return { versions: [], count: 0, used: 0, limit: 0 }; }, async show() { throw new Error("unused"); }, async restore() { throw new Error("unused"); }, async purge() { return 0; } },
    registerEditorExtension() {},
  });
  t.after(() => world.finish(pages.close()));

  await assert.rejects(pages.conflicts.local(t.signal), /storage of this device is not open/);

  const local = new MemoryLocal();
  const release = pages.bindStorage(local);
  t.after(release);

  assert.deepEqual(await pages.conflicts.local(t.signal), []);

  const ViewCtor = obs.MarkdownView as unknown as new (a: App) => {
    file: TFile | null;
    data: string;
    lastSavedData: string | null;
    dirty: boolean;
    loadFileInternal(f: TFile, clear: boolean): Promise<void>;
    save(leaving?: boolean): Promise<void>;
  };
  const view = new ViewCtor(app);
  leaves.push({ view });
  await view.loadFileInternal(files.get("Lighthouse.md")!, true);
  await view.save(true);
  assert.equal(disk.get("Lighthouse.md"), fixture);

  disk.set("Lighthouse.md", fixture.replace("Safe return", "External change"));
  view.data = fixture.replace("Safe return", "Local reading edit");
  await view.save(true);
  const clashes = await pages.conflicts.local(t.signal);
  assert.equal(clashes.length, 1);
  assert.equal(disk.get("Lighthouse.md")?.includes("Local reading edit"), true);
});
