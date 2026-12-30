// Pressing forms in the real Obsidian: node test/modules/component/press.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const { shots: out } = appCheckArgs(), FORM = "```orbit\nform: 看到的\n```\n";
const NOTE = `# 东滩\n\n## 上午\n\n| 物种 | 数量 |\n| --- | --- |\n| 黑腹滨鹬 | 14 |\n\n${FORM}\n## 下午\n\n| 物种 | 数量 |\n| --- | --- |\n| 大杓鹬 | 3 |\n\n${FORM}\n结尾。\n`;
const MOMENTS = [0, 5, 14, 35];

const TURN_SOURCE = "| Month | Count |\n| --- | ---: |\n| Jan | 2 |\n| Feb | 17 |\n| Mar | 6 |\n\n```orbit\nchart: Birds seen each month\n```\n";
const session = await openOrbitApp({ name: "component-press", deadlineMs: 300_000, seedFiles: { "Read.md": NOTE, "Instant.md": NOTE, "Quick.md": "![[Instant#下午]]\n", "Live.md": NOTE, "Move.md": NOTE, "Source.md": "---\ntags: [候鸟]\n---\n" + NOTE, "Embed.md": "# 汇总\n\n![[Source#下午]]\n\n结尾。\n", "Turn.md": TURN_SOURCE, ...Object.fromEntries(MOMENTS.map((_, at) => [`Kill${at}.md`, NOTE])) } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), out ? join(out, "press-") : undefined, 12_000);
const ready = () => hand.until("Orbit runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

const open = async (path: string, live = false, forms = 2) => {
  await hand.run(async (path: string, live: boolean) => {
    const { app } = window as any, leaf = app.workspace.getLeaf(false);
    await leaf.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: live ? "source" : "preview", source: false } });
  }, path, live);
  await hand.until(`the ${forms} forms stand in ${path}`, (forms: number) => [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length).length >= forms, forms);
};
/** The nth input of the nth form that can be seen, in the order of the page; the form stands in the middle of the window, as a person scrolls it. */
const input = (form: number, nth: number) => {
  const one = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length)[form], { top = 0, bottom = 0 } = one?.getBoundingClientRect() ?? {};
  if (one && (top < 80 || bottom > innerHeight - 80)) one.scrollIntoView({ block: "center" });
  return one?.querySelectorAll<HTMLElement>("input, textarea")[nth];
};
const button = (form: number) => {
  const one = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length)[form], { top = 0, bottom = 0 } = one?.getBoundingClientRect() ?? {};
  if (one && (top < 80 || bottom > innerHeight - 80)) one.scrollIntoView({ block: "center" });
  return one?.querySelector<HTMLElement>("[data-orbit-form-submit] .orbit-button");
};
/** What the device keeps, for the log of a step that fails. */
const kept = () => hand.run(() => { const { orbit } = (window as any).app.plugins.plugins.orbit.running, of = orbit.part("component").of.collections[0]; return JSON.stringify([...orbit.me.all(of)].map(({ note, block, values, sent }: any) => ({ note, block, values, sent: sent && (sent.asked ? "asked" : "sent") }))); });
const typed = (form: number) => hand.run((form: number) => [...[...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length)[form]?.querySelectorAll<HTMLInputElement>("input, textarea") ?? []].map(one => one.value), form);
const file = (path: string) => hand.run(async (path: string) => { const { app } = window as any; return await app.vault.adapter.read(path) as string; }, path);
const toggleOrbit = (on: boolean) => hand.run(async (on: boolean) => {
  const { app } = window as any, plugins = app.plugins;
  const change = on ? (plugins.enablePluginAndSave ?? plugins.enablePlugin) : (plugins.disablePluginAndSave ?? plugins.disablePlugin);
  await change.call(plugins, "orbit");
  return { enabled: plugins.enabledPlugins.has("orbit"), loaded: Boolean(plugins.plugins.orbit?._loaded) };
}, on);
const has = async (path: string, words: string, times: number) => {
  try {
    await hand.until(`${words} stands ${times} times in ${path}`, async (path: string, words: string, times: number) => ((await (window as any).app.vault.adapter.read(path)) as string).split(words).length - 1 === times, path, words, times);
  } catch (error) {
    const seen = await hand.run(async (path: string, words: string) => ((await (window as any).app.vault.adapter.read(path)) as string).split(words).length - 1, path, words);
    throw new Error(`${words} stands ${seen} times in ${path}, not ${times}: ${error instanceof Error ? error.message : error}`);
  }
};
const fillIn = async (form: number, species: string, count: string) => {
  await hand.reach("the first field", input, form, 0);
  await hand.type(species);
  await hand.reach("the second field", input, form, 1);
  await hand.type(count);
};
const toast = (words: string) => hand.until("a line says " + words, (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-toast-text")].some(one => one.innerText.includes(words)), words);
/** The way back beside the line that says these words. */
const undo = (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-toast .orbit-button")].find(one => /撤销|Undo/.test(one.innerText) && [...document.querySelectorAll<HTMLElement>(".orbit-toast-text")].some(text => text.innerText.includes(words) && text.parentElement!.contains(one)));

const steps: Parameters<typeof walk>[4] = [
  ["reading view: the row goes to the table above the form and to no other, the form is empty again, Undo takes it out and gives the words back", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
    await open("Read.md");
    await fillIn(1, "翻石鹬", "2");
    await hand.picture("1-typed");
    await hand.run((form: number) => { const all = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].filter(one => one.getClientRects().length); all[form]!.querySelector<HTMLElement>("[data-orbit-form-submit] .orbit-button")!.click(); }, 1);
    await wait(500);
    assert.ok(!(await file("Read.md")).includes("翻石鹬"), "a script's click is nobody's press");
    await hand.reach("the button of the second form", button, 1);
    await has("Read.md", "| 大杓鹬 | 3 |\n| 翻石鹬 | 2 |", 1);
    await hand.until("the row is seen and the form is empty", () => [...document.querySelectorAll<HTMLElement>("table")].some(one => one.innerText.includes("翻石鹬")) && ![...document.querySelectorAll<HTMLInputElement>(".orbit-block input")].some(one => one.value));
    await toast("翻石鹬");
    await hand.picture("2-added");
    await hand.reach("Undo", undo, "翻石鹬");
    await has("Read.md", "翻石鹬", 0);
    await hand.until("the words are back in the second form", () => [...document.querySelectorAll<HTMLInputElement>(".orbit-block input")].some(one => one.value === "翻石鹬"));
    assert.deepEqual([await typed(0), await typed(1)], [["", ""], ["翻石鹬", "2"]]);
    await hand.picture("3-undone");
  }],
  ["Live Preview: a paragraph is typed above and the second form pressed at once, and the row goes to its own table; Undo works although the note was drawn anew", async () => {
    await open("Live.md", true);
    await fillIn(1, "蛎鹬", "7");
    await hand.run(() => { const { editor } = (window as any).app.workspace.activeEditor; editor.replaceRange("潮水退得很低。\n\n风从东边来。\n\n", { line: 2, ch: 0 }); });
    await hand.reach("the button of the second form", button, 1);
    await has("Live.md", "| 大杓鹬 | 3 |\n| 蛎鹬 | 7 |", 1);
    await has("Live.md", "蛎鹬", 1);
    await fillIn(0, "红颈滨鹬", "40");
    await hand.reach("the button of the first form", button, 0);
    await has("Live.md", "| 黑腹滨鹬 | 14 |\n| 红颈滨鹬 | 40 |", 1);
    await hand.picture("4-live");
    await hand.reach("Undo", undo, "红颈滨鹬");
    await has("Live.md", "红颈滨鹬", 0);
    await has("Live.md", "蛎鹬", 1);
    assert.deepEqual(await typed(0), ["红颈滨鹬", "40"]);
  }],
  ["a form in an embedded part of a note writes into that note, and the note around it stays as it is", async () => {
    await open("Source.md");
    await hand.reach("the first form of the note itself", input, 0, 0);
    await hand.type("只在上午");
    await wait(200);
    await hand.run(async () => { const { app } = window as any; await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Embed.md"), { state: { mode: "preview" } }); });
    await hand.until("the form stands in the embed", () => [...document.querySelectorAll(".markdown-embed .orbit-block[data-orbit-form] input")].filter(one => one.getClientRects().length).length >= 2);
    const before = await file("Embed.md");
    const source = () => readFile(join(session.vault, "Source.md"), "utf8");
    const original = await source();
    const row = "| 灰斑鸻 | 5 |\n";
    const submitted = original.replace("| 大杓鹬 | 3 |\n", line => line + row);
    assert.deepEqual(await typed(0), ["", ""], "the words belong to the other form of that note");
    await fillIn(0, "灰斑鸻", "5");
    await hand.reach("the button in the embed", button, 0);
    await has("Source.md", "| 大杓鹬 | 3 |\n| 灰斑鸻 | 5 |", 1);
    assert.equal(await file("Embed.md"), before);
    await toast("灰斑鸻");
    assert.equal(await source(), submitted);
    await hand.picture("7-embed");
    const later = "同步来的另一段文字。\n\n";
    await hand.run(async later => {
      const { vault } = (window as any).app;
      await vault.process(vault.getFileByPath("Source.md"), (text: string) => text.replace("## 上午", later + "## 上午"));
      await (window as any).app.workspace.activeLeaf.view.save();
    }, later);
    await open("Source.md");
    await hand.run(async () => { await (window as any).app.workspace.activeLeaf.view.save(); });
    assert.equal(await source(), submitted.replace("## 上午", later + "## 上午"));
    assert.equal(await file("Embed.md"), before);
    await hand.picture("8-reopened");
    await hand.reach("Undo the embedded submission", undo, "灰斑鸻");
    await has("Source.md", "灰斑鸻", 0);
    assert.equal(await source(), original.replace("## 上午", later + "## 上午"));
    assert.equal(await file("Embed.md"), before);
    await hand.picture("9-embedded-undo");
  }],
  ["immediate Undo inside an embedded part refreshes the table without reopening it", async () => {
    const source = () => readFile(join(session.vault, "Instant.md"), "utf8");
    const original = await source(), around = await file("Quick.md");
    await open("Quick.md", false, 1);
    await fillIn(0, "斑尾塍鹬", "9");
    await hand.reach("submit in the embedded section", button, 0);
    await toast("斑尾塍鹬");
    await hand.until("the embedded table has the row", () => document.querySelector(".markdown-embed table")?.textContent?.includes("斑尾塍鹬"));
    assert.equal(await source(), original.replace("| 大杓鹬 | 3 |", "| 大杓鹬 | 3 |\n| 斑尾塍鹬 | 9 |"));
    await hand.reach("Undo while the embed is open", undo, "斑尾塍鹬");
    await hand.until("only the original row remains in the embed", () => {
      const table = document.querySelector(".markdown-embed table")?.textContent;
      return table?.includes("大杓鹬") && !table.includes("斑尾塍鹬");
    });
    assert.equal(await source(), original);
    assert.equal(await file("Quick.md"), around);
    const changed = original.replace("| 大杓鹬 | 3 |", "| 大杓鹬 | 30 |");
    await hand.run(async (text: string) => { const { app } = window as any; await app.vault.process(app.vault.getFileByPath("Instant.md"), () => text); }, changed);
    await hand.until("the read-only embed shows the changed source", () => [...document.querySelectorAll(".markdown-embed table td")].some(one => one.textContent?.trim() === "30") && Boolean(document.querySelector(".markdown-embed table")?.textContent?.includes("大杓鹬")));
    assert.equal(await file("Quick.md"), around, "the embedding note stays untouched");
    assert.equal(await source(), changed);
    await hand.picture("10-immediate-undo-and-refresh");
  }],
  ["the note moves while it is open: words and row follow it; once it lies in an archive, nothing can be sent", async () => {
    await open("Move.md");
    await fillIn(0, "红颈滨鹬", "40");
    await wait(200);
    const move = (to: string) => hand.run(async (to: string) => { const { app } = window as any; const folder = to.split("/")[0]!; if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder); await app.fileManager.renameFile(app.workspace.getActiveFile(), to); }, to);
    await move("Log/Waders.md");
    await wait(800);
    assert.deepEqual(await typed(0), ["红颈滨鹬", "40"], "the words went along: " + await kept());
    await hand.reach("the button after the move", button, 0);
    await has("Log/Waders.md", "| 红颈滨鹬 | 40 |", 1);
    await fillIn(1, "蛎鹬", "7");
    await move("归档/Waders.md");
    await wait(800);
    const before = await file("归档/Waders.md");
    await hand.until("the form says why it is closed", () => [...document.querySelectorAll<HTMLElement>(".orbit-block-says")].filter(one => one.getClientRects().length).every(one => /归档|archived/.test(one.innerText)));
    const { x, y } = await hand.run((form: number) => { const one = [...document.querySelectorAll<HTMLElement>("[data-orbit-form-submit] .orbit-button")].filter(one => one.getClientRects().length)[form]!; one.scrollIntoView({ block: "center" }); const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; }, 1);
    await hand.click(x, y);
    await wait(500);
    assert.equal(await file("归档/Waders.md"), before);
    assert.deepEqual(await typed(1), ["蛎鹬", "7"]);
    await hand.picture("5-archived");
  }],
  ["the app is killed: words half typed stand in their own form again, and a row that was sent stands there once or its words do", async () => {
    const told: string[] = [];
    for (const [round, ms] of MOMENTS.entries()) {
      const path = `Kill${round}.md`, name = `鸟${round}`;
      await open(path);
      await fillIn(1, name, "1");
      await hand.reach("the first form", input, 0, 0);
      await hand.type("只打了一半");
      await wait(150);
      await hand.reach("the button before the end", button, 1);
      await wait(ms);
      await session.crash();
      await session.launch();
      await ready();
      await open(path);
      await wait(900);
      const rows = (await file(path)).split(name).length - 1, words = (await typed(1))[0] === name;
      told.push(`${ms} ms: ${rows} row${words ? ", words in the form" : ""}`);
      assert.equal(rows + (words ? 1 : 0), 1, told.join("; "));
      assert.deepEqual(await typed(0), ["只打了一半", ""]);
    }
    console.log("    " + told.join("; "));
    await hand.picture("6-after-the-end");
  }],
  ["decision block: one press decides it, immediate Undo puts the open decision and the note back exactly", async () => {
    const made = await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named("decision.create"), { question: "封面用哪种纸？", options: [{ words: "轻型纸" }, { words: "哑粉纸" }] });
      const key = out.decisions[0] as string;
      const text = "```orbit\ndecision: 封面用哪种纸？\nid: " + key + "\n```\n";
      await app.vault.create("Decide.md", text);
      return { key, text };
    });
    const decision = (key: string) => hand.run(async (key: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("decision.get"), { decision: key })).out;
    }, key);
    await open("Decide.md", false, 0);
    await hand.until("the decision block stands open with its options", () => Boolean(document.querySelector(".markdown-preview-view .orbit-block-vote[data-state=open] [role=radio]")));
    const before = await decision(made.key);
    assert.deepEqual([before.state, before.outcome, await file("Decide.md")], ["open", null, made.text]);
    await hand.picture("11-decision-open");
    await hand.reach("the second option of the decision", () => document.querySelectorAll<HTMLElement>(".markdown-preview-view .orbit-block-vote [role=radio]")[1]);
    await hand.until("the block shows it is decided", () => document.querySelector(".markdown-preview-view .orbit-block-vote")?.getAttribute("data-state") === "decided");
    const decided = await decision(made.key);
    assert.equal(decided.state, "decided");
    assert.deepEqual([decided.outcome.options, decided.outcome.words], [[decided.options[1].id], null]);
    await hand.until("Undo is offered for the decision", () => [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-toast .orbit-button")].some(one => /撤销|Undo/.test(one.innerText)));
    assert.equal(await file("Decide.md"), made.text, "deciding leaves the note unchanged");
    await hand.picture("12-decision-decided");
    await hand.reach("Undo the decision", () => [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-toast .orbit-button")].find(one => /撤销|Undo/.test(one.innerText)));
    await hand.until("the decision block is open again", () => document.querySelector(".markdown-preview-view .orbit-block-vote")?.getAttribute("data-state") === "open");
    const after = await decision(made.key);
    assert.deepEqual([after.state, after.outcome, after.options.map((one: { words: string }) => one.words)], ["open", null, before.options.map((one: { words: string }) => one.words)]);
    assert.equal(await file("Decide.md"), made.text, "the note is byte for byte as it was");
    await hand.picture("13-decision-undone");
  }],
  ["with Orbit disabled, a saved note with button, form, chart, decision block and item embeds shows readable key: value code fences, and the file keeps every byte", async () => {
    const made = await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      const call = async (id: string, input: object) => (await orbit.me.call(orbit.named(id), input)).out;
      const task = (await call("task.create", { title: "Order the paper" })).tasks[0];
      const decision = (await call("decision.create", { question: "Which paper for the cover?", options: [{ words: "Lightweight" }, { words: "Matte coated" }] })).decisions[0];
      const card = (await call("embed.get", { item: task, as: "card" })).markdown;
      const link = (await call("embed.get", { item: decision, as: "link" })).markdown;
      const block = (await call("embed.get", { item: task, as: "block" })).markdown;
      const text = [
        "# Plain source", "",
        "| Month | Count |", "| --- | ---: |", "| Jan | 2 |", "| Feb | 17 |", "| Mar | 6 |", "",
        "```orbit", "chart: Birds seen each month", "```", "",
        "```orbit", "button: Note a proofreading", "does: task.create", "title: Proofread chapter three", "```", "",
        "```orbit", "form: Note a sighting", "into: table above", "```", "",
        "```orbit", "decision: Which paper for the cover?", "id: " + decision, "```", "",
        card, "",
        link, "",
        block, "",
        "结尾的正文。", "",
      ].join("\n");
      await app.vault.create("Plain.md", text);
      return { text };
    });
    const source = made.text;
    const off = await toggleOrbit(false);
    assert.deepEqual(off, { enabled: false, loaded: false }, "Orbit is unloaded and disabled");
    await hand.run(async () => { await (window as any).app.vault.adapter.write(".obsidian/community-plugins.json", "[]\n"); });
    const plugins = await file(".obsidian/community-plugins.json");
    assert.ok(!plugins.includes("orbit"), "community-plugins.json no longer names orbit: " + plugins);
    await open("Plain.md", false, 0);
    await hand.until("the plain note is drawn as code", () => {
      const view = document.querySelector(".markdown-preview-view");
      return Boolean(view && view.querySelectorAll("pre code").length >= 5 && (view.textContent ?? "").includes("form: Note a sighting"));
    });
    await wait(300);
    const seen = await hand.run(() => {
      const view = document.querySelector(".markdown-preview-view")!;
      const codes = [...view.querySelectorAll("pre code")].map(one => one.textContent ?? "");
      const links = [...view.querySelectorAll<HTMLAnchorElement>("a")].map(one => ({ text: one.textContent ?? "", href: one.getAttribute("href") ?? "" }));
      return {
        text: view.textContent ?? "",
        codes,
        links,
        blocks: document.querySelectorAll(".orbit-block, .orbit-root, [data-orbit-form], .orbit-bar-chart, [role=radiogroup]").length,
      };
    });
    assert.equal(seen.blocks, 0, "no Orbit block is drawn while Orbit is off");
    const wanted = [
      ["chart", /chart: Birds seen each month/],
      ["button", /button: Note a proofreading[\s\S]*does: task\.create[\s\S]*title: Proofread chapter three/],
      ["form", /form: Note a sighting[\s\S]*into: table above/],
      ["decision", /decision: Which paper for the cover\?[\s\S]*id: decision:/],
      ["task block", /task: Order the paper[\s\S]*id: task:/],
    ] as const;
    for (const [name, shape] of wanted) {
      assert.ok(seen.codes.some(code => shape.test(code)), `${name} is a readable code fence: ${JSON.stringify(seen.codes)}`);
      assert.ok(shape.test(seen.text), `${name} words are visible on the page`);
    }
    assert.ok(seen.links.some(one => one.text.includes("Order the paper") && one.href.startsWith("obsidian://orbit?task=")), "item card stays a titled link: " + JSON.stringify(seen.links));
    assert.ok(seen.links.some(one => one.text.length > 0 && one.href.startsWith("obsidian://orbit?decision=")), "item link stays readable: " + JSON.stringify(seen.links));
    assert.equal(await file("Plain.md"), source, "viewing without Orbit leaves every byte as it was");
    await hand.picture("14-orbit-off");
  }],
  ["with Orbit enabled again the saved source is live, and Turn into text freezes a chart block to plain Markdown with Undo", async () => {
    const on = await toggleOrbit(true);
    assert.equal(on.enabled, true, "Orbit is enabled again");
    await hand.until("Orbit runs again", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));
    await hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); });
    await open("Plain.md", false, 1);
    await hand.until("the saved blocks render live", () => {
      const view = document.querySelector(".markdown-preview-view");
      const text = view?.textContent ?? "";
      return Boolean(view && view.querySelectorAll(".orbit-block").length >= 5 && text.includes("Which paper for the cover?") && text.includes("Order the paper"));
    });
    await hand.picture("15-orbit-back");
    await open("Turn.md", false, 0);
    await hand.until("the chart block is drawn", () => Boolean(document.querySelector(".markdown-preview-view .orbit-bar-chart")) && (document.querySelector(".markdown-preview-view")?.textContent ?? "").includes("Birds seen each month"));
    const more = ".markdown-preview-view .orbit-block .orbit-unfolding-action";
    await hand.until("the block menu opens", selector => Boolean(document.querySelector(selector)), more);
    await hand.clickOn(more);
    await hand.until("Turn into text is offered", () => Boolean(document.querySelector('[data-line="component.to-text"]')));
    await hand.clickOn('[data-line="component.to-text"]');
    await hand.until("the block became a plain Markdown table", () => {
      const view = document.querySelector(".markdown-preview-view");
      return Boolean(view && !view.querySelector(".orbit-block") && !(view.textContent ?? "").includes("```orbit") && view.querySelectorAll("table").length >= 2);
    });
    const frozen = await file("Turn.md");
    assert.ok(!frozen.includes("```orbit"), "the orbit fence is gone: " + frozen);
    assert.ok(frozen.includes("Birds seen each month") && frozen.includes("| Month | Count |"), "the table and the title stay: " + frozen);
    await hand.until("the toast says it turned into text", () => [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].some(node => /Turned into text|已转成文字/.test(node.textContent ?? "")));
    await hand.picture("16-frozen");
    await hand.run(() => {
      const card = [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].find(node => /Turned into text|已转成文字/.test(node.textContent ?? ""));
      const button = card?.querySelector<HTMLButtonElement>(".orbit-button");
      if (!button) throw new Error("Missing Undo for the conversion");
      button.click();
    });
    await hand.until("Undo restores the original block", async (want: string) => {
      const text = await (window as any).app.vault.adapter.read("Turn.md") as string;
      return text === want && Boolean(document.querySelector(".markdown-preview-view .orbit-block"));
    }, TURN_SOURCE);
    assert.equal(await file("Turn.md"), TURN_SOURCE);
    await hand.picture("17-turned-back");
  }],
];
await walk(session, hand, "component-press", ready, steps);
