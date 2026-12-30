// The settings on the real kernel in the real Obsidian, with a module of the tests (-own opens Obsidian's settings window of its own): node test/modules/config/connected.app.check.ts [kept|off|first|again|find|looks-en|looks-zh|ways-bar|ways-ribbon|kept-own|off-own|find-own|current|phone|phone-zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Hand, installWith, otherWindow } from "../../e2e/hand.ts";
import { openOrbitApp } from "../../e2e/app.ts";

export const appParts = ["kept", "off", "first", "again", "find", "looks-en", "looks-zh", "ways-bar", "ways-ribbon", "kept-own", "off-own", "find-own", "current", "phone", "phone-zh"] as const;
const { part: asked, shots } = appCheckArgs(appParts), own = asked.endsWith("-own"), scenario = asked.replace("-own", "");
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "settings-" + asked, deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n", ...scenario.startsWith("ways-") ? { ".obsidian/appearance.json": JSON.stringify({ showRibbon: scenario === "ways-ribbon" }) } : {} } });
await installWith(session.pluginDir, "../../test/modules/config/card.ts", scenario === "current" ? "current" : scenario.startsWith("ways-") ? "withWays" : "modules");
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, asked + "-"));
/** Where the settings are: the first window, or the one of their own. */
let pane = hand;
const shows = (words: string) => document.body.innerText.includes(words);
const said = (words: string) => [...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.innerText.replace(/\s+/g, " ").includes(words));
const switchTarget = (name: string) => {
  const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
  return row?.querySelector<HTMLElement>("[role=switch]");
};
const pressSwitch = (name: string) => {
  const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
  row?.querySelector<HTMLElement>("[role=switch]")?.click();
};
const switchIs = (name: string, want: boolean, at: Hand = pane) => at.until(`the switch of ${name}`, (name: string, want: string) => {
  const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
  return row?.querySelector<HTMLElement>("[role=switch]")?.getAttribute("aria-checked") === want;
}, name, want ? "true" : "false");
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:config.open"]);
const lead = async (work: () => Promise<unknown>) => {
  await hand.run(own => { (window as any).app.vault.setConfig("settingsPopoutWindow", own); }, own);
  if (own && pane === hand) pane = await otherWindow(session, work, shots && join(shots, asked + "-")); else await work();
};
const open = (page?: string) => lead(() => hand.run(async page => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), page ? { page } : {}); }, page ?? null));
const close = async () => { await hand.run(() => { (window as any).app.setting.close(); }); pane = hand; };

const page = () => document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText.replace(/\s+/g, " ") ?? "";
const stands = (words: string) => (document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText ?? "").includes(words);
const gone = () => !document.querySelector(".orbit-setting-sheet, .orbit-dialog");
/** Long enough for a page that should not come: the kernel runs and has nothing left to do. */
const quiet = async () => { await hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); }); await new Promise(done => setTimeout(done, 500)); };

/** In light and dark at three widths, with room for what stands beside it: nothing leaves this frame, and there is a picture of each. */
const everywhere = async (name: string, frame: string, beside = 0) => {
  for (const dark of [false, true]) {
    await hand.run(dark => { (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"); }, dark);
    for (const width of [360, 580, 700]) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: width + beside, height: 720, deviceScaleFactor: 1, mobile: false });
      await new Promise(done => setTimeout(done, 300));
      const wrong = await hand.run(selector => {
        const frame = document.querySelector(selector)!, { left, right, bottom } = frame.getBoundingClientRect(), found: string[] = [];
        if (left < 0 || right > innerWidth || selector === ".orbit-dialog" && bottom > innerHeight) found.push("it leaves the window");
        for (const one of frame.querySelectorAll(".orbit-setting-sheet *, .orbit-setting-find *")) { const box = one.getBoundingClientRect(); if (box.width > 1 && (box.left < Math.max(0, left - 11) || box.right > Math.min(innerWidth, right + 11))) found.push(one.className + " sticks out"); }
        return found;
      }, frame);
      assert.deepEqual(wrong, [], String(width));
      await hand.picture(`${name}-${dark ? "dark" : "light"}-${width}`);
    }
  }
};

if (scenario === "first") {
  step("a new vault shows the page once, with everything running behind it", async () => {
    await hand.until("the page stands", stands, "never includes note content");
    const words = await hand.run(page);
    assert.match(words, /Send anonymous usage data/);
    assert.doesNotMatch(words, /Orbit speaks/);
    assert.doesNotMatch(words, /team|member|colleague/i);
    assert.ok(await hand.run(() => "orbit:card.refresh" in (window as any).app.commands.commands));
  });
  step("the switch on usage data is changed there, and Escape closes the page", async () => {
    await switchIs("Send anonymous usage data", false);
    await hand.reach("the usage switch", switchTarget, "Send anonymous usage data");
    await switchIs("Send anonymous usage data", true);
    await hand.key("Escape", "Escape", 27);
    await hand.until("the page is gone", gone);
  });
  step("after Escape the page stays away at the next start and the switch keeps its state", async () => {
    pane = hand; await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
    await open("maintenance");
    await switchIs("Send anonymous usage data", true);
  });
} else if (scenario === "again") {
  step("Obsidian ends while the page stands: it comes once more, and a press outside closes it", async () => {
    await hand.until("the page stands", stands, "Send anonymous usage data");
    pane = hand; await session.relaunch();
    await ready();
    await hand.until("the page stands again", stands, "Send anonymous usage data");
    for (const type of ["mousePressed", "mouseReleased"]) await session.host.cdp!.send("Input.dispatchMouseEvent", { type, x: 8, y: 300, button: "left", clickCount: 1 });
    await hand.until("the page is gone", gone);
    pane = hand; await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
  });
} else if (scenario.startsWith("looks-")) {
  const zh = scenario.endsWith("zh"), names = zh ? { go: "开始使用", cause: "这台设备不联网加载链接卡片。" } : { go: "Start", cause: "This device stays offline for link cards." };
  step("the first page holds at three widths, light and dark", async () => {
    if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); pane = hand; await session.relaunch(); await ready(); }
    await hand.until("the page stands", stands, names.go);
    await everywhere("first", ".orbit-dialog");
    await hand.press("go", names.go);
  });
  step("the results of the search hold there too", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "card.fetch-online": false }, for: "device" }); });
    await open();
    await hand.until("the search has the focus", () => document.activeElement?.matches(".orbit-setting-find input"));
    await hand.type("网页卡片不出来");
    await hand.until("the cause is said", shows, names.cause);
    await everywhere("find", ".setting-item:has(.orbit-setting-find)", 340);
  });
  step("narrow desktop settings use the full pane, with a way back to the host settings", async () => {
    await open("writing");
    await hand.until("the writing page stands", () => !!document.querySelector(".orbit-setting-head"));
    for (const width of [390, 360]) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 1, mobile: false });
      const box = await hand.run(() => {
        const head = document.querySelector<HTMLElement>(".orbit-setting-head")!;
        const modal = head.closest<HTMLElement>(".modal.mod-settings")!;
        return {
          mobile: (window as any).app.isMobile, width: innerWidth, modal: modal.clientWidth, page: head.clientWidth,
          overflow: head.scrollWidth - head.clientWidth,
          back: Boolean(modal.querySelector<HTMLElement>(".setting-page-back-button")?.offsetWidth),
        };
      });
      await hand.picture(`desktop-page-${width}`);
      assert.equal(box.mobile, false);
      assert.equal(box.width, width);
      assert.ok(box.back && box.page >= box.modal - 64 && box.overflow <= 0, JSON.stringify(box));
    }
    await hand.clickOn(".setting-page-back-button");
    await hand.until("the list and Obsidian settings are reachable again", () => {
      const list = document.querySelector<HTMLElement>(".orbit-setting-find");
      return Boolean(list && list.offsetWidth >= list.closest<HTMLElement>(".modal.mod-settings")!.clientWidth - 64 && document.querySelector<HTMLElement>(".vertical-tab-header")?.offsetWidth);
    });
    await hand.run(() => document.querySelector<HTMLInputElement>(".orbit-setting-find-input")!.select());
    await hand.key("Backspace", "Backspace", 8);
    await hand.until("the full list returns", () => !!document.querySelector<HTMLElement>(".orbit-settings .mod-navigable")?.offsetWidth);
    const prompt = await hand.run(() => {
      const input = document.querySelector<HTMLInputElement>(".orbit-setting-find-input")!;
      const style = getComputedStyle(input, "::placeholder"), measure = document.createElement("canvas").getContext("2d")!;
      measure.font = style.fontSize + " " + style.fontFamily;
      return { text: measure.measureText(input.placeholder).width, available: input.clientWidth };
    });
    await hand.picture("desktop-list-360");
    assert.ok(prompt.text <= prompt.available, JSON.stringify(prompt));
  });
} else if (scenario.startsWith("ways-")) {
  const all = () => [...document.querySelectorAll<HTMLElement>(".orbit-setting-sheet-act button")].map(one => one.innerText.trim());
  step("the last line has Start and what a module offers a newcomer beside it; the ways in are no buttons of it, whether the ribbon is there or not", async () => {
    await hand.until("the page stands", stands, "Start");
    const ways = await hand.run(all)
    assert.deepEqual(ways, ["Start", "First steps"])
    const signs = await hand.run(() => [...document.querySelectorAll(".side-dock-ribbon-action")].filter(one => one.getClientRects().length && one.getAttribute("aria-label")?.startsWith("Open sample view")).length);
    assert.equal(signs, scenario === "ways-ribbon" ? 6 : 0);
    await hand.picture("window");
    await everywhere("page", ".orbit-dialog");
  });
  step("Start closes the page and opens the first of the ways in, and the page is over", async () => {
    await hand.press("start", "Start");
    await hand.until("the view stands", shows, "sample view 1 stands");
    assert.ok(await hand.run(gone));
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
  });
} else if (scenario === "current") {
  const wrong: string[] = [];
  const check = (what: string, holds: boolean, seen: string) => {
    console.log(holds ? "✔" : "✖", what, seen.slice(0, 360));
    if (!holds) wrong.push(what);
  };
  const results = () => (document.querySelector<HTMLElement>(".orbit-setting-find-results")?.innerText ?? "").replace(/\s+/g, " ");
  const settled = () => pane.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const type = async (query: string) => {
    await pane.run(() => { document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.select(); });
    await pane.type(query);
    await settled();
    return pane.run(results);
  };
  const change = async (on: boolean) => hand.run(async on => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("runtime.switch-module"), { module: "renew", on, for: "device" }, { press: orbit.press() });
    await orbit.still();
  }, on);
  step("only features of this workspace count, even through a dependency", async () => {
    await open();
    await pane.until("the list stands", said, "Features");
    const list = await pane.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")!.innerText);
    check("no unavailable features counted", !/\d+ off/.test(list), list);
    for (const query of ["Crew", "Roster", "team", "团队动态"]) {
      const seen = await type(query);
      check(query, !/Access|Activity|Roster|all devices follow|Show activity on start/.test(seen), seen);
    }
  });
  step("the same query follows the open note, carrier and feature without reopening settings", async () => {
    const renew = "Renew the link cards";
    const before = await type(renew);
    check("no command before a note opens", !before.includes(renew), before);
    await hand.run(async () => { const { app } = window as any; await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath("Alpha.md"), { active: false }); });
    await settled();
    const now = await pane.run(results);
    check("open note", now.includes(renew), now);
    const absent = await type("fenzhi");
    check("no branch without Git", !absent.includes("branch"), absent);
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.services.surroundings.setCarrier("git"); });
    await settled();
    const branch = await pane.run(results);
    check("changed carrier", branch.includes("branch"), branch);
    const again = await type(renew);
    check("note command on the next key", again.includes(renew), again);
    await change(false);
    await settled();
    const hidden = await pane.run(results);
    check("disabled elsewhere", !hidden.includes(renew), hidden);
    await change(true);
    await settled();
    const back = await pane.run(results);
    check("enabled elsewhere", back.includes(renew), back);
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.services.surroundings.setCarrier(null); });
    const gone = await type("fenzhi");
    check("leaving Git", !gone.includes("branch"), gone);
  });
  step("a complaint does not conceal the settings it names", async () => {
    for (const query of ["link cards", "链接 卡片", "lianjie kapian", "导出", "PDF export"]) {
      const seen = await type(query);
      check(query, !seen.includes("No cause was found") && (query.includes("导出") || query.includes("PDF") ? seen.includes("Export to PDF") : seen.includes("Where link cards appear") && seen.includes("Fetch link cards online")), seen);
    }
    await pane.picture("topic");
    for (const [query, expected] of [["为什么我的网页卡片不出来", ["Link cards don't appear", "This device stays offline for link cards.", "Go online"]], ["why are my link cards not showing up", ["Link cards don't appear", "This device stays offline for link cards.", "Go online"]], ["不想发使用数据", ["Send anonymous usage data"]], ["stop sending telemetry", ["Send anonymous usage data"]]] as const) {
      const seen = await type(query);
      check(query, expected.every(words => seen.includes(words)), seen);
    }
  });
  step("a refused press explains how to proceed, only on this page", async () => {
    await open("features");
    await pane.until("the features stand", said, "Thumbnails");
    const features = await pane.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")!.innerText);
    check("no team-only switches", !/Access|Activity|Roster/.test(features), features);
    await pane.until("the protected switch stands", switchTarget, "Memory");
    await pane.run(pressSwitch, "Memory");
    await settled();
    const reason = await pane.run(() => document.body.innerText);
    check("only a person may change it", /yourself|directly|in person/.test(reason) && !/developer console|reverted/.test(reason), reason.slice(-300));
    await settled();
    await pane.picture("refusal");
    await open("writing");
    await pane.until("another page", said, "Fetch link cards online");
    check("the reason goes away", !await pane.run(() => /yourself|directly|in person|developer console|reverted/.test(document.body.innerText)), "");
    await open("features");
    await pane.until("the protected switch again", switchTarget, "Memory");
    await pane.reach("the protected switch", switchTarget, "Memory");
    await switchIs("Memory", false);
    await pane.until("the page confirms that it is off", shows, "Switched off; its notes and records are still there.");
  });
  step("Obsidian's own search finds a setting and a feature by pinyin", async () => {
    await open();
    await pane.until("Orbit has the focus", () => document.activeElement?.matches(".orbit-setting-find input"));
    await pane.run(() => { document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.select(); });
    await pane.key("Backspace", "Backspace", 8);
    await pane.until("the list is back", said, "Features");
    const native = 'input[placeholder^="Search settings"]';
    await pane.run(selector => { document.querySelector<HTMLInputElement>(selector)!.focus(); }, native);
    await pane.until("the native search has the focus", selector => document.activeElement?.matches(selector), native);
    await pane.type("lianjiekapian");
    await pane.until("a setting", shows, "Where link cards appear");
    await pane.until("a feature", () => document.body.innerText.split("\n").includes("Link cards"));
    await pane.picture("native");
    const hit = await pane.run(() => {
      const row = [...document.querySelectorAll<HTMLElement>("div, span")].find(one => one.offsetWidth && one.innerText === "Where link cards appear")!;
      const { left, top, width, height } = row.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    });
    await pane.click(hit.x, hit.y);
    await pane.until("the setting opens", said, "Chooses the views in which links appear as cards.");
    assert.deepEqual(wrong, []);
  });
} else if (scenario === "phone" || scenario === "phone-zh") {
  const zh = scenario === "phone-zh";
  step("on Obsidian's phone a page leads back to the list of settings", async () => {
    if (zh) await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await new Promise(done => setTimeout(done, 2500));
    await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
    await ready();
    if (zh) await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
    if (await hand.run(stands, zh ? "开始使用" : "Start")) { await hand.press("go", zh ? "开始使用" : "Start"); await hand.until("start is closed", gone); }
    await open("writing");
    await hand.until("Writing is open", said, zh ? "链接卡片的联网加载" : "Fetch link cards online");
    await new Promise(done => setTimeout(done, 600));
    await hand.picture("writing");
    await hand.clickOn(".modal-setting-back-button");
    await hand.until("the search is back", () => document.querySelector<HTMLElement>(".orbit-setting-find input")?.offsetWidth);
    await hand.until("the search is in front", () => {
      const input = document.querySelector<HTMLInputElement>(".orbit-setting-find input")!;
      const at = input.getBoundingClientRect();
      return document.elementFromPoint(at.right - 35, at.y + at.height / 2) === input;
    });
    await hand.until("no page row cuts its value", () => [...document.querySelectorAll<HTMLElement>(".orbit-settings .setting-item.mod-navigable .setting-item-value")].every(one => one.scrollWidth <= one.clientWidth));
    await hand.picture("back");
  });
} else if (scenario === "find") {
  const type = async (words: string) => {
    await pane.run(() => { document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.select(); });
    await pane.type(words);
  };
  const found = (words: string) => (document.querySelector<HTMLElement>(".orbit-setting-find-results")?.innerText ?? "").replace(/\s+/g, " ").includes(words);
  const focus = () => pane.run(() => (document.activeElement as HTMLElement).innerText.trim());
  /** With the keyboard alone, from the search to this control. */
  const walk = async (to: string) => {
    await pane.key("ArrowDown", "ArrowDown", 40);
    for (let step = 0; step < 6 && await focus() !== to; step += 1) await pane.key("Tab", "Tab", 9);
    assert.equal(await focus(), to);
  };
  step("the command leads into the search", async () => {
    await lead(() => hand.run(() => { const { app } = window as any; app.plugins.plugins.orbit.services.surroundings.setCarrier("git"); app.commands.executeCommandById("orbit:config.open"); }));
    await pane.until("the search has the focus", () => document.activeElement?.matches(".orbit-setting-find input"));
  });
  step("pinyin leads to the sentence, which is changed by keyboard alone", async () => {
    await type("fenzhi");
    await pane.until("the branch is found", found, "branch");
    assert.ok(await pane.run(() => ![...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.offsetParent && one.innerText.startsWith("Features"))), "the pages make room");
    await pane.picture("pinyin");
    await type("langauge");
    await pane.until("a typing mistake is forgiven", found, "Interface language");
    await walk("Same as Obsidian");
    await pane.key("Enter", "Enter", 13);
    await pane.until("the menu opens", () => document.activeElement?.getAttribute("role") === "menu");
    await pane.key("e", "KeyE", 69);
    await pane.key("Enter", "Enter", 13);
    await pane.until("the word has changed", () => document.querySelector<HTMLElement>(".orbit-setting-find-results .orbit-setting-select-now")?.innerText.trim() === "English");
    await pane.key("Escape", "Escape", 27);
    await pane.until("the menu closes", () => !document.querySelector("[role=menu]"));
  });
  step("a complaint leads to its cause, and its button mends it", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "card.fetch-online": false }, for: "device" }); });
    await type("网页卡片不出来");
    await pane.until("the cause is said", found, "This device stays offline for link cards.");
    await pane.picture("cause");
    await walk("Go online");
    await pane.key("Enter", "Enter", 13);
    await pane.until("it is mended", found, "Fixed. If the issue persists");
    await pane.picture("mended");
  });
  step("a feature that is off is named first and switched on there", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "card", on: false, for: "device" }, { press: orbit.press() }); });
    await type("link card missing");
    await pane.until("the cause is said", found, "This feature is off.");
    await walk("Switch it on");
    await pane.key("Enter", "Enter", 13);
    await hand.until("it is on", () => "orbit:card.refresh" in (window as any).app.commands.commands);
    assert.equal(await pane.run(() => document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.value), "link card missing");
  });
  step("an action is done from there, and an empty search shows the pages again", async () => {
    await type("");
    await pane.key("Backspace", "Backspace", 8);
    await pane.until("the pages are back", said, "Features");
    await type("open the cards");
    await walk("Open the cards");
    await pane.key("Enter", "Enter", 13).catch(error => { if (!own) throw error; });
    await hand.until("the view stands", shows, "cards stand here");
  });
} else if (scenario === "kept") {
  step("the command opens the list of pages, with nothing about a team", async () => {
    await lead(() => hand.run(() => { (window as any).app.commands.executeCommandById("orbit:config.open"); }));
    await pane.until("the pages stand", said, "Features");
    await pane.picture("pages");
    const words = await pane.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")!.innerText);
    assert.doesNotMatch(words, /team|member|colleague/i);
    await close();
  });
  step("a switch of this device and one of mine are changed", async () => {
    await open("writing");
    await pane.until("the page stands", said, "Lets this device read the title, summary and image of a link online. While a card loads, the website sees the network address of this device.");
    await switchIs("Fetch link cards online", false);
    await pane.reach("the device's switch", switchTarget, "Fetch link cards online");
    await switchIs("Fetch link cards online", true);
    await switchIs("Paste links as cards", true);
    await pane.reach("my switch", switchTarget, "Paste links as cards");
    await switchIs("Paste links as cards", false);
    await pane.picture("changed");
  });
  step("both are there after a restart", async () => {
    pane = hand; await session.relaunch();
    await ready();
    await open("writing");
    await switchIs("Fetch link cards online", true);
    await switchIs("Paste links as cards", false);
  });
} else {
  const command = () => "orbit:card.refresh" in (window as any).app.commands.commands;
  const switches = () => pane.run(() => [...document.querySelectorAll<HTMLElement>(".vertical-tab-content .orbit-setting-row")].flatMap(row => {
    const box = row.querySelector<HTMLElement>("[role=switch]");
    if (!box) return [];
    return [{ name: row.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() ?? "", on: box.getAttribute("aria-checked") === "true", locked: box.getAttribute("aria-disabled") === "true", left: Math.round(box.getBoundingClientRect().left) }];
  }));
  const focusSwitch = (name: string) => pane.run(name => {
    const row = [...document.querySelectorAll<HTMLElement>(".vertical-tab-content .orbit-setting-row")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
    row?.querySelector<HTMLElement>("[role=switch]")?.focus();
  }, name);
  const turn = async (name: string) => { await focusSwitch(name); await pane.key(" ", "Space", 32); };
  step("the page has one line per feature, its boxes on one edge", async () => {
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:card.refresh"); });
    await hand.until("the view stands", shows, "cards stand here");
    await open("features");
    await pane.until("the features stand", said, "Shows links as cards");
    await pane.until("the switches stand", () => document.querySelectorAll(".vertical-tab-content .orbit-setting-row [role=switch]").length >= 2);
    const all = await switches(), active = all.filter(one => !one.locked);
    assert.deepEqual([active.map(({ name }) => name), active.every(({ on }) => on), new Set(all.map(({ left }) => left)).size], [["Link cards", "Thumbnails"], true, 1]);
    await pane.picture("features");
  });
  step("switched off, its command goes, its view and its page say so", async () => {
    await turn("Link cards");
    await pane.until("what goes with it is named", shows, "Switched off Link cards (and Thumbnails).");
    await pane.until("notes and records stay", shows, "Notes and records stay.");
    await pane.until("the other one says why", said, "Needs Link cards, which is off.");
    assert.equal(await hand.run(command), false);
    await pane.picture("off");
    await open("writing");
    await pane.until("the page says so", said, "Link cards is off; its settings appear when it is on.");
    await close();
    await hand.until("the view says so", shows, "Link cards is switched off.");
  });
  step("switched on again, both are back, and the focus stays on the switch", async () => {
    await open("features");
    await pane.until("the features stand", said, "Needs Link cards");
    await turn("Link cards");
    await hand.until("the command is back", command);
    await pane.until("the focus is back on the switch", () => document.activeElement?.getAttribute("role") === "switch" && document.activeElement?.getAttribute("aria-disabled") !== "true");
    assert.deepEqual((await switches()).filter(one => !one.locked).map(({ on }) => on), [true, true]);
    await close();
    await hand.until("the view is back", shows, "cards stand here");
  });
  step("Obsidian's own search finds a feature by its name in the other language", async () => {
    await open();
    await pane.run(() => { document.querySelector<HTMLInputElement>(".vertical-tab-header input[type=search], .modal-sidebar input[type=search], input[placeholder^=Search]")!.focus(); });
    await pane.type("缩略图");
    await pane.until("it is found", () => document.body.innerText.includes("Thumbnails"));
    await pane.picture("obsidian-search");
  });
}

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  steps.unshift(["the kernel runs", ready]);
  if (["kept", "off", "find", "current", "phone", "phone-zh"].includes(scenario)) steps.splice(1, 0, ["the first page is there and leaves with its button", async () => { await hand.press("start", "Start"); await hand.until("it is gone", gone); }]);
  for (const [name, work] of steps) {
    const began = Date.now();
    try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1500)}`); await pane.picture("wrong-" + failed).catch(() => {}); break; }
  }
  const errors = session.host.consoleErrors;
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
