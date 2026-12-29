import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const shotsDir = process.argv[2];
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

async function resources(host: { cdp: any; eval: any }) {
  await host.cdp.send("HeapProfiler.collectGarbage");
  await new Promise(r => setTimeout(r, 100));
  await host.cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await host.cdp.send("Performance.getMetrics");
  const counts = await host.eval(() => {
    const syncInst = (window as any).app?.internalPlugins?.plugins?.sync?.instance;
    const syncListeners = syncInst?._ && typeof syncInst._ === "object"
      ? Object.values(syncInst._).reduce((sum: number, list: any) => sum + (Array.isArray(list) ? list.length : 0), 0)
      : 0;
    return {
      head: document.head.childElementCount,
      body: document.body.childElementCount,
      dom: document.querySelectorAll("*").length,
      syncListeners,
      globals: Object.getOwnPropertyNames(window),
    };
  });
  for (const key of ["Nodes", "JSEventListeners"]) {
    counts[key] = metrics.find((m: { name: string; value: number }) => m.name === key).value;
  }
  return counts as { head: number; body: number; dom: number; syncListeners: number; globals: string[]; Nodes: number; JSEventListeners: number };
}

async function verifyAdapterAndLeakFree(
  host: { cdp: any; eval: any },
  hand: Hand,
  mode: "desktop" | "phone",
) {
  await hand.run(async () => {
    const { plugins } = (window as any).app;
    if (!plugins.plugins.orbit) await plugins.enablePlugin("orbit");
  });
  await pastFirstPage(hand);
  await host.cdp.send("Performance.enable");
  await host.eval(async () => {
    const { plugins } = (window as any).app;
    const cur = plugins.plugins.orbit;
    if (plugins.enabledPlugins.has("orbit")) {
      await plugins.disablePluginAndSave("orbit");
    } else if (cur) {
      await plugins.disablePlugin("orbit");
    }
    await cur?.close?.();
    await plugins.enablePlugin("orbit");
    const warm = plugins.plugins.orbit;
    await warm?.ready;
    await plugins.disablePlugin("orbit");
    await warm?.close?.();
  });
  const before = await resources(host);

  const turns = 4;
  const lastSnapshot = await host.eval(async (count: number) => {
    const { plugins } = (window as any).app;
    let last: any = null;
    for (let turn = 0; turn < count; turn++) {
      await plugins.enablePlugin("orbit");
      const current = plugins.plugins.orbit;
      await current?.ready;
      const svc = current?.services?.obsidianSync;
      if (!svc) throw new Error("obsidianSync service was not attached");
      svc.watch(() => {});
      const report = svc.inspect();
      const arrived = svc.arrived({ path: "Orbit/log/dev/a.jsonl", bytes: 64, sum: "0".repeat(20) });
      const firstWait = await svc.waitForFirstDownload({ timeoutMs: 2000 });
      last = {
        mobile: Boolean((window as any).app.isMobile),
        phone: document.body.classList.contains("is-phone"),
        report,
        arrived,
        firstWait,
      };
      await plugins.disablePlugin("orbit");
      await current.close();
      if (current.running || current._loaded || current._children?.length || plugins.plugins.orbit || plugins.enabledPlugins.has("orbit")) {
        throw new Error(`orbit stayed loaded after disable: running=${Boolean(current.running)} loaded=${Boolean(current._loaded)} children=${current._children?.length ?? 0} inPlugins=${Boolean(plugins.plugins.orbit)} inEnabled=${plugins.enabledPlugins.has("orbit")}`);
      }
    }
    return last;
  }, turns);

  const after = await resources(host);
  const leakedGlobals = after.globals.filter(name => name !== "__obsidianPluginScript" && !before.globals.includes(name));
  assert.deepEqual(leakedGlobals, [], `${mode}: leaked globals`);
  assert.equal(after.syncListeners, before.syncListeners, `${mode}: Obsidian Sync listeners leaked (${before.syncListeners} -> ${after.syncListeners})`);
  console.log(`${mode} resources: before=${JSON.stringify({ head: before.head, body: before.body, dom: before.dom, Nodes: before.Nodes, JSEventListeners: before.JSEventListeners, syncListeners: before.syncListeners })} after=${JSON.stringify({ head: after.head, body: after.body, dom: after.dom, Nodes: after.Nodes, JSEventListeners: after.JSEventListeners, syncListeners: after.syncListeners })}`);
  for (const key of ["head", "body", "dom", "Nodes", "JSEventListeners"] as const) {
    assert.ok(after[key] <= before[key], `${mode}: ${key} grew from ${before[key]} to ${after[key]}`);
  }

  assert.equal(lastSnapshot.mobile, mode === "phone");
  assert.equal(lastSnapshot.phone, mode === "phone");
  assert.equal(lastSnapshot.report.phase, "not-set-up");
  assert.notEqual(lastSnapshot.arrived, "yes");
  assert.equal(lastSnapshot.firstWait.reason, "not-set-up");
  assert.equal(lastSnapshot.report.canOpenSettings, true);
  console.log(`${mode}: verified not-set-up, ${turns} clean load/unload cycles (Nodes ${before.Nodes}->${after.Nodes}, Listeners ${before.JSEventListeners}->${after.JSEventListeners})`);
}

async function verifySettingsLine(
  session: Awaited<ReturnType<typeof openOrbitApp>>,
  hand: Hand,
  mode: "desktop" | "phone",
  lang: "zh" | "en",
) {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
    width: mode === "desktop" ? 900 : 360, height: 844, deviceScaleFactor: 1, mobile: mode === "phone",
  });
  await session.host.eval(async () => {
    const { plugins } = (window as any).app;
    if (!plugins.enabledPlugins.has("orbit")) {
      await plugins.enablePlugin("orbit");
    }
    await plugins.plugins.orbit?.ready;
  });
  await pastFirstPage(hand);

  const expectedText = lang === "zh"
    ? "本机还没有为此仓库设置 Obsidian Sync"
    : "Obsidian Sync is not set up for this vault";
  const expectedBtn = lang === "zh"
    ? "打开 Obsidian Sync 设置"
    : "Open Obsidian Sync settings";

  await hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); });
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.open"), { page: "sync" });
  });

  await hand.until(`${mode}/${lang}: sync status line visible`, words => document.body.innerText.includes(words), expectedText);
  await hand.until(`${mode}/${lang}: open sync settings button visible`, words => document.body.innerText.includes(words), expectedBtn);
  const brokenText = await hand.run(() => document.body.innerText.includes("This part could not be shown") || document.body.innerText.includes("这一部分没有显示出来"));
  assert.equal(brokenText, false, `${mode}/${lang}: settings page must have zero broken component placeholders`);

  for (const dark of [false, true]) {
    await hand.run(isDark => {
      (window as any).app.changeTheme(isDark ? "obsidian" : "moonstone");
    }, dark);
    await new Promise(done => setTimeout(done, 250));
    const overflow = await hand.run((texts: string[]) => {
      const bad: string[] = [];
      const nodes = [...document.body.querySelectorAll<HTMLElement>("*")].reverse();
      for (const words of texts) {
        const el = nodes.find(n => n.offsetWidth > 0 && n.innerText?.includes(words));
        if (!el) { bad.push("missing: " + words); continue; }
        const r = el.getBoundingClientRect();
        if (r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.top < 0 || el.scrollWidth > el.clientWidth + 2) {
          bad.push(words + ": " + JSON.stringify(r));
        }
      }
      return bad;
    }, [expectedText, expectedBtn]);
    assert.deepEqual(overflow, [], `${mode}/${lang}/${dark ? "dark" : "light"} overflow`);
    if (shotsDir) {
      await hand.picture(`${mode}-${lang}-${dark ? "dark" : "light"}`);
    }
  }

  if (mode === "desktop" && lang === "en") {
    await hand.press("open Obsidian Sync settings button", expectedBtn);
    await hand.until("Obsidian Sync tab opened", () => (window as any).app.setting.activeTab?.id === "sync");
  }
  await hand.run(() => { (window as any).app.setting.close(); });
  console.log(`${mode}/${lang}: verified truthful Sync and backup settings line in light & dark with zero overflow`);
  await verifyWarning(hand, mode, lang);
}

async function verifyWarning(hand: Hand, mode: string, lang: string) {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("board.open"), { view: { layout: "list" } });
  });
  await hand.until("board list", () => document.querySelector(".orbit-page"));
  const bar = ".orbit-page > .orbit-alert-bar";
  assert.equal(await hand.run(selector => Boolean(document.querySelector(selector)), bar), false);
  try {
    await hand.run(() => {
      const app = (window as any).app;
      const slots = app.internalPlugins.plugins, original = slots.sync;
      const sync = app.plugins.plugins.orbit.services.obsidianSync;
      if (sync.inspect().phase !== "not-set-up") throw new Error("Expected an isolated, unconfigured profile");
      const types = new Set<string>();
      const instance = {
        initialized: true, vaultId: "synthetic", getRemoteVaultId: () => "synthetic",
        getStatus: () => "synced", syncStatus: "Fully synced",
        filter: { allowTypes: types, ignoreFolders: [], allowSyncFile: () => types.has("unsupported") },
        setSyncType(type: string, on: boolean) { if (on) types.add(type); },
      };
      slots.sync = { enabled: true, instance };
      (window as any).restoreSyncFixture = () => { slots.sync = original; };
      sync.refreshOnline();
    });
    await hand.until("local notice and page warning", selector => document.querySelector(selector) && [...document.querySelectorAll(".notice")].some(n => n.textContent?.includes("Obsidian Sync")), bar);
    for (const dark of [false, true]) {
      await hand.run(isDark => { (window as any).app.changeTheme(isDark ? "obsidian" : "moonstone"); }, dark);
      await new Promise(done => setTimeout(done, 350));
      assert.ok(await hand.run(selector => {
        const element = document.querySelector<HTMLElement>(selector)!;
        const box = element.getBoundingClientRect(), button = element.querySelector("button")!.getBoundingClientRect();
        return box.width > 0 && box.left >= 0 && box.right <= innerWidth && button.left >= box.left - 1 &&
          button.right <= box.right + 1 && button.bottom <= innerHeight && element.scrollWidth <= element.clientWidth + 1;
      }, bar), `${mode}/${lang}: the warning and its action fit`);
      await hand.picture(`warning-${mode}-${lang}-${dark ? "dark" : "light"}`);
    }
    await hand.press("enable other types", lang === "zh" ? "开启“同步所有其他文件类型”" : "Turn on “Sync all other types”");
    await hand.until("confirmed switch removes both messages", selector =>
      (window as any).app.internalPlugins.plugins.sync.instance.filter.allowTypes.has("unsupported") &&
      !document.querySelector(selector) && ![...document.querySelectorAll(".notice")].some(n => n.textContent?.includes("Obsidian Sync")), bar);
  } finally {
    await hand.run(() => { (window as any).restoreSyncFixture?.(); delete (window as any).restoreSyncFixture; });
  }
  console.log(`${mode}/${lang}: synthetic switch, real notice, board list and trusted press`);
}

const session = await openOrbitApp({
  name: "obsidian-sync-check",
  deadlineMs: 180_000,
  seedFiles: { "Note.md": "# Synthetic note\n" },
});

try {
  await session.launch({ enableOrbit: true });
  const hand = new Hand(
    (method, params) => session.host.cdp!.send(method, params),
    shotsDir ? join(shotsDir, "sync-") : undefined,
  );

  await verifyAdapterAndLeakFree(session.host, hand, "desktop");
  await verifySettingsLine(session, hand, "desktop", "en");

  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await session.relaunch({ enableOrbit: true });
  const handZh = new Hand(
    (method, params) => session.host.cdp!.send(method, params),
    shotsDir ? join(shotsDir, "sync-") : undefined,
  );
  await verifySettingsLine(session, handZh, "desktop", "zh");

  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
    width: 360,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  const originBefore = await session.host.eval(() => performance.timeOrigin);
  await session.host.eval(() => (window as any).app.emulateMobile(true));
  await session.host.waitFor(
    (origin: number) => performance.timeOrigin !== origin && (window as any).app?.workspace?.layoutReady,
    [originBefore],
    { timeout: 60_000, label: "Obsidian phone emulation" },
  );

  const handPhone = new Hand(
    (method, params) => session.host.cdp!.send(method, params),
    shotsDir ? join(shotsDir, "sync-") : undefined,
  );
  await verifyAdapterAndLeakFree(session.host, handPhone, "phone");
  await verifySettingsLine(session, handPhone, "phone", "zh");

  await handPhone.run(() => { localStorage.setItem("language", "en"); });
  await session.relaunch({ enableOrbit: true });
  const phoneEn = new Hand((method, params) => session.host.cdp!.send(method, params), shotsDir ? join(shotsDir, "sync-") : undefined);
  if (!(await phoneEn.run(() => (window as any).app.isMobile))) {
    const before = await phoneEn.run(() => performance.timeOrigin);
    await phoneEn.run(() => (window as any).app.emulateMobile(true));
    await session.host.waitFor((origin: number) => performance.timeOrigin !== origin && (window as any).app?.workspace?.layoutReady,
      [before], { timeout: 60_000, label: "English phone emulation" });
  }
  await verifySettingsLine(session, phoneEn, "phone", "en");
  assert.deepEqual(session.host.consoleErrors, [], "zero console errors across desktop and phone");
  console.log("PASS: obsidian-sync real Obsidian check (desktop + phone, zh + en, light + dark)");
} finally {
  const cleanup = await session.close();
  assert.ok(cleanup.allPidsGone && cleanup.allPortsClosed && cleanup.dirGone, JSON.stringify(cleanup));
}
