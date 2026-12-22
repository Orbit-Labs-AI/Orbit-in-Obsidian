import assert from "node:assert/strict";
import test from "node:test";
import { team } from "./vault-device.mjs";

const old = "Work/Plan/note.md";
const moved = "Brand/Assets/note.md";

async function note(t, text, options = {}) {
  const { d } = await team(t, {
    files: { [old]: text, "Work/Plan/n.md": "target", "Brand/Assets/x.md": "x", "Brand/logo.png": "unrelated" },
    ...options,
  });
  const entry = await d.on(d.plugin.moveToFolder(d.items(old), d.item("Brand/Assets")));
  await d.settle();
  return { d, entry };
}

test("a quoted fence ends before the next line, whether it opens a new code block or contains prose", async t => {
  const lines = ["> ```", "> sample", "```js", "[code](n.md)", "```", "[text](n.md)", "> ~~~", "> code", "[after](n.md)"];
  for (const eol of ["\r\n", "\n"]) {
    const { d } = await note(t, lines.join(eol), { config: { alwaysUpdateLinks: false } });
    assert.equal(d.text(moved), lines.map((line, i) => [5, 8].includes(i) ? line.replace("n.md", "../../Work/Plan/n.md") : line).join(eol));
  }
});

const before = "A private paragraph. [note](n.md) ![](../logo.png)";
const after = "A private paragraph. [note](../../Work/Plan/n.md) ![](../logo.png)";

test("Undo and Redo reverse only repaired destinations; a formerly dead link never adopts the temporary target", async t => {
  for (const alwaysUpdateLinks of [false, true]) {
    const { d, entry } = await note(t, before, { config: { alwaysUpdateLinks } });
    assert.equal(d.text(moved), after);
    assert.ok(!JSON.stringify(entry).includes("private paragraph"));
    await d.restart();
    await d.on(d.plugin.undoLast());
    assert.equal(d.text(old), before);
    const [undo] = await d.history();
    await d.on(d.plugin.undo(undo));
    assert.equal(d.text(moved), after);
    await d.on(d.plugin.undoLast());
    assert.equal(d.text(old), before);
  }
});

test("Undo preserves changed destinations and newly typed text without treating a new link as an old repair", async t => {
  const { d } = await note(t, before, { config: { alwaysUpdateLinks: false } });
  const edited = "Typed later. [note](x.md) ![](../logo.png) [second](x.md)";
  await d.on(d.app.vault.modify(d.item(moved), edited));
  await d.settle();
  await d.on(d.plugin.undoLast());
  assert.equal(d.text(old), edited);
});

test("a shared history record cannot insert text, an external link or an unrelated target into a note", async t => {
  for (const bad of ["n.md) extra [more](n.md", "https://example.org", "unrelated.md"]) {
    const { d, entry } = await note(t, before, { config: { alwaysUpdateLinks: false } });
    assert.ok(Array.isArray(entry.links));
    const forged = JSON.parse(JSON.stringify(entry).replace('"n.md"', JSON.stringify(bad)));
    assert.notEqual(JSON.stringify(forged.links), JSON.stringify(entry.links));
    await d.on(d.plugin.undo(forged));
    assert.ok([after, before].includes(d.text(old) ?? d.text(moved)));
  }
});

test("older entries without link destinations still repair relative links on the way back", async t => {
  const { d, entry } = await note(t, before, { config: { alwaysUpdateLinks: false } });
  const legacy = { ...entry };
  delete legacy.links;
  await d.on(d.app.vault.modify(d.item(moved), "[local](x.md)"));
  await d.settle();
  await d.on(d.plugin.undo(legacy));
  assert.equal(d.text(old), "[local](../../Brand/Assets/x.md)");
});

test("open editor changes made since the last save prevent a link rewrite", async t => {
  const { d } = await note(t, before, { config: { alwaysUpdateLinks: false } });
  const leaves = d.app.workspace.getLeavesOfType;
  const view = { file: d.item(moved), dirty: true, getViewData: () => "typing", lastSavedData: "stale" };
  d.app.workspace.getLeavesOfType = type => type === "markdown" ? [{ view }] : leaves(type);
  await d.on(d.plugin.undoLast());
  assert.equal(d.text(old), after);
  assert.match(d.notices().join(" "), /note changed/i);
});
