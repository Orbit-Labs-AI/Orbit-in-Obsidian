import assert from "node:assert/strict";
import { test } from "node:test";
import { limits, listActivity, noteChanged, noteDays, takeOver } from "../../../../src/contracts/activity.ts";
import type { OldDevice } from "../../../../src/contracts/old-records.ts";
import { oldDevice } from "../../../../src/contracts/transfer.ts";
import { offer } from "../../../../src/kernel/index.ts";
import { span } from "../../../../src/modules/activity/notes.ts";
import { setup } from "./work.ts";

const deviceId = "22222222-2222-4222-8222-000000000001";
const at = "2026-09-02T10:00:00.000Z";

for (const [store, task, me] of [
  ["team-dev23", "30000000-0000-4000-8000-000000000001", "linwei"],
  ["personal-0.0.12", "80000000-0000-4000-8000-000000000001", "me"],
] as const) test(`${store}: historical edits survive retry and reopening at their original time`, { tags: ["activity.partial-history"] }, async t => {
  const { device, files, run, reports, world } = await setup(store, undefined, me, false, ["activity"]);
  t.after(() => device.close());
  const team = store === "team-dev23";
  const path = team ? "Collaboration/log/packs/history/edits.json" : "Orbit/data/history/2026-09/" + deviceId + ".jsonl";
  const broken = team ? "Collaboration/log/history/broken.json" : "Orbit/data/history/2026-09/broken.jsonl";
  const row = team
    ? { schema: 1, records: [{ schema: 1, id: deviceId, at, actor: "chenmo", action: "changed", ids: [task] }] }
    : { v: 1, at, event: "changed", id: task, after: { title: "Edited" } };
  files.set(path, Buffer.from(JSON.stringify(row)));
  files.set(broken, Buffer.from("{broken"));
  const history = async () => (await world.finish(device.orbit.me.call(listActivity, { each: true, git: false }))).out.lines
    .filter(line => line.item === "task:" + task && line.at === at).map(line => [line.event, line.by?.person, line.fresh]);
  await run();
  const report = reports.at(-1)!;
  assert.ok((team ? report : report.private)?.remarks.some(r => r.path === broken));
  const expected = [["task.updated", team ? "chenmo" : "me", false]];
  assert.deepEqual(await history(), expected);
  if (!team) {
    const agent = device.orbit.as({ person: me, agent: { id: "helper" } }, "agent");
    const visible = (await world.finish(agent.call(listActivity, { each: true, git: false }))).out.lines;
    assert.ok(!visible.some(line => line.at === at && line.item === "task:" + task));
  }
  await run();
  await device.close();
  await device.open();
  assert.deepEqual(await history(), expected);
  assert.equal(files.get(path)?.toString(), JSON.stringify(row));
});

test("only the recognized device reads the Personal log; bad lines stay reported and live edits survive", { tags: ["activity.personal-log"] }, async t => {
  const requests: string[] = [];
  const path = "Old.md";
  const row = JSON.stringify({ id: "a".repeat(40), at: Date.parse(at), source: "local", changes: [["M", path]] });
  let readable = true;
  const old: OldDevice = {
    edition: "personal", login: null, ids: [], activityDevice: deviceId, entries: () => ({}), list: async () => [],
    async file(plugin, path) {
      requests.push(plugin + "/" + path);
      if (!readable) throw new Error("unavailable");
      return [row, "{unreadable private words", row].join("\n");
    },
  };
  const { world, device, orbit } = await setup("personal-0.0.12", undefined, "me", false, ["activity"], [offer(oldDevice, old)]);
  t.after(() => device.close());
  const now = new Date(Date.parse(at) + 60_000).toISOString();
  await world.finish(orbit.me.call(noteChanged, { noted: now, changes: [{ is: "changed", from: "here", path, at: now }] }, { press: orbit.press() }));
  const take = async () => (await world.finish(device.orbit.me.call(takeOver, {}, { press: device.orbit.press() }))).out;
  const first = await take();
  assert.deepEqual(requests, ["orbit-notify/activity/" + deviceId + "/log.jsonl"]);
  assert.equal(first.taken, 1);
  assert.equal(first.left.length, 1);
  assert.ok(!JSON.stringify(first).includes("private words"));
  await device.close();
  await device.open();
  assert.equal((await take()).taken, 0);
  const list = async (who: Pick<typeof orbit.me, "call"> = device.orbit.me) => (await world.finish(who.call(listActivity, { each: true, git: false }))).out.lines;
  const lines = await list();
  assert.deepEqual(lines.filter(line => line.path === path && line.at === at).map(line => [line.at, line.private, line.times]), [[at, true, 1]]);
  assert.ok(lines.some(line => line.path === path && line.at === now));
  const agent = device.orbit.as({ person: "me", agent: { id: "test" } }, "agent");
  assert.ok(!(await list(agent)).some(line => line.path === path && line.at === at));
  readable = false;
  assert.equal((await take()).left.length, 1);
  Object.assign(old, { activityDevice: null });
  assert.equal((await take()).taken, 0);
  assert.equal(requests.length, 3);
});

test("a long imported log keeps recent edits, not a false start date for Git or the oldest imported days", { tags: ["activity.personal-log", "activity.partial-history"] }, async t => {
  const day = 86_400_000;
  const old: OldDevice = {
    edition: "personal", login: null, ids: [], activityDevice: deviceId, entries: () => ({}), list: async () => [],
    async file() {
      return Array.from({ length: limits.days + 2 }, (_, n) => JSON.stringify({
        id: String(n), at: Math.floor(world.now) - (limits.days + 3 - n) * day, source: "local", changes: [["M", n + ".md"]],
      })).join("\n");
    },
  };
  const { world, device, orbit } = await setup("personal-0.0.12", undefined, "me", false, ["activity"], [offer(oldDevice, old)]);
  t.after(() => device.close());
  const edit = async (path: string) => {
    const at = new Date(world.now).toISOString();
    await world.finish(orbit.me.call(noteChanged, { noted: at, changes: [{ path, is: "changed", from: "here", at }] }, { press: orbit.press() }));
  };
  await edit("Today.md");
  const began = span(orbit.me).began;
  const result = (await world.finish(orbit.me.call(takeOver, {}, { press: orbit.press() }))).out;
  assert.equal(result.taken, limits.days - 1);
  assert.ok(result.left.length);
  const earlier = [...orbit.me.all(noteDays)].filter(row => !row.noted && !row.began);
  assert.equal(span({ all: () => earlier }).began, null, "the imported log alone cannot hide Git history");
  world.now += day;
  await edit("Tomorrow.md");
  const rows = [...orbit.me.all(noteDays)];
  assert.equal(rows.length, limits.days);
  const names = rows.flatMap(row => Object.keys(row.notes).map(key => key.slice(key.indexOf(" ") + 1)));
  assert.ok(names.includes("Today.md") && names.includes("Tomorrow.md"), "earlier-created live days remain");
  assert.ok(names.includes((limits.days + 1) + ".md") && !names.includes("0.md"), "the oldest dates leave first");
  assert.equal(span(orbit.me).began, began);
});
