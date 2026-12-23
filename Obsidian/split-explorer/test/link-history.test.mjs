import assert from "node:assert/strict";
import test from "node:test";
import { loadModules } from "./modules.mjs";
import { team, identityWith } from "./vault-device.mjs";

test("a moved note's own links are repaired in prose, titles and images, and stay as they are in code of every kind", () => {
  const { relinkMoved } = loadModules().core("disk-move");
  const lines = [
    ["# Title"], [""],
    ["Prose [link [with] brackets](other.md) and ![img](pic.png).", "Prose [link [with] brackets](../../sub/other.md) and ![img](../../sub/pic.png)."], [""],
    ["Inline ``[do not](touch.md)`` code."], [""],
    ["```markdown"], ["[fence](other.md)"], ["```"], [""],
    ["````markdown"], ["```md"], ["[nested](other.md)"], ["```"], ["````"], [""],
    ["~~~md"], ["[tilde](other.md)"], ["~~~"],
  ];
  const moved = relinkMoved(lines.map(([line]) => line).join("\n"), "sub/note.md", "deep/dir/note.md", { exists: path => ["sub/other.md", "sub/pic.png"].includes(path) });
  assert.equal(moved, lines.map(([line, repaired = line]) => repaired).join("\n"));
});

for (const action of ["Undo", "Restore"]) test(action + " of an archive keeps other notes linked to their original neighbour, not a namesake", async t => {
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }),
    config: { alwaysUpdateLinks: true, newLinkFormat: "relative" },
    files: { "Work/Overview.md": "mine", "Work/keep.md": "[[Overview]]", "Other/Overview.md": "other", "Archive/old.md": "old" },
  });
  const entry = await d.on(d.plugin.archiveItems(d.items("Work/Overview.md")));
  await d.settle();
  assert.equal(d.text("Archive/Work/Overview.md"), "mine");
  assert.equal(d.text("Work/keep.md"), "[[Overview]]");
  if (action === "Restore") {
    await d.on(d.plugin.restore(entry));
    await d.confirm();
  } else await d.on(d.plugin.undoLast());
  await d.settle();
  assert.equal(d.text("Work/Overview.md"), "mine");
  assert.equal(d.text("Work/keep.md"), "[[Overview]]");
});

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

test("archiving a folder repairs relative wikilinks and embeds without changing aliases, samples or broken links", async t => {
  const body = "[[../Notes/my budget#Q4|budget]] ![[../../Images/chart.png|300]] [[./n]] [[../missing]] [[my budget]]\n`[[../Notes/my budget]]`";
  const archived = body.replace("../Notes", "../../../Work/Notes").replace("../../Images", "../../../Images");
  const { d } = await team(t, {
    config: { alwaysUpdateLinks: false },
    files: {
      [old]: body, "Work/Plan/n.md": "companion", "Work/Notes/my budget.md": "target",
      "Archive/Work/Notes/my budget.md": "wrong", "Images/chart.png": "image", "Archive/Work/missing.md": "unrelated",
    },
  });
  await d.on(d.plugin.archiveItems(d.items("Work/Plan")));
  await d.settle();
  assert.equal(d.text("Archive/" + old), archived);
  await d.restart();
  await d.on(d.plugin.undoLast());
  assert.equal(d.text(old), body);
  const [undo] = await d.history();
  await d.on(d.plugin.undo(undo));
  assert.equal(d.text("Archive/" + old), archived);
});

test("a relative wikilink keeps its original target alongside a Markdown link and cannot insert markup on Undo", async t => {
  const { d, entry } = await note(t, "[[./n.md#^abc\\|N]] [x](n.md)", { config: { alwaysUpdateLinks: false } });
  assert.equal(d.text(moved), "[[../../Work/Plan/n.md#^abc\\|N]] [x](../../Work/Plan/n.md)");
  const forged = JSON.parse(JSON.stringify(entry).replace('"./n.md"', '"./n.md]] [[./n.md"'));
  assert.notEqual(JSON.stringify(forged.links), JSON.stringify(entry.links));
  await d.on(d.plugin.undo(forged));
  assert.equal(d.text(old), "[[../../Work/Plan/n.md#^abc\\|N]] [x](n.md)");
});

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
