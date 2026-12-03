import assert from "node:assert/strict";
import test from "node:test";
import { installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";
import { makeApp, startPlugin } from "./plugin-host.mjs";

const { OrbitCardsPlugin } = loadPlugin(["OrbitCardsPlugin"]);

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
