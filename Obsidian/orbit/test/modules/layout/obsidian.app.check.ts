// Layout in the real Obsidian: node test/modules/layout/obsidian.app.check.ts [all|alone|bar|menus|sidebar|startup|window|unload] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["all", "alone", "bar", "menus", "sidebar", "startup", "window", "unload"] as const;
const { part, shots } = appCheckArgs(appParts);
const seedFiles: Record<string, string> = {
  "Notes/Field recordings from the estuary — equipment, observations and a checklist for the next survey.md": "# Field recordings\n",
  "Notes/plain.md": "# Plain note\n\nOrdinary body text for readable width checks.\n",
  "Notes/Weekly plan.md": "# Weekly plan\n\nMonday: count the waders.\n",
  "Notes/wide.md": "---\neditor-width: 60\n---\n# Wide note\n\nPer-note width override set to 60 (1300 px).\n",
};

const session = await openOrbitApp({ name: "layout", deadlineMs: 180_000, seedFiles });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "layout-"));

const ready = async () => {
  await hand.until("Orbit kernel and layout module", () => {
    const app = (window as any).app;
    return Boolean(app?.plugins?.plugins?.orbit?.running && app?.commands?.commands?.["orbit:layout.widen-text"]);
  });
  console.log("Obsidian", await hand.run(() => (window as any).require("electron").ipcRenderer.sendSync("version")));
};

const settle = () => hand.run(async () => {
  await new Promise(requestAnimationFrame);
  await Promise.allSettled(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished));
});

const closeDialogs = async () => {
  for (let i = 0; i < 4 && await hand.run(() => Boolean(document.querySelector(".orbit-dialog"))); i += 1) {
    await hand.key("Escape", "Escape", 27);
    await new Promise(r => setTimeout(r, 150));
  }
};

const handedOn = (folder = "Orbit-Ob/log") => hand.run(async folder => {
  const { adapter } = (window as any).app.vault, texts: string[] = [];
  const walkThrough = async (folder: string): Promise<void> => {
    const { files, folders } = await adapter.list(folder);
    for (const file of files) texts.push(await adapter.read(file));
    for (const one of folders) await walkThrough(one);
  };
  if (await adapter.exists(folder)) await walkThrough(folder);
  return texts.join("\n").split("\n").filter(line => line.includes('"op":"layout.save-tab-handoff"') && !line.includes("remote-mac")).length;
}, folder);

const checkDialogLayout = async (label: string, width: number, dark: boolean, forbidTeam: boolean) => {
  await hand.run(d => (window as any).app.changeTheme(d ? "obsidian" : "moonstone"), dark);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: width === 360 });
  await settle();
  const res = await hand.run(() => {
    const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].at(-1);
    if (!dialog) return null;
    const rect = dialog.getBoundingClientRect();
    const body = dialog.querySelector<HTMLElement>(".orbit-dialog-body") ?? dialog;
    return {
      overflow: Math.max(body.scrollWidth - body.clientWidth, rect.right - innerWidth, -rect.left),
      text: dialog.innerText,
    };
  });
  assert.ok(res, `${label}: dialog missing`);
  assert.ok(res.overflow <= 2, `${label}: horizontal overflow ${res.overflow}px`);
  if (forbidTeam) {
    assert.doesNotMatch(res.text, /\b(?:team offer|team layout|colleague|member)\b|团队方案|团队布置|同事|成员/i, `${label}: leaked team words in solo`);
  }
  await hand.picture(label);
};

const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

const turn = (on: boolean) => hand.run(async on => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("runtime.switch-module"), { module: "layout", on, for: "device" }, { press: orbit.press() });
  await orbit.still();
}, on);

step("menus: switching layout on adds no native menu entries; one folder action works", async () => {
  const listeners = () => hand.run(() => {
    const { workspace } = (window as any).app;
    return ["file-menu", "files-menu", "editor-menu"].map(event => workspace._[event].length);
  });
  await turn(false);
  const before = await listeners();
  await turn(true);
  assert.deepEqual(await listeners(), before);
  const row = await hand.run(() => {
    const box = document.querySelector<HTMLElement>('.nav-folder-title[data-path="Notes"]')!.getBoundingClientRect();
    return { x: box.left + 50, y: box.top + box.height / 2 };
  });
  await hand.click(row.x, row.y, "right");
  await hand.until("folder menu", () => document.querySelector(".menu .menu-item"));
  const entries = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu .menu-item-title")].map(one => one.innerText));
  assert.equal(entries.filter(text => text === "Export…").length, 1, entries.join(", "));
  assert.ok(entries.indexOf("Export…") < entries.indexOf("Delete"), entries.join(", "));
  await hand.picture("folder-menu");
  await hand.reach("export the folder", (words: string) => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].find(one => one.innerText.trim() === words), "Export…");
  await hand.until("one export dialog", () => document.querySelectorAll(".orbit-dialog").length === 1);
  await closeDialogs();
});

step("unload: changes to an open note reach no stale metadata listener while Orbit is off or after reloading", async () => {
  const count = () => hand.run(() => (window as any).app.metadataCache._.changed.length);
  const before = await count();
  await turn(false);
  const off = await count();
  await turn(true);
  assert.equal(off, before - 1, "turning off layout releases its metadata listener");
  assert.equal(await count(), before, "the listener returns only once");
  const loaded = await hand.run(async () => {
    const { app } = window as any;
    const file = app.vault.getAbstractFileByPath("Notes/plain.md");
    await app.workspace.getLeaf("tab").openFile(file);
    const ids: string[] = [];
    app.workspace.iterateAllLeaves((leaf: any) => {
      if (!leaf.isDeferred && leaf.getViewState().type.startsWith("orbit-")) ids.push(leaf.id);
    });
    await app.plugins.disablePlugin("orbit");
    await app.vault.modify(file, "---\neditor-width: 42\n---\n# Changed while off");
    return ids;
  });
  await hand.until("metadata caught up while off", () => {
    const { app } = window as any;
    return app.metadataCache.getCache("Notes/plain.md")?.frontmatter?.["editor-width"] === 42;
  });
  await hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
  await ready();
  await hand.run(async () => {
    const { app } = window as any;
    await app.vault.modify(app.vault.getAbstractFileByPath("Notes/plain.md"), "---\neditor-width: 55\n---\n# Changed again");
  });
  await hand.until("only the current listener applies the new width", () => {
    const badge = document.querySelector<HTMLElement>('[data-status-id="layout.text-width-status"]');
    return badge?.innerText === "1250 px, this note";
  });
  await hand.run(async body => {
    const { app } = window as any;
    await app.vault.modify(app.vault.getAbstractFileByPath("Notes/plain.md"), body);
  }, seedFiles["Notes/plain.md"]!);
  await hand.until("the plain note is plain again", () => {
    const badge = document.querySelector<HTMLElement>('[data-status-id="layout.text-width-status"]');
    return badge?.innerText.trim() === "" && /700/.test(badge.getAttribute("aria-label") ?? "");
  });
  await hand.run(async ids => {
    const { workspace } = (window as any).app;
    for (const id of ids) await workspace.getLeafById(id).loadIfDeferred();
  }, loaded);
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors[0]?.slice(0, 240));
});

step("sidebar: resetting twice seeds each declared panel once; Undo restores the old right side", async () => {
  await hand.run(() => {
    const app = (window as any).app;
    for (const type of ["orbit-inbox.main", "orbit-notify-inbox"]) for (const leaf of app.workspace.getLeavesOfType(type)) leaf.detach();
  });
  await settle();
  const before = await inRight();
  const reset = () => hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("layout.reset-sidebar-defaults"), {});
    await orbit.still();
  });
  await reset();
  await hand.until("one new Inbox", () => (window as any).app.workspace.getLeavesOfType("orbit-inbox.main").length === 1);
  await hand.press("restore the sidebar before reset", "Undo");
  await hand.until("the reset is undone", () => !(window as any).app.workspace.getLeavesOfType("orbit-inbox.main").length);
  assert.deepEqual(await inRight(), before);
  await reset();
  await reset();
  await settle();
  const right = await inRight();
  assert.equal(right.filter(type => type === "orbit-inbox.main" || type === "orbit-notify-inbox").length, 1, right.join(", "));
  const hasComments = await hand.run(() => Boolean((window as any).app.viewRegistry.getViewCreatorByType("orbit-comment.side")));
  assert.equal(right.filter(type => type === "orbit-comment.side" || type === "orbit-comments-sidebar").length, hasComments ? 1 : 0, right.join(", "));
  await hand.run(() => { (window as any).app.workspace.rightSplit.expand(); });
  await settle();
  await hand.picture("sidebar-reset");
});

step("startup: a personal list opens again without duplicating an open note", async () => {
  const target = "Notes/Weekly plan.md";
  await hand.run(async target => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("layout.set-startup-views"), { scope: "person", entries: [{ kind: "note", place: "tab", target }] });
  }, target);
  for (const close of [true, false, true]) {
    await turn(false);
    if (close) await hand.run(target => {
      for (const leaf of (window as any).app.workspace.getLeavesOfType("markdown")) if (leaf.view.file?.path === target) leaf.detach();
    }, target);
    await turn(true);
    await hand.until("one weekly plan tab", target => (window as any).app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file?.path === target).length === 1, target);
  }
  await hand.picture("startup-tab");
  await hand.run(async target => {
    const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("layout.set-startup-views"), { scope: "person", entries: [] });
    for (const leaf of app.workspace.getLeavesOfType("markdown")) if (leaf.view.file?.path === target) leaf.detach();
  }, target);
});

step("bar: the width of the text is a sign whose slip has the slider, commands adjust CSS vars, per-note editor-width overrides leaf, and hiding setting works", async () => {
  const sign = () => document.querySelector<HTMLElement>('.orbit-status-bar-host [data-status-id="layout.text-width-status"]');
  await hand.until("the width of the text stands in the bar as a sign", sign);

  await hand.run(async () => {
    const app = (window as any).app;
    await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/plain.md"));
  });
  await hand.until("plain note active", () => (window as any).app.workspace.getActiveFile()?.path === "Notes/plain.md");

  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:layout.widen-text"));
  await hand.until("widen sets 750px on body", () => document.body.style.getPropertyValue("--file-line-width") === "750px");
  assert.equal(await hand.run(() => document.body.style.getPropertyValue("--line-width")), "750px");

  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:layout.reset-text-width"));
  await hand.until("reset clears body width", () => document.body.style.getPropertyValue("--file-line-width") === "");

  await hand.run(async () => {
    const app = (window as any).app;
    await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/wide.md"));
  });
  await hand.until("a note with a width of its own takes it, and the bar says so in words", () => {
    const leaf = (window as any).app.workspace.activeLeaf;
    const leafPx = leaf?.view?.containerEl?.style?.getPropertyValue("--file-line-width");
    return leafPx === "1300px" && document.querySelector<HTMLElement>('[data-status-id="layout.text-width-status"]')?.innerText.trim() === (document.documentElement.lang === "zh" ? "本篇 1300 像素" : "1300 px, this note");
  });

  await hand.picture("status-bar-wide-note");
  await hand.run(async () => {
    const app = (window as any).app;
    await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/plain.md"));
  });
  await hand.until("in order it is a sign again, which says itself when a pointer rests on it", () => {
    const sign = document.querySelector<HTMLElement>('[data-status-id="layout.text-width-status"]')!;
    return sign.innerText.trim() === "" && /700/.test(sign.getAttribute("aria-label") ?? "");
  });
  const width = () => document.body.style.getPropertyValue("--file-line-width"), stored = () => (window as any).app.plugins.plugins.orbit.running.orbit.me.setting({ id: "layout.text-width-default", normal: 700, type: { check: (value: unknown) => value } });
  await hand.reach("the sign", sign);
  await hand.until("the slip stands", () => document.querySelector('.orbit-popover input[type="range"]'));
  await hand.picture("width-slip");
  const before = await hand.run(stored);
  await hand.run(() => { const slide = document.querySelector<HTMLInputElement>('.orbit-popover input[type="range"]')!; slide.value = "900"; slide.dispatchEvent(new Event("input", { bubbles: true })); });
  await hand.until("the note follows the hand", () => document.body.style.getPropertyValue("--file-line-width") === "900px");
  assert.equal(await hand.run(stored), before, "nothing is stored while one drags");
  await hand.run(() => { document.querySelector('.orbit-popover input[type="range"]')!.dispatchEvent(new Event("change", { bubbles: true })); });
  await hand.until("it is stored when the hand lets go", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.setting({ id: "layout.text-width-default", normal: 700, type: { check: (value: unknown) => value } }) === 900);
  assert.ok(await hand.run(() => !!document.querySelector(".orbit-popover")), "and the slip stays for another try");
  await hand.key("Escape", "Escape", 27);
  await hand.until("the slip has closed", () => !document.querySelector(".orbit-popover"));
  assert.equal(await hand.run(width), "900px", "letting go of the slider sets the width");
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:layout.reset-text-width"));
  await hand.until("and it can be taken back", () => document.body.style.getPropertyValue("--file-line-width") === "");

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.update"), { set: { "layout.status-bar-entries": ["Text width"] }, for: "device" });
  });
  await hand.until("hiding Text width takes the sign away", () => !document.querySelector('[data-status-id="layout.text-width-status"]'));

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.update"), { set: { "layout.status-bar-entries": [] }, for: "device" });
  });
  await hand.until("clearing the hidden list brings it back", sign);

  const { day } = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("calendar.list-reminders"), {})).out as { day: string };
  });
  await hand.run(async day => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("task.create"), { title: "Check the text width", due: day });
  }, day);
  const item = '[data-status-id="calendar.reminders"]';
  await hand.until("the other module appears once as a numberless bell", item => {
    const bell = document.querySelector<HTMLElement>(item);
    return document.querySelectorAll(item).length === 1 && !!bell && bell.innerText.trim() === "" && !bell.querySelector(".orbit-status-item-text")
      && !!bell.querySelector(".orbit-status-item-icon") && /(1 unread reminder|1 条未读提醒)/.test(bell.getAttribute("aria-label") ?? "");
  }, item);
  await turn(false);
  await hand.until("only the width sign disappears", item => !document.querySelector('[data-status-id="layout.text-width-status"]') && document.querySelectorAll(item).length === 1, item);
  assert.ok(await hand.run(item => {
    const entry = document.querySelector<HTMLElement>(item)!;
    entry.focus();
    return entry.tabIndex === 0 && entry.getAttribute("role") === "button" && document.activeElement === entry;
  }, item));
  await hand.picture("bar-without-layout");
  const previousLeaf = await hand.run(() => (window as any).app.workspace.activeLeaf.id as string);
  await hand.key("Enter", "Enter", 13);
  await hand.until("Enter opens the Inbox with that reminder", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type='orbit-inbox.main']")].some(one => one.getClientRects().length && one.innerText.includes("Check the text width")));
  await turn(true);
  await hand.until("one width sign and one entry after switching back", item => document.querySelectorAll('[data-status-id="layout.text-width-status"]').length === 1 && document.querySelectorAll(item).length === 1, item);
  await hand.run(id => {
    const { workspace } = (window as any).app;
    workspace.setActiveLeaf(workspace.getLeafById(id));
  }, previousLeaf);
});

/** As a person comes to the dialog: the word Orbit in the status bar, then the line of its menu. */
const openByMenu = async (words: string) => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await settle();
  await hand.press("the entry Orbit", "Orbit");
  await hand.until("the menu of Orbit", words => [...document.querySelectorAll<HTMLElement>(".orbit-layer")].some(one => one.innerText.includes(words)), words);
  await hand.press("the line of the menu", words);
  await hand.until("the dialog", () => Boolean(document.querySelector(".orbit-dialog")));
  await settle();
};
const dialogSays = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "");
const inRight = () => hand.run(() => { const types: string[] = [], see = (node: any) => { if (node?.type === "leaf") types.push(node.state?.type); for (const one of node?.children ?? []) see(one); }; see((window as any).app.workspace.getLayout().right); return types; });

step("alone: the dialog says in one sentence what will stand here, then shows the notes of another device and opens them", async () => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("layout.save-tab-handoff"), { deviceName: "Here", form: "computer", paths: ["Notes/plain.md"] });
  });
  assert.equal(await handedOn(), 0, "no tab handoff in the shared log");
  assert.ok(await handedOn("Orbit-Ob/private/log") > 0, "the private log carries open tabs");
  await openByMenu("Window layout and tabs");
  assert.match(await dialogSays(), /When you close Obsidian on another device, or leave it for ten minutes/);
  for (const [dark, width] of [[false, 1100], [true, 760], [false, 360]] as const) await checkDialogLayout(`solo-empty-${dark ? "dark" : "light"}-${width}`, width, dark, true);

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running, key = `${orbit.person}--remote-mac`;
    await orbit.store.commit({
      by: { person: orbit.person }, via: "sync", op: "layout.save-tab-handoff",
      do: [{ in: "layout.tab-handoff", id: key, made: true, seen: [], set: { key, person: orbit.person, device: "remote-mac", deviceName: "Studio Mac", form: "computer",
        paths: ["Notes/Weekly plan.md", "Notes/plain.md", "Notes/missing.md"], active: "Notes/plain.md", savedAt: new Date(Date.now() - 7_200_000).toISOString() } }],
    }, undefined, undefined, true);
  });
  await hand.until("the notes of Studio Mac", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Notes open on Studio Mac"));
  for (const [dark, width] of [[false, 1100], [true, 760], [true, 360]] as const) await checkDialogLayout(`solo-tabs-${dark ? "dark" : "light"}-${width}`, width, dark, true);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await settle();
  const openNotes = () => hand.run(() => {
    const files: string[] = [];
    const visit = (node: any) => {
      if (node.type === "leaf" && node.state?.type === "markdown") files.push(node.state.state.file);
      for (const child of node.children ?? []) visit(child);
    };
    visit((window as any).app.workspace.getLayout().main);
    return files;
  });
  const before = await openNotes();
  await hand.press("open them beside mine", "Open alongside");
  await hand.until("the dialog has closed and the message counts", () => !document.querySelector(".orbit-dialog") && /Opened 2 notes; 1 more are not on this device/.test(document.body.innerText));
  assert.deepEqual((await openNotes()).sort(), [...before, "Notes/Weekly plan.md", "Notes/plain.md"].sort());
  await hand.press("undo the opened tabs", "Undo");
  await hand.until("the handoff can be opened again", () => document.querySelector<HTMLElement>(".status-bar")?.innerText.includes("Studio Mac"));
  assert.deepEqual(await openNotes(), before, "all original tabs, including deferred notes, return in order");
});

for (const language of ["en", "zh"] as const) step(`team ${language}: one offer stands in the middle with its sketch, the other by its name; Apply shows the window, Undo restores it exactly`, async () => {
  await mkdir(join(session.vault, "Tools", "obsidian"), { recursive: true });
  await writeFile(join(session.vault, "Tools", "obsidian", "sync.json"), "{}");

  {
    const zh = language === "zh";
    await hand.until("initial inbox seeded before relaunch", () => {
      const types: string[] = [], see = (node: any) => { if (node?.type === "leaf") types.push(node.state?.type); for (const one of node?.children ?? []) see(one); };
      see((window as any).app.workspace.getLayout().right);
      return types.includes("orbit-inbox.main") || types.includes("orbit-notify-inbox");
    });
    await hand.run(lang => localStorage.setItem("language", lang), language);
    await session.relaunch();
    await ready();
    await hand.until("team workspace active", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind === "team");
    const alone = await handedOn();
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const side = (width: number, ...groups: string[][]) => ({ id: `side-${width}`, type: "split", width, children: groups.map((types, at) => ({ id: `tabs-${width}-${at}`, type: "tabs", children: types.map(type => ({ id: `${type}-${width}`, type: "leaf", state: { type } })) })) });
      const offer = (id: string, days: number, by: string, note: string, left: unknown, right: unknown, startupViews: unknown[]) => ({ in: "layout.team-template", id, made: true, seen: [], set: {
        id, sidebars: { schema: 2, form: "computer", left, right, ribbonHidden: {} }, startupViews, note, digest: `digest-${id}`, publishedBy: by, publishedAt: new Date(Date.now() - days * 86_400_000).toISOString() } });
      await orbit.store.commit({ by: { person: "alice" }, via: "sync", op: "layout.publish-team-layout", do: [
        offer("offer-writing", 3, "alice", "Writing setup", side(240, ["file-explorer", "outline"], ["search"]), side(280, ["bookmarks", "all-properties"]), [{ kind: "note", target: "Notes/Weekly plan.md", place: "tab" }]),
        offer("offer-review", 9, "bob", "Review setup", side(240, ["file-explorer"]), side(280, ["bookmarks"]), []),
      ] });
    });
    const notice = zh ? "团队新布局：Writing setup" : "New team layout: Writing setup";
    await hand.until("one line about the newest layout", words => document.body.innerText.includes(words), notice);
    assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".status-bar")?.innerText ?? ""), /window layout|窗口布局/i);
    await hand.picture(`team-${language}-notice`);
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:layout.open-offers"));
    await hand.until("the command opens the layout dialog", () => Boolean(document.querySelector(".orbit-dialog")));
    await settle();
    const says = await dialogSays();
    assert.match(says, zh ? /^Writing setup[^]*，alice ?给了团队这个窗口布局/ : /^Writing setup[^]*Offered to the team by alice, /);
    assert.doesNotMatch(says, /digest|bob/, "nothing that only the program understands, and one offer at a time");
    if (zh) {
      assert.doesNotMatch(says, /All properties/i, "All properties takes its localized name from Obsidian in Chinese");
      assert.match(says, /另一个布局：Review setup/, "the lower-right action names another layout clearly");
    } else {
      assert.match(says, /Another layout: Review setup/, "the lower-right action names another layout clearly");
    }
    for (const dark of [false, true]) for (const width of [1100, 760, 360]) await checkDialogLayout(`team-${language}-${dark ? "dark" : "light"}-${width}`, width, dark, false);
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => (window as any).app.changeTheme("moonstone"));
    await settle();

    if (zh) {
      await hand.press("the other offer by its name", "另一个布局：Review setup");
      await hand.until("the other offer in the middle", () => /^Review setup[^]*bob/.test(document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? ""));
      await hand.picture("team-zh-other");
      await hand.press("back to the first", "另一个布局：Writing setup");
      await hand.until("the first offer in the middle", () => /^Writing setup/.test(document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? ""));
      const before = await hand.run(() => JSON.stringify((({ left, right }) => ({ left, right }))((window as any).app.workspace.getLayout())));
      assert.ok((await inRight()).some(type => type === "orbit-inbox.main" || type === "orbit-notify-inbox"), "the Inbox stands in the right sidebar before");
      await hand.press("apply it", "应用这个布局");
      await hand.until("the dialog has closed and the message stands", () => !document.querySelector(".orbit-dialog") && document.body.innerText.includes("窗口换成了“Writing setup”"));
      const after = await inRight();
      assert.ok(after.some(type => type === "orbit-inbox.main" || type === "orbit-notify-inbox") && after.includes("bookmarks"), `the Inbox stays beside what the team offers: ${after}`);
      await hand.picture("team-zh-applied");
      await hand.press("undo", "撤销");
      await hand.until("the former layout is back", before => JSON.stringify((({ left, right }) => ({ left, right }))((window as any).app.workspace.getLayout())) === before, before);
      await session.relaunch();
      await ready();
      assert.ok(!await hand.run(words => document.body.innerText.includes(words), notice), "no repeat on restart");
      assert.equal(await handedOn(), alone, "in a team no open tab goes into the shared log, also not after leaving and starting again");
    } else await closeDialogs();
  }
});

step("window: review a first offer, edit a startup list and reset the right sidebar from General", async () => {
  if (part === "window") {
    await mkdir(join(session.vault, "Collaboration", "team"), { recursive: true });
    await writeFile(join(session.vault, "Collaboration", "team", "marker.json"), "{}");
    await session.relaunch();
    await ready();
  }
  await hand.run(async () => {
    const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
    app.vault.setConfig("settingsPopoutWindow", false);
    await orbit.part("orbit").start();
    await orbit.still();
    if (!(await orbit.me.call(orbit.named("guard.team-status"), {})).out.verified)
      await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
    await orbit.still();
  });
  await hand.until("verified maintainer", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer");
  const general = async (zh: boolean) => {
    await hand.run(async zh => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      app.setting.close();
      app.changeTheme(zh ? "moonstone" : "obsidian");
      await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": zh ? "zh-CN" : "en" }, for: "person" });
      await orbit.me.call(orbit.named("config.open"), { page: "general" });
    }, zh);
    await hand.until("General settings", () => document.querySelector(".orbit-setting-fold"));
    if (await hand.run(() => !!document.querySelector('.orbit-setting-fold[aria-expanded="false"]')))
      await hand.reach("Advanced", () => document.querySelector(".orbit-setting-fold"));
  };
  await general(true);
  await hand.pressRow("向团队推荐侧边栏布局");
  await hand.until("projected sidebar preview", () => document.querySelector(".orbit-window-sketch"));
  await checkDialogLayout("offer-zh-light", 1280, false, false);
  await hand.press("cancel without publishing", "取消");
  await hand.until("preview closed", () => !document.querySelector(".orbit-dialog"));
  await general(true);
  await hand.pressRow("我的启动视图和笔记");
  await hand.press("choose a note", "添加笔记");
  await hand.reach("long note", () => document.querySelector('[data-opt*="Field recordings"]'));
  await hand.press("take the choice", "完成");
  await hand.until("note in the draft", () => document.querySelector(".orbit-setting-item-name")?.textContent?.includes("Field recordings"));
  await checkDialogLayout("startup-zh-light", 1280, false, false);
  await hand.press("save personal startup", "保存");
  await hand.until("startup editor closed", () => !document.querySelector(".orbit-dialog"));
  await general(false);
  await hand.pressRow("My startup views and notes");
  await hand.until("saved note restored", () => document.querySelector(".orbit-setting-item-name")?.textContent?.includes("Field recordings"));
  await checkDialogLayout("startup-en-dark", 390, true, false);
  await hand.key("Escape", "Escape", 27);
  await hand.until("editor closed", () => !document.querySelector(".orbit-dialog"));
  await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
  await general(false);
  await hand.run(() => {
    for (const leaf of (window as any).app.workspace.getLeavesOfType("orbit-inbox.main")) leaf.detach();
  });
  await hand.pressRow("Default right sidebar tabs");
  await hand.until("reset explanation", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Reset tabs"));
  await checkDialogLayout("reset-en-dark", 390, true, false);
  const before = await inRight();
  await hand.press("reset right sidebar", "Reset tabs");
  await hand.until("missing default tab restored", () => (window as any).app.workspace.getLeavesOfType("orbit-inbox.main").length === 1);
  await hand.reach("undo reset", () => [...document.querySelectorAll(".orbit-toast-card")]
    .find(card => card.querySelector(".orbit-toast-text")?.textContent?.includes("Reset the sidebar"))?.querySelector(".orbit-toast-actions button"));
  await hand.until("removed default tab stays closed after undo", () => !(window as any).app.workspace.getLeavesOfType("orbit-inbox.main").length);
  assert.deepEqual(await inRight(), before);
  await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
});

await walk(session, hand, "layout", ready, steps.filter(([name]) => part === "all" || name.startsWith(`${part}:`)));
