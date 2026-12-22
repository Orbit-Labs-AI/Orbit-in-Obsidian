import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ballot, comment, decision, openStore } from "./helpers/journal-store.mjs";

describe("what the journal lists", () => {
  it("is an array of its own for every caller, with the same frozen records", async () => {
    const store = openStore(), journal = await store.open(), id = store.newId();
    await journal.mutate("decision", id, decision());
    const mine = journal.list("decision"), yours = journal.list("decision");
    assert.ok(mine[0] === yours[0] && mine[0] === journal.get("decision", id) && Object.isFrozen(mine[0].values.options), "the record is shared and cannot be changed");
    mine.length = 0;
    assert.deepEqual([yours.length, journal.list("decision").length, journal.list("view").length], [1, 1, 0]);
  });

  it("follows a change and a deletion at once, and leaves the other records as they are", async () => {
    const store = openStore(), journal = await store.open(), [changed, gone, other] = [1, 2, 3].map(() => store.newId());
    for (const id of [changed, gone, other]) await journal.mutate("decision", id, decision());
    const titles = () => Object.fromEntries(journal.list("decision").map(record => [record.id, record.values.title])), untouched = journal.get("decision", other);
    await journal.mutate("decision", changed, { title: "Reworded" });
    assert.deepEqual(titles(), { [changed]: "Reworded", [gone]: "Which?", [other]: "Which?" });
    await journal.purge("decision", gone, { expectedHeads: journal.get("decision", gone).heads });
    assert.deepEqual(titles(), { [changed]: "Reworded", [other]: "Which?" });
    assert.ok(journal.list("decision").some(record => record === untouched));
  });

  it("finds the votes of a decision, and only its own", async () => {
    const store = openStore(), journal = await store.open(), [one, two, none] = [1, 2, 3].map(() => store.newId());
    for (const id of [one, two, none]) await journal.mutate("decision", id, decision());
    for (const [login, id] of [["alice", one], ["bob", one], ["bob", two]]) {
      store.login = login;
      await journal.mutate("ballot", `${id}--${login}`, ballot(id, "a"));
    }
    const voters = id => journal.decisionBallots(id).map(vote => vote.values.owner).sort();
    assert.deepEqual([one, two, none, ""].map(voters), [["alice", "bob"], ["bob"], [], []]);
    await journal.mutate("ballot", `${two}--bob`, { choices: [], withdrawn: true });
    assert.deepEqual(journal.decisionBallots(two).map(vote => vote.values.withdrawn), [true]);
  });

  it("names the admin behind a change as soon as this device knows the admins, and no longer when they are none", async () => {
    const store = openStore({ login: "bob", admins: ["alice"] }), journal = await store.open(), id = store.newId(), remark = store.newId();
    await journal.mutate("decision", id, decision());
    await journal.mutate("comment", remark, comment(id));
    store.later(1);
    store.login = "alice";
    await journal.mutate("decision", id, { priority: "high" });
    store.login = "bob";
    store.admins = [];
    const fresh = await store.open(), writers = record => record.history.map(event => event.by ?? event.actor);
    const both = () => [fresh.list("decision")[0], fresh.get("decision", id)].map(writers);
    assert.deepEqual(both(), [["bob", "bob"], ["bob", "bob"]]);
    const untouched = fresh.get("comment", remark);
    store.admins = ["alice"];
    assert.deepEqual(both(), [["bob", "alice"], ["bob", "alice"]]);
    assert.ok(fresh.list("comment")[0] === untouched, "a record without such a change stays the same");
    store.admins = ["carol"];
    assert.deepEqual(both(), [["bob", "bob"], ["bob", "bob"]]);
  });
});
