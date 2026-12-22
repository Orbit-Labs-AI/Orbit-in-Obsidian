import { test } from "node:test";
import assert from "node:assert/strict";

import { createDevice } from "./helpers/lifecycle-devices.mjs";

const REGISTRY = "Attachments/清单.json";
const DECLARATION = JSON.stringify({ version: 1, registries: [{ id: "attachments", path: REGISTRY, format: "teamhub-attachments" }] });
const row = (path, notes = []) => ({ path, sha256: "00", bytes: 3, kind: "original", original_names: [path.split("/").at(-1)], source: "s", registered: "2026-12-01", tags: ["kept"], related_notes: notes });
const manifest = rows => JSON.stringify({ version: 1, assets: rows }, null, 2) + "\n";
const rowsOf = device => JSON.parse(device.textOf(REGISTRY)).assets;

async function maintainer(t, { files = {}, sync = null, git = null } = {}) {
  const device = createDevice({ login: "maint", admins: ["maint"], sync, git, files: { "Tools/obsidian/registries.json": DECLARATION, [REGISTRY]: manifest([row("Attachments/old.png")]), "Attachments/old.png": "png", ...files } });
  t.after(() => device.dispose());
  return device.start();
}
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
