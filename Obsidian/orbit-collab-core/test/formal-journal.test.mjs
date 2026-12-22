import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { forAll, runStateMachine } from "../../orbit-core/test/helpers/model-check.mjs";
import { createInstrumentedDiskAdapter, createMemoryAdapter, withTempDir } from "../../orbit-core/test/kit/vault-stub.mjs";
import { awake, ballot, comment, decision, everything, openStore, receiptOf } from "../../orbit-core/test/helpers/journal-store.mjs";

const require = createRequire(import.meta.url);
const layout = require("../../orbit-core/collab/store-layout.js");
const { Journal } = require("../../orbit-core/collab/journal.js");
const { ReplicatedState } = require("../../orbit-core/storage/account-state.js");

const ACTORS = ["yhyfhgs", "alice", "bob", "carol"];
const STATUSES = ["todo", "in-progress", "in-review", "done", "canceled"];
const PRIORITIES = ["low", "medium", "high", "urgent"];

function taskCreateEvent(rng, seq, actor, at, entityId) {
  return {
    schema: 1,
    id: rng.uuid(1),
    entity: "task",
    entityId,
    actor,
    at,
    parents: [],
    patch: {
      owner: actor,
      title: `Task ${seq}`,
      description: `Body ${seq}`,
      status: "todo",
      assignee: rng.pick(ACTORS),
      priority: rng.pick(PRIORITIES),
      labels: ["formal"],
      project: "orbit",
      cycle: "",
      due: "2026-12-20",
      note: `Notes/n-${seq % 5}.md`,
      decisionId: "",
      blockedBy: [],
      rank: seq * 10,
      archived: false,
    },
  };
}

function decisionCreateEvent(rng, seq, actor, at, entityId) {
  return {
    schema: 1,
    id: rng.uuid(2),
    entity: "decision",
    entityId,
    actor,
    at,
    parents: [],
    patch: {
      owner: actor,
      title: `Decision ${seq}`,
      options: [{ id: "opt-a", label: "A" }, { id: "opt-b", label: "B" }],
      mode: "single",
      allowOther: false,
      eligible: ACTORS,
      quorum: 2,
      closesAt: "2026-12-30T00:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "",
      taskId: "",
    },
  };
}

function snapshotProjection(journal) {
  const out = {};
  for (const kind of ["task", "decision", "ballot", "comment"]) {
    const list = journal.list(kind).map(rec => ({
      id: rec.id,
      heads: [...rec.heads].sort(),
      values: rec.values,
      conflicts: rec.conflicts,
      archived: Boolean(rec.archived),
    }));
    list.sort((a, b) => a.id.localeCompare(b.id));
    out[kind] = list;
  }
  return out;
}

describe("formal verification (a): store & journal convergence, compaction and crash recovery", () => {
  it("converges identically across any permutation of event arrivals on two devices (commutativity & idempotency)", async () => {
    layout.setLayout(2);
    layout.setStoreRoot("Collaboration");
    await forAll({
      name: "journal-commutativity",
      trials: 25,
      gen: rng => {
        const events = [];
        const tasks = [];
        const decisions = [];
        const baseMs = Date.UTC(2026, 8, 1);
        const total = rng.int(12, 30);
        for (let i = 0; i < total; i++) {
          const actor = rng.pick(ACTORS);
          const at = new Date(baseMs + i * 60000).toISOString();
          if (i < 3 || rng.bool(0.35)) {
            const id = rng.uuid(10);
            const ev = taskCreateEvent(rng, i, actor, at, id);
            events.push(ev);
            tasks.push({ id, owner: actor, heads: [ev.id] });
          } else if (tasks.length && rng.bool(0.45)) {
            const target = rng.pick(tasks);
            const parent = rng.pick(target.heads);
            const patch = rng.bool(0.5)
              ? { status: rng.pick(STATUSES) }
              : { priority: rng.pick(PRIORITIES), title: `Updated ${i}` };
            const ev = {
              schema: 1,
              id: rng.uuid(11),
              entity: "task",
              entityId: target.id,
              actor: target.owner,
              at,
              parents: [parent],
              patch,
            };
            events.push(ev);
            target.heads = rng.bool(0.3) ? [...target.heads, ev.id] : [ev.id];
          } else if (decisions.length < 3 || rng.bool(0.2)) {
            const id = rng.uuid(12);
            const ev = decisionCreateEvent(rng, i, actor, at, id);
            events.push(ev);
            decisions.push({ id, voters: new Set() });
          } else {
            const dec = rng.pick(decisions);
            const voter = rng.pick(ACTORS);
            if (dec.voters.has(voter)) continue;
            dec.voters.add(voter);
            events.push({
              schema: 1,
              id: rng.uuid(13),
              entity: "ballot",
              entityId: `${dec.id}--${voter}`,
              actor: voter,
              at,
              parents: [],
              patch: { owner: voter, decisionId: dec.id, choices: [rng.pick(["opt-a", "opt-b"])], otherText: "", withdrawn: false },
            });
          }
        }
        return { orderA: rng.shuffle(events), orderB: rng.shuffle(events) };
      },
      check: async ({ orderA, orderB }) => {
        const adapterA = createMemoryAdapter({ "Collaboration/store.json": "{\"layout\":2}" });
        const adapterB = createMemoryAdapter({ "Collaboration/store.json": "{\"layout\":2}" });
        const jA = new Journal({ adapter: adapterA, actor: () => "yhyfhgs", isAdmin: login => login === "yhyfhgs", checkIgnore: async () => false });
        const jB = new Journal({ adapter: adapterB, actor: () => "alice", isAdmin: login => login === "yhyfhgs", checkIgnore: async () => false });
        try {
          for (const ev of orderA) {
            await adapterA.write(`Collaboration/log/events/2026-09/${ev.id}.json`, JSON.stringify(ev));
          }
          await jA.load();
          for (const ev of orderB) {
            await adapterB.write(`Collaboration/log/events/2026-09/${ev.id}.json`, JSON.stringify(ev));
          }
          await jB.load();
          assert.deepEqual(jA.errors(), []);
          assert.deepEqual(jB.errors(), []);
          const snapA = snapshotProjection(jA);
          const snapB = snapshotProjection(jB);
          assert.deepEqual(snapA, snapB);
          await jA.load();
          assert.deepEqual(snapshotProjection(jA), snapA);
        } finally {
          jA.dispose();
          jB.dispose();
        }
      },
    });
  });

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
      name: "journal-packing-crash-fsm",
      trials: TRIALS,
      steps: 40,
      setup: async random => {
        const store = openStore({ random });
        return { store, journal: await store.open(), decisions: [] };
      },
      generateCommand: rng => ({
        op: rng.weighted([[5, "decide"], [3, "vote"], [4, "discuss"], [7, "close"], [3, "reopen"], [2, "remove"], [2, "restore"], [1, "wait"], [3, "pass"], [5, "crash"], [2, "breakFile"], [1, "restart"]]),
        pick: rng.int(0, 999), login: rng.pick(ACTORS), choice: rng.pick(["a", "b"]), days: rng.int(1, 12), writes: rng.int(1, 8), torn: rng.bool(), how: rng.pick(Object.keys(broken)),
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

  it("converges ReplicatedState (AccountState) commutatively across devices with tombstones and forever-key retention (TR-26)", async () => {
    await forAll({
      name: "account-state-convergence",
      trials: 25,
      gen: rng => {
        const devices = [rng.uuid(30), rng.uuid(31), rng.uuid(32)];
        const base = 1_700_000_000_000;
        const deviceFiles = devices.map((device, idx) => {
          const entries = {};
          for (let i = 0; i < 12; i++) {
            const key = rng.bool(0.3) ? `visit:k${rng.int(0, 4)}` : `read:k${rng.int(0, 8)}`;
            const at = base + (i * 3 + idx) * 1000;
            const value = rng.bool(0.25) ? null : `v-${idx}-${i}`;
            entries[key] = [value, at];
          }
          return {
            path: `Collaboration/state/accounts/alice/notify--${device}.json`,
            body: JSON.stringify({ schema: 1, login: "alice", namespace: "notify", device, entries }),
          };
        });
        return { localDev: rng.uuid(33), orderA: rng.shuffle(deviceFiles), orderB: rng.shuffle(deviceFiles), base };
      },
      check: async ({ localDev, orderA, orderB, base }) => {
        const replay = async files => {
          const adapter = createMemoryAdapter();
          const app = { vault: { adapter, on: () => ({}), offref: () => {} } };
          const store = new ReplicatedState(app, {
            login: "alice",
            namespace: "notify",
            device: localDev,
            folderOf: l => `Collaboration/state/accounts/${l}`,
            forever: ["visit:"],
            retentionDays: 30,
            clock: () => base + 500_000,
          });
          try {
            for (const f of files) {
              await adapter.write(f.path, f.body);
              await store.read(f.path);
            }
            const out = new Map();
            for (const [k, entry] of store.entries("")) out.set(k, [entry.value, entry.at, entry.device]);
            return out;
          } finally {
            await store.dispose();
          }
        };
        const resA = await replay(orderA);
        const resB = await replay(orderB);
        assert.deepEqual(resA, resB);
      },
    });
  });

  it("two writes of one file at the same moment leave one of them whole and no temporary file", async () => {
    const { atomicWriteFile } = require("../../orbit-core/storage/vault-paths.js");
    await withTempDir("orbit-atomic-", async dir => {
      const adapter = createInstrumentedDiskAdapter(dir), folder = "Collaboration/records", file = `${folder}/test.json`;
      await Promise.all([atomicWriteFile(adapter, file, "{\"a\":1}"), atomicWriteFile(adapter, file, "{\"a\":2}")]);
      assert.ok(["{\"a\":1}", "{\"a\":2}"].includes(await adapter.read(file)));
      assert.deepEqual(await fsp.readdir(path.join(dir, folder)), ["test.json"]);
    });
  });
});
