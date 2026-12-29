import assert from "node:assert/strict";
import { test } from "node:test";
import { listActivity, noteDays, type Listed } from "../../../src/contracts/activity.ts";
import type { Operation, Options, Origin } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { activity, DAY, HOUR } from "./fixture.ts";

const quick = { timeout: 45_000 }, typed: Origin = { is: "typed" }, sync: Origin = { is: "carrier" }, other: Origin = { is: "other" }, agent: Origin = { is: "orbit", by: { person: "ada", agent: { id: "alphaino" } }, module: "agent" };

/** Loaded before the first question: the clock of the test runs on while Node still reads a module from the disk. */
await Promise.all([import("../../../src/modules/document/index.ts"), import("../../../src/modules/activity/index.ts")]);
async function vault(world = new World(41), device = new VaultDevice(world, [activity])) {
  const orbit = await device.open(), rest = () => world.run(world.now + 31_000);
  for (const part of ["document", "activity"]) await world.finish(orbit.part(part).start());
  await world.run(world.now + 1_000);
  const call = async <I, O>(who: Pick<typeof orbit.me, "call">, operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => (await world.finish(who.call(operation, input, options))).out;
  const list = async (asked: Parameters<typeof listActivity.input.check>[0] = {}) => (await call(orbit.me, listActivity, { what: ["document"], ...asked as object })).lines;
  return { world, device, orbit, rest, list, files: device.vault, heard: () => call(orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent"), listActivity, { what: ["document"] }) };
}
const told = (lines: readonly Listed[]) => lines.map(one => [one.says.en, one.path, one.from, one.by?.agent ?? null, one.times]);

test("an edit is one line once the writing pauses, however often it was saved, and each hand has its own", quick, async () => {
  const { world, files, rest, list } = await vault();
  files.create("Notes/Tides.md", "a", typed);
  for (let save = 0; save < 40; save++) { files.edit("Notes/Tides.md", `text ${save}`, typed); await world.run(world.now + 2_000); }
  assert.deepEqual(await list(), [], "nothing is written down while the writing goes on");
  await rest();
  world.now += HOUR;
  files.edit("Notes/Tides.md", "by the agent", agent);
  await rest();
  assert.deepEqual(told(await list()), [["Edited", "Notes/Tides.md", "here", "alphaino", 1], ["Created", "Notes/Tides.md", "here", null, 1]]);
});

test("a line says from where a change came, and the record holds not a word of the note", quick, async () => {
  const { files, rest, list, orbit } = await vault();
  for (const path of ["A.md", "B.md", "C.md"]) files.seed(path, "before");
  files.edit("A.md", "a secret sentence", typed);
  files.edit("B.md", "a secret sentence", sync);
  files.edit("C.md", "a secret sentence", other);
  files.create("Pictures/map.png", "bytes", typed);
  files.edit("Templates/Letter.md", "x", typed);
  files.create("Orbit/log/x.md", "x", other);
  await rest();
  assert.deepEqual(told(await list()).sort(), [["Edited", "A.md", "here", null, 1], ["Edited", "B.md", "mine", null, 1], ["Edited", "C.md", "outside", null, 1], ["Added a file", "Pictures/map.png", "here", null, 1]].sort());
  assert.equal(JSON.stringify([...orbit.me.all(noteDays)]).includes("secret"), false);
});

test("a note that is moved keeps its line under its new name, also on the days before; that it was moved is told only when asked for", quick, async () => {
  const { world, files, rest, list } = await vault();
  files.create("Drafts/Map.md", "a", typed);
  await rest();
  world.now += DAY;
  files.moveFolder("Drafts", "Guide", typed);
  await rest();
  assert.deepEqual(told(await list()), [["Created", "Guide/Map.md", "here", null, 1]]);
  assert.deepEqual(told(await list({ what: ["document.moved"] })), [["Moved or renamed", "Guide/Map.md", "here", null, 1]]);
  files.create("Mistake.md", "a", typed);
  files.remove("Mistake.md", typed);
  await rest();
  files.remove("Guide/Map.md", typed);
  await rest();
  assert.deepEqual(told(await list()).map(one => one.slice(0, 2)), [["Deleted", "Guide/Map.md"], ["Created", "Guide/Map.md"]], "what was made and deleted at once never was");
});

test("what changed while Obsidian was closed is found by its time, once, and no file is read for it", quick, async t => {
  const world = new World(43), device = new VaultDevice(world, [activity]);
  for (let n = 0; n < 5_000; n++) device.vault.seedMeta(`Notes/${n % 50}/${n}.md`, 100, world.now - DAY);
  const first = await vault(world, device);
  assert.deepEqual(await first.list(), [], "what was here before the record began is no news");
  await world.finish(device.orbit.close());
  world.now += 7 * DAY;
  device.vault.seedMeta("Notes/1/1.md", 120, world.now - 2 * DAY);
  const reads = device.vault.counts.reads, second = await vault(world, device), lines = await second.list();
  assert.deepEqual([told(lines), lines[0]!.at], [[["Edited", "Notes/1/1.md", "outside", null, 1]], new Date(world.now - 2 * DAY - 1_000).toISOString().slice(0, 10) + lines[0]!.at.slice(10)]);
  assert.equal(device.vault.counts.reads, reads);
  await world.finish(device.orbit.close());
  assert.equal((await (await vault(world, device)).list()).length, 1, "the next start doesn’t tell it again");
  t.diagnostic(String(lines.length));
});

test("a sync that brings 5,000 files is one line and one write", quick, async t => {
  const { files, rest, list, orbit } = await vault();
  const names = Array.from({ length: 5_000 }, (_, n) => `Library/${n % 40}/${n}.md`);
  for (const name of names) files.seed(name, "x");
  const from = process.cpuUsage();
  files.emitRaw({ files: names.map(path => ({ path, is: "created", origin: sync })), moved: [] });
  const heard = process.cpuUsage(from).user / 1_000;
  await rest();
  const lines = await list();
  assert.deepEqual([lines.length, lines[0]!.times, lines[0]!.path, lines[0]!.from], [1, 500, "Library", "mine"]);
  assert.equal(Object.keys([...orbit.me.all(noteDays)][0]!.notes).length, 5_000);
  t.diagnostic(`${heard} ms to hear of them`);
  assert.ok(heard < 50);
});

test("a private note stands here with its mark, and an agent hears nothing of it", quick, async () => {
  const { files, rest, list, heard } = await vault();
  files.create("private/Diary.md", "a", typed);
  files.create("Open.md", "a", typed);
  await rest();
  assert.deepEqual((await list()).map(one => [one.path, one.private]).sort(), [["Open.md", false], ["private/Diary.md", true]]);
  assert.deepEqual((await heard()).lines.map(one => one.path), ["Open.md"]);
});
