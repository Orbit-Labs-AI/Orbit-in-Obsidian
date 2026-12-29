import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

const TEAM = [
  "orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify",
  "orbit-sync", "orbit-projects", "orbit-tweet-card", "orbit-split-explorer", "orbit-diagrams",
] as const;


const PERSONAL = ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-diagrams", "orbit-pdf", "orbit-projects", "orbit-tweet-card"];
const scenario = process.argv[2] ?? "idle";
const personal = scenario.startsWith("personal");
const legacy = personal ? PERSONAL : TEAM;
const files = await buildPlugin();
const env = await createEnv({ devices: [{ name: "switch", login: "maint" }] });
const device = env.devices[0] as any;
const config = join(device.vault, ".obsidian");
const plugins = join(config, "plugins");
const listPath = join(config, "community-plugins.json");
const keysPath = join(config, "hotkeys.json");
const shots = process.argv[3] ?? env.root;
const host = new Host(device, { shots, log: () => {} } as any) as any;
const state = () => host.eval(async () => {
  const app = (window as any).app, p = app.plugins.plugins.orbit;
  await p?.ready;
  return {
    loaded: Object.keys(app.plugins.plugins).filter(id => app.plugins.plugins[id]?._loaded && id.startsWith("orbit")).sort(),
    runtime: !!(p?.running || p?.shell || p?.services || p?.pages || p?.fields || p?.exportModule),
    commands: Object.keys(app.commands.commands).filter(key => key.startsWith("orbit:")),
    ribbons: document.querySelectorAll(".side-dock-ribbon-action[aria-label^='Orbit:']").length,
    status: document.querySelectorAll("[data-orbit-transfer]").length,
    dialogs: [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].map(d => d.innerText.slice(0, 120)),
  };
});
try {
  if (personal) {
    const checkout = process.env.PERSONAL_PLUGINS;
    if (!checkout) throw new Error("Set PERSONAL_PLUGINS to the Personal checkout’s Obsidian directory");
    const source = join(env.root, "personal");
    execFileSync(process.execPath, [join(checkout, "orbit-personal", "build.mjs"), "--out", source], { timeout: 20_000 });
    await rm(plugins, { recursive: true });
    for (const id of legacy) {
      await mkdir(join(plugins, id), { recursive: true });
      for (const file of ["main.js", "manifest.json", "styles.css"]) {
        try { await cp(join(source, id, file), join(plugins, id, file)); }
        catch (error) { if (file !== "styles.css" || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
    }
    for (const dir of ["Tools", "Agent"]) await rm(join(device.vault, dir), { recursive: true, force: true });
    await writeFile(listPath, JSON.stringify(legacy));
  }
  const keys = JSON.stringify({ "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }] });
  await writeFile(keysPath, keys);
  writePlugin(join(plugins, "orbit"), files);
  await host.launch();
  await host.openVault();
  const got = await host.enablePlugins(legacy);
  assert.deepEqual(got.missing, []);
  assert.deepEqual(got.errors, {});
  await host.eval(async () => {
    const { plugins } = (window as any).app;
    await plugins.loadManifests();
    await plugins.enablePluginAndSave("orbit");
  });
  await host.waitFor(() => {
    const app = (window as any).app;
    return app.plugins.plugins.orbit?.running || !!document.querySelector("[data-orbit-transfer]");
  }, [], { timeout: 10_000, label: "Orbit’s status" });
  const idle = await state();
  console.log("idle", JSON.stringify(idle).slice(0, 450));
  assert.deepEqual(idle.loaded, [...legacy, "orbit"].sort());
  assert.equal(idle.runtime, false);
  assert.deepEqual(idle.commands, []);
  assert.equal(idle.ribbons, 0);
  assert.equal(idle.status, 1);
  assert.deepEqual(idle.dialogs, []);
  assert.equal(await readFile(keysPath, "utf8"), keys);
  const open = () => host.eval(() => document.querySelector<HTMLElement>("[data-orbit-transfer]")!.click());
  const dialog = () => host.eval(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].map(d => d.innerText.slice(0, 450)));
  const press = (label: string) => host.waitFor((label: string) => {
    const button = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(b => new RegExp(label).test(b.innerText.trim()));
    button?.click();
    return !!button;
  }, [label], { timeout: 8000, interval: 100, label });
  const close = () => press("^(Close|关闭)$");
  const proof = () => host.eval(() => {
    const orbit = (window as any).app.plugins.plugins.orbit;
    const yes = () => true;
    Object.assign(orbit.transferSupport, { recordsReady: yes, carrierReady: yes, allSent: yes, listIsLocal: yes });
  });
  const settled = async () => {
    await host.waitFor(() => {
      const a = (window as any).app;
      const status = a.plugins.plugins["orbit-sync"]?.api?.status?.();
      return !status || (status.state === "synced" && !status.running && !status.ahead && !status.paused);
    }, [], { timeout: 19_000, interval: 150, label: "healthy old sync" });
  };
  const list = async () => JSON.parse(await readFile(listPath, "utf8")) as string[];
  await settled();
  await open();
  await host.waitFor(() => /not both ready|尚未全部就绪|not finished saving|尚未保存/.test(document.body.innerText), [], { timeout: 6000, label: "preview refusal" });
  console.log("closed", await dialog());
  assert.ok(!(await dialog()).join("").match(/Switch and reload|切换并重新加载/));
  await close();
  await host.waitFor(async () => {
    const vault = (window as any).app.vault;
    return JSON.parse(await vault.adapter.read(vault.configDir + "/community-plugins.json")).includes("orbit");
  }, [], { timeout: 10_000, interval: 100, label: "Obsidian saving the enabled list" });
  assert.ok((await list()).includes("orbit"));
  if (!scenario.endsWith("idle")) {
    await proof();
    await settled();
    await open();
    await press("^(Switch and reload|切换并重新加载)$");
    await host.waitFor(() => !!(window as any).app?.plugins?.plugins.orbit?.running, [], { timeout: 18_000, interval: 100, label: "awake after the reload" });
    const awake = await state();
    console.log("awake", JSON.stringify(awake).slice(0, 460));
    assert.deepEqual(awake.loaded, ["orbit"]);
    assert.equal(awake.runtime, true);
    assert.deepEqual(await list(), ["orbit"]);
    assert.ok(JSON.parse(await readFile(keysPath, "utf8"))["orbit:board.open"]);
    assert.ok(await host.eval(() => /sync is not running|同步未运行/.test(document.querySelector<HTMLElement>("[data-orbit-transfer]")?.innerText ?? "")));
    await host.eval(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(b => /^(Start|开始使用)$/.test(b.innerText.trim()))?.click());
    if (scenario.endsWith("incoming") || scenario.endsWith("enable")) {
      if (scenario.endsWith("enable")) {
        await host.eval(async () => { await (window as any).app.plugins.enablePluginAndSave("orbit-board"); });
      } else {
        await writeFile(listPath, JSON.stringify(legacy));
      }
      await host.waitFor(() => !((window as any).app.plugins.plugins.orbit?.running), [], { timeout: 7000, interval: 100, label: "Orbit going to sleep" });
      const quiet = await state();
      console.log("returning", quiet);
      assert.equal(quiet.runtime, false);
      assert.deepEqual(quiet.commands, []);
      if (scenario.endsWith("enable")) {
        assert.ok(await host.eval(() => !!(window as any).app.commands.commands["orbit-board:open-board"]));
      } else {
        await host.reload();
        await settled();
        assert.deepEqual((await state()).loaded, [...legacy].sort());
      }
    } else {
      await open();
      await press("^(Switch back to legacy plugins|切回旧版插件)$");
      await host.waitFor((ids: string[]) => {
        const a = (window as any).app;
        return ids.every(id => a?.plugins?.plugins?.[id]?._loaded) && !a.plugins.plugins.orbit;
      }, [legacy], { timeout: 18_000, interval: 150, label: "old plugins after handback" });
      await settled();
      const restored = await state();
      console.log("restored", restored);
      assert.deepEqual(restored.loaded, [...legacy].sort());
      assert.deepEqual(JSON.parse(await readFile(keysPath, "utf8")), JSON.parse(keys));
      assert.ok(await host.eval(() => !!(window as any).app.commands.commands["orbit-board:open-board"]));
      assert.ok(!host.consoleErrors.some((error: string) => /existing view type|failed to load plugin/i.test(error)));
    }
  }
} catch (error) {
  console.error("failed", host.consoleErrors.slice(-4));
  if (host.cdp && !host.cdp.closed) {
    console.log("at failure", await host.eval(() => [document.querySelector<HTMLElement>("[data-orbit-transfer]")?.innerText,
      [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].map(d => d.innerText.slice(0, 460)),
      (window as any).app.plugins.plugins["orbit-sync"]?.api?.status?.().state]));
  }
  throw error;
} finally {
  await host.quit();
  await destroyEnv(env.root);
}
