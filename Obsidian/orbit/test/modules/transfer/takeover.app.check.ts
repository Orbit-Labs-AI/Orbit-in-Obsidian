import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

const TEAM = [
  "orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify",
  "orbit-sync", "orbit-projects", "orbit-tweet-card", "orbit-split-explorer", "orbit-diagrams",
] as const;

const part = process.argv[2] ?? "all";
const shots = process.argv[3] ?? "/Users/example/.cache/orbit-test/agents/takeover-mend/shots";
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const until = async <T>(test: () => Promise<T> | T, limit: number, every = 100) => {
  const from = Date.now();
  while (Date.now() - from < limit) {
    const got = await Promise.resolve(test()).catch(() => null);
    if (got) return Date.now() - from;
    await sleep(every);
  }
  return null;
};

const PORTS: Record<string, number> = {
  "carrier-closed": 9350, "back-and-week": 9360, "twice-and-drafts": 9370,
  "asleep-and-list": 9380, "refused-and-rollback": 9390, "shots": 9400,
};

async function runPart(name: string) {
  const files = await buildPlugin();
  const env = await createEnv({ basePort: PORTS[name] ?? 9350, devices: [{ name: "mend-" + name, login: "maint" }] });
  const device = env.devices[0] as any;
  const config = join(device.vault, ".obsidian");
  const install = join(config, "plugins", "orbit");
  let host: any = new Host(device, { shots, log: () => {} } as any);

  const list = async () => { try { return JSON.parse(await readFile(join(config, "community-plugins.json"), "utf8")) as string[]; } catch { return null; } };
  const journal = async () => { try { return JSON.parse(await readFile(join(install, "takeover-journal.json"), "utf8")); } catch { return null; } };
  const keys = async () => { try { return JSON.parse(await readFile(join(config, "hotkeys.json"), "utf8")); } catch { return null; } };
  const commits = () => execFileSync("git", ["log", "--oneline", "--all"], { cwd: device.vault, encoding: "utf8" }).trim().split("\n").length;
  const note = async (title: string, limit: number) => {
    const before = commits();
    await host.eval(async (n: string) => { await (window as any).app.vault.create(n, "A line of work."); }, title + ".md");
    return until(() => commits() > before, limit, 250);
  };
  const state = () => host.eval(async () => {
    const { plugins } = (window as any).app;
    await plugins.plugins.orbit?.ready;
    return {
      loaded: Object.keys(plugins.plugins).filter(id => plugins.plugins[id]?._loaded && id.startsWith("orbit")).sort(),
      enabled: [...plugins.enabledPlugins].sort(),
      notices: [...document.querySelectorAll<HTMLElement>(".notice, .orbit-toast, .orbit-toast-card")].map(o => o.innerText.replace(/\s+/g, " ").slice(0, 220)),
    };
  });
  const paused = () => host.eval(() => {
    const info = (window as any).app.plugins.plugins["orbit-sync"]?.api?.status?.();
    return info ? { state: info.state, paused: info.paused } : null;
  });
  const attachCarrier = () => host.eval(() => {
    let active = false;
    (window as any).app.plugins.plugins.orbit.services.setTransferCarrier({
      status: () => ({ available: true, active, kind: "git" }),
      setActive: async (on: boolean) => { active = on; },
    });
  });
  const call = (opName: string, input: object, wait = true) => host.eval(async (opName: string, input: object, wait: boolean) => {
    const kernel = (window as any).app.plugins.plugins.orbit.running.orbit;
    const out = kernel.me.call(kernel.part("transfer").of.operations[opName], input, { press: kernel.press() })
      .then((x: any) => x.out, (error: any) => ({ error: String(error?.message ?? error), code: error?.code }));
    return wait ? out : (out.catch(() => {}), true);
  }, opName, input, wait);
  const settled = async () => {
    let last = "", same = 0;
    await until(async () => { const now = JSON.stringify((await state()).loaded); same = now === last ? same + 1 : 0; last = now; return same >= 4; }, 12_000, 300);
  };
  const handedBack = () => until(async () => (await journal())?.phase === "handed-back", 20_000, 50);

  try {
    await writeFile(join(config, "hotkeys.json"), JSON.stringify({
      "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
      "third-party-plugin:action": [{ modifiers: ["Alt"], key: "e" }],
    }, null, 2));
    writePlugin(install, files);
    await host.launch();
    await host.openVault();
    const got = await host.enablePlugins([...TEAM]);
    assert.deepEqual(got.errors, {}, JSON.stringify(got.errors));
    await host.eval(async () => {
      const { plugins } = (window as any).app;
      await plugins.loadManifests();
      await plugins.enablePluginAndSave("orbit");
      await plugins.plugins.orbit.ready;
    });

    if (name === "carrier-closed") {
      const baseline = await note("BeforeNoCarrier", 45_000);
      assert.ok(baseline !== null, "old sync must commit before");
      const res = await call("takeover", { allowPartial: true });
      assert.equal(res.code, "no-carrier", "real package without carrier must refuse no-carrier: " + JSON.stringify(res));
      const after = await state();
      assert.equal(after.loaded.filter((id: string) => id.startsWith("orbit-")).length, 10, "all 10 legacy plugins stay loaded");
      const nextCommit = await note("AfterNoCarrier", Math.max(20_000, 3 * baseline));
      assert.ok(nextCommit !== null, "old sync keeps committing after refusal");
      console.log("PASS carrier-closed", JSON.stringify({ baseline, nextCommit, code: res.code }));
    }

    if (name === "back-and-week") {
      const baseline = await note("BeforeBack", 45_000);
      assert.ok(baseline !== null, "old sync commits before takeover");
      await attachCarrier();
      const taken = await call("takeover", { allowPartial: true, forceWhenBusy: true });
      assert.equal(taken.ok, true, JSON.stringify(taken));
      const hkDuring = await keys();
      assert.ok(hkDuring["orbit-board:open-board"], "legacy hotkey stays beside new hotkey");
      assert.ok(hkDuring["orbit:board.open"], "new hotkey created");
      hkDuring["orbit:board.open"] = [{ modifiers: ["Alt"], key: "z" }];
      await writeFile(join(config, "hotkeys.json"), JSON.stringify(hkDuring, null, 2));
      await sleep(3_000);
      await call("handback", {}, false);
      assert.ok(await handedBack() !== null, "journal reaches handed-back after 3s verify");
      await settled();
      const after = await state();
      for (const id of TEAM) assert.ok(after.loaded.includes(id), "legacy plugin stayed loaded: " + id);
      const syncInfo = await paused();
      assert.equal(syncInfo?.paused, null, "old sync must not remain paused: " + JSON.stringify(syncInfo));
      const hkAfter = await keys();
      assert.deepEqual(hkAfter["orbit-board:open-board"], [{ modifiers: ["Alt"], key: "z" }]);
      const afterCommit = await note("AfterBack", Math.max(25_000, 3 * baseline));
      assert.ok(afterCommit !== null, "old sync commits again after handback");
      console.log("PASS back-and-week", JSON.stringify({ baseline, afterCommit, loaded: after.loaded.length, sync: syncInfo }));
    }

    if (name === "twice-and-drafts") {
      await host.eval(() => {
        const { app } = window as any;
        app.saveLocalStorage("orbit-decisions-drafts:maint", { replies: { d1: { text: "my unsent words" } } });
      });
      await attachCarrier();
      const taken = await call("takeover", { allowPartial: true, forceWhenBusy: true });
      assert.equal(taken.ok, true);
      const carry = JSON.parse(await readFile(join(install, "takeover-carryover.json"), "utf8"));
      assert.ok(JSON.stringify(carry.localStorage).includes("my unsent words"), "vault-prefixed draft must be carried");
      const answers = await host.eval(async () => {
        const kernel = (window as any).app.plugins.plugins.orbit.running.orbit;
        const op = kernel.part("transfer").of.operations.handback;
        return Promise.all([1, 2].map(() => kernel.me.call(op, {}, { press: kernel.press() }).then((x: any) => x.out.ok)));
      });
      assert.deepEqual(answers.sort(), [false, true], "second concurrent handback must be rejected: " + JSON.stringify(answers));
      assert.ok(await handedBack() !== null);
      await settled();
      const after = await state();
      for (const id of TEAM) assert.ok(after.loaded.includes(id), "missing after twice: " + id);
      console.log("PASS twice-and-drafts", JSON.stringify({ answers, loaded: after.loaded.length }));
    }

    if (name === "asleep-and-list") {
      await attachCarrier();
      const taken = await call("takeover", { allowPartial: true, forceWhenBusy: true });
      assert.equal(taken.ok, true);
      await writeFile(join(config, "community-plugins.json"), JSON.stringify([...TEAM, "orbit"]));
      await host.relaunch();
      await settled();
      const suppressedMs = await until(async () => (await state()).loaded.length === 1 && (await state()).loaded[0] === "orbit", 12_000, 200);
      assert.ok(suppressedMs !== null, "eager startup must suppress returned legacy plugins without calling inspect");
      await writeFile(join(config, "community-plugins.json"), JSON.stringify([...TEAM]));
      await host.relaunch();
      await settled();
      const dev23State = await state();
      for (const id of TEAM) assert.ok(dev23State.loaded.includes(id), "dev.23 list runs legacy plugins: " + id);
      const hk = await keys();
      assert.ok(hk["orbit-board:open-board"], "legacy hotkey intact when dev.23 list arrives");
      console.log("PASS asleep-and-list", JSON.stringify({ suppressedMs, dev23Loaded: dev23State.loaded.length }));
    }

    if (name === "refused-and-rollback") {
      const baseline = await note("BeforeRefused", 45_000);
      assert.ok(baseline !== null);
      await attachCarrier();
      await host.eval(() => { (window as any).app.plugins.plugins["orbit-board"].hasUnsavedWork = () => true; });
      const refused = await call("takeover", { allowPartial: true });
      assert.equal(refused.code, "busy", JSON.stringify(refused));
      assert.equal((await paused())?.paused, null, "refusal must not leave old sync paused");
      const commitAfterRefusal = await note("AfterRefusal", Math.max(25_000, 3 * baseline));
      assert.ok(commitAfterRefusal !== null, "old sync keeps committing after busy refusal");
      await host.eval(() => { (window as any).app.plugins.plugins["orbit-board"].hasUnsavedWork = () => false; });
      const taken = await call("takeover", { allowPartial: true, forceWhenBusy: true });
      assert.equal(taken.ok, true);
      await writeFile(join(install, "takeover-journal.json"), JSON.stringify({ ...(await journal()), phase: "carry-state" }));
      const rolled = await call("recover", { mode: "rollback" });
      assert.equal(rolled.action, "rolled-back", JSON.stringify(rolled));
      await settled();
      const after = await state();
      for (const id of TEAM) assert.ok(after.loaded.includes(id), "missing after rollback: " + id);
      assert.equal((await paused())?.paused, null, "rollback must not leave old sync paused");
      console.log("PASS refused-and-rollback", JSON.stringify({ commitAfterRefusal, loaded: after.loaded.length }));
    }

    if (name === "shots") {
      await mkdir(shots, { recursive: true });
      const setLang = async (lang: string) => {
        await until(async () => (await list())?.includes("orbit"), 10_000);
        await host.eval((l: string) => { window.localStorage.setItem("language", l); }, lang);
        await host.reload();
        const readyMs = await until(() => host.eval(() => Boolean((window as any).app.plugins.plugins.orbit?.running?.orbit)), 25_000, 200);
        assert.ok(readyMs !== null, "orbit did not become ready after reload");
      };
      const capture = async (prefix: string, lang: string, withActiveCarrier = false) => {
        await setLang(lang);
        if (withActiveCarrier) {
          await host.eval(() => {
            let active = true;
            (window as any).app.plugins.plugins.orbit.services.setTransferCarrier({
              status: () => ({ available: true, active, kind: "git" }),
              setActive: async (on: boolean) => { active = on; },
            });
          });
        }
        await until(() => host.eval(() => {
          const btn = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(o => /^(Start|开始使用)$/.test(o.innerText.trim()));
          btn?.click();
          return Boolean(btn);
        }), 5_000);
        await call("open", {}, false);
        await until(() => host.eval(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(o => /Details|详细信息/.test(o.innerText))), 10_000);
        const text = await host.eval(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].map(o => o.innerText.replace(/\s+/g, " ")));
        let backVisibleAt360: boolean | null = null;
        for (const dark of [false, true]) for (const width of [360, 900]) {
          await host.eval((d: boolean) => { (window as any).app.changeTheme(d ? "obsidian" : "moonstone"); }, dark);
          await host.cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 760, deviceScaleFactor: 1, mobile: false });
          await sleep(350);
          if (width === 360 && prefix === "taken") {
            backVisibleAt360 = await host.eval(() => {
              const btn = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(o => /Switch back|切回旧版/.test(o.innerText));
              if (!btn) return false;
              const r = btn.getBoundingClientRect();
              return r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0;
            });
            assert.equal(backVisibleAt360, true, "Handback button must be visible above the fold at 360px");
          }
          await host.screenshot([prefix, lang, dark ? "dark" : "light", width].join("-"));
        }
        console.log("SHOTS", prefix, lang, JSON.stringify({ text, backVisibleAt360 }));
      };
      await capture("preview", "en", false);
      await capture("preview", "zh", false);
      await attachCarrier();
      const taken = await call("takeover", { allowPartial: true, forceWhenBusy: true });
      assert.equal(taken.ok, true);
      await capture("taken", "en", true);
      await capture("taken", "zh", true);
    }
  } finally {
    await host.quit().catch(() => {});
    await destroyEnv(env.root);
  }
}

const parts = part === "all" ? ["carrier-closed", "back-and-week", "twice-and-drafts", "asleep-and-list", "refused-and-rollback", "shots"] : [part];
for (const p of parts) await runPart(p);
