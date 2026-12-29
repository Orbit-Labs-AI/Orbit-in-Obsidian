import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const picked = "Plan.md", pasted = "Review.md";
const title = "Check the tide table", changed = "Check the winter tide table";
const before = "Before  after. ^bank\n", review = "See  for details.\n";
const session = await openOrbitApp({ name: "embed", deadlineMs: 100_000, seedFiles: { [picked]: before, [pasted]: review } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), process.env.ORBIT_GATE_OUT && join(process.env.ORBIT_GATE_OUT, "embed-"));
const ready = () => hand.until("the item picker command is ready", () => Boolean((window as any).app.commands.commands["orbit:embed.open-picker"]));
const call = (id: string, input: object) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);
const open = (path: string, ch: number) => hand.run(async (path, ch) => {
  const { workspace, vault } = (window as any).app, leaf = workspace.getLeaf(false);
  await leaf.openFile(vault.getFileByPath(path), { state: { mode: "source", source: false } });
  leaf.view.editor.setCursor({ line: 0, ch });
  leaf.view.editor.focus();
}, path, ch);
const saved = async (path: string, expected: string) => {
  await hand.until("link in the editor and in " + path, async (path, text) => {
    const { workspace, vault } = (window as any).app, { view } = workspace.activeLeaf;
    return view.file?.path === path && view.editor.getValue() === text && await vault.adapter.read(path) === text;
  }, path, expected);
  assert.equal(await readFile(join(session.vault, path), "utf8"), expected);
};
let task: string, address: string;
const linked = (line: string, label: string) => line.replace("  ", " [" + label + "](" + address + ") ");

await walk(session, hand, "embed", ready, [
  ["choosing a task in the picker writes a link at the cursor and preserves the block ID", async () => {
    [task] = (await call("task.create", { title })).tasks;
    address = "obsidian://orbit?task=" + encodeURIComponent(task.slice("task:".length));
    await open(picked, "Before ".length);
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:embed.open-picker"));
    const option = (title: string) => [...document.querySelectorAll('[role="option"]')].find(el => el.textContent?.includes(title));
    await hand.until("task offered in the picker", option, title);
    await hand.picture("picker");
    await hand.reach("choose the task", option, title);
    await saved(picked, linked(before, title));
    assert.equal(await readFile(join(session.vault, pasted), "utf8"), review);
  }],
  ["pasting the address and choosing Item link keeps the words on either side", async () => {
    await open(pasted, "See ".length);
    await hand.run(address => {
      const cm = (window as any).app.workspace.activeLeaf.view.editor.cm;
      const data = new DataTransfer();
      data.setData("text/plain", address);
      cm.contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, address);
    const offer = () => document.querySelector('button[data-offer="embed.paste.link"]');
    await hand.until("the paste strip offers an item link", offer);
    await hand.picture("paste");
    await hand.reach("choose Item link", offer);
    await saved(pasted, linked(review, title));
  }],
  ["updating titles after a rename changes only the selected note and keeps the task address", async () => {
    await call("task.update", { tasks: [task], set: { title: changed } });
    assert.equal((await call("embed.update-titles", { file: pasted })).changed, 1);
    await saved(pasted, linked(review, changed));
    assert.equal(await readFile(join(session.vault, picked), "utf8"), linked(before, title));
    await hand.picture("renamed");
  }],
]);
