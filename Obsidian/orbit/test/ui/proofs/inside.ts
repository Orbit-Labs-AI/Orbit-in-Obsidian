import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const there = (selector: string) => document.querySelector(selector) !== null;
const view = () => { orbit.stand("inside", (ground, life) => orbit.createElement(orbit.IconButton, { icon: "pencil", label: ["编辑", "Edit"], words: "shown", onPress: () => { orbit.taskDialog(ground, life, "task:inside", async () => {}); } }), "position:fixed;left:300px;top:200px"); };
const openDialog = async (screen: Screen) => { await screen.run(view); await screen.click(await screen.at("#inside .orbit-icon-button")); await screen.rest(80); };

/** What only the real program can show. */
export const inside: readonly Proof[] = [
  { name: "Obsidian's own dialog above ours gets the Escape and the presses first, then ours is on top again", async run({ screen }) {
    await openDialog(screen);
    await screen.run(() => { const { app, obsidian } = window.orbitProof; const own = new obsidian.Modal(app); own.contentEl.createEl("button", { text: "theirs", cls: "theirs" }); own.open(); });
    await screen.rest(80);
    await screen.click(await screen.at(".theirs"));
    assert.deepEqual([await screen.run(there, ".modal-container"), await screen.run(there, ".orbit-dialog")], [true, true]);
    await screen.key("Escape");
    await screen.rest(80);
    assert.deepEqual([await screen.run(there, ".modal-container"), await screen.run(there, ".orbit-dialog")], [false, true]);
    await screen.key("Escape");
    await screen.rest(50);
    assert.equal(await screen.run(there, ".orbit-dialog"), false);
  } },
  { name: "Obsidian's menu, suggestions and notices lie above our dialog, and a press in them does not close it", async run({ screen }) {
    await openDialog(screen);
    const above = await screen.run(() => {
      const { obsidian } = window.orbitProof, found: string[] = [];
      new obsidian.Notice("a notice", 3000);
      new obsidian.Menu().setUseNativeMenu(false).addItem(item => item.setTitle("an entry of Obsidian")).showAtPosition({ x: 420, y: 320 });
      for (const name of [".menu", ".notice"]) { const at = document.querySelector(name)!.getBoundingClientRect(), hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2); found.push(`${name} ${hit?.closest(name) !== null}`); }
      return found;
    });
    assert.deepEqual(above, [".menu true", ".notice true"]);
    await screen.click(await screen.at(".menu .menu-item"));
    await screen.rest(50);
    await screen.click(await screen.at(".notice"));
    assert.equal(await screen.run(there, ".orbit-dialog"), true);
    await screen.key("Escape");
  } },
  { name: "a popover opened from Obsidian's settings lies above them and closes on a press beside it, and the settings stay", async run({ screen }) {
    await screen.run(() => {
      const { app, obsidian } = window.orbitProof, own = new obsidian.Modal(app);
      own.open();
      orbit.stand("in-modal", (ground, life) => orbit.createElement(orbit.IconButton, { icon: "link", label: ["选项", "Options"], words: "shown", onPress: () => { orbit.openLayer(ground, life, { kind: "popover", anchor: document.querySelector("#in-modal .orbit-icon-button")!, draw: () => orbit.createElement("p", { class: "options" }, "options") }); } }));
      own.contentEl.append(document.querySelector("#in-modal")!);
    });
    await screen.click(await screen.at("#in-modal .orbit-icon-button"));
    await screen.rest(60);
    assert.equal(await screen.run(() => { const at = document.querySelector(".options")!.getBoundingClientRect(); return document.elementFromPoint(at.left + 5, at.top + 5)?.closest(".options") !== null; }), true);
    await screen.click(await screen.run(() => { const at = document.querySelector(".modal")!.getBoundingClientRect(); return { x: at.right - 20, y: at.bottom - 12 }; }));
    assert.deepEqual([await screen.run(there, ".options"), await screen.run(there, ".modal-container")], [false, true]);
    await screen.run(() => { orbit.clear(); });
    await screen.key("Escape");
    await screen.rest(80);
    assert.equal(await screen.run(there, ".modal-container"), false);
  } },
  { name: "below our dialog the hotkeys of Obsidian rest, and afterwards they work again", async run({ screen }) {
    const palette = () => screen.run(there, ".prompt");
    await openDialog(screen);
    await screen.key("Meta+p");
    await screen.rest(120);
    assert.equal(await palette(), false);
    await screen.key("Escape");
    await screen.key("Meta+p");
    await screen.rest(200);
    assert.equal(await palette(), true);
    await screen.key("Escape");
    await screen.rest(100);
  } },
  { name: "none of Obsidian's rules for bare elements reaches a component, its variables do, and so does the member's own layer", async run({ screen }) {
    const result = await screen.run(() => {
      const gallery = orbit.openGallery(orbit.host, orbit.box("all", "position:fixed;left:0;top:60px;width:800px;height:600px;overflow:hidden"));
      const own = [...document.querySelectorAll<HTMLElement>("#all .orbit")], plain = document.createElement("style");
      const look = () => own.map(element => { const style = getComputedStyle(element); return [...style].filter(name => !name.startsWith("--") && name !== "app-region").map(name => `${name}:${style.getPropertyValue(name)}`); });
      const before = look(), sheets = [...document.styleSheets].filter(sheet => ![...sheet.cssRules].some(rule => rule.cssText.includes("orbit.")));
      const keep = sheets.flatMap(sheet => [...sheet.cssRules]).filter(rule => rule instanceof CSSStyleRule && /^(body|:root|html|\.theme-|\.mod-macos|\*)/.test(rule.selectorText) && !/[ >+~]/.test(rule.selectorText)).map(rule => rule.cssText);
      plain.textContent = keep.join("\n");
      document.head.prepend(plain);
      for (const sheet of sheets) sheet.disabled = true;
      const after = look(), wrong = new Set<string>();
      for (const sheet of sheets) sheet.disabled = false;
      plain.remove();
      before.forEach((values, index) => values.forEach((value, at) => { const other = after[index]![at]!; if (value !== other) wrong.add(`${own[index]!.getAttribute("class")!.replaceAll("orbit ", "")} ${value} | ${other.split(":")[1]}`); }));
      const label = getComputedStyle(document.querySelector(".orbit-text-field-label")!), mine = [label.letterSpacing, label.wordSpacing], count = own.length;
      gallery.end();
      return { wrong: [...wrong].slice(0, 12), count, mine };
    });
    assert.ok(result.count > 100);
    assert.deepEqual([result.wrong, result.mine], [[], ["3px", "0px"]]);
  } },
  { name: "a layer for a window that is not in front gets its keys when that window comes forward", async run({ screen, popout }) {
    const other = await popout();
    await screen.send("Page.bringToFront");
    await screen.run(() => { window.focus(); });
    await screen.rest(150);
    await screen.run(() => { const view = (window as unknown as { other: Window }).other.document; orbit.stand("behind", (ground, life) => orbit.createElement(orbit.IconButton, { icon: "link", label: ["链接", "Link"], onPress: () => { orbit.taskDialog(ground, life, "task:behind", async () => {}); } }), "padding:20px", view); view.querySelector<HTMLElement>("#behind .orbit-icon-button")!.click(); });
    await other.send("Page.bringToFront");
    await screen.run(() => { (window as unknown as { other: Window }).other.focus(); });
    await other.rest(200);
    assert.equal(await other.run(there, ".orbit-dialog"), true);
    await other.key("Escape");
    await other.rest(80);
    assert.equal(await other.run(there, ".orbit-dialog"), false);
  } },
];
