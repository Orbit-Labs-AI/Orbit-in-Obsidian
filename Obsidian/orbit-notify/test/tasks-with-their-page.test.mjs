import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, DAY, HOUR, MINUTE } from "./helpers/member-devices.mjs";

const PLAN = "Notes/Plan.md";
const START = Date.parse("2026-12-01T09:00:00.000Z");
const PLAN_FATE = Object.freeze({ archived: { state: "archived", at: "2026-12-20T08:00:00.000Z", actor: "alice" }, deleted: { state: "deleted", at: "2026-12-20T08:00:00.000Z", actor: "alice" } });

function assigned(id, values = {}) {
  return {
    id, kind: "task", nativeKind: "task", assignees: ["bob"], conflicts: {}, source: { path: "Agent/people/alice/tasks.md" },
    values: { title: `Prepare ${id}`, status: "todo", owner: "alice", createdBy: "alice", links: [PLAN], ...values },
    history: [{ id: `${id}-made`, at: new Date(START).toISOString(), actor: "alice", parents: [], patch: {} }],
  };
}

function remindersOf(device) {
  const { ReminderService } = device.source("orbit-collab-core/reminders.js"), { app, api, login } = device;
  const plugin = {
    app, api, settings: { remindersEnabled: true }, settingsTrusted: true, journal: { errors: () => [], list: () => [] },
    workspaceService: { ...api.workspace, recordsRevision: 1 },
    getActor: () => login, deviceId: () => null, registerEvent() {}, registerDomEvent() {}, addStatusBarItem: () => device.window.document.createElement("div"), setIssue() {}, notifyError() {},
  };
  return new ReminderService(plugin);
}

async function withTasks(t, tasks, { isRead = true } = {}) {
  const team = createTeam(t, { files: { [PLAN]: page(["# Plan"]) }, now: START }), fates = new Map(), records = new Map(tasks.map(task => [task.id, task]));
  let service = null, read = isRead;
  const bob = await team.device("bob", "bob", {
    reminders: () => service?.list() ?? [],
    api: {
      list: kind => (kind === "task" ? [...records.values()] : []), get: (kind, id) => (kind === "task" && records.get(id)) || null, journalRevision: () => "1:",
      references: { version: 1, ready: () => read, recordState: (kind, id) => (kind === "task" && fates.get(id)) || null },
    },
  });
  const { plugin, app, api } = bob;
  await team.clock.until(plugin.refresh());
  service = remindersOf(bob);
  await service.start();
  app.workspace.trigger("orbit-reminders:changed");
  const says = async change => {
    change?.();
    app.workspace.trigger("orbit-references:changed", {});
    await team.clock.advance(MINUTE);
  };
  return {
    team, bob, service, records, says,
    page: (fate, ...ids) => says(() => { for (const id of ids) if (fate) fates.set(id, PLAN_FATE[fate]); else fates.delete(id); }),
    async sleeps(ms) {
      await team.clock.sleepComputer(ms);
      await team.clock.advance(MINUTE);
      await bob.cycle();
    },
    readsPages: () => says(() => { read = true; }),
    async unread(look) { await says(() => { read = false; }); await look(); await says(() => { read = true; }); },
    async shown() {
      const { rows } = await team.clock.until(plugin.snapshot({ fresh: true })), { open, archived } = plugin.todoList(rows, api, "bob", team.clock.now());
      return { open: open.map(row => row.targetId), ended: archived.map(row => [row.targetId, row.ended]) };
    },
    async numbers() {
      const { project } = await team.clock.until(plugin.statsData({ days: 30 })), { events } = await team.clock.until(plugin.bulletinData("month"));
      const { total, open: isOpen, overdue, created } = project.tasks;
      return { total, open: isOpen, overdue, created, listed: events.filter(event => event.type === "task").map(event => event.id).sort() };
    },
  };
}

describe("the to-do of a task whose page is archived or deleted", () => {
  it("ends with the page, stands under Archived, and is open again without another banner when the page is back, also weeks after it was assigned", async t => {
    const world = await withTasks(t, [assigned("t1"), assigned("t2", { status: "in-review", owner: "bob", createdBy: "bob" })]), { team, bob } = world;
    await bob.cycle();
    assert.deepEqual([(await world.shown()).open, bob.banners.length], [["t1", "t2"], 1]);
    await world.sleeps(35 * DAY);
    assert.deepEqual((await world.shown()).open, ["t1", "t2"]);
    const before = bob.banners.length;
    await world.page("archived", "t1", "t2");
    assert.deepEqual(await world.shown(), { open: [], ended: [["t1", "ended"], ["t2", "ended"]] });
    await team.clock.advance(HOUR);
    await bob.cycle();
    await world.page(null, "t1", "t2");
    assert.deepEqual([await world.shown(), bob.banners.length - before], [{ open: ["t1", "t2"], ended: [] }, 0]);
  });

  it("is not shown while the task is deleted with its page, and is open again when both are back", async t => {
    const world = await withTasks(t, [assigned("t1")]);
    await world.says();
    await world.shown();
    await world.page("deleted", "t1");
    assert.deepEqual(await world.shown(), { open: [], ended: [] });
    await world.page(null, "t1");
    assert.deepEqual(await world.shown(), { open: ["t1"], ended: [] });
  });

  it("stays open and raises no banner until Orbit has read what became of the pages, and then rings once for the tasks that are left", async t => {
    const world = await withTasks(t, [assigned("t1"), assigned("t2")], { isRead: false }), { team, bob } = world;
    await world.page("archived", "t1");
    await team.clock.advance(5 * MINUTE);
    await bob.cycle();
    assert.deepEqual([await world.shown(), bob.banners.length], [{ open: ["t1", "t2"], ended: [] }, 0]);
    await world.readsPages();
    assert.deepEqual([await world.shown(), bob.banners.length], [{ open: ["t2"], ended: [] }, 1]);
    assert.match(bob.banners[0], /t2/);
    await team.clock.advance(HOUR);
    await bob.cycle();
    assert.equal(bob.banners.length, 1);
  });

  it("that was put off rings once, when Orbit has read what became of the pages, if its time came before that", async t => {
    const world = await withTasks(t, [assigned("t1")]), { team, bob } = world;
    await bob.cycle();
    const { rows } = await team.clock.until(bob.plugin.snapshot({ fresh: true })), before = bob.banners.length;
    await team.clock.until(bob.plugin.snooze(rows[0].id, HOUR));
    await world.unread(async () => {
      await team.clock.advance(2 * HOUR);
      await bob.cycle();
      assert.equal(bob.banners.length - before, 0);
    });
    await team.clock.advance(HOUR);
    await bob.cycle();
    assert.equal(bob.banners.length - before, 1);
  });

  it("keeps the time at which it ended through a start that has not read the pages yet", async t => {
    const world = await withTasks(t, [assigned("t1")]), { team, bob } = world, endedAt = async () => {
      const { rows, api } = await team.clock.until(bob.plugin.snapshot({ fresh: true }));
      return bob.plugin.todoList(rows, api, "bob", team.clock.now()).archived[0].archivedAt;
    };
    await world.says();
    await world.shown();
    await world.page("archived", "t1");
    const ended = await endedAt();
    await world.sleeps(3 * DAY);
    await world.unread(async () => { assert.deepEqual((await world.shown()).open, ["t1"]); });
    assert.equal(await endedAt(), ended);
  });
});

describe("the statistics and Team activity", () => {
  it("leave out a task that was archived or deleted with its page, and count it again when the page is back", async t => {
    const late = { due: "2026-11-30" }, world = await withTasks(t, [assigned("t1", late), assigned("t2", late), assigned("t3")]);
    const all = { total: 3, open: 3, overdue: 2, created: 3, listed: ["t1", "t2", "t3"] };
    assert.deepEqual(await world.numbers(), all);
    await world.page("archived", "t1");
    await world.page("deleted", "t2");
    assert.deepEqual(await world.numbers(), { total: 1, open: 1, overdue: 0, created: 1, listed: ["t3"] });
    await world.page(null, "t1", "t2");
    assert.deepEqual(await world.numbers(), all);
  });
});
