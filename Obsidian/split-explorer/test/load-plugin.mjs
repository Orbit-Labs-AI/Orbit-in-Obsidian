// Loads main.js the way Obsidian does (a CommonJS body evaluated with an injected
// `require`), with Obsidian replaced by small stubs, and returns the named internals so
// tests can call them directly. `vault()` builds a tree of stub files and folders.
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../main.js", import.meta.url), "utf8");

class TAbstractFile {}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {
  isRoot() {
    return this.path === "/";
  }
}

function stubs(locale) {
  return {
    obsidian: {
      AbstractInputSuggest: class {},
      FileSystemAdapter: class {},
      ItemView: class {},
      Modal: class {},
      Notice: class {},
      Plugin: class {},
      PluginSettingTab: class {},
      Setting: class {},
      SettingGroup: class {},
      TFile,
      TFolder,
      debounce: (fn) => fn,
      moment: { locale: () => locale },
      normalizePath: (path) => path,
      setIcon: () => {},
      setTooltip: () => {},
    },
  };
}

export function loadPlugin(names, { locale = "en" } = {}) {
  const module = { exports: {} };
  const modules = stubs(locale);
  const body = `${source}\nmodule.exports.__internals = { ${names.join(", ")} };`;
  new Function("module", "require", body)(module, (name) => modules[name]);
  return module.exports.__internals;
}

// Builds a vault from paths; a trailing slash makes a folder, and parent folders are
// created as needed. Returns the root and a lookup by path.
export function vault(paths) {
  const root = Object.assign(new TFolder(), { path: "/", name: "", children: [], parent: null });
  const items = new Map([["/", root]]);
  const add = (path, folder) => {
    if (items.has(path)) return items.get(path);
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? root : add(path.slice(0, slash), true);
    const name = path.slice(slash + 1);
    const item = folder
      ? Object.assign(new TFolder(), { path, name, children: [], parent })
      : Object.assign(new TFile(), { path, name, parent, extension: name.includes(".") ? name.split(".").pop() : "" });
    parent.children.push(item);
    items.set(path, item);
    return item;
  };
  for (const path of paths) add(path.replace(/\/$/, ""), path.endsWith("/"));
  return { root, get: (path) => items.get(path) };
}
