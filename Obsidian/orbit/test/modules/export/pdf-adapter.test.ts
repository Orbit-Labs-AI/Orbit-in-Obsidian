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
  Platform: { isMobile: boolean; isMacOS: boolean; canExportPdf?: boolean | undefined };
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
export const Platform = { isMobile: false, isMacOS: true, canExportPdf: false };
state.Platform = Platform;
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
export function getFrontMatterInfo() { return { exists: false, frontmatter: "" }; }
export function getLanguage() { return "en"; }
export async function loadPdfJs() { return {}; }
export function parseLinktext(text) { return { path: text, subpath: "" }; }
export function parseYaml() { return null; }
export function requireApiVersion() { return true; }
export function setIcon() {}
export async function loadMathJax() {}
export async function finishRenderMath() {}
export function renderMath() { return {}; }
`;

const state: MockObsidianControl = {
  language: "en",
  notices: [],
  origPrintCalls: 0,
  origPrintToPdf: () => "builtin",
  TFile: class { path: string; basename: string; extension: string; constructor(p: string) { this.path = p; this.basename = p; this.extension = "md"; } },
  TFolder: class { path: string; name: string; children: unknown[] = []; constructor(p: string) { this.path = p; this.name = p; } isRoot() { return true; } },
  MarkdownView: class { file: unknown; constructor(f?: unknown) { this.file = f; } } as unknown as MockObsidianControl["MarkdownView"],
  Platform: { isMobile: false, isMacOS: true, canExportPdf: false },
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

const { createObsidianWordAdapter } = await import("../../../src/platform/word-adapter.ts");
const adapterMod = await import("../../../src/platform/export-adapter.ts");
const readAdapter = (plugin: Plugin, locale: () => string) =>
  adapterMod.createObsidianExportAdapter(plugin, locale, path => assert.fail("Unexpected vault export: " + path));
const { ExportPdfModule } = await import("../../../src/modules/export/pdf/module.ts");

function createFakePlugin(opts: {
  pdfExportSettings?: Record<string, unknown> | undefined;
  files?: Record<string, string>;
  vaultNotes?: string[];
  plugins?: Record<string, { settings?: { language?: string } }>;
  failBackupWrite?: boolean;
  failDataWrite?: boolean;
  readErrors?: Record<string, (Error | null)[]>;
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
    async list(dir: string) {
      const prefix = dir === "/" ? "" : dir + "/";
      return { files: [...disk.keys()].filter(key => key.startsWith(prefix)), folders: [] };
    },
    async exists(p: string): Promise<boolean> {
      return disk.has(p);
    },
    async read(p: string): Promise<string> {
      const queued = opts.readErrors?.[p];
      if (queued?.length) {
        const next = queued.shift();
        if (next) throw next;
      }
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
        createBinary: (name: string, data: ArrayBuffer) => vaultAdapter.writeBinary(name, data),
        getName: () => "TestVault",
        getConfig: (key: string) => key === "pdfExportSettings" ? opts.pdfExportSettings : undefined,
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

describe("createObsidianExportAdapter over a vault: old files, patch and notes", () => {
  for (const format of ["docx", "zip"] as const) {
    it(`checks the final ${format} path before a phone writes to the vault`, { tags: [format === "docx" ? "export.word" : "export.markdown"] }, async () => {
      const original = "Harbour." + format, next = "Harbour 2." + format;
      const { plugin, disk } = createFakePlugin({ files: { [original]: "kept" } });
      const checked: string[] = [];
      let allow = false;
      const check = (path: string) => {
        checked.push(path);
        if (!allow) throw new Error("protected");
      };
      const mobile = state.Platform.isMobile;
      try {
        state.Platform.isMobile = true;
        const bytes = new Uint8Array([42]);
        const word = createObsidianWordAdapter(plugin, check);
        const place = adapterMod.createObsidianExportAdapter(plugin, () => "en", check).markdownPlace!(async () => bytes);
        const save = () => format === "docx" ? word.saveWordToVault("Harbour", bytes) : place.write({
          name: "Harbour", texts: [], files: [], notes: [], stays: [], addresses: [], missing: [],
        }, "archive", "/", { signal: new AbortController().signal, onProgress() {} });
        await assert.rejects(save(), /protected/);
        assert.deepEqual(checked, [next]);
        assert.deepEqual([...disk.keys()], [original]);
        allow = true;
        await save();
        assert.deepEqual(checked, [next, next]);
        assert.deepEqual(disk.get(next), bytes);
        assert.equal(await plugin.app.vault.adapter.read(original), "kept");
      } finally {
        state.Platform.isMobile = mobile;
      }
    });
  }

  it("does not replace a case twin or create a Windows device name when the phone saves Word", { tags: ["export.word"] }, async () => {
    const { plugin } = createFakePlugin({ files: { "Exports/RÉSUMÉ.docx": "old", "Exports/_CON.docx": "old" } });
    const checked: string[] = [];
    const adapter = createObsidianWordAdapter(plugin, path => { checked.push(path); });
    const bytes = new Uint8Array([1, 2, 3]);
    assert.equal(await adapter.saveWordToVault("Résumé. ", bytes, "Exports"), "Exports/Résumé 2.docx");
    assert.equal(await adapter.saveWordToVault("CON.docx", bytes, "Exports"), "Exports/_CON 2.docx");
    assert.equal(await adapter.saveWordToVault("lpt9.report", bytes), "_lpt9.report.docx");
    assert.deepEqual(checked, ["Exports/Résumé 2.docx", "Exports/_CON 2.docx", "_lpt9.report.docx"]);
    assert.equal(await plugin.app.vault.adapter.read("Exports/_CON.docx"), "old");
    assert.deepEqual(new Uint8Array(await plugin.app.vault.adapter.readBinary("Exports/_CON 2.docx")), bytes);
  });

  it("keeps Personal's paper and theme background on the first export even without saved fields", { tags: ["export.pdf-paper"] }, async () => {
    const old = ".obsidian/plugins/orbit-pdf/";
    const first = async (files: Record<string, string>, pdfExportSettings?: Record<string, unknown>) => {
      const { plugin, writtenPaths } = createFakePlugin({ files, pdfExportSettings });
      const adapter = readAdapter(plugin, () => "en-US");
      const pdf = new ExportPdfModule(adapter, { read: () => null, write: async () => assert.fail("startup cannot write") }, () => "en");
      await pdf.load();
      assert.deepEqual(writtenPaths, []);
      return [pdf.settings.pageSize, pdf.settings.pageBackground, pdf.settings.margin];
    };
    assert.deepEqual(await first({ [old + "data.json"]: "{}" }), ["A4", true, "normal"]);
    assert.deepEqual(await first({ [old + "manifest.json"]: '{"id":"orbit-pdf"}' }), ["A4", true, "normal"]);
    assert.deepEqual(await first({ [old + "data.json"]: '{"pageSize":"B5","pageBackground":false,"margin":"wide"}' }), ["B5", false, "wide"]);
    const vault = { pageSize: "A5", margin: "2" };
    assert.deepEqual(await first({ [old + "manifest.json"]: '{"id":"orbit-pdf"}' }, vault), ["A5", true, "narrow"]);
    assert.deepEqual(await first({}, vault), ["Letter", false, "narrow"]);
  });

  it("reads what the old plugin and this plugin's own file say, the newer one first, and writes neither", { tags: ["export.pdf-replace"] }, async () => {
    const { plugin, writtenPaths } = createFakePlugin({
      files: { ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({ replaceBuiltin: false, pageSize: "Letter", customCss: "h1{color:red}" }), ".obsidian/plugins/orbit/data.json": JSON.stringify({ exportPdf: { pageSize: "A5" } }) },
    });
    assert.deepEqual(await readAdapter(plugin, () => state.language).readOldChoices(), { pageBackground: true, replaceBuiltin: false, pageSize: "A5", customCss: "h1{color:red}" });
    assert.deepEqual(writtenPaths, []);
  });

  it("does not let a damaged file hide a good one", async () => {
    const { error } = console;
    console.error = () => {};
    try {
      const badOwn = createFakePlugin({ files: { ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({ pageSize: "Letter", customCss: "p{color:red}", replaceBuiltin: false }), ".obsidian/plugins/orbit/data.json": "{ not valid" } });
      assert.deepEqual(await readAdapter(badOwn.plugin, () => state.language).readOldChoices(), { pageBackground: true, pageSize: "Letter", customCss: "p{color:red}", replaceBuiltin: false });
      const badLegacy = createFakePlugin({ files: { ".obsidian/plugins/orbit-pdf/data.json": "{ not valid", ".obsidian/plugins/orbit/data.json": JSON.stringify({ exportPdf: { pageSize: "A5" } }) } });
      assert.deepEqual(await readAdapter(badLegacy.plugin, () => state.language).readOldChoices(), { pageSize: "A5" });
      const nonObjectSection = createFakePlugin({ files: { ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({ pageSize: "Letter" }), ".obsidian/plugins/orbit/data.json": JSON.stringify({ exportPdf: "broken" }) } });
      assert.deepEqual(await readAdapter(nonObjectSection.plugin, () => state.language).readOldChoices(), { pageBackground: true, pageSize: "Letter" });
    } finally { console.error = error; }
  });

  it("does not let an invalid field in the newer file hide a valid field in orbit-pdf", async () => {
    const { plugin } = createFakePlugin({
      files: {
        ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({
          replaceBuiltin: false,
          customCss: "p{color:red}",
          pageSize: "Letter",
          scale: 85,
          margin: "narrow",
          landscape: false,
          unknownKey: 42,
        }),
        ".obsidian/plugins/orbit/data.json": JSON.stringify({
          exportPdf: {
            replaceBuiltin: "no",
            customCss: false,
            pageSize: "Huge",
            scale: "wide",
            margin: 99,
            landscape: true,
            extra: 1,
          },
        }),
      },
    });
    assert.deepEqual(await readAdapter(plugin, () => state.language).readOldChoices(), {
      pageBackground: true,
      replaceBuiltin: false,
      customCss: "p{color:red}",
      pageSize: "Letter",
      scale: 85,
      margin: "narrow",
      landscape: true,
    });
  });

  it("rejects a temporary read failure so a later read can recover, while treating ENOENT as missing", async () => {
    const busy = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    const { plugin } = createFakePlugin({
      files: {
        ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({ pageSize: "Letter", scale: 85 }),
        ".obsidian/plugins/orbit/data.json": JSON.stringify({ exportPdf: { pageSize: "A5" } }),
      },
      readErrors: { ".obsidian/plugins/orbit/data.json": [busy] },
    });
    const adapter = readAdapter(plugin, () => state.language);
    await assert.rejects(() => adapter.readOldChoices(), error => error === busy);
    assert.deepEqual(await adapter.readOldChoices(), { pageBackground: true, pageSize: "A5", scale: 85 });

    const vanished = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    const race = createFakePlugin({
      files: {
        ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({ pageSize: "Letter" }),
        ".obsidian/plugins/orbit/data.json": JSON.stringify({ exportPdf: { pageSize: "A5" } }),
      },
      readErrors: { ".obsidian/plugins/orbit/data.json": [vanished] },
    });
    assert.deepEqual(await readAdapter(race.plugin, () => state.language).readOldChoices(), { pageBackground: true, pageSize: "Letter" });
  });

  it("restores MarkdownView.prototype.printToPdf to the exact original function when unpatched", () => {
    const { plugin } = createFakePlugin();
    const adapter = readAdapter(plugin, () => state.language);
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
    const adapter = readAdapter(plugin, () => state.language);
    const mdFile = noteMap.get("Notes/One.md")!;
    const pngFile = noteMap.get("Notes/pic.png")!;

    assert.deepEqual([adapter.getNoteByPath(mdFile.path)?.basename, adapter.getNoteByPath(pngFile.path)], ["One", null]);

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
        folder: async () => { throw new Error("unused"); },
        dirnamePath: p => p,
      }),
    }, { read: () => null, write: async () => {} }, () => "en");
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

  it("reports mobile PDF available on Obsidian 1.16+ with Capacitor App.printToPdf, and names Obsidian 1.16 when absent", { tags: ["export.pdf-engine", "export.pdf-replace"] }, async () => {
    const { plugin } = createFakePlugin();
    const prevWin = globalThis.window;
    const prevMobile = state.Platform.isMobile;
    const prevCan = state.Platform.canExportPdf;
    try {
      state.Platform.isMobile = true;
      state.Platform.canExportPdf = false;
      (globalThis as Record<string, unknown>).window = {};
      const adapter = readAdapter(plugin, () => state.language);
      const missing = adapter.availability();
      assert.equal(missing.available, false);
      assert.match(missing.reason.zh, /1\.16/);
      assert.match(missing.reason.en, /1\.16/);
      assert.equal(await adapter.mobilePdf?.(), null);

      const calls: unknown[] = [];
      state.Platform.canExportPdf = true;
      (globalThis as Record<string, unknown>).window = {
        location: { href: "capacitor://localhost/index.html" },
        Capacitor: {
          getPlatform: () => "ios",
          isNativePlatform: () => true,
          PluginHeaders: [{ name: "App", methods: [{ name: "printToPdf", rtype: "promise" }] }],
          Plugins: { App: { printToPdf: async (req: unknown) => { calls.push(req); } } },
        },
      };
      const ready = adapter.availability();
      assert.deepEqual(ready, { available: true, mode: "mobile" });
      const mobile = await adapter.mobilePdf?.();
      assert.ok(mobile);
      await mobile.printToPdf({ title: "Note", pageSize: "A4", landscape: false, marginsType: 0, html: "<!doctype html><html></html>", baseUrl: "capacitor://localhost/" });
      assert.equal(calls.length, 1);
    } finally {
      state.Platform.isMobile = prevMobile;
      state.Platform.canExportPdf = prevCan;
      (globalThis as Record<string, unknown>).window = prevWin;
    }
  });
});

process.on("beforeExit", () => {
  hooks.deregister();
  delete (globalThis as Record<string, unknown>).__orbitMockObsidian;
});
