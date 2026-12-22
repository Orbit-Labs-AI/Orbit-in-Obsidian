import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createSandbox } from "../../../orbit-collab-core/test/load.cjs";
import { createMockApp, installObsidianMock } from "./mock-env.mjs";

installObsidianMock();
const host = createRequire(import.meta.url)("obsidian");
const root = new URL("../../../", import.meta.url);

export function projectModules(overrides = {}) {
  const box = createSandbox(host, { overrides });
  return name => box.require(fileURLToPath(new URL((name.includes("/") ? name : "orbit-projects/src/" + name) + ".js", root)));
}

export const answer = (value, status = 200, headers = {}) => ({ status, headers, text: JSON.stringify(value) });
export const repo = "o/r";
export const item = { repo, number: 1 };
export const cardUrl = "https://github.com/o/r/issues/1";
export const turn = () => new Promise(resolve => setImmediate(resolve));

export async function projectSession(t, request = () => answer([])) {
  const load = projectModules({ child_process: { execFile() { throw Object.assign(new Error(), { code: "ENOENT" }); } } });
  const app = createMockApp();
  const plugin = new (load("plugin"))(app);
  const h = { app, plugin, load, actor: "alice", calls: [], request, now: Date.now() };
  const http = async q => {
    if (q.url.endsWith("/user")) return h.verify ? h.verify(q) : answer({ login: h.actor });
    const url = new URL(q.url);
    const call = { path: url.pathname, url, actor: q.headers.Authorization === "Bearer fixture-alice" ? "alice" : "bob", method: q.method, etag: q.headers["If-None-Match"], body: q.body ? JSON.parse(q.body) : null };
    h.calls.push(call);
    return h.request(call);
  };
  Object.assign(plugin, {
    active: true, managedVault: true, identity: () => ({ version: 1 }), actor: () => h.actor, http,
    projectsMap: { demo: { name: "Demo", folder: "Docs", repo } }, reviewedThisSession: new Set(),
    settings: load("settings").DEFAULT_SETTINGS, logger: { warn() {}, dispose: async () => {} },
  });
  plugin.applyStoredSettings();
  h.switchTo = async actor => {
    h.actor = actor;
    plugin.syncActorSettings();
    if (actor) await plugin.connect({ source: "token", token: "fixture-" + actor });
  };
  await h.switchTo("alice");
  h.data = plugin.data;
  t.after(async () => { await h.data.dispose(); plugin.onunload(); });
  return h;
}
