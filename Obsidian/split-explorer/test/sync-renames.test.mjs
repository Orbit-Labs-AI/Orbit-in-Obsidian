import test from "node:test";
import assert from "node:assert/strict";

import { createDevice } from "./vault-device.mjs";

const specs = { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] };
const HISTORY = {
  ".split-explorer-history/2026-11-aaaaaaaa.jsonl": JSON.stringify({ v: 1, id: "s", device: "aaaaaaaa", time: "2026-11-20T08:00:00.000Z", clock: 1, type: "snapshot", state: {} }) + "\n",
};
const elsewhere = { deleted: ["Elsewhere/a.md"], added: ["Elsewhere/b.md"] };

async function renaming(t, { rules = ["/OldSpecs"], hidden = [], files = { "OldSpecs/doc.md": "text" }, ...options } = {}) {
  const d = await createDevice({ files: { ...HISTORY, ...files, "Other/note.md": "note" }, settings: { rules, hidden }, ...options });
  t.after(() => d.dispose());
  const { vault, workspace } = d.app;
  const tell = (name, detail) => workspace.trigger("orbit-sync:" + name, detail);
  return {
    d,
    rename: (from, to) => d.on(vault.rename(d.item(from), to)),
    cycle: () => { for (const state of ["syncing", "synced"]) tell("changed", { state }); },
    pulling: ({ added = [], deleted = [], modified = [] } = {}) => tell("pulling", { before: "a1", target: "b2", added, modified, deleted }),
    pulled: ({ added = [], deleted = [] } = {}, after = "b2") => tell("pulled", { changed: added, before: "a1", after, added, modified: [], deleted, at: 1 }),
    tell,
    rules: () => d.plugin.settings.rules,
    hidden: () => d.plugin.settings.hidden,
    recorded: async () => (await d.history()).filter(entry => entry.type === "rename").map(entry => entry.from + " > " + entry.to).reverse(),
  };
}

for (const [edition, coreOnly] of [["the Team edition", false], ["the core that Orbit in Obsidian Personal shares", true]]) {
  test("in " + edition + ", a folder renamed right after a sync cycle that pulled nothing keeps its rules and hidden lines and is recorded", async t => {
    const { d, rename, cycle, rules, hidden, recorded } = await renaming(t, { coreOnly, hidden: ["/OldSpecs/.claude"], files: { "OldSpecs/doc.md": "text", ".split-explorer": "/OldSpecs\n/Orig\n" } });
    cycle();
    await rename("OldSpecs", "Specs");
    assert.deepEqual(rules(), ["/Specs"]);
    assert.deepEqual(hidden(), ["/Specs/.claude"]);
    assert.deepEqual(await recorded(), ["OldSpecs > Specs"]);
    assert.equal(d.text(".split-explorer"), "/Specs\n/Orig\n");
  });

  test("in " + edition + ", renaming a folder there, back and there again within a minute keeps its rule on the last name and records each rename", async t => {
    const { rename, rules, recorded } = await renaming(t, { coreOnly });
    await rename("OldSpecs", "Specs");
    await rename("Specs", "OldSpecs");
    assert.deepEqual(rules(), ["/OldSpecs"]);
    await rename("OldSpecs", "Specs");
    assert.deepEqual(rules(), ["/Specs"]);
    assert.deepEqual(await recorded(), ["OldSpecs > Specs", "Specs > OldSpecs", "OldSpecs > Specs"]);
  });

  test("in " + edition + ", only the renames that a pull names are its own, up to the watcher's late echo; later the same rename is the member's", async t => {
    const { d, rename, pulling, pulled, rules, recorded } = await renaming(t, { coreOnly, rules: ["/Orig"], files: { "Orig/x.md": "x", "Drafts/y.md": "y" } });
    const moved = { deleted: ["Orig/x.md"], added: ["Moved/x.md"] };
    pulling(moved);
    await rename("Orig", "Moved");
    assert.deepEqual(rules(), ["/Orig"], "the pulled rename is an echo");
    await rename("Moved", "Orig");
    pulled(moved);
    await d.clock.advance(1);
    await rename("Orig", "Moved");
    assert.deepEqual(rules(), ["/Orig"], "the late echo is still one");
    await rename("Moved", "Orig");
    await d.clock.advance(10 * 60e3);
    await rename("Orig", "Moved");
    assert.deepEqual(rules(), ["/Moved"]);
    assert.deepEqual((await recorded()).at(-1), "Orig > Moved");
  });
}

test("a rename that the pull in progress applies writes no rule, hidden line or history entry", async t => {
  const { d, rename, pulling, rules, hidden, recorded } = await renaming(t, { hidden: ["/OldSpecs/.claude"], files: { "OldSpecs/doc.md": "text", ".split-explorer": "/OldSpecs\n" } });
  pulling(specs);
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/OldSpecs"]);
  assert.deepEqual(hidden(), ["/OldSpecs/.claude"]);
  assert.deepEqual(await recorded(), []);
  assert.equal(d.text(".split-explorer"), "/OldSpecs\n");
});

test("a file rename that the pull in progress applies is recognized by its own two paths", async t => {
  const { rename, pulling, rules, recorded } = await renaming(t, { rules: ["/Specs/draft.md"], files: { "Specs/draft.md": "text" } });
  pulling({ deleted: ["Specs/draft.md"], added: ["Specs/doc.md"] });
  await rename("Specs/draft.md", "Specs/doc.md");
  assert.deepEqual(rules(), ["/Specs/draft.md"]);
  assert.deepEqual(await recorded(), []);
});

test("a rename on this device during a pull of other paths is followed", async t => {
  const { rename, pulling, rules, recorded } = await renaming(t);
  pulling({ ...elsewhere, modified: ["OldSpecs/doc.md"] });
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/Specs"]);
  assert.deepEqual(await recorded(), ["OldSpecs > Specs"]);
});

test("after a pull has landed, a rename of a path it did not name is followed at once and saved", async t => {
  const { d, rename, pulling, pulled, cycle, rules } = await renaming(t, { rules: ["/Drafts"], files: { "OldSpecs/doc.md": "text", "Drafts/y.md": "y" } });
  pulling(specs);
  await rename("OldSpecs", "Specs");
  pulled(specs);
  cycle();
  await rename("Drafts", "NewSpecs");
  assert.deepEqual(rules(), ["/NewSpecs"]);
  await d.settle();
  await d.restart();
  assert.deepEqual(rules(), ["/NewSpecs"]);
});

test("a folder rename is a pull's own only when every file the pull removes there arrives under the new name", async t => {
  const { rename, pulling, rules } = await renaming(t);
  pulling({ deleted: ["OldSpecs/doc.md", "OldSpecs/gone.md"], added: ["Specs/doc.md"] });
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/Specs"]);
});

for (const [what, wait, begin] of [
  ["a pull that Orbit Sync announced as done holds back its own renames for two more seconds", 2000, ({ pulling, pulled }) => { pulling(specs); pulled(specs); }],
  ["a pull whose end Orbit Sync never announces holds back its renames for one minute at most", 60_000, ({ pulling }) => pulling(specs)],
]) test(what + ", then renames are followed again", async t => {
  const made = await renaming(t);
  const { d, rename, rules, recorded } = made;
  begin(made);
  await d.clock.advance(wait);
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/OldSpecs"]);
  await rename("Specs", "OldSpecs");
  await d.clock.advance(1);
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/Specs"]);
  assert.deepEqual((await recorded()).at(-1), "OldSpecs > Specs");
});

test("paths are matched without regard to case, as the file system of the vault may store them", async t => {
  const { rename, pulling, rules, recorded } = await renaming(t);
  pulling({ deleted: ["oldspecs/doc.md"], added: ["specs/doc.md"] });
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/OldSpecs"]);
  assert.deepEqual(await recorded(), []);
});

test("the next pull replaces the paths of a pull whose end was never announced", async t => {
  const { rename, pulling, rules } = await renaming(t);
  pulling(specs);
  pulling(elsewhere);
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/Specs"]);
});

test("a pull that failed holds back none of the renames it had announced: its end closes it by the head it started from", async t => {
  const { rename, pulling, pulled, rules, recorded } = await renaming(t);
  pulling(specs);
  pulled({}, "a1");
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/Specs"]);
  assert.deepEqual(await recorded(), ["OldSpecs > Specs"]);
});

test("a pull announced without path lists holds back no rename", async t => {
  const { rename, tell, rules } = await renaming(t);
  tell("pulling");
  await rename("OldSpecs", "Specs");
  assert.deepEqual(rules(), ["/Specs"]);
});

test("Split View listens for Orbit Sync's pull announcements only, not for its cycle state", async t => {
  const { d } = await renaming(t);
  const listeners = name => (d.app.workspace._["orbit-sync:" + name] ?? []).length;
  assert.deepEqual(["pulling", "pulled", "pull-finished", "changed"].map(listeners), [1, 1, 0, 0]);
});
