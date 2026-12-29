import { registerHooks } from "node:module";
import { StateField } from "@codemirror/state";

const STUB_KEY = Symbol.for("orbit.obsidianStubFields");
(globalThis as Record<symbol, unknown>)[STUB_KEY] = {
  editorInfoField: StateField.define<unknown>({ create: () => ({ file: null }), update: value => value }),
  editorLivePreviewField: StateField.define<boolean>({ create: () => true, update: value => value }),
};

let installed = false;

export const OBSIDIAN_STUB_SOURCE = `
export class Component {
  _loaded = false;
  _cleanups = [];
  _children = [];
  load() { this._loaded = true; }
  unload() {
    if (!this._loaded && !this._children.length && !this._cleanups.length) return;
    this._loaded = false;
    for (const child of [...this._children]) child.unload?.();
    this._children = [];
    this.onunload();
    for (const fn of this._cleanups.splice(0)) fn();
  }
  onunload() {}
  register(fn) { this._cleanups.push(fn); }
  registerDomEvent(el, type, fn, options) {
    el.addEventListener?.(type, fn, options);
    this._cleanups.push(() => el.removeEventListener?.(type, fn, options));
  }
  addChild(child) {
    this._children.push(child);
    child.load?.();
    return child;
  }
  removeChild(child) {
    const i = this._children.indexOf(child);
    if (i >= 0) this._children.splice(i, 1);
    child.unload?.();
    return child;
  }
}
export class Notice {
  static shown = [];
  static messages = [];
  message;
  timeout;
  constructor(message, timeout) {
    this.message = String(message);
    this.timeout = timeout;
    Notice.shown.push({ message: this.message, timeout });
    Notice.messages.push(this.message);
  }
}
export class PopoverSuggest {
  scope = new Scope();
  constructor(app) { this.app = app; }
  open() { this.app.keymap.pushScope(this.scope); }
  close() { this.app.keymap.popScope(this.scope); }
}
export class Scope {
  parent;
  keys = [];
  constructor(parent) { this.parent = parent ?? null; }
  register(modifiers, key, func) {
    const handler = { modifiers, key, func };
    this.keys.push(handler);
    return handler;
  }
  unregister(handler) {
    const at = this.keys.indexOf(handler);
    if (at >= 0) this.keys.splice(at, 1);
  }
}
export function parseFrontMatterAliases(frontmatter) { return frontmatter?.aliases ?? null; }
export class TFolder { children = []; }
export class TFile {
  vault;
  path;
  extension;
  basename;
  name;
  parent = null;
  stat = { ctime: 0, mtime: 0, size: 0 };
  constructor(vault, path) {
    this.vault = vault;
    this.path = path;
    const slash = path.lastIndexOf("/");
    this.name = slash >= 0 ? path.slice(slash + 1) : path;
    const dot = this.name.lastIndexOf(".");
    this.extension = dot >= 0 ? this.name.slice(dot + 1) : "";
    this.basename = dot >= 0 ? this.name.slice(0, dot) : this.name;
  }
}
const __fields = globalThis[Symbol.for("orbit.obsidianStubFields")];
export const editorInfoField = __fields.editorInfoField;
export const editorLivePreviewField = __fields.editorLivePreviewField;
export class MarkdownView {
  file = null;
  editor = null;
  containerEl = null;
  getMode() { return "source"; }
}
export class EditorSuggest {
  app;
  scope = new Scope();
  suggestEl = { nodeType: 1, ownerDocument: null, prepend() {} };
  suggestions = {
    values: [],
    selectedItem: 0,
    setSuggestions(values) {
      this.values = [...values];
      this.selectedItem = 0;
    },
    setSelectedItem(index) {
      this.selectedItem = index;
    },
  };
  constructor(app) { this.app = app; this.isOpen = false; }
  setInstructions() {}
  close() { this.isOpen = false; }
}
export class FuzzySuggestModal {
  app;
  isOpen = false;
  emptyStateText = "";
  placeholder = "";
  constructor(app) { this.app = app; }
  setPlaceholder(text) { this.placeholder = text; }
  open() {
    this.isOpen = true;
    this.onOpen();
  }
  onOpen() {}
  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.onClose();
  }
  onClose() {}
}
export function parseLinktext(linktext) {
  const hash = String(linktext).indexOf("#");
  if (hash < 0) return { path: String(linktext), subpath: "" };
  return { path: String(linktext).slice(0, hash), subpath: String(linktext).slice(hash) };
}
export const Platform = { isMacOS: process.platform === "darwin", isIosApp: false, isMobile: false, isPhone: false, isTablet: false };
export const Keymap = {
  isModifier(event, mod) {
    if (mod === "Mod") return Boolean(event.metaKey || event.ctrlKey);
    return false;
  },
  isModEvent(event) {
    return Boolean(event && (event.metaKey || event.ctrlKey));
  },
};
export class MarkdownRenderChild extends Component {
  containerEl;
  constructor(containerEl) {
    super();
    this.containerEl = containerEl;
  }
}
export const MarkdownRenderer = {
  async render() {},
};
export const MarkdownPreviewRenderer = {
  _processors: [],
  registerPostProcessor(fn) { this._processors.push(fn); },
  unregisterPostProcessor(fn) {
    const i = this._processors.indexOf(fn);
    if (i >= 0) this._processors.splice(i, 1);
  },
};
export function htmlToMarkdown(html) { return String(html); }
export function setIcon() {}
const icons = new Map();
export function addIcon(id, content) { icons.set(id, content); }
export function removeIcon(id) { icons.delete(id); }
export function getIconIds() { return [...icons.keys()]; }
export function getIcon() { return null; }
export function prepareFuzzySearch(query) {
  const needle = String(query).toLowerCase();
  return text => {
    const hay = String(text).toLowerCase();
    const idx = hay.indexOf(needle);
    return idx >= 0 ? { score: 100 - idx, matches: [[idx, idx + needle.length]] } : null;
  };
}
`;

export function installObsidianStub(): void {
  if (installed) return;
  installed = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "obsidian") {
        return { url: "orbit-test://obsidian-stub", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "orbit-test://obsidian-stub") {
        return { format: "module", source: OBSIDIAN_STUB_SOURCE, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}
