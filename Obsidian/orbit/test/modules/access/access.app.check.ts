// Locks and the limit for agents in the real Obsidian, alone, in an isolated profile and vault: node test/modules/access/access.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2), TODAY = "Dear diary, today it rained.\n", PLAN = "# Plan\n\nFirst the roof.\n";
const session = await openOrbitApp({ name: "access", deadlineMs: 170_000, seedFiles: { "Diary/Today.md": TODAY, "Diary/2025/May.md": "Sun.\n", "Work/Plan.md": PLAN } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "access-"));
const file = (name: string) => readFile(join(session.vault, name), "utf8");
const LINES = ["Lock", "Unlock", "Keep agents out", "Let agents change it"];

const ready = async () => { await hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running); };
/** Writes a line at the end of a note as the agent or as the person, and says what became of it. */
const write = (path: string, by: "agent" | "me" = "agent"): Promise<string> => hand.run(async (path: string, by: string) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, speaker = by === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool");
  try { await speaker.call(orbit.named("docmodel.patch"), { file: path, edits: [{ do: "insert", text: "Written by " + by + "." }] }); return "written"; } catch (error: any) { return error.code + ": " + error.says?.en; }
}, path, by);
/** The lines of this module in the menu of a folder or file. */
const menuOf = async (name: string) => {
  const at = await hand.run((name: string) => {
    const one = [...document.querySelectorAll<HTMLElement>(".nav-folder-title, .nav-file-title")].find(one => one.innerText.trim() === name && one.getClientRects().length), box = one?.getBoundingClientRect();
    return box ? { x: box.left + Math.min(60, box.width / 2), y: box.top + box.height / 2 } : null;
  }, name);
  assert.ok(at, name);
  await hand.click(at.x, at.y, "right");
  await hand.until("the menu of " + name, () => document.querySelector(".menu .menu-item"));
  return hand.run((lines: string[]) => [...document.querySelectorAll<HTMLElement>(".menu .menu-item-title")].map(one => one.innerText.trim()).filter(one => lines.includes(one)), LINES);
};
const words = () => hand.run(() => document.querySelector<HTMLElement>(".menu")!.innerText);
const leave = async () => { await hand.key("Escape", "Escape", 27); await hand.until("the menu is gone", () => !document.querySelector(".menu")); };
const press = async (line: string, picture?: string) => { if (picture) await hand.picture(picture); await hand.press("line", line); await hand.until("the menu is gone", () => !document.querySelector(".menu")); };
const unfold = () => hand.run(() => { for (const one of document.querySelectorAll<HTMLElement>(".nav-folder.is-collapsed > .nav-folder-title")) one.click(); });

await walk(session, hand, "access", ready, [
  ["the menu of a folder offers to lock it and to keep agents out, with no word about anybody else", async () => {
    await unfold();
    assert.equal(await write("Diary/Today.md"), "written");
    assert.deepEqual((await menuOf("Diary")).sort(), ["Keep agents out", "Lock"].sort());
    assert.doesNotMatch(await words(), /member|maintainer|in charge|owner|who can edit/i);
    await press("Keep agents out", "folder-menu");
    await hand.until("it is set", () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return [...orbit.me.all(orbit.part("access").of.collections[0])].some((row: any) => row.path === "Diary" && row.agents === "never"); });
  }],
  ["an agent can't write there any more and is told so, his person can, and elsewhere nothing has changed", async () => {
    const before = await file("Diary/Today.md");
    for (const path of ["Diary/Today.md", "diary/today", "Diary/2025/May.md"]) assert.equal(await write(path), "agents: Agents may not change “Diary”.", path);
    assert.equal(await file("Diary/Today.md"), before);
    assert.equal(await write("Diary/Today.md", "me"), "written");
    assert.equal(await write("Work/Plan.md"), "written");
    assert.deepEqual((await menuOf("Diary")).sort(), ["Let agents change it", "Lock"].sort());
    await hand.picture("folder-kept");
    await leave();
  }],
  ["renamed in Obsidian, the folder keeps its limit, and a new folder with the old name has none", async () => {
    await hand.run(async () => { const { app } = window as any; await app.fileManager.renameFile(app.vault.getFolderByPath("Diary"), "Journal"); });
    await hand.until("the rule went along", () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return [...orbit.me.all(orbit.part("access").of.collections[0])].some((row: any) => row.path === "Journal"); });
    assert.match(await write("Journal/Today.md"), /^agents:/);
    await hand.run(async () => { const { app } = window as any; await app.vault.createFolder("Diary"); await app.vault.create("Diary/New.md", "New.\n"); });
    await hand.until("the new note is known", () => (window as any).app.vault.getFileByPath("Diary/New.md"));
    assert.equal(await write("Diary/New.md"), "written");
  }],
  ["a locked note is written by nobody until it is unlocked", async () => {
    await unfold();
    assert.ok((await menuOf("Plan")).includes("Lock"));
    await press("Lock", "note-menu");
    await hand.until("it is locked", () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return [...orbit.me.all(orbit.part("access").of.collections[0])].some((row: any) => row.locked); });
    const before = await file("Work/Plan.md");
    for (const by of ["me", "agent"] as const) assert.equal(await write("Work/Plan.md", by), "locked: “Work/Plan.md” is locked. Unlock it first.");
    assert.equal(await file("Work/Plan.md"), before);
  }],
  ["after Orbit has started again, the first question finds everything as closed as before", async () => {
    await hand.run(async () => { const { plugins } = (window as any).app; await plugins.disablePlugin("orbit"); await plugins.enablePlugin("orbit"); });
    await ready();
    const first = [await write("Work/Plan.md"), await write("Journal/Today.md")];
    assert.ok(first.every(one => /^(locked|agents|not-ready):/.test(one)), first.join(" | "));
    await hand.until("the register is read", () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return orbit.part("document").state === "running"; });
    assert.match(await write("Work/Plan.md", "me"), /^locked:/);
    assert.deepEqual((await menuOf("Plan")).sort(), ["Keep agents out", "Unlock"].sort());
    await press("Unlock");
    await hand.until("it is open", () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return ![...orbit.me.all(orbit.part("access").of.collections[0])].some((row: any) => row.locked); });
    assert.equal(await write("Work/Plan.md", "me"), "written");
  }],
]);
