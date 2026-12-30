// Obsidian Sync settings and private data in the real Obsidian: node test/platform/obsidian-sync/obsidian.app.check.ts [full|startup] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

export const appParts = ["full", "startup"] as const;
const { part, shots: shotsDir } = appCheckArgs(appParts);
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
  });
  const cycle = (turns: number) => host.eval(async (count: number) => {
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
      const arrived = svc.arrived({ path: "Orbit-Ob/log/dev/a.jsonl", bytes: 64, sum: "0".repeat(20) });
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

  await cycle(2);
  const before = await resources(host);
  const turns = 10;
  let lastSnapshot: any = null, last = before;
  const after = { head: Infinity, body: Infinity, dom: Infinity, Nodes: Infinity, JSEventListeners: Infinity };
  for (let turn = 0; turn < turns; turn++) {
    lastSnapshot = await cycle(1);
    last = await resources(host);
    for (const key of ["head", "body", "dom", "Nodes", "JSEventListeners"] as const) after[key] = Math.min(after[key], last[key]);
  }
  const leakedGlobals = last.globals.filter(name => name !== "__obsidianPluginScript" && !before.globals.includes(name));
  assert.deepEqual(leakedGlobals, [], `${mode}: leaked globals`);
  assert.equal(last.syncListeners, before.syncListeners, `${mode}: Obsidian Sync listeners leaked (${before.syncListeners} -> ${last.syncListeners})`);
  console.log(`${mode} resources: before=${JSON.stringify({ head: before.head, body: before.body, dom: before.dom, Nodes: before.Nodes, JSEventListeners: before.JSEventListeners, syncListeners: before.syncListeners })} after=${JSON.stringify({ ...after, syncListeners: last.syncListeners })}`);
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
    ? "这台设备还没有为此仓库设置 Obsidian Sync"
    : "Obsidian Sync is not set up for this vault";
  const expectedBtn = lang === "zh"
    ? "打开 Obsidian Sync 设置"
    : "Open Obsidian Sync settings";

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

async function verifyFirstStart(hand: Hand, lang: "en" | "zh") {
  for (const mode of ["default", "renamed", "wait", "early"] as const) {
    const started = await hand.run(async mode => {
      const app = (window as any).app, plugins = app.plugins, slots = app.internalPlugins.plugins;
      const previous = plugins.plugins.orbit, original = slots.sync;
      await previous?.running?.orbit.still();
      if (previous) await plugins.disablePlugin("orbit");
      await previous?.close();
      await new Promise<void>((resolve, reject) => {
        const deletion = indexedDB.deleteDatabase("orbit:profile");
        deletion.onsuccess = () => resolve();
        deletion.onerror = deletion.onblocked = () => reject(new Error("Could not reset the isolated profile"));
      });
      for (const root of ["Orbit-Ob", "Orbit"]) if (await app.vault.adapter.exists(root)) await app.vault.adapter.rmdir(root, true);
      const waiting = mode === "wait" || mode === "early";
      const types = new Set<string>(original.instance.filter.allowTypes);
      if (mode !== "default") types.add("unsupported");
      const instance = {
        initialized: true, vaultId: "synthetic", getRemoteVaultId: () => "synthetic", version: 1,
        getStatus: mode === "renamed" ? undefined : () => "synced", syncStatus: "Fully synced",
        initial: false, ready: true, syncing: false, error: false, pause: false,
        filter: { allowTypes: types, ignoreFolders: [], allowSyncFile: () => types.has("unsupported") },
        setSyncType(type: string, on: boolean) { if (on) types.add(type); },
        server: { isConnected: () => true, perFileMax: 5_000_000 },
        localFiles: {}, serverFiles: {}, skippedFiles: {}, fileRetry: {}, newServerFiles: waiting ? [{}] : [],
        on: original.instance.on.bind(original.instance), offref: original.instance.offref.bind(original.instance),
        trigger: original.instance.trigger.bind(original.instance),
      };
      const later = window.setTimeout;
      slots.sync = { enabled: true, instance };
      (window as any).restoreFirstStart = () => { slots.sync = original; window.setTimeout = later; };
      if (waiting) window.setTimeout = new Proxy(later, {
        apply(target, receiver, args) {
          if (args[1] === 60_000) args[1] = 750;
          return Reflect.apply(target, receiver, args);
        },
      });
      const begin = performance.now();
      await plugins.enablePlugin("orbit");
      return begin;
    }, mode);
    try {
      if (mode === "early" || mode === "wait") {
        await hand.until("the stalled first download is announced", text => document.body.innerText.includes(text),
          lang === "zh" ? "首次下载暂时停滞" : "The first download stalled");
        await hand.until("Orbit started after the stall: " + mode, () => !!(window as any).app.plugins.plugins.orbit.running);
        await hand.picture("stall-" + mode + "-" + lang);
        if (mode === "wait") {
          await hand.run(() => {
            const instance = (window as any).app.internalPlugins.plugins.sync.instance;
            instance.newServerFiles.length = 0;
            instance.trigger("status-change");
          });
          await hand.until("a settled first download restarts Orbit in solo", () => {
            const plugin = (window as any).app.plugins.plugins.orbit;
            return plugin?.running?.orbit.me.workspace.kind === "solo" && plugin.services.obsidianSync.inspect().phase === "settled";
          });
        }
      }
      await hand.until("Orbit started: " + mode, () => !!(window as any).app.plugins.plugins.orbit.running);
      const result = await hand.run(begin => {
        const plugin = (window as any).app.plugins.plugins.orbit;
        return { ms: Math.round(performance.now() - begin), phase: plugin.services.obsidianSync.inspect().phase,
          warning: !!plugin.shell.host.pageWarning.peek(), workspace: plugin.running.orbit.me.workspace.kind };
      }, started);
      console.log(lang, mode, JSON.stringify(result));
      if (mode === "default" || mode === "renamed") {
        const alone = lang === "zh" ? "只有我使用" : "Only I use it", shared = lang === "zh" ? "还有其他人使用" : "Others use it too";
        const restart = () => hand.run(async () => {
          const { plugins } = (window as any).app, previous = plugins.plugins.orbit;
          await previous.running.orbit.still();
          await plugins.disablePlugin("orbit");
          await previous.close();
          await plugins.enablePlugin("orbit");
          await plugins.plugins.orbit.ready;
        });
        const answer = mode === "default" ? alone : shared;
        const question = async () => {
          await hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); });
          if (await hand.run(() => !!document.querySelector(".orbit-setting-sheet"))) {
            await hand.key("Escape", "Escape", 27);
            await hand.until("welcome dismissed", () => !document.querySelector(".orbit-setting-sheet"));
          }
          await hand.run(() => {
            for (const notice of document.querySelectorAll<HTMLElement>(".notice")) {
              if (!notice.querySelector("button") && notice.textContent?.includes("Obsidian Sync")) notice.click();
            }
          });
          await hand.until("sharing question", word => document.body.innerText.includes(word), answer);
        };
        await question();
        await new Promise(done => setTimeout(done, 320));
        await hand.picture("sharing-" + mode + "-" + lang);
        if (mode === "default") {
          assert.equal(result.warning, false, "the first start is provisional team mode and shows no Sync warning yet");
          await hand.run(word => [...document.querySelectorAll<HTMLElement>(".notice")].find(n => n.innerText.includes(word))!.click(), alone);
          await hand.until("deferred", word => !document.body.innerText.includes(word), alone);
          await restart();
          await question();
        }
        await hand.reach("sharing choice", word =>
          [...document.querySelectorAll<HTMLElement>(".notice button")].find(n => n.innerText.trim() === word), answer);
        await hand.until("choice applied", (word, expected) => !document.body.innerText.includes(word) &&
          (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === expected, answer, mode === "default" ? "solo" : "team");
        await restart();
        const checked = await hand.run(async (word, alone) => {
          const app = (window as any).app, plugin = app.plugins.plugins.orbit, { orbit } = plugin.running;
          if (document.body.innerText.includes(word)) throw new Error("Already answered");
          if (!alone) return { kind: orbit.me.workspace.kind, warning: false };
          const item = (await orbit.me.call(orbit.named("document.ensure-key"), { path: "Note.md" })).out.file;
          await orbit.me.call(orbit.named("comment.create"), { on: { item }, text: "An ordinary discussion" });
          if (!app.vault.getAbstractFileByPath("Collaboration")) await app.vault.createFolder("Collaboration");
          await app.vault.create("Collaboration/store.json", "{}");
          return { kind: orbit.me.workspace.kind, warning: Boolean(plugin.shell.host.pageWarning.peek()) };
        }, answer, mode === "default");
        assert.equal(checked.kind, mode === "default" ? "solo" : "team");
        if (mode === "default") assert.equal(checked.warning, true, "a solo first start warns that Obsidian Sync leaves out other file types");
        if (mode === "default") {
          await hand.until("a new team sign still wins", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
          await hand.run(async () => { const v = (window as any).app.vault; await v.delete(v.getAbstractFileByPath("Collaboration/store.json")); });
        }
        console.log(lang, mode, "sharing answer preserved", checked);
      }
      if (mode === "renamed") assert.equal(result.phase, "unknown");
      if (mode === "wait") {
        assert.equal(result.phase, "settled");
        assert.equal(result.workspace, "solo");
      }
      if (mode === "early") {
        assert.equal(result.workspace, "team");
        const privateWrite = await hand.run(async () => {
          const app = (window as any).app, plugin = app.plugins.plugins.orbit, { orbit, host } = plugin.running;
          const { vault } = app, path = "Private/Island.md";
          if (!vault.getAbstractFileByPath("Private")) await vault.createFolder("Private");
          if (!vault.getAbstractFileByPath(path)) await vault.create(path, "# Island");
          const item = (await orbit.me.call(orbit.named("document.ensure-key"), { path })).out.file;
          const text = "Private before Sync", parts = ["comment", orbit.me.me, "on", item], draft = JSON.stringify(parts);
          await orbit.me.call(orbit.named("editor.set-draft"), { draft, module: "comment", parts, text, preview: text });
          let refused = false;
          try { await orbit.me.call(orbit.named("comment.create"), { on: { item }, text }); }
          catch (error: any) {
            if (error.reason !== "private") throw error;
            refused = true;
          }
          const local = await host.local.keys("private/log/");
          const saved = [...(await host.local.read(local)).values()].join("\n");
          if (!saved.includes(path) || !refused && !saved.includes(text)) throw new Error("Missing private record on the device");
          await orbit.still();
          const marker = await vault.create("Collaboration/store.json", "{}");
          const client = app.internalPlugins.plugins.sync.instance;
          client.newServerFiles.length = 0;
          client.trigger("status-change");
          await plugin.ready;
          const next = plugin.running.orbit;
          const { drafts } = (await next.me.call(next.named("editor.list-drafts"), { module: "comment" })).out;
          const kept = drafts.some((row: any) => row.key === draft && row.preview === text && row.length === text.length);
          for (const folder of (await vault.adapter.list("Orbit-Ob/log")).folders) {
            for (const file of (await vault.adapter.list(folder)).files) {
              const raw = await vault.adapter.read(file);
              if (raw.includes(path) || raw.includes(text)) throw new Error("Private words in shared log");
            }
          }
          await vault.delete(marker);
          return { refused, kept, sent: await vault.adapter.exists("Orbit-Ob/private/log"), workspace: next.me.workspace.kind };
        });
        console.log(lang, "private before team arrival", JSON.stringify(privateWrite));
        assert.ok(!privateWrite.refused || privateWrite.kept);
        assert.equal(privateWrite.sent, false);
        assert.equal(privateWrite.workspace, "team");
      }
    } finally {
      await hand.run(async () => {
        const app = (window as any).app, plugins = app.plugins, plugin = plugins.plugins.orbit, adapter = app.vault.adapter;
        await plugin?.running?.orbit.still();
        await plugins.disablePlugin("orbit");
        await plugin?.close();
        (window as any).restoreFirstStart();
        delete (window as any).restoreFirstStart;
        if (await adapter.exists("Orbit-Ob/team.json")) await adapter.remove("Orbit-Ob/team.json");
        if (await adapter.exists("Orbit/team.json")) await adapter.remove("Orbit/team.json");
      });
    }
  }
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

  if (part !== "startup") await verifyAdapterAndLeakFree(session.host, hand, "desktop");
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
  if (part !== "startup") await verifyAdapterAndLeakFree(session.host, handPhone, "phone");
  await verifySettingsLine(session, handPhone, "phone", "zh");
  await verifyFirstStart(handPhone, "zh");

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
  await verifyFirstStart(phoneEn, "en");
  assert.deepEqual(session.host.consoleErrors, [], "zero console errors across desktop and phone");
  console.log("PASS: obsidian-sync real Obsidian check (desktop + phone, zh + en, light + dark)");
} finally {
  const cleanup = await session.close();
  assert.ok(cleanup.allPidsGone && cleanup.allPortsClosed && cleanup.dirGone, JSON.stringify(cleanup));
}
