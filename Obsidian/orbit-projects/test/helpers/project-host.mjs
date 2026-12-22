import { compose } from "../../../orbit-testkit/compose.mjs";
import { obsidianSecretStorage } from "./device-storage.mjs";
import { openSession } from "./session-fixture.mjs";

export const BASE = "https://api.github.com";
export const PLUGIN_DIR = ".obsidian/plugins/orbit-projects";

export async function projectHost({ files, clock, language = "en", globals, builtins } = {}) {
  const host = await compose({ files, clock, globals, builtins, obsidian: { getLanguage: () => language } });
  host.app.secretStorage = obsidianSecretStorage();
  return host;
}

export function projectScheduler(app, source) {
  const { createStartupScheduler, STARTUP_REGISTRY_KEY } = source("orbit-core/runtime/startup.js");
  const scheduler = createStartupScheduler(app);
  app[STARTUP_REGISTRY_KEY] = scheduler;
  return scheduler;
}

export async function projectDevice(context, { files, fileStats, clock, language, plugins, enabledPlugins = [], builtins, version = "0.1.0" } = {}) {
  const host = await projectHost({ files, clock, language, builtins });
  const { app } = host;
  const { source } = host.sandbox();
  const scheduler = projectScheduler(app, source);
  const manifest = { id: "orbit-projects", name: "Orbit Projects", dir: PLUGIN_DIR, version };
  const plugin = new (source("orbit-projects/src/plugin.js"))(app, manifest);
  context.after(async () => {
    try {
      scheduler.dispose();
      await app.workspace.detachLeavesOfType(manifest.id);
      plugin.unload();
      for (const id of enabledPlugins) app.plugins.enabledPlugins.delete(id);
      await host.clock.advance(0);
    } finally {
      await host.dispose();
    }
  });
  await host.metadataCache.flush();
  Object.assign(app.plugins.plugins, plugins);
  for (const id of enabledPlugins) app.plugins.enabledPlugins.add(id);
  if (fileStats) for (const [path, stat] of fileStats) Object.assign(app.vault.getFileByPath(path).stat, stat);
  const { t } = source("orbit-core/runtime/i18n.js");
  return { app, plugin, scheduler, host, source, t, dom: host.dom, clock: host.clock };
}

export function storeToken(app, auth, actor) {
  app.secretStorage.setSecret(auth.secretKeyFor(actor), JSON.stringify({ base: BASE, token: "ghp_token_of_" + actor }));
}

export async function projectSession(t, request) {
  const host = await projectHost();
  const { source } = host.sandbox();
  const load = name => source((name.includes("/") ? name : "orbit-projects/src/" + name) + ".js");
  const manifest = { id: "orbit-projects", dir: PLUGIN_DIR, version: "0.1.0" };
  const session = await openSession({ app: host.app, load, now: host.clock.now(), manifest }, request);
  t.after(async () => {
    try {
      await session.data.dispose();
      session.plugin.onunload();
    } finally {
      await host.dispose();
    }
  });
  return Object.assign(session, { host, clock: host.clock });
}
