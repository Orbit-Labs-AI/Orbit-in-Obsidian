import { test } from "node:test";
import assert from "node:assert/strict";

import { createDevice } from "./helpers/lifecycle-devices.mjs";

const REGISTRY = "Attachments/清单.json";
const DECLARATION = JSON.stringify({ version: 1, registries: [{ id: "attachments", path: REGISTRY, format: "teamhub-attachments" }] });
const row = (path, notes = []) => ({ path, sha256: "00", bytes: 3, kind: "original", original_names: [path.split("/").at(-1)], source: "s", registered: "2026-12-01", tags: ["kept"], related_notes: notes });
const manifest = rows => JSON.stringify({ version: 1, assets: rows }, null, 2) + "\n";
const rowsOf = device => JSON.parse(device.textOf(REGISTRY)).assets;

async function maintainer(t, { files = {}, sync = null, git = null, pace } = {}) {
  const device = createDevice({ login: "maint", admins: ["maint"], sync, git, pace, files: { "Tools/obsidian/registries.json": DECLARATION, [REGISTRY]: manifest([row("Attachments/old.png")]), "Attachments/old.png": "png", ...files } });
  t.after(() => device.dispose());
  return device.start();
}
test("a pulled registry keeps its notes while the new files are still missing from the index", async t => {
  const device = await maintainer(t), note = "Notes/new.md", picture = "Attachments/new.png";
  const pulled = manifest([row(picture, [note]), row("Attachments/old.png", [note])]);
  device.put(REGISTRY, pulled);
  device.put(note, "![](../Attachments/new.png) ![](../Attachments/old.png)", { indexed: false });
  device.put(picture, "png", { indexed: false });
  const monitor = device.service.monitor(), { adapter } = device.vault, { exists } = adapter;
  t.mock.method(adapter, "exists", async name => name === note || name === picture ? false : exists(name));
  for (const path of [note, picture]) {
    const { registries: [registry] } = await monitor.health({ refresh: true });
    assert.deepEqual([registry.state, registry.reason], ["pending", "index"]);
    assert.ok(monitor.retryTimer);
    assert.equal(device.textOf(REGISTRY), pulled);
    device.indexFile(path);
  }
  assert.equal((await monitor.health({ refresh: true })).registries[0].state, "current");
  assert.equal(device.textOf(REGISTRY), pulled);
  device.drop(note);
  assert.equal((await monitor.health({ refresh: true })).registries[0].state, "updated");
  assert.deepEqual(rowsOf(device).map(item => item.related_notes), [[], []]);
});

test("the registry follows a moved picture only once Obsidian has read the links, so that every note that shows it is listed", async t => {
  const note = "Notes/new.md", moved = "Attachments/new.png";
  const device = await maintainer(t, { pace: 100 }), monitor = device.service.monitor(), registry = device.textOf(REGISTRY);
  await device.vault.rename(device.file("Attachments/old.png"), moved);
  device.put(note, "![](../Attachments/new.png)");
  device.forgetLinks(note);
  const pass = () => monitor.settleRegistries({ cause: "pass:test", write: true, parse: ["Notes/other.md"] });
  const [unread] = await pass();
  assert.deepEqual([unread.state, unread.reason, device.textOf(REGISTRY)], ["pending", "index", registry]);
  device.readLinks();
  assert.equal((await pass())[0].state, "updated");
  assert.deepEqual(rowsOf(device).map(item => [item.path, item.related_notes]), [[moved, [note]]]);
});

function onDiskThatIgnoresCase(device) {
  const { adapter } = device.vault, { exists, stat } = adapter;
  const spelled = async path => {
    for (const known of device.paths()) for (let at = known; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) if (at.toLowerCase() === path.toLowerCase()) return at;
    return path;
  };
  Object.assign(adapter, { exists: async path => exists(await spelled(path)), stat: async path => stat(await spelled(path)) });
}
const renamedOutside = (device, from, to) => {
  const files = device.paths().filter(path => path === from || path.startsWith(from + "/")).map(path => [path, device.textOf(path)]);
  for (const [path] of files) device.drop(path);
  for (const [path, text] of files) device.put(to + path.slice(from.length), text);
};
const NOTE = "Notes/plan.md", PICTURE = "Attachments/shots/one.png";
for (const [what, from, to] of [["page", NOTE, "Notes/Plan.md"], ["folder of pages", "Notes", "notes"], ["picture", PICTURE, "Attachments/shots/One.png"], ["folder of pictures", "Attachments/shots", "Attachments/Shots"]]) {
  for (const [how, rename] of [["in Obsidian", device => device.vault.rename(device.file(from), to)], ["outside Obsidian", device => renamedOutside(device, from, to)]]) {
    test("the registry follows a " + what + " that was renamed " + how + " only in letter case, where the disk still answers for the old name", async t => {
      const now = path => (path === from || path.startsWith(from + "/") ? to + path.slice(from.length) : path);
      const device = await maintainer(t, { files: { [REGISTRY]: manifest([row(PICTURE, [NOTE])]), [NOTE]: "![](../Attachments/shots/one.png)", [PICTURE]: "png" } }), monitor = device.service.monitor();
      onDiskThatIgnoresCase(device);
      await rename(device);
      const { registries: [registry] } = await monitor.health({ refresh: true });
      assert.deepEqual([registry.state, registry.reason], ["updated", undefined]);
      assert.deepEqual(rowsOf(device).map(item => [item.path, item.related_notes]), [[now(PICTURE), [now(NOTE)]]]);
      await device.vault.rename(device.file(now(PICTURE)), "Attachments/two.png");
      device.put(now(NOTE), "![](../Attachments/two.png)");
      await monitor.health({ refresh: true });
      assert.deepEqual(rowsOf(device).map(item => [item.path, item.related_notes]), [["Attachments/two.png", [now(NOTE)]]], "and every later rename");
    });
  }
}

test("a page that uses a registered file only in a wikilink or in Obsidian's short form is not listed, and the registry stays as the team's tool wrote it", async t => {
  const files = { "Notes/markdown.md": "![](../Attachments/old.png)\n", "Notes/wiki.md": "![[Attachments/old.png]]\n", "Notes/short.md": "![](old.png)\n" };
  const byTool = manifest([row("Attachments/old.png", ["Notes/markdown.md"])]), device = await maintainer(t, { files: { ...files, [REGISTRY]: byTool } });
  const settle = () => device.service.monitor().settleRegistries({ cause: "pass:vault", write: true, parse: Object.keys(files) });
  assert.equal((await settle())[0].state, "current");
  assert.equal(device.textOf(REGISTRY), byTool);
  device.put(REGISTRY, manifest([row("Attachments/old.png", Object.keys(files))]));
  assert.equal((await settle())[0].state, "updated");
  assert.equal(device.textOf(REGISTRY), byTool);
  assert.deepEqual((await device.service.scan()).findings.filter(({ type }) => type === "orphan-attachment"), []);
  device.drop("Notes/markdown.md");
  assert.deepEqual((await device.service.scan()).findings.filter(({ type }) => type === "orphan-attachment"), [], "the file is still in use");
});

function registerBeforeEachWrite(device, times) {
  let count = 0;
  device.gate.faults.before("process", { path: REGISTRY, times }, () => {
    const added = "Attachments/added-" + ++count + ".png";
    device.put(added, "png");
    device.put(REGISTRY, manifest([...rowsOf(device), row(added)]));
  });
}

test("the registry repair keeps a row that another writer registers right before it writes, and plans again", async t => {
  const device = await maintainer(t);
  await device.vault.rename(device.file("Attachments/old.png"), "Attachments/new.png");
  registerBeforeEachWrite(device, 1);
  const [entry] = await device.service.monitor().settleRegistries({ cause: "pass:test", write: true });
  assert.equal(entry.state, "updated");
  assert.deepEqual(rowsOf(device).map(item => item.path), ["Attachments/added-1.png", "Attachments/new.png"]);
});

test("a registry that keeps changing is left alone, reported as waiting, and repaired later with everything the first try had to do", async t => {
  const device = await maintainer(t, { files: { "Notes/a.md": "# A\n" } }), monitor = device.service.monitor();
  await monitor.health({ refresh: true });
  await device.vault.rename(device.file("Attachments/old.png"), "Attachments/new.png");
  await device.vault.modify(device.file("Notes/a.md"), "# A\n![](../Attachments/new.png)\n");
  registerBeforeEachWrite(device, 2);
  const busy = await monitor.health({ refresh: true });
  assert.deepEqual([busy.registries[0].state, busy.registries[0].reason], ["pending", "changed"]);
  assert.deepEqual(rowsOf(device).map(item => item.path), ["Attachments/old.png", "Attachments/added-1.png", "Attachments/added-2.png"]);
  assert.ok(monitor.retryTimer, "it is tried again by itself");
  assert.equal((await monitor.log({})).entries.length, 0, "nothing was written, so nothing is logged");
  const later = await monitor.health({ refresh: true });
  assert.equal(later.registries[0].state, "updated");
  assert.deepEqual(rowsOf(device).find(item => item.path === "Attachments/new.png").related_notes, ["Notes/a.md"]);
  assert.equal(rowsOf(device).length, 3);
});

test("the registry repair looks at Orbit Sync again right before it writes", async t => {
  let behind = 0;
  const device = await maintainer(t, { sync: { readTeamFile: async () => DECLARATION, status: () => ({ behind, waitingMerge: [], conflicts: 0 }) } });
  await device.vault.rename(device.file("Attachments/old.png"), "Attachments/new.png");
  const before = device.textOf(REGISTRY);
  device.gate.faults.after("read", { path: REGISTRY }, () => { behind = 1; });
  const health = await device.service.monitor().health({ refresh: true });
  assert.deepEqual([health.registries[0].state, health.registries[0].reason], ["pending", "sync-behind"]);
  assert.equal(device.textOf(REGISTRY), before);
});

test("a registry keeps the notes of its rows while the commits that moved them are unread, and names their new places afterwards", async t => {
  const sha = n => String(n).repeat(40), change = (status, path, oldPath = "") => ({ status, path, oldPath, oldBlob: "", newBlob: sha(7) });
  const history = [{ sha: sha(1), login: "bob", email: "", at: 1, changes: [change("A", "Notes/a.md")] }], { blobs, upstream, dispose } = { blobs: async () => new Map(), upstream: async () => null, dispose() {} };
  let answers = true;
  const git = {
    blobs, upstream, dispose, available: async () => true, head: async () => history.at(-1).sha, isAncestor: async () => true,
    async changes(base) { if (!answers) throw new Error("git log timed out"); return history.slice(history.findIndex(commit => commit.sha === base) + 1); },
  };
  const link = "# A\n![](../Attachments/old.png)\n", device = await maintainer(t, { git, files: { "Notes/a.md": link, [REGISTRY]: manifest([row("Attachments/old.png", ["Notes/a.md"])]) } });
  const monitor = device.service.monitor(), before = device.textOf(REGISTRY);
  device.drop("Notes/a.md");
  device.put("Work/a.md", link);
  history.push({ sha: sha(2), login: "bob", email: "", at: 2, changes: [change("R", "Work/a.md", "Notes/a.md")] });
  answers = false;
  await device.moves.refresh();
  const [waiting] = await monitor.settleRegistries({ cause: "pass:test", write: true });
  assert.deepEqual([waiting.state, waiting.reason, waiting.findings], ["pending", "commits-unread", []]);
  assert.equal(device.textOf(REGISTRY), before);
  answers = true;
  const [entry] = await monitor.settleRegistries({ cause: "pass:test", write: true });
  assert.deepEqual([entry.state, rowsOf(device)[0].related_notes], ["updated", ["Work/a.md"]]);
});
