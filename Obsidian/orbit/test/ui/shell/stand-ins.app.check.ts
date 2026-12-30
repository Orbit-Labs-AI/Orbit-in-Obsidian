import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const link = '[Library](https://example.org/books "card")';
const session = await openOrbitApp({ name: "reading-stand-ins", deadlineMs: 110_000, seedFiles: {
  "Read.md": "# Reading\n\n" + link + "\n\n> [!note] Reference\n> " + link,
  "Embed.md": "![[Read]]",
  "Text.canvas": JSON.stringify({ nodes: [{ id: "text", type: "text", text: link, x: 0, y: 0, width: 500, height: 250 }], edges: [] }),
} });
await installWith(session.pluginDir, "../../test/ui/shell/stand-ins-sample.ts", "sample", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), process.env.ORBIT_GATE_OUT && process.env.ORBIT_GATE_OUT + "/read-");
const turn = (module: string, on: boolean) => hand.run(async (module, on) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("runtime.switch-module"), { module, on, for: "device" }, { press: orbit.press() });
  await orbit.still();
}, module, on);
const ready = async () => {
  await hand.until("sample command", () => (window as any).app.commands.commands["orbit:reading-sample.begin"]);
  await turn("card", false);
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:reading-sample.begin"));
  await hand.until("reading provider", () => (window as any).sample);
};
const open = (file: string, mode = "preview") => hand.run(async (file, mode) => {
  const { workspace, vault } = (window as any).app;
  await workspace.getLeaf().openFile(vault.getAbstractFileByPath(file), { state: { mode, source: false } });
}, file, mode);
const see = (selector: string) => hand.until(selector, selector => document.querySelector(selector), selector);
await walk(session, hand, "card.show", ready, [
  ["reading and callout", async () => {
    await open("Read.md");
    await see(".markdown-preview-view .callout .orbit-card-box");
    await hand.picture("note");
    assert.equal(await hand.run(() => (window as any).sample.line(".markdown-preview-view")), 3);
    assert.equal(await hand.run(() => (window as any).sample.line(".markdown-preview-view .callout")), 6);
  }],
  ["fields and paper", async () => {
    for (const mode of ["comment", "dialog", "strict", "paper"]) {
      const result = await hand.run((link, mode) => (window as any).sample.render(link, mode), mode === "paper" ? link : link.replace("/books", "/load"), mode);
      if (mode === "strict") assert.equal(result.link, true);
      assert.equal(result.card, mode === "strict" ? undefined : mode === "paper" ? "paper" : "screen");
      if (mode === "comment") assert.equal(result.presses, 1);
      if (mode === "dialog") assert.equal(result.presses, 2);
      if (mode === "paper") {
        assert.equal(result.buttons, 0);
        assert.match(result.text, /The reading room/);
      }
    }
  }],
  ["embed", async () => { await open("Embed.md"); await see(".markdown-embed .orbit-card-box"); }],
  ["hover", async () => {
    await hand.run(() => {
      const workspace = (window as any).app.workspace;
      const targetEl = document.querySelector(".markdown-embed")!;
      workspace.trigger("hover-link", {
        event: new MouseEvent("mouseover", { ctrlKey: true, metaKey: true, clientX: 450, clientY: 190 }),
        source: "preview", hoverParent: workspace.activeLeaf.view, targetEl, linktext: "Read", sourcePath: "Embed.md",
      });
    });
    await see(".hover-popover .orbit-card-box");
  }],
  ["canvas", async () => { await open("Text.canvas"); await see(".canvas-node .orbit-card-box"); }],
  ["Live Preview callout", async () => {
    await open("Read.md", "source");
    await see(".cm-embed-block .orbit-card-box");
    assert.equal(await hand.run(() => document.querySelectorAll(".cm-content .orbit-card-box").length), 2);
    await hand.picture("live");
    const changed = await hand.run(() => {
      const editor = (window as any).app.workspace.activeLeaf.view.editor;
      const at = (window as any).sample.line(".cm-embed-block");
      if (!at) return null;
      editor.setLine(at - 1, editor.getLine(at - 1).replace("Library", "Revised"));
      return [editor.getLine(2), editor.getLine(5)];
    });
    assert.deepEqual(changed, [link, "> " + link.replace("Library", "Revised")]);
  }],
]);
