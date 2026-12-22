export const answer = (value, status = 200, headers = {}) => ({ status, headers, text: JSON.stringify(value) });
export const repo = "o/r";
export const item = { repo, number: 1 };
export const cardUrl = "https://github.com/o/r/issues/1";

export async function openSession({ app, load, now, manifest }, request) {
  const plugin = new (load("plugin"))(app, manifest);
  const h = { app, plugin, load, actor: "alice", calls: [], request, now };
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
  return h;
}
