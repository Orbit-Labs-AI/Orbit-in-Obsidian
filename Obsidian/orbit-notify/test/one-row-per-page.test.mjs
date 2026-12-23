import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, HOUR, IDENTITY_STEPS, MINUTE, OTHER_SESSION, SESSION } from "./helpers/member-devices.mjs";
import { indexed } from "./helpers/moves-index.mjs";

const DRAFT = "Draft.md", PLAN = "Plan.md", AGENDA = "Agenda.md", THIRD_SESSION = "c3d4e5f6a1b2";
const TEXT = ["# Plan", "Ada opens the meeting.", "Ben takes the notes.", "Cleo reports on June.", "Dan reports on July.", "Eve reports on August."];
const LINES = ["The budget has three parts.", "The second part is June.", "The third part is open.", "The fourth part is new."];
const mine = (...lines) => page(lines, { Owner: "bob" }), upTo = (count, text = TEXT) => mine(...text, ...LINES.slice(0, count));

async function devices(t, files, ...names) {
  const team = createTeam(t, { files: { "Home.md": page(["# Home"]), ...files } }), all = [];
  for (const name of names.length ? names : ["bob"]) {
    const bob = await team.ready("bob", name), { moves, lifecycle } = indexed(bob);
    await team.clock.until(moves.start());
    await team.clock.until(lifecycle.start());
    all.push(Object.assign(bob, { moves }));
  }
  const pull = async bob => {
    await bob.pulled();
    await team.clock.until(bob.moves.refresh());
    await team.clock.advance(6 * MINUTE);
    await bob.cycle();
  };
  const rows = (bob, sender = "alice") => bob.plugin.activity("bob").filter(row => row.kind === "edit" && row.sender === sender).map(row => [row.path, row.added || 0, row.removed || 0, row.read]).sort();
  return { team, all, bob: all[0], pull, rows, takes: async (login, changes, options) => { team.commit(login, changes, options); for (const bob of all) await pull(bob); } };
}

describe("one unread row for each page and author, with all that was written since the reader last looked", () => {
  for (const [title, first, second] of [["in two editing sessions", { session: SESSION }, { session: OTHER_SESSION }], ["without a session", {}, {}]]) {
    it(`what is written after a rename that also changed the text joins the row, ${title}`, async t => {
      const { team, bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
      await takes("alice", { [DRAFT]: null, [PLAN]: upTo(1) }, first);
      assert.deepEqual(rows(bob), [[PLAN, 1, 0, false]]);
      await team.clock.advance(HOUR);
      await takes("alice", { [PLAN]: upTo(3) }, second);
      assert.deepEqual([rows(bob), bob.banners.length], [[[PLAN, 3, 0, false]], 1]);
      bob.read(...bob.rows().map(row => row.id));
      await takes("alice", { [PLAN]: upTo(4) }, { session: THIRD_SESSION });
      assert.deepEqual(rows(bob), [[PLAN, 1, 0, false], [PLAN, 3, 0, true]]);
    });
  }

  it("a page that is renamed twice, and one that gets its first name back, keep their row", async t => {
    for (const last of [AGENDA, DRAFT]) {
      const { bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
      await takes("alice", { [DRAFT]: null, [PLAN]: upTo(1) }, { session: SESSION });
      await takes("alice", { [PLAN]: null, [last]: upTo(2) }, { session: OTHER_SESSION });
      await takes("alice", { [last]: upTo(3) }, { session: THIRD_SESSION });
      assert.deepEqual([rows(bob), bob.banners.length], [[[last, 3, 0, false]], 1], last);
    }
  });

  it("the lines of a colleague who wrote under a name in between are not counted as the author's", async t => {
    const { bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
    await takes("alice", { [DRAFT]: null, [PLAN]: upTo(1) }, { session: SESSION });
    await takes("carol", { [PLAN]: mine(TEXT[0], "Carol asks for a room.", ...TEXT.slice(1), LINES[0]) }, { session: THIRD_SESSION });
    await takes("alice", { [PLAN]: null, [AGENDA]: mine(TEXT[0], "Carol asks for a room.", ...TEXT.slice(1), ...LINES.slice(0, 2)) }, { session: OTHER_SESSION });
    assert.deepEqual([rows(bob), rows(bob, "carol")], [[[AGENDA, 2, 0, false]], [[AGENDA, 1, 0, false]]]);
  });

  for (const [title, session] of [["in the same editing session", SESSION], ["in the next one", OTHER_SESSION]]) {
    it(`what the author writes after a colleague has renamed the page joins the row, ${title}`, async t => {
      const { bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
      await takes("alice", { [DRAFT]: upTo(1) }, { session: SESSION });
      await takes("carol", { [DRAFT]: null, [PLAN]: upTo(1) });
      await takes("alice", { [PLAN]: upTo(3) }, { session });
      assert.deepEqual([rows(bob), rows(bob, "carol"), bob.banners.length], [[[PLAN, 3, 0, false]], [], 1]);
    });
  }

  it("a page keeps its row when another page has taken its old name, also one by the same author", async t => {
    for (const login of ["carol", "alice"]) {
      const { bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) }), other = ["# Reading notes", "The first chapter is about history."];
      await takes("alice", { [DRAFT]: null, [PLAN]: upTo(1) }, { session: SESSION });
      await takes(login, { [DRAFT]: mine(...other) }, { session: THIRD_SESSION });
      await takes("alice", { [PLAN]: upTo(3) }, { session: OTHER_SESSION });
      assert.deepEqual(rows(bob), [[PLAN, 3, 0, false]], login);
      await takes("alice", { [DRAFT]: mine(...other, "The second chapter is about trade.") }, { session: "d4e5f6a1b2c3" });
      assert.deepEqual([rows(bob), bob.banners.length], [[[DRAFT, 1, 0, false], [PLAN, 3, 0, false]], 2], login);
    }
  });

  it("a draft that becomes the next weekly report is compared with the draft, not with the report of last week", async t => {
    const { bob, rows, takes } = await devices(t, { "Weekly.md": mine("# Week 50", "June is closed.", "July is planned."), [DRAFT]: upTo(0) });
    await takes("alice", { [DRAFT]: upTo(1) }, { session: SESSION });
    await takes("carol", { "Weekly.md": null, "Reports/Week 50.md": mine("# Week 50", "June is closed.", "July is planned.") });
    await takes("alice", { [DRAFT]: null, "Weekly.md": upTo(1) }, { session: OTHER_SESSION });
    await takes("alice", { "Weekly.md": upTo(3) }, { session: OTHER_SESSION });
    assert.deepEqual(rows(bob), [["Weekly.md", 3, 0, false]]);
  });

  it("two pages that swap their names keep a row each, with their own lines only", async t => {
    const other = count => mine("# Reading notes", "The first chapter is about history.", "The second chapter is about trade.", ...LINES.slice(0, count).map(line => `${line} Really.`));
    const { bob, rows, takes } = await devices(t, { [AGENDA]: upTo(0), [PLAN]: other(0) });
    await takes("alice", { [AGENDA]: upTo(1) }, { session: SESSION });
    await takes("alice", { [PLAN]: other(1) }, { session: OTHER_SESSION });
    for (const changes of [{ [AGENDA]: null, [DRAFT]: upTo(1) }, { [PLAN]: null, [AGENDA]: other(1) }, { [DRAFT]: null, [PLAN]: upTo(1) }]) await takes("carol", changes);
    await takes("alice", { [PLAN]: upTo(3) }, { session: THIRD_SESSION });
    await takes("alice", { [AGENDA]: other(4) }, { session: "d4e5f6a1b2c3" });
    assert.deepEqual([rows(bob), bob.banners.length], [[[AGENDA, 4, 0, false], [PLAN, 3, 0, false]], 2]);
  });

  it("a rename that a colleague made offline, and that is merged while the author goes on, keeps the row", async t => {
    const { team, bob, pull, rows, takes } = await devices(t, { [DRAFT]: upTo(0) }), { lab } = team;
    const folder = lab.clone("carol", "carol-offline"), git = (...args) => lab.git(folder, ...args);
    await takes("alice", { [DRAFT]: upTo(1) }, { session: SESSION });
    git("mv", DRAFT, PLAN);
    git("commit", "-q", "-m", "docs: carol renames");
    await takes("alice", { [DRAFT]: upTo(2) }, { session: SESSION });
    git("pull", "-q", "--no-rebase", "--no-edit", "origin", lab.branch);
    git("push", "-q", "origin", lab.branch);
    await pull(bob);
    for (const [count, session] of [[3, SESSION], [4, OTHER_SESSION]]) {
      await takes("alice", { [PLAN]: upTo(count) }, { session });
      assert.deepEqual([rows(bob), bob.banners.length], [[[PLAN, count, 0, false]], 1]);
    }
  });

  it("a page of three words that is renamed and changed is one page for the inbox, before and after the row is there", async t => {
    const short = ["Ask Ben today."];
    for (const before of [0, 1]) {
      const { bob, rows, takes, team, pull } = await devices(t, { [DRAFT]: upTo(0, short) });
      if (before) await takes("alice", { [DRAFT]: upTo(1, short) }, { session: SESSION });
      team.commit("alice", { [DRAFT]: null, [PLAN]: upTo(before, short) }, { session: OTHER_SESSION });
      team.commit("alice", { [PLAN]: upTo(before + 1, short) }, { session: OTHER_SESSION });
      await pull(bob);
      assert.deepEqual(rows(bob), [[PLAN, before + 1, 0, false]], String(before));
      await takes("alice", { [PLAN]: upTo(before + 2, short) }, { session: THIRD_SESSION });
      assert.deepEqual([rows(bob), bob.banners.length], [[[PLAN, before + 2, 0, false]], 1], String(before));
    }
  });

  it("the row goes when the author takes everything back under the new name", async t => {
    const { bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
    await takes("alice", { [DRAFT]: null, [PLAN]: upTo(1) }, { session: SESSION });
    await takes("alice", { [PLAN]: upTo(0) }, { session: OTHER_SESSION });
    assert.deepEqual(rows(bob), []);
  });

  it("a change of a line that the reader wrote after the row began is not lost", async t => {
    const theirs = (first, last) => page([first, ...TEXT, last], { Owner: "carol" }), head = () => bob.plugin.activity("bob").find(row => row.kind === "edit").head;
    const { bob, rows, takes } = await devices(t, { [DRAFT]: page(["# Plan"], { Owner: "carol" }) });
    await takes("bob", { [DRAFT]: theirs("", "Bob brings the tables.") });
    await takes("alice", { [DRAFT]: theirs("", "Bob brings two tables.") }, { session: SESSION });
    await takes("bob", { [DRAFT]: theirs("Bob asks for a room.", "Bob brings the tables.") });
    assert.deepEqual([rows(bob), head() === bob.head()], [[[DRAFT, 1, 1, false]], false]);
    await takes("alice", { [DRAFT]: theirs("Bob asks for a large room.", "Bob brings the tables.") }, { session: OTHER_SESSION });
    assert.deepEqual([rows(bob), head() === bob.head(), bob.banners.length], [[[DRAFT, 1, 1, false]], true, 1]);
  });

  it("two devices of the reader show the same row, one that saw each change and one that was away, and what one has read is read on the other", async t => {
    const { team, all: [desk, bag], rows, pull } = await devices(t, { [DRAFT]: upTo(0) }, "desk", "bag");
    for (const [changes, session] of [[{ [DRAFT]: upTo(1) }, SESSION], [{ [DRAFT]: null, [PLAN]: upTo(2) }, OTHER_SESSION], [{ [PLAN]: null, [AGENDA]: upTo(3) }, THIRD_SESSION]]) {
      team.commit("alice", changes, { session });
      await pull(desk);
    }
    await pull(bag);
    assert.deepEqual([rows(desk), rows(bag)], [[[AGENDA, 3, 0, false]], [[AGENDA, 3, 0, false]]]);
    desk.read(...desk.rows().map(row => row.id));
    await team.share(desk, bag);
    assert.deepEqual([rows(desk), rows(bag)], [[[AGENDA, 3, 0, true]], [[AGENDA, 3, 0, true]]]);
  });

  it("a page that is deleted in the commit in which another page takes its old name brings no second mention and no banner for what the reader has read in that other page", async t => {
    const REPORT = "Report.md", ASIDE = "Report old.md", NEXT = "Report v2.md", asked = mine("# Report, second version", "@小鲍 please confirm the budget.", "Cleo drew the charts.");
    const { team, bob, takes } = await devices(t, { [REPORT]: upTo(0), [NEXT]: mine("# Report, second version") });
    await takes("carol", { [NEXT]: asked }, { session: SESSION });
    bob.read(...bob.rows().map(row => row.id));
    await takes("alice", { [REPORT]: null, [ASIDE]: upTo(0) });
    await team.clock.advance(3 * HOUR);
    await takes("alice", { [ASIDE]: null, [NEXT]: null, [REPORT]: asked });
    assert.deepEqual([bob.rows().filter(row => row.kind === "mention").map(row => [row.sender, row.path, row.read]), bob.banners.length], [[["carol", REPORT, true]], 1]);
  });

  it("the lines written before a rename stay in the inbox when Identity cannot tell the names of a page and its last session goes on", async t => {
    const { bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
    await takes("alice", { [DRAFT]: upTo(1) }, { session: SESSION });
    await takes("carol", { [DRAFT]: null, [PLAN]: upTo(1) }, { session: THIRD_SESSION });
    await takes("alice", { [PLAN]: upTo(2) }, { session: OTHER_SESSION });
    assert.deepEqual(rows(bob), [[PLAN, 2, 0, false]]);
    delete bob.api.moves.names;
    await takes("alice", { [PLAN]: upTo(3) }, { session: OTHER_SESSION });
    assert.deepEqual(rows(bob), [[PLAN, 2, 0, false], [PLAN, 2, 0, false]], "the first two lines, and the two of the last session");
  });

  describe("when the names of the pages cannot be read for more than ten minutes after a start", () => {
    for (const by of ["alice", "carol"]) {
      it(`a row that began under the page's earlier name keeps the lines written before ${by} renamed it, when its last session goes on`, async t => {
        const { team, bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
        await takes("alice", { [DRAFT]: upTo(1) }, { session: SESSION });
        await takes(by, { [DRAFT]: null, [PLAN]: upTo(1) }, { session: THIRD_SESSION });
        await takes("alice", { [PLAN]: upTo(2) }, { session: OTHER_SESSION });
        assert.deepEqual(rows(bob), [[PLAN, 2, 0, false]]);
        await team.clock.until(bob.flush());
        bob.end();
        team.commit("alice", { [PLAN]: upTo(3) }, { session: OTHER_SESSION });
        bob.pull();
        await bob.start({ identity: [] });
        const { moves, lifecycle } = indexed(bob);
        await bob.identityReaches(...IDENTITY_STEPS);
        await bob.cycle();
        await team.clock.advance(12 * MINUTE);
        await bob.cycle();
        await team.clock.until(moves.start());
        await team.clock.until(lifecycle.start());
        Object.assign(bob, { moves });
        await takes("alice", { [PLAN]: upTo(4) }, { session: OTHER_SESSION });
        assert.deepEqual(rows(bob), [[PLAN, 4, 0, false]]);
      });
    }


    for (const [title, night, expected] of [
      ["a row whose last session goes on stays one row, with each line counted once", upTo(3), [[DRAFT, 3, 0, false]]],
      ["a row whose last session takes everything back leaves the inbox", upTo(0), []],
    ]) it(title, async t => {
      const { team, bob, rows, takes } = await devices(t, { [DRAFT]: upTo(0) });
      await takes("alice", { [DRAFT]: upTo(1) }, { session: SESSION });
      await takes("alice", { [DRAFT]: upTo(2) }, { session: OTHER_SESSION });
      assert.deepEqual(rows(bob), [[DRAFT, 2, 0, false]]);
      await team.clock.until(bob.flush());
      bob.end();
      team.commit("alice", { [DRAFT]: night }, { session: OTHER_SESSION });
      bob.pull();
      await bob.start({ identity: [] });
      indexed(bob);
      await bob.identityReaches(...IDENTITY_STEPS);
      await bob.cycle();
      await team.clock.advance(12 * MINUTE);
      await bob.cycle();
      assert.deepEqual(rows(bob), expected);
    });
  });
});
