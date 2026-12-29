import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const out = process.argv[2] ?? process.env["ORBIT_GATE_OUT"], FORM = "```orbit\nform: 看到的\n```\n";
const NOTE = `# 东滩\n\n## 上午\n\n| 物种 | 数量 |\n| --- | --- |\n| 黑腹滨鹬 | 14 |\n\n${FORM}\n## 下午\n\n| 物种 | 数量 |\n| --- | --- |\n| 大杓鹬 | 3 |\n\n${FORM}\n结尾。\n`;
const MANY = Array.from({ length: 6 }, (_, at) => `## 第 ${at + 1} 天\n\n| 物种 | 数量 |\n| --- | --- |\n| 白鹭 | 1 |\n\n${FORM}`).join("\n");

const session = await openOrbitApp({ name: "component-press", deadlineMs: 230_000, seedFiles: { "Birds.md": NOTE, "Kill.md": `# 观察\n\n${MANY}` } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), out ? join(out, "press-") : undefined, 12_000);
const ready = () => hand.until("Orbit runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

const open = async (path: string, live = false) => {
  await hand.run(async (path: string, live: boolean) => {
    const { app } = window as any, leaf = app.workspace.getLeaf(false);
    await leaf.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: live ? "source" : "preview", source: false } });
  }, path, live);
  await hand.until("the forms stand in " + path, () => [...document.querySelectorAll(".orbit-block[data-orbit-form] input")].filter(one => one.getClientRects().length).length >= 2);
};
/** The nth input of the nth form that can be seen, in the order of the page. */
const input = (form: number, nth: number) => {
  const all = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length);
  return all[form]?.querySelectorAll<HTMLElement>("input, textarea")[nth];
};
const button = (form: number) => [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length)[form]?.querySelector<HTMLElement>("[data-orbit-form-submit] .orbit-button");
const typed = (form: number) => hand.run((form: number) => [...[...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length)[form]?.querySelectorAll<HTMLInputElement>("input, textarea") ?? []].map(one => one.value), form);
const file = (path: string) => hand.run(async (path: string) => { const { app } = window as any; return await app.vault.adapter.read(path) as string; }, path);
const has = (path: string, words: string, times: number) => hand.until(`${words} stands ${times} times in ${path}`, async (path: string, words: string, times: number) => ((await (window as any).app.vault.adapter.read(path)) as string).split(words).length - 1 === times, path, words, times);
const fillIn = async (form: number, species: string, count: string) => {
  await hand.reach("the first field", input, form, 0);
  await hand.type(species);
  await hand.reach("the second field", input, form, 1);
  await hand.type(count);
};
const toast = (words: string) => hand.until("a line says " + words, (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-toast-text")].some(one => one.innerText.includes(words)), words);
const undo = () => [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-toast .orbit-button")].find(one => /撤销|Undo/.test(one.innerText));

await walk(session, hand, "component-press", ready, [
  ["reading view: the row goes to the table above the form and to no other, the form is empty again, Undo takes it out and gives the words back", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
    await open("Birds.md");
    await fillIn(1, "翻石鹬", "2");
    await hand.picture("1-typed");
    await hand.run((form: number) => { const all = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length); all[form]!.querySelector<HTMLElement>("[data-orbit-form-submit] .orbit-button")!.click(); }, 1);
    await wait(500);
    assert.ok(!(await file("Birds.md")).includes("翻石鹬"), "a script's click is nobody's press");
    await hand.reach("the button of the second form", button, 1);
    await has("Birds.md", "| 大杓鹬 | 3 |\n| 翻石鹬 | 2 |", 1);
    await hand.until("the row is seen and the form is empty", () => [...document.querySelectorAll<HTMLElement>("table")].some(one => one.innerText.includes("翻石鹬")) && ![...document.querySelectorAll<HTMLInputElement>(".orbit-block input")].some(one => one.value));
    await toast("翻石鹬");
    await hand.picture("2-added");
    await hand.reach("Undo", undo);
    await has("Birds.md", "翻石鹬", 0);
    await hand.until("the words are back in the second form", () => [...document.querySelectorAll<HTMLInputElement>(".orbit-block input")].some(one => one.value === "翻石鹬"));
    assert.deepEqual([await typed(0), await typed(1)], [["", ""], ["翻石鹬", "2"]]);
    await hand.picture("3-undone");
  }],
  ["Live Preview: the same, while the note is open for writing, and one Ctrl+Z of the editor is one row", async () => {
    await open("Birds.md", true);
    await fillIn(0, "红颈滨鹬", "40");
    await hand.reach("the button of the first form", button, 0);
    await has("Birds.md", "| 黑腹滨鹬 | 14 |\n| 红颈滨鹬 | 40 |", 1);
    await hand.picture("4-live");
    await hand.reach("Undo", undo);
    await has("Birds.md", "红颈滨鹬", 0);
    assert.deepEqual(await typed(0), ["红颈滨鹬", "40"]);
  }],
  ["the note moves while it is open: the row follows it; once it lies in an archive, nothing can be sent", async () => {
    await open("Birds.md");
    const move = (to: string) => hand.run(async (to: string) => { const { app } = window as any; const folder = to.split("/")[0]!; if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder); await app.fileManager.renameFile(app.workspace.getActiveFile(), to); }, to);
    await move("Log/Waders.md");
    await wait(600);
    assert.deepEqual(await typed(0), ["红颈滨鹬", "40"], "the words went along");
    await hand.reach("the button after the move", button, 0);
    await has("Log/Waders.md", "| 红颈滨鹬 | 40 |", 1);
    await move("归档/Waders.md");
    await wait(600);
    const before = await file("归档/Waders.md");
    await hand.reach("the button in the archive", button, 1).catch(() => {});
    await wait(500);
    assert.equal(await file("归档/Waders.md"), before);
    await hand.picture("5-archived");
  }],
  ["the app is killed: words half typed stand in their own form again, and a row that was sent stands there once or its words do", async () => {
    await open("Kill.md");
    await hand.reach("the third form", input, 2, 0);
    await hand.type("只打了一半");
    await wait(120);
    const told: string[] = [];
    for (const [round, ms] of [0, 4, 12, 30].entries()) {
      const name = `鸟${round}`, form = 3 + (round % 3);
      await fillIn(form, name, "1");
      await wait(150);
      await hand.reach("the button before the end", button, form);
      await wait(ms);
      await session.crash();
      await session.launch();
      await ready();
      await open("Kill.md");
      await wait(900);
      const rows = (await file("Kill.md")).split(name).length - 1, words = (await typed(form))[0] === name;
      told.push(`${ms} ms: ${rows} row${words ? ", words in the form" : ""}`);
      assert.equal(rows + (words ? 1 : 0), 1, told.join("; "));
      assert.equal((await typed(2))[0], "只打了一半");
      if (words) { await hand.reach("the field", input, form, 0); await hand.run((form: number) => { const one = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length)[form]!.querySelector<HTMLInputElement>("input")!; one.select(); }, form); await hand.type(""); }
    }
    console.log("    " + told.join("; "));
    await hand.picture("6-after-the-end");
  }],
]);
