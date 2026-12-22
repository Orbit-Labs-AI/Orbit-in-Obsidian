import { FakeElement } from "./fake-dom.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

export const MANIFEST = Object.freeze({ id: "orbit-tweet-card", name: "Orbit Cards", version: "0.0.5", dir: ".obsidian/plugins/orbit-tweet-card" });
export const CACHE_PATH = `${MANIFEST.dir}/cache.json`;

export function makeApp({ files = {}, notes = {}, data = null, plugins = {}, enabled = [], storage = {}, leaves = [] } = {}) {
  const handlers = new Map();
  const io = [];
  const writes = [];
  const fileMap = new Map(Object.entries(files));
  const noteMap = new Map(Object.entries(notes));
  const app = {
    pluginData: data,
    io,
    writes,
    leaves,
    triggered: [],
    vault: {
      configDir: ".obsidian",
      adapter: {
        files: fileMap,
        async exists(path) { io.push(["exists", path]); return fileMap.has(path); },
        async read(path) {
          io.push(["read", path]);
          if (path === `${MANIFEST.dir}/data.json` && app.pluginData != null) return JSON.stringify(app.pluginData);
          if (!fileMap.has(path)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
          return fileMap.get(path);
        },
        async write(path, text) { writes.push([path, text]); fileMap.set(path, text); },
      },
      getAbstractFileByPath: (path) => (noteMap.has(path) ? { path, extension: "md", name: path.split("/").pop() } : null),
      async process(file, edit) {
        const next = edit(noteMap.get(file.path));
        noteMap.set(file.path, next);
        return next;
      },
      async cachedRead(file) { return noteMap.get(file.path); },
      notes: noteMap,
    },
    workspace: {
      on(name, handler) {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push(handler);
        return { name, handler };
      },
      trigger(name, ...args) {
        app.triggered.push(name);
        for (const handler of handlers.get(name) || []) handler(...args);
      },
      iterateAllLeaves(each) { for (const leaf of app.leaves) each(leaf); },
      getActiveViewOfType: () => app.activeView || null,
    },
    plugins: { plugins, enabledPlugins: new Set(enabled) },
    loadLocalStorage: (key) => storage[key] ?? null,
    saveLocalStorage: (key, value) => { storage[key] = value; },
  };
  printsAs(app, describeApp);
  return app;
}

export async function startPlugin(Plugin, app, manifest = MANIFEST) {
  const plugin = new Plugin(app, { ...manifest });
  await plugin.onload();
  await plugin.ready;
  return plugin;
}

export function recordingProvider(id = "fake", { fetch, local, minWidth = 240 } = {}) {
  const calls = { render: [], loading: [], status: [], fetch: 0 };
  const provider = {
    id,
    minWidth,
    calls,
    match: () => null,
    valid: () => true,
    ttl: () => 3600e3,
    local,
    async fetch(ref, context) {
      calls.fetch += 1;
      return fetch ? fetch(ref, context) : { state: "ok", data: { v: 1, title: ref.key } };
    },
    render(host, data) {
      calls.render.push({ host, data });
      host.empty();
      host.createDiv({ cls: "fake-card", text: data?.title ?? "" });
    },
    renderLoading(host) {
      calls.loading.push(host);
      host.empty();
      host.createDiv({ cls: "fake-loading" });
    },
    renderStatus(host, state, _ref, retry) {
      calls.status.push({ host, state, retry });
      host.empty();
      host.createDiv({ cls: `fake-status is-${state}` });
    },
  };
  return provider;
}

export function refOf(provider, key) {
  return { id: `${provider.id}:${key}`, key, url: `https://example.com/${key}`, provider };
}

export function detachedHost(doc) {
  const host = new FakeElement("div", doc);
  host.addClass("tweet-card-host");
  return host;
}

export const settle = () => new Promise((resolve) => setImmediate(resolve));
