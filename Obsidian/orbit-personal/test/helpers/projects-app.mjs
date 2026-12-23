import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { memoryApp } from "./memory-vault.mjs";
import { TFile, obsidianStub, requireWithObsidian } from "./obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { GitHubClient } = require("../../plugins/orbit-projects/src/github.js");
const OrbitProjectsPlugin = require("../../plugins/orbit-projects/src/plugin.js");

export const notices = obsidianStub.notices;
export const settle = async (turns = 12) => { for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve)); };

export function projectsApp({ language = "en", personal = {} } = {}) {
  const app = memoryApp(), handlers = new Map(), stored = new Map(), leaves = [];
  const on = (name, handler) => {
    handlers.set(name, [...(handlers.get(name) || []), handler]);
    return {};
  };
  const emit = (name, ...args) => { for (const handler of handlers.get(name) || []) handler(...args); };
  const folders = () => [...new Set([...app.files.keys()].flatMap(path => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))];
  Object.assign(app.vault, { on, getAllLoadedFiles: () => folders().map(path => ({ path, children: [] })) });
  Object.assign(app, {
    emit, leaves,
    orbitDiagnostics: { records: [], push(record) { this.records.push(record); } },
    plugins: { plugins: { "orbit-personal": { settings: { language }, ...personal } } },
    loadLocalStorage: key => stored.get(key) ?? null,
    saveLocalStorage: (key, value) => { if (value === null) stored.delete(key); else stored.set(key, value); },
    note: path => app.vault.getAbstractFileByPath(path),
    move(from, to) {
      const file = app.vault.getAbstractFileByPath(from);
      if (file instanceof TFile) {
        const text = app.files.get(from);
        app.files.delete(from);
        const moved = app.put(to, text);
        emit("rename", moved, from);
        return moved;
      }
      for (const path of [...app.files.keys()].filter(path => path.startsWith(`${from}/`))) {
        app.files.set(`${to}${path.slice(from.length)}`, app.files.get(path));
        app.files.delete(path);
      }
      emit("rename", { path: to, children: [] }, from);
      return null;
    },
    drop(path) {
      const file = app.vault.getAbstractFileByPath(path);
      app.files.delete(path);
      emit("delete", file || { path });
    },
  });
  Object.assign(app.workspace, { on, trigger: emit, getLeavesOfType: () => leaves, revealLeaf: async () => {}, getActiveViewOfType: () => app.activeView || null });
  return app;
}

export function githubStandIn(answer = () => ({ status: 404, json: { message: "Not Found" } })) {
  const requests = [];
  const requestImpl = (url, options, respond) => {
    const request = new EventEmitter();
    let sent = "";
    request.write = chunk => { sent += String(chunk); };
    request.destroy = () => {};
    request.end = () => setImmediate(async () => {
      const { pathname, searchParams } = new URL(url);
      const entry = {
        url, method: options.method, path: pathname, query: Object.fromEntries(searchParams), headers: options.headers,
        token: String(options.headers.Authorization || "").replace("Bearer ", ""), body: sent ? JSON.parse(sent) : null,
      };
      requests.push(entry);
      let spec;
      try { spec = await answer(entry); } catch (error) { request.emit("error", error); return; }
      const response = new PassThrough();
      response.statusCode = spec.status ?? 200;
      response.headers = spec.headers || {};
      respond(response);
      response.end(spec.text ?? (spec.json === undefined ? "" : JSON.stringify(spec.json)));
    });
    return request;
  };
  return {
    requests, requestImpl,
    writes: () => requests.filter(entry => entry.method !== "GET" && entry.path !== "/graphql"),
  };
}

export async function startProjects(app, { github = githubStandIn(), token = "synthetic-login", signIn } = {}) {
  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects" });
  plugin.commands = new Map();
  plugin.registerView = () => {};
  plugin.addCommand = command => { plugin.commands.set(command.id, command); };
  plugin.signIn = signIn || (async () => ({ token, source: token ? "gh" : "none", host: "github.com" }));
  plugin.github = new GitHubClient({ requestImpl: github.requestImpl });
  await plugin.onload();
  await settle(2);
  return plugin;
}
