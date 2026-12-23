import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { ID, startCards } from "./cards.mjs";

const NOTE = ["# Links", "", "[acme/widgets#3](https://github.com/acme/widgets/issues/3 \"card\")", "https://example.com/plain", "[Docs|480](https://example.com/docs \"card\")"].join("\n");

const withNote = t => startCards(t, { files: { "Note.md": NOTE } });

test("an agent switches the card on a note's line to a link and back", async (t) => {
  const { plugin, disk } = await withNote(t);
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: false }), { changed: true });
  assert.equal(disk.text("Note.md").split("\n")[2], "[acme/widgets#3](https://github.com/acme/widgets/issues/3)");
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: false }), { changed: false });
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: true }), { changed: true });
  assert.equal(disk.text("Note.md").split("\n")[2], "[acme/widgets#3](https://github.com/acme/widgets/issues/3 \"card\")");
});

test("an agent sets and clears a card's own width", async (t) => {
  const { plugin, disk } = await withNote(t);
  assert.deepEqual(await plugin.api.request({ operation: "cards.resize", path: "Note.md", line: 3, width: 520 }), { changed: true });
  assert.equal(disk.text("Note.md").split("\n")[2], "[acme/widgets#3|520](https://github.com/acme/widgets/issues/3 \"card\")");
  assert.deepEqual(await plugin.api.request({ operation: "cards.resize", path: "Note.md", line: 5, width: null }), { changed: true });
  assert.equal(disk.text("Note.md").split("\n")[4], "[Docs](https://example.com/docs \"card\")");
  await assert.rejects(plugin.api.request({ operation: "cards.resize", path: "Note.md", line: 3, width: 12 }), { code: "invalid" });
});

test("an agent refreshes the cards of a note: their cached answers are dropped", async (t) => {
  const { plugin } = await withNote(t);
  plugin.store.entries.set("github:issue:acme/widgets#3", { data: { v: 1 }, fetched: 1, used: 1 });
  plugin.store.entries.set("x:9", { data: { v: 2 }, fetched: 1, used: 1 });
  assert.deepEqual(await plugin.api.request({ operation: "cards.refresh", path: "Note.md" }), { cards: 2 });
  assert.equal(plugin.store.entries.has("github:issue:acme/widgets#3"), false);
  assert.equal(plugin.store.entries.has("x:9"), true);
});

test("an agent request names the problem: no link on the line, an unknown field, an unknown operation, a member who may not edit", async (t) => {
  const { plugin } = await withNote(t);
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 1, card: true }), { code: "not-found" });
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: true, extra: 1 }), { code: "invalid" });
  await assert.rejects(plugin.api.request({ operation: "cards.delete", path: "Note.md" }), { code: "UNKNOWN_OPERATION" });
  plugin._managedVault = true;
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: false }), { code: "refused" });
});

test("commands and bridge edits skip examples in metadata, code, math and comments, including quoted blocks", async (t) => {
  const { plugin, app, vault, disk } = await withNote(t);
  const path = "Note.md";
  const url = "https://x.com/reader/status/34";
  for (const [before, prefix, after] of [
    ["\uFEFF---", "  - ", "..."],
    ["````md\r\n```", "", "````"],
    ["> > ~~~md", "> > ", "> > ~~~"],
    ["- [ ] ```", "  ", "  ```"],
    ["> $$x", "> ", "> x$$"],
    ["$$", "", "$$"],
    ["Text %%\r\n```", "", "```\r\n%%"],
    ["`%%` <!--", "", "-->"],
  ]) {
    const text = [before, prefix + url, after, "`%%`", "https://x.com/reader/status/35"].join("\r\n");
    const lines = text.split("\r\n");
    const line = lines.indexOf(prefix + url) + 1;
    await vault.modify(vault.getFileByPath(path), text);
    const command = app.commands.findCommand(`${ID}:toggle-line-card`);
    const editor = createEditor({ text, onChange: () => assert.fail(before) });
    editor.setCursor(line - 1, 0);
    assert.equal(command.editorCheckCallback(false, editor, { file: { path } }), false);
    await assert.rejects(plugin.api.request({ operation: "cards.switch", path, line, card: false }), { code: "not-found" }, before);
    await assert.rejects(plugin.api.request({ operation: "cards.resize", path, line, width: 400 }), { code: "not-found" }, before);
    assert.equal(disk.text(path), text);
    plugin.store.entries.set("x:34", { data: {}, fetched: 1 });
    assert.equal((await plugin.api.request({ operation: "cards.refresh", path })).cards, 1, before);
    assert.ok(plugin.store.entries.has("x:34"), before);
    await plugin.api.request({ operation: "cards.switch", path, line: lines.length, card: false });
    assert.equal(disk.text(path), text.replace(/https:.*35$/, '[X @reader](https://x.com/reader/status/35 "nocard")'));
  }
});

test("a Reading view click after a pull cannot switch the remaining fenced copy", async (t) => {
  const { plugin, vault, disk, dom, source } = await withNote(t);
  const { resolve } = source("registry");
  const { sectionDigest } = source("links");
  const url = "https://example.com/report";
  const card = '[Report](' + url + ' "card")';
  const example = ["```", card, "```"].join("\r\n");
  const where = { sourcePath: "Note.md", inPage: () => true, section: { lineStart: 0, lineEnd: 0, digest: sectionDigest(card) } };
  const host = dom.document.body.createDiv("tweet-card-host");
  host.orbitCard = { ref: resolve(url, true), where };
  await vault.modify(vault.getFileByPath(where.sourcePath), example);
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(disk.text(where.sourcePath), example);
  await vault.modify(vault.getFileByPath(where.sourcePath), example + "\r\n" + card);
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(disk.text(where.sourcePath), example + "\r\n[Report](" + url + ")");
});

test("a click in a long note drawn before it was parsed changes the only matching card and never guesses between two", async (t) => {
  const { plugin, vault, disk, dom, source } = await withNote(t);
  const { resolve } = source("registry");
  const { sectionDigest } = source("links");
  const url = "https://example.com/report";
  const card = '[Report](' + url + ' "card")';
  const where = { sourcePath: "Note.md", inPage: () => true, section: { lineStart: 2, lineEnd: 0, digest: sectionDigest("") } };
  const host = dom.document.body.createDiv("tweet-card-host");
  host.orbitCard = { ref: resolve(url, true), where };
  const twice = ["# Report", "", card, "", card].join("\n");
  await vault.modify(vault.getFileByPath(where.sourcePath), twice);
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(disk.text(where.sourcePath), twice);
  await vault.modify(vault.getFileByPath(where.sourcePath), "# Report\n\n" + card);
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(disk.text(where.sourcePath), "# Report\n\n[Report](" + url + ")");
});

test("a code block left open in a quote ends with the quote, so the card below it can still be changed", async (t) => {
  const { plugin, vault } = await withNote(t);
  await vault.modify(vault.getFileByPath("Note.md"), ["> ```js", "> code", "", "https://x.com/reader/status/34"].join("\n"));
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 4, card: false }), { changed: true });
});

test("below a rule that opens the note and is never closed, agents, the line command, a paste and a Live Preview click all work on the card", async (t) => {
  const overrides = { "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => null }) } };
  const { plugin, app, vault, disk, dom, source } = await startCards(t, { overrides, files: { "Note.md": NOTE } });
  const { resolve } = source("registry");
  const path = "Note.md", url = "https://example.com/report", head = "---\n\n# Plan\n\n";
  const card = '[Report](' + url + ' "card")', link = "[Report](" + url + ")";
  await vault.modify(vault.getFileByPath(path), head + card);
  assert.deepEqual(await plugin.api.request({ operation: "cards.refresh", path }), { cards: 1 });
  assert.deepEqual(await plugin.api.request({ operation: "cards.resize", path, line: 5, width: 400 }), { changed: true });
  assert.equal(disk.text(path), head + card.replace("Report", "Report|400"));
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path, line: 5, card: false }), { changed: true });
  assert.equal(disk.text(path), head + link);

  const editor = createEditor({ text: head + card });
  editor.setCursor(4, 0);
  assert.equal(app.commands.findCommand(`${ID}:toggle-line-card`).editorCheckCallback(false, editor, { file: { path } }), true);
  assert.equal(editor.getValue(), head + link);

  const empty = createEditor({ text: head });
  empty.setCursor(4, 0);
  plugin.settings.pasteLinks = true;
  const evt = { clipboardData: { getData: () => url }, preventDefault() {} };
  assert.equal(source("live-preview").pasteLink(plugin, evt, empty, { file: { path } }), true);
  assert.match(empty.getValue(), /^---\n\n# Plan\n\n\[.+\]\(https:\/\/example\.com\/report "card"\)$/);

  const live = createEditor({ text: head + card, livePreview: true });
  live.cm.posAtDOM = () => head.length;
  live.cm.state.field = () => ({ file: { path } });
  const host = dom.document.body.createDiv("tweet-card-host");
  host.orbitCard = { ref: resolve(url, true), where: { view: live.cm } };
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(live.getValue(), head + link);
});

test("a Live Preview click rechecks the current editor block before dispatching", async (t) => {
  const { plugin, dom, source } = await withNote(t);
  const { resolve } = source("registry");
  const url = "https://x.com/reader/status/34";
  const lines = ["%%", url, "%%"];
  const { cm: view } = createEditor({ text: lines.join("\n"), livePreview: true, onChange: () => assert.fail("edited a comment") });
  view.posAtDOM = () => 3;
  view.state.field = () => ({ file: { path: "Note.md" } });
  const host = dom.document.body.createDiv("tweet-card-host");
  host.orbitCard = { ref: resolve(url, true), where: { view } };
  assert.equal(await plugin.switchCard(host, false), false);
});
