import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { getEventListeners } from "node:events";
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";

interface StubButton {
  text: string;
  disabled: boolean;
  handler?: (event: { isTrusted: boolean }) => Promise<void>;
  setButtonText(text: string): StubButton;
  setDisabled(value: boolean): StubButton;
  onClick(handler: (event: { isTrusted: boolean }) => Promise<void>): StubButton;
}

interface StubNotice {
  text: string;
  hidden: boolean;
  hide(): void;
}

interface StubState {
  notices: StubNotice[];
  buttons: StubButton[];
}

const stub = { notices: [], buttons: [] } as StubState;
Object.assign(globalThis, { __orbitRollbackStub: stub });

const obsidianStub = `
const state = globalThis.__orbitRollbackStub;
export class Component {
  _loaded = false; _events = []; _children = [];
  load() {
    if (this._loaded) return;
    this._loaded = true;
    const waiting = [];
    const own = this.onload();
    if (own) waiting.push(own);
    for (const child of this._children.slice()) { const result = child.load(); if (result) waiting.push(result); }
    if (waiting.length > 0) return Promise.all(waiting).then();
  }
  unload() {
    if (!this._loaded) return;
    this._loaded = false;
    for (const child of this._children.splice(0)) child.unload();
    for (const stop of this._events.splice(0).reverse()) stop();
    this.onunload();
  }
  onload() {}
  onunload() {}
  register(stop) { this._events.push(stop); }
  registerEvent() {}
  registerDomEvent(target, type, listener, options) { target.addEventListener(type, listener, options); this.register(() => target.removeEventListener(type, listener, options)); }
  registerScopeEvent() {}
  registerInterval() {}
  addChild(child) { this._children.push(child); if (this._loaded) child.load(); return child; }
  removeChild(child) { const at = this._children.indexOf(child); if (at >= 0) this._children.splice(at, 1); child.unload(); return child; }
}
export class Plugin extends Component {
  constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; }
  registerView() {}
  addSettingTab() {}
  addCommand(command) { return command; }
  removeCommand() {}
  addStatusBarItem() { return { dataset: {}, setAttribute() {}, setText() {} }; }
  addRibbonIcon() { return { detach() {} }; }
  registerMarkdownCodeBlockProcessor() {}
  registerMarkdownPostProcessor() {}
  registerEditorExtension() {}
  registerObsidianProtocolHandler() {}
  async loadData() { return null; }
  async saveData() {}
}
export class Notice {
  constructor(message, duration) {
    this.message = message;
    this.duration = duration;
    this.text = typeof message === "string" ? message : message.text ?? "";
    this.hidden = false;
    state.notices.push(this);
  }
  hide() { this.hidden = true; }
}
export class ButtonComponent {
  constructor(container) {
    this.container = container;
    this.text = "";
    this.disabled = false;
    this.handler = undefined;
    state.buttons.push(this);
  }
  setButtonText(text) { this.text = text; return this; }
  setDisabled(value) { this.disabled = value; return this; }
  onClick(handler) { this.handler = handler; return this; }
}
export class ItemView {}
export class FileView {}
export class MarkdownRenderChild {}
export class Scope {}
export class PopoverSuggest {}
export class EditorSuggest {}
export class FuzzySuggestModal {}
export class Modal {}
export class PluginSettingTab {}
export class TFile {}
export class TFolder {}
export class Keymap {}
export class MarkdownPreviewRenderer {}
export class MarkdownRenderer {}
export class MarkdownView {}
export class Vault {}
export const debounce = run => run;
export const setIcon = () => {};
export const setTooltip = () => {};
export const getFrontMatterInfo = () => ({ exists: false });
export const htmlToMarkdown = text => text;
export const loadPdfJs = async () => null;
export const parseFrontMatterAliases = frontmatter => frontmatter?.aliases ?? null;
export const parseLinktext = path => ({ path, subpath: "" });
export const parseYaml = () => ({});
export const prepareFuzzySearch = () => () => null;
export const prepareSimpleSearch = () => () => null;
export const requireApiVersion = () => true;
export const getIcon = () => null;
export const addIcon = () => {};
export const removeIcon = () => {};
export const editorLivePreviewField = {};
export const editorInfoField = {};
export const getLanguage = () => "en";
export const apiVersion = "1.16.2";
export const Platform = { isMobile: false, isDesktop: true };
export const normalizePath = path => path;
`;

const modulesStub = 'throw new Error("synthetic build startup failure");';
const hostStub = "export const obsidianHost = () => ({});";
registerHooks({
  resolve(name, context, next) {
    if (name === "obsidian") return { url: "stub:obsidian", shortCircuit: true };
    if (context.parentURL?.endsWith("/src/main.ts")) {
      if (name === "./modules/index.ts") return { url: "stub:no-modules", shortCircuit: true };
      if (name === "./ui/obsidian.ts") return { url: "stub:obsidian-host", shortCircuit: true };
    }
    return next(name, context);
  },
  load(url, context, next) {
    if (url === "stub:obsidian") return { format: "module", shortCircuit: true, source: obsidianStub };
    if (url === "stub:no-modules") return { format: "module", shortCircuit: true, source: modulesStub };
    if (url === "stub:obsidian-host") return { format: "module", shortCircuit: true, source: hostStub };
    return next(url, context);
  },
});

const style = () => ({ getPropertyValue: () => "", setProperty() {}, removeProperty() {} });
const documentStub = Object.assign(new EventTarget(), {
  hidden: false,
  body: { ownerDocument: null, style: style(), classList: { contains: () => false, add() {}, toggle() {}, remove() {} } },
  documentElement: { style: style() },
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: style(), setAttribute() {}, appendChild() {}, addEventListener() {}, removeEventListener() {} }),
  createDocumentFragment() {
    const fragment = {
      text: "",
      createDiv(options?: { text?: string; cls?: string }) {
        if (options?.text !== undefined) fragment.text = options.text;
        const node = { text: options?.text ?? "", cls: options?.cls ?? "" };
        return node;
      },
    };
    return fragment;
  },
});
const windowStub = Object.assign(new EventTarget(), { document: documentStub, setTimeout, clearTimeout });
Object.assign(globalThis, {
  window: windowStub, document: documentStub,
  requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate,
});

type BuildFile = "styles.css" | "manifest.json" | "main.js";

interface BuildSet {
  readonly contents: Readonly<Record<BuildFile, string>>;
  readonly receipt: {
    readonly version: string;
    readonly minAppVersion: string;
    readonly files: Readonly<Record<BuildFile, { readonly size: number; readonly sha256: string }>>;
  };
}

const large = "a".repeat(8_000_000);

function buildSet(version: string, marker: string): BuildSet {
  const contents: Record<BuildFile, string> = {
    "styles.css": `/* ${marker} */\n`,
    "manifest.json": JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" }),
    "main.js": `${marker}\n${large}`,
  };
  const files = Object.fromEntries(Object.entries(contents).map(([name, value]) => [name, {
    size: Buffer.byteLength(value), sha256: createHash("sha256").update(value).digest("hex"),
  }])) as BuildSet["receipt"]["files"];
  return { contents, receipt: { version, minAppVersion: "1.15.0", files } };
}

const good = buildSet("0.1.0-dev.24", "good");
const bad = buildSet("0.1.0-dev.25", "broken");

function fakeIndexedDB(t: TestContext) {
  const rows = new Map<string, unknown>();
  const request = (result: unknown) => {
    const one: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => one.onsuccess?.());
    return one;
  };
  const store = {
    getAll: (key: string) => request(rows.has(key) ? [structuredClone(rows.get(key))] : []),
    put: (value: unknown, key: string) => { rows.set(key, structuredClone(value)); },
    delete: (key: string) => { rows.delete(key); },
    transaction: { commit() {} },
    openKeyCursor(start: string) {
      const keys = [...rows.keys()].filter(key => key >= start).sort();
      const one: { result: unknown; onsuccess?: () => void } = { result: null };
      const step = () => {
        const key = keys.shift();
        one.result = key === undefined ? null : { key, continue: () => queueMicrotask(step) };
        one.onsuccess?.();
      };
      queueMicrotask(step);
      return one;
    },
  };
  const db = {
    close() {}, createObjectStore() {},
    transaction() {
      const tx: { oncomplete?: () => void; objectStore: () => typeof store } = { objectStore: () => store };
      setImmediate(() => tx.oncomplete?.());
      return tx;
    },
  };
  Object.assign(globalThis, { indexedDB: { open: () => request(db) }, IDBKeyRange: { lowerBound: (key: string) => key } });
  t.after(() => { Reflect.deleteProperty(globalThis, "indexedDB"); Reflect.deleteProperty(globalThis, "IDBKeyRange"); });
  return rows;
}

function diskAdapter(vault: string) {
  const full = (path: string) => join(vault, path);
  return {
    getBasePath: () => vault,
    async stat(path: string) {
      try {
        const info = await stat(full(path));
        return info.isFile()
          ? { type: "file" as const, size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs }
          : { type: "folder" as const, size: 0, mtime: info.mtimeMs, ctime: info.ctimeMs };
      } catch (error) {
        if ((error as { code?: string }).code === "ENOENT") return null;
        throw error;
      }
    },
    async read(path: string) { return readFile(full(path), "utf8"); },
    async readBinary(path: string) {
      const bytes = await readFile(full(path));
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    async write(path: string, text: string) { await mkdir(dirname(full(path)), { recursive: true }); await writeFile(full(path), text); },
    async rename(from: string, to: string) { await rename(full(from), full(to)); },
    async exists(path: string) { try { await stat(full(path)); return true; } catch { return false; } },
    async remove(path: string) { await rm(full(path), { force: true }); },
    async mkdir(path: string) { await mkdir(full(path), { recursive: true }); },
    async list(path: string) {
      const entries = await readdir(full(path), { withFileTypes: true });
      return {
        files: entries.filter(entry => entry.isFile()).map(entry => `${path}/${entry.name}`),
        folders: entries.filter(entry => entry.isDirectory()).map(entry => `${path}/${entry.name}`),
      };
    },
  };
}

interface Fixture {
  readonly vault: string;
  readonly storage: Map<string, unknown>;
  readonly reloads: string[];
  readonly controllers: AbortController[];
  readonly orbit: {
    ready?: Promise<void>;
    load(): Promise<void> | undefined;
    unload(): void;
    close(): Promise<void>;
  };
}

async function fixture(t: TestContext, tries: number): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "orbit-rollback-offer-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = join(root, "vault-orbit");
  const pluginDir = join(vault, ".obsidian", "plugins", "orbit");
  await mkdir(pluginDir, { recursive: true });
  for (const [name, value] of Object.entries(bad.contents)) await writeFile(join(pluginDir, name), value);

  const rows = fakeIndexedDB(t);
  const appId = "rollback-offer";
  rows.set(`system-build:${appId}/working`, structuredClone(good));

  const storage = new Map<string, unknown>([["orbit:attempt", { version: bad.receipt.version, tries, id: "seed" }]]);
  const reloads: string[] = [];
  const app = {
    isMobile: false,
    appId,
    vault: {
      configDir: ".obsidian", adapter: diskAdapter(vault), getName: () => "vault",
      on: () => () => {}, offref() {}, getFiles: () => [], getAllLoadedFiles: () => [],
    },
    workspace: {
      getLeavesOfType: () => [], requestSaveLayout: () => ({ run: async () => {} }),
      on: () => () => {}, offref() {}, onLayoutReady: (ready: () => void) => ready(),
      iterateAllLeaves() {}, leftRibbon: { removeRibbonAction() {} },
      getActiveFile: () => null, getActiveViewOfType: () => null, getMostRecentLeaf: () => null,
      containerEl: { ownerDocument: { defaultView: windowStub } },
    },
    metadataCache: { resolvedLinks: {}, unresolvedLinks: {}, getFirstLinkpathDest: () => null, on() {}, offref() {} },
    commands: { commands: {}, executeCommandById: (id: string) => { reloads.push(id); return true; } },
    internalPlugins: { plugins: { sync: { enabled: false } } },
    viewRegistry: { viewByType: {} }, hotkeyManager: { customKeys: {}, defaultKeys: {} },
    plugins: { manifests: {}, plugins: {}, enabledPlugins: new Set(["orbit"]), async loadPlugin() {} },
    loadLocalStorage: (key: string) => storage.has(key) ? structuredClone(storage.get(key)) : null,
    saveLocalStorage: (key: string, value: unknown) => { if (value === null || value === undefined) storage.delete(key); else storage.set(key, structuredClone(value)); },
  };

  const controllers: AbortController[] = [];
  const NativeController = globalThis.AbortController;
  class TrackedController extends NativeController {
    constructor() { super(); controllers.push(this); }
  }
  Object.defineProperty(globalThis, "AbortController", { configurable: true, writable: true, value: TrackedController });
  t.after(() => { Object.defineProperty(globalThis, "AbortController", { configurable: true, writable: true, value: NativeController }); });

  const manifest = { id: "orbit", name: "Orbit in Obsidian", version: bad.receipt.version, minAppVersion: "1.15.0", dir: ".obsidian/plugins/orbit" };
  const { default: OrbitPlugin } = await import("../../../../src/main.ts");
  const orbit = new (OrbitPlugin as unknown as new (app: unknown, manifest: unknown) => Fixture["orbit"])(app, manifest);
  return { vault, storage, reloads, controllers, orbit };
}

async function settle(check: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${label}: notices=${JSON.stringify(stub.notices.map(notice => notice.text))} buttons=${JSON.stringify(stub.buttons.map(button => button.text))}`);
    await new Promise(done => setTimeout(done, 10));
  }
}

function offerButton() {
  return stub.buttons.find(button => button.text === "Restore the last working build");
}

function offerNotice() {
  return stub.notices.find(notice => notice.text.includes("Orbit failed to start twice."));
}

async function start(orbit: Fixture["orbit"]) {
  await orbit.load();
  await orbit.ready;
}

test("a failed build larger than the old limit still offers the last working build after two failed starts and unload clears it", { tags: ["system.build-rollback"] }, async t => {
  stub.notices.length = 0;
  stub.buttons.length = 0;
  const current = await fixture(t, 1);
  await start(current.orbit);
  await settle(() => offerButton() !== undefined, "the rollback offer is shown");
  const button = offerButton()!;
  const notice = offerNotice();
  assert.ok(notice, "the offer notice names the two failed starts");
  assert.equal(notice.hidden, false);
  assert.equal(stub.notices.some(item => item.text.includes("Could not save or restore this build")), false);
  assert.match(await readFile(join(current.vault, ".obsidian", "plugins", "orbit", "manifest.json"), "utf8"), /dev\.25/, "nothing is restored without a press");

  current.orbit.unload();
  await current.orbit.close();
  assert.equal(notice.hidden, true, "unload hides the offer notice");
  for (const controller of current.controllers) assert.equal(getEventListeners(controller.signal, "abort").length, 0, "unload leaves no abort listener");
  assert.equal(getEventListeners(windowStub, "pagehide").length, 0, "unload removes the pagehide listener");
  await button.handler!({ isTrusted: true });
  assert.match(await readFile(join(current.vault, ".obsidian", "plugins", "orbit", "manifest.json"), "utf8"), /dev\.25/, "a press after unload restores nothing");
});

test("pressing the offered button after two failed starts restores every archived program file", { tags: ["system.build-rollback"] }, async t => {
  stub.notices.length = 0;
  stub.buttons.length = 0;
  const current = await fixture(t, 2);
  await start(current.orbit);
  await settle(() => offerButton() !== undefined, "the rollback offer is shown");
  await new Promise(done => setImmediate(done));
  const button = offerButton()!, notice = offerNotice()!;
  await button.handler!({ isTrusted: true });
  const pluginDir = join(current.vault, ".obsidian", "plugins", "orbit");
  const restored: Record<string, string> = {};
  for (const name of Object.keys(good.contents)) restored[name] = await readFile(join(pluginDir, name), "utf8");
  assert.deepEqual(restored, good.contents);
  assert.equal(notice.hidden, true);
  assert.deepEqual(current.reloads, ["app:reload"]);
  assert.equal(current.storage.get("orbit:attempt"), undefined);
  assert.equal(current.storage.get("orbit:rollback"), "restored");
  current.orbit.unload();
  await current.orbit.close();
  for (const controller of current.controllers) assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  for (const item of stub.notices) assert.equal(item.hidden, true);
});

test("startup removes a stale staged file even when no restore journal exists", { tags: ["system.build-rollback"] }, async t => {
  stub.notices.length = 0;
  stub.buttons.length = 0;
  const current = await fixture(t, 1);
  const pluginDir = join(current.vault, ".obsidian", "plugins", "orbit");
  const staged = join(pluginDir, ".orbit-main.js.part");
  await writeFile(staged, "stale");
  await start(current.orbit);
  const deadline = Date.now() + 5_000;
  let gone = false;
  while (!gone && Date.now() < deadline) {
    gone = await readFile(staged).then(() => false, () => true);
    if (!gone) await new Promise(done => setTimeout(done, 10));
  }
  assert.equal(gone, true, "the orphaned staged file is removed on startup");
  assert.equal(stub.notices.some(item => item.text.includes("Could not save or restore this build")), false);
  current.orbit.unload();
  await current.orbit.close();
});

test("a linked staged file is refused and left alone on desktop", { tags: ["system.build-rollback"] }, async t => {
  stub.notices.length = 0;
  stub.buttons.length = 0;
  const current = await fixture(t, 1);
  const pluginDir = join(current.vault, ".obsidian", "plugins", "orbit");
  const external = join(current.vault, "outside.css");
  await writeFile(external, "outside");
  const staged = join(pluginDir, ".orbit-main.js.part");
  await link(external, staged);
  await start(current.orbit);
  await settle(() => stub.notices.some(item => item.text.includes("Could not save or restore this build")), "the linked staged file is refused");
  assert.equal(await readFile(staged, "utf8"), "outside");
  assert.equal(await readFile(external, "utf8"), "outside");
  current.orbit.unload();
  await current.orbit.close();
});
