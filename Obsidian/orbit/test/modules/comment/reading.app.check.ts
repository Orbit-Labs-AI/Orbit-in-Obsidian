import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const FENCE = "\u0060\u0060\u0060", NOTE = "Notes/Harbour.md", RENAMED = "Notes/Quay.md";
const BODY = [
  "# Harbour fees", "The **fee** is 40 crowns for every boat, as [[Tide]] says.", "- [ ] Paint the mast\n- Count the ropes\n- Close the gate", "| Boat | Fee |\n| --- | --- |\n| Anna | 40 |\n| Bera | 45 |",
  "The square $a^2$ of the *sail* counts.", "> [!note]\n> Every rope is counted twice.", FENCE + "js\nconst boats = 7\n" + FENCE, "船只**按月**结算费用。", "The last paragraph stays as it is.",
].join("\n\n") + "\n";
const session = await openOrbitApp({ name: "comment-reading", deadlineMs: 170_000, seedFiles: { [NOTE]: BODY, "Notes/Tide.md": "# Tide\n" } });
const pictures = process.env["ORBIT_GATE_OUT"];
let hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures && join(pictures, "comment-reading-"));

const open = (path: string) => hand.run(async (path: string) => {
  const { app } = window as any, leaf = app.workspace.getLeaf(false);
  await leaf.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: "preview" } });
  app.workspace.setActiveLeaf(leaf, { focus: true });
}, path);
const comment = (words: string) => hand.run(async (path: string, words: string) => {
  const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running, { me } = orbit, text = await app.vault.read(app.vault.getAbstractFileByPath(path)), from = text.indexOf(words);
  const point = orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors"), engine: any = await new Promise(resolve => { me.items(point, (items: any[]) => { if (items[0]?.code) resolve(items[0].code); }); });
  const { file } = (await me.call(orbit.named("document.ensure-key"), { path })).out, { version: since } = engine.see(file, text);
  await me.call(orbit.named("comment.create"), { on: { passages: [{ at: file, since, span: { from, to: from + words.length } }] }, text: "On " + words.slice(0, 20) });
}, NOTE, words);
const seen = () => hand.run(() => {
  const found = new Map<string, string>();
  for (const one of document.querySelectorAll<HTMLElement>('.markdown-preview-view [data-orbit-mark-owner="comment.marks"]')) found.set(one.dataset["orbitMarkId"]!, (found.get(one.dataset["orbitMarkId"]!) ?? (one.matches(".orbit-note-mark") ? "" : one.tagName + " ")) + one.textContent);
  return [...found.values()].map(text => text.trim());
});
async function until(label: string, wanted: readonly string[]) {
  let now = await seen();
  for (const end = Date.now() + 6000; JSON.stringify(now) !== JSON.stringify(wanted) && Date.now() < end; now = await seen()) await new Promise(done => setTimeout(done, 40));
  assert.deepEqual(now, wanted, label);
}
/** On the first letters, because beside them, where an item goes on empty to the edge, nothing is pressed. */
const press = async (words: string) => {
  const { x, y } = await hand.run((words: string) => {
    const one = [...document.querySelectorAll('.markdown-preview-view [data-orbit-mark-owner="comment.marks"]')].find(one => one.textContent!.includes(words))!, range = document.createRange(), walker = document.createTreeWalker(one, 4);
    let text = walker.nextNode()!;
    while (!text.textContent!.trim()) text = walker.nextNode()!;
    range.selectNodeContents(text);
    const { left, top, height } = range.getClientRects()[0]!;
    return { x: left + 6, y: top + height / 2 };
  }, words);
  await hand.click(x, y);
};
const ALL = ["fee is 40", "as Tide says", "LI Count the ropes", "TD Bera", "square 𝑎2 of", "rope is counted", "boats = 7", "按月结算", "P The last paragraph stays as it is."];

await walk(session, hand, "comments in Reading view", async () => { await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false }); }, [
  ["words, an item, a cell, a formula and code are marked as soon as somebody comments on them, in light and dark", async () => {
    await open(NOTE);
    await hand.until("comments can be made", () => !!(window as any).app.commands.commands["orbit:comment.open-new"]);
    for (const words of ["fee** is 40", "as [[Tide]] says", "- Count the ropes", "Bera", "square $a^2$ of", "rope is counted", "boats = 7", "按月**结算", "The last paragraph stays as it is."]) await comment(words);
    await until("marked", ALL);
    for (const look of ["light", "dark"]) {
      await hand.run((look: string) => { document.body.classList.remove("theme-light", "theme-dark"); document.body.classList.add("theme-" + look); }, look);
      await new Promise(done => setTimeout(done, 250));
      await hand.picture(look);
    }
  }],
  ["a press on the words opens their thread, one on a link in them only the link", async () => {
    for (const words of ["Bera", "Count the ropes", "is 40"]) {
      await press(words);
      await hand.until(words + " opens its thread", (words: string) => document.querySelector<HTMLElement>("[role=dialog]")?.innerText.includes(words), words);
      await hand.key("Escape", "Escape", 27);
      await hand.until("closed", () => !document.querySelector("[role=dialog]"));
    }
    await press("Tide");
    await hand.until("the link opens", () => (window as any).app.workspace.getActiveFile().path === "Notes/Tide.md");
    assert.equal(await hand.run(() => document.querySelector("[role=dialog]")), null);
    await open(NOTE);
    await until("back in the note", ALL);
  }],
  ["the marks stay when the note is renamed and changed from elsewhere, and are there after a restart", async () => {
    await hand.run(async (from: string, to: string) => { const { app } = window as any; await app.fileManager.renameFile(app.vault.getAbstractFileByPath(from), to); }, NOTE, RENAMED);
    await until("after the note has another name", ALL);
    await hand.run(async (path: string) => { const { app } = window as any, file = app.vault.getAbstractFileByPath(path); await app.vault.modify(file, (await app.vault.read(file)).replace("# Harbour fees\n", "# Harbour fees\n\nA paragraph from another device.\n")); }, RENAMED);
    await hand.until("the change is drawn", () => document.querySelector<HTMLElement>(".markdown-preview-view")!.innerText.includes("another device"));
    await until("after a change from elsewhere", ALL);
    await new Promise(done => setTimeout(done, 2500));
    await session.quit();
    await session.launch({ enableOrbit: true });
    await until("after a restart with the note open", ALL);
  }],
]);
