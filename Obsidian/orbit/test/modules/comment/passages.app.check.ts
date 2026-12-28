import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, sha256Of, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const NOTE = "Notes/Harbour.md";
const BODY = "# Harbour Fees\n\nThe **fee** is 40 crowns for every boat.\n\nBoats leave before *noon* in winter.\n\n- [ ] Paint the mast\n- Count the ropes\n\nThe last paragraph stays as it is.\n";
const SOLO = /\b(?:member|colleague|sign in|log ?in)\b|成员|同事|登录/i;
const shots = process.env["ORBIT_SHOTS"];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const ADD = ["补充另一处原文", "Add another passage"], TAKE = ["就是这处", "It's this one", "It’s this one"], HERE = ["加进这段讨论", "Add it to this thread"], AGAIN = ["重新选择原文", "Choose the passage again"];

interface Seen { readonly open: boolean; readonly text: string; readonly passages: readonly { readonly text: string; readonly note: string; readonly lost: boolean }[]; readonly entries: number; readonly ready: boolean; readonly sideways: number }

const seen = (session: OrbitAppSession): Promise<Seen> => session.host.eval(() => {
  const box = document.querySelector<HTMLElement>('[role="dialog"]');
  return {
    open: Boolean(box), text: box?.innerText ?? "", entries: box?.querySelectorAll("[data-entry]").length ?? 0,
    passages: [...box?.querySelectorAll<HTMLElement>(".orbit-thread-passage") ?? []].map(one => ({ text: one.querySelector<HTMLElement>(".orbit-thread-passage-text")!.innerText, note: one.querySelector<HTMLElement>(".orbit-state-mark, .orbit-thread-passage-says")?.innerText.trim() ?? "", lost: one.dataset["lost"] !== undefined })),
    ready: Boolean(document.activeElement?.closest(".orbit-composer")), sideways: [...box?.querySelectorAll<HTMLElement>("*") ?? []].filter(one => one.getBoundingClientRect().right > innerWidth + 1).length,
  };
});
async function until(session: OrbitAppSession, label: string, holds: (now: Seen) => boolean): Promise<Seen> {
  let now = await seen(session);
  for (const end = Date.now() + 8_000; !holds(now) && Date.now() < end; now = await seen(session)) await sleep(50);
  assert.ok(holds(now), `${label}: ${JSON.stringify(now)}`);
  return now;
}
async function press(session: OrbitAppSession, labels: readonly string[], which = 0): Promise<void> {
  let at: { readonly x: number; readonly y: number } | null = null;
  for (const end = Date.now() + 5_000; !at && Date.now() < end; await sleep(50)) at = await session.host.eval((wanted: readonly string[], nth: number) => {
    const found = [...document.querySelectorAll<HTMLElement>(".orbit button, .orbit [role=link], button.orbit")].filter(one => one.getClientRects().length && [one.innerText.trim(), one.textContent!.trim(), one.getAttribute("aria-label")].some(name => name !== null && wanted.includes(name)))[nth];
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const { left, top, width, height } = found.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  }, labels, which);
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
const drag = (session: OrbitAppSession, first: string, last: string) => session.host.eval((from: string, to: string) => {
  const root = (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view.previewMode.containerEl as HTMLElement, walker = document.createTreeWalker(root, 4), range = document.createRange();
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
  for (const width of [1100, 360]) for (const look of ["light", "dark"]) {
    await cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await session.host.eval((dark: boolean) => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); }, look === "dark");
    await sleep(250);
    if (width === 360) assert.equal((await seen(session)).sideways, 0, `${name}: nothing stands outside of 360 px`);
    const { data } = await cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
    await writeFile(join(shots, `${name}-${width}-${look}.png`), Buffer.from(data, "base64"));
  }
  await session.host.eval(() => { document.body.classList.replace("theme-dark", "theme-light"); });
  await cdp!.send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);
}
const openNote = async (session: OrbitAppSession) => {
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
    const thread = await until(session, "the thread shows both passages", now => now.entries === 1 && now.passages.length === 2 && now.passages.every(({ note }) => !note));
    assert.equal(thread.sideways, 0);
    await picture(session, "2-thread");
    assert.equal((await session.readVaultFile(NOTE)).sha256, sha256Of(Buffer.from(BODY)), "the note is as it was");

    await press(session, ADD);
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
      const change = (old: string, now: string) => { const at = editor.getValue().indexOf(old); editor.replaceRange(now, editor.offsetToPos(at), editor.offsetToPos(at + old.length)); };
      if (!text.includes("for every boat")) throw new Error("other text");
      change("# Harbour Fees\n", "# Harbour Fees\n\nA new first paragraph.\n");
      change("for every boat", "for each boat");
      change("Boats leave before *noon* in winter.\n\n", "");
      await view.save();
    });
    await sleep(500);
    await command(session);
    await until(session, "the note lists its thread", now => now.text.includes("These two belong together"));
    await press(session, ["These two belong together"]);
    const later = await until(session, "each passage tells for itself what became of it", now => now.passages.length === 3 && now.passages[2]!.lost && now.passages[0]!.note !== "");
    assert.equal(later.passages[0]!.lost, false, JSON.stringify(later.passages));
    assert.equal(later.passages[1]!.note, "", "the untouched one says nothing");
    await picture(session, "5-changed-and-lost");

    await press(session, AGAIN, 2);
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
    await until(session, "what was begun is still listed", now => now.text.includes("Half a thought") && now.text.includes("These two belong together"));
    await picture(session, "7-after-restart");
    await press(session, ["Half a thought"]);
    await until(session, "the draft stands with its passage", now => now.passages.length === 1 && now.text.includes("Half a thought"));
    await send(session);
    const gone = await until(session, "and goes out", now => now.entries === 1 && now.passages.length === 1 && now.passages[0]!.note === "");
    assert.equal(SOLO.test(gone.text), false, gone.text);
    await press(session, ["回到这篇笔记的全部讨论", "All threads on this note"]);
    await press(session, ["These two belong together"]);
    await until(session, "the first thread as it was before the restart", now => now.passages.map(({ text }) => text).join() === "fee is 40,Paint the mast,last paragraph");
    await picture(session, "8-thread-after-restart");
  } catch (error) {
    await picture(session, "failed").catch(() => {});
    throw error;
  } finally {
    await session.close();
  }
}
await run();
console.log("comment passages: ok");
