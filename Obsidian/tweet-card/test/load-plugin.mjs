import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

export const network = { handler: async () => ({ status: 500 }), useNode: false };

const entry = fileURLToPath(new URL("../src/plugin.js", import.meta.url));
const MODULES = [
  "strings", "links", "policy", "fetch", "render", "providers/x", "providers/github", "providers/web", "registry", "store",
  "settings", "live-preview", "reading-view", "paste", "menu",
];

function stubs(locale) {
  const reqUrl = (request) => network.handler(request);
  Object.defineProperty(reqUrl, "__orbitMock", {
    get: () => !network.useNode,
    configurable: true,
  });
  return {
    host: {
      MarkdownRenderChild: class {
        constructor(containerEl) { this.containerEl = containerEl; }
        load() {}
        unload() {}
        onunload() {}
      },
      MarkdownView: class {},
      Menu: class {},
      Notice: class {},
      Plugin: class {
        constructor(app, manifest) { this.app = app; this.manifest = manifest; }
      },
      PluginSettingTab: class {},
      Setting: class {},
      debounce: (fn) => fn,
      moment: { locale: () => locale },
      requestUrl: reqUrl,
      setTooltip: () => {},
      editorLivePreviewField: {},
      editorInfoField: {},
    },
    overrides: {
      "@codemirror/view": {
        Decoration: { replace: () => ({}), widget: () => ({}), none: {} },
        ViewPlugin: { fromClass: () => ({}) },
        WidgetType: class {},
      },
      "@codemirror/state": { RangeSetBuilder: class {}, StateEffect: { define: () => ({ of: () => ({}) }) } },
      "@codemirror/language": { syntaxTree: () => ({}) },
    },
  };
}

export function loadPlugin(names, { locale = "en", overrides: extraOverrides = {}, host: extraHost = {} } = {}) {
  const { host, overrides } = stubs(locale);
  Object.assign(host, extraHost);
  Object.assign(overrides, extraOverrides);
  const append = `\nconst __pluginExport = module.exports;\nmodule.exports.__internals = Object.assign({ OrbitCardsPlugin: __pluginExport, githubProvider: require("./providers/github").provider, webProvider: require("./providers/web").provider, xProvider: require("./providers/x").provider }, ${MODULES.map((name) => `require("./${name}")`).join(", ")});`;
  const internals = loadLocal(entry, host, { overrides, append }).__internals;
  const picked = {};
  for (const name of names) {
    if (!(name in internals)) throw new Error(`No module of src/ exports ${name}`);
    picked[name] = internals[name];
  }
  return picked;
}

export function response(status, body) {
  return {
    status,
    get json() {
      if (typeof body === "string") throw new SyntaxError("not JSON");
      return body;
    },
  };
}
