import Module, { createRequire } from "node:module";

const STUB_ID = "__orbit_personal_test_obsidian__";

class Component {
  constructor() { this.cleanups = []; }
  register(cleanup) { this.cleanups.push(cleanup); }
  registerEvent() {}
  registerDomEvent() {}
  registerInterval(id) { return id; }
  load() {}
  unload() { for (const cleanup of this.cleanups.splice(0)) cleanup(); }
}

export class TFile {
  constructor(path, { size = 0, mtime = 1000, ctime = 1000 } = {}) {
    this.path = path;
    this.name = path.split("/").pop();
    this.basename = this.name.replace(/\.md$/i, "");
    this.extension = this.name.includes(".") ? this.name.split(".").pop() : "";
    this.stat = { size, mtime, ctime };
  }
}

export function parseYaml(text) {
  const out = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim(), colon = line.indexOf(":");
    if (!line || line.startsWith("#") || colon <= 0) continue;
    let value = line.slice(colon + 1).trim();
    if (value === "true") value = true;
    else if (value === "false") value = false;
    else if (value === "[]") value = [];
    else if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    out[line.slice(0, colon).trim()] = value;
  }
  return out;
}

export const obsidianStub = {
  Component,
  Plugin: class Plugin extends Component { constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; } },
  ItemView: class ItemView extends Component { constructor(leaf) { super(); this.leaf = leaf; this.app = leaf?.app; } },
  MarkdownRenderChild: class MarkdownRenderChild extends Component { constructor(containerEl) { super(); this.containerEl = containerEl; } },
  Modal: class Modal { constructor(app) { this.app = app; } open() {} close() {} },
  PluginSettingTab: class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
  Setting: class Setting {},
  Menu: class Menu { addItem() { return this; } showAtMouseEvent() {} },
  Notice: class Notice { constructor(message) { obsidianStub.notices.push(message); } },
  MarkdownRenderer: { render: async () => {} },
  MarkdownView: class MarkdownView {},
  TFile,
  TFolder: class TFolder {},
  Keymap: { isModEvent: () => false },
  AbstractInputSuggest: class AbstractInputSuggest {},
  FuzzySuggestModal: class FuzzySuggestModal {},
  SuggestModal: class SuggestModal {},
  EditorSuggest: class EditorSuggest {},
  Scope: class Scope { register() { return {}; } },
  moment: Object.assign(() => ({}), { locale: () => "en" }),
  Platform: { isDesktop: true, isMacOS: true, isMobile: false },
  parseYaml,
  normalizePath: value => String(value).replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, ""),
  setIcon(element, icon) { element?.setAttribute?.("data-icon", icon); },
  setTooltip() {},
  debounce: fn => { const wrapped = (...args) => fn(...args); wrapped.cancel = () => {}; return wrapped; },
  notices: [],
};

export function requireWithObsidian(importMetaUrl, overrides = {}) {
  Object.assign(obsidianStub, overrides);
  if (!Module._orbitPersonalObsidian) {
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) { return request === "obsidian" ? STUB_ID : resolve.call(this, request, ...rest); };
    Module._orbitPersonalObsidian = true;
  }
  const require = createRequire(importMetaUrl);
  require.cache[STUB_ID] = { id: STUB_ID, filename: STUB_ID, loaded: true, exports: obsidianStub };
  return require;
}
