// The strip beside the text in the real Obsidian, with a module that is no discussion: node test/ui/shell/margin.app.check.ts [editor|reading] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, otherWindow, walk } from "../../e2e/hand.ts";

export const appParts = ["editor", "reading"] as const;
const { part: scenario, shots } = appCheckArgs(appParts);
/** 5,000 lines with 60 marks, the first ones under one heading, some in long paragraphs, lists and tables. */
const line = (index: number) => {
  if (index % 40 === 0) return `## Part ${index / 40}`;
  if (index % 2) return "";
  const mark = index % 40 === 10 && index < 2400 ? `Mark${(index - 10) / 40}. ` : "";
  return index % 80 === 50 ? "The creeks of the eastern flats fall dry in the early morning. ".repeat(8) + mark + "Then the geese come." : mark + "Counted twice, from the dyke and from the boat.";
};
const session = await openOrbitApp({ name: "margin-" + scenario, deadlineMs: 100_000, seedFiles: { "Long.md": Array.from({ length: 5000 }, (_, index) => line(index)).join("\n"), "Short.md": "Nothing beside it.\n" } });
await installWith(session.pluginDir, "../../test/ui/shell/margin-sample.ts", "strip", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const still = (ms = 250) => new Promise(done => setTimeout(done, ms));
const size = (width: number, height = 900) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

/** What stands in the window: each card with the distance of its top from the row of its words, and the box of the text. */
const now = () => hand.run(() => {
  const { view } = (window as any).app.workspace.activeLeaf, writes = view.getMode() === "source", scroller = (writes ? view.editor.cm.scrollDOM : view.contentEl.querySelector(".markdown-reading-view > .markdown-preview-view")) as HTMLElement;
  const text = (writes ? view.editor.cm.contentDOM : scroller.querySelector(".markdown-preview-sizer")) as HTMLElement, pane = scroller.getBoundingClientRect(), box = text.getBoundingClientRect(), rows = new Map<string, number>();
  const walker = document.createTreeWalker(text, 4);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) for (const found of node.data.matchAll(/Mark(\d+)\./g)) { const range = document.createRange(); range.setStart(node, found.index); range.setEnd(node, found.index + 1); rows.set(found[1]!, range.getBoundingClientRect().top); }
  const strip = scroller.querySelector<HTMLElement>(".orbit-margin"), first = [...text.children].find(one => one.getBoundingClientRect().bottom > pane.top);
  const cards = [...strip?.querySelectorAll<HTMLElement>("[data-card]") ?? []].map(one => ({ id: one.dataset.card!, box: one.getBoundingClientRect() })).filter(one => one.box.bottom > pane.top && one.box.top < pane.bottom);
  return {
    as: strip?.dataset.as ?? null, off: cards.map(({ id, box }) => [id, rows.has(id) ? Math.round(box.top - rows.get(id)!) : null] as const), lone: [...rows].filter(([, top]) => top > pane.top && top < pane.bottom - 30).map(([id]) => id).filter(id => !cards.some(one => one.id === id)),
    text: [Math.round(box.left - pane.left), Math.round(box.width)], first: [first?.textContent?.slice(0, 40), Math.round((first?.getBoundingClientRect().top ?? 0) - pane.top)], over: cards.some(one => one.box.left < box.right - 1 && strip!.dataset.as === "cards"), pane: Math.round(pane.width),
  };
});
const atWords = async (what: string) => {
  const found = await now();
  assert.ok(found.off.length > 0, `${what}: cards stand in the window`);
  assert.deepEqual([found.lone, found.off.filter(([, off]) => off === null || Math.abs(off) > 6), found.over], [[], [], false], what);
  return found;
};
const set = (key: string, value: unknown) => hand.run((key: string, value: unknown) => { (window as any).strip[key].value = value; }, key, value);
const scroll = async (top: number) => { await hand.run((top: number) => { const { view } = (window as any).app.workspace.activeLeaf; (view.getMode() === "source" ? view.editor.cm.scrollDOM : view.contentEl.querySelector(".markdown-reading-view > .markdown-preview-view")).scrollTop = top; }, top); await still(500); };
const to = async (card: string) => { await hand.run((card: string) => { for (const one of (window as any).strip.margins) one.scrollTo(card); }, card); await still(600); };
/** The work of each frame while the note scrolls, in milliseconds. */
const scrolling = () => hand.run(async () => {
  const { view } = (window as any).app.workspace.activeLeaf, box = view.getMode() === "source" ? view.editor.cm.scrollDOM : view.contentEl.querySelector(".markdown-reading-view > .markdown-preview-view"), work: number[] = [];
  box.scrollTop = 3000;
  await new Promise(done => setTimeout(done, 400));
  for (let turn = 0; turn < 150; turn += 1) await new Promise<void>(done => requestAnimationFrame(() => { const from = performance.now(), { port1, port2 } = new MessageChannel(); box.scrollTop += 90; port1.onmessage = () => { work.push(performance.now() - from); done(); }; port2.postMessage(0); }));
  work.sort((a, b) => a - b);
  return { middle: work[75]!, most: work.at(-1)!, late: work.filter(one => one > 16).length };
});

const turn = (module: string, on: boolean) => hand.run(async (module, on) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("runtime.switch-module"), { module, on, for: "device" }, { press: orbit.press() });
  await orbit.still();
}, module, on);
const reading = scenario === "reading";
step("cards stand at their words beside a text that does not move for them", async () => {
  await turn("comment", false);
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:strip.begin"); });
  await hand.until("the module runs", () => (window as any).strip);
  await size(1500);
  await hand.run(async (reading: boolean) => {
    const { app } = window as any, leaf = app.workspace.getLeaf("tab");
    app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse();
    await leaf.openFile(app.vault.getAbstractFileByPath("Long.md"));
    if (reading) await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: "preview" } });
  }, reading);
  await still(600);
  const before = await now();
  assert.equal(before.as, null);
  await set("shown", true);
  await still();
  assert.deepEqual((await atWords("wide")).text, before.text);
  await hand.picture("wide");
  await to("9");
  assert.ok((await atWords("further down")).off.some(([id]) => id === "9"));
});
step("they stay at their words while the note scrolls, at no cost that is felt", async () => {
  await set("shown", false);
  const bare = await scrolling();
  await set("shown", true);
  await still();
  const beside = await scrolling();
  console.log(JSON.stringify({ bare, beside }));
  assert.ok(beside.middle - bare.middle < 4, "the frame in the middle");
  assert.ok(beside.late <= bare.late + 1, "late frames");
  await to("30");
  await atWords("after scrolling");
});
if (!reading) step("they go along while somebody types above them, and hide with a folded heading", async () => {
  await scroll(0);
  await hand.run(() => { const { editor } = (window as any).app.workspace.activeLeaf.view; editor.focus(); editor.setCursor({ line: 4, ch: 0 }); });
  for (let turn = 0; turn < 6; turn += 1) { await hand.type("One more line. "); await hand.key("Enter", "Enter", 13); }
  await still();
  await atWords("typed above");
  await hand.run(() => { const { app } = window as any; app.workspace.activeLeaf.view.editor.setCursor({ line: 0, ch: 3 }); app.commands.executeCommandById("editor:toggle-fold"); });
  await still(400);
  const folded = await atWords("folded");
  assert.ok(!folded.off.some(([id]) => id === "0"), "what is folded away has no card");
  await hand.picture("folded");
  await hand.run(() => { (window as any).app.commands.executeCommandById("editor:unfold-all"); });
  await still(400);
  assert.ok((await atWords("unfolded")).off.some(([id]) => id === "0"));
});
step("a pressed card opens at its words and takes the focus of a field", async () => {
  await scroll(0);
  await hand.clickOn(".workspace-leaf.mod-active .orbit-margin [data-line='0']");
  await still();
  const { off } = await atWords("open");
  assert.equal(new Map(off).get("0"), 0);
  await hand.clickOn(".workspace-leaf.mod-active .orbit-margin [data-open] textarea, .workspace-leaf.mod-active .orbit-margin [data-open] input");
  await hand.type("Low tide");
  await still();
  assert.equal(await hand.run(() => (document.activeElement as HTMLInputElement).value), "Low tide", "what is typed goes into the card, not into the note");
  await hand.picture("open");
  await set("open", null);
});
step("in a narrower pane only marks stand and the text is as without them; it makes room when the person wants it, and goes back", async () => {
  for (const width of [1100, 820, 390]) {
    await size(width);
    await to("5");
    await set("shown", false);
    await still();
    const bare = await now();
    await set("shown", true);
    await still();
    const marks = await now();
    assert.deepEqual([marks.as, marks.text, marks.first, marks.lone], ["marks", bare.text, bare.first, []], String(width));
    await hand.picture(`marks-${width}`);
    if (width === 390) continue;
    await set("wide", true);
    await still(400);
    const cards = await atWords(`opened at ${width}`);
    assert.equal(cards.as, "cards");
    assert.equal(cards.first[0], bare.first[0], "the line that was read stays at the top");
    await hand.picture(`cards-${width}`);
    await set("wide", false);
    await still(400);
    assert.deepEqual((await now()).text, bare.text);
  }
});
step("they go with the note into the other view and into a window of their own, and a note without cards has none", async () => {
  await size(1500);
  await hand.run(async (mode: string) => { const { activeLeaf: leaf } = (window as any).app.workspace; await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode } }); }, reading ? "source" : "preview");
  await still(700);
  await scroll(0);
  await atWords("the other view");
  await hand.run(async () => { const { app } = window as any; await app.workspace.activeLeaf.openFile(app.vault.getAbstractFileByPath("Short.md")); });
  await still();
  assert.equal(await hand.run(() => document.querySelectorAll(".orbit-margin").length), 0);
  const apart = await otherWindow(session, () => hand.run(async () => {
    const { app } = window as any, leaf = app.workspace.openPopoutLeaf({ size: { width: 1000, height: 800 } });
    await leaf.openFile(app.vault.getAbstractFileByPath("Long.md"));
  }));
  const seen = await apart.run(async () => {
    for (let turn = 0; turn < 160 && !document.querySelector(".orbit-margin [data-card]"); turn += 1) await new Promise(done => setTimeout(done, 50));
    const strip = document.querySelector<HTMLElement>(".orbit-margin"), boxes = document.querySelectorAll(".orbit-margin-box").length;
    return {
      here: strip?.ownerDocument === document, cards: strip?.querySelectorAll("[data-card]").length ?? 0,
      as: strip?.dataset.as ?? null, mode: document.querySelector(".markdown-source-view") ? "source" : document.querySelector(".markdown-preview-view") ? "reading" : null,
      box: strip ? [strip.clientWidth, strip.clientHeight] : null, boxes,
    };
  });
  assert.equal(seen.here, true, `the strip stands in the window of the note: ${JSON.stringify(seen)}`);
  assert.ok(seen.cards > 0, `cards stand beside the note in its own window: ${JSON.stringify(seen)}`);
  assert.equal(await hand.run(() => document.querySelectorAll(".orbit-margin").length), 0, "the first window keeps no strip for the note that left it");
  await hand.run(() => { (window as any).app.workspace.floatingSplit.children[0].win.close(); });
});
await walk(session, hand, "margin", () => hand.until("the kernel runs", () => (window as any).app?.commands?.commands["orbit:strip.begin"]), steps);
