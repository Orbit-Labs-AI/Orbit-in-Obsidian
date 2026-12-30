import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import { serve } from "../../ui/kit/serve.ts";

test("new note previews an existing folder, flags reserved names and offers authors only in a team", { tags: ["document.create-attributed"] }, async t => {
  const server = await serve();
  t.after(() => server.close());
  const chrome = await openChrome();
  t.after(() => chrome.close());
  for (const [lang, theme, width, team] of [["en", "light", 1100, false], ["zh", "dark", 390, true], ["en", "dark", 390, false], ["zh", "light", 1100, true]] as const) {
    const manual = team && width === 390;
    const page = await chrome.page(server.url + "/test/modules/document/page/index.html?lang=" + lang + "&theme=orbit-" + theme + (team ? "&team" : "") + (manual ? "&manual" : ""));
    try {
      await page.size(width, width === 390 ? 844 : 800, width === 390);
      const until = async (what: string, present = true) => {
        for (let step = 0; step < 120; step++) {
          if (await page.run((word: string) => document.body.innerText.includes(word), what) === present) return;
          await page.rest(40);
        }
        assert.fail(what + ": " + await page.run(() => document.body.innerText) + chrome.logs.slice(-4).join("\n"));
      };
      await until(lang === "en" ? "Folder" : "文件夹");
      assert.equal(await page.run(() => !!document.querySelector(".orbit-dialog-title input[type=text]")), true, "a new note gets its name where the title of the dialog stands");
      const act = await page.run(() => {
        const button = document.querySelector<HTMLElement>('.orbit-dialog button[data-tone="main"]')!, body = document.querySelector<HTMLElement>(".orbit-dialog-body")!;
        const here = button.getBoundingClientRect(), home = body.getBoundingClientRect();
        return { left: here.left, middle: (home.left + home.right) / 2 };
      });
      assert.ok(act.left < act.middle, lang + ": the main act stands at the left, got left=" + act.left + " over middle=" + act.middle);
      await page.click(await page.at(".orbit-dialog input[type=text]"));
      const select = () => page.run(() => document.querySelector<HTMLInputElement>(".orbit-dialog input[type=text]")!.select());
      for (const [how, press] of [["Create", async () => page.click(await page.at('.orbit-dialog button[data-tone="main"]'))], ["Enter", () => page.key("Enter")]] as const) {
        await select();
        await page.type("CON");
        await press();
        await until("Windows");
        await page.rest(150);
        assert.equal(await page.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText.split("Windows").length - 1), 1, how + " at once after a reserved name: refused, and the reason stands once");
      }
      await select();
      await page.type(lang === "en" ? "Plan" : "计划");
      await until(lang === "en" ? "Harbour/Plan.md" : "港口/计划.md");
      await until(lang === "en" ? "Harbour" : "港口");
      await until("Windows", false);
      assert.equal(await page.run(() => /合著|co-author/i.test(document.body.innerText)), team);
      assert.equal(await page.run(() => document.querySelector<HTMLInputElement>(".orbit-checkbox input")?.checked ?? null), manual ? false : null);
      if (manual) {
        await until("仅为这篇笔记署名");
        await page.click(await page.at(".orbit-checkbox input"));
        assert.ok(await page.run(() => document.querySelector<HTMLInputElement>(".orbit-checkbox input")!.checked));
      }
      const overflow = await page.run(() => {
        const box = document.querySelector(".orbit-dialog")!.getBoundingClientRect();
        const content = document.querySelector(".orbit-dialog-body")!;
        return Math.max(-box.left, box.right - innerWidth, document.documentElement.scrollWidth - innerWidth, content.scrollWidth - content.clientWidth);
      });
      const shots = process.env["ORBIT_DOCUMENT_SHOTS"];
      if (shots) await writeFile(join(shots, [lang, theme, width].join("-") + ".png"), await page.picture());
      assert.ok(overflow <= 1, lang + " " + width + ": " + overflow + "px overflow");
    } finally { await page.close(); }
  }
});
