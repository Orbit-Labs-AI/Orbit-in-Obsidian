import type { WalkWindow } from "./window.ts";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../app.ts";
import { MOD, pastFirstPage } from "../hand.ts";
import { observe } from "./kit.ts";

declare const window: WalkWindow;

const [tongue, form] = (process.argv[2] ?? "").split("-");
const zh = tongue === "zh", phone = form === "phone", look = phone ? "dark" : "light";
const [width, height] = phone ? [390, 780] : form === "tablet" ? [820, 1180] : [1024, 800];
const size = width + "x" + height;
const name = [tongue, look, size].join("-"), W = (cn: string, en: string) => zh ? cn : en, wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const session = await openOrbitApp({ name: "walk-" + name, deadlineMs: 110000, seedFiles: { ".obsidian/appearance.json": JSON.stringify({ showRibbon: false, theme: look === "dark" ? "obsidian" : "moonstone" }), "Harbour.md": "# Harbour fees\n\nThe **fee** for small boats is 40 crowns a night.\n\n| Boat | Fee |\n| --- | --- |\n| Small | 40 |\n\n- [ ] Ask about winter\n" } });
const { hand, ok, finish } = observe(session);
const cdp = () => session.host.cdp!;
const until = async <A extends unknown[]>(test: (...all: A) => unknown, ...all: A) => {
  for (const end = Date.now() + 6000; Date.now() < end; await wait(70))
    if (await hand.run(test, ...all).catch(() => false))
      return true;
  return false;
};
const shot = async (step: string) => {
  await wait(450);
  await hand.picture(step);
  const seen = await hand.run(() => {
    const box = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .orbit-pdf-dialog, .modal")].at(-1) ?? document.querySelector<HTMLElement>(".orbit-margin-card[data-open], .orbit-page, .orbit-toast-card"), out: string[] = [], words = new Set<string>();
    if (!box)
      return { out, words: [] as string[] };
    for (const one of [box, ...box.querySelectorAll<HTMLElement>("*")]) {
      const r = one.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(one).visibility === "hidden")
        continue;
      let within = one.parentElement, scrolls = false;
      for (; within && within !== document.body; within = within.parentElement)
        if (/auto|scroll|hidden|clip/.test(getComputedStyle(within).overflowX)) {
          scrolls = true;
          break;
        }
      if ((one === box || !scrolls) && (r.right > innerWidth + 1 || r.left < -1))
        out.push(one.className + " " + Math.round(r.left) + ".." + Math.round(r.right));
      for (const node of one.childNodes)
        if (node.nodeType === 3 && /[A-Za-z]{2,}/.test(node.textContent!))
          words.add((node.textContent!).trim().slice(0, 60));
    }
    return { out: out.slice(0, 5), words: [...words] };
  });
  ok(step + ": nothing beyond the window", !seen.out.length, seen.out);
  if (zh)
    console.log("     Latin words: " + JSON.stringify(seen.words).slice(0, 500));
};
const command = (id: string) => hand.run(id => { window.app.commands.executeCommandById(id); }, id);
const middle = (selector: string, words = "") => hand.run((selector: string, words: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length && (one.innerText || one.getAttribute("aria-label") || one.getAttribute("aria-placeholder") || "").includes(words)).at(-1);
  if (!found)
    return null;
  found.scrollIntoView({ block: "nearest" });
  const r = found.getBoundingClientRect();
  return [r.left + Math.min(r.width / 2, 110), r.top + r.height / 2];
}, selector, words) as Promise<[
  number,
  number
] | null>;
const hit = async (selector: string, words = "") => { const at = await middle(selector, words); if (at)
  await hand.click(...at); return Boolean(at); };
const dialog = () => hand.run(() => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1)?.innerText ?? "");
const running = () => until(() => window.app?.workspace?.layoutReady && window.app?.plugins?.plugins?.orbit?.running && window.app.commands.commands["orbit:board.open"]);
const press = async (label: string, words: string) => { try {
  await hand.press(label, words);
  return true;
}
catch (error) {
  return ok(label, false, String(error).slice(0, 300));
} };
const leave = async () => {
  for (let i = 0; i < 4 && await hand.run(() => !!document.querySelector(".orbit-dialog, .modal")); i += 1) {
    await hand.key("Escape", "Escape", 27);
    await wait(350);
  }
};

try {
  await session.launch({ enableOrbit: true });
  const resetFresh = async (setZh: boolean) => {
    await running();
    await hand.run(async (setZh: boolean) => {
      if (setZh) localStorage.setItem("language", "zh");
      const plugin = window.app.plugins.plugins.orbit;
      await window.app.plugins.disablePlugin("orbit");
      await plugin?.close?.();
      await new Promise<void>(resolve => {
        const req = indexedDB.deleteDatabase("orbit:profile");
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    }, setZh);
  };
  if (zh) {
    await resetFresh(true);
    await session.seedGuideOff();
    await session.keepStored("language");
    await session.quit();
    rmSync(join(session.vault, "Orbit-Ob"), { recursive: true, force: true });
    await session.launch({ enableOrbit: true });
  }
  await cdp().send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone });
  if (phone) {
    await resetFresh(false);
    rmSync(join(session.vault, "Orbit-Ob"), { recursive: true, force: true });
    await session.seedGuideOff({ mobile: true });
    const before = await hand.run(() => performance.timeOrigin);
    await hand.run(() => { setTimeout(() => window.app.emulateMobile(true), 0); });
    ok("phone stands", await until((origin: number) => performance.timeOrigin !== origin && Boolean(window.app?.isMobile && window.app.workspace.layoutReady), before));
    await hand.run(async () => { await window.app.plugins.enablePlugin("orbit"); });
  }
  ok("Orbit runs", await running());
  ok("the look", await hand.run((look: string) => document.body.classList.contains("theme-" + look), look));
  await pastFirstPage(hand, "install");
  ok("quiet first-start notice", await until((want: string) => [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].some(one => one.innerText.includes(want)), W("Orbit 有一套自己的外观", "Orbit has a look of its own")));
  if (phone && await until((words: string) => [...document.querySelectorAll<HTMLElement>("button")].some(one => one.innerText.trim() === words), W("这是副本", "Keep as copy"))) {
    await press("this is a copy", W("这是副本", "Keep as copy"));
    await wait(400);
  }
  await shot("1-first");
  await leave();
  await command("orbit:board.open");
  const board = await until(() => !!document.querySelector(".orbit-page-body input"));
  ok("board", board, board ? "" : { stands: await hand.run(() => { const { app } = window, leaves: string[] = []; app.workspace.iterateAllLeaves(leaf => { leaves.push(leaf.view.getViewType()); }); return { leaves: leaves.filter(one => /orbit|empty|markdown/.test(one)), page: document.querySelector<HTMLElement>(".orbit-page")?.innerText.slice(0, 200) ?? null, inputs: [...document.querySelectorAll("input")].map(one => (one.closest("[class]") as HTMLElement).className).slice(0, 6), dialogs: document.querySelectorAll("[role=dialog]").length, notices: [...document.querySelectorAll<HTMLElement>(".notice, .orbit-toast")].map(one => one.innerText) }; }), errors: session.host.consoleErrors.slice(0, 3) });
  await wait(500);
  await hand.clickOn(".orbit-page-body input");
  await hand.type(W("打印港口指南", "Print the harbour guide"));
  await hand.key("Enter", "Enter", 13);
  const title = W("打印港口指南", "Print the harbour guide");
  ok("task on the page", await until((title: string) => [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].some(one => one.innerText.includes(title)), title));
  await shot("2-board");
  await hit(".orbit-list-line[data-kind=row]", title);
  ok("the row opens the dialog", await until(() => !!document.querySelector(".orbit-dialog")));
  await shot("3-task");
  ok("description", await hit(".orbit-dialog *", W("写下具体要求", "Say what exactly")));
  await wait(400);
  await hand.type(W("把 **40 份** 送到售票亭", "Bring **40 copies** to the kiosk"));
  await wait(400);
  ok("description shows", (await dialog()).includes("40"));
  if (phone) {
    await press("all actions", W("更多", "More"));
    await wait(300);
  }
  await press("done", W("完成", "Done"));
  await shot("4-done");
  await leave();
  await hand.run(async () => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath("Harbour.md")); });
  await wait(500);
  await command("orbit:comment.open-new");
  ok("comment window", await until(() => !!document.querySelector(".orbit-dialog .cm-content, .orbit-dialog textarea, .orbit-margin-card[data-open] .cm-content")));
  await wait(300);
  await hand.type(W("**费用**涨到 *45 克朗*", "The **fee** rises to *45 crowns*"));
  await shot("5-draft");
  await hand.key("Enter", "Enter", 13, MOD);
  ok("the comment stands with its bold", await until(() => [...document.querySelectorAll(".orbit-dialog strong, .orbit-margin-card[data-open] strong")].some(one => /费用|fee/.test(one.textContent!))));
  if (phone || !await hand.run(() => !!document.querySelector(".orbit-dialog .orbit-composer, .orbit-margin-card[data-open] .orbit-composer")?.contains(document.activeElement)))
    await hit(".orbit-dialog .orbit-composer .cm-content, .orbit-margin-card[data-open] .orbit-composer .cm-content");
  await wait(200);
  await hand.type(W("确认", "Confirmed"));
  await wait(200);
  await hand.key("Enter", "Enter", 13, MOD);
  ok("reply", await until((word: string) => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-shown, .orbit-margin-card[data-open] .orbit-shown")].some(one => one.innerText.includes(word)), W("确认", "Confirmed")));
  await shot("6-thread");
  await leave();
  await command("orbit:config.open");
  ok("settings", await until(() => !!document.querySelector(".modal.mod-settings, .modal .setting-item, .orbit-setting-item")));
  await wait(500);
  await shot("7-settings");
  ok("the page of features", await hit(".setting-item, .orbit-setting-item", W("功能", "Features")));
  await shot("8-features");
  await hand.run(() => { window.app.setting.close(); });
  await wait(300);
  await leave();
  if (!phone) {
    const target = session.pluginDir.replace(/\.obsidian.*$/, "Saved.pdf");
    await hand.run(target => { const { dialog } = window.require("electron").remote, asked: unknown[] = []; window.asked = asked; Object.defineProperty(dialog, "showSaveDialog", { configurable: true, value: async (_: unknown, options: unknown) => { asked.push(options); return { canceled: false, filePath: target }; } }); }, target).catch(error => ok("the save dialog can be answered", false, String(error)));
    const ids = await hand.run(() => Object.keys(window.app.commands.commands).filter(id => id === "orbit:export.open" || id.startsWith("orbit:") && /pdf/i.test(id)));
    await command(ids[0] ?? "none");
    ok("export dialog", await until(() => !!document.querySelector(".orbit-dialog .orbit-export-page canvas, .orbit-pdf-dialog") && !document.querySelector(".orbit-dialog .orbit-loading-state")), ids);
    await wait(500);
    await shot("9-export");
    for (const one of [W("导出", "Export")])
      ok("nothing lies over " + one, await hand.run((one: string) => {
        const button = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button, .orbit-pdf-dialog button")].filter(b => b.getClientRects().length && b.innerText.trim() === one).at(-1);
        if (!button)
          return false;
        const r = button.getBoundingClientRect();
        return [0.1, 0.5, 0.9].every(x => [0.15, 0.5, 0.85].every(y => { const top = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return top !== null && (button.contains(top) || top.contains(button)); }));
      }, one));
    console.log("     messages now: " + JSON.stringify(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-toast")].map(one => [one.innerText.replace(/\n/g, " "), Math.round(one.getBoundingClientRect().left), Math.round(one.getBoundingClientRect().top)]))));
    ok("Export is pressed", await hit(".orbit-dialog button, .orbit-pdf-dialog button", W("导出", "Export")));
    await wait(3500);
    let bytes = 0;
    try {
      const file = readFileSync(target);
      bytes = file.subarray(0, 5).toString("latin1") === "%PDF-" ? file.length : -1;
    }
    catch (error) {
      console.error(String(error));
    }
    ok("the PDF is where the save dialog said", bytes > 0, { bytes, asked: await hand.run(() => window.asked) });
    await shot("10-exported");
    await leave();
    ok("the task is still done after the export", await hand.run(async () => { const { orbit } = window.app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.list"), { in: "all" })).out.tasks[0]?.status === "done"; }));
  }
  const there = () => hand.run(async (title: string) => { const { orbit } = window.app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.list"), { in: "all" })).out.tasks.some(one => one.title === title); }, title);
  const comes = async (is: boolean) => {
    for (const end = Date.now() + 6000; Date.now() < end; await wait(100))
      if (await there() === is)
        return true;
    return false;
  };
  await command("orbit:board.open");
  await until(() => !!document.querySelector(".orbit-page"));
  await hand.run(async (title: string) => {
    const { orbit } = window.app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("task.list"), { in: "all" });
    await orbit.me.call(orbit.named("detail.open"), { item: out.tasks.find(one => one.title === title)?.key });
  }, title);
  ok("the task opens again", await until(() => !!document.querySelector(".orbit-dialog")));
  await press("all actions", W("更多", "More"));
  await press("delete", W("删除", "Delete"));
  ok("the task is gone", await comes(false));
  ok("trash notice with Undo", await until((words: string) => document.body.innerText.includes(words), W("已移到回收站", "Moved to the trash")));
  await shot("12-deleted");
  await press("restore", W("恢复", "Restore"));
  ok("Restore brings it back", await comes(true));
  await leave();
  const beforeRestart = session.host.consoleErrors;
  await session.relaunch();
  await pastFirstPage(hand, "restart");
  const errors = [...beforeRestart, ...session.host.consoleErrors];
  ok("no error in the console", !errors.length, errors.slice(0, 3));
}
catch (error) {
  ok("walk", false, error);
}
finally {
  await finish();
}
