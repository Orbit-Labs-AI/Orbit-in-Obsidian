// Search door in the real Obsidian: node test/modules/search/door.app.check.ts [desktop|phone] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Touch } from "../../e2e/touch.ts";
import { Hand, MOD, walk } from "../../e2e/hand.ts";

export const appParts = ["desktop", "phone"] as const;
const { part } = appCheckArgs(appParts), phone = part === "phone";
const session = await openOrbitApp({
  name: phone ? "search-phone" : "search-door", deadlineMs: 90_000,
  seedFiles: {
    "Harbour/Light.md": "# North light\n\nThe morning tide reaches the **quay**.\n",
    "Closed/Hours.md": "The morning tide is closed.\n",
    "Private/Hours.md": "The morning tide is private.\n",
    "Unknown./Hours.md": "The morning tide is unclassified.\n",
  },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));
const input = ".orbit-search .orbit-page-find input";
const command = (id: string) => hand.run(id => (window as any).app.commands.executeCommandById("orbit:" + id), id);
const setting = (on: boolean) => hand.run(async on => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "search.replace-magnifier": on } });
}, on);
const left = (type: string) => {
  const workspace = (window as any).app.workspace;
  return workspace.getLeavesOfType(type).filter((leaf: any) => leaf.getRoot() === workspace.leftSplit).length === 1;
};
const magnifiers = async () => {
  await hand.until("our magnifier", () => (window as any).app.workspace.getLeavesOfType("orbit-search.main").length > 0);
  return hand.run(async () => {
    const { workspace, plugins } = (window as any).app;
    await plugins.plugins.orbit.running.orbit.still();
    await new Promise(requestAnimationFrame);
    const count = (type: string) => workspace.getLeavesOfType(type).filter((leaf: any) => leaf.getRoot() === workspace.leftSplit).length;
    return { orbit: count("orbit-search.main"), native: count("search") };
  });
};
const words = (field: string, wanted: string) => document.querySelector<HTMLInputElement>(field)?.value === wanted;
const call = <T>(name: string, args: object) => hand.run(async (name, args) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(name), args)).out;
}, name, args) as Promise<T>;
type Passage = { file: string; at: string; version: string; mark: string };
let place: Passage;

if (phone) {
  const touch = new Touch(session);
  await walk(session, touch, "Search drawer", () => touch.emulate("phone"), [
    ["opening a result closes the drawer; the same list waits there", async () => {
      await call("search.open", { words: "quay" });
      await touch.until("the left drawer", () => !(window as any).app.workspace.leftSplit.collapsed && document.querySelector(".orbit-search mark")?.textContent === "quay");
      await touch.tap(input);
      await touch.keyboard(336);
      await touch.visible("field above keyboard", input);
      await touch.keyboard(0);
      await touch.tap(".orbit-search .orbit-page-body");
      await touch.until("search header restored", () => !document.querySelector(".orbit-search .orbit-page-top[data-finding]"));
      await touch.target("filter menu trigger", ".orbit-search .orbit-page-more button");
      await touch.tap(".orbit-search .orbit-page-more button");
      await touch.until("filter item", () => document.querySelector('.orbit-menu-line[data-line="search.filter"]'));
      await touch.tap('.orbit-menu-line[data-line="search.filter"]');
      await touch.until("filters", () => document.querySelector(".orbit-popover"));
      await touch.dismiss(".orbit-popover");
      await touch.tap(".orbit-search .orbit-list-more");
      await touch.until("drawer closed", () => (window as any).app.workspace.leftSplit.collapsed && (window as any).app.workspace.getActiveFile()?.path === "Harbour/Light.md");
      await touch.run(() => (window as any).app.workspace.leftSplit.expand());
      await touch.until("same query", words, input, "quay");
      await touch.until("same list", () => document.querySelector(".orbit-search mark")?.textContent === "quay");
      await touch.longPress(".orbit-search .orbit-list-more");
      await touch.until("long press offers ways to open", () => !!document.querySelector(".orbit-layer .orbit-toolbar"));
      await touch.dismiss(".orbit-layer .orbit-toolbar");
      await touch.visible("result after reopening", ".orbit-search .orbit-list-more");
      await touch.picture("drawer");
      await touch.verify();
    }],
  ]);
}

await walk(session, hand, "Search entry", () => hand.until("kernel", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), [
  ["only Orbit owns the left magnifier on first use, restart and restoring a native layout", async () => {
    const fresh = await magnifiers();
    await hand.run(async () => { await (window as any).app.workspace.saveLayout(); });
    await session.relaunch();
    const restarted = await magnifiers();
    await setting(false);
    await hand.until("original search tab", left, "search");
    const layout = await hand.run(() => JSON.stringify((window as any).app.workspace.getLayout()));
    await setting(true);
    await hand.until("Orbit again", left, "orbit-search.main");
    await session.quit();
    await writeFile(join(session.vault, ".obsidian", "workspace.json"), layout);
    await session.launch();
    const restored = await magnifiers();
    console.log("Left search tabs", { fresh, restarted, restored });
    const onlyOrbit = { orbit: 1, native: 0 };
    assert.deepEqual({ fresh, restarted, restored }, { fresh: onlyOrbit, restarted: onlyOrbit, restored: onlyOrbit });
  }],
  ["the left magnifier changes hands and returns without a duplicate", async () => {
    await setting(false);
    await hand.until("original search tab", left, "search");
    assert.equal(await hand.run(left, "orbit-search.main"), false);
    await setting(true);
    await hand.until("Orbit again", left, "orbit-search.main");
    assert.equal(await hand.run(left, "search"), false);
  }],
  ["Open search begins with the selected words", async () => {
    await call("config.update", { for: "person", set: { "search.closed-folders": ["Closed"] } });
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
    assert.equal(await hand.run(() => JSON.stringify((window as any).app.workspace.getLeavesOfType("orbit-search.main")[0].getViewState()).includes("morning tide")), false);
  }],
  ["the real worker finds the note, never a private, closed or unclassified path", async () => {
    const result = await call<{ complete: boolean; found: { file: string; version: string; places: { at: string }[] }[] }>("search.find", { words: "morning tide" });
    assert.equal(result.complete, true);
    assert.equal(await hand.run(() => ["Harbour/Light.md", "Private/Hours.md", "Closed/Hours.md", "Unknown./Hours.md"]
      .every(path => !!(window as any).app.vault.getFileByPath(path))), true);
    assert.deepEqual(result.found.map(one => one.file), ["Harbour/Light.md"]);
    const hit = result.found[0]!;
    place = { file: hit.file, at: hit.places[0]!.at, version: hit.version, mark: "quay" };
    await hand.until("visible worker result", () => document.querySelector(".orbit-search mark")?.textContent === "morning");
    await hand.picture("door");
    await hand.reach("open marked result", () => document.querySelector(".orbit-search .orbit-list-more"));
    await hand.until("the editor selects the match", () => (window as any).app.workspace.getLeavesOfType("markdown")[0].view.editor.getSelection() === "morning");
  }],
  ["excluding an open folder removes its matches and blocks old places until restored", async () => {
    await call("config.update", { for: "person", set: { "search.closed-folders": ["Closed", "Harbour"] } });
    await hand.until("stale item removed", () => !document.querySelector(".orbit-search mark"));
    const visible = await call<{ found: unknown[] }>("search.find", { words: "morning tide" });
    assert.equal(visible.found.length, 0);
    await assert.rejects(call("search.open-place", place), /no such file|没有这个文件/i);
    await call("config.update", { for: "person", set: { "search.closed-folders": ["Closed"] } });
    await hand.until("results return", () => document.querySelector(".orbit-search mark"));
  }],
  ["native search accepts the same words and keeps its shortcut", async () => {
    await call("search.open", { words: "morning tide", with: "obsidian" });
    await hand.until("native query", () => (window as any).app.workspace.getLeavesOfType("search").some((leaf: any) => leaf.getViewState().state?.query === "morning tide"));
    assert.ok(await command("search.open"));
    await hand.until("left search", left, "orbit-search.main");
    await hand.until("leaving Obsidian search removes its extra tab", () => !(window as any).app.workspace.getLeavesOfType("search").length);
    await hand.key("F", "KeyF", 70, MOD | 8);
    await hand.until("Mod+Shift+F still opens Obsidian", () => !!document.activeElement?.closest('[data-type="search"]'));
    assert.ok(await command("search.open"));
  }],
  ["a folded passage and a reading view both mark the requested word", async () => {
    await hand.run(async () => {
      const app = (window as any).app, leaf = app.workspace.getLeavesOfType("markdown")[0];
      app.workspace.setActiveLeaf(leaf, { focus: true });
      leaf.view.editor.setCursor({ line: 0, ch: 0 });
      app.commands.executeCommandById("editor:fold-all");
    });
    await hand.until("a section is folded", () => !!document.querySelector(".cm-foldPlaceholder, .cm-fold-indicator.is-collapsed"));
    assert.equal((await call<{ exact: boolean }>("search.open-place", place)).exact, true);
    await hand.until("the folded word is visible", () => document.querySelector(".cm-content")?.textContent?.includes("quay") && (window as any).app.workspace.getLeavesOfType("markdown")[0].view.editor.getSelection() === "quay");
    await hand.run(async () => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown")[0], state = leaf.getViewState();
      await leaf.setViewState({ ...state, state: { ...state.state, mode: "preview" } });
    });
    await hand.until("the reading view is ready", () => document.querySelector(".markdown-reading-view")?.textContent?.includes("quay"));
    assert.equal((await call<{ exact: boolean }>("search.open-place", place)).exact, true);
    await hand.until("selected in the reading view", () => document.getSelection()?.toString() === "quay");
    await hand.picture("reading");
  }],
  ["a changed note opens without selecting the wrong passage", async () => {
    await hand.run(async () => {
      const { vault } = (window as any).app;
      await vault.modify(vault.getFileByPath("Harbour/Light.md"), "# North light\\n\\nA different quay.\\n");
    });
    await hand.until("changes rendered", () => document.querySelector(".markdown-reading-view")?.textContent?.includes("different quay"));
    assert.deepEqual(await call("search.open-place", place), { shown: "here", exact: false });
    assert.notEqual(await hand.run(() => document.getSelection()?.toString()), "quay");
  }],
]);
