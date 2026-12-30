import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const MOD = process.platform === "darwin" ? 4 : 2;
const original = "Estuary currents", corrected = "Estuary currents in winter", secret = "Unpublished soundings";
const draft = "# Ferry\n\nThe tide turns here.\n\nKeep this paragraph.\n";
const cited = `# Ferry\n\nThe tide turns here[^estuary].\n\nKeep this paragraph.\n\n## References\n\n[^estuary]: ${corrected}.`;
const earlier = `At low tide[^estuary].\n\n## References\n\n[^estuary]: ${original}. See my field notes.`;
const session = await openOrbitApp({
  name: "cite", deadlineMs: 120_000,
  seedFiles: { "Ferry.md": draft, "Crossing.md": earlier, "Private/Diary.md": "Soundings for the crew." },
});
const { shots } = appCheckArgs();
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "cite-"));
const ready = () => hand.until("the library and citation commands are ready", () => {
  const commands = (window as any).app.commands.commands;
  return commands["orbit:cite.open"] && commands["orbit:cite.open-cite"] && commands["orbit:cite.tidy"];
});
const command = (id: string) => hand.run(id => (window as any).app.commands.executeCommandById("orbit:cite." + id), id);
const closed = () => hand.until("the dialog closed", () => !document.querySelector(".orbit-dialog"));
const library = ".workspace-leaf-content[data-type='orbit-cite.references'] .orbit-page";
const emptyLookup = async (selector: string) => {
  await hand.press("look up without a title", "Look a work up");
  await hand.picture(selector.startsWith(library) ? "empty-library" : "empty-picker");
  assert.ok(await hand.run(selector => {
    const input = document.querySelector<HTMLInputElement>(selector + " input");
    return input === document.activeElement && input?.placeholder === "Enter a title or identifier" && input.value === "";
  }, selector), "empty lookup focuses the visible search field and shows the accepted input");
};
const row = (scope: string, title: string) => [...document.querySelectorAll<HTMLElement>(scope + " [role=row][data-id]")].find(el => el.innerText.includes(title));
const field = ".orbit-dialog .orbit-writing-field [contenteditable]";
const replace = async (text: string) => {
  await hand.run(() => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement) active.select();
    else if (active) getSelection()!.selectAllChildren(active);
  });
  await hand.type(text);
};
const saveTitle = async (before: string, title: string) => {
  await hand.until("the reference title is editable", (field, before) => ((document.querySelector<HTMLElement>(field)?.innerText ?? "").replace(/\u200b/g, "").trim()) === before, field, before);
  await hand.reach("title", field => document.querySelector(field), field);
  await replace(title);
  const unset = await hand.run(() => document.querySelector(".orbit-dialog .orbit-property-list")?.textContent?.includes("Not set"));
  if (!before) await hand.picture("new-reference");
  await hand.press("save the reference", "Save");
  await closed();
  await hand.until("the saved title appears in the library", row, library, title);
  return unset;
};
const open = async (path: string) => {
  await hand.run(async path => {
    const { workspace, vault } = (window as any).app, leaf = workspace.getLeaf(false);
    await leaf.openFile(vault.getFileByPath(path), { state: { mode: "source", source: false } });
    const editor = leaf.view.editor;
    editor.setCursor(editor.offsetToPos(editor.getValue().indexOf(".") + 1));
    editor.focus();
  }, path);
  await hand.key("ArrowLeft", "ArrowLeft", 37);
  await hand.until("the caret is before the full stop", path => {
    const { file, editor } = (window as any).app.workspace.activeLeaf.view;
    return file?.path === path && editor.posToOffset(editor.getCursor()) === editor.getValue().indexOf(".");
  }, path);
};
const saved = async (path: string, expected: string) => {
  await hand.until(path + " agrees in the editor and on disk", async (path, expected) => {
    const { workspace, vault } = (window as any).app, view = workspace.activeLeaf?.view;
    const refusal = document.querySelector(".orbit-toast-card:is([data-tone=warn],[data-tone=crit]) .orbit-toast-text");
    if (refusal) throw new Error(refusal.textContent!);
    return view?.file?.path === path && view.editor.getValue() === expected && await vault.adapter.read(path) === expected;
  }, path, expected);
  assert.equal(await readFile(join(session.vault, path), "utf8"), expected);
};
const layout = async (zh: boolean) => {
  await hand.until("the saved reference is visible", row, library, zh ? corrected : original);
  await hand.until("the library fits its width", (scope, narrow) => document.querySelector(scope + (narrow ? " .orbit-list" : " .orbit-table"))?.getClientRects().length, library, zh);
  const state = await hand.run(scope => {
    const root = document.querySelector<HTMLElement>(scope)!;
    const title = root.querySelector<HTMLElement>(".orbit-page-title")!, add = root.querySelector<HTMLElement>(".orbit-page-actions > button")!;
    const a = title.getBoundingClientRect(), b = add.getBoundingClientRect();
    const counts = root.querySelector<HTMLElement>(".orbit-page-counts")!, c = counts.getBoundingClientRect();
    return {
      title: title.innerText.trim(), add: add.textContent?.trim(), search: root.querySelector<HTMLInputElement>(".orbit-page-find input")?.placeholder,
      counts: counts.textContent, singleLine: a.width > 0 && b.width > 0 && a.right <= b.left && a.top < b.bottom && b.top < a.bottom,
      fits: b.right <= innerWidth && root.scrollWidth <= root.clientWidth + 1,
      countsOnRight: c.width > 0 && c.top >= b.bottom && c.right >= b.right - 1,
    };
  }, library);
  assert.equal(state.title, zh ? "文献" : "References");
  assert.equal(state.add, zh ? "添加文献" : "Add reference");
  assert.equal(state.search, zh ? "标题、作者或编号" : "Title, author or identifier");
  assert.match(state.counts!, zh ? /待核实/ : /Not confirmed/);
  assert.ok(state.singleLine && state.fits, JSON.stringify(state));
  if (!zh) assert.ok(state.countsOnRight, JSON.stringify(state));
};

await walk(session, hand, "cite", ready, [
  ["keep a reference, filter the desktop library and correct the selected title", async () => {
    await command("open");
    await emptyLookup(library + " .orbit-page-find");
    await hand.press("add to the library", "Add reference");
    const unset = await saveTitle("", original);
    await layout(false);
    await hand.picture("library-en");
    await hand.searchPage();
    await hand.type("zzzzzz");
    await hand.until("no reference matches", scope => document.querySelector(scope)?.textContent?.includes("No matching references"), library);
    await replace("currents");
    await hand.reach("open the search result", row, library, original);
    await saveTitle(original, corrected);
    await hand.picture("corrected");
    assert.ok(unset, "empty reference facts show Not set, not broken controls");
  }],
  ["tidying updates an older entry without dropping the reader's own words", async () => {
    assert.equal(await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("cite.get-reference"), { label: "estuary" })).out.entry;
    }), corrected + ".", "the corrected reference retains the original citation label");
    await open("Crossing.md");
    await command("tidy");
    await saved("Crossing.md", earlier.replace(original, corrected));
    await hand.picture("tidy");
  }],
  ["a reference kept for a private note is offered there but not in a shared note", async () => {
    await hand.run(async title => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("cite.create-reference"), { title, authors: [], kind: "article", note: "Private/Diary.md" });
    }, secret);
    await open("Private/Diary.md");
    await command("open-cite");
    await hand.until("the private note offers its reference", row, ".orbit-dialog", secret);
    await emptyLookup(".orbit-dialog");
    await hand.picture("private-picker");
    await hand.reach("close the private picker", () => document.querySelector(".orbit-dialog-controls > button"));
    await closed();
    await open("Ferry.md");
    await command("open-cite");
    await hand.until("the shared note offers the corrected reference", row, ".orbit-dialog", corrected);
    assert.equal(await hand.run(title => document.querySelector(".orbit-dialog")!.textContent!.includes(title), secret), false);
    await hand.picture("shared-picker");
  }],
  ["one selection writes the marker and bibliography; one Undo restores every byte", async () => {
    await hand.reach("cite the selected work", row, ".orbit-dialog", corrected);
    await saved("Ferry.md", cited);
    await closed();
    await hand.picture("footnote");
    await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.focus());
    await hand.key("z", "KeyZ", 90, MOD);
    await saved("Ferry.md", draft);
    await hand.picture("undo");
  }],
  ["after restart the Chinese library fits one toolbar and a list at 390 px", async () => {
    const errors: string[] = session.host.consoleErrors.slice();
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.relaunch();
    await ready();
    await pastFirstPage(hand);
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => {
      const { app } = window as any;
      app.workspace.leftSplit.collapse();
      app.workspace.rightSplit.collapse();
      app.changeTheme("obsidian");
    });
    await command("open");
    await hand.until("the sidebars have settled", () => !document.getAnimations().some(animation => animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity));
    await layout(true);
    await hand.picture("library-zh-390");
    assert.equal(errors.length, 0, [...new Set(errors.map(error => error.split("\n")[0]))].join("\n"));
  }],
]);
