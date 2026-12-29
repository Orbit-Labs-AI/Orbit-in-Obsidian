import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { inboxModule, listWaiting, marks, takeOver, updateEntries, type Listed } from "../../../src/contracts/inbox.ts";
import { createTask, submitTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { oldDevice, oldVersion } from "../../../src/contracts/transfer.ts";
import { digest, offer, type Module, type Operation, type Options, type Setup } from "../../../src/kernel/index.ts";
import { oldSetFor, type OldRow } from "../../../src/modules/inbox/old.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";

const HOUR = 3_600_000, DEVICE = "22222222-2222-4222-8222-000000000001", OTHER = "33333333-3333-4333-8333-000000000003";
const ACCEPTANCE = "Waiting for your acceptance", DEADLINE = "Deadline needs confirmation", SOON = "2026-12-31";
const inbox: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const oldId = (login: string, key: readonly string[]) => createHash("sha256").update(JSON.stringify([login, ...key])).digest("hex");
const account = (device: string, entries: Record<string, [unknown, number]>) => JSON.stringify({ schema: 1, namespace: "notify", device, entries });
const delivery = (login: string, rows: readonly OldRow[]) =>
  JSON.stringify({ format: 1, seq: 1, moved: "", actors: { [login]: { receipts: {}, folds: {}, inbox: rows, recent: [] } }, coverage: {}, cursors: {} });
const unreadable = { zh: "这个旧文件读不出来，原样留着。", en: "This old file could not be read and stays as it is." };

/** A device of Personal 0.0.12: its marks under Orbit/data/state, what it announced in the plugin folder. The files are only read. */
function old(files: Record<string, string>, ids: readonly string[]) {
  const device = {
    edition: "personal" as const, login: null, ids,
    async file(plugin: string, path: string) { return files[`.obsidian/plugins/${plugin}/${path}`] ?? null; },
    async list() { return []; },
    entries() { return {}; },
  };
  const version = {
    async records() { return null; },
    async read(path: string) { return files[path] ?? null; },
    async devices() { return ids.map(id => ({ device: id, login: null, build: "0.1.0-dev.23", seen: null })); },
    watch() { return () => {}; },
    async yes() { return null; },
    async keep() {},
  };
  return [offer(oldVersion, version), offer(oldDevice, device)];
}

async function alone(files: Record<string, string>, ids: readonly string[] = [DEVICE]) {
  const world = new World(5), device = new Alone(world, [...taskModules, inbox]), base = device.setup();
  device.setup = (): Setup => ({ ...base, services: [...(base.services ?? []), ...old(files, ids)] });
  await device.open();
  const { orbit } = device, agent = orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  const run = (who: typeof orbit.me | typeof agent) => async <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    (await world.finish(who.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options))).out;
  /** Only up to a second: the hour of a put off entry must not arrive while it is looked at. */
  const during = async <T>(work: PromiseLike<T>) => { let out: T | undefined; work.then(value => { out = value; }); await world.run(world.now + 1000); return out!; };
  const still = async <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    (await during(orbit.me.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options))).out;
  const me = run(orbit.me);
  return {
    orbit, world, me, agent: run(agent),
    list: async (of: "waiting" | "away" = "waiting") => (await still(listWaiting, { of })).entries,
    set: (one: Listed, set: { read: boolean } | { away: boolean }) => still(updateEntries, { entries: [{ entry: one.entry, round: one.round }], set }),
    take: () => still(takeOver, {}),
    marks: () => [...orbit.me.all(marks)].map(one => JSON.stringify([one.mark, one.$])).sort(),
  };
}

test("the marks of dev.23 come over once: read, put away and put off, the old files stay, and what can't be read is named", { tags: ["inbox.reminder-import", "inbox.todo-archive"] }, async () => {
  const files: Record<string, string> = {};
  const { me, agent, orbit, world, list, set, take, marks } = await alone(files, [DEVICE, OTHER]);
  const { tasks: [accepted] } = await me(createTask, { title: "Order the labels", due: null });
  await agent(submitTask, { tasks: [accepted!], report: "Ordered" }, { expect: orbit.me.get(tasks, accepted!)!.$.revision });
  const due = async (title: string) => (await me(createTask, { title, due: SOON })).tasks[0]!;
  const putAway = await due("Water the plants"), putOff = await due("Pay the rent");
  await due("Call the bank");
  const now = Date.parse((await list()).find(one => one.kind === "accept")!.since!), since = now - HOUR, hour = Math.round(world.now) + HOUR, bare = (key: TaskKey) => key.slice("task:".length);
  const readId = oldId("me", [bare(accepted!), "acceptance"]), awayId = oldId("me", [bare(putAway), DEADLINE, SOON, "2026-12-29"]);
  const offId = oldId("me", [bare(putOff), DEADLINE, SOON, "2026-12-29"]), goneId = oldId("me", ["it-gone", "acceptance"]);
  const row = (id: string, targetId: string, category: string, reason: string): OldRow => ({ id, kind: "task", category, reason, targetId });
  Object.assign(files, {
    [`Orbit/data/state/notify--${DEVICE}.json`]: account(DEVICE, {
      [`t:${readId}`]: [1, now], [`a:${awayId}`]: [since, since], [`z:${offId}`]: [hour, since], [`a:${goneId}`]: [since, since],
    }),
    [`Orbit/data/state/notify--${OTHER}.json`]: "{ this is not JSON",
    [`.obsidian/plugins/orbit-notify/delivery/${DEVICE}/state.json`]: delivery("me", [
      row(readId, bare(accepted!), "assignment", ACCEPTANCE), row(awayId, bare(putAway), "deadline", DEADLINE),
      row(offId, bare(putOff), "deadline", DEADLINE), row(goneId, "it-gone", "assignment", ACCEPTANCE),
    ]),
  });
  const before = { ...files }, left = [{ what: `Orbit/data/state/notify--${OTHER}.json`, why: unreadable }];

  assert.deepEqual(await take(), { taken: 3, left });
  const state = async () => [Object.fromEntries((await list()).map(one => [one.title, one.read])), Object.fromEntries((await list("away")).map(one => [one.title, one.until]))];
  assert.deepEqual(await state(), [{ "Order the labels": true, "Call the bank": false }, { "Water the plants": null, "Pay the rent": new Date(hour).toISOString() }]);
  assert.deepEqual(files, before);

  const kept = marks();
  assert.deepEqual(await take(), { taken: 0, left });
  assert.deepEqual([marks(), files], [kept, before]);

  const [water] = (await list("away")).filter(one => one.title === "Water the plants");
  await set(water!, { away: false });
  assert.deepEqual((await list()).filter(one => one.title === "Water the plants").map(one => [one.until, one.read]), [[null, false]]);
});

test("a dev.23 snapshot identifies a reminder but only a fresh row or subject mark puts it away", { tags: ["inbox.reminder-import"] }, () => {
  const now = Date.UTC(2026, 11, 29), since = now - HOUR;
  const row = { id: "due", kind: "task", category: "deadline", targetId: "plants" };
  const subject = createHash("sha256").update(JSON.stringify([row.kind, row.targetId, row.category])).digest("hex");
  const one = { since: new Date(since).toISOString() } as Listed;
  const kept = new Map<string, readonly [unknown, number]>([["s:due", [row, now]]]);
  const result = () => oldSetFor(one, [row], kept, now);
  const open = result();
  kept.set("t:due", [1, since]);
  assert.deepEqual([open, result()], [null, { read: true }]);
  for (const key of ["a:due", `as:${subject}`]) {
    kept.set(key, [since - 1, now]);
    assert.deepEqual(result(), { read: true });
    kept.set(key, [since, now]);
    assert.deepEqual(result(), { away: true });
    kept.delete(key);
  }
});

test("confirmed takeover imports private and shared due marks separately and can retry without changing either", { tags: ["inbox.reminder-import", "inbox.account-marks"] }, async () => {
  const files: Record<string, string> = {};
  const { me, world, orbit, list, take, marks: saved } = await alone(files);
  const shared = await me(createTask, { title: "Shared due date", due: SOON });
  const { would, out } = await world.finish(orbit.me.call(createTask, { title: "My due date", due: SOON }, { dry: true }));
  await world.finish(orbit.store.commit({ by: orbit.me.by, via: orbit.me.via, op: createTask.id, do: would! }, undefined, undefined, true));
  const rows = [shared, out].map(({ tasks: [task] }) => {
    const targetId = task!.slice("task:".length);
    return { id: oldId("me", [targetId, DEADLINE, SOON]), kind: "task", category: "deadline", targetId };
  });
  files[`Orbit/data/state/notify--${DEVICE}.json`] = account(DEVICE, Object.fromEntries(rows.map(({ id }) => [`t:${id}`, [1, Math.floor(world.now)]])));
  files[`.obsidian/plugins/orbit-notify/delivery/${DEVICE}/state.json`] = delivery("me", rows);
  assert.deepEqual((await list()).map(row => row.private).sort(), [false, true]);
  await assert.rejects(world.finish(orbit.me.call(takeOver, {})), { code: "person-only" });
  assert.deepEqual(saved(), []);
  assert.deepEqual(await take(), { taken: 2, left: [] });
  assert.deepEqual((await list()).map(row => row.read), [true, true]);
  assert.deepEqual([...orbit.me.all(marks)].map(mark => Boolean(mark.$.private)).sort(), [false, true]);
  const before = saved();
  assert.deepEqual(await take(), { taken: 0, left: [] });
  assert.deepEqual(saved(), before);
});

test("a mark made in Orbit since the switch wins over the old one", { tags: ["inbox.reminder-import"] }, async () => {
  const files: Record<string, string> = {};
  const { me, agent, orbit, list, set, take } = await alone(files);
  const { tasks: [task] } = await me(createTask, { title: "Order the labels", due: null });
  await agent(submitTask, { tasks: [task!], report: "Ordered" }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  const [one] = await list();
  await set(one!, { read: false });
  await assert.rejects(me(updateEntries, {
    entries: [{ entry: one!.entry, round: one!.round }], set: { read: true }, ifUnmarked: true,
  }), { code: "changed" });
  const id = oldId("me", [task!.slice("task:".length), "acceptance"]);
  Object.assign(files, {
    [`Orbit/data/state/notify--${DEVICE}.json`]: account(DEVICE, { [`t:${id}`]: [1, Date.parse(one!.since!)] }),
    [`.obsidian/plugins/orbit-notify/delivery/${DEVICE}/state.json`]: delivery("me", [{ id, kind: "task", category: "assignment", reason: ACCEPTANCE, targetId: task!.slice("task:".length) }]),
  });
  assert.deepEqual(await take(), { taken: 0, left: [] });
  assert.deepEqual((await list()).map(row => row.read), [false]);
});

test("an old row of the comment that waits now is found by its round, and a read mark older than the entry is stale", { tags: ["inbox.reminder-import"] }, () => {
  const id = "8b1d2f3a-4c5e-4f60-9a7b-8c9d0e1f2a3b", other = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", now = Date.UTC(2026, 11, 29);
  const one = { round: `comment:${digest(id)}`, since: new Date(now).toISOString() } as Listed;
  const kept = new Map<string, readonly [unknown, number]>([[`a:${id}`, [now, now]], [`t:${id}`, [1, now - HOUR]]]);
  assert.deepEqual(oldSetFor(one, [{ id, commentId: id }], kept, now), { away: true });
  assert.deepEqual(oldSetFor(one, [{ id: other, commentId: other }], kept, now), null);
  assert.deepEqual(oldSetFor(one, [{ id }], new Map([[`t:${id}`, [1, now - HOUR]]]), now), null);
});
