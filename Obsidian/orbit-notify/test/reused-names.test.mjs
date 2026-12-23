import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, HOUR, IDENTITY_STEPS, MINUTE, OTHER_SESSION, SESSION } from "./helpers/member-devices.mjs";
import { indexed } from "./helpers/moves-index.mjs";

const OLD = "Untitled.md", NEW = "Minutes.md";
const ASKED = page(["# Meeting", "", "@小鲍 please confirm the budget.", "", "The budget has three parts."], { Owner: "alice" });
const HOME = { files: { "Home.md": page(["# Home"]) } };
const OTHER = page(["# Reading notes", "", "The first chapter is about history."], { Owner: "carol" });

async function ready(team, name = "bob", options = {}) {
  const bob = await team.ready("bob", name, options), { app, api } = bob, { moves, lifecycle } = indexed(bob);
  await team.clock.until(moves.start());
  await team.clock.until(lifecycle.start());
  const opened = [];
  app.workspace.getLeaf = () => ({ view: {}, openFile: async file => { opened.push(file.path); } });
  const seen = (...kinds) => bob.rows().filter(row => kinds.includes(row.kind)).map(row => [row.kind, row.path, row.read]);
  return {
    ...bob, device: bob, moves, opened, seen,
    async takes(login, changes, options) {
      team.commit(login, changes, options);
      await bob.pulled();
      await team.clock.until(moves.refresh());
      await team.clock.advance(6 * MINUTE);
      await bob.cycle();
    },
    async opens(kind) {
      const row = bob.rows().find(one => one.kind === kind);
      opened.length = 0;
      await team.clock.until(bob.plugin.openActivity("bob", row.id, api));
      return [...opened];
    },
    facts: kind => bob.plugin.itemFacts.facts(bob.plugin.activity("bob").find(row => row.kind === kind), true, api),
  };
}

async function reviewed(t) {
  let asked = [];
  const team = createTeam(t, HOME), listed = () => {
    const { computeReminders } = bob.source("orbit-collab-core/reminders.js");
    const pages = asked.map(path => ({ path, info: { state: "pending", reviewers: ["bob"], decisionId: "", round: 1, authors: ["alice"] } }));
    return computeReminders({ actor: "bob", members: bob.api.getMembers(), pages, takenAt: path => bob.api.moves.names(path)[0].took, now: new Date(team.clock.now()) }).rows;
  };
  const bob = await ready(team, "bob", { reminders: () => (asked.length ? listed() : []) }), { plugin, api } = bob;
  const todos = async (...paths) => {
    asked = paths;
    bob.app.workspace.trigger("orbit-reminders:changed");
    await bob.cycle();
    await team.clock.advance(3 * MINUTE);
    await bob.cycle();
    const { rows } = await team.clock.until(plugin.snapshot({ fresh: true })), { open, archived } = plugin.todoList(rows, api, "bob", team.clock.now());
    return { rows, open: open.map(row => [row.targetId, plugin.todoRead(row.id, "bob")]), archived: archived.map(row => row.targetId) };
  };
  return { team, bob, plugin, api, todos };
}

describe("an inbox row and the page it was written about, when another page takes the name", () => {
  it("a mention and an edit stay with the renamed page, open it, and stay unread when the other page is deleted", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), rows = path => [["edit", path, false], ["mention", path, false]];
    await bob.takes("alice", { [OLD]: page(["# Meeting"], { Owner: "bob" }) });
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    const seen = () => bob.seen("mention", "edit").sort();
    assert.deepEqual(seen(), rows(OLD));
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    assert.deepEqual(seen(), rows(NEW));
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    assert.deepEqual(seen(), rows(NEW));
    assert.equal(bob.facts("mention").note, "Minutes");
    await bob.takes("carol", { [OLD]: null });
    assert.deepEqual(seen(), rows(NEW));
    assert.deepEqual(await bob.opens("mention"), [NEW]);
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, true]]);
  });

  it("a colleague's rename that was made offline, before the mention by the clock, does not lead the mention to the page that he put in its place", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), offline = team.clock.now() + MINUTE;
    await bob.takes("alice", { [OLD]: page(["# Meeting"], { Owner: "alice" }) });
    await team.clock.advance(HOUR);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("carol", { [OLD]: null, [NEW]: ASKED }, { at: offline + 10 * MINUTE });
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION, at: offline + 20 * MINUTE });
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, false]]);
    assert.deepEqual(await bob.opens("mention"), [NEW]);
  });

  it("a mention whose own page was deleted ends as deleted, and neither shows nor opens the page that has the name now", async t => {
    const team = createTeam(t, HOME), bob = await ready(team);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    await bob.takes("alice", { [NEW]: null });
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, true]]);
    await bob.takes("carol", { [NEW]: OTHER.replace("first", "second") }, { session: OTHER_SESSION });
    assert.deepEqual(bob.seen("mention"), [["mention", "", true]]);
    const { note, target, archived } = bob.facts("mention");
    assert.deepEqual([note, target.unavailable, archived], ["Untitled", true, true]);
    await assert.rejects(bob.opens("mention"), /no longer available/);
    assert.deepEqual(bob.opened, []);
  });

  it("an unread edit stays in the inbox when a colleague renames its page and the same author goes on in a new page of that name", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), mine = (...lines) => page(lines, { Owner: "bob" });
    await bob.takes("alice", { [OLD]: mine("# Meeting") });
    await bob.takes("alice", { [OLD]: mine("# Meeting", "The budget has three parts.") }, { session: SESSION });
    await bob.takes("carol", { [OLD]: null, [NEW]: mine("# Meeting", "The budget has three parts.") });
    await bob.takes("carol", { [OLD]: mine("# Reading notes") });
    await bob.takes("alice", { [OLD]: mine("# Reading notes", "The first chapter is about history.") }, { session: OTHER_SESSION });
    const edits = bob.plugin.activity("bob").filter(row => row.kind === "edit" && row.sender === "alice");
    assert.deepEqual(edits.map(row => [row.path, row.read, row.added]).sort(), [[NEW, false, 1], [OLD, false, 1]]);
  });

  it("the unread mark of a renamed page's mention shows at the same line of another page only while no other page has the name", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), { activityKeysOf } = bob.source("orbit-collab-core/notify-sections.js");
    const keys = () => activityKeysOf(bob.plugin.activity("bob").find(row => row.kind === "mention")).map(key => key.split(":")[1]);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    assert.deepEqual(keys(), [NEW, OLD]);
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    assert.deepEqual(keys(), [NEW]);
  });

  it("a notice and an archived review open the page they were about", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), { plugin, api, opened } = bob;
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    const row = { id: "d".repeat(64), kind: "page", targetId: OLD, sourcePath: OLD, category: "page-review", title: "Untitled", reason: "Waits for your review" };
    const { notice } = await team.clock.until(plugin.postNotice({ to: ["alice"], body: "Please read it.", paths: [OLD] }));
    await team.clock.until(plugin.notices({ force: true }));
    plugin.todoList([row], api, "bob", team.clock.now());
    plugin.archiveTodos([row.id], [row], "bob");
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    assert.deepEqual(plugin.todoList([], api, "bob", team.clock.now()).archived.map(item => [item.targetId, item.title]), [[NEW, "Minutes"]]);
    await team.clock.until(plugin.openReminder("bob", row.id, api));
    await team.clock.until(plugin.openNotice(notice.id, api, {}));
    assert.deepEqual(opened, [NEW, NEW]);
  });

  it("a mention follows the reader's own rename, before and after its commit, when he starts the next page of that name", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), { vault } = bob.app, folder = `${team.lab.root}/bob`;
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await vault.rename(vault.getAbstractFileByPath(OLD), NEW);
    bob.moves.noteRename(OLD, NEW);
    await vault.create(OLD, OTHER);
    bob.app.workspace.trigger("orbit-moves:changed");
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, false]]);
    team.lab.git(folder, "add", "-A");
    team.lab.git(folder, "commit", "-q", "-m", "docs: bob edits");
    await team.clock.until(bob.moves.refresh());
    await bob.cycle();
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, false]]);
    assert.deepEqual(await bob.opens("mention"), [NEW]);
  });

  for (const [seen, readsFirst] of [["read", true], ["not read", false]]) {
    it(`the next page of a name that asks the reader in the same words raises a banner and has a mention of its own, when the one before it was ${seen}`, async t => {
      const team = createTeam(t, HOME), bob = await ready(team), next = ASKED.replace("three parts", "four parts, for June");
      await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
      if (readsFirst) bob.read(...bob.rows().map(row => row.id));
      await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
      await team.clock.advance(HOUR);
      const before = bob.banners.length;
      await bob.takes("alice", { [OLD]: next }, { session: OTHER_SESSION });
      assert.deepEqual([bob.seen("mention").sort(), bob.banners.length - before], [[["mention", NEW, readsFirst], ["mention", OLD, false]], 1]);
      assert.deepEqual(await bob.opens("mention"), [OLD]);
      assert.deepEqual(bob.seen("mention").find(([, path]) => path === OLD), ["mention", OLD, true]);
      await bob.takes("alice", { [OLD]: null, "June.md": next });
      await bob.takes("alice", { "June.md": next.replace("June", "July") });
      assert.deepEqual([bob.seen("mention").map(([, path, read]) => [path, read]).sort(), bob.banners.length - before], [[["June.md", true], [NEW, readsFirst]], 1], "the same mention is announced once, also after a rename");
    });
  }

  for (const [seen, readsFirst] of [["was read", true], ["was not read yet", false]]) {
    it(`a mention that ${seen} stays one row without another banner when an update brings the names of the pages while its author goes on, and the next page of the name asks anew`, async t => {
      const team = createTeam(t, HOME), bob = await ready(team), { device } = bob, start = async () => {
        const { moves, lifecycle } = indexed(device);
        await team.clock.until(moves.start());
        await team.clock.until(lifecycle.start());
        await device.identityReaches(...IDENTITY_STEPS);
        await device.cycle();
        await team.clock.advance(6 * MINUTE);
        await device.cycle();
        return moves;
      };
      await bob.takes("alice", { [OLD]: page(["# Reading notes"]) }, { session: OTHER_SESSION });
      await bob.takes("alice", { [OLD]: null, [NEW]: page(["# Reading notes"]) });
      delete device.api.moves.names;
      await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
      if (readsFirst) device.read(...device.rows().map(row => row.id));
      const before = device.banners.length;
      await team.clock.until(device.flush());
      bob.moves.dispose();
      device.end();
      const state = JSON.parse(device.disk.text(device.stateFile));
      delete state.coverage;
      device.disk.outside.write(device.stateFile, `${JSON.stringify(state)}\n`);
      team.commit("alice", { [OLD]: `${ASKED}\nOne more line.\n` }, { session: SESSION });
      device.pull();
      await device.start({ identity: [] });
      const moves = await start(), mentions = () => device.rows().filter(row => row.kind === "mention").map(row => [row.path, row.read]).sort();
      assert.deepEqual([mentions(), device.banners.length - before], [[[OLD, readsFirst]], 0], "after the update");
      const takes = async (changes, options) => {
        team.commit("alice", changes, options);
        await device.pulled();
        await team.clock.until(moves.refresh());
        await team.clock.advance(6 * MINUTE);
        await device.cycle();
      };
      await takes({ [OLD]: `${ASKED}\nOne more line.\nAnd another one.\n` }, { session: SESSION });
      assert.deepEqual([mentions(), device.banners.length - before], [[[OLD, readsFirst]], 0], "after the next change");
      await takes({ [OLD]: null, "June.md": `${ASKED}\nOne more line.\nAnd another one.\n` });
      await takes({ [OLD]: ASKED.replace("three parts", "four parts, for June") }, { session: OTHER_SESSION });
      assert.deepEqual([mentions(), device.banners.length - before], [[["June.md", readsFirst], [OLD, false]], 1], "the next page of the name");
    });
  }

  it("the next page of a name asks anew in the same words, also when the page before was renamed and then deleted", async t => {
    const team = createTeam(t, HOME), bob = await ready(team);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    bob.device.read(...bob.device.rows().map(row => row.id));
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED }, { session: SESSION });
    await team.clock.advance(3 * HOUR);
    await bob.takes("alice", { [NEW]: null }, { session: OTHER_SESSION });
    await bob.takes("alice", { [OLD]: ASKED.replace("three", "four") }, { session: "c3d4e5f6a1b2" });
    assert.deepEqual([bob.seen("mention").sort(), bob.device.banners.length], [[["mention", NEW, true], ["mention", OLD, false]], 2]);
  });

  it("two devices of one member find the same mention on the next page of a name, so that reading it on one reads it on the other", async t => {
    const team = createTeam(t, HOME), desk = await ready(team), bag = await ready(team, "bag"), both = [desk, bag];
    const takes = async (...commit) => { await desk.takes(...commit); await bag.takes("dave", { "Other.md": page([`# Other ${team.clock.now()}`]) }); };
    await takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await takes("alice", { [OLD]: null, [NEW]: ASKED });
    await takes("alice", { [OLD]: ASKED.replace("three", "four") }, { session: OTHER_SESSION });
    const [here, there] = both.map(device => device.rows().filter(row => row.kind === "mention").map(row => row.id).sort());
    assert.equal(here.length, 2);
    assert.deepEqual(here, there);
  });

  it("a mention waits, without a loss, until Identity has read which page had which name, and for ten minutes at most", async t => {
    for (const readAfter of [1, Infinity]) {
      const team = createTeam(t, HOME), bob = await ready(team), { current } = bob.api.moves, from = team.clock.now();
      bob.api.moves.current = async () => await current() && team.clock.now() - from > readAfter * 7 * MINUTE;
      await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
      assert.deepEqual(bob.seen("mention"), []);
      await team.clock.advance(5 * MINUTE);
      await bob.cycle();
      assert.deepEqual(bob.seen("mention"), [["mention", OLD, false]], String(readAfter));
    }
  });

  it("three weekly reports in a row, each archived before the next, ask the reader once each, and what one device has read is read on the other", async t => {
    const team = createTeam(t, HOME), both = [await ready(team), await ready(team, "bag")], [desk, bag] = both, mentions = () => both.map(device => device.seen("mention").map(([, path, read]) => [path, read]).sort());
    const takes = async changes => {
      team.commit("alice", changes);
      for (const device of both) {
        await device.pulled();
        await team.clock.until(device.moves.refresh());
      }
      await team.clock.advance(6 * MINUTE);
      for (const device of both) await device.cycle();
    };
    const past = [];
    for (const week of [50, 51, 52]) {
      const text = ASKED.replace("three parts", `parts for week ${week}`), rung = both.map(device => device.banners.length), archive = `Archive/2026/Weekly ${week}.md`;
      await takes({ "Weekly.md": text });
      assert.deepEqual(mentions(), [0, 1].map(() => [...past, ["Weekly.md", false]]));
      assert.deepEqual(both.map((device, index) => device.banners.length - rung[index]), [1, 1]);
      desk.read(desk.rows().find(row => row.kind === "mention" && !row.read).id);
      await team.share(desk, bag);
      await takes({ "Weekly.md": null, [archive]: text });
      past.push([archive, true]);
      assert.deepEqual(mentions(), [past, past]);
    }
  });

  for (const done of ["opened", "archived"]) {
    it(`the review of the next page of a name is open, unread and raises a banner, when the request for the page before it was ${done}`, async t => {
      const { team, bob, plugin, todos } = await reviewed(t);
      await bob.takes("alice", { [OLD]: page(["# Week 50"]) });
      const first = await todos(OLD), before = bob.banners.length;
      assert.deepEqual([first.open, before], [[[OLD, false]], 1]);
      await team.clock.advance(MINUTE);
      if (done === "opened") plugin.markTodos([first.rows[0].id], true, { actor: "bob" });
      else plugin.archiveTodos([first.rows[0].id], first.rows, "bob");
      await bob.takes("alice", { [OLD]: null, [NEW]: page(["# Week 50"]) });
      await todos();
      await team.clock.advance(HOUR);
      await bob.takes("alice", { [OLD]: page(["# Week 51"]) });
      const next = await todos(OLD);
      assert.deepEqual([next.open, bob.banners.length - before], [[[OLD, false]], 1]);
      plugin.markTodos([next.rows[0].id], true, { actor: "bob" });
      await bob.takes("alice", { [OLD]: null, "June.md": page(["# Week 51"]) });
      assert.deepEqual((await todos("June.md")).open, [["June.md", true]], "the request that was opened stays opened when its page is renamed");
    });
  }

  it("a review that was put off does not hold back the request for the next page of its name", async t => {
    const { team, bob, plugin, api, todos } = await reviewed(t);
    await bob.takes("alice", { [OLD]: page(["# Week 50"]) });
    const first = await todos(OLD), before = bob.banners.length;
    await team.clock.until(plugin.delivery.snooze("bob", first.rows[0].id, 72 * HOUR, first.rows, api));
    await bob.takes("alice", { [OLD]: null, [NEW]: page(["# Week 50"]) });
    await todos();
    await team.clock.advance(HOUR);
    await bob.takes("alice", { [OLD]: page(["# Week 51"]) });
    assert.deepEqual([(await todos(OLD)).open, bob.banners.length - before], [[[OLD, false]], 1]);
  });

  it("a review that was opened raises no second banner when its page is renamed while the inbox is closed, and stays unread once the reader marks it so", async t => {
    const { team, bob, plugin, todos } = await reviewed(t), renamed = page(["# Week 50"]);
    await bob.takes("alice", { [OLD]: renamed });
    const { rows } = await todos(OLD), before = bob.banners.length;
    plugin.markTodos([rows[0].id], true, { actor: "bob" });
    await bob.takes("alice", { [OLD]: null, [NEW]: renamed });
    const next = await todos(NEW);
    assert.deepEqual([next.open, bob.banners.length - before], [[[NEW, true]], 0]);
    plugin.markTodos([next.rows[0].id], false, { actor: "bob" });
    assert.deepEqual((await todos(NEW)).open, [[NEW, false]]);
  });

  for (const done of ["opened", "archived"]) {
    it(`a review that was ${done} stays ${done}, without another banner, when its page takes the name of a page whose review was ${done} before`, async t => {
      const { team, bob, plugin, todos } = await reviewed(t), week = page(["# Week 51, quite another page"]);
      const settles = async path => {
        const { rows } = await todos(path);
        if (done === "opened") plugin.markTodos([rows[0].id], true, { actor: "bob" });
        else plugin.archiveTodos([rows[0].id], rows, "bob");
      };
      await bob.takes("alice", { [OLD]: page(["# Week 50"]) });
      await settles(OLD);
      await bob.takes("alice", { [OLD]: null, [NEW]: page(["# Week 50"]) });
      await todos();
      await bob.takes("alice", { "Draft.md": week });
      await settles("Draft.md");
      const before = bob.banners.length;
      await team.clock.advance(HOUR);
      await bob.takes("alice", { "Draft.md": null, [OLD]: week });
      for (const look of ["first", "second"]) {
        const { open, archived } = await todos(OLD);
        assert.deepEqual([open, archived, bob.banners.length - before], done === "opened" ? [[[OLD, true]], [], 0] : [[], [OLD], 0], look);
      }
    });
  }

  it("a page that was deleted and written anew keeps the mention unread", async t => {
    const team = createTeam(t, HOME), bob = await ready(team);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("alice", { [OLD]: null });
    assert.deepEqual(bob.seen("mention"), [["mention", OLD, true]]);
    await bob.takes("alice", { [OLD]: ASKED.replace("three", "four") });
    assert.deepEqual(bob.seen("mention"), [["mention", OLD, false]]);
  });

  describe("after a start, while Identity has not read which page had which name", () => {
    const mine = (...lines) => page(lines, { Owner: "bob" }), AGENDA = ["# Meeting", "Ada opens.", "Ben takes notes.", "Cleo reports on June.", "Dan reports on July."], WRITTEN = [...AGENDA, "The budget has three parts."];
    const goesOn = { login: "alice", now: { [NEW]: mine(...WRITTEN, "The third part is open.") }, edits: [[NEW, false, 2]] };
    const nextPage = { login: "carol", now: { [OLD]: mine("# Reading notes", "The first chapter is about history.") }, edits: [[NEW, false, 1], [OLD, false, 1]] };
    const restarted = async (t, { login, now, edits }) => {
      const team = createTeam(t, HOME), evening = await ready(team), bob = evening.device;
      await evening.takes("alice", { [OLD]: mine(...AGENDA) });
      await evening.takes("alice", { [OLD]: mine(...WRITTEN) }, { session: SESSION });
      await team.clock.until(bob.flush());
      bob.end();
      team.commit(login, { [OLD]: null, [NEW]: mine(...WRITTEN) }, { session: OTHER_SESSION });
      if (now[OLD]) team.commit(login, { [OLD]: mine("# Reading notes") });
      team.commit("alice", now, { session: OTHER_SESSION });
      bob.pull();
      await bob.start({ identity: [] });
      const { moves, lifecycle } = indexed(bob);
      await bob.identityReaches(...IDENTITY_STEPS);
      await bob.cycle();
      return {
        team, bob, edits,
        shown: () => bob.plugin.activity("bob").filter(row => row.kind === "edit" && row.sender === "alice").map(row => [row.path, row.read, row.added]).sort(),
        reads: async () => { await team.clock.until(moves.start()); await team.clock.until(lifecycle.start()); await bob.cycle(); },
      };
    };
    for (const [title, night] of [["an edit of a renamed page joins its unread row", goesOn], ["an edit of the next page of a name leaves the unread row of the page before it", nextPage]]) {
      it(`${title}, as soon as the names are read`, async t => {
        const { team, bob, edits, shown, reads } = await restarted(t, night);
        await team.clock.advance(6 * MINUTE);
        await bob.cycle();
        await reads();
        await team.clock.advance(MINUTE);
        await bob.cycle();
        assert.deepEqual(shown(), edits);
      });
    }

    it("no unread row is taken in by an edit of another page when the names cannot be read for more than ten minutes", async t => {
      const { team, bob, edits, shown, reads } = await restarted(t, nextPage);
      await team.clock.advance(12 * MINUTE);
      await bob.cycle();
      assert.equal(shown().length, 2);
      await reads();
      assert.deepEqual(shown(), edits);
    });
  });
});
