import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

const TEAM_PLUGINS = [
  "orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify",
  "orbit-sync", "orbit-projects", "orbit-tweet-card", "orbit-split-explorer", "orbit-diagrams",
] as const;

async function main() {
  const files = await buildPlugin();
  const env = await createEnv({ devices: [{ name: "takeover-one", login: "maint" }] });
  const device = env.devices[0]!;
  const config = join(device.vault, ".obsidian");
  const install = join(config, "plugins", "orbit");
  let host: Host | undefined;

  try {
    await mkdir(join(device.vault, "Orbit"), { recursive: true });
    await mkdir(join(device.vault, "Tools", "obsidian"), { recursive: true });
    await writeFile(join(device.vault, "Tools", "obsidian", "registries.json"), JSON.stringify({ schema: 1, registries: ["tasks"] }, null, 2));
    await writeFile(
      join(config, "hotkeys.json"),
      JSON.stringify({
        "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
        "orbit-comments:comment-selection": [],
        "orbit-decisions:insert-decision": [{ modifiers: ["Mod", "Alt"], key: "d" }],
        "orbit-decisions:start-vote": [{ modifiers: ["Mod", "Alt"], key: "v" }],
        "orbit-board:refresh-board": [{ modifiers: ["Mod"], key: "r" }],
        "third-party-plugin:action": [{ modifiers: ["Alt"], key: "e" }],
      }, null, 2),
    );
    writePlugin(install, files);

    host = new Host(device, { log: console.log });
    await host.launch();
    await host.openVault();

    // 1. Start all 10 real dev.23 Team plugins
    const enabled = await host.enablePlugins([...TEAM_PLUGINS]);
    assert.deepEqual(enabled.errors, {}, `Expected 10 legacy plugins to load cleanly: ${JSON.stringify(enabled.errors)}`);
    assert.equal(enabled.enabled.length, 10);

    // 2. Enable built Orbit plugin alongside the 10 real dev.23 plugins
    const boot = await host.eval(async () => {
      const { plugins } = (window as unknown as { app: any }).app;
      await plugins.loadManifests();
      await plugins.enablePluginAndSave("orbit");
      const orbitPlugin = plugins.plugins.orbit;
      await orbitPlugin?.ready;
      const kernel = orbitPlugin?.running?.orbit;
      if (!kernel) throw new Error("Orbit kernel did not start");
      const ops = kernel.part("transfer").of.operations;
      const inspectOp = ops.inspect;
      const inspected = (await kernel.me.call(inspectOp, {})).out;
      return {
        inspected,
        hasCommand: Object.keys(((window as unknown as { app: any }).app).commands.commands).some(id => id.includes("transfer.open")),
      };
    });

    assert.equal(boot.inspected.edition, "team");
    assert.equal(boot.inspected.offered, false, "#3475 gate must withhold full offer while 5 fields are missing");
    assert.equal(boot.inspected.installedLegacy.length, 10);
    assert.equal(boot.inspected.enabledLegacy.length, 10);
    assert.equal(boot.hasCommand, true, "transfer.open command must be registered in Obsidian");
    console.log("Q1 inspect verified on 10 real dev.23 plugins:", JSON.stringify({
      edition: boot.inspected.edition,
      installed: boot.inspected.installedLegacy.length,
      offered: boot.inspected.offered,
      missingFields: boot.inspected.missingFields,
    }));

    // 3. Execute takeover (allowPartial: true) against the 10 live dev.23 plugins
    const taken = await host.eval(async () => {
      const { plugins } = (window as unknown as { app: any }).app;
      const kernel = plugins.plugins.orbit.running.orbit;
      const ops = kernel.part("transfer").of.operations;
      const res = (await kernel.me.call(ops.takeover, { allowPartial: true, forceWhenBusy: true }, { press: kernel.press() })).out;
      const loaded = Object.keys(plugins.plugins).filter(id => plugins.plugins[id]?._loaded).sort();
      const enabledIds = [...plugins.enabledPlugins].sort();
      return { res, loaded, enabledIds };
    });

    assert.equal(taken.res.ok, true);
    assert.equal(taken.res.phase, "taken-over");
    assert.equal(taken.res.storeStatus, "partial");
    assert.equal(taken.res.disabledPlugins.length, 10);
    assert.deepEqual(taken.loaded, ["orbit"], "Only orbit should remain loaded after takeover");
    assert.deepEqual(taken.enabledIds, ["orbit"], "Only orbit should remain enabled after takeover");

    // Verify hotkeys.json on disk (Q6)
    const hkAfterTakeover = JSON.parse(await readFile(join(config, "hotkeys.json"), "utf8")) as Record<string, unknown>;
    assert.deepEqual(hkAfterTakeover["orbit:board.open"], [{ modifiers: ["Mod", "Shift"], key: "b" }]);
    assert.deepEqual(hkAfterTakeover["orbit:comment.open-new"], []);
    assert.deepEqual(hkAfterTakeover["third-party-plugin:action"], [{ modifiers: ["Alt"], key: "e" }]);
    assert.equal(hkAfterTakeover["orbit-board:open-board"], undefined);

    // Verify journal & carryover exist AND all 10 legacy plugin folders remain untouched on disk
    const journalOnDisk = JSON.parse(await readFile(join(install, "takeover-journal.json"), "utf8")) as { phase: string; files: Record<string, unknown> };
    assert.equal(journalOnDisk.phase, "taken-over");
    const carryoverOnDisk = JSON.parse(await readFile(join(install, "takeover-carryover.json"), "utf8")) as { teamManagedPresent: string[] };
    assert.ok(carryoverOnDisk.teamManagedPresent.includes("Tools/obsidian/registries.json"));
    for (const id of TEAM_PLUGINS) {
      const m = JSON.parse(await readFile(join(config, "plugins", id, "manifest.json"), "utf8")) as { id: string };
      assert.equal(m.id, id, `Legacy plugin ${id} must remain intact on disk`);
    }
    console.log("Q1 + Q6 takeover verified on disk & live Obsidian");

    // 4. Q2 Interrupted recovery proof in real Obsidian: simulate an interrupted journal at disable-identity + reload Orbit
    await writeFile(
      join(install, "takeover-journal.json"),
      JSON.stringify({ ...journalOnDisk, phase: "disable-identity" }, null, 2),
    );
    const recovered = await host.eval(async () => {
      const { plugins } = (window as unknown as { app: any }).app;
      await plugins.enablePluginAndSave("orbit-sync");
      await plugins.disablePlugin("orbit");
      await plugins.enablePlugin("orbit");
      await plugins.plugins.orbit.ready;
      const kernel = plugins.plugins.orbit.running.orbit;
      // Wait briefly for startup recovery promise to settle
      for (let i = 0; i < 40; i++) {
        const inspectOp = kernel.part("transfer").of.operations.inspect;
        const out = (await kernel.me.call(inspectOp, {})).out;
        if (out.phase === "taken-over") {
          return { out, loaded: Object.keys(plugins.plugins).filter(id => plugins.plugins[id]?._loaded).sort() };
        }
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error("Startup recovery did not reach taken-over");
    });
    assert.equal(recovered.out.phase, "taken-over");
    assert.deepEqual(recovered.loaded, ["orbit"]);
    console.log("Q2 real Obsidian crash-resume recovery verified");

    // 5. Q5 Handback after editing hotkeys (simulating week-later third-party hotkey addition)
    const hkBeforeBack = JSON.parse(await readFile(join(config, "hotkeys.json"), "utf8")) as Record<string, unknown>;
    hkBeforeBack["week-later-plugin:run"] = [{ modifiers: ["Ctrl"], key: "w" }];
    await writeFile(join(config, "hotkeys.json"), JSON.stringify(hkBeforeBack, null, 2));

    const handbackRes = await host.eval(async () => {
      const { plugins } = (window as unknown as { app: any }).app;
      const kernel = plugins.plugins.orbit.running.orbit;
      const ops = kernel.part("transfer").of.operations;
      const out = (await kernel.me.call(ops.handback, { keepOrbitEnabled: false }, { press: kernel.press() })).out;
      const done = (globalThis as Record<PropertyKey, unknown>)[Symbol.for("orbit.transfer.handbackDone")] as Promise<void> | undefined;
      if (done) await done;
      const loaded = Object.keys(plugins.plugins).filter(id => plugins.plugins[id]?._loaded).sort();
      const present = Object.keys(plugins.plugins).sort();
      const enabledIds = [...plugins.enabledPlugins].sort();
      return { out, loaded, present, enabledIds };
    });

    assert.equal(handbackRes.out.ok, true, `Handback failed: ${JSON.stringify(handbackRes.out)}`);
    assert.equal(handbackRes.out.restoredPlugins.length, 10);
    console.log("Handback state:", JSON.stringify({ restored: handbackRes.out.restoredPlugins, loaded: handbackRes.loaded, present: handbackRes.present, enabledIds: handbackRes.enabledIds, errors: host.consoleErrors }));
    for (const id of TEAM_PLUGINS) {
      assert.ok(handbackRes.loaded.includes(id), `Legacy plugin ${id} must be loaded again after handback`);
    }
    const hkAfterBack = JSON.parse(await readFile(join(config, "hotkeys.json"), "utf8")) as Record<string, unknown>;
    assert.deepEqual(hkAfterBack["orbit-board:open-board"], [{ modifiers: ["Mod", "Shift"], key: "b" }]);
    assert.deepEqual(hkAfterBack["orbit-comments:comment-selection"], []);
    assert.deepEqual(hkAfterBack["third-party-plugin:action"], [{ modifiers: ["Alt"], key: "e" }]);
    assert.deepEqual(hkAfterBack["week-later-plugin:run"], [{ modifiers: ["Ctrl"], key: "w" }]);
    assert.equal(hkAfterBack["orbit:board.open"], undefined);
    assert.deepEqual(host.consoleErrors, [], `Unexpected console errors: ${JSON.stringify(host.consoleErrors)}`);
    console.log("Q5 real Obsidian handback verified: all 10 dev.23 plugins running again with restored hotkeys and zero errors");
  } finally {
    if (host) {
      const report = await host.quit();
      assert.ok(report.gone && report.portClosed, JSON.stringify(report));
    }
    await destroyEnv(env.root);
  }
}

await main();
