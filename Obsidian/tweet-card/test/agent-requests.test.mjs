import assert from "node:assert/strict";
import test from "node:test";
import { installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";
import { makeApp, startPlugin } from "./plugin-host.mjs";

const { OrbitCardsPlugin, resolve, sectionDigest } = loadPlugin(["OrbitCardsPlugin", "resolve", "sectionDigest"]);

const NOTE = ["# Links", "", "[acme/widgets#3](https://github.com/acme/widgets/issues/3 \"card\")", "https://example.com/plain", "[Docs|480](https://example.com/docs \"card\")"].join("\n");

async function withNote(run, appOptions = {}) {
  const restore = installGlobals();
  try {
    const app = makeApp({ notes: { "Note.md": NOTE }, ...appOptions });
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    await run(plugin, app);
  } finally {
    restore();
  }
}

test("an agent switches the card on a note's line to a link and back", () => withNote(async (plugin, app) => {
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: false }), { changed: true });
  assert.equal(app.vault.notes.get("Note.md").split("\n")[2], "[acme/widgets#3](https://github.com/acme/widgets/issues/3)");
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: false }), { changed: false });
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: true }), { changed: true });
  assert.equal(app.vault.notes.get("Note.md").split("\n")[2], "[acme/widgets#3](https://github.com/acme/widgets/issues/3 \"card\")");
}));

test("an agent sets and clears a card's own width", () => withNote(async (plugin, app) => {
  assert.deepEqual(await plugin.api.request({ operation: "cards.resize", path: "Note.md", line: 3, width: 520 }), { changed: true });
  assert.equal(app.vault.notes.get("Note.md").split("\n")[2], "[acme/widgets#3|520](https://github.com/acme/widgets/issues/3 \"card\")");
  assert.deepEqual(await plugin.api.request({ operation: "cards.resize", path: "Note.md", line: 5, width: null }), { changed: true });
  assert.equal(app.vault.notes.get("Note.md").split("\n")[4], "[Docs](https://example.com/docs \"card\")");
  await assert.rejects(plugin.api.request({ operation: "cards.resize", path: "Note.md", line: 3, width: 12 }), { code: "invalid" });
}));

test("an agent refreshes the cards of a note: their cached answers are dropped", () => withNote(async (plugin) => {
  plugin.store.entries.set("github:issue:acme/widgets#3", { data: { v: 1 }, fetched: 1, used: 1 });
  plugin.store.entries.set("x:9", { data: { v: 2 }, fetched: 1, used: 1 });
  assert.deepEqual(await plugin.api.request({ operation: "cards.refresh", path: "Note.md" }), { cards: 2 });
  assert.equal(plugin.store.entries.has("github:issue:acme/widgets#3"), false);
  assert.equal(plugin.store.entries.has("x:9"), true);
}));

test("an agent request names the problem: no link on the line, an unknown field, an unknown operation, a member who may not edit", () => withNote(async (plugin) => {
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 1, card: true }), { code: "not-found" });
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: true, extra: 1 }), { code: "invalid" });
  await assert.rejects(plugin.api.request({ operation: "cards.delete", path: "Note.md" }), { code: "UNKNOWN_OPERATION" });
  plugin._managedVault = true;
  await assert.rejects(plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 3, card: false }), { code: "refused" });
}));

test("commands and bridge edits skip examples in metadata, code, math and comments, including quoted blocks", () => withNote(async (plugin, app) => {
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
    app.vault.notes.set(path, text);
    const command = plugin.registered.commands.find(c => c.id.endsWith(":toggle-line-card"));
    const editor = { getCursor: () => ({ line: line - 1 }), getLine: n => lines[n], replaceRange: () => assert.fail(before) };
    assert.equal(command.editorCheckCallback(false, editor, { file: { path } }), false);
    await assert.rejects(plugin.api.request({ operation: "cards.switch", path, line, card: false }), { code: "not-found" }, before);
    await assert.rejects(plugin.api.request({ operation: "cards.resize", path, line, width: 400 }), { code: "not-found" }, before);
    assert.equal(app.vault.notes.get(path), text);
    plugin.store.entries.set("x:34", { data: {}, fetched: 1 });
    assert.equal((await plugin.api.request({ operation: "cards.refresh", path })).cards, 1, before);
    assert.ok(plugin.store.entries.has("x:34"), before);
    await plugin.api.request({ operation: "cards.switch", path, line: lines.length, card: false });
    assert.equal(app.vault.notes.get(path), text.replace(/https:.*35$/, '[X @reader](https://x.com/reader/status/35 "nocard")'));
  }
}));

test("a Reading view click after a pull cannot switch the remaining fenced copy", () => withNote(async (plugin, app) => {
  const url = "https://example.com/report";
  const card = '[Report](' + url + ' "card")';
  const example = ["```", card, "```"].join("\r\n");
  const where = { sourcePath: "Note.md", section: { lineStart: 0, lineEnd: 0, digest: sectionDigest(card) } };
  const host = { isConnected: true, orbitCard: { ref: resolve(url, true), where } };
  app.vault.notes.set(where.sourcePath, example);
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(app.vault.notes.get(where.sourcePath), example);
  app.vault.notes.set(where.sourcePath, example + "\r\n" + card);
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(app.vault.notes.get(where.sourcePath), example + "\r\n[Report](" + url + ")");
}));

test("a click in a long note drawn before it was parsed changes the only matching card and never guesses between two", () => withNote(async (plugin, app) => {
  const url = "https://example.com/report";
  const card = '[Report](' + url + ' "card")';
  const where = { sourcePath: "Note.md", section: { lineStart: 2, lineEnd: 0, digest: sectionDigest("") } };
  const host = { isConnected: true, orbitCard: { ref: resolve(url, true), where } };
  const twice = ["# Report", "", card, "", card].join("\n");
  app.vault.notes.set(where.sourcePath, twice);
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(app.vault.notes.get(where.sourcePath), twice);
  app.vault.notes.set(where.sourcePath, "# Report\n\n" + card);
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(app.vault.notes.get(where.sourcePath), "# Report\n\n[Report](" + url + ")");
}));

test("a code block left open in a quote ends with the quote, so the card below it can still be changed", () => withNote(async (plugin, app) => {
  app.vault.notes.set("Note.md", ["> ```js", "> code", "", "https://x.com/reader/status/34"].join("\n"));
  assert.deepEqual(await plugin.api.request({ operation: "cards.switch", path: "Note.md", line: 4, card: false }), { changed: true });
}));

test("a Live Preview click rechecks the current editor block before dispatching", () => withNote(async (plugin) => {
  const url = "https://x.com/reader/status/34";
  const lines = ["%%", url, "%%"];
  const doc = { line: n => ({ number: n, text: lines[n - 1] }), lineAt: () => doc.line(2) };
  const view = { state: { doc, field: () => ({ file: { path: "Note.md" } }) }, posAtDOM: () => 3, dispatch: () => assert.fail("edited a comment") };
  const host = { isConnected: true, orbitCard: { ref: resolve(url, true), where: { view } } };
  assert.equal(await plugin.switchCard(host, false), false);
}));
