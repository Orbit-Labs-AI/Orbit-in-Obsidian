import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const path = "Reading.md", url = "https://example.org/guide";
const link = '[Field guide](' + url + ' "card")';
const source = "# Reading\r\n\r\n" + link + "\r\n\r\n> [!note] A second copy\r\n> " + link + "\r\n";
const session = await openOrbitApp({ name: "card-change", deadlineMs: 110_000, seedFiles: { [path]: source } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params),
  process.env.ORBIT_GATE_OUT && join(process.env.ORBIT_GATE_OUT, "card-change-"));
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running);
const disk = () => readFile(join(session.vault, path), "utf8");

await walk(session, hand, "card.update", ready, [
  ["an agent widens only the second link and keeps the person's pending words", async () => {
    await hand.run(async path => {
      const { workspace, vault } = (window as any).app;
      await workspace.getLeaf(false).openFile(vault.getFileByPath(path), { state: { mode: "source", source: true } });
    }, path);
    const out = await hand.run(async (path, url) => {
      const app = (window as any).app, editor = app.workspace.activeLeaf.view.editor;
      editor.replaceRange("Typed here", { line: 6, ch: 0 });
      const { orbit } = app.plugins.plugins.orbit.running;
      const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool");
      return (await agent.call(orbit.named("card.update"), { path, url, line: 6, width: 440 })).out;
    }, path, url);
    assert.deepEqual(out, { changed: true, line: 6, card: true, width: 440 });
    assert.equal(await disk(), source.replace("> [Field guide]", "> [Field guide|440]") + "Typed here");
    await hand.picture("width");
  }],
  ["one undo restores that line without undoing the typing", async () => {
    const restored = await hand.run(() => {
      const editor = (window as any).app.workspace.activeLeaf.view.editor;
      editor.undo();
      return editor.getValue();
    });
    assert.equal(restored, source.replaceAll("\r\n", "\n") + "Typed here");
  }],
]);
