import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, otherWindow, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs(), NOTE = "Notes/Harbour.md";
const INITIAL = "# Harbour fees\n\nThe fee rises with the **tide**, but nobody has said by how much.\n\nTwelve boats lie here.\n";
const session = await openOrbitApp({
  name: "chat-passage",
  deadlineMs: 90_000,
  seedFiles: {
    [NOTE]: INITIAL,
  },
});
await installWith(session.pluginDir, resolve(import.meta.dirname, "shelf.modules.ts"));
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const hand = new Hand(send, shots && join(shots, "passage-"));
const rest = (ms: number) => new Promise(done => setTimeout(done, ms));

const command = (id: string) => hand.run((id: string) => { (window as any).app.commands.executeCommandById(`orbit:${id}`); }, id);
const chatOpen = () => hand.until("the field of the chat", () => [...document.querySelectorAll(".orbit-composer .cm-content")].some(one => one.getClientRects().length));
const marksNow = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-note-mark.orbit-asked-passage")].map(el => ({
  text: el.textContent ?? "",
  underline: getComputedStyle(el).textDecorationLine,
  bg: getComputedStyle(el).backgroundColor,
})));

await walk(session, hand, "chat passage", async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running?.orbit);
}, [
  ["asking about a passage marks it in Live Preview with underline and background, without modifying the note", async () => {
    await hand.run(async (path: string) => {
      const { workspace } = (window as any).app;
      (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en";
      await workspace.openLinkText(path, "", false);
      await new Promise(done => setTimeout(done, 250));
      const { editor } = workspace.activeEditor;
      editor.focus();
      editor.setSelection({ line: 2, ch: 0 }, { line: 2, ch: editor.getLine(2).length });
    }, NOTE);
    await command("alphaino.open-new");
    await chatOpen();
    await hand.until("asked passage mark in Live Preview", () => document.querySelectorAll(".orbit-note-mark.orbit-asked-passage").length > 0);
    const marks = await marksNow();
    assert.ok(marks.map(m => m.text).join("").includes("The fee rises with the"), `unexpected mark text: ${JSON.stringify(marks)}`);
    assert.ok(marks.every(m => m.underline.includes("underline")), `mark must have underline: ${JSON.stringify(marks)}`);
    const noteText = await hand.run((path: string) => {
      const { vault } = (window as any).app;
      return vault.read(vault.getFileByPath(path)) as Promise<string>;
    }, NOTE);
    assert.equal(noteText, INITIAL, "note file text is untouched");
    await hand.until("the drawer and Send fit the window", () => {
      const send = document.querySelector<HTMLElement>(".orbit-chat-writing .orbit-composer-foot button.mod-cta");
      const drawer = send?.closest(".workspace-leaf");
      return !!send && !!drawer && send.getBoundingClientRect().right <= innerWidth && drawer.getBoundingClientRect().right <= innerWidth + 1;
    });
    await hand.picture("1-live");
  }],
  ["mark moves with typing above, vanishes on delete, returns on undo, and stands in Source mode and split pane", async () => {
    await hand.run(() => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown")[0];
      const editor = leaf.view.editor;
      editor.replaceRange("Preamble line.\n\n", { line: 0, ch: 0 });
    });
    await rest(250);
    await hand.until("mark moves with typing above", () => [...document.querySelectorAll(".orbit-note-mark.orbit-asked-passage")].map(e => e.textContent).join("").includes("The fee rises with the"));

    await hand.run(() => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown")[0];
      const editor = leaf.view.editor;
      const idx = editor.getValue().split("\n").findIndex((l: string) => l.includes("The fee rises"));
      editor.replaceRange("", { line: idx, ch: 0 }, { line: idx, ch: editor.getLine(idx).length });
    });
    await hand.until("mark gone when passage deleted", () => document.querySelectorAll(".orbit-note-mark.orbit-asked-passage").length === 0);

    await hand.run(() => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown")[0];
      leaf.view.editor.undo();
    });
    await hand.until("mark returns on undo", () => document.querySelectorAll(".orbit-note-mark.orbit-asked-passage").length > 0);

    // Switch first pane to Source mode and open a second split pane of the same note
    await hand.run(async (path: string) => {
      const { workspace, vault } = (window as any).app;
      const first = workspace.getLeavesOfType("markdown")[0];
      await first.setViewState({ ...first.getViewState(), state: { ...first.getViewState().state, mode: "source", source: true } });
      const second = workspace.getLeaf("split", "vertical");
      await second.openFile(vault.getFileByPath(path), { state: { mode: "source", source: false } });
    }, NOTE);
    await hand.until("mark in both Source mode and second split pane", () => {
      const leaves = (window as any).app.workspace.getLeavesOfType("markdown");
      const withMark = leaves.filter((l: any) => l.view.containerEl.querySelector(".orbit-note-mark.orbit-asked-passage"));
      return withMark.length >= 2;
    });
    await hand.picture("2-split-source-and-live");
  }],
  ["a later window shares the mark; folding and reopening the chat hides and restores it", async () => {
    const popout = await otherWindow(session, () => hand.run(async (path: string) => {
      const { workspace, vault } = (window as any).app;
      const leaf = workspace.getLeaf("window");
      await leaf.openFile(vault.getFileByPath(path), { state: { mode: "source", source: false } });
    }, NOTE));
    await popout.until("the marked words in the second window", () => [...document.querySelectorAll(".orbit-note-mark.orbit-asked-passage")].map(el => el.textContent).join("").includes("The fee rises with the"));
    await hand.run(() => (window as any).app.workspace.rightSplit.collapse());
    await popout.until("no mark while the chat is hidden", () => !document.querySelector(".orbit-note-mark.orbit-asked-passage"));
    await hand.run(() => (window as any).app.workspace.rightSplit.expand());
    await popout.until("marks back in the second window", () => !!document.querySelector(".orbit-note-mark.orbit-asked-passage"));
    await hand.run(() => {
      const { workspace } = (window as any).app;
      workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.containerEl.ownerDocument !== document).detach();
    });
  }],
  ["Reading view marks via CSS.highlights and switching to All chats clears all marks", async () => {
    await hand.run(async () => {
      const leaves = (window as any).app.workspace.getLeavesOfType("markdown");
      const second = leaves[1];
      await second.setViewState({ ...second.getViewState(), state: { ...second.getViewState().state, mode: "preview" } });
    });
    await hand.until("CSS.highlights active in Reading view", () => {
      const hl = (CSS as any).highlights?.get("orbit-asked-passage");
      return !!(hl && hl.size > 0);
    });
    await hand.picture("3-reading-highlight");

    await hand.press("All chats", "All chats");
    await hand.until("editor marks cleared when chat leaves front", () => document.querySelectorAll(".orbit-note-mark.orbit-asked-passage").length === 0);
    await hand.until("Reading highlight cleared when chat leaves front", () => !(CSS as any).highlights?.has("orbit-asked-passage"));
  }],
]);
