import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { taskPage as copy } from "../../../src/shared/orbit-root.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const source = "Book.md";
const original = "\ufeff# Book\r\n\r\n- [ ] Check the map\r\n\t- [ ] 核对图例\r\n\r\nKeep this.\r\n\r\n| Animal | Count |\r\n| --- | --- |\r\n| Wren | 3 |\r\n\r\n```text\r\n- [ ] Example only\r\n```\r\n";
const session = await openOrbitApp({ name: "task-notes", deadlineMs: 58_000, seedFiles: { [source]: original } });
const { shots } = appCheckArgs();
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "tasks-"));
const ready = () => hand.until("Orbit starts", () => (window as any).app?.plugins?.plugins?.orbit?.running);
const call = (id: string, input: unknown) => hand.run(async (id: string, input: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);
async function show(path: string, mode: string) {
  await hand.run(async (path, mode) => {
    const { workspace, vault } = (window as any).app;
    workspace.leftSplit.collapse();
    workspace.rightSplit.collapse();
    await workspace.getLeaf(false).openFile(vault.getFileByPath(path), { state: { mode } });
  }, path, mode);
}
async function pictures() {
  const body = await readFile(join(session.vault, copy), "utf8");
  const lang = body.includes("待处理") ? "zh" : "en";
  await show(copy, "preview");
  await hand.until("both tasks in reading view", lang => {
    const text = document.querySelector(".markdown-reading-view")?.textContent;
    return text?.includes("Check the map") && text.includes(lang === "zh" ? "待处理" : "Todo");
  }, lang);
  for (const night of [false, true]) {
    await hand.run(night => {
      document.body.classList.toggle("theme-dark", night);
      document.body.classList.toggle("theme-light", !night);
    }, night);
    for (const width of [1440, 760, 360]) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 840, deviceScaleFactor: 1, mobile: false });
      await hand.run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      await hand.picture([lang, night ? "dark" : "light", width].join("-"));
    }
  }
  return lang;
}

await walk(session, hand, "task notes", ready, [
  ["the open editor, the file and a checkbox agree", async () => {
    const { file } = await call("document.ensure-key", { path: source });
    await show(source, "source");
    await hand.until("the editor is ready", () => !!(window as any).app.workspace.activeEditor?.editor);
    const { rows } = await call("task.checkboxes", { file });
    assert.equal(rows.length, 2);
    await hand.run(() => (window as any).app.workspace.activeEditor.editor.replaceRange("Unsaved ", { line: 5, ch: 0 }));
    await call("task.update-checkbox", { file, at: rows[1].at, ticked: true, words: "核对图例和比例尺" });
    assert.equal(await readFile(join(session.vault, source), "utf8"), original.replace("[ ] 核对图例", "[x] 核对图例和比例尺").replace("Keep", "Unsaved Keep"));
    const promoted = await call("task.promote-checkbox", { file, at: rows[0].at, due: "2027-01-04" });
    assert.equal(promoted.line, "written");
    assert.equal((await call("task.open-source", { task: promoted.task })).state, "here");
    await call("task.create", { title: "核对出版日期", description: "Map, legend and scale\n\n~~~\nproof" });
  }],
  ["the marked page in both languages, before and after a restart", async () => {
    await call("task.write-page", {});
    const first = await pictures();
    await hand.run(first => localStorage.setItem("language", first === "zh" ? "en" : "zh"), first);
    await session.keepStored("language");
    await session.relaunch();
    await ready();
    await pastFirstPage(hand);
    await show(source, "source");
    await call("task.write-page", {});
    assert.notEqual(await pictures(), first);
    assert.equal((await call("task.list", {})).tasks.length, 2);
  }],
]);
