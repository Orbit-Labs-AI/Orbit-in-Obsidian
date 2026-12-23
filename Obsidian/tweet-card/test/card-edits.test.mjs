import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { ID, startCards } from "./cards.mjs";

const path = "Guide.md";
const url = "https://x.com/example/status/34";
const card = '[Source|400](' + url + ' "card")';
const titled = card.replace('"card"', '"See the correction on page 6"');

async function reading(t) {
  const kit = await startCards(t, { files: { [path]: card }, data: { settings: { namedLinks: true, language: "en" } } });
  const section = { lineStart: 0, lineEnd: 0, digest: kit.source("links").sectionDigest(card) };
  const host = kit.dom.document.body.createDiv("tweet-card-host");
  host.orbitCard = { ref: kit.source("registry").resolve(url, true), width: 400, where: { sourcePath: path, inPage: () => true, section } };
  return { ...kit, host };
}

async function pullWhileSwitching({ disk, plugin, host }, text) {
  const gate = disk.faults.hold("readFile", { path });
  const click = plugin.switchCard(host, false);
  await gate.reached;
  disk.outside.replace(path, text);
  gate.release();
  return click;
}

test("a four-space fence sample never exposes a link to a stale click or hides the real card below it", async t => {
  const kit = await reading(t);
  const { plugin, disk, notices } = kit;
  const visible = "https://x.com/example/status/35";
  const text = ["\uFEFF---", "example: %%", "---", "~~~md", "    ~~~", card, "~~~", "", visible].join("\r\n");
  assert.equal(await pullWhileSwitching(kit, text), false);
  assert.equal(disk.text(path), text);
  assert.equal(notices.length, 1);
  assert.deepEqual([...plugin.cardIdsOf(text)], ["x:35"]);
  await assert.rejects(plugin.api.request({ operation: "cards.resize", path, line: 6, width: 500 }), { code: "not-found" });
  assert.equal(disk.text(path), text);
});

test("in a note that begins with a byte order mark the second of two equal cards is widened and switched, and the mark stays", async t => {
  const text = "# Title\n\n" + card + "\n\nText\n\n" + card + "\n";
  const { plugin, dom, source, disk, vault, notices } = await startCards(t, { files: { [path]: "\uFEFF" + text }, data: { settings: { namedLinks: true, language: "en" } } });
  const drawn = { text: await vault.read(vault.getFileByPath(path)), lineStart: 6, lineEnd: 6 };
  const root = dom.document.body.createDiv();
  root.createEl("p").createEl("a", { cls: "external-link", text: "Source|400", href: url, attr: { title: "card" } });
  source("live-preview").renderLinks(plugin, root, { sourcePath: path, getSectionInfo: () => drawn, addChild() {} });
  const host = root.querySelector(".tweet-card-host");
  const second = changed => "\uFEFF" + text.slice(0, text.lastIndexOf(card)) + changed + "\n";
  assert.equal(await plugin.resizeCard(host, 520), true);
  assert.equal(disk.text(path), second(card.replace("400", "520")));
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(disk.text(path), second("[Source](" + url + ' "nocard")'));
  assert.equal(notices.length, 0);
});

test("a closing fence counts indentation inside the quote and list, not from the margin", async t => {
  const { plugin, disk, host } = await reading(t);
  const text = ["> 1. ~~~md", ">        ~~~", ">    " + card, ">       ~~~", "", card].join("\r\n");
  disk.outside.replace(path, text);
  assert.equal(await plugin.resizeCard(host, 520), true);
  assert.equal(disk.text(path), text.slice(0, -card.length) + card.replace("400", "520"));
});

test("Show as link refuses a title pulled during the click, while a resize keeps that title", async t => {
  const kit = await reading(t);
  const { plugin, disk, notices, host } = kit;
  assert.equal(await pullWhileSwitching(kit, titled), false);
  assert.equal(disk.text(path), titled);
  assert.match(notices.at(-1).messageEl.textContent, /title/);
  assert.equal(await plugin.resizeCard(host, 520), true);
  assert.equal(disk.text(path), titled.replace("400", "520"));
});

test("a bridge switch and the line command leave a web link's own title intact", async t => {
  const text = "[Manual](https://example.org/manual 'Read the errata')";
  const { plugin, app, vault, disk, notices } = await startCards(t, { files: { [path]: text }, data: { settings: { language: "zh" } } });
  const request = { operation: "cards.switch", path, line: 1 };
  await assert.rejects(plugin.api.request({ ...request, card: true }), { code: "refused", message: /标题/ });
  assert.deepEqual(await plugin.api.request({ ...request, card: false }), { changed: false });
  assert.equal(disk.text(path), text);
  const editor = createEditor({ text });
  const command = app.commands.findCommand(ID + ":toggle-line-card");
  command.editorCheckCallback(false, editor, { file: vault.getFileByPath(path) });
  assert.equal(editor.getValue(), text);
  assert.match(notices.at(-1).messageEl.textContent, /标题/);
});

test("a pending title edit in another pane wins over an old card and a bridge switch", async t => {
  const { plugin, disk, host, vault, app, clock } = await reading(t);
  await app.workspace.loadLayout();
  const leaf = app.workspace.getLeaf(true);
  await leaf.openFile(vault.getFileByPath(path));
  leaf.view.editor.setValue(titled);
  assert.equal(await plugin.switchCard(host, false), false);
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path, line: 1, card: false }), { code: "refused" });
  assert.equal(leaf.view.editor.getValue(), titled);
  await clock.advance(2000);
  assert.equal(disk.text(path), titled);
});

test("a bridge resize never overwrites a pull when an open editor also has unsaved changes", async t => {
  const { plugin, disk, workspace, vault } = await reading(t);
  await workspace.loadLayout();
  const leaf = workspace.getLeaf();
  await leaf.openFile(vault.getFileByPath(path));
  leaf.view.editor.setValue(card + "\nDraft");
  const pulled = card + "\nTeam update";
  disk.outside.replace(path, pulled);
  await assert.rejects(plugin.api.request({ operation: "cards.resize", path, line: 1, width: 560 }),
    { code: "CONFLICT", message: /note changed/ });
  assert.equal(disk.text(path), pulled);
  assert.equal(leaf.view.editor.getValue(), card + "\nDraft");
});
