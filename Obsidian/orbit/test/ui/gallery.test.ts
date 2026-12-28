import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stock } from "../../src/ui/stock.ts";
import { codeOf } from "./gallery/code.ts";
import { openChrome } from "./kit/chrome.ts";
import { oneFile } from "./kit/one-file.ts";

type Book = { orbit: { errors: string[]; settings: Record<"page" | "language" | "theme", { value: string }> } };

test("the gallery is one file that opens from the disk, finds by purpose, and draws every page in both languages", async () => {
  const folder = mkdtempSync(join(tmpdir(), "orbit-gallery-")), file = join(folder, "index.html"), page = oneFile();
  assert.equal(/<(?:link|script)[^>]+(?:href|src)=(?!"data:)/.test(page), false, "it loads nothing beside itself");
  writeFileSync(file, page);
  const chrome = await openChrome();
  try {
    const screen = await chrome.page(`file://${file}`);
    await screen.size(1100, 800);
    for (let turn = 0; turn < 100 && !await screen.run(() => "orbit" in window).catch(() => false); turn += 1) await new Promise(done => setTimeout(done, 50));
    await screen.click(await screen.at(".gallery-find"));
    await screen.type("就地修改");
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".gallery-entry")].map(entry => entry.firstChild!.textContent)), ["可改词"]);
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => [location.hash, document.querySelector(".gallery-name")!.firstChild!.textContent, document.querySelector(".gallery-code")!.textContent!.startsWith("sentence(")]), ["#editable-word", "可改词", true]);
    const drawn = await screen.run(async (ids: string[]) => {
      const { settings, errors } = (window as unknown as Book).orbit, empty: string[] = [];
      for (const language of ["en", "zh"]) for (const id of ["start", "rules", "whole", ...ids]) {
        settings.language.value = language; settings.page.value = id;
        await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
        const stage = document.querySelector(".gallery-stage")!, grounds = [...stage.querySelectorAll(".gallery-ground")];
        if (!stage.textContent!.trim() || grounds.some(ground => !ground.querySelector(".orbit-root")?.childElementCount)) empty.push(`${language} ${id}`);
      }
      return { empty, errors: errors.splice(0) };
    }, stock.map(one => one.declaration.id));
    assert.deepEqual(drawn, { empty: [], errors: [] });
    assert.deepEqual(chrome.logs, []);
  } finally { await chrome.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("the code below an example is what a session writes, without the box that lines it up", () => {
  const createElement = (..._: unknown[]) => null, Button = {}, nothing = () => {}, line = (...kids: unknown[]) => kids;
  assert.equal(codeOf(() => line(createElement(Button, { label: ["保存", "Save (all)"], onPress: nothing }), createElement("div", null))), 'h(Button, { label: ["保存", "Save (all)"], onPress })');
});
