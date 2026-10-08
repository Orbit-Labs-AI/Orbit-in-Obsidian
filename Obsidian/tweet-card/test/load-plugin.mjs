// Loads main.js the way Obsidian does (a CommonJS body evaluated with an injected
// `require`), with Obsidian and CodeMirror replaced by small stubs, and returns
// the named internals so tests can call them directly.
import { readFileSync } from "node:fs";

export const network = { handler: async () => ({ status: 500 }) };

const source = readFileSync(new URL("../main.js", import.meta.url), "utf8");

function stubs(locale) {
  return {
    obsidian: {
      MarkdownView: class {},
      Plugin: class {},
      PluginSettingTab: class {},
      Setting: class {},
      debounce: (fn) => fn,
      moment: { locale: () => locale },
      requestUrl: (request) => network.handler(request),
      editorLivePreviewField: {},
    },
    "@codemirror/view": {
      Decoration: { replace: () => ({}), widget: () => ({}), none: {} },
      ViewPlugin: { fromClass: () => ({}) },
      WidgetType: class {},
    },
    "@codemirror/state": { RangeSetBuilder: class {}, StateEffect: { define: () => ({ of: () => ({}) }) } },
    "@codemirror/language": { syntaxTree: () => ({}) },
  };
}

export function loadPlugin(names, { locale = "en" } = {}) {
  const module = { exports: {} };
  const modules = stubs(locale);
  const body = `${source}\nmodule.exports.__internals = { ${names.join(", ")} };`;
  new Function("module", "require", body)(module, (name) => modules[name]);
  return module.exports.__internals;
}

// A response object shaped like Obsidian's requestUrl result.
export function response(status, body) {
  return {
    status,
    get json() {
      if (typeof body === "string") throw new SyntaxError("not JSON");
      return body;
    },
  };
}
