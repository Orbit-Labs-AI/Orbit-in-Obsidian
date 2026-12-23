import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, DAY, HOUR, MINUTE } from "./helpers/member-devices.mjs";
import { indexed } from "./helpers/moves-index.mjs";

const NAME = "Weekly.md", FIRST = page(["# Week 50"]), SECOND = page(["# Week 51, quite another page"]), THIRD = page(["# Week 52, a third one"]);

const readers = (t, ...names) => readersOf(t, names);
async function readersOf(t, names, roundOf = () => ({})) {
  const team = createTeam(t, { files: { "Home.md": page(["# Home"]) } }), { clock } = team, devices = [];
  for (const name of names.length ? names : ["desk"]) {
    let asked = [];
    const listed = () => {
      const { computeReminders } = device.source("orbit-collab-core/reminders.js"), { moves } = device.api;
      const pages = asked.map(path => ({ path, info: { state: "pending", reviewers: ["bob"], decisionId: "", round: 1, authors: ["alice"], ...roundOf() } }));
      return computeReminders({ actor: "bob", members: device.api.getMembers(), pages, takenAt: path => moves.names(path)[0].took, now: new Date(clock.now()) }).rows;
    };
    const device = await team.ready("bob", name, { reminders: () => (asked.length ? listed() : []) }), { plugin, api } = device, { moves, lifecycle } = indexed(device);
    await clock.until(moves.start());
    await clock.until(lifecycle.start());
    const reminders = async () => (await clock.until(plugin.snapshot({ fresh: true }))).rows;
    devices.push(Object.assign(device, {
      reminders,
      async sees(paths) {
        await device.pulled();
        asked = paths;
        await clock.until(moves.refresh());
        await device.cycle();
        await clock.advance(6 * MINUTE);
        await device.cycle();
      },
      async list() {
        const rows = await reminders(), { open, archived } = plugin.todoList(rows, api, "bob", clock.now());
        return { open: open.map(row => [row.targetId, plugin.todoRead(row.id, "bob")]), archived: archived.map(row => row.targetId) };
      },
      async does(what, path) {
        const rows = await reminders(), { id } = rows.find(row => row.targetId === path);
        if (what === "opened") plugin.markTodos([id], true, { actor: "bob" });
        if (what === "marked as unread") plugin.markTodos([id], false, { actor: "bob" });
        if (what === "archived") plugin.archiveTodos([id], rows, "bob");
        if (what === "restored") plugin.restoreTodo(id, rows.find(row => row.id === id), "bob");
        if (what === "put off") await clock.until(plugin.snooze(id, DAY));
        await clock.advance(HOUR);
      },
    }));
  }
  return {
    team, devices,
    async waiting(paths, changes, ...seenBy) {
      if (changes) team.commit("alice", changes);
      for (const device of seenBy.length ? seenBy : devices) await device.sees(paths);
      await clock.advance(HOUR);
    },
  };
}
const rang = device => device.banners.length;

describe("what the reader did with a review and the names its page had", () => {
  it("a review that was opened stays opened, without another banner, when its page takes a used name, also if the review of the page before it was opened later", async t => {
    const { devices: [desk], waiting } = await readers(t);
    await waiting([NAME], { [NAME]: FIRST });
    await waiting([NAME, "Draft.md"], { "Draft.md": SECOND });
    await desk.does("opened", "Draft.md");
    await desk.does("opened", NAME);
    const before = rang(desk);
    await waiting(["Weekly 50.md", "Draft.md"], { [NAME]: null, "Weekly 50.md": FIRST });
    await waiting(["Weekly 50.md", NAME], { "Draft.md": null, [NAME]: SECOND });
    assert.deepEqual([(await desk.list()).open, rang(desk) - before], [[["Weekly 50.md", true], [NAME, true]], 0]);
  });

  for (const done of ["opened", "archived"]) {
    it(`a review that nobody touched stays open and unread when the reviews of the next pages of its name are ${done}`, async t => {
      const { devices: [desk], waiting } = await readers(t), left = names => names.map(name => [name, false]);
      const settled = (...names) => (done === "opened" ? { open: names.map(name => [name, true]), archived: [] } : { open: [], archived: names });
      const expected = (untouched, ...rest) => { const { open, archived } = settled(...rest); return { open: [...left([untouched]), ...open], archived }; };
      await waiting([NAME], { [NAME]: FIRST });
      await waiting(["Weekly 50.md"], { [NAME]: null, "Weekly 50.md": FIRST });
      await waiting(["Weekly 50.md", NAME], { [NAME]: SECOND });
      assert.deepEqual((await desk.list()).open, left(["Weekly 50.md", NAME]));
      await desk.does(done, NAME);
      assert.deepEqual(await desk.list(), expected("Weekly 50.md", NAME));
      await waiting(["Weekly 50.md", "Weekly 51.md"], { [NAME]: null, "Weekly 51.md": SECOND });
      assert.deepEqual(await desk.list(), expected("Weekly 50.md", "Weekly 51.md"));
      await waiting(["Weekly 50.md", "Weekly 51.md", NAME], { [NAME]: THIRD });
      const { open, archived } = await desk.list();
      assert.deepEqual([open.filter(([, read]) => !read).map(([name]) => name), archived], [["Weekly 50.md", NAME], settled("Weekly 51.md").archived]);
    });
  }

  const REVISED = { state: "revised" }, PENDING = { state: "pending" }, CHANGES = { state: "changes-requested", reviewers: ["alice"], authors: ["bob"] };
  for (const [asks, round, done, open, archived, later] of [
    ["a re-review", REVISED, "opened", [[NAME, true]], [], 0], ["a re-review", REVISED, "archived", [], [NAME], 0], ["a re-review", REVISED, "put off", [[NAME, false]], [], 1],
    ["a review", PENDING, "opened", [[NAME, true]], [], 0], ["a request for changes", CHANGES, "archived", [], [NAME], 0],
  ]) {
    it(`${asks} that was ${done} in the second round stays ${done}, without another banner, when its page takes a name that another page had`, async t => {
      let since = "";
      const { team, devices: [desk], waiting } = await readersOf(t, ["desk"], () => ({ round: 2, since, ...round }));
      await waiting([], { [NAME]: FIRST });
      await waiting([], { [NAME]: null, "Weekly 50.md": FIRST });
      since = new Date(team.clock.now()).toISOString();
      await waiting(["Draft.md"], { "Draft.md": SECOND });
      await desk.does(done, "Draft.md");
      const before = rang(desk);
      await waiting([NAME], { "Draft.md": null, [NAME]: SECOND });
      assert.deepEqual([await desk.list(), rang(desk) - before], [{ open, archived }, 0]);
      team.clock.sleepComputer(DAY);
      await desk.cycle();
      assert.equal(rang(desk) - before, later, "a day later");
    });
  }

  it("a new round of a review is unread, whatever was done in the round before under an earlier name of its page", async t => {
    let round = { round: 2, state: "revised", since: "" };
    const { team, devices: [desk], waiting } = await readersOf(t, ["desk"], () => round);
    round.since = new Date(team.clock.now()).toISOString();
    await waiting(["Draft.md"], { "Draft.md": FIRST });
    await desk.does("archived", "Draft.md");
    round = { round: 3, state: "revised", since: new Date(team.clock.now()).toISOString() };
    await waiting([NAME], { "Draft.md": null, [NAME]: FIRST });
    assert.deepEqual(await desk.list(), { open: [[NAME, false]], archived: [] });
  });

  for (const last of ["Three.md", "One.md"]) {
    it(`a review that was marked as unread under its second name stays unread when the page is renamed to ${last}`, async t => {
      const { devices: [desk], waiting } = await readers(t);
      await waiting(["One.md"], { "One.md": FIRST });
      await desk.does("opened", "One.md");
      await waiting(["Two.md"], { "One.md": null, "Two.md": FIRST });
      await desk.does("marked as unread", "Two.md");
      const before = rang(desk);
      await waiting([last], { "Two.md": null, [last]: FIRST });
      assert.deepEqual([(await desk.list()).open, rang(desk) - before], [[[last, false]], 0]);
    });
  }

  it("an archived review that is brought back leaves the archived review of the next page of its name where it is", async t => {
    const { devices: [desk], waiting } = await readers(t);
    await waiting([NAME], { [NAME]: FIRST });
    await desk.does("archived", NAME);
    await waiting(["Weekly 50.md"], { [NAME]: null, "Weekly 50.md": FIRST });
    await waiting(["Weekly 50.md", NAME], { [NAME]: SECOND });
    await desk.does("archived", NAME);
    assert.deepEqual(await desk.list(), { open: [], archived: [NAME, "Weekly 50.md"] });
    await desk.does("restored", "Weekly 50.md");
    assert.deepEqual(await desk.list(), { open: [["Weekly 50.md", true]], archived: [NAME] });
  });

  it("a review that was put off reminds once, at the end of its time, when its page is renamed meanwhile, and not again on another device", async t => {
    const { team, devices: [desk, laptop], waiting } = await readers(t, "desk", "laptop");
    await waiting([NAME], { [NAME]: FIRST }, desk);
    assert.equal(rang(desk), 1);
    await desk.does("put off", NAME);
    await team.share(desk, laptop);
    await waiting(["Weekly 50.md"], { [NAME]: null, "Weekly 50.md": FIRST });
    assert.deepEqual([rang(desk), rang(laptop)], [1, 0], "before the end");
    await team.share(desk, laptop);
    team.clock.sleepComputer(DAY);
    await desk.cycle();
    await team.share(desk, laptop);
    await laptop.cycle();
    const at = [rang(desk), rang(laptop)];
    assert.deepEqual(at, [2, 0], "at the end");
    await waiting(["Report.md"], { "Weekly 50.md": null, "Report.md": FIRST });
    assert.deepEqual([rang(desk), rang(laptop)], at, "after the next rename");
  });

  it("the time for which a review was put off does not hold back the review of the next page of its name on another device", async t => {
    const { team, devices: [desk, laptop], waiting } = await readers(t, "desk", "laptop");
    await waiting([NAME], { [NAME]: FIRST }, desk);
    await desk.does("put off", NAME);
    await team.share(desk, laptop);
    await waiting([], { [NAME]: null, "Weekly 50.md": FIRST }, desk);
    await waiting([NAME], { [NAME]: SECOND }, laptop);
    assert.equal(rang(laptop), 1);
  });

  it("a review that was announced raises no second banner when its page is renamed, soon or after weeks, nor on a device that sees it only then", async t => {
    const { team, devices: [desk, laptop], waiting } = await readers(t, "desk", "laptop");
    await waiting([NAME], { [NAME]: FIRST }, desk);
    await team.share(desk, laptop);
    await waiting(["Weekly 50.md"], { [NAME]: null, "Weekly 50.md": FIRST });
    assert.deepEqual([rang(desk), rang(laptop), (await desk.list()).open], [1, 0, [["Weekly 50.md", false]]]);
    team.clock.sleepComputer(40 * DAY);
    await waiting(["Report.md"], { "Weekly 50.md": null, "Report.md": FIRST });
    assert.deepEqual([rang(desk), rang(laptop), (await desk.list()).open], [1, 0, [["Report.md", false]]]);
  });

  it("what was done with a review on two devices stays with its page when its rename and the next page of its name arrive in one pull", async t => {
    const { team, devices: [desk, laptop], waiting } = await readers(t, "desk", "laptop");
    await waiting([NAME], { [NAME]: FIRST });
    await desk.does("opened", NAME);
    await laptop.does("put off", NAME);
    team.commit("alice", { [NAME]: null, "Weekly 50.md": FIRST });
    await team.clock.advance(MINUTE);
    await waiting(["Weekly 50.md", NAME], { [NAME]: SECOND });
    await team.share(desk, laptop);
    const expected = { open: [["Weekly 50.md", true], [NAME, false]], archived: [] }, before = rang(laptop);
    assert.deepEqual([await desk.list(), await laptop.list()], [expected, expected]);
    team.clock.sleepComputer(DAY);
    await laptop.cycle();
    assert.deepEqual(laptop.banners.slice(before).map(text => text.split(":")[0]), ["Weekly 50"]);
  });

  it("a review that is archived at once on a device whose clock is behind leaves the review of the page that had the name before open", async t => {
    const { team, devices: [desk], waiting } = await readers(t);
    await waiting([NAME], { [NAME]: FIRST });
    team.commit("alice", { [NAME]: null, "Weekly 50.md": FIRST });
    team.commit("alice", { [NAME]: SECOND }, { at: team.clock.now() + 10 * MINUTE });
    await desk.sees(["Weekly 50.md", NAME]);
    await desk.does("archived", NAME);
    assert.deepEqual(await desk.list(), { open: [["Weekly 50.md", false]], archived: [NAME] });
  });

  it("a review that was opened on a device that did not know the new name yet counts as opened", async t => {
    const { team, devices: [desk, laptop], waiting } = await readers(t, "desk", "laptop");
    await waiting([NAME], { [NAME]: FIRST });
    await waiting(["Weekly 50.md"], { [NAME]: null, "Weekly 50.md": FIRST }, desk);
    await laptop.does("opened", NAME);
    await team.share(desk, laptop);
    assert.deepEqual(await desk.list(), { open: [["Weekly 50.md", true]], archived: [] });
  });
});
