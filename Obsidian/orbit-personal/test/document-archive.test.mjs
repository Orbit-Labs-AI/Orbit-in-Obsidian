import test from "node:test";
import assert from "node:assert/strict";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createDevice } from "./helpers/files-device.mjs";

const MONTH = "Archive/2026-11";
const DEVICE = "11111111-1111-4111-8111-111111111111";
const RECORDS = `Orbit/data/state/lifecycle-ops--${DEVICE}.json`;

const task = async (d, title, values) => (await d.request({ operation: "task.create", values: { title, ...values } })).id;
const isPutAway = (d, id) => d.records.workspaceService.get(id).values.archived === true;
const choice = async (d, title, notes) => (await d.request({ operation: "choice.create", title, options: [{ label: "A" }, { label: "B" }], links: { notes } })).id;
const statusOf = (d, id) => d.records.choiceService.get(id).status;
const archive = (d, ...paths) => d.request({ operation: "lifecycle.archive", paths });
const restore = (d, args) => d.request({ operation: "lifecycle.restore", ...args });
const linkedFrom = (d, path) => {
  const { metadataCache } = d.app, { links = [], embeds = [] } = metadataCache.getCache(path);
  return [...links, ...embeds].map(({ link }) => metadataCache.getFirstLinkpathDest(decodeURI(link.split("#")[0]), path)?.path).filter(Boolean).sort();
};

test("a quit in the middle of an archive leaves pages that can be restored, and only the tasks of the moved pages go with them", async t => {
  const d = await createDevice(t, { files: { "Notes/A.md": "a", "Notes/B.md": "b" } });
  const [ofA, ofB, ofBoth] = [await task(d, "A", { note: "Notes/A.md" }), await task(d, "B", { note: "Notes/B.md" }), await task(d, "Both", { note: "Notes/A.md", links: ["Notes/B.md"] })];
  const hold = d.faults.hold("rename", { path: "Notes/B.md" });
  d.records.api.lifecycle.apply({ paths: ["Notes/A.md", "Notes/B.md"] }).catch(() => {});
  await d.on(hold.reached);
  await d.restart();
  assert.deepEqual(d.paths(), [`${MONTH}/A.md`, "Notes/B.md"]);
  assert.deepEqual([ofA, ofB, ofBoth].map(id => isPutAway(d, id)), [true, false, false]);
  assert.deepEqual(d.notices(), ["Archiving was interrupted, so these stayed where they are: Notes/B.md"]);
  assert.equal((await restore(d, { path: `${MONTH}/A.md` })).applied, true);
  assert.deepEqual(d.paths(), ["Notes/A.md", "Notes/B.md"]);
  assert.equal(isPutAway(d, ofA), false);
  await d.restart();
  assert.deepEqual(d.notices(), []);
});

test("a quit in the middle of a deletion deletes nothing more at the next start", async t => {
  const d = await createDevice(t, { files: { "Notes/A.md": "a", "Notes/B.md": "b" } });
  const ofB = await task(d, "B", { note: "Notes/B.md" });
  const hold = d.faults.hold("rename", { path: "Notes/B.md" });
  d.records.api.lifecycle.apply({ action: "delete", paths: ["Notes/A.md", "Notes/B.md"] }).catch(() => {});
  await d.on(hold.reached);
  await d.restart();
  assert.deepEqual(d.paths().filter(path => !path.startsWith(".trash/")), ["Notes/B.md"]);
  assert.equal(isPutAway(d, ofB), false);
  assert.deepEqual(d.notices(), ["Deleting was interrupted, so these stayed where they are: Notes/B.md"]);
});

test("a quit in the middle of a restore gives back what belongs to the pages that are back, and the rest can still be restored", async t => {
  const d = await createDevice(t, { files: { "Notes/A.md": "a", "Work/B.md": "b" } });
  const [ofA, ofB] = [await task(d, "A", { note: "Notes/A.md" }), await task(d, "B", { note: "Work/B.md" })];
  const { operationId } = await archive(d, "Notes/A.md", "Work/B.md");
  const hold = d.faults.hold("rename", { path: `${MONTH}/B.md` });
  d.records.api.lifecycle.restore({ operationId }).catch(() => {});
  await d.on(hold.reached);
  await d.restart();
  assert.deepEqual(d.paths(), [`${MONTH}/B.md`, "Notes/A.md"]);
  assert.deepEqual([ofA, ofB].map(id => isPutAway(d, id)), [false, true]);
  assert.deepEqual(d.notices(), [`Restoring was interrupted, so these are still in the archive: ${MONTH}/B.md`]);
  assert.deepEqual((await restore(d, { operationId })).restored, [{ from: `${MONTH}/B.md`, to: "Work/B.md" }]);
  assert.equal(isPutAway(d, ofB), false);
});

for (const [what, prepare, act] of [
  ["an archive", async () => {}, d => d.records.api.lifecycle.apply({ paths: ["Work/Plan", "Notes/A.md"] })],
  ["a restore", async d => { await archive(d, "Work/Plan", "Notes/A.md"); }, d => d.records.api.lifecycle.restore({ operationId: d.json(RECORDS)[0].id })],
]) test(`wherever a quit cuts ${what} off, no page is lost and one restore brings everything back`, async () => {
  const files = { "Work/Plan/Start.md": "[a](../../Notes/A.md)", "Work/Plan/sea.png": "sea", "Notes/A.md": "[start](../Work/Plan/Start.md) ![](../Work/Plan/sea.png)" };
  const ids = [];
  await everyCrash({
    start: async () => {
      let dispose;
      const d = await createDevice({ after: work => { dispose = work; } }, { files });
      ids.splice(0, 2, await task(d, "Start", { note: "Work/Plan/Start.md" }), await task(d, "Both", { note: "Notes/A.md", links: ["Work/Plan/Start.md"] }));
      await prepare(d);
      return Object.assign(d, { dispose: () => dispose() });
    },
    stages: ["before", "after"],
    run: act,
    check: async d => {
      const isHome = path => d.paths().includes(path);
      assert.equal(d.paths().length, 3);
      assert.deepEqual(ids.map(id => isPutAway(d, id)), [!isHome("Work/Plan/Start.md"), !isHome("Work/Plan/Start.md") && !isHome("Notes/A.md")]);
      for (const path of Object.keys(files)) if (!isHome(path)) await d.records.request({ operation: "lifecycle.restore", path });
      assert.deepEqual(d.paths(), Object.keys(files).sort());
      assert.deepEqual(ids.map(id => isPutAway(d, id)), [false, false]);
      await d.app.metadataCache.flush();
      assert.deepEqual(linkedFrom(d, "Notes/A.md"), ["Work/Plan/Start.md", "Work/Plan/sea.png"]);
      assert.deepEqual(linkedFrom(d, "Work/Plan/Start.md"), ["Notes/A.md"]);
    },
  });
});

test("a page that cannot be moved is named, and the others are archived and can be restored", async t => {
  const d = await createDevice(t, { files: { "Notes/A.md": "a", "Notes/B.md": "b", "Notes/C.md": "c" } });
  d.faults.fail("rename", { path: "Notes/B.md", code: "EBUSY" });
  const done = await archive(d, "Notes/A.md", "Notes/B.md", "Notes/C.md");
  assert.deepEqual(done.moves.map(move => move.from), ["Notes/A.md", "Notes/C.md"]);
  assert.deepEqual(done.failed.map(({ path }) => path), ["Notes/B.md"]);
  assert.equal((await restore(d, { operationId: done.operationId })).restored.length, 2);
  assert.deepEqual(d.paths(), ["Notes/A.md", "Notes/B.md", "Notes/C.md"]);
});

test("an archive in which nothing could be moved says so and leaves no record", async t => {
  const d = await createDevice(t, { files: { "Notes/A.md": "a" }, language: "zh-CN" });
  const ofA = await task(d, "A", { note: "Notes/A.md" });
  d.faults.fail("rename", { path: "Notes/A.md", code: "EBUSY" });
  await assert.rejects(archive(d, "Notes/A.md"), /^Error: Notes\/A\.md 没有归档：/);
  assert.equal(isPutAway(d, ofA), false);
  assert.deepEqual(d.json(RECORDS), []);
});

test("an archived folder stays one folder, with its links and pictures, and comes back as it was", async t => {
  const files = {
    "Work/Plan/Start.md": "[details](parts/Details.md) ![](parts/sea.png)", "Work/Plan/parts/Details.md": "[start](../Start.md)",
    "Work/Plan/parts/sea.png": "sea", "Work/Start.md": "another start", "Work/Other.md": "[[Plan/Start]]",
  };
  const d = await createDevice(t, { files });
  const done = await archive(d, "Work/Plan", "Work/Plan/Start.md", "Work/Start.md");
  assert.deepEqual(d.paths(), [`${MONTH}/Plan/Start.md`, `${MONTH}/Plan/parts/Details.md`, `${MONTH}/Plan/parts/sea.png`, `${MONTH}/Start.md`, "Work/Other.md"]);
  assert.equal(d.item("Work/Plan"), null);
  await d.settle();
  assert.deepEqual(linkedFrom(d, `${MONTH}/Plan/Start.md`), [`${MONTH}/Plan/parts/Details.md`, `${MONTH}/Plan/parts/sea.png`]);
  assert.equal((await restore(d, { operationId: done.operationId })).restored.length, 4);
  assert.deepEqual(Object.fromEntries(d.paths().map(path => [path, d.text(path)])), files);
});

test("two pages of one name go into the archive under names of their own", async t => {
  const d = await createDevice(t, { files: { "A/Log.md": "a", "B/Log.md": "b", [`${MONTH}/Log.md`]: "older" } });
  await archive(d, "A/Log.md", "B/Log.md");
  assert.deepEqual(d.paths().map(path => [path, d.text(path)]), [[`${MONTH}/Log-2.md`, "a"], [`${MONTH}/Log-3.md`, "b"], [`${MONTH}/Log.md`, "older"]]);
});

test("the relative links of an archived page keep leading to the same files, and a restore gives the page back as it was", async t => {
  const text = "[next](./Next.md#part) ![](../img/sea%20side.png) ![[../img/sky.png|300]] [gone](Gone.md)\n";
  const d = await createDevice(t, { files: { "Notes/Page.md": text, "Notes/Next.md": "next", "img/sea side.png": "sea", "img/sky.png": "sky" } });
  const { operationId } = await archive(d, "Notes/Page.md");
  await d.settle();
  assert.deepEqual(linkedFrom(d, `${MONTH}/Page.md`), ["Notes/Next.md", "img/sea side.png", "img/sky.png"]);
  await restore(d, { operationId });
  assert.equal(d.text("Notes/Page.md"), text);
});

test("links written in the archive keep their targets when the page comes back", async t => {
  const d = await createDevice(t, { files: { "Notes/Page.md": "[next](Next.md)", "Notes/Next.md": "next", "Notes/More.md": "more" } });
  const { operationId } = await archive(d, "Notes/Page.md");
  d.disk.outside.write(`${MONTH}/Page.md`, "[more](../../Notes/More.md)\n" + d.text(`${MONTH}/Page.md`));
  await d.settle();
  await restore(d, { operationId });
  await d.settle();
  assert.deepEqual(linkedFrom(d, "Notes/Page.md"), ["Notes/More.md", "Notes/Next.md"]);
});

test("links to an archived page in other notes stay as they are and work again after the restore", async t => {
  const d = await createDevice(t, { files: { "Notes/Page.md": "p", "Notes/Index.md": "[page](Page.md) [[Notes/Page]] [[Page]]" } });
  const { operationId } = await archive(d, "Notes/Page.md");
  assert.equal(d.text("Notes/Index.md"), "[page](Page.md) [[Notes/Page]] [[Page]]");
  await restore(d, { operationId });
  await d.settle();
  assert.equal(d.app.metadataCache.resolvedLinks["Notes/Index.md"]["Notes/Page.md"], 3);
});

test("a choice that was put away before the archive stays away after the restore", async t => {
  const d = await createDevice(t, { files: { "Notes/Page.md": "p" } });
  const [open, away] = [await choice(d, "Open", ["Notes/Page.md"]), await choice(d, "Away", ["Notes/Page.md"])];
  await d.request({ operation: "choice.archive", id: away });
  const { operationId } = await archive(d, "Notes/Page.md");
  assert.deepEqual([statusOf(d, open), statusOf(d, away)], ["archived", "archived"]);
  await restore(d, { operationId });
  assert.deepEqual([statusOf(d, open), statusOf(d, away)], ["open", "archived"]);
});

test("a task and a choice go only with the last of their pages, and come back with the first one", async t => {
  const d = await createDevice(t, { files: { "Plan/a.md": "a", "Other/b.md": "b" } });
  const both = await task(d, "Both", { note: "Plan/a.md", links: ["Other/b.md"] }), pick = await choice(d, "Both", ["Plan/a.md", "Other/b.md"]);
  const state = () => [isPutAway(d, both), statusOf(d, pick)];
  await archive(d, "Plan/a.md");
  await d.settle();
  assert.deepEqual(state(), [false, "open"]);
  await archive(d, "Other/b.md");
  await d.settle();
  assert.deepEqual(state(), [true, "archived"]);
  await restore(d, { path: "Plan/a.md" });
  assert.deepEqual(state(), [false, "open"]);
  await d.records.workspaceService.updateTask(both, { archived: true });
  await restore(d, { path: "Other/b.md" });
  assert.equal(isPutAway(d, both), true);
});

test("restoring one page of an archive brings only that page and what belongs to it", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", "P/b.md": "b", "P/c.md": "c" } });
  const [ofA, ofB] = [await task(d, "A", { note: "P/a.md" }), await task(d, "B", { note: "P/b.md" })];
  const { operationId } = await archive(d, "P");
  assert.deepEqual((await restore(d, { path: `${MONTH}/P/a.md` })).restored, [{ from: `${MONTH}/P/a.md`, to: "P/a.md" }]);
  assert.deepEqual([ofA, ofB].map(id => isPutAway(d, id)), [false, true]);
  assert.deepEqual((await restore(d, { operationId })).restored.map(move => move.to), ["P/b.md", "P/c.md"]);
  assert.deepEqual(d.paths(), ["P/a.md", "P/b.md", "P/c.md"]);
  assert.equal(isPutAway(d, ofB), false);
});

test("a page archived, restored and archived again can be restored from its path", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", "P/b.md": "b" } });
  await archive(d, "P/a.md", "P/b.md");
  await restore(d, { path: "P/a.md" });
  await archive(d, "P/a.md");
  assert.deepEqual((await restore(d, { path: "P/a.md" })).restored, [{ from: `${MONTH}/a.md`, to: "P/a.md" }]);
});

test("a page moved out of the archive by hand brings its tasks and choices back, and one moved within the archive can still be restored", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", "P/b.md": "b" } });
  const [ofA, ofB, pick] = [await task(d, "A", { note: "P/a.md" }), await task(d, "B", { note: "P/b.md" }), await choice(d, "A", ["P/a.md"])];
  const { operationId } = await archive(d, "P/a.md", "P/b.md");
  await d.on(d.app.vault.createFolder("Archive/Projects"));
  await d.on(d.app.vault.rename(d.item(`${MONTH}/b.md`), "Archive/Projects/b.md"));
  await d.on(d.app.vault.rename(d.item(`${MONTH}/a.md`), "P/again.md"));
  await d.settle();
  assert.deepEqual([isPutAway(d, ofA), statusOf(d, pick), isPutAway(d, ofB)], [false, "open", true]);
  assert.deepEqual((await restore(d, { operationId })).restored, [{ from: "Archive/Projects/b.md", to: "P/b.md" }]);
  assert.equal(isPutAway(d, ofB), false);
});

test("a page brought back from the trash, or out of the archive by another program, brings its tasks and choices back, and a new page of that name does not", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", "P/b.md": "b", "P/c.md": "c", "P/d.md": "d" } }), outside = d.disk.outside;
  const [ofA, ofB, ofC, ofD, pick] = [await task(d, "A", { note: "P/a.md" }), await task(d, "B", { note: "P/b.md" }), await task(d, "C", { note: "P/c.md" }), await task(d, "D", { note: "P/d.md" }), await choice(d, "A", ["P/a.md"])];
  const pickD = await choice(d, "D", ["P/d.md"]), state = () => [isPutAway(d, ofA), statusOf(d, pick), isPutAway(d, ofB), isPutAway(d, ofC), isPutAway(d, ofD)];
  await d.request({ operation: "document.delete", paths: ["P/a.md", "P/b.md"] });
  await archive(d, "P/c.md", "P/d.md");
  await d.settle();
  assert.deepEqual(state(), [true, "archived", true, true, true]);
  outside.rename(".trash/a.md", "P/a.md");
  outside.write("P/b.md", "a new page");
  outside.rename(`${MONTH}/c.md`, "P/c.md");
  await d.settle();
  assert.deepEqual(state(), [false, "open", true, false, true]);
  d.end();
  outside.rename(`${MONTH}/d.md`, "P/d.md");
  await d.restart();
  assert.deepEqual([...state(), statusOf(d, pickD)], [false, "open", true, false, false, "open"]);
  await d.on(d.records.workspaceService.updateTask(ofD, { archived: true }));
  await d.restart();
  assert.equal(isPutAway(d, ofD), true, "what comes back once stays as the person leaves it");
});

test("of two pages that were deleted at one place, the one that comes back brings only its own tasks, as often as it comes back", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "first" } }), remove = () => d.request({ operation: "document.delete", paths: ["P/a.md"] });
  const ofFirst = await task(d, "First", { note: "P/a.md" });
  await remove();
  await d.settle();
  await d.on(d.app.vault.create("P/a.md", "second"));
  const ofSecond = await task(d, "Second", { note: "P/a.md" }), state = () => [isPutAway(d, ofFirst), isPutAway(d, ofSecond)];
  await d.settle();
  await remove();
  await d.settle();
  const first = d.disk.paths().find(path => path.startsWith(".trash/") && d.text(path) === "first");
  d.disk.outside.rename(first, "P/a.md");
  await d.settle();
  assert.deepEqual(state(), [false, true]);
  await d.restart();
  assert.deepEqual(state(), [false, true]);
  await remove();
  await d.settle();
  assert.deepEqual(state(), [true, true]);
  d.disk.outside.rename(d.disk.paths().find(path => path.startsWith(".trash/") && d.text(path) === "first"), "P/a.md");
  await d.settle();
  assert.deepEqual(state(), [false, true]);
});

test("a relative link that was typed and not saved yet still leads to its page from the archive", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a\n", "P/b.md": "b" } }), leaf = d.app.workspace.getLeaf("tab");
  await d.on(leaf.openFile(d.item("P/a.md"), { state: { mode: "source", source: true } }));
  leaf.view.editor.setValue("a\n[b](b.md)\n");
  await archive(d, "P/a.md");
  await d.settle();
  assert.equal(d.text(`${MONTH}/a.md`), "a\n[b](../../P/b.md)\n");
});

test("each device keeps its own archive records, and restores what another device or an earlier version archived", async t => {
  const earlier = JSON.stringify([{ id: "e1", action: "archive", at: "2026-10-01T00:00:00.000Z", moves: [{ from: "P/a.md", to: "Archive/2026-10/a.md" }], archivedTasks: [], archivedChoices: [] }]);
  const other = JSON.stringify([{ id: "o1", action: "archive", at: "2026-10-02T00:00:00.000Z", moves: [{ from: "P/b.md", to: "Archive/2026-10/b.md" }], tasks: [], choices: [], roots: [{ from: "P/b.md", to: "Archive/2026-10/b.md" }] }]);
  const [old, theirs] = ["Orbit/data/state/lifecycle-ops.json", "Orbit/data/state/lifecycle-ops--22222222-2222-4222-8222-222222222222.json"];
  const d = await createDevice(t, { files: { "Archive/2026-10/a.md": "a", "P/c.md": "c", [old]: earlier } });
  await archive(d, "P/c.md");
  d.disk.outside.write("Archive/2026-10/b.md", "b");
  d.disk.outside.write(theirs, other);
  await d.settle();
  assert.equal((await restore(d, { path: "P/a.md" })).applied, true);
  assert.equal((await restore(d, { path: "P/b.md" })).applied, true);
  assert.deepEqual([d.text(old), d.text(theirs)], [earlier, other]);
  assert.equal(d.json(RECORDS).length, 3);
});

test("the first of more than a hundred archives can still be restored", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", "P/b.md": "b" } });
  await archive(d, "P/a.md");
  const [first] = d.json(RECORDS);
  const later = Array.from({ length: 150 }, (_, n) => ({ ...first, id: `later-${n}`, at: `2026-12-01T00:${String(n % 60).padStart(2, "0")}:00.000Z`, moves: [{ from: `X/${n}.md`, to: `Archive/X/${n}.md` }], roots: [] }));
  await d.on(d.app.vault.adapter.write(RECORDS, JSON.stringify([first, ...later])));
  await archive(d, "P/b.md");
  assert.equal((await restore(d, { path: "P/a.md" })).applied, true);
});

test("archive records that cannot be read are kept beside the new ones", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", [RECORDS]: "[{\"id\": \"cut" } });
  await archive(d, "P/a.md");
  assert.equal(d.json(RECORDS).length, 1);
  const kept = d.storePaths().find(path => path.startsWith(`${RECORDS}.unreadable-`));
  assert.equal(d.text(kept), "[{\"id\": \"cut");
});

test("only live pages can be archived, and only into the archive", async t => {
  const d = await createDevice(t, { files: { "归档/old.md": "old", "P/a.md": "a", "P/b.md": "b" } });
  await assert.rejects(archive(d, "归档/old.md"), /already in the archive/);
  await assert.rejects(d.request({ operation: "lifecycle.archive", paths: ["P/a.md"], to: "Elsewhere" }), /inside the archive/);
  assert.deepEqual((await archive(d, "归档/old.md", "P/a.md")).moves.map(move => move.from), ["P/a.md"]);
  assert.deepEqual((await d.request({ operation: "lifecycle.archive", paths: ["P/b.md"], to: "归档/2026" })).moves, [{ from: "P/b.md", to: "归档/2026/b.md" }]);
});

test("a deletion that leaves the page where it is says so, and its task stays", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a" } });
  const id = await task(d, "A", { note: "P/a.md" });
  d.app.fileManager.trashFile = async () => false;
  await assert.rejects(d.request({ operation: "document.delete", paths: ["P/a.md"] }), /P\/a\.md was not deleted: Obsidian has not finished this\./);
  assert.equal(isPutAway(d, id), false);
});

test("a deleted folder goes to the trash that Obsidian is set to use, in one piece and with what is typed in its open note", async t => {
  const d = await createDevice(t, { files: { "P/a.md": "a", "P/deep/b.md": "b" } });
  const leaf = d.app.workspace.getLeaf("tab");
  await d.on(leaf.openFile(d.item("P/a.md"), { state: { mode: "source", source: true } }));
  leaf.view.editor.setValue("a, and more");
  const done = await d.request({ operation: "document.delete", paths: ["P"] });
  assert.deepEqual(done.moves, [{ from: "P/a.md", to: "" }, { from: "P/deep/b.md", to: "" }]);
  assert.deepEqual(d.paths().map(path => [path, d.text(path)]), [[".trash/P/a.md", "a, and more"], [".trash/P/deep/b.md", "b"]]);
});
