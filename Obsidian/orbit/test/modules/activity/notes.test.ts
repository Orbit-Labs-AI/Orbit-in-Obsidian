import assert from "node:assert/strict";
import { test } from "node:test";
import { limits, listActivity, noteChanged, noteDays, type Listed } from "../../../src/contracts/activity.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import type { Operation, Options, Origin } from "../../../src/kernel/index.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { activity, DAY, HOUR } from "./fixture.ts";

const quick = { timeout: 45_000 }, typed: Origin = { is: "typed" }, sync: Origin = { is: "carrier" }, other: Origin = { is: "other" }, agent: Origin = { is: "orbit", by: { person: "ada", agent: { id: "alphaino" } }, module: "agent" };

async function vault(world = new World(41), device = new VaultDevice(world, [activity])) {
  const orbit = await device.open(), rest = () => world.run(world.now + 31_000);
  await world.finish(orbit.part("activity").start());
  await world.run(world.now + 1_000);
  const call = async <I, O>(who: Pick<typeof orbit.me, "call">, operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => (await world.finish(who.call(operation, input, options))).out;
  const list = async (asked: Parameters<typeof listActivity.input.check>[0] = {}) => {
    const { lines, missing } = await call(orbit.me, listActivity, { what: ["document"], ...asked as object });
    assert.deepEqual([missing, orbit.problems.map(one => [one.where, String(one.error)])], [[], []]);
    return lines;
  };
  return { world, device, orbit, rest, list, call, files: device.vault, heard: () => call(orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent"), listActivity, { what: ["document"] }) };
}
const told = (lines: readonly Listed[]) => lines.map(one => [one.says.en, one.path, one.from, one.by?.agent ?? null, one.times]);

test("an edit is one line once the writing pauses, however often it was saved, and each hand has its own", { ...quick, tags: ["activity.edit-notifications", "activity.personal-log"] }, async () => {
  const { world, files, rest, list } = await vault();
  files.create("Notes/Tides.md", "a", typed);
  for (let save = 0; save < 40; save++) { files.edit("Notes/Tides.md", `text ${save}`, typed); await world.run(world.now + 2_000); }
  assert.deepEqual(await list(), [], "nothing is written down while the writing goes on");
  await rest();
  world.now += HOUR;
  files.edit("Notes/Tides.md", "by the agent", agent);
  await rest();
  const lines = await list();
  assert.deepEqual(told(lines), [["Edited", "Notes/Tides.md", "here", "alphaino", 1], ["Created", "Notes/Tides.md", "here", null, 1]]);
  assert.deepEqual(lines.map(one => one.concerns), [true, false], "what an agent did to a note that the person made concerns him");
});

test("a line says from where a change came, and the record holds not a word of the note", { ...quick, tags: ["activity.personal-source"] }, async () => {
  const { files, rest, list, orbit } = await vault();
  for (const path of ["A.md", "B.md", "C.md"]) files.seed(path, "before");
  files.edit("A.md", "a secret sentence", typed);
  files.edit("B.md", "a secret sentence", sync);
  files.edit("C.md", "a secret sentence", other);
  files.create("Pictures/map.png", "bytes", typed);
  files.edit("Templates/Letter.md", "x", typed);
  files.create("Orbit/log/x.md", "x", other);
  files.create("Orbit-Ob/log/x.md", "x", other);
  await rest();
  assert.deepEqual(told(await list()).sort(), [["Edited", "A.md", "here", null, 1], ["Edited", "B.md", "mine", null, 1], ["Edited", "C.md", "outside", null, 1], ["Added a file", "Pictures/map.png", "here", null, 1]].sort());
  assert.equal(JSON.stringify([...orbit.me.all(noteDays)]).includes("secret"), false);
});

test("a note that is moved keeps its line under its new name, also on the days before; that it was moved is told only when asked for", { ...quick, tags: ["activity.aggregate"] }, async () => {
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

test("what changed while Obsidian was closed is found by its time, once, and no file is read for it", { ...quick, tags: ["activity.outside-feed"] }, async t => {
  const world = new World(43), device = new VaultDevice(world, [activity]);
  for (let n = 0; n < 5_000; n++) device.vault.seedMeta(`Notes/${n % 50}/${n}.md`, 100, world.now - DAY);
  const first = await vault(world, device);
  assert.deepEqual(await first.list(), [], "what was here before the record began is no news");
  await world.finish(device.orbit.close());
  world.now += 7 * DAY;
  const changed = world.now - 2 * DAY;
  device.vault.seedMeta("Notes/1/1.md", 120, changed);
  const reads = device.vault.counts.reads, cpu = process.cpuUsage(), second = await vault(world, device), spent = process.cpuUsage(cpu), lines = await second.list();
  assert.deepEqual([told(lines), lines[0]!.at], [[["Edited", "Notes/1/1.md", "outside", null, 1]], new Date(changed).toISOString()]);
  assert.equal(device.vault.counts.reads, reads);
  await world.finish(device.orbit.close());
  assert.equal((await (await vault(world, device)).list()).length, 1, "the next start doesn’t tell it again");
  t.diagnostic(`${Math.round((spent.user + spent.system) / 1_000)} ms of processor time for a whole start with 5,000 files`);
});

test("a sync that brings 5,000 files is one line and one write", { ...quick, tags: ["activity.personal-log"] }, async t => {
  const { world, files, rest, list, orbit } = await vault();
  const names = Array.from({ length: 5_000 }, (_, n) => `Library/${n % 40}/${n}.md`);
  for (const name of names) files.seed(name, "x");
  const from = process.cpuUsage(), reads = files.counts.reads, writes = orbit.me.get(noteDays, `day:${localDay(world.now)}`)!.$.last.act;
  files.emitRaw({ files: names.map(path => ({ path, is: "created", origin: sync })), moved: [] });
  const heard = process.cpuUsage(from).user / 1_000;
  await rest();
  const lines = await list(), [day] = [...orbit.me.all(noteDays)];
  assert.deepEqual([lines.length, lines[0]!.times, lines[0]!.path, lines[0]!.from], [1, limits.page, "Library", "mine"], "one line for as many as a page holds");
  assert.deepEqual([Object.keys(day!.notes).length, day!.$.last.act === writes], [5_000, false]);
  assert.equal(files.counts.reads, reads, "no file is read for a sync that brings thousands");
  t.diagnostic(`${heard} ms to hear of them`);
});

test("a private note stands here with its mark, and an agent hears nothing of it", { ...quick, tags: ["activity.personal-log"] }, async () => {
  const { files, rest, list, heard } = await vault();
  files.create("private/Diary.md", "a", typed);
  files.create("Open.md", "a", typed);
  await rest();
  assert.deepEqual((await list()).map(one => [one.path, one.private]).sort(), [["Open.md", false], ["private/Diary.md", true]]);
  assert.deepEqual((await heard()).lines.map(one => one.path), ["Open.md"]);
});

test("a computer that wakes doesn’t count twice, and closing Obsidian loses nothing that was just written", { ...quick, tags: ["activity.personal-log"] }, async () => {
  const { world, device, files, rest, list, orbit } = await vault();
  for (let n = 0; n < 3; n++) { device.wake(); await world.run(world.now + 1_000); }
  files.create("Tides.md", "a", typed);
  await rest();
  assert.deepEqual(told(await list()), [["Created", "Tides.md", "here", null, 1]]);
  files.create("Last words.md", "a", typed);
  await world.finish(orbit.leaving());
  await world.finish(orbit.close());
  assert.deepEqual(told(await (await vault(world, device)).list()), [["Created", "Last words.md", "here", null, 1], ["Created", "Tides.md", "here", null, 1]]);
});

test("only the last days of use are kept, and the record claims to be complete for no more than that", { ...quick, tags: ["activity.personal-log", "activity.partial-history"] }, async () => {
  const { world, files, rest, orbit, call } = await vault(), since = async () => (await call(orbit.me, listActivity, {})).since;
  const began = await since();
  assert.ok(began && Date.parse(began) < world.now);
  for (let day = 0; day <= limits.days; day++) {
    if (day === limits.days) assert.equal(await since(), began);
    files.create(`${day}.md`, "a", typed);
    await rest();
    world.now += DAY;
  }
  const days = [...orbit.me.all(noteDays)].map(row => row.date!).sort();
  assert.deepEqual([days.length, await since()], [limits.days, new Date(`${days[0]}T00:00:00`).toISOString()]);
  assert.ok((await since())! > began, "what was forgotten isn’t claimed");
});

test("a record from before is laid under the one of this device: the same day adds up, and it says where that one began", { ...quick, tags: ["activity.personal-log"] }, async () => {
  const { world, files, rest, orbit, list, call } = await vault(), at = new Date(world.now - 3 * DAY).toISOString(), began = new Date(world.now - 9 * DAY).toISOString(), day = localDay(world.now);
  files.create("Today.md", "a", typed);
  await rest();
  const today = new Date(new Date(`${day}T00:00:00`).getTime() + HOUR).toISOString();
  await world.finish(orbit.part("activity").start());
  await call(orbit.me, noteChanged, { began, noted: at, changes: [{ path: "Before.md", is: "changed", from: "here", at }, { path: "Today.md", is: "changed", from: "here", at: today }] }, { press: orbit.press() });
  const lines = await list();
  assert.deepEqual(told(lines), [["Created", "Today.md", "here", null, 2], ["Edited", "Before.md", "here", null, 1]]);
  assert.equal((await call(orbit.me, listActivity, {})).since, began);
  const old = Array.from({ length: 300 }, (_, day) => ({ path: `${day}.md`, is: "changed" as const, from: "here" as const, at: new Date(world.now - day * DAY - HOUR).toISOString() }));
  await call(orbit.me, noteChanged, { began: old.at(-1)!.at, noted: at, changes: old }, { press: orbit.press() });
  assert.ok((await list()).some(one => one.path === "Today.md"), "a long record doesn’t push out what this device has noted itself");
});

test("beyond so many entries in all the oldest days go, today stays, and nothing is claimed that is gone", { ...quick, tags: ["activity.personal-log", "activity.partial-history"] }, async () => {
  const { world, orbit, call } = await vault(), many = 4_000;
  const note = (day: number) => { const at = new Date(world.now).toISOString(); return call(orbit.me, noteChanged, { noted: at, changes: Array.from({ length: many }, (_, n) => ({ path: `${day}/${n}.md`, is: "changed" as const, from: "here" as const, at })) }, { press: orbit.press() }); };
  for (let day = 0; day < 4; day++) { await note(day); if (day < 3) world.now += DAY; }
  const kept = [...orbit.me.all(noteDays)].filter(row => row.date).map(row => [row.date, Object.keys(row.notes).length]);
  const today = localDay(world.now), before = addDays(today, -1);
  assert.deepEqual(kept, [[before, many], [today, many]]);
  const since = (await call(orbit.me, listActivity, {})).since;
  assert.equal(since, new Date(`${before}T00:00:00`).toISOString());
  await call(orbit.me, noteChanged, { noted: new Date(world.now).toISOString(), changes: [{ path: "Late.md", is: "changed", from: "outside", at: new Date(world.now - 3 * DAY).toISOString() }] }, { press: orbit.press() });
  assert.equal((await call(orbit.me, listActivity, {})).since, since, "a late change of a day that is gone doesn’t bring that day back");
});

test("one note asked for by its key gives its own changes", { ...quick, tags: ["activity.timeline"] }, async () => {
  const { files, rest, orbit, call } = await vault();
  files.create("Tides.md", "a", typed);
  files.create("Map.md", "a", typed);
  await rest();
  const { file } = await call(orbit.me, ensureFile, { path: "Tides.md" });
  assert.deepEqual((await call(orbit.me, listActivity, { record: file, what: ["document.created"] })).lines.map(one => one.path), ["Tides.md"]);
});
