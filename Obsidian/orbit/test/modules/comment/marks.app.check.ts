// Comment marks in the real Obsidian: node test/modules/comment/marks.app.check.ts [default|large] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const NOTE = "Notes/Harbour.md";
const BODY = [
  "# Harbour fees", "The **fee** is 40 crowns for every boat. The pump team meets on Monday.", "Pay 40 now and 40 later, as [[Tide]] says.",
  "- [ ] Paint the mast\n- Count the ropes", "| Boat | Fee |\n| --- | --- |\n| Anna | 40 |\n| Bera | 45 |", "$$\na^2+b^2=c^2\n$$", "> [!note] Ropes\n> Every rope is counted twice.",
  "Skippers report cargo before the northern gate opens.", "The last paragraph stays as it is.",
].join("\n\n") + "\n";
export const appParts = ["default", "large"] as const;
const { part, shots } = appCheckArgs(appParts);
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

interface Mark { readonly text: string; readonly tone: string; readonly line: string; readonly title: string; readonly pane: number; readonly high: number }
const marks = (session: OrbitAppSession): Promise<readonly Mark[]> => session.host.eval(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type=markdown]")].flatMap((leaf, pane) => {
  const found = new Map<string, Mark>();
  for (const el of leaf.querySelectorAll<HTMLElement>('[data-orbit-mark-owner="comment.marks"]')) {
    const id = el.dataset["orbitMarkId"]!, before = found.get(id), look = getComputedStyle(el);
    found.set(id, { text: (before?.text ?? "") + el.innerText, tone: el.dataset["orbitTone"]!, line: look.textDecorationLine === "none" ? "" : look.textDecorationStyle, title: el.title, pane, high: Math.round(el.getBoundingClientRect().height) });
  }
  return [...found.values()];
}));
async function until(session: OrbitAppSession, label: string, holds: (now: readonly Mark[]) => boolean, most = 6_000): Promise<readonly Mark[]> {
  let now = await marks(session);
  for (const end = Date.now() + most; !holds(now) && Date.now() < end; now = await marks(session)) await sleep(40);
  assert.ok(holds(now), `${label}: ${JSON.stringify(now)}`);
  return now;
}
const texts = (now: readonly Mark[]) => now.map(({ tone, text }) => `${tone}: ${text}`);
const same = (...wanted: readonly string[]) => (now: readonly Mark[]) => JSON.stringify(texts(now)) === JSON.stringify(wanted);

/** Comments on these words of the note as it stands in the first pane. */
const comment = (session: OrbitAppSession, words: string, nth = 0): Promise<string> => session.host.eval(async (wanted: string, which: number) => {
  const { app } = globalThis as any, { orbit } = app.plugins.plugins.orbit.running, { me } = orbit;
  const text = app.workspace.getLeavesOfType("markdown")[0].view.editor.getValue() as string;
  let from = text.indexOf(wanted);
  for (let i = 0; i < which; i++) from = text.indexOf(wanted, from + 1);
  const point = orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors");
  const engine: any = await new Promise(resolve => { me.items(point, (items: any[]) => { if (items[0]?.code) resolve(items[0].code); }); });
  const { file } = (await me.call(orbit.named("document.ensure-key"), { path: app.workspace.getActiveFile().path })).out, { version: since } = engine.see(file, text);
  return (await me.call(orbit.named("comment.create"), { on: { passages: [{ at: file, since, span: { from, to: from + wanted.length } }] }, text: "On " + wanted.slice(0, 20) })).out.thread;
}, words, nth);
/** Obsidian writes the note about two seconds after a key; what follows needs that to have happened. */
async function saved(session: OrbitAppSession, words: string): Promise<void> {
  const there = () => session.host.eval(async (path: string, wanted: string) => (await (globalThis as any).app.vault.adapter.read(path) as string).includes(wanted), NOTE, words);
  for (const end = Date.now() + 8_000; Date.now() < end; await sleep(50)) if (await there()) return;
  throw new Error("not saved: " + words);
}
const cursor = (session: OrbitAppSession, before: string, pane = 0) => session.host.eval((words: string, which: number) => {
  const { workspace } = (globalThis as any).app, leaf = workspace.getLeavesOfType("markdown")[which], { editor } = leaf.view;
  workspace.setActiveLeaf(leaf, { focus: true });
  editor.setCursor(editor.offsetToPos(editor.getValue().indexOf(words)));
  editor.focus();
}, before, pane);
async function press(session: OrbitAppSession, text: string): Promise<void> {
  const at = await session.host.eval((words: string) => {
    const el = [...document.querySelectorAll<HTMLElement>('[data-orbit-mark-owner="comment.marks"]')].find(one => one.innerText.includes(words))!;
    el.scrollIntoView({ block: "center" });
    const range = document.createRange(), node = document.createTreeWalker(el, 4).nextNode()!;
    range.selectNodeContents(node);
    const { left, top, width, height } = range.getClientRects()[0]!;
    return { x: left + width / 2, y: top + height / 2 };
  }, text);
  for (const type of ["mousePressed", "mouseReleased"]) await session.host.cdp!.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
}
const dialog = async (session: OrbitAppSession, holds: (text: string) => boolean, label: string) => {
  const read = () => session.host.eval(() => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText ?? "");
  let now = await read();
  for (const end = Date.now() + 5_000; !holds(now) && Date.now() < end; now = await read()) await sleep(50);
  assert.ok(holds(now), `${label}: ${now}`);
};
async function escape(session: OrbitAppSession): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) await session.host.cdp!.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await dialog(session, text => !text, "closed");
}
async function picture(session: OrbitAppSession, name: string): Promise<void> {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  for (const look of ["light", "dark"]) {
    await session.host.eval((dark: boolean) => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); }, look === "dark");
    await sleep(150);
    const { data } = await session.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
    await writeFile(join(shots, `${name}-${look}.png`), Buffer.from(data, "base64"));
  }
  await session.host.eval(() => { document.body.classList.replace("theme-dark", "theme-light"); });
}
const openNote = async (session: OrbitAppSession, path = NOTE) => {
  await session.host.eval(async (note: string) => { await (globalThis as any).app.workspace.openLinkText(note, "", false); }, path);
  for (const end = Date.now() + 10_000; Date.now() < end; await sleep(100)) if (await session.host.eval(() => Boolean((globalThis as any).app.commands.commands["orbit:comment.open-new"]))) return;
  throw new Error("the command is not offered");
};

async function run(): Promise<void> {
  const session = await openOrbitApp({ name: "comment-marks", deadlineMs: 170_000, seedFiles: { [NOTE]: BODY, "Notes/Tide.md": "# Tide\n", "Notes/Marked.md": "\uFEFF# With a mark\n\nThe first words here.\n" } });
  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    await openNote(session);
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await marks(session), []);
    await comment(session, "is 40 crowns");
    await comment(session, "40", 2);
    await comment(session, "Skippers report cargo before the northern gate opens.");
    const all = ["accent: is 40 crowns", "accent: 40", "accent: Skippers report cargo before the northern gate opens."];
    await until(session, "marked as soon as they are sent", same(...all));
    await picture(session, "1-live-preview");

    await cursor(session, "The **fee**");
    await session.host.type("Since May: ");
    await until(session, "the editor carries them", same(...all), 300);
    await sleep(700);
    await until(session, "and they stand after a pause", same(...all), 300);
    await cursor(session, "Pay 40");
    for (const words of ["From now on ", "please "]) {
      await session.host.type(words);
      await saved(session, words.trim());
      await until(session, "typing on after an autosave: " + words, same(...all), 300);
    }

    await press(session, "is 40 crowns");
    await dialog(session, text => text.includes("On is 40 crowns"), "a press opens the thread");
    await picture(session, "2-opened");
    await escape(session);
    await press(session, "Skippers");
    await dialog(session, text => text.includes("On Skippers"), "a press on a block opens its thread");
    await escape(session);

    await session.host.eval(async () => {
      const { workspace } = (globalThis as any).app, original = workspace.getLeavesOfType("markdown")[0], next = workspace.getLeaf("split");
      await next.openFile(original.view.file, { active: false, state: { mode: "source", source: true } });
      await next.loadIfDeferred();
    });
    const twice = [...all, ...all];
    await until(session, "source mode in a second pane", same(...twice));
    await cursor(session, "Since May");
    await session.host.type("Here ");
    const mirrored = await session.host.eval(() => (globalThis as any).app.workspace.getLeavesOfType("markdown")[1].view.editor.getValue().includes("Here Since May") as boolean);
    console.log("the other pane has the text", mirrored ? "at once" : "when it is saved");
    await saved(session, "Here Since May");
    await sleep(700);
    await until(session, "both panes after typing in one and saving", same(...twice), 300);
    await cursor(session, "Since May", 1);
    await session.host.type("and there ");
    await saved(session, "and there Since May");
    await sleep(700);
    await until(session, "and after typing in the other", same(...twice), 300);
    await picture(session, "3-two-panes");
    await session.host.eval(() => { (globalThis as any).app.workspace.getLeavesOfType("markdown")[1].detach(); });

    await session.host.eval(async (path: string) => {
      const { app } = globalThis as any, text = await app.vault.adapter.read(path) as string;
      await app.vault.adapter.write(path, text.replace("# Harbour fees\n", "# Harbour fees\n\nA first paragraph from another device.\n").replace("Pay 40", "Pay just 40").replace("every boat", "each boat"));
    }, NOTE);
    const reloaded = () => session.host.eval(() => {
      const { app } = globalThis as any;
      return app.workspace.getLeavesOfType("markdown")[0].view.editor.getValue().includes("Pay just 40") as boolean;
    });
    const atFirstPaint = await reloaded();
    console.log("editor already contains the disk change at the first check", atFirstPaint);
    for (const end = Date.now() + 6000; !await reloaded() && Date.now() < end;) await sleep(40);
    assert.ok(await reloaded(), "the open editor applied the disk text");
    const late = await until(session, "both equal words after the disk change", now => now[0]?.text === "is 40 crowns" && now.filter(one => one.text === "40").length === 2);
    console.log("after the disk", JSON.stringify(late.map(({ text, tone, line, title }) => [text, tone, line, title])));
    assert.ok(late.filter(one => one.text === "40").every(one => one.tone === "muted" && one.line === "dotted" && one.title), "of two equal words nobody claims to know which one it was");
    const result = await session.host.eval(async () => {
      const { orbit } = (globalThis as any).app.plugins.plugins.orbit.running;
      const records = orbit.part("anchor").of.collections.find((one: any) => one.id === "anchor.passages");
      const row = [...orbit.me.all(records)].find(one => one.read?.words === "40");
      const { now } = (await orbit.me.call(orbit.named("anchor.get-passage"), { anchors: [row.key] })).out.passages[0];
      return { is: now.is, count: now.among?.length, target: !!now.target };
    });
    assert.deepEqual(result, { is: "unsure", count: 2, target: false });
    console.log("passage after the disk update", JSON.stringify(result));
    await picture(session, "4-possible");

    const kinds: Record<string, unknown> = {};
    for (const [name, words] of Object.entries({ table: "| Boat | Fee |\n| --- | --- |\n| Anna | 40 |\n| Bera | 45 |", cell: "Anna", formula: "$$\na^2+b^2=c^2\n$$", callout: "> [!note] Ropes\n> Every rope is counted twice.", item: "Count the ropes", link: "[[Tide]] says" })) {
      const before = (await marks(session)).length;
      await comment(session, words);
      await sleep(500);
      kinds[name] = (await marks(session)).length - before;
    }
    console.log("drawn in Live Preview", JSON.stringify(kinds));
    await picture(session, "5-blocks");
    await press(session, "Tide");
    await sleep(600);
    assert.deepEqual(await session.host.eval(() => [(globalThis as any).app.workspace.getActiveFile().path, Boolean(document.querySelector('[role="dialog"]'))]), ["Notes/Tide.md", false], "a press on a link that is discussed follows the link and does nothing else");

    await openNote(session);
    await session.host.eval(async () => { const leaf = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0], state = leaf.getViewState(); await leaf.setViewState({ ...state, state: { ...state.state, mode: "source", source: true } }, { focus: true }); });
    await until(session, "source mode shows every one of them, also those that Live Preview draws itself", now => ["| Bera | 45 |", "Anna", "a^2+b^2=c^2", "Every rope", "[[Tide]] says"].every(text => now.some(one => one.tone === "accent" && one.text.includes(text))));
    await picture(session, "6-source");

    await openNote(session, "Notes/Marked.md");
    await comment(session, "first words");
    await until(session, "a byte order mark in the file moves nothing", now => now.some(one => one.text === "first words"));
  } catch (error) {
    await picture(session, "failed").catch(() => {});
    throw error;
  } finally {
    await session.close();
  }
}
/** 200 passages in 1 MB: what a key costs with them and without, and what runs once the typing rests. */
async function large(): Promise<void> {
  const line = (n: number) => `Paragraph ${n} speaks of berth ${n * 7} and of the ${["ropes", "sails", "lamps", "crates"][n % 4]} that were counted there in the week before the storm.`;
  const body = "# Harbour book\n\n" + Array.from({ length: 9_500 }, (_, n) => line(n)).join("\n\n") + "\n";
  const session = await openOrbitApp({ name: "comment-marks-large", deadlineMs: 170_000, seedFiles: { [NOTE]: body } });
  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    await openNote(session);
    const keys = () => session.host.eval(async () => {
      const { editor } = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view, took: number[] = [], long: number[] = [];
      const watch = new PerformanceObserver(list => { for (const one of list.getEntries()) long.push(Math.round(one.duration)); });
      editor.setCursor({ line: 2, ch: 0 });
      await new Promise(done => setTimeout(done, 1_500));
      watch.observe({ entryTypes: ["longtask"] });
      for (let n = 0; n < 60; n++) {
        const from = performance.now();
        editor.replaceSelection("x");
        void document.body.offsetHeight;
        took.push(performance.now() - from);
        await new Promise(done => setTimeout(done, 16));
      }
      const typing = long.splice(0);
      await new Promise(done => setTimeout(done, 1_200));
      watch.disconnect();
      took.sort((a, b) => a - b);
      return { median: +took[30]!.toFixed(2), slowest: +took[59]!.toFixed(2), longWhileTyping: typing, longAtRest: long };
    });
    const without = await keys();
    await session.host.eval(async () => {
      const { app } = globalThis as any, { orbit } = app.plugins.plugins.orbit.running, { me } = orbit, text = app.workspace.getLeavesOfType("markdown")[0].view.editor.getValue() as string;
      const point = orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors");
      const engine: any = await new Promise(resolve => { me.items(point, (items: any[]) => { if (items[0]?.code) resolve(items[0].code); }); });
      const { file } = (await me.call(orbit.named("document.ensure-key"), { path: app.workspace.getActiveFile().path })).out, { version: since } = engine.see(file, text);
      const spans = Array.from({ length: 200 }, (_, n) => { const from = text.indexOf(`berth ${(n * 47 + 1) * 7} and`); return { from, to: from + 9 }; });
      for (let n = 0; n < 200; n += 5) await me.call(orbit.named("comment.create"), { on: { passages: spans.slice(n, n + 5).map(span => ({ at: file, since, span })) }, text: "On five berths" });
    });
    await until(session, "the first of them is on the screen", now => now.length > 0, 20_000);
    const drawn = await session.host.eval(() => document.querySelectorAll('[data-orbit-mark-owner="comment.marks"]').length);
    const withThem = await keys();
    await until(session, "and stays there", now => now.length > 0 && now.every(({ tone }) => tone === "accent"));
    console.log(JSON.stringify({ characters: body.length, drawnOnScreen: drawn, without, withThem }));
  } finally {
    await session.close();
  }
}
if (part === "large") await large();
else await run();
console.log("comment marks: ok");
