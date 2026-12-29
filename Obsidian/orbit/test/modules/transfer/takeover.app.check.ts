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
  const close = () => press("^(Later|稍后|Keep the new Orbit|继续使用新版)$");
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
  assert.equal(await host.eval(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(b => /^(Switch|切换)$/.test(b.innerText.trim()))), false);
  await close();
  await host.waitFor(async () => {
    const vault = (window as any).app.vault;
    return JSON.parse(await vault.adapter.read(vault.configDir + "/community-plugins.json")).includes("orbit");
  }, [], { timeout: 10_000, interval: 100, label: "Obsidian saving the enabled list" });
  assert.ok((await list()).includes("orbit"));
  const edition = personal ? "personal" : "team";
  const screen = async (phase: string) => {
    for (const width of [360, 900]) for (const dark of [false, true]) {
      await host.cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 760, deviceScaleFactor: 1, mobile: false });
      await host.eval(async (dark: boolean) => {
        (window as any).app.changeTheme(dark ? "obsidian" : "moonstone");
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      }, dark);
      const shot = [edition, phase, dark ? "dark" : "light", width].join("-");
      assert.ok(await host.screenshot(shot), shot);
      if (phase === "back") assert.ok(await host.eval(() => {
        const b = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(b => /^(Switch back|切换回旧版)$/.test(b.innerText));
        const box = b?.getBoundingClientRect();
        return !!box && box.bottom <= innerHeight && box.right <= innerWidth && box.left >= 0 && box.top >= 0;
      }));
    }
    await host.cdp.send("Emulation.clearDeviceMetricsOverride");
  };
  const oldPush = async (path: string) => {
    await host.eval(async (path: string) => { await (window as any).app.vault.create(path, "Saved before switching."); }, path);
    await host.waitFor((path: string) => (window as any).app.plugins.plugins["orbit-sync"].api.delivery(path) === "pushed", [path],
      { timeout: 19_000, interval: 250, label: "old Sync delivery: " + path });
    const delivered = execFileSync("git", ["show", "collab:" + path], { cwd: join(env.root, "remote.git"), encoding: "utf8", timeout: 6000 });
    assert.ok(delivered.trimEnd().endsWith("Saved before switching."));
    console.log("old Sync delivered", path);
  };
  if (scenario.endsWith("week")) {
    await host.eval((language: string) => localStorage.setItem("language", language), personal ? "zh" : "en");
    await host.reload();
    await host.waitFor(() => !!document.querySelector("[data-orbit-transfer]"), [], { timeout: 10_000 });
    if (!personal) await oldPush("Before.md");
    await host.eval((personal: boolean) => {
      const a = (window as any).app;
      a.saveLocalStorage(personal ? "orbit-ui-draft:choice" : "orbit-decisions-drafts:maint", { text: "Unsent" });
    }, personal);
    const waiting = await state();
    assert.equal(waiting.runtime, false);
    assert.deepEqual(waiting.commands, []);
    assert.deepEqual(waiting.dialogs, []);
    await open();
    await screen("preview");
    await close();
  }
  if (scenario.endsWith("crash")) {
    await host.relaunch();
    await host.waitFor(() => !!document.querySelector("[data-orbit-transfer]"), [], { timeout: 10_000, label: "trusted legacy profile" });
    const trusted = await state();
    assert.deepEqual(trusted.loaded, [...legacy, "orbit"].sort());
    assert.deepEqual(trusted.commands, []);
    for (const when of ["before", "during", "after"]) {
      await proof();
      await settled();
      await host.eval((when: string) => {
        const fs = (window as any).require("node:fs/promises");
        const stop = () => { (window as any).__orbitCut = when; return new Promise(() => {}); };
        const open = fs.open, rename = fs.rename;
        fs.open = (...args: any[]) => when === "before" && /[\\/]\.obsidian[\\/]\.orbit-[a-f0-9]+\.tmp$/.test(args[0]) ? stop() : open(...args);
        fs.rename = async (a: string, b: string) => {
          const match = b.endsWith("community-plugins.json") && a.endsWith(".tmp");
          if (match && when === "during") return stop();
          await rename(a, b);
          if (match && when === "after") return stop();
        };
      }, when);
      await open();
      await press("^(Switch|切换)$");
      await host.waitFor(() => !!(window as any).__orbitCut, [], { timeout: 8000, interval: 25, label: "suspended at " + when });
      process.kill(host.pid, "SIGKILL");
      const beforeRelaunch = await list();
      console.log("SIGKILL", when, beforeRelaunch);
      await host.relaunch();
      console.log("restarted", when, await host.eval(() => ({ trusted: (window as any).app.plugins.isEnabled(), loaded: Object.keys((window as any).app.plugins.plugins) })));
      await host.waitFor(() => !!document.querySelector("[data-orbit-transfer]"), [], { timeout: 10_000, label: "startup after " + when });
      if (when !== "after") {
        assert.deepEqual(beforeRelaunch.sort(), [...legacy, "orbit"].sort());
        const reloaded = await state();
        assert.deepEqual(reloaded.loaded, [...legacy, "orbit"].sort());
        assert.deepEqual(reloaded.commands, []);
        assert.equal(await readFile(keysPath, "utf8"), keys);
      } else assert.deepEqual(beforeRelaunch, ["orbit"]);
    }
  }
  if (!scenario.endsWith("idle")) {
    if (!scenario.endsWith("crash")) {
      await proof();
      await settled();
      await open();
      await press("^(Switch|切换)$");
    }
    await host.waitFor(() => !!(window as any).app?.plugins?.plugins.orbit?.running, [], { timeout: 18_000, interval: 100, label: "awake after the reload" });
    const awake = await state();
    console.log("awake", JSON.stringify(awake).slice(0, 460));
    assert.deepEqual(awake.loaded, ["orbit"]);
    assert.equal(awake.runtime, true);
    assert.deepEqual(await list(), ["orbit"]);
    assert.ok(JSON.parse(await readFile(keysPath, "utf8"))["orbit:board.open"]);
    assert.ok(await host.eval(() => /sync is not running|同步未运行/.test(document.querySelector<HTMLElement>("[data-orbit-transfer]")?.innerText ?? "")));
    await host.eval(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(b => /^(Start|开始使用)$/.test(b.innerText.trim()))?.click());
    if (scenario.endsWith("week")) {
      const readDraft = await host.eval(async (personal: boolean) => {
        const a = (window as any).app, key = personal ? "orbit-ui-draft:choice" : "orbit-decisions-drafts:maint";
        const request = <T,>(r: IDBRequest<T>) => new Promise<T>((done, fail) => {
          r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error);
        });
        const db = await request(indexedDB.open("orbit:profile"));
        try {
          const kept = await request(db.transaction("local").objectStore("local").get("transfer/" + a.appId + "/" + a.vault.configDir + "/previous-plugins"));
          return { found: !!kept?.sources?.includes(key), untouched: a.loadLocalStorage(key)?.text === "Unsent", copied: JSON.stringify(kept).includes("Unsent") };
        } finally { db.close(); }
      }, personal);
      console.log("vault-scoped draft", readDraft);
      assert.deepEqual(readDraft, { found: true, untouched: true, copied: false });
      const git = (...args: string[]) => execFileSync("git", args, { cwd: device.vault, encoding: "utf8", timeout: 6000 });
      const start = git("rev-parse", "HEAD").trim();
      for (let day = 1; day <= 7; day++) {
        await writeFile(join(device.vault, "Week.md"), "Day " + day);
        git("add", "--", "Week.md");
        git("commit", "-qm", "Day " + day, "--", "Week.md");
      }
      git("push", "-q", "origin", "HEAD:collab");
      assert.equal(git("rev-list", "--count", start + "..HEAD", "--", "Week.md").trim(), "7");
      console.log("seven local commits reached the isolated bare repository");
    }
    if (scenario.endsWith("off")) {
      await host.eval(async () => { await (window as any).app.plugins.disablePluginAndSave("orbit"); });
      await host.waitFor(async () => {
        const { vault } = (window as any).app;
        return !JSON.parse(await vault.adapter.read(vault.configDir + "/community-plugins.json")).includes("orbit");
      }, [], { timeout: 10_000 });
      await host.reload();
      assert.deepEqual((await state()).loaded, []);
      await host.eval(async () => { await (window as any).app.plugins.enablePluginAndSave("orbit"); });
      await host.waitFor(async () => {
        const { plugins, vault } = (window as any).app;
        return !!plugins.plugins.orbit?.running && JSON.parse(await vault.adapter.read(vault.configDir + "/community-plugins.json")).includes("orbit");
      }, [], { timeout: 15_000, label: "Orbit back on before the handback" });
      console.log("manual off, restart and re-enable Orbit");
    }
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
      if (scenario.endsWith("week")) await screen("back");
      await press("^(Switch back|切换回旧版)$");
      await host.waitFor((ids: string[]) => {
        const a = (window as any).app;
        return ids.every(id => a?.plugins?.plugins?.[id]?._loaded) && !a.plugins.plugins.orbit;
      }, [legacy], { timeout: 18_000, interval: 150, label: "old plugins after handback" });
      await settled();
      const restored = await state();
      console.log("restored", restored);
      assert.deepEqual(restored.loaded, [...legacy].sort());
      if (scenario.endsWith("week")) {
        assert.equal(await readFile(join(device.vault, "Week.md"), "utf8"), "Day 7");
        if (!personal) await oldPush("After.md");
      }
      assert.deepEqual(JSON.parse(await readFile(keysPath, "utf8")), JSON.parse(keys));
      assert.ok(await host.eval(() => !!(window as any).app.commands.commands["orbit-board:open-board"]));
      assert.ok(!host.consoleErrors.some((error: string) => /existing view type|failed to load plugin/i.test(error)));
    }
  }
} catch (error) {
  console.error("failed", host.consoleErrors.slice(-4));
  if (host.cdp && !host.cdp.closed) {
    console.log("at failure", await host.eval(() => [(window as any).app.plugins.isEnabled(), Object.keys((window as any).app.plugins.plugins), document.querySelector<HTMLElement>("[data-orbit-transfer]")?.innerText,
      [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].map(d => d.innerText.slice(0, 460)),
      (window as any).app.plugins.plugins["orbit-sync"]?.api?.status?.().state]));
  }
  throw error;
} finally {
  await host.quit();
  await destroyEnv(env.root);
}
