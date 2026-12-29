import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../../e2e/hand.ts";

const shots = process.argv[2];
const session = await openOrbitApp({ name: "system-health", deadlineMs: 150_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
const hand = new Hand(send as never, shots && join(shots, "records-"));
const sign = '[data-status-id="system.status"]';
const dialogSays = (text: string) => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(text);
const maintenance = () => hand.run(async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.open"), { page: "maintenance" });
});
const fit = async (name: string) => {
  for (const width of [360, 1280]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 1, mobile: false });
    await hand.run(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await hand.until("the dialog fits", () => {
      const node = document.querySelector<HTMLElement>(".orbit-dialog");
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      const body = node.querySelector<HTMLElement>(".orbit-dialog-body");
      return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 &&
        body && body.scrollWidth <= body.clientWidth + 1;
    });
    await hand.picture(name + "-" + width);
  }
};

try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  for (const zh of [false, true]) {
    if (zh) {
      await hand.run(() => localStorage.setItem("language", "zh"));
      await session.relaunch();
      await pastFirstPage(hand);
    }
    const lang = zh ? "zh" : "en", title = "private-MARK-" + lang;
    const hasLayout = await hand.run(async (title, dark) => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      app.changeTheme(dark ? "obsidian" : "moonstone");
      app.vault.setConfig("settingsPopoutWindow", false);
      await orbit.me.call(orbit.named("task.create"), { title });
      await orbit.still();
      return orbit.parts().some((part: { id: string }) => part.id === "layout");
    }, title, zh);
    assert.equal(await hand.run(selector => document.querySelectorAll(selector).length, sign), 0);
    const folder = join(session.vault, "Orbit/log");
    const files = (await readdir(folder, { recursive: true })).filter(name => name.endsWith(".jsonl"));
    const filesWithContent = await Promise.all(files.map(async file => ({ file, text: await readFile(join(folder, file), "utf8") })));
    const saved = filesWithContent.find(row => row.text.includes(title))!;
    assert.ok(saved, "the actual task has reached the synthetic vault");
    const file = join(folder, saved.file);
    await writeFile(file, saved.text + "bad-line-MARK\n");
    const review = async () => {
      await maintenance();
      await hand.until("warning in settings", text => document.body.innerText.includes(text), zh ? "有些记录暂时读不了" : "Some records could not be read");
      await hand.picture(lang + "-maintenance");
      await hand.press("the settings route", zh ? "查看原因" : "Review problem");
    };
    if (hasLayout) {
      await hand.until("one status sign", selector => document.querySelectorAll(selector).length === 1, sign);
      await hand.picture(lang + "-sign");
      await hand.run(selector => document.querySelector<HTMLElement>(selector)!.focus(), sign);
      await hand.key("Enter", "Enter", 13);
    } else await review();
    await hand.until("the problem and its effect", dialogSays, zh ? "你做过的修改还在" : "Your work is still there");
    assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText), /MARK|team|member|团队|成员/i);
    await fit(lang + "-problem");
    if (zh && hasLayout) {
      await hand.key("Escape", "Escape", 27);
      await hand.until("close the status dialog", () => !document.querySelector(".orbit-dialog"));
      await review();
      await hand.until("both entries open the same page", dialogSays, "你做过的修改还在");
    }
    await writeFile(file, saved.text);
    await hand.until("the sign clears", selector => !document.querySelector(selector), sign);
    await hand.until("the page recovers", dialogSays, zh ? "记录已恢复" : "Orbit can read the records again");
    assert.equal(await readFile(file, "utf8"), saved.text);
    await hand.picture(lang + "-repaired");
    await hand.key("Escape", "Escape", 27);
    await hand.until("back in the note", () => !document.querySelector(".orbit-dialog"));
    console.log(lang, "system.health-indicator:", hasLayout ? "one sign and keyboard entry" : "settings only (layout not in this package)", "then repair and quiet");
    if (hasLayout && !zh) await maintenance();
    else await hand.until("settings warning clears", () => !/有些记录暂时读不了|Some records could not be read/.test(document.body.innerText));
    await hand.reach("Advanced", label => [...document.querySelectorAll<HTMLElement>(".setting-item-name")].find(node => node.innerText.trim() === label), zh ? "高级" : "Advanced");
    await hand.press("device log", zh ? "打开日志" : "Open log");
    await hand.until("the device log", dialogSays, zh ? "搜索本机日志" : "Search the device log");
    await fit(lang + "-log");
    await hand.reach("search", () => document.querySelector(".orbit-dialog input"));
    await hand.type("not-a-match");
    await hand.until("empty search", dialogSays, zh ? "没有匹配的记录" : "No matching entries");
    await hand.run(() => document.querySelector<HTMLInputElement>(".orbit-dialog input")!.select());
    await hand.type("store.aside");
    await hand.until("recovery in the log", dialogSays, zh ? "记录已恢复，可以正常查看了。" : "Orbit can read the records again.");
    const report = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
    assert.doesNotMatch(report, /MARK|team|member|团队|成员|\(0\)/i);
    assert.match(report, /Copy for a report|复制以便反馈/);
    await hand.picture(lang + "-filtered");
    await hand.key("Escape", "Escape", 27);
    await hand.run(() => (window as any).app.setting.close());
    console.log(lang, "system.diagnostics-log and system.diagnostics-query: Maintenance, Advanced, empty and matching searches");
  }
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
} catch (error) {
  await hand.picture("failure");
  console.log(await hand.run(() => ({
    words: document.body.innerText.slice(-800),
    geometry: [...document.querySelectorAll<HTMLElement>(".orbit-dialog,.orbit-dialog-body,.orbit-dialog-text,.orbit-list")].map(el => [el.className, el.clientWidth, el.scrollWidth]),
    console: (window as any).app.plugins.plugins.orbit?.running?.orbit.problems?.map((p: any) => [p.where, String(p.error)]).slice(-3),
  })));
  throw error;
} finally {
  const { dirGone, allPidsGone } = await session.close();
  assert.ok(dirGone && allPidsGone, "isolated vault and app removed");
}
