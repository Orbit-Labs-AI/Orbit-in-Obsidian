import { closeModals, untilLong, type Stage } from "../kit.ts";
import { paths, notes, TODAY } from "../story.ts";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

async function applyMobile(stage: Stage, mobile: boolean, width: number, height: number): Promise<void> {
  const isMobileNow = await stage.hand.run(() => Boolean((window as any).app?.isMobile)).catch(() => false);
  if (isMobileNow !== mobile) {
    await stage.hand.run((m: boolean) => {
      setTimeout(() => { const a = (window as any).app; if (a && a.isMobile !== m) a.emulateMobile(m); }, 0);
    }, mobile).catch(() => {});
    await untilLong(stage, "mobile mode settled " + mobile, () => stage.hand.run((m: boolean) => {
      const a = (window as any).app;
      return Boolean(a && a.isMobile === m && a.plugins && a.workspace?.layoutReady);
    }, mobile).catch(() => false), 30_000);
  }
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  await stage.still();
}

async function cleanFirstStart(stage: Stage, mobile: boolean, width: number, height: number): Promise<void> {
  await closeModals(stage).catch(() => {});
  await applyMobile(stage, mobile, width, height);
  const appJsonPath = join(stage.session.vault, ".obsidian", "app.json");
  let appJson: Record<string, unknown> = {};
  try { appJson = JSON.parse(await readFile(appJsonPath, "utf8")); } catch {}
  const curIgn = Array.isArray(appJson["userIgnoreFilters"]) ? appJson["userIgnoreFilters"] as string[] : [];
  appJson["userIgnoreFilters"] = Array.from(new Set([...curIgn, "Orbit-Ob/"]));
  await writeFile(appJsonPath, JSON.stringify(appJson));
  const appearancePath = join(stage.session.vault, ".obsidian", "appearance.json");
  let appearance: Record<string, unknown> = { showRibbon: false, theme: "moonstone" };
  try { appearance = { ...appearance, ...JSON.parse(await readFile(appearancePath, "utf8")) }; } catch {}
  appearance["cssTheme"] = "";
  await writeFile(appearancePath, JSON.stringify(appearance));
  await stage.hand.run(async (profile: string) => {
    const { plugins, workspace } = (window as any).app, plugin = plugins.plugins.orbit;
    await plugin?.running?.orbit?.still?.();
    workspace.iterateAllLeaves((leaf: any) => { if (leaf.getRoot() === workspace.rootSplit || /^orbit/.test(leaf.view.getViewType())) leaf.detach(); });
    await plugins.disablePlugin("orbit");
    await plugin?.close?.();
    for (const { name } of await indexedDB.databases()) if (name === profile || name?.startsWith("seat:")) await new Promise<void>((done, failed) => {
      const asking = indexedDB.deleteDatabase(name);
      asking.onsuccess = () => done();
      asking.onerror = () => failed(asking.error);
    });
  }, "orbit:profile");
  const vaultDir = stage.session.vault;
  for (const one of await readdir(vaultDir)) if (one !== ".obsidian") await rm(join(vaultDir, one), { recursive: true, force: true });
  for (const [path, text] of Object.entries(notes(stage.language))) {
    await mkdir(dirname(join(vaultDir, path)), { recursive: true });
    await writeFile(join(vaultDir, path), text);
  }
  const before = await stage.hand.run(async (language: string, at: number) => {
    localStorage.setItem("language", language);
    localStorage.setItem("orbit-pictures-clock", String(at));
    const app = (window as any).app, { vault } = app;
    vault.setConfig("cssTheme", "");
    if (app.customCss) {
      await app.customCss.readThemes?.();
      app.customCss.setTheme?.("");
      await app.customCss.loadTheme?.();
    }
    vault.setConfig("cssTheme", "");
    vault.setConfig("settingsPopoutWindow", false);
    vault.setConfig("userIgnoreFilters", Array.from(new Set([...(vault.getConfig("userIgnoreFilters") || []), "Orbit-Ob/"])));
    const t = performance.timeOrigin;
    setTimeout(() => location.reload(), 0);
    return t;
  }, stage.language, Date.parse(TODAY));
  await untilLong(stage, "window reloaded without finish-start", () => stage.hand.run((t: number) => {
    const a = (window as any).app;
    return performance.timeOrigin !== t && Boolean(a?.plugins && a.workspace?.layoutReady);
  }, before).catch(() => false), 40_000);
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  await stage.hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  const dialogUp = () => stage.hand.run(() => {
    const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(e => e.getClientRects().length).at(-1);
    return !!dlg && !!dlg.querySelector(".orbit-setting-sheet") && /Orbit/.test(dlg.innerText);
  }).catch(() => false);
  const firstOpen = await untilLong(stage, "first window dialog open on fresh enable", dialogUp, 20_000).then(() => true).catch(() => false);
  if (!firstOpen) {
    await stage.call("config.update", { for: "device", set: { "system.module-guides": true } });
    await stage.hand.run(async () => {
      const { plugins } = (window as any).app;
      await plugins.disablePlugin("orbit");
      await plugins.enablePlugin("orbit");
    });
    await untilLong(stage, "first window dialog open", dialogUp, 30_000);
  }
  await stage.still();
}

async function prepareBackdrop(stage: Stage, reportPath: string, homeFolder: string, mobile: boolean, width: number, height: number): Promise<void> {
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  await stage.hand.run((mobile: boolean) => {
    const { app } = window as any;
    app.vault.setConfig("showInlineTitle", true);
    if (!mobile) {
      app.workspace.leftSplit?.expand?.();
      app.workspace.rightSplit?.collapse?.();
    }
  }, mobile);
  await stage.openNote(reportPath, "preview");
  if (!mobile) {
    await untilLong(stage, "file explorer shows story folder", () => stage.hand.run((home: string) => [...document.querySelectorAll<HTMLElement>(".nav-folder-title")].some(t => t.getAttribute("data-path") === home), homeFolder).catch(() => false), 10_000);
    for (let turn = 0; turn < 5; turn += 1) {
      const tidy = await stage.hand.run((home: string) => {
        let wrong = 0;
        for (const t of document.querySelectorAll<HTMLElement>(".nav-folder-title")) {
          const p = t.getAttribute("data-path") ?? "", f = t.closest(".nav-folder");
          if (!f || !t.getClientRects().length) continue;
          if (p === home && f.classList.contains("is-collapsed")) { t.click(); wrong++; }
          else if (p.startsWith(home + "/") && !f.classList.contains("is-collapsed")) { t.click(); wrong++; }
        }
        return wrong;
      }, homeFolder);
      await stage.still();
      if (tidy === 0) break;
    }
  }
  await stage.hand.run(() => {
    for (const el of document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .markdown-preview-view, .workspace-leaf.mod-active .cm-scroller")) el.scrollTop = 0;
    const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content");
    if (view) view.scrollTop = 0;
  });
  await stage.still();
  await stage.hand.run(() => {
    for (const el of document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .markdown-preview-view, .workspace-leaf.mod-active .cm-scroller")) el.scrollTop = 0;
  });
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  await stage.still();
  await stage.hand.until("first window still up", () => {
    const d = document.querySelector<HTMLElement>(".orbit-dialog .orbit-setting-sheet");
    return !!d && d.getClientRects().length > 0;
  });
  await stage.hand.run(({ homeFolder, mobile }: { homeFolder: string; mobile: boolean }) => {
    for (const n of document.querySelectorAll<HTMLElement>(".notice")) n.remove();
    const { app } = window as any;
    const worn = app.customCss?.theme ?? app.vault.getConfig("cssTheme") ?? "";
    if (worn !== "") throw new Error("theme is still worn: " + worn + " (expected Obsidian default theme, not Orbit)");
    for (const el of document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .markdown-preview-view, .workspace-leaf.mod-active .cm-scroller")) el.scrollTop = 0;
    if (!mobile) {
      const titles = [...document.querySelectorAll<HTMLElement>(".nav-folder-title")];
      const home = titles.find(t => t.getAttribute("data-path") === homeFolder)?.closest(".nav-folder");
      if (!home || home.classList.contains("is-collapsed")) throw new Error("story folder is not expanded");
      for (const t of titles) {
        const p = t.getAttribute("data-path") ?? "";
        if (p.startsWith(homeFolder + "/") && !t.closest(".nav-folder")?.classList.contains("is-collapsed")) throw new Error("subfolder is expanded: " + p);
      }
    }
  }, { homeFolder, mobile });
  await stage.still();
  await stage.hand.until("report title above first window", (path: string) => {
    const preview = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .markdown-preview-view");
    const title = preview?.querySelector<HTMLElement>(".inline-title");
    const dialog = document.querySelector<HTMLElement>(".orbit-dialog");
    if (!preview || !title || !title.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || !dialog || title.innerText.trim() !== path.split("/").at(-1)!.replace(/\.md$/, "")) return false;
    const r = title.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= preview.getBoundingClientRect().top && r.bottom <= dialog.getBoundingClientRect().top;
  }, reportPath);
}

export default async function firstWindow(stage: Stage): Promise<void> {
  const at = paths(stage.language);
  await cleanFirstStart(stage, false, 750, 640);
  await prepareBackdrop(stage, at.report, at.home, false, 750, 640);
  await stage.shot("first-window-computer", { x: 0, y: 0, width: 750, height: 640 });

  await closeModals(stage).catch(() => {});
  await cleanFirstStart(stage, true, 390, 640);
  await prepareBackdrop(stage, at.report, at.home, true, 390, 640);
  await stage.shot("first-window-phone", { x: 0, y: 0, width: 390, height: 640 });

  await stage.hand.run(() => {
    const app = (window as any).app;
    if (app.isMobile) setTimeout(() => app.emulateMobile(false), 0);
  }).catch(() => {});
}
