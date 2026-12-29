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
const shots = process.env["ORBIT_SHOTS"];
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
      await sleep(2_300);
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
    await sleep(3_000);
    await until(session, "both panes after typing in one and saving", same(...twice), 300);
    await cursor(session, "Since May", 1);
    await session.host.type("and there ");
    await sleep(3_000);
    await until(session, "and after typing in the other", same(...twice), 300);
    await picture(session, "3-two-panes");
    await session.host.eval(() => { (globalThis as any).app.workspace.getLeavesOfType("markdown")[1].detach(); });

    await session.host.eval(async (path: string) => {
      const { app } = globalThis as any, text = await app.vault.adapter.read(path) as string;
      await app.vault.adapter.write(path, text.replace("# Harbour fees\n", "# Harbour fees\n\nA first paragraph from another device.\n").replace("Pay 40", "Pay just 40").replace("every boat", "each boat"));
    }, NOTE);
    const late = await until(session, "after a change from the disk", now => now.length >= 3 && now[0]!.text === "is 40 crowns");
    console.log("after the disk", JSON.stringify(late.map(({ text, tone, line, title }) => [text, tone, line, title])));
    assert.ok(late.filter(one => one.text === "40").every(one => one.tone === "muted" && one.line === "dotted" && one.title), "of two equal words nobody claims to know which one it was");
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
    console.log("a press on a link that is discussed", JSON.stringify(await session.host.eval(() => ({ file: (globalThis as any).app.workspace.getActiveFile().path, dialog: Boolean(document.querySelector('[role="dialog"]')) }))));
    if (await session.host.eval(() => Boolean(document.querySelector('[role="dialog"]')))) await escape(session);

    await openNote(session, "Notes/Marked.md");
    await comment(session, "first words");
    const marked = await until(session, "a file with a byte order mark", now => now.some(one => one.text === "first words"));
    console.log("byte order mark in the editor:", await session.host.eval(() => (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view.editor.getValue().charCodeAt(0) === 0xfeff), JSON.stringify(texts(marked)));
  } catch (error) {
    await picture(session, "failed").catch(() => {});
    throw error;
  } finally {
    await session.close();
  }
}
await run();
console.log("comment marks: ok");
