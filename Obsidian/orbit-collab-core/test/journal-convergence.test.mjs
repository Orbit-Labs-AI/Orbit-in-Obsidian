import { test } from "node:test";
import assert from "node:assert/strict";

import { forAll } from "../../orbit-testkit/random.mjs";
import { createCopy, task } from "./helpers/journal-copy.mjs";

const MEMBERS = ["yhyfhgs", "alice", "bob", "carol"], CHOICES = ["opt-a", "opt-b"];
const STATUSES = ["todo", "in-progress", "in-review", "done", "canceled"], PRIORITIES = ["low", "medium", "high", "urgent"];
const options = { isAdmin: login => login === "yhyfhgs" };

const taskOf = (random, index, owner) => ({ owner, ...task({ title: `Task ${index}`, description: `Body ${index}`, assignee: random.pick(MEMBERS), priority: random.pick(PRIORITIES), labels: ["shared"], project: "orbit", due: "2026-12-20", note: `Notes/n-${index % 5}.md`, rank: index * 10 }) });
const decisionOf = (index, owner) => ({ owner, title: `Decision ${index}`, options: CHOICES.map(id => ({ id, label: id })), mode: "single", allowOther: false, eligible: MEMBERS, quorum: 2, closesAt: "2026-12-30T00:00:00.000Z", status: "open", outcome: "", rationale: "", taskId: "" });

function historyOf(random) {
  const events = [], tasks = [], decisions = [], total = random.int(12, 30);
  for (let index = 0; index < total; index++) {
    const actor = random.pick(MEMBERS), at = new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString();
    const add = fields => { const event = { schema: 1, id: random.uuid(1), actor, at, parents: [], ...fields }; events.push(event); return event.id; };
    if (index < 3 || random.bool(0.35)) {
      const id = random.uuid(2);
      tasks.push({ id, owner: actor, heads: [add({ entity: "task", entityId: id, patch: taskOf(random, index, actor) })] });
    } else if (random.bool(0.45)) {
      const target = random.pick(tasks), patch = random.bool() ? { status: random.pick(STATUSES) } : { priority: random.pick(PRIORITIES), title: `Updated ${index}` };
      const id = add({ entity: "task", entityId: target.id, actor: target.owner, parents: [random.pick(target.heads)], patch });
      target.heads = random.bool(0.3) ? [...target.heads, id] : [id];
    } else if (decisions.length < 3 || random.bool(0.2)) {
      const id = random.uuid(3);
      add({ entity: "decision", entityId: id, patch: decisionOf(index, actor) });
      decisions.push({ id, waiting: [...MEMBERS] });
    } else {
      const { id, waiting } = random.pick(decisions), voter = random.pick(waiting);
      if (!voter) continue;
      waiting.splice(waiting.indexOf(voter), 1);
      add({ entity: "ballot", entityId: `${id}--${voter}`, actor: voter, patch: { owner: voter, decisionId: id, choices: [random.pick(CHOICES)], otherText: "", withdrawn: false } });
    }
  }
  return events;
}

const known = journal => Object.fromEntries(["task", "decision", "ballot"].map(kind => [kind, journal.list(kind)
  .map(({ id, heads, values, conflicts, archived }) => ({ id, heads: [...heads].sort(), values, conflicts, archived: Boolean(archived) }))
  .sort((a, b) => a.id.localeCompare(b.id))]));

test("two devices show the same records in whatever order and in however many pulls the same events reach them", t => forAll({
  name: "order of arrival",
  trials: 25,
  gen: random => {
    const events = historyOf(random), pulls = [];
    for (const event of random.shuffle(events)) if (!pulls.length || random.bool(0.4)) pulls.push([event]); else pulls.at(-1).push(event);
    return { atOnce: random.shuffle(events), pulls };
  },
  async check({ atOnce, pulls }) {
    const alice = createCopy(t, { options }), bob = createCopy(t, { login: "bob", options });
    const filesOf = events => Object.fromEntries(events.map(event => [`Collaboration/log/events/2026-09/${event.id}.json`, JSON.stringify(event)]));
    alice.receive(filesOf(atOnce));
    await alice.journal.load();
    await bob.journal.load();
    for (const events of pulls) await bob.journal.refresh({ paths: bob.receive(filesOf(events)) });
    for (const { journal } of [alice, bob]) assert.deepEqual([journal.errors(), journal.held().files, journal.held().records], [[], [], []]);
    const wanted = known(alice.journal);
    assert.deepEqual(known(bob.journal), wanted);
    await alice.journal.load();
    assert.deepEqual(known(alice.journal), wanted, "a second reading changes nothing");
  },
}));
