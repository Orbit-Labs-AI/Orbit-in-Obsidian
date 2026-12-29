import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import type { App, MarkdownFileInfo, TFile } from "obsidian";
import type { FileChange } from "../../../src/kernel/index.ts";
import { domHost } from "../../ui/dom-host.ts";

test("core-51: focused editor beforeinput produces typed origin while unfocused editor produces other", { tags: ["events.changed-paths"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const { window: win, document: doc } = env.dom;
  const savedGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
    Node: globalThis.Node,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
  };
  Object.assign(globalThis, {
    window: win,
    document: doc,
    MutationObserver: win.MutationObserver,
    Node: win.Node,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    getComputedStyle: win.getComputedStyle.bind(win),
  });
  t.after(() => { Object.assign(globalThis, savedGlobals); });

  const stubSource = `
    import { StateField } from "@codemirror/state";
    export const editorInfoField = StateField.define({ create: () => null, update: v => v });
    export class MarkdownView { constructor(file, containerEl, data) { this.file = file; this.containerEl = containerEl; this.data = data; } }
    export const apiVersion = "1.16.2";
    export class Notice {}
    export class TFile {}
    export class TFolder {}
    export const Platform = { isMobile: false, isDesktop: true, isMacOS: true, isWin: false, isIosApp: false, isAndroidApp: false };
    export const resolveSubpath = () => null;
    export const parseYaml = () => ({});
    export const getFrontMatterInfo = () => ({ exists: false });
  `;
  const stubUrl = new URL("./__stub-obsidian-core51.mjs", import.meta.url).href;
  const hooks = registerHooks({
    resolve: (specifier, context, next) => specifier === "obsidian" ? { url: stubUrl, shortCircuit: true } : next(specifier, context),
    load: (url, context, next) => url === stubUrl ? { format: "module", shortCircuit: true, source: stubSource } : next(url, context),
  });
  t.after(() => hooks.deregister());

  const obs = await import("obsidian");
  const { createHostServices } = await import("../../../src/platform/services/obsidian.ts");

  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  let diskText = "start";
  const file = { path: "actual.md", stat: { size: 5, mtime: 10, ctime: 1 } } as unknown as TFile;
  const app = {
    isMobile: false,
    vault: {
      configDir: ".obsidian",
      adapter: {},
      getAllLoadedFiles: () => [file],
      read: async () => diskText,
      on(name: string, fn: (...args: unknown[]) => void) {
        const list = listeners.get(name) ?? [];
        list.push(fn);
        listeners.set(name, list);
        return { name, fn };
      },
      offref(ref: { name: string; fn: (...args: unknown[]) => void }) {
        const list = listeners.get(ref.name);
        if (list) listeners.set(ref.name, list.filter(fn => fn !== ref.fn));
      },
    },
    workspace: {
      onLayoutReady(ready: () => void) { ready(); },
      on() { return {}; },
      offref() {},
    },
    metadataCache: {
      resolvedLinks: {},
      unresolvedLinks: {},
      getFileCache: () => null,
      on() { return {}; },
      offref() {},
    },
    fileManager: {},
  } as unknown as App;

  const extensions: Extension[] = [];
  const services = await createHostServices({
    app,
    language: () => "en",
    signal: t.signal,
    versions: () => undefined,
    watchEditors: () => () => {},
    registerEditorExtension: ext => { extensions.push(ext); },
  });
  t.after(() => services.dispose());

  const origins: string[] = [];
  const origEmit = services.bridge.emit;
  services.bridge.emit = (sig, detail) => {
    if (sig.id === "host.filesChanged") {
      for (const item of (detail as FileChange).files) if (item.path === "actual.md") origins.push(item.origin.is);
    }
    return origEmit(sig, detail);
  };

  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const mdView = new (obs.MarkdownView as unknown as new (f: TFile, c: HTMLElement, d: string) => unknown)(file, container, "start");
  const infoExt = obs.editorInfoField.init(() => mdView as MarkdownFileInfo);
  const cm = new EditorView({
    state: EditorState.create({ doc: "start", extensions: [infoExt, ...extensions] }),
    parent: container,
  });
  t.after(() => cm.destroy());

  const fireTrustedBeforeInput = (text: string) => {
    const ev = new win.Event("beforeinput", { bubbles: true, cancelable: true }) as InputEvent;
    Object.defineProperty(ev, "isTrusted", { value: true });
    Object.defineProperty(ev, "inputType", { value: "insertText" });
    Object.defineProperty(ev, "data", { value: text });
    Object.defineProperty(ev, "timeStamp", { value: win.performance.now() });
    cm.contentDOM.dispatchEvent(ev);
  };

  Object.defineProperty(cm, "hasFocus", { value: true, configurable: true });
  fireTrustedBeforeInput("human");
  cm.dispatch({ changes: { from: 0, insert: "human" }, userEvent: "input.type" });
  diskText = cm.state.doc.toString();
  for (const fn of listeners.get("modify") ?? []) fn(file);
  await new Promise(r => setTimeout(r, 10));
  services.files.flush();
  assert.deepEqual(origins, ["typed"]);

  origins.length = 0;
  Object.defineProperty(cm, "hasFocus", { value: false, configurable: true });
  fireTrustedBeforeInput("blocked");
  cm.dispatch({ changes: { from: 0, insert: "blocked" }, userEvent: "input.type" });
  diskText = cm.state.doc.toString();
  for (const fn of listeners.get("modify") ?? []) fn(file);
  await new Promise(r => setTimeout(r, 10));
  services.files.flush();
  assert.deepEqual(origins, ["other"]);

  const raceSource = await readFile(new URL("./device-races.mjs", import.meta.url), "utf8");
  assert.match(raceSource, /await closeFirstStart\(host\)/);
});
