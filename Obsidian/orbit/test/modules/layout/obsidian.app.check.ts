import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

/** Where the pictures go, then the parts to walk: `bar`, `alone`, `team en`, `team zh`. Each stands alone, so that they can run side by side. */
const [shots, ...parts] = process.argv.slice(2);
const seedFiles: Record<string, string> = {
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

/** How often this device has written its open tabs into the records that travel. */
const handedOn = () => hand.run(async () => {
  const { adapter } = (window as any).app.vault, texts: string[] = [];
  const walkThrough = async (folder: string): Promise<void> => {
    const { files, folders } = await adapter.list(folder);
    for (const file of files) texts.push(await adapter.read(file));
    for (const one of folders) await walkThrough(one);
  };
  if (await adapter.exists("Orbit-Ob/log")) await walkThrough("Orbit-Ob/log");
  return texts.join("\n").split("\n").filter(line => line.includes('"op":"layout.save-tab-handoff"') && !line.includes("remote-mac")).length;
});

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
  await openByMenu("Window layout and tabs");
  assert.match(await dialogSays(), /When you close Obsidian on another device, or leave it for ten minutes/);
  for (const [dark, width] of [[false, 1100], [true, 760], [false, 360]] as const) await checkDialogLayout(`solo-empty-${dark ? "dark" : "light"}-${width}`, width, dark, true);

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running, key = `${orbit.person}--remote-mac`;
    await orbit.store.commit({
      by: { person: orbit.person }, via: "sync", op: "layout.save-tab-handoff",
      do: [{ in: "layout.tab-handoff", id: key, made: true, seen: [], set: { key, person: orbit.person, device: "remote-mac", deviceName: "Studio Mac", form: "computer",
        paths: ["Notes/Weekly plan.md", "Notes/plain.md", "Notes/missing.md"], active: "Notes/plain.md", savedAt: new Date(Date.now() - 7_200_000).toISOString() } }],
    });
  });
  await hand.until("the notes of Studio Mac", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Notes open on Studio Mac"));
  for (const [dark, width] of [[false, 1100], [true, 760], [true, 360]] as const) await checkDialogLayout(`solo-tabs-${dark ? "dark" : "light"}-${width}`, width, dark, true);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await settle();
  await hand.press("open them beside mine", "Open alongside");
  await hand.until("the dialog has closed and the message counts", () => !document.querySelector(".orbit-dialog") && /Opened 2 notes; 1 more are not on this device/.test(document.body.innerText));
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
    await hand.until("the status bar says that offers wait", words => document.querySelector<HTMLElement>(".status-bar")?.innerText.includes(words), zh ? "2 个窗口布局" : "2 window layouts");

    await openByMenu(zh ? "窗口布局和标签页" : "Window layout and tabs");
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
      assert.equal(await handedOn(), alone, "in a team no open tab goes into the shared log, also not after leaving and starting again");
    } else await closeDialogs();
  }
});

await walk(session, hand, "layout", ready, steps.filter(([name]) => !parts.length || parts.some(part => name.startsWith(`${part}:`))));
