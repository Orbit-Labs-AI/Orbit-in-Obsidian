// The one-click installer on an old vault of one person: Switch and reload leaves every note byte for byte the same, also with old Orbit Sync stopped: node test/e2e/oneclick-switch.app.check.ts [solo|stopped] [folder for pictures]
import { appCheckArgs } from "../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MOD, pastFirstPage } from "./hand.ts";
import { closeAnyModal, fileDigest, markdownDigests, openLegacyVault, pressNamed, trustVault, visibleText, waitAwake, waitFor } from "./walk-kit.ts";

export const appParts = ["solo", "stopped"] as const;
const { part, shots } = appCheckArgs(appParts);
const ALL = ["orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify", "orbit-sync", "orbit-projects", "orbit-tweet-card", "orbit-split-explorer", "orbit-diagrams"];
const legacyIds = part === "stopped" ? ALL : ALL.filter(id => id !== "orbit-sync");
const seeds = {
  "README.md": "# 旧仓库说明\n\n这是一个人旧仓库的合成首页，含中文与标点，不应改变。\n",
  "项目/周会纪要.md": "---\ntitle: 周会纪要\n---\n\n# 周会纪要\n\n- 第一项：核对数据  \n- 第二项：保留原文\n\n最后一行没有换行",
  "项目/待办整理.md": "# 待办\n\n旧插件留下的任务列表：\n1. 周一交报告\n2. 周四复核\n",
};
const vault = await openLegacyVault({ name: "oneclick-" + part, shots, legacyIds, seedFiles: seeds, oldData: ["orbit-board", "orbit-projects"], hotkeys: { "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }] } });
const { hand } = vault;
const dialogText = () => hand.run(() => ([...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length > 0).at(-1)?.innerText ?? "").replace(/\s+/g, " "));
const hasSwitchButton = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "切换并重新加载"));
const openSwitch = async () => {
  await hand.reach("the status-bar transfer item", () => document.querySelector<HTMLElement>("[data-orbit-transfer]"));
  await hand.until("the switch dialog stands", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(one => one.getClientRects().length > 0 && one.innerText.includes("切换 Orbit 插件")));
};
const settingsRowSwitch = (name: string) => {
  const rows = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .setting-item")];
  const row = rows.find(one => one.getClientRects().length > 0 && (one.querySelector(".setting-item-name")?.textContent?.trim() === name || one.innerText.includes(name)));
  return row?.querySelector<HTMLElement>("button.toggle, [role='switch'], .checkbox-container") ?? null;
};

let failed = 0;
try {
  await trustVault(hand);
  await waitFor("the old vault has settled after trust", async () => {
    try {
      return await hand.run(() => Boolean((window as any).app?.plugins?.plugins?.orbit?._loaded) && (Boolean(document.querySelector("[data-orbit-transfer]")) || Boolean((window as any).app?.plugins?.plugins?.orbit?.running)));
    } catch { return false; }
  }, 30_000);
  const asleep = await hand.run(() => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
  assert.equal(asleep, false, "the new Orbit sleeps while old Orbit plugins run");
  const barText = await visibleText(hand);
  assert.ok(barText.includes("新版 Orbit 已暂停") || barText.includes("查看切换方式"), "the status bar says the new Orbit paused: " + barText.slice(0, 300));
  await hand.picture("1-asleep");

  await openSwitch();
  await hand.until("the dialog knows the old plugins", (n: number) => ([...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length > 0).at(-1)?.innerText ?? "").includes("现在运行的是旧版：" + n + " 个插件"), legacyIds.length);
  const intro = await dialogText();
  if (part === "solo") {
    assert.ok(intro.includes("这台设备上没有运行同步服务"), "solo switch dialog says no sync runs here: " + intro.slice(0, 500));
    assert.ok(intro.includes("笔记、旧设置和快捷键都保持不变"), "switch dialog promises notes and settings stay: " + intro.slice(0, 600));
    await hand.until("the Switch and reload button is offered", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "切换并重新加载"));
    await hand.picture("2-switch-dialog");
    const enabled = () => JSON.parse(readFileSync(join(vault.vault, ".obsidian", "community-plugins.json"), "utf8"));
    const before = enabled();
    await hand.run(() => {
      const put = IDBObjectStore.prototype.put, enabled = (window as any).app.plugins.enabledPlugins;
      let changes = 0;
      IDBObjectStore.prototype.put = function (value, key) {
        if (value?.reason === "takeover" && value.path.endsWith("/community-plugins.json")) {
          enabled.add("calendar-" + ++changes);
          if (changes === 2) IDBObjectStore.prototype.put = put;
        }
        return put.call(this, value, key);
      };
    });
    await pressNamed(hand, "Switch and reload", ".orbit-dialog", "切换并重新加载");
    await hand.until("the plugin list in memory has changed but has not reached disk", () => document.querySelector(".orbit-dialog")?.textContent?.includes("插件列表刚刚有变化，请再按一次。"));
    assert.deepEqual(enabled(), before);
    await hand.picture("2-list-changed");
    assert.equal(await hand.run(() => (window as any).app.plugins.enabledPlugins.has("calendar-2")), true, "after two toggles the loaded list still differs from the file");
    await pressNamed(hand, "Switch and reload", ".orbit-dialog", "切换并重新加载");
  } else {
    assert.equal(await hasSwitchButton(), false, "the switch button is held back while old Orbit Sync is busy");
    await hand.until("the dialog says how to turn Orbit Sync off and refresh", () => {
      const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length > 0).at(-1);
      const text = dialog?.innerText ?? "";
      return text.includes("Orbit Sync") && text.includes("关闭 Orbit Sync") && text.includes("刷新");
    });
    const refusal = await dialogText();
    assert.ok(refusal.includes("Orbit Sync"), "the stopped old Orbit Sync is named: " + refusal.slice(0, 700));
    await hand.picture("2-stopped-dialog-explains");
    await pressNamed(hand, "close the switch dialog", ".orbit-dialog", "关闭");
    await hand.until("the switch dialog closes", () => ![...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(one => one.getClientRects().length > 0));

    await hand.key(",", "Comma", 188, MOD);
    await hand.until("Obsidian settings open", () => Boolean(document.querySelector(".modal.mod-settings")));
    await pressNamed(hand, "Community plugins", ".modal.mod-settings", "第三方插件");
    const syncName = JSON.parse(readFileSync(join(vault.vault, ".obsidian", "plugins", "orbit-sync", "manifest.json"), "utf8")).name as string;
    await hand.until("the Orbit Sync plugin row", (name: string) => {
      const rows = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .setting-item")];
      const row = rows.find(one => one.getClientRects().length > 0 && (one.querySelector(".setting-item-name")?.textContent?.trim() === name || one.innerText.includes(name)));
      return Boolean(row?.querySelector("button.toggle, [role='switch'], .checkbox-container"));
    }, syncName);
    await hand.reach("the Orbit Sync toggle", settingsRowSwitch, syncName);
    await hand.until("old Orbit Sync is off", () => {
      const app = (window as any).app;
      return !app.plugins.enabledPlugins.has("orbit-sync") && !app.plugins.plugins["orbit-sync"]?._loaded;
    });
    await hand.picture("3-old-sync-off");
    await closeAnyModal(hand);
    await hand.until("Obsidian settings close", () => !document.querySelector(".modal.mod-settings"));
    await openSwitch();
    await hand.until("the dialog now offers Switch and reload", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "切换并重新加载"));
    const readyText = await dialogText();
    assert.ok(readyText.includes("现在运行的是旧版：9 个插件"), "dialog now counts 9 running old plugins: " + readyText.slice(0, 500));
    await hand.picture("4-stopped-dialog-ready");
    await pressNamed(hand, "Switch and reload", ".orbit-dialog", "切换并重新加载");
  }
  await waitAwake(hand, "orbit:board.open");
  await pastFirstPage(hand, "install");
  await hand.until("the switch dialog is gone", () => ![...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(one => one.getClientRects().length > 0) || !document.querySelector(".orbit-dialog"));
  await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.still(); });
  await hand.picture("5-awake");

  const state = await hand.run(() => {
    const app = (window as any).app;
    return {
      running: Boolean(app.plugins.plugins.orbit?.running),
      enabled: [...app.plugins.enabledPlugins].sort(),
      loaded: Object.keys(app.plugins.plugins).filter((id: string) => app.plugins.plugins[id]?._loaded).sort(),
      workspace: app.plugins.plugins.orbit.running.orbit.me.workspace.kind,
    };
  });
  assert.equal(state.running, true, "the new Orbit is awake after Switch and reload: " + JSON.stringify(state));
  assert.deepEqual(state.enabled, ["orbit"], "only the new Orbit is enabled after the switch: " + JSON.stringify(state));
  assert.deepEqual(state.loaded, ["orbit"], "only the new Orbit is loaded after the switch: " + JSON.stringify(state));
  assert.equal(state.workspace, "solo", "the old vault of one person is a solo workspace");

  assert.deepEqual(markdownDigests(vault.vault), vault.digestsBefore, "every note is byte for byte the same after the switch");
  for (const id of Object.keys(vault.oldDataBefore)) assert.equal(fileDigest(join(vault.vault, ".obsidian", "plugins", id, "data.json")), vault.oldDataBefore[id], "old plugin data stays untouched: " + id);
  const hotkeys = JSON.parse(readFileSync(join(vault.vault, ".obsidian", "hotkeys.json"), "utf8")) as Record<string, unknown>;
  assert.ok(Array.isArray(hotkeys["orbit-board:open-board"]), "the old hotkey stays in the file");
  assert.ok(Array.isArray(hotkeys["orbit:board.open"]), "the mapped hotkey is added: " + JSON.stringify(Object.keys(hotkeys)));
  const errors = vault.host.consoleErrors.filter(one => /orbit/i.test(String(one)));
  assert.deepEqual(errors.slice(0, 3), [], "no Orbit console errors after the switch");
  console.log("PASS oneclick-switch " + part + ": one-click installer, Switch and reload; only orbit runs; notes byte for byte identical; old data untouched");
} catch (error) {
  failed = 1;
  console.log("FAIL " + ((error as Error)?.stack ?? error));
  await hand.failure("oneclick-" + part, error).catch(() => {});
} finally {
  await vault.close().catch(error => { failed = 1; console.log("FAIL cleanup: " + String(error)); });
}
process.exit(failed ? 1 : 0);
