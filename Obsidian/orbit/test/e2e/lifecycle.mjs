import assert from "node:assert/strict";
import { readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../scripts/build.ts";

async function cycle(host, peers, phone) {
  const enabled = await host.enablePlugins(peers);
  assert.deepEqual(enabled.errors, {});
  assert.deepEqual(enabled.enabled, peers);
  const state = await host.eval(async () => {
    const { plugins, commands, setting } = window.app;
    let previous;
    for (let turn = 0; turn < 2; turn++) {
      await plugins.enablePlugin("orbit");
      const current = plugins.plugins.orbit;
      if (!current?._loaded || current === previous) throw new Error("Orbit did not load a fresh instance");
      await plugins.disablePlugin("orbit");
      if (current._loaded || current._children?.length || plugins.plugins.orbit || plugins.enabledPlugins.has("orbit")) {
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
  });
  assert.deepEqual(state, { mobile: phone, phone, loaded: [...peers].sort() });
  assert.deepEqual(host.consoleErrors, []);
  console.log(`${phone ? "Phone emulation" : "Desktop"} with ${peers.length} other plugins: two clean load/unload cycles`);
}

async function run(device, peers, files) {
  const config = join(device.vault, ".obsidian");
  if (!peers.length) {
    await rename(join(config, "plugins"), join(device.dir, "legacy"));
    await writeFile(join(config, "community-plugins.json"), "[]");
  }
  const install = join(config, "plugins", "orbit");
  writePlugin(install, files);
  const host = new Host(device, { log: console.log });
  try {
    await host.launch();
    await host.openVault();
    await cycle(host, peers, false);
    if (!peers.length) {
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
