import assert from "node:assert/strict";
import { resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const session = await openOrbitApp({
  name: "search-door", deadlineMs: 90_000,
  seedFiles: {
    "Harbour/Light.md": "# North light\n\nThe morning tide reaches the **quay**.\n",
    "Closed/Hours.md": "The morning tide is closed.\n",
    "Private/Hours.md": "The morning tide is private.\n",
    "Unknown./Hours.md": "The morning tide is unclassified.\n",
  },
});
await installWith(session.pluginDir, resolve(import.meta.dirname, "search.modules.ts"), "live", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));
const input = ".orbit-search .orbit-page-title input";
const command = (id: string) => hand.run(id => (window as any).app.commands.executeCommandById("orbit:" + id), id);
const setting = (on: boolean) => hand.run(async on => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "search.replace-magnifier": on } });
}, on);
const left = (type: string) => {
  const workspace = (window as any).app.workspace;
  return workspace.getLeavesOfType(type).filter((leaf: any) => leaf.getRoot() === workspace.leftSplit).length === 1;
};
const words = (field: string, wanted: string) => document.querySelector<HTMLInputElement>(field)?.value === wanted;

await walk(session, hand, "Search entry", () => hand.until("kernel", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), [
  ["the left magnifier changes hands and returns without a duplicate", async () => {
    await hand.until("our magnifier", left, "orbit-search.main");
    await setting(false);
    await hand.until("original search tab", left, "search");
    assert.equal(await hand.run(left, "orbit-search.main"), false);
    await setting(true);
    await hand.until("Orbit again", left, "orbit-search.main");
    assert.equal(await hand.run(left, "search"), false);
  }],
  ["Open search begins with the selected words", async () => {
    await hand.run(async () => {
      const { vault, workspace } = (window as any).app;
      const leaf = workspace.getLeaf(false);
      await leaf.openFile(vault.getFileByPath("Harbour/Light.md"));
      const editor = leaf.view.editor;
      const from = editor.getValue().indexOf("morning tide");
      editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + "morning tide".length));
      editor.focus();
    });
    assert.ok(await command("search.open"));
    await hand.until("selected words", words, input, "morning tide");
    await hand.picture("door");
  }],
  ["native search accepts the same words and keeps its shortcut", async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("search.open"), { words: "morning tide", with: "obsidian" });
    });
    await hand.until("native query", () => (window as any).app.workspace.getLeavesOfType("search").some((leaf: any) => leaf.getViewState().state?.query === "morning tide"));
    assert.ok(await command("search.open"));
    await hand.until("left search", left, "orbit-search.main");
    await hand.key("F", "KeyF", 70, 12);
    await hand.until("Mod+Shift+F still opens Obsidian", () => !!document.activeElement?.closest('[data-type="search"]'));
    assert.ok(await command("search.open"));
  }],
]);
