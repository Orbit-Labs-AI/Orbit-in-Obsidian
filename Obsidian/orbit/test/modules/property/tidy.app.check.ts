// Tidying and taking back in the real Obsidian with an isolated profile and vault: node test/modules/property/tidy.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2), DELTA = "Projects/Delta.md", ODD = "Projects/Odd.md", MOD = process.platform === "darwin" ? 4 : 2;
const old = (name: string) => `---\ncreated: 2026-12-28\ntype: plan\nproject: Estuary # where\n---\n# ${name}\n\nThe coast retreats two metres a year.\n`;
const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`Notes/${String(i).padStart(3, "0")}.md`, i % 7 ? old(`Note ${i}`) : "\uFEFF" + old(`Note ${i}`).replaceAll("\n", "\r\n")]));
const session = await openOrbitApp({ name: "property-tidy", deadlineMs: 110_000, seedFiles: { [DELTA]: old("Delta"), [ODD]: "---\ncreated: 2026-12-28\ncreated: 2026-12-27\n---\n# Odd\n", ...many } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "tidy-"));
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

const onDisk = (path: string) => readFile(join(session.vault, path), "utf8");
const isTidied = (text: string) => /^\uFEFF?---\r?\nadded: 2026-12-28\r?\nupdated: 2026-12-28\r?\nTypes:\r?\n  - Plan\r?\nproject: Estuary # where\r?\n---/.test(text);
const until = async (what: string, holds: () => Promise<boolean>) => { for (const end = Date.now() + 40_000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) if (await holds()) return; throw new Error("never: " + what); };
const ready = () => hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running);
const open = async (path: string) => { await hand.run(async path => { const { workspace, vault } = (window as any).app; await workspace.getLeaf(false).openFile(vault.getFileByPath(path)); }, path); await hand.until(path, path => (window as any).app.workspace.activeLeaf.view.file?.path === path, path); };
const command = async (words: string) => { await hand.run(() => { (window as any).app.workspace.activeLeaf.view.editor.focus(); }); await hand.key("p", "KeyP", 80, MOD); await hand.type(words); await hand.reach("the command", words => [...document.querySelectorAll(".prompt .suggestion-item")].find(item => item.textContent?.includes(words)), words); await hand.until("the command palette closes", () => !document.querySelector(".prompt .suggestion-item")); };
const call = <T>(id: string, input: object) => hand.run(async (id, input) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(id), input)).out; }, id, input) as Promise<T>;

step("the command tidies the open note at once: other names, order and form, and nothing else", async () => {
  await open(DELTA);
  await command("Tidy the properties of this note");
  await until("Delta is tidied", async () => isTidied(await onDisk(DELTA)));
  assert.ok((await onDisk(DELTA)).endsWith("# Delta\n\nThe coast retreats two metres a year.\n"));
  await hand.picture("one");
});
step("a note that can't be tidied says what is in the way, and one press opens it at that line", async () => {
  await open(ODD);
  await command("Tidy the properties of this note");
  await hand.until("the reason", () => /Projects\/Odd\.md.*stays as it is/.test(document.body.innerText));
  await hand.picture("reason");
  await open(DELTA);
  await hand.press("the press", "Open the note there");
  await hand.until("the line", path => { const { view } = (window as any).app.workspace.activeLeaf; return view.file?.path === path && view.editor.getCursor("from").line === 2 && view.editor.getSelection() === "created: 2026-12-27"; }, ODD);
  await hand.picture("line");
});
step("Obsidian is killed in the middle of 300 notes: each is on one of its two sides, and the next start finishes the run", async () => {
  await hand.run(() => (window as any).app.vault.setConfig("settingsPopoutWindow", false));
  await call("config.open", { page: "maintenance" });
  await hand.reach("tidying in Maintenance", () => [...document.querySelectorAll("button")].find(one => one.innerText.includes("Tidy the properties of notes")));
  await hand.until("the preview", () => document.body.innerText.includes("Tidy 300 notes"));
  assert.ok(await hand.run(() => {
    const button = [...document.querySelectorAll("button")].find(one => one.innerText.trim() === "Tidy 300 notes")!;
    const rect = button.getBoundingClientRect();
    return rect.bottom <= innerHeight && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }), "the primary action is visible before scrolling");
  await hand.picture("preview");
  await hand.reach("inspect properties", () => [...document.querySelectorAll("button")].find(one => one.innerText.includes("Custom properties:")));
  await hand.until("the example is visible", () => document.body.innerText.includes("for example: Estuary"));
  await hand.picture("choices");
  const chooseProject = () => hand.reach("toggle the property", () => document.querySelector(".orbit-setting-sheet .orbit-checkbox input"));
  await chooseProject();
  await hand.until("the preview protects comments from removal", () => document.body.innerText.includes("Custom properties: remove 1 of 1") && document.body.innerText.includes("This change would remove a comment or move it to another item."));
  assert.equal(await onDisk("Notes/001.md"), many["Notes/001.md"]);
  await hand.picture("protected");
  await chooseProject();
  await hand.until("preview keeps project again", () => document.body.innerText.includes("Tidy 300 notes") && document.body.innerText.includes("Custom properties: remove 0 of 1"));
  await hand.reach("tidy the notes", () => [...document.querySelectorAll("button")].find(one => one.innerText.trim() === "Tidy 300 notes"));
  const count = async () => (await Promise.all(Object.keys(many).map(onDisk))).filter(isTidied).length;
  await until("the first notes are tidied", async () => await count() > 5);
  await hand.reach("stop the writing", () => [...document.querySelectorAll("button")].find(one => one.innerText.trim() === "Stop"));
  await hand.until("the run is stopped", () => document.body.innerText.includes("Tidying is paused."));
  const paused = await count();
  assert.ok(paused > 0 && paused < 300);
  await hand.picture("paused");
  await hand.reach("go on", () => [...document.querySelectorAll("button")].find(one => one.innerText.trim() === "Go on"));
  await until("the run has continued", async () => await count() > paused + 20);
  await session.crash();
  const half = await count();
  for (const [path, text] of Object.entries(many)) { const now = await onDisk(path); assert.ok(now === text || isTidied(now), `${path} is on neither side: ${now.length} of ${text.length} characters stand there`); }
  assert.ok(half > paused + 20 && half < 300, `${half} of 300 at the end of the app`);
  await session.launch();
  await ready();
  await pastFirstPage(hand);
  await until("the rest is tidied", async () => await count() === 300);
  console.log(`    paused at ${paused}, ${half} of 300 when the app ended`);
});
step("the run is taken back, and every byte is as it was, with byte order marks, CRLF and comments", async () => {
  let runs: readonly { run: string; state: string; notes: number; left: number }[] = [];
  await until("the run is done", async () => (runs = (await call<{ runs: typeof runs }>("property.list-runs", {})).runs)[0]?.state === "done");
  assert.deepEqual(runs.map(({ notes, left }) => [notes, left]), [[300, 0], [1, 0]]);
  await hand.until("the automatic finish has an undo", () => document.body.innerText.includes("Tidied 300 notes.") && document.body.innerText.includes("Undo"));
  await hand.picture("recovered");
  await open(DELTA);
  await command("Undo property tidying");
  await hand.until("history opened", () => [...document.querySelectorAll(".orbit-setting-sheet")].some(sheet => sheet.textContent?.includes("Tidied 300 notes.")));
  assert.equal(await hand.run(() => [...document.querySelectorAll("button")].filter(one => one.innerText.trim() === "Undo" && one.offsetParent).length), 1);
  await hand.picture("history");
  await hand.reach("take the selected run back", () => [...document.querySelectorAll<HTMLButtonElement>(".orbit-setting-sheet button")].find(one => one.innerText.trim() === "Undo"));
  await hand.until("taken back", () => document.body.innerText.includes("Undid tidying for 300 notes."));
  for (const [path, text] of Object.entries(many)) assert.equal(await onDisk(path), text);
  await call("property.undo-tidy", { run: runs[1]!.run });
  assert.equal(await onDisk(DELTA), old("Delta"));
});
await walk(session, hand, "property tidying", ready, steps);
