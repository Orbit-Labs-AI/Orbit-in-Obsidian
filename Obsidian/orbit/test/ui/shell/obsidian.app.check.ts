// The shell in the real Obsidian, in an isolated profile and vault, with a module of the tests: node test/ui/shell/obsidian.app.check.ts [ways|links|states|offered|lost|team|restart|note|phone|detail] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Cdp } from "../../../../orbit-collab-core/e2e/host.mjs";
import { openOrbitApp, type OrbitAppSession } from "../../e2e/app.ts";
import { Hand, MOD, installWith, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["ways", "links", "states", "offered", "lost", "team", "restart", "note", "phone", "detail"] as const;
const { part: scenario, shots } = appCheckArgs(appParts), pictures = shots && join(shots, scenario + "-");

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
const standing = (hand: Hand, of = "orbit:") => hand.run((of: string) => {
  const { commands, viewRegistry, workspace } = (window as any).app;
  return {
    commands: Object.keys(commands.commands).filter(id => id.startsWith("orbit:") && id.includes(of)).length, types: Object.keys(viewRegistry.viewByType).filter(id => id.includes("sample")).length,
    signs: workspace.leftRibbon.items.filter((one: any) => one.id.startsWith("orbit:") && one.id.includes(of) && one.buttonEl).length, drawn: document.querySelectorAll(".orbit-root, .orbit-layer").length,
  };
}, of);

async function other(session: OrbitAppSession, open: () => Promise<unknown>) {
  const known = new Set((await session.host.targets()).map((target: any) => target.id));
  await open();
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
    const target = (await session.host.targets()).find((one: any) => one.type === "page" && !known.has(one.id));
    if (!target) continue;
    const cdp = await Cdp.connect(target.webSocketDebuggerUrl), hand = new Hand((method, params) => cdp.send(method, params), pictures);
    for (const method of ["Runtime.enable", "Page.enable", "Page.bringToFront"]) await cdp.send(method);
    return hand;
  }
  throw new Error("Obsidian opened no second window");
}

const openWith = async (filter: string) => {
  await hand.run(filter => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; void orbit.me.call(orbit.named("sample.open"), { filter }); }, filter);
  await hand.until("the view stands", shows, "List " + filter);
};
const show = (type: string, state: object = {}) => hand.run(async (type, state) => { await (window as any).app.workspace.getLeaf("tab").setViewState({ type, active: true, state }); }, type, state);
const pane = () => hand.run(() => { const { view } = (window as any).app.workspace.activeLeaf; return { says: view.contentEl.querySelector(".orbit-empty-state-reason")?.innerText, buttons: [...view.contentEl.querySelectorAll("button")].map((one: any) => one.innerText.trim()), state: view.leaf.getViewState().state }; });
const turn = (module: string, on: boolean) => hand.run(async (module, on) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module, on, for: "device" }, { press: orbit.press() }); await orbit.still(); }, module, on);
const begun = Date.now();
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "shell-" + scenario, deadlineMs: 170_000, seedFiles: { "Beta.md": "words in beta\n",
  "Alpha.md": "# Alpha\n\n```orbit-sample\nhello\n```\n", "Together.md": "# Together\n\n```orbit-crew\nours\n```\n\n```orbit-beside\ntheirs\n```\n\n```orbit-desk\nmine\n```\n", ".obsidian/hotkeys.json": JSON.stringify({ "app:go-back": [{ modifiers: ["Mod", "Shift"], key: "J" }], "orbit-old:open-list": [{ modifiers: ["Mod", "Shift"], key: "9" }] }),
} });
if (scenario !== "detail") await installWith(session.pluginDir, "../../test/ui/shell/index.ts", ["offered", "lost", "team", "phone"].includes(scenario) ? "withEdges" : "modules");
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures);

if (scenario === "detail") {
  step("a page opened by detail.open receives later rows and can still start the task", async () => {
    const call = (name: string, input: object) => hand.run(async (name, input) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named(name), input)).out;
    }, name, input);
    const { tasks: [task] } = await call("task.create", { title: "Prepare the map" });
    await call("detail.open", { item: task });
    const title = (words: string) => document.querySelector(".orbit-dialog-title")?.textContent?.includes(words);
    await hand.until("the opened task is visible", title, "Prepare the map");
    await call("task.update", { tasks: [task], set: { title: "Check the map" } });
    await hand.until("the page follows changes after the opening call finished", title, "Check the map");
    await hand.press("start from the page", "Start");
    await hand.until("the page wrote the new status", async task => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("task.get"), { task })).out.fields.status === "in-progress";
    }, task);
    await hand.picture("started");
  });
} else if (scenario === "links") {
  step("a link received while loading and an older address open their views; a broken one opens nothing", async () => {
    const actions = await hand.run(async () => {
      const { plugins, vault } = (window as any).app, plugin = plugins.plugins.orbit;
      await plugins.disablePlugin("orbit");
      await plugin.close();
      const base = Object.getPrototypeOf(Object.getPrototypeOf(plugin)), register = base.registerObsidianProtocolHandler;
      const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
      let first: Promise<void> | undefined;
      base.registerObsidianProtocolHandler = function(action: string, handler: (params: Record<string, string>) => Promise<void>) {
        register.call(this, action, handler);
        if (this.manifest.id === "orbit") {
          handlers.set(action, handler);
          if (action === "orbit") first = handler({ action, vault: vault.getName(), open: "sample", filter: "Now" });
        }
      };
      try {
        await plugins.enablePlugin("orbit");
        await plugins.plugins.orbit.ready;
      } finally { base.registerObsidianProtocolHandler = register; }
      await first;
      await handlers.get("sample-old")!({ action: "sample-old", filter: "Earlier" });
      await handlers.get("orbit")!({ action: "orbit", open: "sample", filter: "../outside" });
      await handlers.get("orbit")!({ action: "orbit", open: "sample", filter: "\u202Espoof" });
      await Promise.all(Array.from({ length: 20 }, () => handlers.get("orbit")!({ action: "orbit", open: "sample", filter: "Burst" })));
      await handlers.get("orbit")!({ action: "orbit", open: "sample", filter: "Burst" });
      const { orbit } = plugins.plugins.orbit.running;
      await Promise.all(Array.from({ length: 20 }, () => orbit.me.call(orbit.named("sample.open"), { filter: "Direct" })));
      await Promise.all(Array.from({ length: 20 }, (_, i) => handlers.get("orbit")!({ action: "orbit", open: "sample", filter: "Flood " + i })));
      const upperVault = vault.getName().toUpperCase();
      (window as any).app.workspace.protocolHandler.execCapacitorUrl(`obsidian://orbit?open=sample&filter=${encodeURIComponent("hello + 👩‍💻")}&vault=${encodeURIComponent(upperVault)}`);
      return [...handlers.keys()].sort();
    });
    assert.deepEqual(actions, ["orbit", "sample-old"]);
    await hand.until("the space, plus and emoji link opens via Obsidian's parser", shows, "List hello + 👩‍💻");
    await hand.until("one neutral refusal", shows, "This link can't be opened.");
    const open = await leaves(hand);
    assert.equal(open.filter(one => one === "orbit-sample.list:Burst").length, 1, JSON.stringify(open));
    assert.equal(open.filter(one => one === "orbit-sample.list:Direct").length, 1, JSON.stringify(open));
    assert.equal(open.filter(one => one.startsWith("orbit-sample.list:Flood ")).length, 3, JSON.stringify(open));
    assert.equal(open.includes("orbit-sample.list:hello + 👩‍💻"), true, JSON.stringify(open));
    assert.equal(open.some(one => one.includes("spoof")), false, JSON.stringify(open));
    await hand.picture("views");
  });
} else if (scenario === "ways") {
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
    await hand.until("the error is said", shows, "“A broken act” did not work.");
    assert.equal(await hand.run(shows, "Try again"), true);
    assert.equal(await hand.run(shows, "reopen Orbit"), false);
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
    const off = await standing(hand, "sample");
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
      signs: workspace.leftRibbon.items.filter((one: any) => one.id.startsWith("orbit:") && one.buttonEl?.isConnected).map((one: any) => one.id.slice(6)).filter((one: string) => /^(Choose an item|Guarded act|Lacks a target|Crew act|Open (Desk tool|Pocket tool|Crew board))$/.test(one)).sort(),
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
  step("a line that was withdrawn while the menu stood open does nothing, and that is said without a name", async () => {
    await hand.press("file", "Alpha", "right");
    await hand.until("the menu stands", () => [...document.querySelectorAll<HTMLElement>(".menu-item")].some(one => one.innerText.trim() === "Mark at the desk"));
    await turn("desk", false);
    await hand.press("line", "Mark at the desk");
    await hand.until("it is refused", shows, "That can't be used here now.");
    assert.equal(await hand.run(() => (window as any).orbitEdges.did.some((one: string) => one.startsWith("mark"))), false);
    await quietly(hand);
    await turn("desk", true);
  });
  step("a command that lacks an open note keeps its hotkey, the palette hides it, and the hotkey says what is missing", async () => {
    const mark = () => hand.run(() => { const { commands, hotkeyManager } = (window as any).app; return { known: "orbit:edges.mark" in commands.commands, listed: commands.listCommands().some((one: any) => one.id === "orbit:edges.mark"), keys: hotkeyManager.printHotkeyForCommand("orbit:edges.mark") !== "" }; });
    const press = () => hand.key("K", "KeyK", 75, MOD | 8);
    assert.deepEqual(await mark(), { known: true, listed: false, keys: true });
    await press();
    await hand.until("it says what is missing", shows, "Open a note first.");
    await hand.picture("no-note");
    await quietly(hand);
    await hand.run(() => { const { setting } = (window as any).app; setting.open(); setting.openTabById("hotkeys"); });
    await hand.until("Obsidian's list of hotkeys holds it", () => (window as any).app.setting.activeTab?.containerEl.innerText.includes("Mark this note"));
    await hand.run(() => { (window as any).app.setting.close(); });
    await hand.run(async () => { const { workspace, vault } = (window as any).app; await workspace.getLeaf("tab").openFile(vault.getAbstractFileByPath("Alpha.md"), { active: true }); });
    await hand.until("the palette offers it", () => (window as any).app.commands.listCommands().some((one: any) => one.id === "orbit:edges.mark"));
    assert.deepEqual(await mark(), { known: true, listed: true, keys: true });
    await press();
    await hand.until("it is done with the open note", () => (window as any).orbitEdges.did.includes("mark:Alpha.md"));
    await deny(["edges.mark"]);
    assert.equal((await mark()).known, false);
    await deny([]);
    assert.equal(await hand.run(() => "orbit:edges.crew-act" in (window as any).app.commands.commands), false);
  });
  step("keys that the person has given to another command are not taken from it, and our command stands without any", async () => {
    assert.deepEqual(await hand.run(() => { const { commands, hotkeyManager } = (window as any).app; return ["orbit:edges.guarded", "app:go-back"].map(id => [id in commands.commands, hotkeyManager.printHotkeyForCommand(id) !== ""]); }), [[true, false], [true, true]]);
  });
} else if (scenario === "lost") {
  step("each reason has its own sentence, and only what the person can change has a button", async () => {
    await show("orbit-desk.view");
    await hand.until("the view stands", shows, "Desk tool stands here.");
    await turn("desk", false);
    await hand.until("it is off", shows, "Desk tool is switched off.");
    assert.deepEqual((await pane()).buttons, ["Switch on"]);
    await hand.press("on", "Switch on");
    await hand.until("the view is back", shows, "Desk tool stands here.");
    await show("orbit-pocket.view");
    await hand.until("it says why", shows, "Pocket tool works on a phone or a tablet.");
    assert.deepEqual((await pane()).buttons, []);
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
} else if (scenario === "team") {
  const NOTHING = "There is nothing to show here right now.", ours = /crew|团队/i;
  const look = (mode: string) => hand.run(async mode => { const { workspace, vault } = (window as any).app; await workspace.getLeaf("tab").openFile(vault.getAbstractFileByPath("Together.md"), { state: { mode, source: false } }); }, mode);
  const raw = (block: string) => hand.run(block => (window as any).app.workspace.activeLeaf.view.contentEl.querySelector("pre > code.language-orbit-" + block)?.textContent.trim(), block);
  const asTeam = async () => {
    await hand.run(async () => {
      const { plugins, vault: { adapter } } = (window as any).app, old = plugins.plugins.orbit;
      await adapter.mkdir("Collaboration/team");
      await plugins.disablePlugin("orbit");
      await old.close();
      let kept: any;
      Object.defineProperty(plugins.plugins, "orbit", { configurable: true, enumerable: true, get: () => kept, set: next => { if (next) next.setup.workspace = { kind: "team", name: "Crew" }; kept = next; } });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("the kernel runs for a team", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
  };
  const tabs = () => hand.run(() => {
    const all: { type: string; title: string; icon: string; head: string; state: unknown; deferred: boolean }[] = [];
    (window as any).app.workspace.iterateAllLeaves((leaf: any) => { const { type, title, icon, state } = leaf.getViewState(); if (/crew|beside/.test(type)) all.push({ type, title, icon, head: leaf.tabHeaderInnerTitleEl.textContent, state, deferred: leaf.isDeferred }); });
    return all.sort((a, b) => a.type < b.type ? -1 : 1);
  });
  const input = { input: { id: "kept" } };
  step("alone, a view of a team says nothing of it, whichever condition leads there", async () => {
    for (const [type, state] of [["orbit-crew.view", {}], ["orbit-beside.view", input]] as const) {
      await show(type, state);
      await hand.until("it is neutral", (says: string) => (window as any).app.workspace.activeLeaf.view.contentEl.innerText.includes(says), NOTHING);
      assert.deepEqual(await pane(), { says: NOTHING, buttons: [], state });
      const { title, icon, page } = await hand.run(() => { const { view } = (window as any).app.workspace.activeLeaf; return { title: view.getDisplayText(), icon: view.getIcon(), page: document.body.innerText }; });
      assert.deepEqual([title, icon, ours.test(page)], ["Orbit", "orbit-mark", false]);
    }
    await hand.picture("neutral");
  });
  step("a block of a team feature stays the text it is for somebody alone, and is drawn for a team", async () => {
    await look("preview");
    await hand.until("the other block is drawn", () => (window as any).app.workspace.activeLeaf.view.contentEl.innerText.includes("Desk tool stands here."));
    assert.deepEqual([await raw("crew"), await raw("beside")], ["ours", "theirs"]);
    await hand.picture("alone");
    await look("source");
    await hand.until("the other block is drawn in the editor", () => (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".block-language-orbit-desk"));
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.view.contentEl.querySelectorAll(".block-language-orbit-crew, .block-language-orbit-beside").length), 0);
    await asTeam();
    for (const [block, says] of [["crew", "Crew board stands here."], ["beside", "Beside the crew stands here."]] as const) await hand.until("the block is drawn in the open editor", (block: string, says: string) => (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".block-language-orbit-" + block)?.innerText.includes(says), block, says);
    await look("preview");
    await hand.until("the blocks are drawn in reading view", () => ["Crew board stands here.", "Beside the crew stands here."].every(says => (window as any).app.workspace.activeLeaf.view.contentEl.innerText.includes(says)));
    await hand.picture("team");
  });
  step("its tabs are neutral from the first moment of a start alone, and whole again when the team is back", async () => {
    await hand.run(async () => { const { workspace } = (window as any).app; workspace.detachLeavesOfType("markdown"); for (const type of ["orbit-crew.view", "orbit-beside.view"]) workspace.detachLeavesOfType(type); });
    await show("orbit-crew.view");
    await hand.until("the first stands", shows, "Crew board stands here.");
    await show("orbit-beside.view", input);
    await hand.until("the second stands", shows, "Beside the crew stands here.");
    const before = await tabs();
    assert.deepEqual(before.map(({ title, icon, head }) => [title, icon, head]), [["Beside the crew", "users", "Beside the crew"], ["Crew board", "monitor", "Crew board"]]);
    await hand.run(async () => { const { workspace, vault } = (window as any).app; await workspace.saveLayout(); await vault.adapter.rmdir("Collaboration", true); await vault.adapter.remove("Orbit-Ob/team.json"); });
    await session.relaunch();
    await ready(hand);
    await hand.until("the open one is neutral", shows, NOTHING);
    const alone = await tabs(), early = await hand.run(() => (window as any).orbitEdges.early);
    await hand.picture("restarted");
    assert.deepEqual(alone.map(({ deferred }) => deferred), [false, true]);
    assert.deepEqual(alone.map(({ title, icon, head }) => [title, icon, head]), [["Orbit", "orbit-mark", "Orbit"], ["Orbit", "orbit-mark", "Orbit"]]);
    assert.deepEqual(alone.map(({ type, state }) => [type, state]), before.map(({ type, state }) => [type, state]));
    assert.ok(early.includes(NOTHING) && early.includes("Orbit"), JSON.stringify(early));
    assert.deepEqual(early.filter((one: string) => ours.test(one)), []);
    await hand.run(async () => { await (window as any).app.workspace.saveLayout(); });
    await asTeam();
    await hand.until("the view is whole again", shows, "Beside the crew stands here.");
    assert.deepEqual(await hand.run(() => (window as any).orbitEdges.drawn.at(-1)), 'beside.view:{"id":"kept"}');
    assert.deepEqual((await tabs()).map(({ title, icon, head, state }) => ({ title, icon, head, state })), before.map(({ title, icon, head, state }) => ({ title, icon, head, state })));
    await hand.picture("back");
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
  const look = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("sample.look"), {})).out; });
  const note = async () => (await look()).note;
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
  step("redrawing a heading while the palette opens keeps the words, placing a caret clears them", async () => {
    const heading = () => document.querySelector(".markdown-preview-view h1");
    await hand.until("the heading is drawn", heading);
    await hand.run(() => {
      const title = document.querySelector(".markdown-preview-view h1")!, view = title.closest<HTMLElement>(".markdown-preview-view")!;
      view.focus();
      getSelection()!.selectAllChildren(title);
      document.dispatchEvent(new Event("selectionchange"));
      view.addEventListener("focusout", () => {
        const block = title.closest(".markdown-preview-section > *")!, parent = block.parentNode!, next = block.nextSibling;
        block.remove();
        parent.insertBefore(block, next);
      }, { once: true });
      (window as any).app.commands.executeCommandById("command-palette:open");
    });
    await hand.until("the palette opens", () => document.querySelector(".prompt-input"));
    await hand.key("Escape", "Escape", 27);
    await hand.until("the palette closes", () => !document.querySelector(".prompt-input"));
    assert.deepEqual((await look()).words, ["Alpha"]);
    await hand.until("the heading is drawn again", heading);
    await hand.run(() => getSelection()!.collapse(document.querySelector(".markdown-preview-view h1")!.firstChild, 1));
    assert.deepEqual(await note(), { path: "Alpha.md", selected: false });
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
    await hand.until("it is off", shows, "“样例”已停用。");
    await hand.picture("off");
    await hand.press("on", "启用");
    await hand.until("it is back", shows, "清单 全部");
    await show("orbit-crew.view");
    await hand.until("what is for a team stays neutral", shows, "这里现在没有可以显示的内容。");
    assert.equal(await hand.run(() => document.body.innerText.includes("团队")), false);
    await hand.picture("neutral");
  });
}

const running = () => hand.until("the task commands are ready", () => !!(window as any).app.plugins.plugins.orbit?.running && !!(window as any).app.commands.commands["orbit:task.new"]);
await walk(session, hand, scenario, scenario === "detail" ? running : () => ready(hand), steps, /broken on purpose|told to fail/);
