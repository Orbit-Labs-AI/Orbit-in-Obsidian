"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const CHOICES = { status: ["todo", "in-progress", "in-review", "done"], priority: ["none", "low", "high"], due: ["", "2027-01-01", "2027-02-02"], project: ["", "Site", "Shop"] };
const PEOPLE = ["alice", "bob", "carol"];

function randomFrom(seed) {
  let state = seed;
  const next = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state / 0x80000000; };
  return { chance: share => next() < share, pick: list => list[Math.floor(next() * list.length)] };
}

const valueOf = (task, field) => (field === "assignees" ? [...task.assignees] : task.values[field] || (field === "priority" ? "none" : ""));

function actionsOf(f, ids, { chance, pick }) {
  const list = field => id => { const value = pick(CHOICES[field]), shown = f.view.projectedTask(id); return { field, done: now => now === value, act: () => f.view.editTask(shown, { [field]: value }, null, "Change status") }; };
  return [
    list("status"), list("priority"), list("due"),
    id => { const login = pick(PEOPLE), add = chance(0.6), shown = f.view.projectedTask(id); return { field: "assignees", done: now => now.includes(login) === add, act: () => f.view.editAssignees(shown, [], null, { login, add }) }; },
    id => { const shown = f.view.projectedTask(id), lane = pick(CHOICES.status.filter(status => status !== shown.values.status)); return { field: "status", done: now => now === lane, act: () => f.view.dropTask(shown, lane, null, false, shown.values.status) }; },
    id => { const shown = f.view.projectedTask(id), parent = pick(ids.filter(other => other !== id)); return { field: "parentId", done: now => now === parent, act: () => f.view.nestTask(shown, parent) }; },
    id => { const shown = f.view.projectedTask(id); return { field: "parentId", done: now => now === "", act: () => f.view.unnestTask(shown) }; },
    id => { const project = pick(CHOICES.project), shown = f.view.projectedTask(id); return { field: "project", done: now => now === project, act: () => f.plugin.api.updateTask(id, { project }, { actor: "alice", shown: { project: shown.values.project || "" } }) }; },
  ];
}

test("two people change the same tasks at the same moments: what is reported as saved is stored, and the Board shows what is stored", async () => {
  let saved = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const f = await realServiceFixture(), mine = randomFrom(seed), theirs = randomFrom(seed + 1000), ids = [], pending = [];
    try {
      for (let rank = 1; rank <= 4; rank++) ids.push((await f.createTask({ title: `Task ${rank}`, assignees: ["alice"], rank: rank * 1024 })).id);
      f.view.setOpt("sort", "rank", "tasks");
      await f.settle();
      const { mutate } = f.identityApi, actions = actionsOf(f, ids, mine);
      f.identityApi.mutate = async (...args) => {
        const field = theirs.pick([...Object.keys(CHOICES), "assignees"]);
        if (theirs.chance(0.3)) await f.change("bob", args[1], { [field]: field === "assignees" ? PEOPLE.filter(() => theirs.chance(0.6)) : theirs.pick(CHOICES[field]) });
        return mutate(...args);
      };
      for (let step = 0; step < 10; step++) {
        const id = mine.pick(ids), { field, done, act } = mine.pick(actions)(id);
        pending.push(Promise.resolve().then(act).then(answer => {
          if (answer === false) return;
          saved++;
          assert.ok(done(valueOf(f.stored(id), field)), `seed ${seed}, step ${step}: ${field} was reported as saved and is ${valueOf(f.stored(id), field)}`);
        }, error => { assert.ok(!/^(?:Type|Reference|Range)Error$/.test(error.name), error.stack); }));
        if (mine.chance(0.4)) await f.settle(1);
      }
      await Promise.all(pending);
      await f.settle();
      for (const id of ids) for (const field of [...Object.keys(CHOICES), "parentId", "assignees"]) assert.deepEqual(valueOf(f.view.projectedTask(id), field), valueOf(f.stored(id), field), `seed ${seed}: the Board goes on showing another ${field}`);
    } finally { await f.settle(); await f.cleanup(); }
  }
  assert.ok(saved > 90, `${saved} of 120 changes were saved`);
});
