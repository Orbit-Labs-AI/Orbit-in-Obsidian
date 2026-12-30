import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { excludedFolders } from "../../../src/contracts/document.ts";
import { mixed } from "../../../scripts/registry/language.ts";
import { Hand, otherWindow, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "language", deadlineMs: 150_000, seedFiles: { "Alpha.md": "# Alpha 甲\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "language-"));
const ready = () => hand.until("the commands are ready", () => (window as any).app.commands.commands["orbit:task.new"]);
const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const settings = (own: boolean, page = "general") => hand.run(async (own, page) => {
  const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
  app.vault.setConfig("settingsPopoutWindow", own);
  await orbit.me.call(orbit.named("config.open"), page ? { page } : {});
}, own, page);
const change = (value: string) => hand.run(async value => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": value }, for: "person" });
  await orbit.still();
}, value);
const heading = (pane: Hand) => pane.run(() => document.querySelector(".setting-page-content .orbit-setting-select")?.closest(".setting-page")?.querySelector<HTMLElement>(".setting-page-title")?.innerText);
const switchToChinese = async (pane: Hand) => {
  await pane.until("the language control", () => document.querySelector<HTMLElement>(".setting-page-content .orbit-setting-select")?.innerText === "Same as Obsidian");
  await pane.until("General stops moving", () => !document.querySelector(".setting-page.is-sliding"));
  await pane.reach("the language control", () => document.querySelector<HTMLElement>(".setting-page-content .orbit-setting-select"));
  await pane.until("the choices", () => [...document.querySelectorAll<HTMLElement>(".orbit-menu .orbit-menu-line")].some(one => one.innerText.trim() === "Simplified Chinese"));
  await pane.reach("Simplified Chinese", () => [...document.querySelectorAll<HTMLElement>(".orbit-menu .orbit-menu-line")].find(one => one.innerText.trim() === "Simplified Chinese"));
  await pane.until("the chosen language", () => document.querySelector<HTMLElement>(".setting-page-content .orbit-setting-select")?.innerText === "简体中文");
};
const snapshot = () => hand.run(() => {
  const app = (window as any).app;
  const said = (css: string) => document.querySelector<HTMLElement>(css)?.innerText;
  return {
    dialog: said(".orbit-dialog"), menu: said(".orbit-menu"), board: said('[data-type="orbit-board.main"] .orbit-page'), tabs: [...document.querySelectorAll<HTMLElement>(".workspace-tab-header-inner-title")].map(one => one.innerText),
    command: app.commands.commands["orbit:task.new"].name, badge: (() => { const one = document.querySelector<HTMLElement>('.orbit-status-item[data-status-id="layout.text-width-status"]'); return one ? one.innerText || one.getAttribute("aria-label") || "" : undefined; })(),
    kernel: app.plugins.plugins.orbit.running.orbit.me.say({ en: "English", zh: "中文" }),
    ribbon: [...document.querySelectorAll(".side-dock-ribbon-action")].map(el => el.getAttribute("aria-label")),
    hint: [...document.querySelectorAll<HTMLElement>(".orbit-dialog .cm-placeholder")].map(one => one.textContent).join(" "),
  };
});
const settled = () => hand.run(async () => {
  await (window as any).app.plugins.plugins.orbit.running.orbit.still();
  for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
});
const pages = [
  ["board.open", "board.main"], ["calendar.open", "calendar.main"], ["decision.open", "decision.list"],
  ["metrics.open", "metrics.main"], ["identity.open", "identity.page"], ["inbox.open", "inbox.main"],
  ["alphaino.open", "alphaino.chat"], ["comment.open-list", "comment.side"],
] as const;

async function readPages(side: "zh" | "en") {
  const mistakes: string[] = [], visited: string[] = [];
  const deviceName = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("identity.get"), {})).out.name as string;
  });
  const versionLine = await hand.run(() => "Orbit " + ((window as any).app.plugins.plugins.orbit.manifest.version as string));
  const check = (page: string, text: string) => {
    assert.ok(text.trim(), "no text on " + page);
    visited.push(page);
    for (const line of text.split("\n")) {
      if ((page === "identity" || page === "identity.page") && line === deviceName) continue;
      if (page === "maintenance" && line === versionLine) continue;
      const copy = page === "files" ? excludedFolders.normal.reduce((words, path) => words.replace(path, ""), line) : line;
      if (mixed(copy, side).length) mistakes.push(page + ": " + line);
    }
  };
  for (const [id, view] of pages) {
    if (!await hand.run(id => Boolean((window as any).app.commands.commands["orbit:" + id]), id)) continue;
    await command(id);
    await hand.until(view, view => (window as any).app.workspace.getLeavesOfType("orbit-" + view).some((leaf: any) => leaf.view.contentEl?.innerText.trim()), view);
    await settled();
    check(view, await hand.run(view => (window as any).app.workspace.getLeavesOfType("orbit-" + view)[0].view.contentEl.innerText as string, view));
  }
  assert.ok(visited.includes("board.main") && visited.includes("inbox.main"));
  await settings(false, "");
  try {
    const entries = await hand.run(() => (window as any).app.setting.activeTab.getSettingDefinitions().flatMap((group: any) => group.items.filter((one: any) => one.type === "page" && one.visible()).map((one: any) => one.id)) as string[]);
    assert.ok(entries.includes("general"));
    for (const id of entries) {
      await settings(false, id);
      await settled();
      await hand.until("the settings page is at rest", () => !document.querySelector(".setting-page.is-sliding"));
      check(id, await hand.run(() => (window as any).app.setting.pageStack.at(-1).page.rootEl.innerText as string));
    }
  } finally {
    await hand.run(() => { (window as any).app.setting.close(); });
  }
  console.log(side + ": checked " + visited.join(", "));
  assert.deepEqual(mistakes, []);
}

await walk(session, hand, "language", ready, [
  ["the idle pages use just the selected language", async () => {
    await readPages("en");
    await change("zh-CN");
    try { await readPages("zh"); } finally { await change("obsidian"); }
  }],
  ["General in the main window changes its own title", async () => {
    await settings(false, "");
    await hand.until("the settings search has received focus", () => document.activeElement?.matches(".orbit-setting-find input, input[type=search]"));
    await hand.run(() => { (window as any).app.setting.openPagePath("orbit", ["general"], true); });
    try {
      assert.equal(await heading(hand), "General");

      await switchToChinese(hand);
      await settled();
      await hand.picture("modal-zh");
      assert.equal(await heading(hand), "通用");


      await hand.until("focus is back in the row", () => document.activeElement?.matches(".orbit-setting-select"));
    } finally {
      await hand.run(() => { (window as any).app.setting.close(); });
      await change("obsidian");
    }
  }],
  ["one switch translates the open board, task, menu, commands and General without discarding the draft", async () => {
    await hand.until("the main window has closed settings", () => !document.querySelector(".modal.mod-settings"));
    await settled();
    await command("board.open");
    await hand.until("the board", () => document.querySelector<HTMLElement>('[data-type="orbit-board.main"] .orbit-page')?.innerText.includes("New task"));
    await settled();
    await command("task.new");
    await hand.until("the new task", () => document.querySelector(".orbit-dialog [data-first]"));
    await hand.type("Alpha 甲");
    const pane = await otherWindow(session, () => settings(true), shots && join(shots, "separate-"));
    await pane.until("General in its own window", () => document.querySelector(".setting-page-content .orbit-setting-select"));
    await pane.until("the page is at rest", () => !document.querySelector(".setting-page.is-sliding"));
    assert.equal(await heading(pane), "General");
    await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog .orbit-editable-word")?.click());
    await hand.until("the task menu", () => document.querySelector(".orbit-menu"));
    const before = await snapshot();
    assert.ok(before.tabs.includes("Today") && before.menu?.includes("In progress") && before.hint?.includes("Say what"));
    assert.ok(before.dialog?.includes("Alpha 甲") && before.board?.includes("New task") && before.ribbon.includes("Open the board"));
    assert.equal(before.kernel, "English");
    assert.match(before.badge ?? "", /px/);
    const scroll = await pane.run(() => {
      const page = document.querySelector<HTMLElement>(".setting-page-content:has(.orbit-setting-select)")!;
      page.style.maxHeight = "120px";
      page.style.overflowY = "auto";
      page.scrollTop = 36;
      return page.scrollTop;
    });
    assert.ok(scroll > 0);
    await hand.run(() => { document.activeElement!.setAttribute("data-held-focus", ""); });
    await hand.picture("before");
    await change("zh-CN");
    await hand.until("the kernel and palette switch", () => (window as any).app.commands.commands["orbit:task.new"].name.includes("新建任务"));
    const after = await snapshot();
    assert.ok(after.tabs.includes("今天") && after.tabs.includes("收件箱") && after.menu?.includes("进行中"));
    assert.ok(after.dialog?.includes("Alpha 甲") && after.hint?.includes("具体要求"));
    assert.ok(after.board?.includes("新建任务") && after.ribbon.includes("打开看板"));
    assert.equal(after.kernel, "中文");
    assert.match(after.badge ?? "", /像素/);
    assert.ok(await hand.run(() => document.activeElement?.hasAttribute("data-held-focus")));
    assert.equal(await pane.run(() => document.querySelector<HTMLElement>(".setting-page-content:has(.orbit-setting-select)")!.scrollTop), scroll);
    assert.equal(await heading(pane), "通用");
    await settled();
    await hand.picture("after");
    await pane.run(() => { document.querySelector<HTMLElement>(".setting-page-content:has(.orbit-setting-select)")!.style.removeProperty("max-height"); });
    await pane.picture("after");
    assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Alpha.md")), "# Alpha 甲\n");
    await session.relaunch();
    await ready();
    assert.ok(await hand.run(() => (window as any).app.commands.commands["orbit:task.new"].name.includes("新建任务")));
  }],
]);
