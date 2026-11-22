import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

export const network = { handler: async () => ({ status: 500 }) };

const entry = fileURLToPath(new URL("../src/plugin.js", import.meta.url));
const MODULES = [
  "strings", "links", "policy", "fetch", "render", "providers/x", "providers/github", "providers/web", "registry", "store",
  "settings", "live-preview", "reading-view", "paste", "menu",
];

function stubs(locale) {
  const reqUrl = (request) => network.handler(request);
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
        async loadData() { return this.app?.pluginData ?? null; }
        async saveData(data) { if (this.app) this.app.pluginData = data; }
        registerEvent() {}
        registerEditorExtension(extension) { (this.registered ||= {}).editorExtension = extension; }
        registerMarkdownPostProcessor(processor) { (this.registered ||= {}).postProcessor = processor; }
        addCommand(command) {
          const registered = { ...command, id: `${this.manifest.id}:${command.id}`, name: `${this.manifest.name || this.manifest.id}: ${command.name}` };
          ((this.registered ||= {}).commands ||= []).push(registered);
          return registered;
        }
        addSettingTab(tab) { (this.registered ||= {}).settingTab = tab; }
        registerDomEvent(target, type, listener, options) { target.addEventListener(type, listener, options); }
        register() {}
      },
      PluginSettingTab: class {},
      Setting: class {},
      debounce: (fn) => fn,
      moment: { locale: () => locale },
      requestUrl: reqUrl,
      setTooltip: () => {},
      setIcon: () => {},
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
      "node:dns": { lookup: (_host, _options, callback) => callback(new Error("tests make no DNS lookups")) },
      "node:https": { request: () => { throw new Error("tests open no sockets"); } },
      "node:http": { request: () => { throw new Error("tests open no sockets"); } },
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

export function fakeWebServer(answer, { address = "93.184.216.34" } = {}) {
  const requests = [];
  const overrides = {
    "node:dns": { lookup: (_host, _options, callback) => callback(null, [{ address, family: 4 }]) },
    "node:https": {
      request(options, onResponse) {
        const request = new EventEmitter();
        request.destroy = () => {};
        request.end = () => {
          requests.push(options);
          Promise.resolve(answer(options)).then(({ status = 200, headers = {}, body = "" }) => {
            const res = new EventEmitter();
            Object.assign(res, { statusCode: status, headers, destroy() {} });
            onResponse(res);
            const bytes = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
            if (bytes.length) res.emit("data", bytes);
            res.emit("end");
          });
        };
        return request;
      },
    },
  };
  return { overrides, requests };
}
