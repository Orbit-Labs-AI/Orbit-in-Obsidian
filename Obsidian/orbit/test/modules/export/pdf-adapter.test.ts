import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import type { Plugin } from "obsidian";
import type { ExportHostAdapter } from "../../../src/platform/export-adapter.ts";

interface MockObsidianControl {
  language: string;
  notices: { message: string; timeout: number | undefined }[];
  origPrintCalls: number;
  origPrintToPdf: () => string;
  TFile: new (path: string) => { path: string; basename: string; extension: string };
  TFolder: new (path: string) => { path: string; name: string; children: unknown[]; isRoot(): boolean };
  MarkdownView: { prototype: { printToPdf?: () => string }; new (file?: unknown): { file: unknown } };
}

const mockObsidianSource = `
const state = globalThis.__orbitMockObsidian;
export class Component { load() {} unload() {} }
export class MarkdownRenderer { static async render() {} }
export class MarkdownView {
  constructor(file) { this.file = file; }
}
MarkdownView.prototype.printToPdf = function () {
  state.origPrintCalls++;
  return "builtin";
};
state.origPrintToPdf = MarkdownView.prototype.printToPdf;
state.MarkdownView = MarkdownView;
export class Modal {
  constructor(app) { this.app = app; this.modalEl = {}; this.contentEl = {}; this.scope = { register() {} }; }
  open() { this.onOpen?.(); }
  close() { this.onClose?.(); }
}
export class Notice {
  constructor(message, timeout) { state.notices.push({ message: String(message), timeout }); }
}
export const Platform = { isMobile: false, isMacOS: true };
export class PluginSettingTab {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = {}; }
}
export class TFile {
  constructor(path) {
    this.path = path;
    const base = path.split("/").pop() || path;
    const dot = base.lastIndexOf(".");
    this.basename = dot > 0 ? base.slice(0, dot) : base;
    this.extension = dot > 0 ? base.slice(dot + 1) : "";
  }
}
state.TFile = TFile;
export class TFolder {
  constructor(path) {
    this.path = path;
    this.name = path.split("/").pop() || "";
    this.children = [];
  }
  isRoot() { return this.path === "" || this.path === "/"; }
}
state.TFolder = TFolder;
export function debounce(fn) { return Object.assign((...a) => fn(...a), { cancel() {} }); }
export function getFrontMatterInfo() { return { exists: false, frontmatter: "" }; }
export function getLanguage() { return state.language; }
export async function loadPdfJs() { return {}; }
export function parseLinktext(text) { return { path: text, subpath: "" }; }
export function parseYaml() { return null; }
export function requireApiVersion() { return true; }
export function setIcon() {}
export function setTooltip() {}
`;

const state: MockObsidianControl = {
  language: "en",
  notices: [],
  origPrintCalls: 0,
  origPrintToPdf: () => "builtin",
  TFile: class { path: string; basename: string; extension: string; constructor(p: string) { this.path = p; this.basename = p; this.extension = "md"; } },
  TFolder: class { path: string; name: string; children: unknown[] = []; constructor(p: string) { this.path = p; this.name = p; } isRoot() { return true; } },
  MarkdownView: class { file: unknown; constructor(f?: unknown) { this.file = f; } } as unknown as MockObsidianControl["MarkdownView"],
};

(globalThis as Record<string, unknown>).__orbitMockObsidian = state;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") return { url: "mock:obsidian", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:obsidian") return { format: "module", source: mockObsidianSource, shortCircuit: true };
    return nextLoad(url, context);
  },
});

const adapterMod = await import("../../../src/platform/export-adapter.ts");
const { DEFAULT_SETTINGS } = await import("../../../src/modules/export/pdf/settings.ts");
const { ExportPdfModule } = await import("../../../src/modules/export/pdf/module.ts");

function createFakePlugin(opts: {
  files?: Record<string, string>;
  vaultNotes?: string[];
  plugins?: Record<string, { settings?: { language?: string } }>;
  failBackupWrite?: boolean;
  failDataWrite?: boolean;
} = {}) {
  const disk = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(opts.files ?? {})) {
    disk.set(k, new TextEncoder().encode(v));
  }
  const writtenPaths: string[] = [];
  const noteMap = new Map<string, InstanceType<MockObsidianControl["TFile"]>>();
  for (const p of opts.vaultNotes ?? []) {
    noteMap.set(p, new state.TFile(p));
  }
  const ownDataPath = ".obsidian/plugins/orbit/data.json";
  const cleanups: (() => void)[] = [];

  const vaultAdapter = {
    async exists(p: string): Promise<boolean> {
      return disk.has(p);
    },
    async read(p: string): Promise<string> {
      const bytes = disk.get(p);
      if (!bytes) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return new TextDecoder().decode(bytes);
    },
    async readBinary(p: string): Promise<ArrayBuffer> {
      const bytes = disk.get(p);
      if (!bytes) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return bytes.slice().buffer;
    },
    async write(p: string, data: string): Promise<void> {
      if (opts.failBackupWrite && p.includes("data.unreadable-")) throw new Error("EACCES");
      if (opts.failDataWrite && p === ownDataPath) throw new Error("EACCES");
      writtenPaths.push(p);
      disk.set(p, new TextEncoder().encode(data));
    },
    async writeBinary(p: string, data: ArrayBuffer): Promise<void> {
      if (opts.failBackupWrite && p.includes("data.unreadable-")) throw new Error("EACCES");
      if (opts.failDataWrite && p === ownDataPath) throw new Error("EACCES");
      writtenPaths.push(p);
      disk.set(p, new Uint8Array(data.slice(0)));
    },
  };

  const plugin = {
    manifest: { id: "orbit", name: "Orbit in Obsidian", dir: ".obsidian/plugins/orbit" },
    app: {
      isMobile: false,
      plugins: { plugins: opts.plugins ?? {} },
      vault: {
        configDir: ".obsidian",
        adapter: vaultAdapter,
        getName: () => "TestVault",
        getConfig: () => undefined,
        getAbstractFileByPath: (p: string) => noteMap.get(p) ?? null,
        getRoot: () => new state.TFolder(""),
        cachedRead: async () => "# Note",
      },
      workspace: {
        on: () => ({}),
        offref: () => {},
        getActiveViewOfType: () => null,
        iterateAllLeaves: () => {},
      },
      metadataCache: { getFirstLinkpathDest: () => null },
    },
    async loadData(): Promise<unknown> {
      if (!disk.has(ownDataPath)) return null;
      return JSON.parse(new TextDecoder().decode(disk.get(ownDataPath)!));
    },
    async saveData(data: unknown): Promise<void> {
      if (opts.failDataWrite) throw new Error("EACCES");
      writtenPaths.push(ownDataPath);
      disk.set(ownDataPath, new TextEncoder().encode(JSON.stringify(data, null, 2)));
    },
    register(fn: () => void) {
      cleanups.push(fn);
    },
    registerEvent() {},
    registerDomEvent() {},
    addSettingTab() {},
    addRibbonIcon() { return null; },
    addCommand() { return null; },
  };

  return { plugin: plugin as unknown as Plugin, disk, writtenPaths, cleanups, noteMap };
}

const { replaceBuiltin: _replaceBuiltin, customCss: _customCss, ...memory } = DEFAULT_SETTINGS;

describe("createObsidianExportAdapter real vault, language, recovery, patch, and TFile handling", () => {
  it("resolves English from obsidian.getLanguage() and moment.locale() without any stored language choice", () => {
    const prevWin = globalThis.window;
    const prevMoment = (globalThis as Record<string, unknown>).moment;
    try {
      (globalThis as Record<string, unknown>).window = {
        localStorage: { getItem: () => null },
        open: () => null,
      };
      (globalThis as Record<string, unknown>).moment = Object.assign(() => ({ format: () => "" }), { locale: () => "en" });
      const { plugin } = createFakePlugin();
      const adapter: ExportHostAdapter = adapterMod.createObsidianExportAdapter(plugin);

      state.language = "en";
      assert.equal(adapter.getLanguage(), "en");

      state.language = "";
      assert.equal(adapter.getLanguage(), "en");

      (globalThis as Record<string, unknown>).moment = Object.assign(() => ({ format: () => "" }), { locale: () => "" });
      assert.equal(adapter.getLanguage(), "zh-CN");

      const { plugin: prefPlugin } = createFakePlugin({ plugins: { orbit: { settings: { language: "en" } } } });
      assert.equal(adapterMod.createObsidianExportAdapter(prefPlugin).getLanguage(), "en");
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).moment = prevMoment;
    }
  });

  it("reads legacy orbit-pdf/data.json through the vault adapter without writing back to it", async () => {
    const legacyRaw = JSON.stringify({ pageSize: "Letter", scale: 85, customCss: "h1{color:red}", openAfterExport: false });
    const { plugin, disk, writtenPaths } = createFakePlugin({
      files: { ".obsidian/plugins/orbit-pdf/data.json": legacyRaw },
    });
    const adapter = adapterMod.createObsidianExportAdapter(plugin);
    const loaded = await adapter.loadSettings();
    assert.equal(loaded.state, "ok");
    assert.equal(loaded.data?.pageSize, "Letter");
    assert.equal(loaded.data?.scale, 85);
    assert.equal(loaded.data?.customCss, "h1{color:red}");
    assert.equal(loaded.data?.openAfterExport, false);

    await adapter.saveSettings({ ...memory, pageSize: "A5" });
    assert.equal(new TextDecoder().decode(disk.get(".obsidian/plugins/orbit-pdf/data.json")!), legacyRaw);
    assert.equal(writtenPaths.some(p => p.includes("orbit-pdf")), false);
  });

  it("finds the two old choices in either file, also after another device has written the memory of the dialog", async () => {
    const legacyRaw = JSON.stringify({ replaceBuiltin: false, customCss: "h1{color:red}" });
    const { plugin, disk } = createFakePlugin({
      files: { ".obsidian/plugins/orbit-pdf/data.json": legacyRaw, ".obsidian/plugins/orbit/data.json": JSON.stringify({ exportPdf: { pageSize: "A5", customCss: "p{color:blue}" } }) },
    });
    const adapter = adapterMod.createObsidianExportAdapter(plugin);
    const pick = async () => { const { replaceBuiltin, customCss } = await adapter.readOldChoices(); return { replaceBuiltin, customCss }; };
    assert.deepEqual(await pick(), { replaceBuiltin: false, customCss: "p{color:blue}" });
    await adapter.saveSettings({ ...memory, pageSize: "A3" });
    assert.deepEqual(await pick(), { replaceBuiltin: false, customCss: "p{color:blue}" });
    const stored = JSON.parse(new TextDecoder().decode(disk.get(".obsidian/plugins/orbit/data.json")!)).exportPdf;
    assert.deepEqual([stored.pageSize, stored.customCss, "replaceBuiltin" in stored], ["A3", "p{color:blue}", false]);
  });

  it("notifies once for a damaged data.json, keeps one hash-named copy across repeated clicks, and repairs on next save", async () => {
    state.notices.length = 0;
    state.language = "en";
    const broken = "{ not valid json";
    const { plugin, disk } = createFakePlugin({
      files: { ".obsidian/plugins/orbit/data.json": broken },
    });
    const adapter = adapterMod.createObsidianExportAdapter(plugin);

    const first = await adapter.loadSettings();
    assert.equal(first.state, "unreadable");
    assert.equal(state.notices.length, 1);
    assert.equal(state.notices[0]!.timeout, 0);
    assert.match(state.notices[0]!.message, /cannot be read/);
    assert.match(state.notices[0]!.message, /data.unreadable-[0-9a-f]{12}.json/);

    const backupsAfterLoad = Array.from(disk.keys()).filter(k => k.includes("data.unreadable-"));
    assert.equal(backupsAfterLoad.length, 1);
    assert.equal(new TextDecoder().decode(disk.get(backupsAfterLoad[0]!)!), broken);

    const second = await adapter.loadSettings();
    assert.equal(second.state, "unreadable");
    assert.equal(state.notices.length, 1);
    assert.equal(Array.from(disk.keys()).filter(k => k.includes("data.unreadable-")).length, 1);

    const outcome = await adapter.saveSettings({ ...memory, landscape: true });
    assert.equal(outcome, "ok");
    assert.equal(Array.from(disk.keys()).filter(k => k.includes("data.unreadable-")).length, 1);
    const repaired = JSON.parse(new TextDecoder().decode(disk.get(".obsidian/plugins/orbit/data.json")!));
    assert.equal(repaired.exportPdf.landscape, true);

    const outcome2 = await adapter.saveSettings({ ...memory, landscape: false });
    assert.equal(outcome2, "ok");
    assert.equal(Array.from(disk.keys()).filter(k => k.includes("data.unreadable-")).length, 1);
  });

  it("refuses to overwrite a damaged data.json when no backup copy can be kept", async () => {
    state.notices.length = 0;
    state.language = "en";
    const broken = "{ broken again";
    const { plugin, disk } = createFakePlugin({
      files: { ".obsidian/plugins/orbit/data.json": broken },
      failBackupWrite: true,
    });
    const adapter = adapterMod.createObsidianExportAdapter(plugin);

    const loaded = await adapter.loadSettings();
    assert.equal(loaded.state, "unreadable");
    assert.equal(state.notices.length, 1);
    assert.match(state.notices[0]!.message, /could not be copied/);

    await assert.rejects(
      () => adapter.saveSettings({ ...memory, pageSize: "A3" }),
      /no copy of it could be kept/,
    );
    assert.equal(new TextDecoder().decode(disk.get(".obsidian/plugins/orbit/data.json")!), broken);
  });

  it("restores MarkdownView.prototype.printToPdf to the exact original function when unpatched", () => {
    const { plugin } = createFakePlugin();
    const adapter = adapterMod.createObsidianExportAdapter(plugin);
    const orig = state.MarkdownView.prototype.printToPdf;
    assert.equal(orig, state.origPrintToPdf);

    const handled: string[] = [];
    const restore = adapter.patchBuiltinExport(note => {
      handled.push(note.path);
      return true;
    });
    assert.notEqual(state.MarkdownView.prototype.printToPdf, orig);

    const view = new state.MarkdownView(new state.TFile("Notes/One.md"));
    state.MarkdownView.prototype.printToPdf!.call(view);
    assert.deepEqual(handled, ["Notes/One.md"]);

    restore();
    assert.equal(state.MarkdownView.prototype.printToPdf, orig);
  });

  it("turns an Obsidian TFile passed to exportFile into an ExportNoteRef", async () => {
    const { plugin, noteMap } = createFakePlugin({ vaultNotes: ["Notes/One.md", "Notes/pic.png"] });
    const adapter = adapterMod.createObsidianExportAdapter(plugin);
    const mdFile = noteMap.get("Notes/One.md")!;
    const pngFile = noteMap.get("Notes/pic.png")!;

    assert.deepEqual(adapter.resolveNote?.(mdFile), {
      kind: "note",
      path: "Notes/One.md",
      basename: "One",
      extension: "md",
    });
    assert.equal(adapter.resolveNote?.(pngFile), null);

    const written = new Map<string, Uint8Array>();
    const mod = new ExportPdfModule({
      ...adapter,
      availability: () => ({ available: true }),
      desktop: async () => ({
        zlib: { inflate: b => b, deflate: b => b },
        openPrintWindow: async () => { throw new Error("unused"); },
        pickSavePath: async () => null,
        pickFolder: async () => null,
        openPath() {},
        writeFile: async (p, bytes) => { written.set(p, bytes); },
        listDirNames: async () => [],
        isAbsolutePath: () => true,
        normalizePath: p => p,
        joinPath: (...parts) => parts.join("/"),
        dirnamePath: p => p,
      }),
    });
    mod.setDocumentFactory((files, title) => ({
      files,
      title,
      destroyed: false,
      ready: true,
      async build() {},
      async apply() {},
      async printToBytes() { return new TextEncoder().encode("%PDF-1.4\nTFILE:" + files.map(f => f.path).join(",")); },
      destroy() {},
    }) as never);

    const res = await mod.exportFile(mdFile as never, "/out/tfile.pdf");
    assert.equal(res.path, "/out/tfile.pdf");
    assert.equal(new TextDecoder().decode(written.get("/out/tfile.pdf")!), "%PDF-1.4\nTFILE:Notes/One.md");
  });
});

process.on("beforeExit", () => {
  hooks.deregister();
  delete (globalThis as Record<string, unknown>).__orbitMockObsidian;
});
