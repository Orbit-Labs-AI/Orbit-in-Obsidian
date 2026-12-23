import { it } from "node:test";
import assert from "node:assert/strict";

import { runStateMachine } from "../../orbit-testkit/random.mjs";
import { awake, ballot, comment, decision, everything, openStore, receiptOf } from "./helpers/journal-store.mjs";

const MEMBERS = ["yhyfhgs", "alice", "bob", "carol"];

it("loses no decision, vote, comment or deletion through packing passes, crashes inside them, broken files and restarts", async () => {
  const TRIALS = 10, done = { topics: 0, crashes: 0 };
  const broken = {
    truncated: () => "{\"schema\":1,\"id\":",
    badJson: () => "not-json-at-all",
    newerBuild: (id, other) => JSON.stringify({ schema: 99, id, entity: "decision", entityId: other, actor: "alice", at: "2026-08-01T00:00:00.000Z", parents: [], patch: { futureField: 1 } }),
    unfinishedPack: () => "{\"partial\":",
  };
  const steps = {
    async decide({ store, journal, decisions }) {
      const entry = { id: store.newId(), status: "open", deleted: false, votes: {}, comments: {} };
      await journal.mutate("decision", entry.id, decision());
      decisions.push(entry);
    },
    async vote({ store, journal }, entry, { login, choice }) {
      store.login = login;
      try { await journal.mutate("ballot", `${entry.id}--${login}`, login in entry.votes ? { choices: [choice] } : ballot(entry.id, choice)); } finally { store.login = "alice"; }
      entry.votes[login] = choice;
    },
    async discuss({ store, journal }, entry, { pick }) {
      const id = store.newId(), text = `Remark ${pick}`;
      await journal.mutate("comment", id, comment(entry.id, { text }));
      entry.comments[id] = text;
    },
    async close({ journal }, entry) {
      await journal.mutate("decision", entry.id, { status: "closed", outcome: "a" });
      entry.status = "closed";
    },
    async reopen({ journal }, entry) {
      await journal.mutate("decision", entry.id, { status: "open", outcome: "" });
      entry.status = "open";
    },
    async remove({ journal }, entry) {
      await journal.purge("decision", entry.id, await awake(journal, entry.id));
      entry.deleted = true;
    },
    async restore({ journal }, entry) {
      await journal.restore(receiptOf(journal, entry.id));
      entry.deleted = false;
    },
    async wait({ store }, _entry, { days }) { store.later(days); },
    async pass({ store, journal }) {
      store.later(8);
      done.topics += (await journal.compact({ force: true })).topics;
    },
    async crash(env, _entry, { writes, torn }) {
      let left = writes, cut = false;
      env.store.later(8);
      env.store.gate.cutWith((entry, { canTear }) => {
        if (cut || !entry.write || --left > 0) return null;
        cut = true;
        return torn && canTear ? "inside" : "after";
      });
      const ended = new Promise(resolve => env.store.gate.program.endings.add(resolve));
      await Promise.race([env.journal.compact({ force: true }), ended]);
      env.store.gate.cutWith(null);
      if (!cut) return;
      done.crashes += 1;
      await steps.restart(env);
    },
    async restart(env) {
      env.store.restart();
      env.journal = await env.store.open();
    },
    async breakFile({ store, journal }, _entry, { how }) {
      const id = store.newId(), folder = how === "unfinishedPack" ? "packs/events" : "events/2026-08";
      store.disk.outside.write(`Collaboration/log/${folder}/${id}.json${how === "unfinishedPack" ? ".tmp" : ""}`, broken[how](id, store.newId()));
      await journal.refresh();
    },
  };
  const open = ({ status, deleted }) => status === "open" && !deleted, closed = ({ status, deleted }) => status === "closed" && !deleted, listed = ({ deleted }) => !deleted;
  const wants = { vote: open, discuss: listed, close: open, reopen: closed, remove: listed, restore: ({ deleted }) => deleted };
  const checked = new Set(["pass", "crash", "restart", "restore", "remove"]);
  await runStateMachine({
    name: "packing, crashes and restarts",
    trials: TRIALS,
    steps: 40,
    setup: async random => {
      const store = openStore({ random });
      return { store, journal: await store.open(), decisions: [] };
    },
    generateCommand: rng => ({
      op: rng.weighted([[5, "decide"], [3, "vote"], [4, "discuss"], [7, "close"], [3, "reopen"], [2, "remove"], [2, "restore"], [1, "wait"], [3, "pass"], [5, "crash"], [2, "breakFile"], [1, "restart"]]),
      pick: rng.int(0, 999), login: rng.pick(MEMBERS), choice: rng.pick(["a", "b"]), days: rng.int(1, 12), writes: rng.int(1, 8), torn: rng.bool(), how: rng.pick(Object.keys(broken)),
    }),
    execute: async (env, command) => {
      const able = wants[command.op] ? env.decisions.filter(wants[command.op]) : [];
      if (!wants[command.op] || able.length) await steps[command.op](env, able[command.pick % able.length], command);
    },
    checkInvariant: async (env, { op }) => {
      if (!checked.has(op)) return;
      const known = ({ listed, deleted }) => {
        const of = part => Object.entries(part).map(([key, { values }]) => [key, key.startsWith("decision/") ? values.status : key.startsWith("ballot/") ? values.choices[0] : values.text]);
        return { listed: Object.fromEntries(of(listed)), deleted: Object.fromEntries(of(deleted)) };
      };
      const wanted = { listed: {}, deleted: {} };
      for (const { id, status, deleted, votes, comments } of env.decisions) {
        const part = deleted ? wanted.deleted : wanted.listed;
        part[`decision/${id}`] = status;
        for (const [login, choice] of Object.entries(votes)) part[`ballot/${id}--${login}`] = choice;
        for (const [key, text] of Object.entries(comments)) part[`comment/${key}`] = text;
      }
      const started = await env.store.open();
      assert.deepEqual(known(await everything(started)), wanted, "a journal that starts now knows every record");
      await started.dispose();
      for (const { id, status, deleted } of env.decisions) {
        const state = deleted ? Boolean(env.journal.hidden("decision", id)) : env.journal.isCold("decision", id) || env.journal.get("decision", id)?.values.status === status;
        assert.ok(state, `the running journal knows decision ${id} as ${deleted ? "deleted" : status}, or as packed`);
      }
    },
    cleanup: async env => { env.store.dispose(); },
  });
  assert.ok(done.topics >= TRIALS && done.crashes >= TRIALS / 2, `the runs packed or crashed too rarely to prove anything: ${JSON.stringify(done)}`);
});
