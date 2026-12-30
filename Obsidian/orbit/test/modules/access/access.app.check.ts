// Locks and the limit for agents in the real Obsidian, alone, in an isolated profile and vault: node test/modules/access/access.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PlaceRow } from "../../../src/contracts/access.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, openOrbitMenu, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs(), TODAY = "Dear diary, today it rained.\n", PLAN = "---\nstage: draft\n---\n\n# Plan\n\nFirst the roof.\n";
const session = await openOrbitApp({ name: "access", deadlineMs: 170_000, seedFiles: { "Diary/Today.md": TODAY, "Diary/2025/May.md": "Sun.\n", "Work/Plan.md": PLAN } });
class ExplorerHand extends Hand {
  async openMenu(path: string) {
    const { x, y } = await this.point("Explorer row for " + path, path =>
      [...document.querySelectorAll<HTMLElement>(".nav-folder-title, .nav-file-title")].find(row => row.dataset.path === path && row.getClientRects().length), path);
    await this.click(x, y, "right");
    await this.until("the menu of " + path, () => document.querySelector(".menu .menu-item"));
  }
}

const hand = new ExplorerHand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "access-"));
const file = (name: string) => readFile(join(session.vault, name), "utf8");
const LINES = ["Lock", "Unlock", "Keep agents out", "Let agents change it"];

const ready = async () => { await hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running); };
/** Writes a line at the end of a note as the agent or as the person, and says what became of it. */
const write = (path: string, by: "agent" | "me" = "agent"): Promise<string> => hand.run(async (path: string, by: string) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, speaker = by === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool");
  try { await speaker.call(orbit.named("docmodel.patch"), { file: path, edits: [{ do: "insert", text: "Written by " + by + "." }] }); return "written"; } catch (error: any) { return error.code + ": " + error.says?.en; }
}, path, by);
/** The lines of this module in the menu of a folder or file. */
const menuOf = async (path: string) => {
  await hand.openMenu(path);
  await openOrbitMenu(hand);
  return hand.run((lines: string[]) => {
    const actions = [...document.querySelectorAll<HTMLElement>(".menu .menu-item-title")].filter(one => one.getClientRects().length && lines.includes(one.innerText.trim()));
    return [...new Set(actions.map(one => one.innerText.trim()))];
  }, LINES);
};
const words = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu")].filter(one => one.getClientRects().length).map(one => one.innerText).join("\n"));
const leave = async () => {
  for (let turn = 0; turn < 4 && await hand.run(() => Boolean(document.querySelector(".menu"))); turn++) {
    await hand.key("Escape", "Escape", 27);
    await new Promise(done => setTimeout(done, 100));
  }
  await hand.until("the menu is gone", () => !document.querySelector(".menu"));
};
const press = async (line: string, picture?: string) => {
  if (picture) await hand.picture(picture);
  await openOrbitMenu(hand);
  await hand.reach(line, line => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].find(one => one.getClientRects().length && one.querySelector<HTMLElement>(".menu-item-title")?.innerText.trim() === line), line);
  await hand.until("the menu is gone", () => !document.querySelector(".menu"));
};
const waitForRule = (label: string, path: string, state: "no-agents" | "locked" | "unlocked") => hand.until(label, async (path, state) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const { out } = await orbit.me.call(orbit.named("access.list-places"), {});
  const rows: PlaceRow[] = out.rows;
  if (state === "unlocked") return !rows.some(row => row.locked);
  return rows.some(row => row.path === path && !row.gone && (state === "locked" ? row.locked : row.agents === "never"));
}, path, state);
const unfold = () => hand.run(() => { for (const one of document.querySelectorAll<HTMLElement>(".nav-folder.is-collapsed > .nav-folder-title")) one.click(); });

await walk(session, hand, "access", ready, [
  ["the menu of a folder offers to lock it and to keep agents out, with no word about anybody else", async () => {
    await unfold();
    assert.equal(await write("Diary/Today.md"), "written");
    assert.deepEqual((await menuOf("Diary")).sort(), ["Keep agents out", "Lock"].sort());
    assert.doesNotMatch(await words(), /member|maintainer|in charge|owner|who can edit/i);
    await press("Keep agents out", "folder-menu");
    await waitForRule("it is set", "Diary", "no-agents");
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
    await waitForRule("the rule went along", "Journal", "no-agents");
    assert.match(await write("Journal/Today.md"), /^agents:/);
    await hand.run(async () => { const { app } = window as any; await app.vault.createFolder("Diary"); await app.vault.create("Diary/New.md", "New.\n"); });
    await hand.until("the new note is known", () => (window as any).app.vault.getFileByPath("Diary/New.md"));
    assert.equal(await write("Diary/New.md"), "written");
  }],
  ["a locked note is written by nobody until it is unlocked", async () => {
    await unfold();
    await hand.run(async () => {
      const { app } = window as any, file = app.vault.getFileByPath("Work/Plan.md");
      for (const split of [false, true]) {
        const leaf = split ? app.workspace.getLeaf("split", "vertical") : app.workspace.getLeaf(false);
        await leaf.openFile(file, { state: { mode: "source", source: split } });
      }
      const editor = app.workspace.activeLeaf.view.editor;
      editor.replaceRange("Keep this line.\n", editor.offsetToPos(editor.getValue().length));
    });
    assert.ok((await menuOf("Work/Plan.md")).includes("Lock"));
    await press("Lock", "note-menu");
    await waitForRule("it is locked", "Work/Plan.md", "locked");
    await hand.until("both panes and their titles are read-only", () => {
      const leaves = (window as any).app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file.path === "Work/Plan.md");
      return leaves.length === 2 && leaves.every(({ view }: any) => view.editor.cm.state.readOnly && view.inlineTitleEl?.contentEditable === "false");
    });
    const locked = await hand.run(async () => {
      const leaves = (window as any).app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file.path === "Work/Plan.md");
      const seen = [];
      for (const { view } of leaves) {
        const { editor } = view, { cm } = editor;
        const was = editor.getValue();
        editor.replaceRange("Not allowed.", { line: 0, ch: 0 });
        for (const userEvent of ["input.paste", "input.drop", "undo"]) cm.dispatch({ changes: { from: 0, insert: "Not allowed." }, userEvent });
        seen.push({ unchanged: was === editor.getValue(), copied: cm.state.sliceDoc(0, 3), properties: view.containerEl.querySelector(".metadata-container")?.hasAttribute("inert") });
      }
      leaves[1].detach();
      await leaves[0].view.save();
      return seen;
    });
    assert.ok(locked.every(one => one.unchanged && one.copied === "---"), JSON.stringify(locked));
    assert.ok(locked.some(one => one.properties), JSON.stringify(locked));
    const before = await file("Work/Plan.md");
    assert.match(before, /Keep this line\./);
    for (const by of ["me", "agent"] as const) assert.equal(await write("Work/Plan.md", by), "locked: “Work/Plan.md” is locked. Unlock it first.");
    assert.equal(await file("Work/Plan.md"), before);
  }],
  ["the lock and its one action fit the note on a wide screen and a phone", async () => {
    await hand.run(() => {
      const { workspace } = (window as any).app;
      workspace.leftSplit.collapse();
      workspace.rightSplit.collapse();
    });
    for (const [width, height] of [[1100, 800], [390, 844]] as const) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: width === 390, deviceScaleFactor: 1 });
      await hand.until("one visible lock explanation with an Unlock button", () => {
        const top = document.querySelector<HTMLElement>(".orbit-note-top");
        return top?.innerText.includes("Unlock") && top.scrollWidth <= top.clientWidth + 1;
      });
      await hand.picture("lock-" + width);
    }
    await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
    await hand.run(() => (window as any).app.workspace.leftSplit.expand());
  }],
  ["after Orbit has started again, the first question finds everything as closed as before", async () => {
    await hand.run(async () => { const { plugins } = (window as any).app; await plugins.disablePlugin("orbit"); await plugins.enablePlugin("orbit"); });
    await ready();
    const first = [await write("Work/Plan.md"), await write("Journal/Today.md")];
    assert.ok(first.every(one => /^(locked|agents|not-ready):/.test(one)), first.join(" | "));
    await hand.until("the register is read", () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return orbit.part("document").state === "running"; });
    assert.match(await write("Work/Plan.md", "me"), /^locked:/);
    assert.deepEqual((await menuOf("Work/Plan.md")).sort(), ["Keep agents out", "Unlock"].sort());
    await press("Unlock");
    await waitForRule("it is open", "Work/Plan.md", "unlocked");
    await hand.until("the same editor can be used again", () => {
      const page = (window as any).app.workspace.getLeavesOfType("markdown").find(({ view }: any) => view.file?.path === "Work/Plan.md")?.view;
      return page && !page.editor.cm.state.readOnly && !page.containerEl.querySelector(".metadata-container")?.hasAttribute("inert") && page.inlineTitleEl?.contentEditable !== "false";
    });
    assert.equal(await write("Work/Plan.md", "me"), "written");
  }],
  ["a lock during composition keeps the last input, switches with the note, and the header unlocks", async () => {
    const composed = await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      const page = app.workspace.getLeavesOfType("markdown").find(({ view }: any) => view.file?.path === "Work/Plan.md").view;
      const cm = page.editor.cm;
      cm.focus();
      cm.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      await orbit.me.call(orbit.named("access.protect"), { path: page.file.path, locked: true }, { press: orbit.press() });
      await orbit.still();
      const ready = !cm.state.readOnly;
      cm.dispatch({ changes: { from: cm.state.doc.length, insert: "尚未写完。\n" }, userEvent: "input.type.compose" });
      cm.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      return ready && cm.state.doc.toString().includes("尚未写完。");
    });
    assert.equal(composed, true);
    await hand.until("composition ends before read-only begins", () => (window as any).app.workspace.activeLeaf.view.editor.cm.state.readOnly);
    await hand.run(async () => {
      const { workspace, vault } = (window as any).app;
      await workspace.activeLeaf.view.save();
      await workspace.activeLeaf.openFile(vault.getFileByPath("Diary/New.md"));
    });
    assert.match(await file("Work/Plan.md"), /尚未写完。/);
    await hand.until("a different note is editable", () => !(window as any).app.workspace.activeLeaf.view.editor.cm.state.readOnly);
    await hand.run(async () => {
      const { workspace, vault } = (window as any).app;
      await workspace.activeLeaf.openFile(vault.getFileByPath("Work/Plan.md"));
    });
    await hand.until("back on the locked note", () => (window as any).app.workspace.activeLeaf.view.editor.cm.state.readOnly);
    await hand.press("unlock from the note", "Unlock");
    await hand.until("unlocked from the note", () => !(window as any).app.workspace.activeLeaf.view.editor.cm.state.readOnly);
  }],
]);
