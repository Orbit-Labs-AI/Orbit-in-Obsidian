import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { installObsidianStub } from "../../ui/rich-field/obsidian-stub.ts";

installObsidianStub();

const capturedHandlers: Array<Record<string, (event: unknown, view: unknown) => unknown>> = [];
const capturedKeymaps: Array<Array<{ key?: string; run?: (view: unknown) => unknown }>> = [];

const CM_VIEW_STUB = `
export const keymap = {
  of(bindings) {
    globalThis.__orbitEditorReconcileKeymaps.push(bindings);
    return [];
  },
};
export function placeholder() { return []; }
export const Decoration = { mark() { return { range() { return {}; } }; }, set() { return {}; }, none: {} };
export class EditorView {
  static lineWrapping = [];
  static contentAttributes = { of() { return []; } };
  static domEventHandlers(handlers) {
    globalThis.__orbitEditorReconcileHandlers.push(handlers);
    return [];
  }
  static updateListener = { of() { return []; } };
  state;
  destroyed = false;
  hasFocus = false;
  composing = false;
  contentDOM = { setAttribute() {} };
  dom = { isConnected: true };
  constructor(config) { this.state = config.state; }
  dispatch(...specs) {
    const tr = this.state.update(...specs);
    this.state = tr.state;
  }
  focus() { this.hasFocus = true; }
  setTabFocusMode() {}
  destroy() { this.destroyed = true; }
}
`;

const CM_AUTOCOMPLETE_STUB = `
export const completionKeymap = [];
export function autocompletion() { return []; }
`;

(globalThis as Record<string, unknown>).__orbitEditorReconcileHandlers = capturedHandlers;
(globalThis as Record<string, unknown>).__orbitEditorReconcileKeymaps = capturedKeymaps;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@codemirror/view" && (context.parentURL?.endsWith("/plain.ts") || context.parentURL?.endsWith("/native.ts"))) return { url: "orbit-test://editor-reconcile-cm-view", shortCircuit: true };
    if (specifier === "@codemirror/autocomplete") return { url: "orbit-test://editor-reconcile-cm-ac", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "orbit-test://editor-reconcile-cm-view") return { format: "module", source: CM_VIEW_STUB, shortCircuit: true };
    if (url === "orbit-test://editor-reconcile-cm-ac") return { format: "module", source: CM_AUTOCOMPLETE_STUB, shortCircuit: true };
    return nextLoad(url, context);
  },
});

const { nativeCore, indents } = await import("../../../src/ui/rich-field/native.ts");
const { plainCore } = await import("../../../src/ui/rich-field/plain.ts");

test("nativeCore binds clipboardManager.getSourceFile to the note and plainCore pastes images as embeds and web HTML as Markdown", { tags: ["editor.paste-in-field"] }, async () => {
  const noteFile = { path: "Notes/Plan.md" };
  let createdPath = "";
  const doc = {
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    defaultView: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      localStorage: { getItem: () => "en" },
      document: { documentElement: { lang: "en" } },
    },
    createElement: () => ({ textContent: "", childNodes: [], replaceChildren() {} }),
  };
  const makeEl = () => ({
    isConnected: true,
    ownerDocument: doc,
    dataset: {} as Record<string, string>,
    contains: () => false,
    addEventListener() {},
    createDiv() { return makeEl(); },
    empty() {},
    remove() {},
    toggleClass() {},
    replaceChildren() {},
  });
  const fakeApp = {
    vault: {
      getFileByPath: (p: string) => (p === "Notes/Plan.md" ? noteFile : null),
      getMarkdownFiles: () => [],
      createBinary: async (p: string) => { createdPath = p; return { path: p }; },
    },
    fileManager: {
      getAvailablePathForAttachment: async (name: string, src: string) => `${src.replace(/\/[^/]+$/, "")}/${name}`,
      generateMarkdownLink: (f: { path: string }) => `[[${f.path}]]`,
    },
    scope: { register: () => ({}), unregister() {}, keys: [] },
    keymap: { pushScope() {}, popScope() {} },
    workspace: {
      activeEditor: null,
      containerEl: { ownerDocument: doc },
      iterateAllLeaves() {},
      on: () => ({}),
      offref() {},
    },
  };

  let installedClipboard: { getSourceFile?: () => unknown } | undefined;
  class FakeEditor {
    sourceMode = false;
    parseFrontmatter = false;
    editor = {};
    clipboardManager = { getSourceFile: () => null };
    cm = { state: { doc: { toString: () => "" } }, contentDOM: {}, hasFocus: false, setTabFocusMode() {} };
    constructor() { installedClipboard = this.clipboardManager; }
    load() {}
    unload() {}
    destroy() {}
    set() {}
    buildLocalExtensions() { return []; }
    onUpdate() {}
    showSearch() {}
    focus() {}
  }

  const native = nativeCore(
    fakeApp as never,
    makeEl() as never,
    {
      parent: makeEl() as never,
      shape: "short",
      text: "",
      hint: [],
      enterSends: false,
      sends: false,
      note: () => "Notes/Plan.md",
      onChange() {},
      onSubmit: () => false,
      onEscape: () => false,
    },
    FakeEditor as never,
  );
  assert.equal(installedClipboard?.getSourceFile?.(), noteFile);
  native.close();

  capturedHandlers.length = 0;
  const plain = plainCore(
    fakeApp as never,
    makeEl() as never,
    {
      parent: makeEl() as never,
      shape: "short",
      text: "",
      hint: [],
      enterSends: false,
      sends: false,
      note: () => "Notes/Plan.md",
      onChange() {},
      onSubmit: () => false,
      onEscape: () => false,
    },
    [],
  );
  const pasteHandler = capturedHandlers.find(h => typeof h.paste === "function");
  assert.ok(pasteHandler);
  assert.equal(pasteHandler.paste!({ clipboardData: { files: [], getData: (t: string) => t === "text/html" ? "<b>hello</b>" : "" } }, plain.view), true);
  assert.equal(plain.text, "<b>hello</b>");

  const imgFile = { name: "pic.png", arrayBuffer: async () => new Uint8Array([1, 2]).buffer };
  assert.equal(pasteHandler.drop!({ dataTransfer: { files: [imgFile], getData: () => "" } }, plain.view), true);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(createdPath, "Notes/pic.png");
  assert.ok(plain.text.includes("![[Notes/pic.png]]"));
  plain.close();
});

test("indents keeps Tab inside lists and releases Tab outside lists, while Mod-Enter and Escape respect composing", { tags: ["editor.submit-keys"] }, () => {
  const listView = { state: EditorState.create({ doc: "- item", selection: { anchor: 6 } }) };
  const proseView = { state: EditorState.create({ doc: "plain text", selection: { anchor: 5 } }) };
  assert.equal(indents(listView as never, false), true);
  assert.equal(indents(proseView as never, false), false);

  capturedKeymaps.length = 0;
  let submitted = 0;
  let escaped = 0;
  const doc = {
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    defaultView: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      localStorage: { getItem: () => "en" },
      document: { documentElement: { lang: "en" } },
    },
    createElement: () => ({ textContent: "", childNodes: [], replaceChildren() {} }),
  };
  const makeEl = () => ({
    isConnected: true,
    ownerDocument: doc,
    dataset: {} as Record<string, string>,
    contains: () => false,
    addEventListener() {},
    createDiv() { return makeEl(); },
    empty() {},
    remove() {},
    toggleClass() {},
    replaceChildren() {},
  });
  const fakeApp = {
    vault: { getFileByPath: () => null, getMarkdownFiles: () => [] },
    scope: { register: () => ({}), unregister() {}, keys: [] },
    keymap: { pushScope() {}, popScope() {} },
    workspace: { containerEl: { ownerDocument: doc } },
  };
  const plain = plainCore(
    fakeApp as never,
    makeEl() as never,
    {
      parent: makeEl() as never,
      shape: "short",
      text: "hello",
      hint: [],
      enterSends: false,
      sends: true,
      note: () => "",
      onChange() {},
      onSubmit: () => { submitted++; return true; },
      onEscape: () => { escaped++; return true; },
    },
    [],
  );
  const allBindings = capturedKeymaps.flat();
  const modEnter = allBindings.find(b => b.key === "Mod-Enter");
  const esc = allBindings.findLast(b => b.key === "Escape");
  assert.ok(modEnter?.run && esc?.run);

  const view = plain.view as unknown as { composing: boolean };
  view.composing = true;
  assert.equal(modEnter.run(plain.view), false);
  assert.equal(esc.run(plain.view), false);
  assert.equal(submitted, 0);
  assert.equal(escaped, 0);

  view.composing = false;
  assert.equal(modEnter.run(plain.view), true);
  assert.equal(esc.run(plain.view), true);
  assert.equal(submitted, 1);
  assert.equal(escaped, 1);
  plain.close();

  capturedKeymaps.length = 0;
  capturedHandlers.length = 0;
  let nativeSubmitted = 0;
  let nativeEscaped = 0;
  let nativeInst: { buildLocalExtensions(): unknown[] } | undefined;
  class FakeNativeBase {
    sourceMode = false;
    parseFrontmatter = false;
    editor = {};
    clipboardManager = { getSourceFile: () => null };
    cm = { state: EditorState.create({ doc: "body" }), contentDOM: {}, hasFocus: false, composing: false, dispatch() {}, focus() {}, setTabFocusMode() {} };
    editorEl = makeEl();
    app: unknown;
    containerEl: unknown;
    constructor(app: unknown, containerEl: unknown) { this.app = app; this.containerEl = containerEl; nativeInst = this; }
    load() {}
    unload() {}
    destroy() {}
    set() {}
    buildLocalExtensions() { return []; }
    onUpdate() {}
    showSearch() {}
    focus() {}
  }
  const nativeApp = {
    ...fakeApp,
    workspace: { activeEditor: null, containerEl: { ownerDocument: doc }, iterateAllLeaves() {}, on: () => ({}), offref() {} },
  };
  const native = nativeCore(
    nativeApp as never,
    makeEl() as never,
    {
      parent: makeEl() as never,
      shape: "short",
      text: "body",
      hint: [],
      enterSends: false,
      sends: true,
      note: () => "",
      onChange() {},
      onSubmit: () => { nativeSubmitted++; return true; },
      onEscape: () => { nativeEscaped++; return true; },
    },
    FakeNativeBase as never,
  );
  nativeInst!.buildLocalExtensions();
  const nativeBindings = capturedKeymaps.flat();
  const nativeModEnter = nativeBindings.find(b => b.key === "Mod-Enter");
  const nativeEsc = nativeBindings.findLast(b => b.key === "Escape");
  const nativeKeydown = capturedHandlers.find(h => typeof h.keydown === "function")?.keydown;
  assert.ok(nativeModEnter?.run && nativeEsc?.run && nativeKeydown);
  const nv = { composing: true };
  assert.equal(nativeKeydown({ isComposing: true, key: "Enter", keyCode: 229 }, nv), true);
  assert.equal(nativeKeydown({ isComposing: false, key: "Enter", keyCode: 13 }, { composing: false }), false);
  assert.equal(nativeModEnter.run(nv), false);
  assert.equal(nativeEsc.run(nv), false);
  nv.composing = false;
  assert.equal(nativeModEnter.run(nv), true);
  assert.equal(nativeEsc.run(nv), true);
  assert.deepEqual([nativeSubmitted, nativeEscaped], [1, 1]);
  native.close();
});
