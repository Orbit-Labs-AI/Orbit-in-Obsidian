// Places under the title in the real Obsidian, in an isolated profile and vault without a ribbon: node test/ui/shell/places.app.check.ts [real|tabs|windows|states|team|keys|sizes|phone] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, otherWindow, pastFirstPage, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["real", "tabs", "windows", "states", "team", "keys", "sizes", "phone"] as const;
const { part: scenario, shots } = appCheckArgs(appParts), pictures = shots && join(shots, scenario + "-");
const session = await openOrbitApp({ name: "places-" + scenario, deadlineMs: 110_000, seedFiles: { "Lookup.md": "# Lookup\n", ".obsidian/appearance.json": JSON.stringify({ showRibbon: false }) } });
if (scenario !== "real") await installWith(session.pluginDir, "../../test/ui/shell/places-sample.ts", "places", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures);
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const ready = () => hand.until("the kernel runs", () => { const { app } = window as any; return app?.plugins?.plugins?.orbit?.running && app.commands.commands["orbit:board.open"]; });
const command = (id: string) => hand.run(id => (window as any).app.commands.executeCommandById(id), id);

const titleMenu = async (at = hand) => {
  const point = await at.run(() => {
    const { workspace } = (window as any).opener?.app ?? (window as any).app;
    const { x, y, width, height } = workspace.activeLeaf.view.contentEl.querySelector(".orbit-page-title button").getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await at.click(point.x, point.y);
  await at.until("places under the title", () => document.querySelector('.orbit-menu-line[data-line^="places."]'));
};
const now = async () => {
  await titleMenu();
  const found = await hand.run(() => {
    const buttons = [...document.querySelectorAll<HTMLElement>('.orbit-menu-line[data-line^="places."]')];
    const current = buttons.filter(one => one.getAttribute("aria-current") === "page").map(one => one.dataset.line!.slice(7));
    const content = (window as any).app.workspace.activeLeaf.view.contentEl as HTMLElement;
    const { view } = (window as any).app.workspace.activeLeaf;
    const turns = Boolean(document.querySelector(".orbit-menu-section[data-places]"));
    return { line: buttons.map(one => one.dataset.line!.split(".")[1]!), here: current[0] ?? (turns && buttons.length ? view.getViewType().replace("orbit-", "") : null), current, stops: content.querySelectorAll(".orbit-page-title button:not([tabindex='-1'])").length };
  });
  await hand.key("Escape", "Escape", 27);
  await hand.until("the menu closes", () => !document.querySelector(".orbit-menu"));
  return found;
};
const tabs = () => hand.run(() => { const all: string[] = []; (window as any).app.workspace.iterateRootLeaves((leaf: any) => { all.push(leaf.view.getViewType().replace("orbit-", "")); }); return all; });
const comes = (type: string, at = hand) => at.until(`${type} comes`, (type: string) => { const app = (window as any).opener?.app ?? (window as any).app, { view } = app.workspace.activeLeaf; return view.getViewType() === "orbit-" + type && view.contentEl.querySelector(".orbit-page-title button"); }, type);
const go = async (id: string, at = hand, modifiers = 0) => {
  await titleMenu(at);
  const point = await at.run((id: string) => {
    const one = document.querySelector(`.orbit-menu-line[data-line="places.${id}"]`);
    if (!one) return null;
    one.scrollIntoView({ block: "nearest" });
    const { left, top, width, height } = one.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  }, id);
  assert.ok(point, `${id} is in the title menu`);
  if (!modifiers) return at.click(point.x, point.y);
  for (const type of ["mousePressed", "mouseReleased"]) await session.host.cdp!.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1, modifiers });
};
const find = async (words: string, at = hand, whole = words) => {
  await at.searchPage();
  await at.run(() => { const field = document.activeElement as HTMLInputElement; field.setSelectionRange(field.value.length, field.value.length); });
  await at.type(words);
  await at.until("it is typed", (words: string) => { const app = (window as any).opener?.app ?? (window as any).app; return app.workspace.activeLeaf.view.contentEl.querySelector("input").value === words; }, whole);
  await at.focusPageTitle();
};
const searched = (words: string, at = hand) => at.until(`the search says "${words}"`, (words: string) => { const app = (window as any).opener?.app ?? (window as any).app; return app.workspace.activeLeaf.view.contentEl.querySelector("input")?.value === words; }, words);
const activate = (which: number) => hand.run(which => { const { workspace } = (window as any).app, all: any[] = []; workspace.iterateRootLeaves((leaf: any) => { all.push(leaf); }); workspace.setActiveLeaf(all[which], { focus: true }); }, which);
const turn = (module: string, on: boolean) => hand.run(async (module, on) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module, on, for: "device" }, { press: orbit.press() }); await orbit.still(); }, module, on);
const still = (ms = 150) => new Promise(done => setTimeout(done, ms));

if (scenario === "real") {
  step("in a new vault the bar below leads to every place, and the title leads from Board to Decisions", async () => {
    assert.equal(await hand.run(() => (document.querySelector(".workspace-ribbon.mod-left") as HTMLElement | null)?.offsetWidth ?? 0), 0);
    await hand.press("the bar", "Orbit");
    await hand.until("the menu stands", () => document.querySelectorAll(".orbit-menu-line").length >= 4);
    assert.equal(await hand.run(() => document.querySelector<HTMLElement>(".orbit-menu-line")?.dataset.line), "places.inbox.main");
    await hand.picture("bar");
    await hand.press("the place", "Board");
    await comes("board.main");
    const { line, here, stops } = await now();
    assert.equal(line[0], "inbox");
    assert.deepEqual([line.includes("board"), line.includes("decision"), line.filter(one => one === "inbox").length, here, stops], [false, true, 1, "board.main", 1], "the page that is open has no line, and the inbox stands once");
    await hand.picture("board");
  });
  step("with the ribbon in sight the inbox stands there with its number and no longer on the page", async () => {
    await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      app.vault.setConfig("showRibbon", true);
      app.workspace.trigger("layout-change");
      await orbit.me.call(orbit.named("review.submit"), { path: "Lookup.md", note: "Check" }, { press: orbit.press() });
    });
    const sign = '.side-dock-ribbon-action[data-orbit-way="inbox.ribbon"]';
    await hand.until("the number in the ribbon", (sign: string) => Number(document.querySelector<HTMLElement>(sign)?.dataset.orbitCount) > 0, sign);
    await hand.until("no inbox on the page", () => !document.querySelector('.orbit-page-tool[data-tool="places.inbox.main"]'));
    assert.equal(await hand.run(() => document.querySelectorAll(".side-dock-ribbon-action[data-orbit-way]").length), 3);
    await hand.picture("ribbon");
    await hand.run(() => { const { app } = window as any; app.vault.setConfig("showRibbon", false); app.workspace.trigger("layout-change"); });
    await hand.until("the inbox on the page again", () => document.querySelector('.orbit-page-tool[data-tool="places.inbox.main"] .orbit-page-count'));
  });
  step("Board and Decisions give way to each other in one tab, and Back brings each as it was", async () => {
    await go("decision.list");
    await comes("decision.list");
    assert.deepEqual(await tabs(), ["decision.list"]);
    await find("paper");
    await go("board.main");
    await comes("board.main");
    assert.deepEqual(await tabs(), ["board.main"]);
    await command("app:go-back");
    await comes("decision.list");
    await searched("paper");
    await hand.picture("back");
  });
  step("the settings stand under the title", async () => {
    const settings = await otherWindow(session, async () => { await titleMenu(); await hand.press("settings", "Settings of Orbit"); }).catch(() => hand);
    await settings.until("the settings stand", shows, "Orbit");
  });
} else if (scenario === "tabs") {
  step("two tabs of one page keep two searches, and Back and Forward bring each its own", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 2200, height: 900, deviceScaleFactor: 1, mobile: false });
    await command("orbit:sheets.open");
    await comes("sheets.page");
    await find("left");
    await hand.run(async () => { const { workspace } = (window as any).app; const leaf = workspace.getLeaf("split"); await leaf.setViewState({ type: "orbit-sheets.page", active: true, state: {} }); workspace.setActiveLeaf(leaf, { focus: true }); });
    await comes("sheets.page");
    await searched("");
    await find("right");
    await hand.picture("two");
    await activate(0);
    await go("decision.list");
    await comes("decision.list");
    assert.deepEqual(await tabs(), ["decision.list", "sheets.page"]);
    await command("app:go-back");
    await comes("sheets.page");
    await searched("left");
    await command("app:go-forward");
    await comes("decision.list");
    await command("app:go-back");
    await searched("left");
    await activate(1);
    await searched("right");
  });
  step("a copy of a tab begins alike and goes its own way", async () => {
    await activate(0);
    await command("workspace:split-vertical");
    await still(400);
    await activate(1);
    await searched("left");
    await find("-copy", hand, "left-copy");
    await activate(0);
    await searched("left");
    const keys = await hand.run(() => { const all: string[] = []; (window as any).app.workspace.iterateRootLeaves((leaf: any) => { all.push(JSON.stringify(leaf.getViewState().state)); }); return all; });
    assert.equal(new Set(keys).size, 3);
    assert.equal(keys.some(one => /left|right|copy/.test(one)), false, "the layout holds no word of a search");
  });
  step("a pinned tab stays, a press with the command key opens a tab beside, and a note is never replaced", async () => {
    await hand.run(() => { const { workspace } = (window as any).app; workspace.activeLeaf.setPinned(true); });
    const before = (await tabs()).length;
    await go("decision.list");
    await comes("decision.list");
    assert.equal((await tabs()).length, before + 1);
    await go("sheets.page", hand, 4);
    await comes("sheets.page");
    assert.equal((await tabs()).length, before + 2);
    await hand.run(async () => { const { workspace, vault } = (window as any).app; await workspace.getLeaf("tab").openFile(vault.getAbstractFileByPath("Lookup.md"), { active: true }); });
    await command("orbit:stiff.open");
    await comes("stiff.page");
    assert.equal((await tabs()).filter(one => one === "markdown").length, 1);
  });
  step("a command brings forward the page used last, not the first one", async () => {
    const at = () => hand.run(() => (window as any).app.workspace.activeLeaf.id), used = await hand.run(() => { const { workspace } = (window as any).app, leaf = workspace.getLeavesOfType("orbit-sheets.page")[1]; workspace.setActiveLeaf(leaf, { focus: true }); return leaf.id; });
    await hand.run(async () => { const { workspace } = (window as any).app; workspace.setActiveLeaf(workspace.getLeavesOfType("markdown")[0], { focus: true }); });
    const count = (await tabs()).length;
    await command("orbit:sheets.open");
    await comes("sheets.page");
    assert.deepEqual([await at(), (await tabs()).length], [used, count]);
  });
  step("after a restart every tab has its page and its search", async () => {
    await activate(0);
    await hand.run(async () => { const { workspace } = (window as any).app; workspace.requestSaveLayout.run?.(); await workspace.saveLayout?.(); });
    await session.relaunch({ enableOrbit: true });
    await ready();
    await hand.run(() => { const { workspace } = (window as any).app; const all: any[] = []; workspace.iterateRootLeaves((leaf: any) => { all.push(leaf); }); workspace.setActiveLeaf(all[0], { focus: true }); });
    await comes("sheets.page");
    await searched("left");
  });
} else if (scenario === "windows") {
  step("in a window of its own the line works there, and Back stays there", async () => {
    await command("orbit:sheets.open");
    await comes("sheets.page");
    await find("main");
    const second = await otherWindow(session, () => hand.run(async () => { const { workspace } = (window as any).app; const leaf = workspace.openPopoutLeaf(); await leaf.setViewState({ type: "orbit-sheets.page", active: true, state: {} }); workspace.setActiveLeaf(leaf, { focus: true }); }), pictures);
    await comes("sheets.page", second);
    await find("second", second);
    await go("decision.list", second);
    await comes("decision.list", second);
    await second.picture("popout");
    assert.deepEqual(await hand.run(() => (window as any).app.workspace.getLeavesOfType("orbit-sheets.page").length), 1);
    await command("app:go-back");
    await comes("sheets.page", second);
    await searched("second", second);
    await command("orbit:sheets.open");
    await still();
    await searched("second", second);
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.getContainer().win === window), false);
    await hand.run(() => { const { workspace } = (window as any).app; workspace.floatingSplit.children[0].win.close(); });
    await hand.until("the first window goes on", () => (window as any).app.workspace.getLeavesOfType("orbit-sheets.page").length === 1);
    await activate(0);
    await searched("main");
  });
} else if (scenario === "states") {
  step("a feature that is switched off leaves the line, its open page says so, and the line still leads on", async () => {
    await command("orbit:sheets.open");
    await comes("sheets.page");
    await find("kept");
    await turn("sheets", false);
    await hand.until("it is off", shows, "Sheets is switched off.");
    assert.ok(await hand.run(() => [...(window as any).app.workspace.activeLeaf.view.contentEl.querySelectorAll("button")].some(b => b.innerText.trim() === "Switch on")), "off page offers Switch on");
    const { line, here, stops } = await now();
    assert.deepEqual([line.includes("sheets"), here, stops], [false, null, 1]);
    await hand.picture("off");
    await go("decision.list");
    await comes("decision.list");
    await turn("sheets", true);
    await command("app:go-back");
    await comes("sheets.page");
    await searched("kept");
  });
  step("alone the message board goes with the agent: from the line, the palette, the bar and an open tab", async () => {
    await command("orbit:talk.open");
    await comes("talk.page");
    const known = () => hand.run(() => [(window as any).app.commands.commands["orbit:talk.open"], (window as any).app.commands.commands["orbit:crews.open"]].map(Boolean));
    assert.deepEqual([(await now()).line.includes("talk"), await known()], [true, [true, false]]);
    await turn("helper", false);
    await hand.until("the tab is neutral", shows, "There is nothing to show here right now.");
    assert.deepEqual([(await now()).line.filter(one => /talk|helper|crews/.test(one)), await known()], [[], [false, false]]);
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.getDisplayText()), "Orbit");
    await hand.press("the bar", "Orbit");
    await hand.until("the menu stands", () => document.querySelector(".orbit-menu-line"));
    assert.equal(await hand.run(() => Boolean(document.querySelector('.orbit-menu-line[data-line="places.talk.page"]'))), false);
    await hand.key("Escape", "Escape", 27);
    await hand.picture("neutral");
    await turn("helper", true);
    await comes("talk.page");
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.getDisplayText()), "Message board");
  });
  step("what is open beside the notes is read from Obsidian, however it was closed", async () => {
    await go("tray.page");
    await hand.until("the Inbox stands beside", () => !(window as any).app.workspace.rightSplit.collapsed && (window as any).app.workspace.activeLeaf.view.getViewType() === "orbit-tray.page");
    assert.equal(await hand.run(() => !!(window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".orbit-page-title button")), false);
    await hand.picture("beside");
    await activate(0);
    assert.ok((await now()).current.includes("tray.page"));
    await hand.run(() => { (window as any).app.workspace.rightSplit.collapse(); });
    await hand.until("the side closes", () => (window as any).app.workspace.rightSplit.collapsed);
    await still(200);
    assert.ok(!(await now()).current.includes("tray.page"));
    await go("tray.page");
    await hand.until("one press opens it again", () => !(window as any).app.workspace.rightSplit.collapsed);
    await activate(0);
    await go("tray.page");
    await hand.until("and one closes it", () => (window as any).app.workspace.rightSplit.collapsed);
  });
} else if (scenario === "team") {
  step("in a team the message board needs no agent, and the crews stand there", async () => {
    await hand.run(async () => {
      const { app } = window as any, { plugins, vault: { adapter } } = app;
      await adapter.mkdir("Collaboration"); await adapter.mkdir("Collaboration/team");
      await plugins.disablePlugin("orbit");
      let kept: any;
      Object.defineProperty(plugins.plugins, "orbit", { configurable: true, enumerable: true, get: () => kept, set: next => { if (next) next.setup.workspace = { kind: "team", name: "Crew" }; kept = next; } });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("the kernel runs for a team", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
    await pastFirstPage(hand);
    await turn("helper", false);
    await command("orbit:crews.open");
    await comes("crews.page");
    const { line } = await now();
    assert.deepEqual([line.includes("talk"), line.includes("crews"), line.includes("helper")], [true, true, false]);
    await hand.picture("line");
  });
} else if (scenario === "keys") {
  const byKey = async (id: string) => {
    await hand.key("Enter", "Enter", 13);
    await hand.until("the title menu opens", () => document.querySelector(".orbit-menu-line"));
    const count = await hand.run(() => document.querySelectorAll(".orbit-menu-line").length);
    const active = () => hand.run(() => document.getElementById(document.activeElement?.getAttribute("aria-activedescendant") ?? "")?.dataset.line);
    for (let i = 0; i < count && await active() !== "places." + id; i++) await hand.key("ArrowDown", "ArrowDown", 40);
    assert.equal(await active(), "places." + id);
    await hand.key("Enter", "Enter", 13);
  };
  step("the keyboard follows the title to another page and on to the Inbox", async () => {
    await command("orbit:sheets.open");
    await comes("sheets.page");
    await hand.run(() => { (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".orbit-page-find input").focus(); });
    await hand.key("Tab", "Tab", 9, 8);
    for (const id of ["decision.list", "sheets.page"]) {
      await hand.until("the title has focus", () => !!document.activeElement?.closest(".orbit-page-title"));
      await byKey(id);
      await comes(id);
    }
    await byKey("tray.page");
    await hand.until("the keyboard is in the Inbox", () => (window as any).app.workspace.activeLeaf.view.getViewType() === "orbit-tray.page" && (window as any).app.workspace.activeLeaf.view.containerEl.contains(document.activeElement));
  });
  step("the title keeps the keyboard also in a narrow window", async () => {
    await activate(0);
    await hand.run(() => { const { workspace } = (window as any).app; workspace.rightSplit.collapse(); workspace.leftSplit.collapse(); });
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 460, height: 800, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => { (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".orbit-page-title button").focus(); });
    await byKey("decision.list");
    await comes("decision.list");
    await hand.until("the title has focus", () => !!document.activeElement?.closest(".orbit-page-title"));
  });
} else if (scenario === "sizes") {
  for (const [language, dark] of [["en", false], ["zh", true]] as const) step(`at every size, ${language}, ${dark ? "dark" : "light"}`, async () => {
    if (language === "zh") {
      await hand.run(() => { localStorage.setItem("language", "zh"); setTimeout(() => location.reload(), 50); });
      await still(1500);
      await ready();
      await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
      await hand.until("it is dark", () => document.body.classList.contains("theme-dark"));
    }
    await command("orbit:board.open");
    await comes("board.main");
    for (const width of [1440, 1100, 760, 360]) for (const place of ["board.main", "decision.list"]) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: width + (width < 760 ? 0 : 0), height: 800, deviceScaleFactor: 1, mobile: false });
      await hand.run((narrow: boolean) => { const { leftSplit, rightSplit } = (window as any).app.workspace; rightSplit.collapse(); if (narrow) leftSplit.collapse(); else leftSplit.expand(); }, width < 1000);
      await command(place === "board.main" ? "orbit:board.open" : "orbit:decision.open");
      await comes(place);
      await still(350);
      const wrong = await hand.run(() => {
        const top = (window as any).app.workspace.activeLeaf.view.contentEl.querySelector(".orbit-page-top") as HTMLElement;
        const edge = top.getBoundingClientRect();
        const lines = [...top.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.getBoundingClientRect().height > 0);
        if (lines.length > 2) return `lines:${lines.length}`;
        const oneLine = (row: HTMLElement, selector: string) => {
          const all = [...row.querySelectorAll(selector)].map(one => one.getBoundingClientRect()).filter(rect => rect.width);
          return all.some((one, at) => one.right > edge.right + 0.5 || one.left < edge.left - 0.5 || all[at + 1] && (all[at + 1]!.left < one.right - 0.5 || all[at + 1]!.top >= one.bottom));
        };
        const bar = top.querySelector<HTMLElement>(".orbit-page-bar")!;
        if (oneLine(bar, ".orbit-page-title, .orbit-page-actions")) return "bar";
        const second = top.querySelector<HTMLElement>(".orbit-page-second");
        if (second && second.getBoundingClientRect().height > 0) {
          if (second.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 0.5) return "overlap";
          if (oneLine(second, ".orbit-page-views, .orbit-page-counts")) return "second";
        }
        return false;
      });
      assert.equal(wrong, false, `${width}, ${place}`);
      await hand.picture(`${language}-${width}-${place.split(".")[0]}`);
    }
  });
} else {
  step("on a phone the drawers and the line know of each other, also when a swipe has closed it", async () => {
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
    await session.host.cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await still(2500);
    await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
    await ready();
    await pastFirstPage(hand);
    await command("orbit:board.open");
    await comes("board.main");
    await still(400);
    await hand.picture("line");
    const least = await hand.run(() => Math.min(...[...document.querySelectorAll(".orbit-page-title button")].flatMap(one => { const { width, height } = one.getBoundingClientRect(); return [width, height]; })));
    assert.ok(least >= 44, String(least));
    const tray = async () => {
      await titleMenu();
      return hand.run(() => {
        const one = document.querySelector('[data-line="places.tray.page"]')!;
        one.scrollIntoView({ block: "nearest" });
        const { x, y, width, height } = one.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      });
    };
    const tap = async ({ x, y }: { x: number; y: number }) => { await session.host.cdp!.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await session.host.cdp!.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
    const drawer = (open: boolean) => hand.until(open ? "the drawer is open" : "the drawer is closed", open => (window as any).app.workspace.rightSplit.collapsed !== open && (open || !document.querySelector(".workspace-drawer-backdrop")), open);
    await tap(await tray());
    await drawer(true);
    await still(400);
    await hand.picture("drawer");
    const swipe = async (type: string, x?: number) => { await session.host.cdp!.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: 420 }] }); await still(16); };
    await swipe("touchStart", 60);
    for (let x = 80; x < 350; x += 30) await swipe("touchMove", x);
    await swipe("touchEnd");
    await drawer(false);
    await still(400);
    await tap(await tray());
    await drawer(true);
    await hand.run(() => { (window as any).app.workspace.rightSplit.collapse(); });
    await drawer(false);
  });
}

await walk(session, hand, "places, " + scenario, ready, steps);
