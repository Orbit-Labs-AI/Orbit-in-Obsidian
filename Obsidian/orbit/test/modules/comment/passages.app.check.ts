// Comment passages in the real Obsidian: node test/modules/comment/passages.app.check.ts [default|recovery] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, sha256Of, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";
import { chooseStatus, pressCommentAction, pressThreadBack, useCommentDialog } from "./surfaces.ts";

const NOTE = "Notes/Harbour.md";
const BODY = "# Harbour Fees\n\nThe **fee** is 40 crowns for every boat.\n\nBoats leave before *noon* in winter.\n\n- [ ] Paint the mast\n- Count the ropes\n\nThe last paragraph stays as it is.\n";
const SOLO = /\b(?:member|colleague|sign in|log ?in)\b|成员|同事|登录/i;
export const appParts = ["default", "recovery"] as const;
const { part, shots } = appCheckArgs(appParts);
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const ADD = ["补充另一处原文", "Add another passage"], TAKE = ["就是这处", "It's this one", "It’s this one"], HERE = ["加进这段讨论", "Add it to this thread"], AGAIN = ["重新选择原文", "Choose the passage again"];

interface Seen { readonly open: boolean; readonly text: string; readonly passages: readonly { readonly text: string; readonly note: string; readonly lost: boolean }[]; readonly entries: number; readonly ready: boolean; readonly sideways: number }

const seen = (session: OrbitAppSession): Promise<Seen> => session.host.eval(() => {
  const box = document.querySelector<HTMLElement>('[role="dialog"]');
  return {
    open: Boolean(box), text: box?.innerText ?? "", entries: box?.querySelectorAll("[data-entry]").length ?? 0,
    passages: [...box?.querySelectorAll<HTMLElement>(".orbit-thread-passage") ?? []].map(one => ({ text: one.querySelector<HTMLElement>(".orbit-thread-passage-text")!.innerText, note: one.querySelector<HTMLElement>(".orbit-state-mark, .orbit-thread-passage-says")?.innerText.trim() ?? "", lost: one.dataset["lost"] !== undefined })),
    ready: Boolean(box?.querySelector(".orbit-composer")?.contains(document.activeElement)), sideways: [...box?.querySelectorAll<HTMLElement>("*") ?? []].filter(one => one.getBoundingClientRect().right > innerWidth + 1).length,
  };
});
async function until(session: OrbitAppSession, label: string, holds: (now: Seen) => boolean): Promise<Seen> {
  let now = await seen(session);
  for (const end = Date.now() + 8_000; !holds(now) && Date.now() < end; now = await seen(session)) await sleep(50);
  assert.ok(holds(now), `${label}: ${JSON.stringify(now)}`);
  return now;
}
async function press(session: OrbitAppSession, labels: readonly string[], which = 0, selector = ".orbit button, .orbit [role=link], button.orbit"): Promise<void> {
  const find = (): Promise<{ readonly x: number; readonly y: number } | null> => session.host.eval((wanted: readonly string[], nth: number, selector: string) => {
    const found = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length && [one.innerText.trim(), one.textContent!.trim(), one.getAttribute("aria-label")].some(name => name !== null && wanted.includes(name)))[nth];
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const { left, top, width, height } = found.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  }, labels, which, selector);
  let at = await find(), rests = false;
  for (const end = Date.now() + 5_000; !rests && Date.now() < end;) {
    await sleep(60);
    const next = await find();
    rests = Boolean(next && at) && next!.x === at!.x && next!.y === at!.y;
    at = next;
  }
  assert.ok(at, `no button ${labels.join(" / ")}: ${(await seen(session)).text}`);
  for (const type of ["mousePressed", "mouseReleased"]) await session.host.cdp!.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
}
async function key(session: OrbitAppSession, name: "Enter" | "Escape", modifiers = 0): Promise<void> {
  const code = name === "Enter" ? 13 : 27;
  for (const type of ["keyDown", "keyUp"]) await session.host.cdp!.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers });
}
const send = (session: OrbitAppSession) => key(session, "Enter", process.platform === "darwin" ? 4 : 2);
const command = (session: OrbitAppSession) => session.host.eval(() => { (globalThis as any).app.commands.executeCommandById("orbit:comment.open-new"); });
const selectWords = (session: OrbitAppSession, words: readonly string[]) => session.host.eval((all: readonly string[]) => {
  const { editor } = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view, text = editor.getValue() as string;
  editor.setSelections(all.map(one => { const from = text.indexOf(one); if (from < 0) throw new Error("not in the note: " + one); return { anchor: editor.offsetToPos(from), head: editor.offsetToPos(from + one.length) }; }));
}, words);
const mode = (session: OrbitAppSession, now: "preview" | "source") => session.host.eval(async (wanted: string) => {
  const { app } = globalThis as any, leaf = app.workspace.getLeavesOfType("markdown")[0], state = leaf.getViewState();
  await leaf.setViewState({ ...state, state: { ...state.state, mode: wanted } }, { focus: true });
  await new Promise(done => setTimeout(done, 400));
}, now);
/** Selects as a mouse does: from the first of these words as they are drawn to the end of the last. */
const drag = (session: OrbitAppSession, first: string, last: string) => session.host.eval(async (from: string, to: string) => {
  const root = (globalThis as any).app.workspace.activeLeaf.view.previewMode.containerEl as HTMLElement;
  for (const end = Date.now() + 3_000; Date.now() < end && (!root.textContent?.includes(from) || !root.textContent.includes(to)); ) await new Promise(done => setTimeout(done, 50));
  const walker = document.createTreeWalker(root, 4), range = document.createRange();
  let begun = false;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!begun && node.data.includes(from)) { range.setStart(node, node.data.indexOf(from)); begun = true; }
    if (begun && node.data.includes(to)) { range.setEnd(node, node.data.indexOf(to) + to.length); break; }
  }
  if (range.collapsed) throw new Error("not drawn: " + from + " … " + to);
  const selection = getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}, first, last);
async function picture(session: OrbitAppSession, name: string): Promise<void> {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  const { cdp } = session.host;
  const draft = name === "1-writing";
  await cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  const sizes = [[1100, 800], [360, 800], ...draft ? [[390, 844], [620, 800], [820, 1180], [1180, 820]] : []] as const;
  for (const [width, height] of sizes) for (const look of ["light", "dark"]) {
    const touch = width === 390 || width === 820 || width === 1180;
    await cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await session.host.eval((dark: boolean) => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); }, look === "dark");
    await sleep(250);
    if (draft) {
      const reachable = await session.host.eval((labels: readonly string[]) => {
        const add = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(el => labels.includes(el.innerText.trim()));
        if (!add) return false;
        const r = add.getBoundingClientRect();
        return add.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }, ADD);
      assert.ok(reachable, `Add another passage must be reachable at ${width} px`);
    }
    if (draft || width === 360) await until(session, `${name}: nothing stands outside of ${width} px`, now => !now.sideways);
    const { data } = await cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
    await writeFile(join(shots, `${name}-${width}-${look}.png`), Buffer.from(data, "base64"));
  }
  await session.host.eval(() => { document.body.classList.replace("theme-dark", "theme-light"); });
  await cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await cdp!.send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);
}
const openNote = async (session: OrbitAppSession) => {
  await useCommentDialog(session);
  await session.host.eval(async (path: string) => { await (globalThis as any).app.workspace.openLinkText(path, "", false); }, NOTE);
  for (const end = Date.now() + 10_000; Date.now() < end; await sleep(100)) if (await session.host.eval(() => Boolean((globalThis as any).app.commands.commands["orbit:comment.open-new"]))) return;
  throw new Error("the command is not offered");
};

async function run(): Promise<void> {
  const session = await openOrbitApp({ name: "comment-passages", deadlineMs: 170_000, seedFiles: { [NOTE]: BODY } });
  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    await openNote(session);

    await selectWords(session, ["**fee** is 40", "Paint the mast"]);
    await command(session);
    const box = await until(session, "two cursors open one box on two passages", now => now.passages.length === 2 && now.ready);
    assert.deepEqual(box.passages.map(({ text }) => text), ["fee is 40", "Paint the mast"]);
    assert.equal(SOLO.test(box.text), false, box.text);
    await picture(session, "1-writing");
    await session.host.type("These two belong together");
    await send(session);
    await until(session, "the first comment", now => now.entries === 1);
    const atRest = await session.host.eval(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const visible = (scope: string) => [...dialog.querySelectorAll<HTMLElement>(scope + " button")].filter(el =>
        el.getClientRects().length && getComputedStyle(el).visibility === "visible");
      const actions = visible(".orbit-thread-foot");
      const row = visible(".orbit-thread-foot .orbit-action-row").map(el => el.getBoundingClientRect());
      return {
        actions: actions.map(el => el.getAttribute("aria-label") ?? el.textContent?.trim()),
        oneRow: row.length > 0 && Math.max(...row.map(r => r.top)) < Math.min(...row.map(r => r.bottom)),
        back: !visible(".orbit-thread-head").some(el => ["全部讨论", "All threads"].includes(el.textContent!.trim())) && visible(".orbit-thread-foot-extra").some(el => ["更多", "More"].includes(el.textContent!.trim())),
      };
    });
    assert.ok(atRest.actions.length <= 4, "at most four discussion actions including Send: " + JSON.stringify(atRest.actions));
    assert.ok(atRest.oneRow, "the discussion actions stand in one row");
    assert.ok(atRest.back, "the way back is in the foot menu, not the thread header");
    await picture(session, "2-rest");
    await press(session, ["2 passages", "2 处原文"]);
    const thread = await until(session, "the thread shows both passages", now => now.entries === 1 && now.passages.length === 2 && now.passages.every(({ note }) => !note));
    assert.equal(thread.sideways, 0);
    await picture(session, "2-thread");
    assert.equal((await session.readVaultFile(NOTE)).sha256, sha256Of(Buffer.from(BODY)), "the note is as it was");

    await pressCommentAction(session, ADD);
    await until(session, "the box steps aside", now => !now.open);
    await selectWords(session, ["before *noon*"]);
    await picture(session, "3-select-another");
    await press(session, TAKE);
    await until(session, "the box asks what the new words are for", now => now.text.includes("before noon") && now.passages.length === 2);
    await picture(session, "4-offered");
    await press(session, HERE);
    await until(session, "the thread has three passages", now => now.passages.length === 3 && now.passages[2]!.text === "before noon");
    await press(session, ["Close", "关闭"]);
    await until(session, "closed", now => !now.open);

    await session.host.eval(async () => {
      const { view } = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0], { editor } = view, text = editor.getValue() as string;
      const change = (old: string, now: string) => {
        const from = editor.getValue().indexOf(old);
        if (from < 0) throw new Error("not in the note: " + old);
        editor.cm.dispatch({ changes: { from, to: from + old.length, insert: now }, userEvent: now ? "input.type" : "delete.selection" });
      };
      if (!text.includes("for every boat")) throw new Error("other text");
      change("# Harbour Fees\n", "# Harbour Fees\n\nA new first paragraph.\n");
      change("for every boat", "for each boat");
      change("Boats leave before *noon* in winter.\n\n", "");
      await view.save();
    });
    await command(session);
    await until(session, "the note lists its thread", now => now.text.includes("These two belong together"));
    await press(session, ["These two belong together"], 0, '.orbit-list-line[data-kind="row"] .orbit-list-words');
    const later = await until(session, "each passage tells for itself what became of it", now => now.passages.length === 3 && now.passages[2]!.lost && now.passages[0]!.note !== "");
    assert.equal(later.passages[0]!.lost, false, JSON.stringify(later.passages));
    assert.equal(later.passages[1]!.note, "", "the untouched one says nothing");
    await picture(session, "5-changed-and-lost");

    await press(session, AGAIN, 0, ".orbit-thread-passage[data-lost] button");
    await until(session, "the box steps aside again", now => !now.open);
    await selectWords(session, ["last paragraph"]);
    await command(session);
    await until(session, "the shortcut brings the choice back", now => now.text.includes("last paragraph") && now.passages.length === 3);
    await press(session, TAKE);
    await until(session, "only this passage points elsewhere", now => now.passages[2]?.text === "last paragraph" && !now.passages[2].lost && now.passages[1]!.text === "Paint the mast");
    await press(session, ["last paragraph"]);
    await until(session, "a press on the passage goes to it", now => !now.open);
    assert.equal(await session.host.eval(() => (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view.editor.getSelection()), "last paragraph");

    await command(session);
    await until(session, "the selected words have a box of their own", now => now.passages.length === 1 && now.ready);
    await press(session, ADD);
    await until(session, "the box steps aside a third time", now => !now.open);
    await press(session, ["Close", "关闭"]);
    await selectWords(session, ["Count the ropes"]);
    await command(session);
    await until(session, "who closed the hint begins a new comment", now => now.passages.length === 1 && now.passages[0]!.text === "Count the ropes");
    await key(session, "Escape");
    await until(session, "closed", now => !now.open);

    await mode(session, "preview");
    await drag(session, "is 40", "each");
    await command(session);
    const read = await until(session, "words of the reading view are the words of the note", now => now.passages.length === 1 && now.ready);
    assert.equal(read.passages[0]!.text, "is 40 crowns for each");
    await key(session, "Escape");
    await until(session, "closed", now => !now.open);
    await drag(session, "mast", "Count");
    await command(session);
    const list = await until(session, "across two items of a list", now => now.passages.length === 1 && now.passages[0]!.text.includes("mast"));
    assert.equal(list.passages[0]!.text.replace(/\s+/g, " "), "mast Count");
    await until(session, "ready to write", now => now.ready);
    await session.host.type("Half a thought");
    await sleep(700);
    await key(session, "Escape");
    await until(session, "closed with a draft", now => !now.open);
    await picture(session, "6-reading-view");

    await session.host.eval(() => { localStorage.setItem("language", "zh"); });
    await sleep(300);
    await session.quit();
    await session.launch({ enableOrbit: true });
    await openNote(session);
    await session.host.eval(() => { getSelection()!.removeAllRanges(); });
    await command(session);
    await until(session, "the open thread and an unsent draft survive restart", now => now.text.includes("These two belong together") && /还没有发出 1|Not sent yet 1/.test(now.text));
    await chooseStatus(session, ".orbit-dialog", ["还没有发出 1", "Not sent yet 1"]);
    await until(session, "the draft is listed separately", now => now.text.includes("Half a thought") && !now.text.includes("These two belong together"));
    await picture(session, "7-after-restart");
    await press(session, ["Half a thought"]);
    await until(session, "the draft stands with its passage", now => now.passages.length === 1 && now.text.includes("Half a thought"));
    await send(session);
    const gone = await until(session, "and goes out", now => now.entries === 1 && now.passages.length === 1 && now.passages[0]!.note === "");
    assert.equal(SOLO.test(gone.text), false, gone.text);
    await pressThreadBack(session);
    await press(session, ["These two belong together"], 0, '.orbit-list-line[data-kind="row"] .orbit-list-words');
    await until(session, "the first thread as it was before the restart", now => now.passages.map(({ text }) => text).join() === "fee is 40,Paint the mast,last paragraph");
    await picture(session, "8-thread-after-restart");
  } catch (error) {
    await picture(session, "failed").catch(() => {});
    throw error;
  } finally {
    await session.close();
  }
}
async function recovery(): Promise<void> {
  const body = "# Harbour\n\nThe fee is 40 crowns.\n\nEnergy: $E = mc^2$ today.\n\n$$\na^2+b^2=c^2\n$$\n";
  const session = await openOrbitApp({ name: "comment-recovery", deadlineMs: 160_000, seedFiles: { [NOTE]: body } });
  const close = async () => { await key(session, "Escape"); await until(session, "closed", now => !now.open); };
  const failures: string[] = [];
  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    await openNote(session);
    await selectWords(session, ["The fee"]);
    await command(session);
    await until(session, "empty passage draft", now => now.ready && now.passages.length === 1);
    const selections = () => session.host.eval(() => {
      const app = (globalThis as any).app;
      const { orbit } = app.plugins.plugins.orbit.running;
      return app.loadLocalStorage(`orbit-ui:comment.selections:${orbit.me.me}`)?.length ?? 0;
    });
    assert.equal(await selections(), 1, "the window keeps the passage on this device");
    await close();
    for (const end = Date.now() + 3_000; Date.now() < end && await selections(); ) await sleep(50);
    assert.equal(await selections(), 0, "closing without writing leaves no row");
    await mode(session, "preview");
    for (const display of [false, true]) {
      await session.host.eval(async (block: boolean) => {
        const root = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view.previewMode.containerEl as HTMLElement;
        const selector = block ? "mjx-container[display=true]" : "mjx-container:not([display=true])";
        for (const end = Date.now() + 5_000; !root.querySelector(selector) && Date.now() < end;) await new Promise(done => setTimeout(done, 50));
        const range = document.createRange();
        range.selectNodeContents(root.querySelector(selector)!);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
      }, display);
      await command(session);
      const box = await until(session, "formula", now => now.open && !!now.text);
      if (!/isn’t certain|不能确定/.test(box.text)) failures.push((display ? "display" : "inline") + " formula: " + box.text);
      await picture(session, display ? "display" : "inline");
      await close();
    }
    await session.host.eval(async () => {
      const { workspace } = (globalThis as any).app, original = workspace.getLeavesOfType("markdown")[0];
      const next = workspace.getLeaf("split");
      await next.openFile(original.view.file, { active: true, state: { mode: "preview" } });
      await next.loadIfDeferred();
      if (next.view.file !== original.view.file || next.view.getMode() !== "preview") throw new Error("split did not open the same note in Reading view");
      workspace.setActiveLeaf(original, { focus: true });
    });
    await drag(session, "The fee", "crowns");
    await session.host.eval(async () => {
      const { workspace } = (globalThis as any).app, first = workspace.activeLeaf;
      const second = workspace.getLeavesOfType("markdown").find((one: any) => one !== first && one.view.file === first.view.file);
      if (!first.view.contentEl.contains(getSelection()!.anchorNode)) throw new Error("selection is not in the first pane");
      if (!second) throw new Error("no second pane on the same file");
      workspace.setActiveLeaf(second, { focus: true });
      getSelection()!.removeAllRanges();
      await new Promise(done => requestAnimationFrame(done));
      if (workspace.activeLeaf !== second || second.view.getMode() !== "preview") throw new Error("second Reading pane is not active");
    });
    await command(session);
    const split = await until(session, "second pane", now => now.ready);
    assert.equal(split.passages.length, 0, "the other pane has no selection");
    await close();
    await session.host.eval(() => {
      const { workspace } = (globalThis as any).app;
      workspace.activeLeaf.detach();
      workspace.setActiveLeaf(workspace.getLeavesOfType("markdown")[0], { focus: true });
    });
    await mode(session, "source");
    await selectWords(session, ["40 crowns"]);
    await command(session);
    await until(session, "a passage in a note that will become private", now => now.ready && now.passages.length === 1);
    await session.host.type("Before the team");
    await send(session);
    await until(session, "sent", now => now.entries === 1 && now.passages[0]?.text === "40 crowns");
    await session.host.eval(async () => {
      const { view } = (globalThis as any).app.workspace.activeLeaf, { editor } = view;
      editor.replaceRange("New ", { line: 0, ch: 2 });
      await view.save();
      editor.replaceRange("Updated: ", { line: 0, ch: 2 });
      editor.setCursor({ line: 0, ch: 0 });
    });
    await sleep(400);
    const clickable = await session.host.eval(() => Boolean(document.querySelector('[role="dialog"] button.orbit-thread-passage-btn')));
    if (clickable) {
      await press(session, ["40 crowns"]);
      await until(session, "a stale jump only opens the note", now => !now.open);
      const words = await session.host.eval(() => (globalThis as any).app.workspace.activeLeaf.view.editor.getSelection());
      assert.ok(!words || words === "40 crowns", "a position from before autosave must not select: " + words);
    } else await close();

    await session.host.eval(async () => {
      const { orbit } = (globalThis as any).app.plugins.plugins.orbit.running;
      const parts = ["comment", orbit.me.me, "new", "selection:lost123456"];
      await orbit.me.call(orbit.named("editor.set-draft"), { draft: JSON.stringify(parts), parts, module: "comment", preview: "Unsent words", text: "Unsent words", sending: "unsent1" });
      const { editor } = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view;
      editor.setCursor({ line: 0, ch: 0 });
    });
    await command(session);
    await until(session, "note with threads", now => now.text.includes("Before the team"));
    await chooseStatus(session, ".orbit-dialog", ["Not sent yet 1", "还没有发出 1"]);
    await until(session, "the draft without a selection is listed", now => now.text.includes("Unsent words"));
    await press(session, ["Unsent words"]);
    await until(session, "draft without a selection is editable", now => now.ready && now.text.includes("Unsent words"));
    await session.host.type(" edited");
    await picture(session, "lost");
    await press(session, AGAIN);
    await until(session, "choose again", now => !now.open);
    await selectWords(session, ["The fee"]);
    await press(session, TAKE);
    await until(session, "same draft, new selection", now => now.ready && now.text.includes("Unsent words edited") && now.passages[0]?.text === "The fee");
    await send(session);
    await until(session, "edited draft sent on the new passage", now => now.entries === 1 && now.passages[0]?.text === "The fee");
    await close();
    await session.host.eval(() => { localStorage.setItem("language", "zh"); });
    await session.quit();
    await mkdir(join(session.vault, "Collaboration", "team"), { recursive: true });
    await session.launch({ enableOrbit: true });
    await openNote(session);
    assert.equal(await session.host.eval(() => (globalThis as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind), "team");
    await session.host.eval(async () => {
      const { orbit } = (globalThis as any).app.plugins.plugins.orbit.running;
      const team = await orbit.me.call(orbit.named("guard.team-status"), {});
      if (team.out?.verified !== true) await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
      await orbit.still();
    });
    for (const end = Date.now() + 8_000; Date.now() < end && await session.host.eval(() => (globalThis as any).app.plugins.plugins.orbit.running.orbit.me.role() !== "maintainer"); ) await sleep(50);
    assert.equal(await session.host.eval(() => (globalThis as any).app.plugins.plugins.orbit.running.orbit.me.role()), "maintainer");
    await session.host.eval(async (folder: string) => {
      const { orbit } = (globalThis as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.update"), { for: "team", set: { "guard.private-folder": folder } }, { press: orbit.press() });
      await orbit.still();
    }, NOTE.split("/")[0]!);
    await command(session);
    await until(session, "private note still lists old threads", now => now.text.includes("Before the team"));
    await press(session, ["Before the team"], 0, '.orbit-list-line[data-kind="row"] .orbit-list-words');
    await until(session, "old thread", now => now.entries === 1 && now.passages.length === 1);
    await picture(session, "private");
    const privatePage = await seen(session);
    if (!/仍在共享记录里.*只保存在这台设备上|still shared.*stay on this device/s.test(privatePage.text) || await session.host.eval((labels: readonly string[]) => [...document.querySelectorAll('[role="dialog"] button')].some(b => labels.includes(b.getAttribute("aria-label") ?? "") || labels.includes(b.textContent!.trim())), [...AGAIN, ...ADD])) failures.push("private thread still offers changes or gives no reason: " + privatePage.text);
    assert.deepEqual(failures, []);
  } catch (error) {
    console.error(await seen(session));
    throw error;
  } finally {
    await session.close();
  }
}
if (part === "recovery") await recovery();
else await run();
console.log("comment passages: ok");
