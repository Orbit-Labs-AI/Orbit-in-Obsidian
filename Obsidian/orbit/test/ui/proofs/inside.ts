import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const there = (selector: string) => document.querySelector(selector) !== null;
const view = () => { orbit.stand("inside", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "pencil", label: ["编辑", "Edit"], words: "shown", onPress: () => { orbit.taskDialog(ground, life, "task:inside", async () => {}); } }), "position:fixed;left:300px;top:200px"); };
const openDialog = async (screen: Screen) => { await screen.run(view); await screen.click(await screen.at("#inside .orbit-unfolding-action")); await screen.rest(80); };

/** What only the real program can show. */
export const inside: readonly Proof[] = [
  { name: "what the program owns stands in its first window and is gone when the plugin leaves", async run({ screen }) {
    const [before, home, after, late] = await screen.run(() => {
      const leaving = new AbortController(), host = (window as unknown as { hostUntil(leaving: AbortSignal): Bench["host"] }).hostUntil(leaving.signal), there = () => document.querySelectorAll(".orbit-layer[data-kind=message]").length;
      orbit.openLayer(host.home, host.life, { kind: "message", draw: () => "kept" });
      const before = there(), home = host.home.win.peek() === window;
      leaving.abort();
      return [before, home, there(), (window as unknown as { hostUntil(leaving: AbortSignal): Bench["host"] }).hostUntil(leaving.signal).life.ended];
    });
    assert.deepEqual([before, home, after, late], [1, true, 0, true]);
  } },
  { name: "when saving on the device throws, the dialog keeps the last edit recoverable", async run({ screen }) {
    await openDialog(screen);
    const failed = await screen.run(() => {
      const { app } = window.orbitProof, save = app.saveLocalStorage;
      const input = document.querySelector<HTMLInputElement>(".orbit-dialog input")!;
      input.value = "Unsaved title";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      app.saveLocalStorage = (key, value) => {
        if (key.endsWith("draft:task:inside")) throw new DOMException("Storage full", "QuotaExceededError");
        save.call(app, key, value);
      };
      try {
        document.querySelector<HTMLButtonElement>(".orbit-dialog-controls > button")!.click();
        return orbit.errors.splice(0);
      } finally { app.saveLocalStorage = save; }
    });
    assert.deepEqual(failed, ["Storage full"]);
    if (!await screen.run(there, ".orbit-dialog")) await screen.click(await screen.at("#inside .orbit-unfolding-action"));
    await screen.rest(80);
    assert.equal(await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-dialog input")!.value), "Unsaved title");
  } },
  { name: "an exception while keeping a draft on Save does not leave the dialog permanently busy", async run({ screen }) {
    const sent = await screen.run(async () => {
      const titles: string[] = [], rest = () => new Promise(done => setTimeout(done, 80));
      const press = () => document.querySelector<HTMLButtonElement>(".orbit-dialog-foot [data-tone=main]")?.click();
      orbit.stand("retry", () => null);
      orbit.taskDialog(orbit.grounds.get("retry")!, orbit.lives.get("retry")!, "task:retry", async ({ title }) => { titles.push(title); });
      await rest();
      const { app } = window.orbitProof, save = app.saveLocalStorage;
      const input = document.querySelector<HTMLInputElement>(".orbit-dialog input")!;
      input.value = "Retry me";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      app.saveLocalStorage = (key, value) => {
        if (key.endsWith("draft:task:retry")) throw new DOMException("Storage full", "QuotaExceededError");
        save.call(app, key, value);
      };
      try { press(); await rest(); } finally { app.saveLocalStorage = save; }
      press();
      await rest();
      return titles;
    });
    assert.deepEqual(sent, ["Retry me"]);
    assert.ok((await screen.run(() => orbit.errors.splice(0))).every(error => error.includes("Storage full") || error.includes("draft:task:retry")));
  } },
  { name: "when the storage of the device is really full, the member hears it while he types, the words stay, and they are kept once there is room", async run({ screen }) {
    await openDialog(screen);
    await screen.run(() => {
      for (let size = 2 ** 22; size >= 1; size = Math.floor(size / 2)) for (let turn = 0; ; turn += 1) try { localStorage.setItem(`fill-${size}-${turn}`, "x".repeat(size)); } catch { break; }
      const input = document.querySelector<HTMLInputElement>(".orbit-dialog input")!;
      input.value = "Unsaved title";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const line = (selector: string) => screen.run((selector: string) => document.querySelector(selector)?.textContent, selector);
    const value = () => screen.run(() => document.querySelector<HTMLInputElement>(".orbit-dialog input")?.value);
    try {
      await screen.rest(500);
      assert.match(await line(".orbit-dialog-news") ?? "", /存不下/);
      await screen.key("Escape");
      await screen.rest(80);
      assert.deepEqual([await screen.run(there, ".orbit-dialog"), await screen.run(() => orbit.kept.has("draft:task:inside"))], [false, false]);
      assert.match(await line(".orbit-toast-text") ?? "", /没有保存。这台设备存不下/);
      await screen.click(await screen.at(".orbit-toast .orbit-button"));
      await screen.rest(80);
      assert.equal(await value(), "Unsaved title");
    } finally {
      await screen.run(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("fill-")) localStorage.removeItem(key); });
    }
    assert.ok((await screen.run(() => orbit.errors.splice(0))).every(error => error === "This device did not keep draft:task:inside"));
    await screen.key("Escape");
    await screen.rest(80);
    assert.deepEqual([await line(".orbit-toast-text"), await screen.run(() => orbit.kept.has("draft:task:inside"))], ["没有保存。输入的内容还留着。", true]);
  } },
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
  { name: "a message that stands in the corner makes room for a dialog of Obsidian, so that its button gets the click, and comes back afterwards", async run({ screen }) {
    await screen.run(() => {
      const { Modal } = window.orbitProof.obsidian as unknown as { Modal: new (app: unknown) => { modalEl: HTMLElement; contentEl: HTMLElement; open(): void; close(): void } }, own = Object.assign(window, { did: [] as string[] });
      orbit.toast(orbit.host.home, { text: ["已完成“印导览册”", "Done: print the guide"], lasting: true, action: { label: ["撤销", "Undo"], onPress: () => { own.did.push("undo"); } } });
      const modal = new Modal(window.orbitProof.app), foot = document.createElement("div"), button = document.createElement("button");
      Object.assign(window, { modal });
      modal.modalEl.style.cssText = "position:fixed;inset:12px;width:auto;height:auto;max-width:none;max-height:none";
      foot.style.cssText = "position:absolute;right:24px;bottom:30px";
      button.className = "mod-cta proof-export";
      button.textContent = "Export";
      button.onclick = () => { own.did.push("export"); };
      foot.append(button);
      modal.contentEl.append(foot);
    });
    const card = () => screen.run(() => { const card = document.querySelector(".orbit-toast-card")!, { left, top, bottom, right } = card.getBoundingClientRect(); return { seen: getComputedStyle(card).visibility === "visible", corner: right > innerWidth - 40 && bottom > innerHeight - 90, left, top }; });
    await screen.rest(80);
    const before = await card();
    assert.deepEqual([before.seen, before.corner], [true, true]);
    await screen.run(() => { (window as unknown as { modal: { open(): void } }).modal.open(); });
    await screen.rest(80);
    await screen.click(await screen.at(".proof-export"));
    assert.deepEqual(await screen.run(() => (window as unknown as { did: string[] }).did), ["export"]);
    await screen.run(() => { (window as unknown as { modal: { close(): void } }).modal.close(); });
    await screen.rest(80);
    assert.deepEqual(await card(), before);
    await screen.click(await screen.at(".orbit-toast-actions .orbit-button"));
    assert.deepEqual(await screen.run(() => (window as unknown as { did: string[] }).did), ["export", "undo"]);
  } },
  { name: "a popover opened from Obsidian's settings lies above them and closes on a press beside it, and the settings stay", async run({ screen }) {
    await screen.run(() => {
      const { app, obsidian } = window.orbitProof, own = new obsidian.Modal(app);
      own.open();
      orbit.stand("in-modal", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "link", label: ["选项", "Options"], words: "shown", onPress: () => { orbit.openLayer(ground, life, { kind: "popover", anchor: document.querySelector("#in-modal .orbit-unfolding-action")!, draw: () => orbit.createElement("p", { class: "options" }, "options") }); } }));
      own.contentEl.append(document.querySelector("#in-modal")!);
    });
    await screen.click(await screen.at("#in-modal .orbit-unfolding-action"));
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
    const result = await screen.run(async () => {
      const sheets = [...document.styleSheets].filter(sheet => ![...sheet.cssRules].some(rule => rule.cssText.includes("orbit."))), rules = sheets.flatMap(sheet => [...sheet.cssRules]), faces = document.createElement("style");
      faces.textContent = rules.filter(rule => rule instanceof CSSFontFaceRule).map(rule => rule.cssText).join("\n");
      document.head.prepend(faces);
      await Promise.allSettled([...document.fonts].map(face => face.load()));
      const gallery = orbit.openGallery(orbit.host, orbit.box("all", "position:fixed;left:0;top:60px;width:800px;height:600px;overflow:hidden"));
      orbit.stand("keys", () => orbit.createElement("div", { class: "orbit", style: { display: "flex" } }, orbit.createElement(orbit.KeyHint, { keys: "Mod+Enter" })), "position:fixed;left:0;top:0;width:400px");
      const own = [...document.querySelectorAll<HTMLElement>("#all .orbit, #keys .orbit")], plain = document.createElement("style");
      const look = () => own.map(element => { const style = getComputedStyle(element); return [...style].filter(name => !name.startsWith("--") && name !== "app-region").map(name => `${name}:${style.getPropertyValue(name)}`); });
      const before = look(), keep = rules.filter(rule => rule instanceof CSSStyleRule && /^(body|:root|html|\.theme-|\.mod-macos|\*)/.test(rule.selectorText) && !/[ >+~]/.test(rule.selectorText)).map(rule => rule.cssText);
      plain.textContent = keep.join("\n");
      document.head.prepend(plain);
      for (const sheet of sheets) sheet.disabled = true;
      const after = look(), wrong = new Set<string>();
      for (const sheet of sheets) sheet.disabled = false;
      plain.remove();
      faces.remove();
      before.forEach((values, index) => values.forEach((value, at) => { const other = after[index]![at]!; if (value !== other) wrong.add(`${own[index]!.getAttribute("class")!.replaceAll("orbit ", "")} ${value} | ${other.split(":")[1]}`); }));
      const label = getComputedStyle(document.querySelector(".orbit-text-field-label")!), mine = [label.letterSpacing, label.wordSpacing], count = own.length;
      gallery.end();
      return { wrong: [...wrong].slice(0, 12), count, mine };
    });
    assert.ok(result.count > 100);
    assert.deepEqual([result.wrong, result.mine], [[], ["3px", "0px"]]);
  } },
  { name: "a real view moves into a popout window: scroll place, typed text and folded rows come along, and its observers work there", async run({ screen, popout }) {
    await screen.run(async () => {
      const leaf = window.orbitProof.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: "orbit-ui-proof", active: true });
      Object.assign(window, { leaf });
      const text = orbit.state("");
      orbit.treeOf("real", 2000, "height:300px;width:600px");
      orbit.stand("field", () => orbit.createElement(orbit.TextField, { label: ["标题", "Title"], value: text }));
      leaf.view.containerEl.querySelector(".view-content")!.append(document.querySelector("#field")!, document.querySelector("#real")!);
      document.querySelector(".orbit-proof-stage")!.remove();
    });
    await screen.rest(80);
    await screen.click(await screen.at("#field input"));
    await screen.type("half written");
    await screen.run(() => { document.querySelector("#real .orbit-tree-table")!.scrollTop = 6400; });
    await screen.rest(60);
    const top = await screen.run(() => Math.round(document.querySelector("#real .orbit-tree-table")!.scrollTop));
    const other = await popout(() => { window.orbitProof.app.workspace.moveLeafToPopout((window as unknown as { leaf: import("obsidian").WorkspaceLeaf }).leaf, { size: { width: 760, height: 800 } }); });
    await other.rest(200);
    const look = () => { const table = document.querySelector("#real .orbit-tree-table")!, view = table.getBoundingClientRect(); return { text: document.querySelector<HTMLInputElement>("#field input")!.value, top: Math.round(table.scrollTop), rows: document.querySelectorAll(".orbit-tree-table-row:not([data-away])").length, bottom: Math.round(view.bottom - [...document.querySelectorAll(".orbit-tree-table-row:not([data-away])")].at(-1)!.getBoundingClientRect().bottom) }; };
    const before = await other.run(look);
    await other.run(() => { document.querySelector<HTMLElement>("#real")!.style.height = "560px"; });
    await other.rest(80);
    const after = await other.run(look);
    assert.deepEqual([before.text, before.top, after.top], ["half written", top, top]);
    assert.ok(top > 6000);
    assert.ok(after.rows > before.rows + 5 && after.bottom <= 0, JSON.stringify([before, after]));
    await screen.run(() => { orbit.clear(); (window as unknown as { leaf: { detach(): void } }).leaf.detach(); });
  } },
  { name: "moving a real leaf to a popout carries its open menu along and cancels an active row drag without stranding anything", async run({ screen, popout }) {
    await screen.run(async () => {
      const leaf = window.orbitProof.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: "orbit-ui-proof", active: true });
      Object.assign(window, { leaf });
      orbit.treeOf("real-drag", 24, "height:300px;width:600px");
      orbit.stand("real-menu", (ground, life) => orbit.createElement("button", {
        id: "leaf-menu-btn",
        onClick: (event: Event) => { orbit.openLayer(ground, life, { kind: "menu", anchor: event.currentTarget as Element, draw: () => "choices", beside: true }); },
      }, "menu"));
      leaf.view.containerEl.querySelector(".view-content")!.append(document.querySelector("#real-menu")!, document.querySelector("#real-drag")!);
      document.querySelector(".orbit-proof-stage")!.remove();
    });
    await screen.rest(80);
    const rowAt = await screen.at('#real-drag [data-id="t2"] .orbit-tree-table-words');
    await screen.drag(rowAt, { x: rowAt.x, y: rowAt.y - 20 }, { drop: false });
    await screen.run(() => { document.querySelector<HTMLElement>("#leaf-menu-btn")!.click(); });
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => [document.querySelectorAll(".orbit-layer[data-kind=menu]").length, document.querySelectorAll("[data-moving]").length]), [1, 1]);
    const other = await popout(() => { window.orbitProof.app.workspace.moveLeafToPopout((window as unknown as { leaf: import("obsidian").WorkspaceLeaf }).leaf, { size: { width: 760, height: 800 } }); });
    await other.rest(200);
    assert.deepEqual([
      await screen.run(() => [document.querySelectorAll(".orbit-layer[data-kind=menu]").length, document.querySelectorAll("[data-moving], .orbit-tree-table-line").length]),
      await other.run(() => [document.querySelectorAll(".orbit-layer[data-kind=menu]").length, document.querySelectorAll("[data-moving], .orbit-tree-table-line").length]),
    ], [[0, 0], [1, 0]]);
    await screen.mouse("mouseReleased", { x: rowAt.x, y: rowAt.y - 20 });
    await other.key("Escape");
    await other.rest(60);
    assert.equal(await other.run(() => document.querySelectorAll(".orbit-layer[data-kind=menu]").length), 0);
    await screen.run(() => { orbit.clear(); (window as unknown as { leaf: { detach(): void } }).leaf.detach(); });
  } },
  { name: "a menu moved out of a popout still takes Escape after the popout closes", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(() => {
      const source = (window as unknown as { other: Window }).other.document;
      orbit.stand("return", () => orbit.createElement("button", { id: "anchor" }, "menu"), "padding:20px", source);
      orbit.openLayer(orbit.grounds.get("return")!, orbit.lives.get("return")!, {
        kind: "menu", anchor: source.querySelector("#anchor")!, draw: () => "choices", beside: true,
      });
    });
    const menu = ".orbit-layer[data-kind=menu]";
    await other.rest(80);
    assert.equal(await other.run(there, menu), true);
    await screen.run(() => {
      const { other } = window as unknown as { other: Window };
      orbit.stage(document).append(other.document.querySelector("#return")!);
      other.close();
    });
    await screen.send("Page.bringToFront");
    await screen.run(() => { window.focus(); });
    await screen.rest(300);
    assert.equal(await screen.run(() => activeWindow === window && document.hasFocus()), true);
    assert.equal(await screen.run(there, menu), true);
    await screen.key("Escape");
    await screen.rest(80);
    assert.equal(await screen.run(there, menu), false);
  } },
  { name: "a layer for a window that is not in front gets its keys when that window comes forward", async run({ screen, popout }) {
    const other = await popout();
    await screen.send("Page.bringToFront");
    await screen.run(() => { window.focus(); });
    await screen.rest(150);
    await screen.run(() => { const view = (window as unknown as { other: Window }).other.document; orbit.stand("behind", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "link", label: ["链接", "Link"], onPress: () => { orbit.taskDialog(ground, life, "task:behind", async () => {}); } }), "padding:20px", view); view.querySelector<HTMLElement>("#behind .orbit-unfolding-action")!.click(); });
    await other.send("Page.bringToFront");
    await screen.run(() => { (window as unknown as { other: Window }).other.focus(); });
    await other.rest(200);
    assert.equal(await other.run(there, ".orbit-dialog"), true);
    await other.key("Escape");
    await other.rest(80);
    assert.equal(await other.run(there, ".orbit-dialog"), false);
  } },
];
