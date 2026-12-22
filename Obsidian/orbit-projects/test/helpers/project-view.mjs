import { createIdentityFake } from "../../../orbit-testkit/fakes/index.mjs";
import { createFakeGitHub } from "./fake-github.mjs";
import { PLUGIN_DIR, projectHost, storeToken } from "./project-host.mjs";

const BINDINGS = { schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" } } };

export function shownRows(view, tab = view.view.tab) {
  return [...view.bodyEl.querySelectorAll(`.orbit-projects-list[data-list="${tab}"] .orbit-projects-row`)];
}

export function click(target) {
  const event = new target.ownerDocument.defaultView.MouseEvent("click", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

async function settle(clock, limit = 80) {
  await clock.advance(0);
  for (let frames = 0; frames < limit; frames++) {
    if (clock.hidden || !clock.pending().some(job => ["idle", "frame", "render"].includes(job.kind))) return frames;
    await clock.frame();
  }
  throw new Error("Projects did not finish drawing: " + clock.describe().join(", "));
}

export async function mountView(h, { tab = "pulls", scope = "mine", window = false } = {}) {
  const { ProjectsView, VIEW_TYPE } = h.source("orbit-projects/src/workspace-view.js");
  const leaf = h.app.workspace.getLeaf(window ? "window" : "tab");
  await leaf.setViewState({ type: VIEW_TYPE }, { deferred: true });
  const view = new ProjectsView(leaf, h.plugin);
  leaf.view.unload();
  leaf.view.containerEl.remove();
  leaf.isDeferred = false;
  leaf.view = view;
  await view.load();
  view.view.tab = tab;
  view.view.scope = scope;
  return { ...h, view };
}

export async function createViewEnv({
  repos = {}, viewer = "alice", actor = viewer, connected = true, files = {}, bindings = BINDINGS, hidden = false,
  fake, open = true, tab, scope, clock,
} = {}) {
  const host = await projectHost({ clock, files: {
    "Tools/obsidian/projects.json": JSON.stringify(bindings),
    "Projects/Demo/README.md": "# Demo\n",
    ...(connected ? { [PLUGIN_DIR + "/data.json"]: JSON.stringify({ source: "token" }) } : {}),
    ...files,
  } });
  const { app, dom } = host;
  const { source } = host.sandbox();
  const { createStartupScheduler, STARTUP_REGISTRY_KEY } = source("orbit-core/runtime/startup.js");
  const scheduler = app[STARTUP_REGISTRY_KEY] = createStartupScheduler(app);
  const close = async () => {
    scheduler.dispose();
    try {
      await app.workspace.detachLeavesOfType("orbit-projects");
      await host.unload("orbit-projects");
      await host.clock.advance(0);
      const { LIVE_TIME_INTERVAL_MS } = source("orbit-core/ui/controls.js");
      if (host.clock.pending().some(job => job.kind === "interval" && job.waitMs === LIVE_TIME_INTERVAL_MS)) {
        await host.clock.advance(LIVE_TIME_INTERVAL_MS);
      }
    } finally {
      await host.dispose();
    }
  };
  try {
    await host.metadataCache.flush();
    const identity = { api: createIdentityFake({ actor }) };
    app.plugins.plugins["orbit-identity"] = identity;
    if (connected) storeToken(app, source("orbit-projects/src/auth.js"), actor || viewer);
    const plugin = await host.load({ id: "orbit-projects", Plugin: source("orbit-projects/src/plugin.js") });
    fake ??= createFakeGitHub({ repos, viewer, now: host.clock.now });
    plugin.http = fake.request;
    if (hidden) dom.hide();
    const h = await mountView({
      host, app, plugin, source, scheduler, fake, dom, clock: host.clock, close,
      setActor: name => { identity.api = createIdentityFake({ actor: name }); },
      settle: limit => settle(host.clock, limit),
    }, { tab, scope });
    if (open) {
      h.view.onOpen();
      await h.settle();
    }
    return h;
  } catch (error) {
    await close();
    throw error;
  }
}
