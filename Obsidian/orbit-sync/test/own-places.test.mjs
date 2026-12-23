import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { compose, createGitLab } from "../../orbit-testkit/index.mjs";

const json = value => JSON.stringify(value, null, 2) + "\n";
const page = title => ["---", "Author:", "  - alice", "Owner: alice", "---", "", "# " + title, ""].join("\n");
const SHARED = "Notes/Report.md", OWN = ["私有/Diary.md", "Local/Diary.md", "Scratch/Diary.md"];
const FILES = {
  "Tools/obsidian/sync.json": json({ schema: 1, maintainers: ["alice"], plugins: {} }),
  "Tools/obsidian/protection.json": json({ schema: 1, paths: [], allow: [], privateFolder: "Local" }),
  "Collaboration/store.json": json({ layout: 2 }),
  ".gitignore": "Scratch/\n", [SHARED]: page("Report"),
};

async function device(t, plugins, { privateFolder = "Local" } = {}) {
  let host;
  t.after(() => host?.dispose());
  host = await compose({ git: createGitLab(t, { files: FILES }), actor: "alice", plugins });
  const { clock, vault, app } = host;
  for (let s = 0; s < 30; s++) await clock.advance(1000);
  for (const path of OWN) {
    if (!vault.getAbstractFileByPath(path.split("/")[0])) await clock.until(vault.createFolder(path.split("/")[0]));
    await clock.until(vault.create(path, page("Diary")));
  }
  const sync = app.plugins.plugins["orbit-sync"];
  if (!plugins.includes("orbit-identity")) sync.configSync.privateFolder = async () => privateFolder;
  return { ...host, sync };
}

for (const plugins of [["orbit-identity", "orbit-sync"], ["orbit-sync"]]) {
  test(`the open tabs that go to the team name no page of the private folders or of a place that Git ignores (${plugins.join(" and ")})`, async t => {
    const { clock, vault, app, disk, sync } = await device(t, plugins);
    for (const path of [...OWN, SHARED]) await clock.until(app.workspace.getLeaf("tab").openFile(vault.getFileByPath(path), { active: true }));
    app.workspace.trigger("layout-change");
    for (let s = 0; s < 660; s += 5) await clock.advance(5000);
    const saved = await clock.until(sync.layoutSync.accountState()), text = disk.text(saved.path);
    assert.ok(text.includes(SHARED), "the shared page is among the saved tabs");
    assert.doesNotMatch(text, /Diary/);
  });

  test(`a page of a linked folder is left out of the saved tabs and never stops the saving of the others, even when an older build saved it (${plugins.join(" and ")})`, { skip: process.platform === "win32" && "uses symbolic links" }, async t => {
    const { clock, vault, app, disk, sync, git } = await device(t, plugins), outside = join(git.root, "outside"), far = "Linked/Far.md";
    mkdirSync(outside);
    writeFileSync(join(outside, "Far.md"), page("Far"));
    symlinkSync(outside, join(disk.base, "Linked"));
    const state = await clock.until(sync.layoutSync.accountState()), leaf = { id: "far", type: "leaf", state: { type: "markdown", state: { file: far } } };
    state.set("main", { main: { id: "main", type: "split", children: [{ id: "group", type: "tabs", children: [leaf] }] }, active: "" });
    await clock.until(state.flush());
    assert.ok(disk.text(state.path).includes(far));
    const { getLayout } = app.workspace;
    app.workspace.getLayout = function () { const layout = getLayout.call(this); layout.main.children.unshift(leaf); return layout; };
    await clock.until(app.workspace.getLeaf("tab").openFile(vault.getFileByPath(SHARED), { active: true }));
    app.workspace.trigger("layout-change");
    for (let s = 0; s < 660; s += 5) await clock.advance(5000);
    assert.ok(disk.text(state.path).includes(SHARED), "the shared page is among the saved tabs");
    assert.ok(!disk.text(state.path).includes(far), "the page of the linked folder is not");
  });

  test(`the shared diagnostics count a page that stays on this device without its name (${plugins.join(" and ")})`, async t => {
    const { clock, sync } = await device(t, plugins);
    const told = new Promise(resolve => {
      sync.log = Object.create(sync.log, { warn: { value: (event, data) => { if (event === "sync.notes-unsaved") resolve({ ...data }); } } });
    });
    sync.engine.announce("logPages", { level: "warn", event: "sync.notes-unsaved", paths: [...OWN, SHARED] });
    const { count, paths } = await clock.until(told);
    assert.deepEqual([count, ...paths], [4, SHARED]);
  });
}

test("without Orbit Identity nothing is said about any page while the private folder of the team is not known", async t => {
  const { clock, sync } = await device(t, ["orbit-sync"], { privateFolder: null });
  await assert.rejects(clock.until(sync.places.learn([SHARED])), { code: "NOT_READY" });
});
