import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const path = "Paper.md", original = "Which paper?\n- Smooth\n- Rough\n\nKeep the signed copy.\n";
const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "decision-notes", deadlineMs: 80_000, seedFiles: { [path]: original } });
const hand = new Hand((name, input) => session.host.cdp!.send(name, input), shots && join(shots, "decision-notes-"));
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running);
await walk(session, hand, "decision-notes", ready, [["a selection becomes a decision and Undo restores the note byte for byte", async () => {
  await hand.run(async (path: string) => {
    const { workspace, vault } = (window as any).app;
    const leaf = workspace.getLeaf(false);
    await leaf.openFile(vault.getFileByPath(path), { state: { mode: "source", source: true } });
    leaf.view.editor.focus();
    leaf.view.editor.setSelection({ line: 1, ch: 0 }, { line: 2, ch: 7 });
  }, path);
  await hand.until("both options are selected", () => (window as any).app.workspace.activeLeaf.view.editor.getSelection() === "- Smooth\n- Rough");
  const result = await hand.run(async (path: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("decision.quick"), { path });
    return out;
  }, path);
  assert.equal(result.shown, "placed");
  const after = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getValue());
  assert.ok(after.includes("decision: Which paper?") && after.includes(result.decision) && !after.includes("- Smooth"));
  await hand.until("Undo is offered", () => [...document.querySelectorAll(".orbit-toast button")].some(node => /^(Undo|撤销)$/.test(node.textContent?.trim() ?? "")));
  await hand.picture("placed");
  await hand.reach("Undo", () => [...document.querySelectorAll(".orbit-toast button")].find(node => /^(Undo|撤销)$/.test(node.textContent?.trim() ?? "")));
  await hand.until("the exact original text is back", (text: string) => (window as any).app.workspace.activeLeaf.view.editor.getValue() === text, original);
  const stored = await hand.run(async (path: string) => {
    const app = (window as any).app;
    await app.workspace.activeLeaf.view.save();
    return app.vault.adapter.read(path);
  }, path);
  assert.equal(stored, original);
  await hand.until("the new decision is also gone", async (key: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("decision.list"), {});
    return !out.decisions.some((one: { key: string }) => one.key === key);
  }, result.decision);
  await hand.picture("restored");
}]]);
