import assert from "node:assert/strict";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, compileBundle, writePlugin } from "../../scripts/build.ts";
import { hostPackages } from "../../scripts/policy.ts";

async function desktopImport(host, device, config) {
  const id = "orbit-desktop-probe";
  const dir = join(device.dir, id);
  await mkdir(join(dir, "src/platform/desktop"), { recursive: true });
  await writeFile(join(dir, "manifest.json"), JSON.stringify({
    id, name: "Desktop probe", version: "1.0.0", minAppVersion: "1.15.0", isDesktopOnly: true,
  }));
  await writeFile(join(dir, "src/main.ts"), `
    ${hostPackages.map(name => `import "${name}";`).join("\n")}
    import { Plugin } from "obsidian";
    import { desktop } from "./platform/host.ts";
    export default class extends Plugin { desktop = desktop; }`);
  await writeFile(join(dir, "src/platform/host.ts"), 'export const desktop = () => import("./desktop/os.ts")');
  await writeFile(join(dir, "src/platform/desktop/os.ts"), 'export const os = async () => (await import("node:os")).platform()');
  writePlugin(join(config, "plugins", id), (await compileBundle(dir)).files);
  const platform = await host.eval(async id => {
    const { plugins } = window.app;
    await plugins.loadManifests();
    await plugins.enablePlugin(id);
    try {
      return await (await plugins.plugins[id].desktop()).os();
    } finally {
      await plugins.disablePlugin(id);
    }
  }, id);
  assert.equal(platform, process.platform);
  assert.deepEqual(host.consoleErrors, []);
  console.log(`Desktop: ${hostPackages.length} host packages loaded, dynamic node:os returned ${platform}`);
}

async function resources(host) {
  await host.cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await host.cdp.send("Performance.getMetrics");
  const counts = await host.eval(() => ({
    head: document.head.childElementCount, body: document.body.childElementCount,
    standing: [...document.body.children].map(one => one.outerHTML.slice(0, 160)),
    globals: Object.getOwnPropertyNames(window),
  }));
  for (const key of ["Nodes", "JSEventListeners"]) counts[key] = metrics.find(m => m.name === key).value;
  return counts;
}

async function cycle(host, peers, phone) {
  const enabled = await host.enablePlugins(peers);
  assert.deepEqual(enabled.errors, {});
  assert.deepEqual(enabled.enabled, peers);
  await host.cdp.send("Performance.enable");
  const before = await resources(host);
  const turns = 5;
  const state = await host.eval(async turns => {
    const { plugins, commands, setting } = window.app;
    let previous;
    for (let turn = 0; turn < turns; turn++) {
      await plugins.enablePlugin("orbit");
      const current = plugins.plugins.orbit;
      await current?.ready;
      const kernel = current?.running?.orbit;
      if (!current?._loaded || !kernel || current === previous) throw new Error("Orbit did not load a fresh kernel");
      await plugins.disablePlugin("orbit");
      await current.close();
      if (current.running || !kernel.me.signal.aborted || current._loaded || current._children?.length || plugins.plugins.orbit || plugins.enabledPlugins.has("orbit")) {
        throw new Error("Orbit remained active after unload");
      }
      if (Object.keys(commands.commands).some(id => id.startsWith("orbit:")) || setting.pluginTabs.some(tab => tab.plugin === current)) {
        throw new Error("Orbit left commands or settings behind");
      }
      previous = current;
    }
    return {
      mobile: window.app.isMobile,
      phone: document.body.classList.contains("is-phone"),
      loaded: Object.keys(plugins.plugins).filter(id => plugins.plugins[id]._loaded).sort(),
    };
  }, turns);
  const after = await resources(host);
  assert.deepEqual(after.globals.filter(name => name !== "__obsidianPluginScript" && !before.globals.includes(name)), []);
  for (const key of ["head", "body", "Nodes", "JSEventListeners"]) {
    assert.ok(after[key] <= before[key], `${key} grew from ${before[key]} to ${after[key]}: ${after.standing.filter(one => !before.standing.includes(one)).join("\n")}`);
  }
  assert.deepEqual(state, { mobile: phone, phone, loaded: [...peers].sort() });
  assert.deepEqual(host.consoleErrors, []);
  console.log(`${phone ? "Phone emulation" : "Desktop"} with ${peers.length} other plugins: ${turns} clean load/unload cycles`);
}

async function run(device, peers, files) {
  const config = join(device.vault, ".obsidian");
  if (!peers.length) {
    await rename(join(config, "plugins"), join(device.dir, "legacy"));
    await writeFile(join(config, "community-plugins.json"), "[]");
  }
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  const install = join(config, "plugins", "orbit");
  writePlugin(install, files);
  const host = new Host(device, { log: console.log });
  try {
    await host.launch();
    await host.openVault();
    await cycle(host, peers, false);
    if (!peers.length) {
      await desktopImport(host, device, config);
      await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      const before = await host.eval(() => performance.timeOrigin);
      await host.eval(() => window.app.emulateMobile(true));
      await host.waitFor(origin => performance.timeOrigin !== origin && window.app?.workspace?.layoutReady, [before],
        { timeout: 60_000, label: "Obsidian phone emulation" });
      await cycle(host, [], true);
    }
  } finally {
    const report = await host.quit();
    assert.ok(report.gone && report.portClosed, JSON.stringify(report));
    console.log(`${report.name}: process exited, debug port closed`);
  }
  assert.deepEqual((await readdir(install)).sort(), [...files.keys()].sort());
}

const files = await buildPlugin();
const env = await createEnv({ devices: [{ name: "alone", login: "maint" }, { name: "maint", login: "maint" }] });
try {
  await run(env.devices[0], [], files);
  await run(env.devices[1], env.plugins, files);
} finally {
  await destroyEnv(env.root);
}
