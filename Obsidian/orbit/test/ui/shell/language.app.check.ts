import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, otherWindow, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);
const session = await openOrbitApp({ name: "language", deadlineMs: 150_000, seedFiles: { "Alpha.md": "# Alpha 甲\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "language-"));
const ready = () => hand.until("the commands are ready", () => (window as any).app.commands.commands["orbit:task.new"]);
const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const general = (own: boolean) => hand.run(async own => {
  const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
  app.vault.setConfig("settingsPopoutWindow", own);
  await orbit.me.call(orbit.named("config.open"), { page: "general" });
}, own);
const change = (value: string) => hand.run(async value => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": value }, for: "person" });
  await orbit.still();
}, value);
const heading = (pane: Hand) => pane.run(() => document.querySelector(".setting-page-content .orbit-editable-word")?.closest(".setting-page")?.querySelector<HTMLElement>(".setting-page-title")?.innerText);
const switchToChinese = async (pane: Hand) => {
  await pane.until("the language sentence", () => document.querySelector<HTMLElement>(".setting-page-content .orbit-editable-word")?.innerText === "the same language as Obsidian");
  await pane.until("General stops moving", () => !document.querySelector(".setting-page.is-sliding"));
  await pane.run(() => document.querySelector<HTMLElement>(".setting-page-content .orbit-editable-word")!.focus());

  await pane.key("Enter", "Enter", 13);
  await pane.until("the choices", () => document.querySelector('[data-words="Simplified Chinese"]'));

  await pane.run(() => document.querySelector<HTMLElement>('[data-words="Simplified Chinese"]')!.click());
  await pane.until("the chosen language", () => document.querySelector<HTMLElement>(".setting-page-content .orbit-editable-word")?.innerText === "简体中文");
};
const snapshot = () => hand.run(() => {
  const app = (window as any).app;
  const said = (css: string) => document.querySelector<HTMLElement>(css)?.innerText;
  return {
    dialog: said(".orbit-dialog"), menu: said(".orbit-menu"), board: said('[data-type="orbit-board.main"] .orbit-page'), tabs: [...document.querySelectorAll<HTMLElement>(".workspace-tab-header-inner-title")].map(one => one.innerText),
    command: app.commands.commands["orbit:task.new"].name,
    kernel: app.plugins.plugins.orbit.running.orbit.me.say({ en: "English", zh: "中文" }),
    ribbon: [...document.querySelectorAll(".side-dock-ribbon-action")].map(el => el.getAttribute("aria-label")),
    hint: [...document.querySelectorAll<HTMLElement>(".orbit-dialog .cm-placeholder")].map(one => one.textContent).join(" "),
  };
});
await walk(session, hand, "language", ready, [
  ["General in the main window changes its own title", async () => {
    await general(false);
    try {

      assert.equal(await heading(hand), "General");
      await switchToChinese(hand);
      await hand.picture("modal-zh");
      assert.equal(await heading(hand), "通用");

      await hand.until("focus is back in the row", () => document.activeElement?.matches(".orbit-editable-word"));
    } finally {
      await hand.run(() => { (window as any).app.setting.close(); });
      await change("obsidian");
    }
  }],
  ["one switch translates the open board, task, menu, commands and General without discarding the draft", async () => {
    await hand.until("the main window has closed settings", () => !document.querySelector(".modal.mod-settings"));
    await command("board.open");
    await hand.until("the board", () => document.querySelector<HTMLElement>('[data-type="orbit-board.main"] .orbit-page')?.innerText.includes("New task"));
    await command("task.new");
    await hand.until("the new task", () => document.querySelector(".orbit-dialog [data-first]"));
    await hand.type("Alpha 甲");
    const pane = await otherWindow(session, () => general(true), shots && join(shots, "separate-"));
    await pane.until("General in its own window", () => document.querySelector(".setting-page-content .orbit-editable-word"));
    assert.equal(await heading(pane), "General");
    await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog .orbit-editable-word")?.click());
    await hand.until("the task menu", () => document.querySelector(".orbit-menu"));
    const before = await snapshot();

    assert.ok(before.tabs.includes("Today") && before.menu?.includes("In progress") && before.hint?.includes("Say what"));
    assert.ok(before.dialog?.includes("Alpha 甲") && before.board?.includes("New task") && before.ribbon.includes("Open the board"));
    assert.equal(before.kernel, "English");
    const scroll = await pane.run(() => {
      const page = document.querySelector<HTMLElement>(".setting-page-content:has(.orbit-editable-word)")!;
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
    assert.ok(await hand.run(() => document.activeElement?.hasAttribute("data-held-focus")));
    assert.equal(await pane.run(() => document.querySelector<HTMLElement>(".setting-page-content:has(.orbit-editable-word)")!.scrollTop), scroll);
    assert.equal(await heading(pane), "通用");
    await hand.picture("after");
    await pane.picture("after");
    assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Alpha.md")), "# Alpha 甲\n");
    await session.relaunch();
    await ready();
    assert.ok(await hand.run(() => (window as any).app.commands.commands["orbit:task.new"].name.includes("新建任务")));
  }],
]);
