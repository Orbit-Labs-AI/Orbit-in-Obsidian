import { appCheckArgs } from "../../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../../e2e/hand.ts";
import { Touch } from "../../../e2e/touch.ts";

const { shots } = appCheckArgs();
for (const zh of [false, true]) {
  const session = await openOrbitApp({ name: zh ? "system-phone" : "system-computer", deadlineMs: 150_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
  const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
  const hand = new Hand(send as never, shots && join(shots, "records-"));
  const sign = '[data-status-id="system.status"]';
  const dialogSays = (text: string) => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(text);
  const maintenanceRow = (label: string) => [...document.querySelectorAll<HTMLElement>(".setting-item-name")]
    .find(node => node.innerText.trim() === label && node.getClientRects().length);
  const fit = async (name: string) => {
    await hand.until("the dialog fits and Copy is in sight", () => {
      const node = document.querySelector<HTMLElement>(".orbit-dialog");
      const button = [...node?.querySelectorAll("button") ?? []].find(one => /Copy for a report|复制以便反馈/.test(one.innerText));
      const body = node?.querySelector<HTMLElement>(".orbit-dialog-body");
      if (!node || !body || !button) return false;
      const rect = node.getBoundingClientRect(), act = button.getBoundingClientRect();
      const rows = node.querySelector(".orbit-list");
      if (rows && rows.getBoundingClientRect().top < act.bottom) return false;
      return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && body.scrollWidth <= body.clientWidth + 1 &&
        act.top >= rect.top && act.bottom <= rect.bottom && act.height > 0;
    });
    await hand.picture(name);
  };

  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(hand);
    if (zh) {
      await hand.run(() => localStorage.setItem("language", "zh"));
      await new Touch(session).emulate("phone");
      await pastFirstPage(hand);
    } else await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), [], "startup");
    await send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Shanghai" });
    const lang = zh ? "zh" : "en", title = "private-MARK-" + lang;
    const hasStatus = await hand.run(async (title, dark) => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      app.changeTheme(dark ? "obsidian" : "moonstone");
      await orbit.me.call(orbit.named("task.create"), { title });
      await orbit.still();
      return !app.isMobile && orbit.parts().some((part: { id: string }) => part.id === "layout");
    }, title, zh);
    if (zh) {
      const keep = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".notice button")]
        .find(node => /^(这是副本|这是新仓库)$/.test(node.innerText))?.innerText);
      if (keep) {
        await hand.press("keep the phone simulator separate", keep);
        await hand.until("the move notice closes", () => !document.querySelector(".notice button"));
      }
    }
    const still = () => hand.until("the native page has settled", () =>
      !document.getAnimations().some(a => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity));
    assert.equal(await hand.run(selector => document.querySelectorAll(selector).length, sign), 0);
    const folder = join(session.vault, "Orbit-Ob/log");
    const files = (await readdir(folder, { recursive: true })).filter(name => name.endsWith(".jsonl"));
    const filesWithContent = await Promise.all(files.map(async file => ({ file, text: await readFile(join(folder, file), "utf8") })));
    const saved = filesWithContent.find(row => row.text.includes(title))!;
    assert.ok(saved, "the actual task has reached the synthetic vault");
    const file = join(folder, saved.file);
    const label = zh ? "维护" : "Maintenance", warning = zh ? "有些记录暂时读不了" : "Some records could not be read";
    const list = async () => {
      await hand.run(async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        await orbit.me.call(orbit.named("config.open"), {});
      });
      await hand.until("the settings list", maintenanceRow, label);
      await still();
      await hand.run(name => [...document.querySelectorAll<HTMLElement>(".setting-item-name")]
        .find(node => node.innerText.trim() === name)?.scrollIntoView({ block: "center" }), label);
    };
    await list();
    await writeFile(file, saved.text + "bad-line-MARK\n");
    await hand.until("the open settings list shows the problem", (name, words) =>
      [...document.querySelectorAll<HTMLElement>(".setting-item-name")].find(node => node.innerText.trim() === name)
        ?.closest(".setting-item")?.textContent?.includes(words), label, warning);
    await hand.run(name => [...document.querySelectorAll<HTMLElement>(".setting-item-name")]
      .find(node => node.innerText.trim() === name)?.scrollIntoView({ block: "center" }), label);
    await still();
    await hand.picture(lang + "-list");
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), [], "maintenance list");
    if (hasStatus) {
      await hand.run(() => (window as any).app.setting.close());
      await hand.until("one status sign", selector => document.querySelectorAll(selector).length === 1, sign);
      await hand.picture(lang + "-sign");
      await hand.run(selector => document.querySelector<HTMLElement>(selector)!.focus(), sign);
      await hand.key("Enter", "Enter", 13);
      await hand.until("status opens the problem", dialogSays, "Your work is still there");
      await hand.key("Escape", "Escape", 27);
      await hand.until("close the status dialog", () => !document.querySelector(".orbit-dialog"));
      await list();
    } else assert.equal(await hand.run(selector => document.querySelectorAll(selector).length, sign), 0);
    await hand.reach("Maintenance", maintenanceRow, label);
    await hand.until("Maintenance finishes opening", words => {
      const state = [...document.querySelectorAll<HTMLElement>(".orbit-setting-state")]
        .find(node => node.getClientRects().length > 0 && node.innerText.includes(words));
      const button = state?.querySelector<HTMLButtonElement>("button");
      if (!button) return false;
      const { left, top, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }, warning);
    await still();
    await hand.picture(lang + "-maintenance");
    await hand.reach("the problem route", words => {
      const state = [...document.querySelectorAll<HTMLElement>(".orbit-setting-state")]
        .find(node => node.getClientRects().length > 0 && node.innerText.includes(words));
      return state?.querySelector<HTMLButtonElement>("button") ?? null;
    }, warning);
    await hand.until("the problem and its effect", dialogSays, zh ? "你做过的修改还在" : "Your work is still there");
    assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText), /MARK|team|member|团队|成员|unreadable log|日志中的/i);
    await fit(lang + "-problem");
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), [], "problem from settings");
    await writeFile(file, saved.text);
    await hand.until("the sign clears", selector => !document.querySelector(selector), sign);
    await hand.until("the page recovers", dialogSays, zh ? "记录已恢复" : "Orbit can read the records again");
    assert.equal(await readFile(file, "utf8"), saved.text);
    await hand.picture(lang + "-repaired");
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), [], "recovered");
    await hand.key("Escape", "Escape", 27);
    await hand.until("back in the note", () => !document.querySelector(".orbit-dialog"));
    console.log(lang, "system.health-indicator:", hasStatus ? "status bar and settings" : "settings without a status bar", "then repair and quiet");
    await hand.until("settings warning clears", () => !/有些记录暂时读不了|Some records could not be read/.test(document.body.innerText));
    await hand.reach("Advanced settings", () => [...document.querySelectorAll<HTMLButtonElement>(".modal button.orbit-setting-fold")]
      .find(node => node.getClientRects().length && node.getAttribute("aria-expanded") === "false" && /^(Advanced settings|高级设置)/.test(node.innerText.trim())) ?? null);
    await hand.pressRow(zh ? "本机日志" : "Device log");
    await hand.until("the device log", dialogSays, zh ? "搜索本机日志" : "Search the device log");
    await fit(lang + "-log");
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), [], "opening log");
    const local = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const row = (await orbit.me.call(orbit.named("system.recent"), { step: "store.aside", limit: 1 })).out[0];
      return new Date(row.at).toTimeString().slice(0, 8);
    });
    await hand.until("the log uses local time", dialogSays, local);
    await hand.reach("search", () => document.querySelector<HTMLButtonElement>(".orbit-dialog .orbit-page-seek button"));
    await hand.until("the magnifier opened the search", () => document.querySelector(".orbit-dialog .orbit-page-field input"));
    await hand.type("not-a-match");
    await hand.until("empty search", dialogSays, zh ? "没有匹配的记录" : "No matching entries");
    await hand.run(() => document.querySelector<HTMLInputElement>(".orbit-dialog input")!.select());
    await hand.type(local);
    await hand.until("local time finds the record", dialogSays, zh ? "记录已恢复" : "Orbit can read the records again");
    await hand.run(() => document.querySelector<HTMLInputElement>(".orbit-dialog input")!.select());
    await hand.type("store.aside");
    await hand.until("recovery in the log", dialogSays, zh ? "记录已恢复，可以正常查看了。" : "Orbit can read the records again.");
    const report = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
    assert.doesNotMatch(report, /MARK|team|member|团队|成员|\(0\)/i);
    assert.match(report, /Copy for a report|复制以便反馈/);
    await hand.picture(lang + "-filtered");
    await hand.key("Escape", "Escape", 27);
    await hand.until("Escape clears the search", () => document.querySelector<HTMLInputElement>(".orbit-dialog input")?.value === "");
    await hand.key("Escape", "Escape", 27);
    await hand.until("Escape folds the search to its magnifier", () => !document.querySelector(".orbit-dialog .orbit-page-field") && Boolean(document.querySelector(".orbit-dialog .orbit-page-seek button")));
    await hand.key("Escape", "Escape", 27);
    await hand.until("the log has closed", () => !document.querySelector(".orbit-dialog"));
    if (zh) {
      const back = () => hand.reach("Back", () => [...document.querySelectorAll<HTMLElement>(".modal-setting-back-button")].find(node => node.getClientRects().length));
      await still();
      await back();
      await hand.until("back on Maintenance", () => !document.body.innerText.includes("打开日志"));
      await still();
      await back();
      await hand.until("the list is quiet again", () => document.querySelector<HTMLElement>(".orbit-setting-find input")?.offsetWidth && !document.body.innerText.includes("有些记录暂时读不了"));
      await hand.run(() => [...document.querySelectorAll<HTMLElement>(".setting-item-name")]
        .find(node => node.innerText.trim() === "维护")?.scrollIntoView({ block: "center" }));
      await hand.until("Maintenance is visible again", () => {
        const name = [...document.querySelectorAll<HTMLElement>(".setting-item-name")].find(node => node.innerText.trim() === "维护");
        if (!name) return false;
        const { left, top, width, height } = name.getBoundingClientRect();
        return name.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
      await still();
      await hand.picture("zh-quiet");
    }
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), [], "closing the log");
    await hand.run(() => (window as any).app.setting.close());
    await hand.until("the settings window has closed", () => !document.querySelector(".modal.mod-settings"));
    console.log(lang, "system.diagnostics-log and system.diagnostics-query: Maintenance, Advanced, empty and matching searches");
    assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  } catch (error) {
    await hand.picture("failure");
    console.log(await hand.run(() => ({
      words: document.body.innerText.slice(-1100),
      maintenance: [...document.querySelectorAll<HTMLElement>(".setting-item-name")].find(node => /^(Maintenance|维护)$/.test(node.innerText.trim()))?.closest(".setting-item")?.outerHTML.slice(0, 800),
      geometry: [...document.querySelectorAll<HTMLElement>(".orbit-dialog,.orbit-dialog-body,.orbit-dialog-text,.orbit-list")].map(el => [el.className, el.clientWidth, el.scrollWidth]),
      console: (window as any).app.plugins.plugins.orbit?.running?.orbit.problems?.map((p: any) => [p.where, String(p.error)]).slice(-3),
    })));
    throw error;
  } finally {
    const { dirGone, allPidsGone } = await session.close();
    assert.ok(dirGone && allPidsGone, "isolated vault and app removed");
  }
}
