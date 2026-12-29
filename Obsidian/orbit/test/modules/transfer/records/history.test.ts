import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { guardModule, privateFolder } from "../../../../src/contracts/guard.ts";
import { earlierNames, identityModule, identityReads, type IdentityReads } from "../../../../src/contracts/identity.ts";
import { tasks } from "../../../../src/contracts/task.ts";
import { taskModules } from "../../task/fixture.ts";
import { ensureFile, getFile, registeredFiles, type FileRegister } from "../../../../src/contracts/document.ts";
import { impact, moves, outcomes, restoreNote, retryMove } from "../../../../src/contracts/lifecycle.ts";
import { oldKinds, type OldKind } from "../../../../src/contracts/old-records.ts";
import { contract, implement, operation, shape, updateSettings, type Module } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { recordMigrator } from "../../../../src/modules/transfer/records/index.ts";
import { trackMoves } from "../../../../src/modules/transfer/records/moves.ts";
import { World } from "../../../kit/world/world.ts";
import { VaultDevice } from "../../document/harness.ts";
import { oldStore } from "./source.ts";

const name = { zh: "接管旧笔记", en: "Import old notes" };
const read = operation({ id: "earlier.run", feature: "transfer.import-records", name, what: name, does: "reach", imports: true,
  agent: "never", input: shape({}), says: () => "Import old notes" });
const of = contract({ id: "earlier", name, operations: { read }, points: [oldKinds] });
const lifecycle = modules.find(m => m.of.id === "lifecycle")!;

async function open(t: TestContext, store: string) {
  const { host, files, expected, reports, reads } = oldStore(store);
  const world = new World(), readers: OldKind[] = [];
  let register: FileRegister;
  const runner: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: {
    read: { async run(_, caller) {
      await recordMigrator({ ...host, ...trackMoves(host), file: path => register.keyOf(path, caller) ?? null }, caller, readers)({ edition: expected.edition, dryRun: false, missingFields: [] });
    } },
  } })) }) };
  const identity: Module = { of: identityModule, load: () => import("../../../../src/modules/identity/index.ts") };
  const guard: Module = { of: guardModule, load: () => import("../../../../src/modules/guard/index.ts") };
  const device = new VaultDevice(world, [lifecycle, runner, ...host.workspace === "team" ? [guard, identity, ...modules.filter(m => m.of.id === "access")] : [...taskModules]], "linwei");
  for (const [path, bytes] of files) if (/^(Docs|Archive)\/.+\.md$/.test(path)) device.vault.seed(path, bytes.toString());
  const base = device.setup();
  device.setup = () => ({ ...base, workspace: { kind: host.workspace, name: "History" }, environment: { role: "maintainer" } });
  const orbit = await device.open();
  t.after(() => device.close());
  register = await device.register();
  await world.finish(orbit.part("lifecycle").start());
  if (host.workspace === "solo") await world.finish(orbit.part("task").start());
  if (host.workspace === "team") await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  if (host.workspace === "team") await world.finish(orbit.part("identity").start());
  const stop = orbit.me.items(oldKinds, items => { readers.splice(0, readers.length, ...items.flatMap(item => item.code && ["document", "lifecycle", "identity", "task"].includes(item.module) ? [item.code] : [])); });
  t.after(stop);
  const run = () => world.finish(orbit.me.call(read, {}, { press: orbit.press() }));
  return { device, orbit, world, files, run, reports, host, reads };
}

test("historical member and weekly folders need matching maps and markers and grant no membership", { tags: ["identity.member-folders","transfer.import-records"] }, async t => {
  const { files, orbit, run, reports } = await open(t, "team-dev23");
  const member = "团队/成员与分工/林微 (@linwei)", weekly = "团队/进展汇报/周报/林微 (@linwei)";
  files.set("Agent/collaboration/member-folders/linwei.json", files.get("Collaboration/team/folders/linwei.json")!);
  const other = [...files.keys()].find(path => path.includes("(@chenmo)/orbit-member-folder.json"))!;
  files.set(other, Buffer.from(JSON.stringify({ ...JSON.parse(files.get(other)!.toString()), login: "linwei" })));
  await run();
  const row = orbit.me.get(earlierNames, "linwei")!;
  assert.deepEqual([row.own, row.weekly], [member, weekly]);
  assert.equal(reports.flatMap(report => report.private?.remarks ?? []).some(issue => issue.is === "folder" && issue.path?.includes("linwei")), false);
  const wrong = orbit.me.get(earlierNames, "chenmo")!;
  assert.ok(wrong.own === null || wrong.weekly === null);
  assert.ok(reports.some(report => [...report.remarks, ...report.private?.remarks ?? []].some(issue => issue.is === "folder")));
});

test("the old roster decorates a historical byline but grants no membership, signer or author status", { tags: ["identity.alias", "transfer.import-records"] }, async t => {
  const { orbit, run } = await open(t, "team-dev23");
  let identity: IdentityReads | undefined;
  const stop = orbit.me.items(identityReads, items => { identity = items[0]?.code; });
  t.after(stop);
  assert.ok(identity);
  const wrote = { by: { person: "gh-mayabrooks" }, old: { from: "team/member" }, device: null };
  await run();
  const earlier = identity.byline(wrote);
  assert.match(earlier.name, /Maya Brooks/);
  assert.equal(earlier.sure, "as-written");
  assert.equal(earlier.person, null);
  assert.equal(identity.author(wrote), null);
  assert.equal(identity.byline({ by: wrote.by, device: null }).person, null);
});

test("Team page history keeps the final name, deletion author and date, never deletes the restored page and does not finish a partial archive", { tags: ["document.move-tracking", "lifecycle.restore", "transfer.import-records"] }, async t => {
  const { device, orbit, world, files, run, reports } = await open(t, "team-dev23");
  const path = "Docs/已删除页面.md", final = "Docs/更名后页面.md", restored = "Docs/已恢复页面.md";
  await run();
  const gone = (await world.finish(orbit.me.call(getFile, { path }))).out;
  assert.equal(gone.is, "deleted");
  assert.equal(gone.by, "linwei");
  assert.equal(gone.at, "2026-09-12T11:00:00.000Z");
  const names = () => [...orbit.me.all(registeredFiles)].map(row => [row.path, row.gone]).sort();
  const archived = "Archive/2026-09-12-归档/Docs/已归档页面.md";
  assert.deepEqual(names(), [[archived, false], [restored, false], [path, true], [final, false]].sort());
  assert.equal(device.vault.has("Docs/半途中断页面.md"), true);
  assert.ok(reports.flatMap(r => [...r.remarks, ...r.private?.remarks ?? []]).some(entry => entry.path?.endsWith("000000000004.json") && entry.is === "lifecycle"));
  const old = [...orbit.me.all(moves)];
  assert.equal(old.length, 1);
  assert.equal(old[0]?.path, "Docs/已归档页面.md");
  assert.equal(orbit.me.get(outcomes, old[0]!.ticket)?.state, "applied");
  await run();
  assert.deepEqual(names(), [[archived, false], [restored, false], [path, true], [final, false]].sort());
  assert.equal([...orbit.me.all(moves)].length, 1);
  assert.equal(device.vault.textOf(final), files.get(final)!.toString());
});

test("a live deletion keeps its key and writer ahead of a later import of an older tombstone", { tags: ["document.move-tracking"] }, async t => {
  const { device, orbit, world, run } = await open(t, "team-dev23");
  const path = "Docs/已删除页面.md";
  device.vault.seed(path, "created in this version");
  const current = (await world.finish(orbit.me.call(ensureFile, { path }))).out.file;
  device.vault.remove(path);
  await world.finish(orbit.still());
  const before = (await world.finish(orbit.me.call(getFile, { path }))).out;
  assert.equal(before.key, current);
  assert.equal(before.is, "deleted");
  await run();
  assert.deepEqual((await world.finish(orbit.me.call(getFile, { path }))).out, before);
});

test("a new note at the old deletion path survives the import and is not identified as the deleted one", { tags: ["document.move-tracking"] }, async t => {
  const { device, orbit, files, run } = await open(t, "team-dev23");
  const path = "Docs/已删除页面.md";
  device.vault.seed(path, "other note");
  files.set(path, Buffer.from("other note"));
  await run();
  assert.ok(![...orbit.me.all(registeredFiles)].some(row => row.path === path && row.gone));
  assert.equal(device.vault.textOf(path), "other note");
});

test("one source snapshot supports archive lookup and a refused restore can be retried by the person who confirmed it", { tags: ["lifecycle.restore", "lifecycle.crash-safe"] }, async t => {
  const { device, orbit, world, run, reads } = await open(t, "personal-0.0.12");
  const path = "Archive/2026-09/待归档笔记.md", original = "Docs/待归档笔记.md";
  await run();
  const archive = [...orbit.me.all(moves)].find(one => one.destination === path);
  assert.ok(archive);
  const preview = (await world.finish(orbit.me.call(impact, { action: "restore", path }))).out;
  const move = device.vault.service.move;
  device.vault.service.move = async () => false;
  await world.finish(orbit.me.call(restoreNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  assert.equal(orbit.me.get(outcomes, archive.ticket)?.state, "not-returned");
  assert.equal(device.vault.has(original), false);
  device.vault.service.move = move;
  await world.finish(orbit.me.call(retryMove, { ticket: archive.ticket }));
  assert.equal(device.vault.has(original), true);
  assert.equal(orbit.me.get(outcomes, archive.ticket)?.state, "returned");
  assert.equal(reads.filter(path => path.includes("lifecycle-ops")).length, 1);
});

test("Personal archives are restored only after a new preview and confirmation, not by importing or replaying the earlier operation", { tags: ["lifecycle.restore", "transfer.import-records"] }, async t => {
  const { device, orbit, world, files, run, reports } = await open(t, "personal-0.0.12");
  const path = "Archive/2026-09/待归档笔记.md", original = "Docs/待归档笔记.md", words = files.get(path)!.toString();
  await run();
  assert.equal(device.vault.textOf(path), words);
  const archive = [...orbit.me.all(moves)].find(one => one.destination === path);
  assert.ok(archive);
  assert.equal(archive.path, original);
  device.vault.seed(path, words, device.vault.service.get(path)!.changed + 5_000);
  const task = "task:80000000-0000-4000-8000-000000000005";
  assert.equal(orbit.me.get(tasks, task)?.archived, true);
  const preview = (await world.finish(orbit.me.call(impact, { action: "restore", path }))).out;
  await world.finish(orbit.me.call(restoreNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  assert.equal(device.vault.textOf(original), words);
  assert.equal(device.vault.has(path), false);
  assert.equal(orbit.me.get(tasks, task)?.archived, false);
  assert.equal(orbit.me.get(outcomes, archive.ticket)?.state, "returned");
  files.delete(path);
  files.set(original, Buffer.from(words));
  await run();
  const latest = reports.at(-1)!;
  const issues = [...latest.remarks, ...latest.private?.remarks ?? []];
  assert.deepEqual(issues.filter(row => row.is === "missing" && row.path?.includes("lifecycle-ops")), []);
  const pending = issues.filter(row => row.is === "lifecycle");
  assert.equal(pending.length, 1);
  assert.ok(pending[0]?.words?.includes("半途中断"));
  assert.equal(device.vault.textOf(original), words);
  assert.equal(orbit.me.get(outcomes, archive.ticket)?.state, "returned");
});
