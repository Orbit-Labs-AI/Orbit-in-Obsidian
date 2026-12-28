// The shell in the real Obsidian, in an isolated profile and vault, with a module of the tests: node test/ui/shell/obsidian.app.check.ts [ways|states|offered|lost|restart|note|phone] [folder for pictures]
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { Cdp } from "../../../../orbit-collab-core/e2e/host.mjs";
import { hostPackages } from "../../../scripts/policy.ts";
import { openOrbitApp, type OrbitAppSession } from "../../e2e/app.ts";

const [scenario = "ways", shots] = process.argv.slice(2), dir = resolve(import.meta.dirname, "../../..");

async function withSample(folder: string) {
  const registry = join(dir, "src/modules/index.ts");
  const { outputFiles } = await build({
    absWorkingDir: dir, entryPoints: ["src/main.ts"], bundle: true, platform: "browser", format: "cjs", target: "es2022", write: false, outdir: "x",
    supported: { "dynamic-import": false }, external: [...hostPackages, "electron", "node:*"], define: { ORBIT_WORKERS: "{}" },
    plugins: [{ name: "sample", setup: it => { it.onLoad({ filter: /modules\/index\.ts$/ }, ({ path }) => path === registry ? { contents: `export { ${["offered", "lost"].includes(scenario) ? "withEdges as modules" : "modules"} } from "../../test/ui/shell/index.ts"`, resolveDir: join(dir, "src/modules"), loader: "ts" } : undefined); } }],
  });
  await writeFile(join(folder, "main.js"), outputFiles[0]!.contents);
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
/** One window: what is seen there, and what a hand does there. */
class Hand {
  readonly #send: Send;
  constructor(send: Send) { this.#send = send; }
  async run<A extends unknown[], T>(work: (...all: A) => T, ...all: A): Promise<Awaited<T>> {
    const { result, exceptionDetails } = await this.#send("Runtime.evaluate", { expression: `(${work})(...${JSON.stringify(all)})`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async until<A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if (await this.run(test, ...all)) return;
    throw new Error(`${label}: ${(await this.run(() => document.body.innerText)).slice(-900)}`);
  }
  async press(label: string, words: string, button: "left" | "right" = "left") {
    const find = (words: string) => {
      const all = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=option], .menu-item, .nav-file-title, .side-dock-ribbon-action, .suggestion-item")];
      const found = all.filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1);
      if (!found) return null;
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await this.until(`${label}: no "${words}"`, find, words);
    await new Promise(done => setTimeout(done, 120));
    const { x, y } = (await this.run(find, words))!;
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
  }
  async clickOn(selector: string) {
    const { left, top, height } = await this.run(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON(), selector) as DOMRect;
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, x: left + 12, y: top + height / 2, button: "left", clickCount: 1 });
  }
  async key(key: string, code = key, windowsVirtualKeyCode = 0, modifiers = 0) {
    for (const type of ["keyDown", "keyUp"]) await this.#send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
  }
  async type(text: string) { await this.#send("Input.insertText", { text }); }
  async picture(name: string) {
    if (!shots) return;
    await mkdir(shots, { recursive: true });
    await writeFile(join(shots, `${scenario}-${name}.png`), Buffer.from((await this.#send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  }
}

const shows = (words: string) => document.body.innerText.includes(words);

async function ready(hand: Hand) { await hand.until("the kernel runs", () => { const { plugins } = (window as any).app.plugins; return plugins.orbit?.running && document.querySelector('[aria-label="Open the sample list"], [aria-label="打开样例清单"]') || plugins.orbit?.running && (window as any).app.isMobile; }); }
async function choose(hand: Hand, words: string) {
  await hand.run(() => { (window as any).app.commands.executeCommandById("command-palette:open"); });
  await hand.until("the palette opens", () => document.querySelector(".prompt-input"));
  await hand.type(words);
  await hand.until("the palette finds " + words, words => document.querySelector(".suggestion-item.is-selected")?.textContent?.includes(words), words);
  await hand.key("Enter", "Enter", 13);
}
const quietly = async (hand: Hand) => { await hand.run(() => { document.querySelectorAll<HTMLElement>('.orbit-toast [aria-label="Close"], .orbit-toast-card button:last-child').forEach(one => one.click()); }); await hand.until("no message stands", () => !document.querySelector(".orbit-toast-card")); };
const leaves = (hand: Hand) => hand.run(() => { const all: string[] = []; (window as any).app.workspace.iterateAllLeaves((leaf: any) => { const { type, state } = leaf.getViewState(); if (type.includes("sample")) all.push(type + ":" + (state.input?.filter ?? "")); }); return all.sort(); });
const standing = (hand: Hand) => hand.run(() => {
  const { commands, viewRegistry, workspace } = (window as any).app;
  return {
    commands: Object.keys(commands.commands).filter(id => id.startsWith("orbit:")).length, types: Object.keys(viewRegistry.viewByType).filter(id => id.includes("sample")).length,
    signs: workspace.leftRibbon.items.filter((one: any) => one.id.startsWith("orbit:") && one.buttonEl).length, drawn: document.querySelectorAll(".orbit-root, .orbit-layer").length,
  };
});

async function other(session: OrbitAppSession, open: () => Promise<unknown>) {
  const known = new Set((await session.host.targets()).map((target: any) => target.id));
  await open();
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
    const target = (await session.host.targets()).find((one: any) => one.type === "page" && !known.has(one.id));
    if (!target) continue;
    const cdp = await Cdp.connect(target.webSocketDebuggerUrl), hand = new Hand((method, params) => cdp.send(method, params));
    for (const method of ["Runtime.enable", "Page.enable", "Page.bringToFront"]) await cdp.send(method);
    return hand;
  }
  throw new Error("Obsidian opened no second window");
}

const openWith = async (filter: string) => {
  await hand.run(filter => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; void orbit.me.call(orbit.named("sample.open"), { filter }); }, filter);
  await hand.until("the view stands", shows, "List " + filter);
};
const begun = Date.now();
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "shell-" + scenario, deadlineMs: 170_000, seedFiles: { "Beta.md": "words in beta\n",
  "Alpha.md": "# Alpha\n\n```orbit-sample\nhello\n```\n", "Crew.md": "# Together\n\n```orbit-crew\nours\n```\n\n```orbit-desk\nmine\n```\n", ".obsidian/hotkeys.json": JSON.stringify({ "orbit-old:open-list": [{ modifiers: ["Mod", "Shift"], key: "9" }] }),
} });
const installed = Date.now();
await withSample(session.pluginDir);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));

if (scenario === "ways") {
  step("a sign in the ribbon opens a view with its input", async () => {
    await hand.press("ribbon", "Open the sample list");
    await hand.until("the list stands", shows, "List ribbon");
    assert.deepEqual(await leaves(hand), ["orbit-sample.list:ribbon"]);
    await hand.picture("list");
  });
  step("a command opens it too, once for one input, and has the old hotkey", async () => {
    await choose(hand, "Open the sample list");
    await hand.until("the list stands", shows, "List all");
    await hand.press("ribbon", "Open the sample list");
    await hand.until("the first one comes forward", () => (window as any).app.workspace.activeLeaf.getDisplayText() === "List ribbon");
    assert.deepEqual(await leaves(hand), ["orbit-sample.list:", "orbit-sample.list:ribbon"]);
    assert.deepEqual(await hand.run(() => (window as any).app.hotkeyManager.getDefaultHotkeys("orbit:sample.open")), [{ modifiers: ["Mod", "Shift"], key: "9" }]);
    await choose(hand, "Open the sample side");
    await hand.until("the side stands", shows, "Side");
  });
  step("a refusal and an error are said once, wherever they come from", async () => {
    await choose(hand, "A refused act");
    await hand.until("the refusal is said", shows, "The sample does not allow this.");
    await hand.picture("refusal");
    for (const button of ["Unheard", "Heard"]) {
      await quietly(hand);
      await hand.press(button, button);
      await hand.until(button + " is said", shows, "The sample does not allow this.");
      assert.deepEqual(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-toast-text")].map(one => one.innerText)), ["The sample does not allow this."], button);
    }
    await quietly(hand);
    await choose(hand, "A broken act");
    await hand.until("the error is said", shows, "That did not work.");
    assert.equal(await hand.run(() => document.querySelectorAll(".notice").length), 0);
    await quietly(hand);
  });
  step("a command that lacks input opens its dialog, and only a person's press creates", async () => {
    await choose(hand, "New sample");
    await hand.until("the dialog stands", () => document.querySelector(".orbit-dialog input"));
    await hand.run(() => { document.querySelector<HTMLElement>(".orbit-dialog input")!.focus(); });
    await hand.type("First");
    await hand.picture("dialog");
    await hand.press("create", "Create");
    await hand.until("it is created", () => (window as any).orbitSample.did.includes("create:First") && !document.querySelector(".orbit-dialog"));
  });
  step("lines of menus stand in our menu and in the menu of a file", async () => {
    await hand.press("more", "More");
    await hand.until("the menu stands", () => document.querySelectorAll(".orbit-menu-line").length === 3);
    await hand.picture("menu");
    await hand.press("line", "Open the sample list");
    await hand.until("the line opens the view", shows, "List menu");
    await hand.press("file", "Alpha", "right");
    await hand.press("line of a file", "Handle this note");
    await hand.until("the operation knows the note", () => (window as any).orbitSample.did.includes("touch:Alpha.md"));
  });
} else if (scenario === "states") {
  step("switched off, only one sentence stays, and its way out brings the view back", async () => {
    await openWith("menu");
    const before = await standing(hand);
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "sample", on: false, for: "device" }, { press: orbit.press() }); });
    await hand.until("it is off", shows, "Sample is switched off.");
    await hand.picture("off");
    const off = await standing(hand);
    assert.deepEqual([off.commands, off.signs], [0, 0]);
    await hand.press("switch on", "Switch on");
    await hand.until("the view is back", () => document.querySelector(".orbit-sentence-pattern")?.textContent === "List menu");
    await hand.until("the sign is back", () => document.querySelector('.side-dock-ribbon-action[aria-label="Open the sample list"]'));
    assert.deepEqual({ ...await standing(hand), drawn: 0 }, { ...before, drawn: 0 });
  });
  step("a module that cannot start says so, and comes back after Try again", async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running, set = (on: boolean) => orbit.me.call(orbit.named("runtime.switch-module"), { module: "sample", on, for: "device" }, { press: orbit.press() });
      (window as any).orbitSample.fail = true;
      await set(false); await orbit.still(); await set(true);
    });
    await hand.until("it has failed", shows, "did not open.");
    await hand.picture("failed");
    await hand.run(() => { (window as any).orbitSample.fail = false; });
    await hand.press("again", "Try again");
    await hand.until("the view is back", () => document.querySelector(".orbit-sentence-pattern")?.textContent === "List menu");
  });
  step("in a second window the view, its messages and its dialogs stand there, and closing it ends the view", async () => {
    const second = await other(session, () => hand.run(() => { const { workspace } = (window as any).app; workspace.moveLeafToPopout(workspace.getLeavesOfType("orbit-sample.list").find((leaf: any) => leaf.getViewState().state.input?.filter === "menu")); }));
    await second.until("the view stands there", shows, "List menu");
    await second.press("heard", "Heard");
    await second.until("the message stands there", shows, "The sample does not allow this.");
    await second.press("own", "Own dialog");
    await second.until("the dialog stands there", () => document.querySelector(".orbit-dialog"));
    await second.picture("popout");
    assert.equal(await hand.run(() => document.querySelectorAll(".orbit-dialog").length), 0);
    await second.press("close", "Close");
    await second.until("the dialog is gone", () => !document.querySelector(".orbit-dialog"));
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "sample", on: false, for: "device" }, { press: orbit.press() }); });
    await second.until("it is off there too", shows, "Sample is switched off.");
    await second.press("switch on", "Switch on");
    await second.until("the view is back there", () => document.querySelector(".orbit-sentence-pattern")?.textContent === "List menu");
    const ended = await hand.run(() => (window as any).orbitSample.ended.length);
    await hand.run(() => { const { workspace } = (window as any).app; workspace.floatingSplit.children[0].win.close(); });
    await hand.until("the view has ended", (ended: number) => (window as any).orbitSample.ended.length > ended, ended);
  });
} else if (scenario === "offered") {
  const ways = () => hand.run(() => {
    const { commands, workspace } = (window as any).app, ours = /^(edges|desk|pocket|crew)\./;
    return {
      signs: workspace.leftRibbon.items.filter((one: any) => one.id.startsWith("orbit:") && one.buttonEl?.isConnected).map((one: any) => one.id.slice(6)).filter((one: string) => one !== "Open the sample list" && one !== "Open Desk extra").sort(),
      commands: Object.values<any>(commands.commands).filter(({ id }) => id.startsWith("orbit:") && ours.test(id.slice(6))).filter(one => one.checkCallback(true)).map(({ id }) => id.slice(6)).sort(),
    };
  });
  const deny = (denied: string[], tell = true) => hand.run(async (denied, tell) => { (window as any).orbitEdges.denied = denied; const { orbit } = (window as any).app.plugins.plugins.orbit.running; if (tell) orbit.rightsChanged(); await orbit.still(); }, denied, tell);
  const all = { signs: ["Choose an item", "Guarded act", "Open Desk tool"], commands: ["desk.open", "edges.choose", "edges.guarded"] };
  step("ribbon and commands hold only what can be done here, now, by this person", async () => {
    assert.deepEqual(await ways(), all);
    await hand.picture("ribbon");
    await deny(["edges.guarded"]);
    assert.deepEqual(await ways(), { signs: ["Choose an item", "Open Desk tool"], commands: ["desk.open", "edges.choose"] });
    await deny([]);
    assert.deepEqual(await ways(), all);
  });
  step("asked again at the press, it says why it is not done", async () => {
    await deny(["edges.guarded"], false);
    await hand.press("sign", "Guarded act");
    await hand.until("the reason is said", shows, "The keeper does not allow this.");
    await quietly(hand);
    await deny([]);
    await hand.press("sign", "Guarded act");
    await hand.until("it is done", () => (window as any).orbitEdges.did.includes("guarded"));
  });
  step("the menu of a file asks with this file, and again at the press", async () => {
    await deny(["edges.mark:Beta.md"]);
    await hand.press("file", "Beta", "right");
    await hand.until("the menu stands", () => [...document.querySelectorAll<HTMLElement>(".menu-item")].some(one => one.innerText.trim() === "Handle this note"));
    assert.equal(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu-item")].some(one => one.innerText.trim() === "Mark this note")), false);
    await hand.key("Escape", "Escape", 27);
    await hand.press("file", "Alpha", "right");
    await deny(["edges.mark:Alpha.md"], false);
    await hand.press("line", "Mark this note");
    await hand.until("the reason is said", shows, "The keeper does not allow this.");
    assert.equal(await hand.run(() => (window as any).orbitEdges.did.some((one: string) => one.startsWith("mark"))), false);
    await deny([]);
  });
} else if (scenario === "lost") {
  const show = (type: string, state: object = {}) => hand.run(async (type, state) => { await (window as any).app.workspace.getLeaf("tab").setViewState({ type, active: true, state }); }, type, state);
  const pane = () => hand.run(() => { const { view } = (window as any).app.workspace.activeLeaf; return { says: view.contentEl.querySelector(".orbit-empty-state-reason")?.innerText, buttons: [...view.contentEl.querySelectorAll("button")].map((one: any) => one.innerText.trim()), state: view.leaf.getViewState().state }; });
  const turn = (module: string, on: boolean) => hand.run(async (module, on) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module, on, for: "device" }, { press: orbit.press() }); await orbit.still(); }, module, on);
  step("each reason has its own sentence, and only what the person can change has a button", async () => {
    await show("orbit-desk.view");
    await hand.until("the view stands", shows, "Desk tool stands here.");
    await turn("desk", false);
    await hand.until("it is off", shows, "Desk tool is switched off.");
    assert.deepEqual((await pane()).buttons, ["Switch on"]);
    await hand.press("on", "Switch on");
    await hand.until("the view is back", shows, "Desk tool stands here.");
    for (const [type, says] of [["orbit-pocket.view", "Pocket tool does not work on this device."], ["orbit-crew.view", "Crew board is not for this workspace."]] as const) {
      await show(type);
      await hand.until("it says why", shows, says);
      assert.deepEqual((await pane()).buttons, [], says);
    }
    await hand.picture("elsewhere");
  });
  step("what stands on a module that is off names each one that has to be switched on, in turn", async () => {
    await turn("ondesk", false);
    await turn("desk", false);
    await show("orbit-ondesk.view");
    await hand.until("the lower one is named", shows, "Desk tool is switched off.");
    await hand.press("on", "Switch on");
    await hand.until("then this one", shows, "Desk extra is switched off.");
    await hand.press("on", "Switch on");
    await hand.until("the view stands", shows, "Desk extra stands here.");
  });
  step("input that is no longer valid stays in the layout, the module is not asked, and the way back opens", async () => {
    await show("orbit-edges.one", { input: { id: 999 } });
    await hand.until("it says so", shows, "What was open here can't be found.");
    await hand.picture("lost");
    const lost = { says: "What was open here can't be found.", buttons: ["Choose an item", "Close"], state: { input: { id: 999 } } };
    assert.deepEqual(await pane(), lost);
    await hand.run(async () => { await (window as any).app.workspace.saveLayout(); });
    await session.relaunch();
    await ready(hand);
    await hand.until("it says so again", shows, lost.says);
    assert.deepEqual(await pane(), lost);
    assert.deepEqual(await hand.run(() => (window as any).orbitEdges.drawn.filter((one: string) => one.startsWith("edges.one"))), []);
    await hand.press("back", "Choose an item");
    await hand.until("one can choose", shows, "All items stands here.");
    await show("old-edges-one", { id: "kept", oldSort: "asc" });
    await hand.until("the old layout still knows its item", shows, "One item stands here.");
    assert.deepEqual((await pane()).state, { input: { id: "kept" } });
  });
  step("a block of a team feature stays the text it is for somebody alone, and is drawn for a team", async () => {
    const look = (mode: string) => hand.run(async mode => { const { workspace, vault } = (window as any).app; await workspace.getLeaf("tab").openFile(vault.getAbstractFileByPath("Crew.md"), { state: { mode, source: false } }); }, mode);
    await look("preview");
    await hand.until("the other block is drawn", () => (window as any).app.workspace.activeLeaf.view.contentEl.innerText.includes("Desk tool stands here."));
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.view.contentEl.querySelector("pre > code.language-orbit-crew")?.textContent.trim()), "ours");
    await hand.picture("alone");
    await look("source");
    await hand.until("the other block is drawn in the editor", () => (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".block-language-orbit-desk"));
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.view.contentEl.querySelectorAll(".block-language-orbit-crew").length), 0);
    await hand.run(async () => {
      const { plugins } = (window as any).app;
      await plugins.disablePlugin("orbit");
      let kept: any;
      Object.defineProperty(plugins.plugins, "orbit", { configurable: true, enumerable: true, get: () => kept, set: next => { if (next) next.setup.workspace = { kind: "team", name: "Crew" }; kept = next; } });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("the kernel runs for a team", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
    await hand.until("the block is drawn in the open editor", () => (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".block-language-orbit-crew")?.innerText.includes("Crew board stands here."));
    await look("preview");
    await hand.until("the block is drawn in reading view", () => (window as any).app.workspace.activeLeaf.view.contentEl.innerText.includes("Crew board stands here."));
    await hand.picture("team");
  });
} else if (scenario === "restart") {
  step("after a restart the views come back with their input, and an old view type opens the new one", async () => {
    await hand.run(async () => { const { workspace } = (window as any).app; await workspace.getLeaf("tab").setViewState({ type: "old-sample-list", active: true, state: { filter: "old" } }); });
    await hand.until("the old type opens the new view", shows, "List old");
    await openWith("kept");
    await hand.until("the title follows", () => (window as any).app.workspace.activeLeaf.getDisplayText() === "List kept");
    const before = await leaves(hand);
    await hand.run(async () => { await (window as any).app.workspace.saveLayout(); });
    await session.relaunch();
    await ready(hand);
    await hand.until("the view is back", shows, "List kept");
    assert.deepEqual(before, ["orbit-sample.list:kept", "orbit-sample.list:old"]);
    assert.deepEqual(await leaves(hand), before);
  });
  step("a view in a second window comes back there after a restart, with its input", async () => {
    await other(session, () => hand.run(async () => { await (window as any).app.workspace.openPopoutLeaf().setViewState({ type: "orbit-sample.list", active: true, state: { input: { filter: "beside" } } }); }));
    await hand.run(async () => { await (window as any).app.workspace.saveLayout(); });
    await session.relaunch();
    await ready(hand);
    const there = () => { let found = ""; (window as any).app.workspace.iterateAllLeaves((leaf: any) => { if (leaf.view.containerEl.ownerDocument !== document && leaf.getViewState().state.input?.filter === "beside") found = leaf.view.containerEl.innerText; }); return found.includes("List beside"); };
    await hand.until("the view stands in its own window", there);
    await hand.run(() => { (window as any).app.workspace.floatingSplit.children[0].win.close(); });
  });
  step("a block of a note is drawn", async () => {
    await hand.run(async () => { const { workspace, vault } = (window as any).app; await workspace.getLeaf("tab").openFile(vault.getAbstractFileByPath("Alpha.md"), { state: { mode: "preview" } }); });
    await hand.until("the block stands", shows, "Block hello");
  });
  step("unloaded, nothing is left, three times over", async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await hand.run(async () => { const { plugins } = (window as any).app, plugin = plugins.plugins.orbit; await plugins.disablePlugin("orbit"); await plugin.close(); });
      await hand.until("nothing of it is drawn", () => !document.querySelector(".orbit-root, .orbit-layer"));
      assert.deepEqual(await standing(hand), { commands: 0, types: 0, signs: 0, drawn: 0 });
      await hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
      await ready(hand);
      await hand.until("the view is back", () => document.querySelector(".orbit-sentence-pattern"));
    }
  });
} else if (scenario === "note") {
  const note = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("sample.look"), {})).out.note; });
  const openAlpha = (mode: string) => hand.run(async mode => { const { workspace, vault } = (window as any).app; await workspace.getLeaf(false).openFile(vault.getAbstractFileByPath("Alpha.md"), { state: { mode, source: false } }); }, mode);
  const select = (all: boolean) => hand.run(all => { const { editor } = (window as any).app.workspace.activeEditor; editor.focus(); if (all) editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 5 }); else editor.setCursor(0); }, all);
  step("no note is open, then one, and words are selected in the editor", async () => {
    assert.equal(await note(), null);
    await openAlpha("source");
    assert.deepEqual(await note(), { path: "Alpha.md", selected: false });
    await select(true);
    assert.deepEqual(await note(), { path: "Alpha.md", selected: true });
    await select(false);
    assert.deepEqual(await note(), { path: "Alpha.md", selected: false });
  });
  step("the note and its selection stay in a dialog, in the sidebar and with the palette", async () => {
    await select(true);
    await choose(hand, "New sample");
    await hand.until("the dialog stands", () => document.querySelector(".orbit-dialog input"));
    await hand.run(() => { document.querySelector<HTMLElement>(".orbit-dialog input")!.focus(); });
    assert.deepEqual(await note(), { path: "Alpha.md", selected: true });
    await hand.press("close", "Close");
    await choose(hand, "Open the sample side");
    await hand.until("the side stands", shows, "Side");
    assert.deepEqual(await note(), { path: "Alpha.md", selected: true });
  });
  step("words selected in the reading view count, also after the palette has taken the focus", async () => {
    await openAlpha("preview");
    await hand.until("it is read", () => document.querySelector(".markdown-preview-view h1"));
    assert.deepEqual(await note(), { path: "Alpha.md", selected: false });
    const words = await hand.run(() => { const { left, top, height } = document.querySelector(".markdown-preview-view h1")!.getBoundingClientRect(); return { x: left + 12, y: top + height / 2 }; });
    for (const type of ["mousePressed", "mouseReleased", "mousePressed", "mouseReleased"].entries()) await session.host.cdp!.send("Input.dispatchMouseEvent", { type: type[1], ...words, button: "left", clickCount: type[0] < 2 ? 1 : 2 });
    assert.equal(await hand.run(() => String(getSelection())), "Alpha");
    assert.deepEqual(await note(), { path: "Alpha.md", selected: true });
    await choose(hand, "A refused act");
    await hand.until("the refusal is said", shows, "The sample does not allow this.");
    assert.deepEqual(await note(), { path: "Alpha.md", selected: true });
  });
  step("in a second window it is the note there, and a tab that covers the note ends it", async () => {
    const second = await other(session, () => hand.run(async () => { const { workspace, vault } = (window as any).app; await workspace.openPopoutLeaf().openFile(vault.getAbstractFileByPath("Beta.md")); }));
    await second.until("the note stands there", shows, "in beta");
    await second.clickOn(".cm-line, .markdown-preview-view p");
    assert.deepEqual(await note(), { path: "Beta.md", selected: false });
    await hand.run(async () => { const { workspace, vault } = (window as any).app; workspace.floatingSplit.children[0].win.close(); await vault.rename(vault.getAbstractFileByPath("Alpha.md"), "Gamma.md"); });
    await hand.run(() => { const { workspace } = (window as any).app; workspace.setActiveLeaf(workspace.getLeavesOfType("markdown")[0], { focus: true }); });
    assert.equal((await note())?.path, "Gamma.md");
    await openWith("over");
    assert.equal(await note(), null);
  });
} else {
  step("in Chinese, dark and on a phone the ways lead to the same", async () => {
    await hand.run(() => { localStorage.setItem("language", "zh"); (window as any).app.vault.setConfig("theme", "obsidian"); return (window as any).app.vault.saveConfig?.(); });
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await new Promise(done => setTimeout(done, 2500));
    await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
    await ready(hand);
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:sample.open"); });
    await hand.until("the list stands", shows, "清单 全部");
    await hand.picture("list");
    await hand.press("heard", "等结果");
    await hand.until("the refusal is said", shows, "样例不允许这样做。");
    await hand.picture("refusal");
    await quietly(hand);
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:sample.create"); });
    await hand.until("the dialog stands", () => document.querySelector(".orbit-dialog input"));
    await hand.picture("dialog");
    await hand.press("close", "关闭");
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "sample", on: false, for: "device" }, { press: orbit.press() }); });
    await hand.until("it is off", shows, "“样例”已关闭。");
    await hand.picture("off");
    await hand.press("on", "开启");
    await hand.until("it is back", shows, "清单 全部");
  });
}

let failed = 0;
const start = Date.now();
try {
  await session.launch({ enableOrbit: true });
  await ready(hand);
  console.log(`${scenario}: built and installed in ${installed - begun} ms, Obsidian stands after ${Date.now() - start} ms`);
  for (const [name, work] of steps) {
    const began = Date.now();
    try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1200)}`); await hand.picture("wrong-" + failed).catch(() => {}); if (failed === 3) break; }
  }
  const errors = session.host.consoleErrors.filter((one: string) => !/broken on purpose|told to fail/.test(one));
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
