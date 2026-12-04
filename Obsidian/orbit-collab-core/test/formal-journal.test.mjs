import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { createRng, forAll, runStateMachine } from "../../orbit-core/test/helpers/model-check.mjs";
import { createInstrumentedDiskAdapter, createMemoryAdapter, withTempDir } from "../../orbit-core/test/kit/vault-stub.mjs";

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

  it("preserves exact projected state across compaction, reloads and injected corrupt/crash files", async () => {
    layout.setLayout(2);
    layout.setStoreRoot("Collaboration");
    await runStateMachine({
      name: "journal-lifecycle-crash-fsm",
      trials: 12,
      steps: 24,
      setup: async rng => {
        const adapter = createMemoryAdapter({ "Collaboration/store.json": "{\"layout\":2}" });
        const journal = new Journal({ adapter, actor: () => "yhyfhgs", isAdmin: login => login === "yhyfhgs", checkIgnore: async () => false });
        await journal.load();
        return { adapter, journal, tasks: [], corruptPaths: new Set(), seq: 1, baseMs: Date.UTC(2026, 7, 1), rng };
      },
      generateCommand: (rng, env) => {
        const choices = [[4, "create"], [3, "mutate"], [2, "compact"], [2, "corrupt"], [2, "reload"]];
        const op = rng.weighted(choices);
        if (op === "create" || env.tasks.length === 0) return { op: "create", status: rng.pick(["todo", "done"]) };
        if (op === "mutate") return { op: "mutate", idx: rng.int(0, env.tasks.length - 1), status: rng.pick(STATUSES), title: `Mut-${rng.int(1, 999)}` };
        if (op === "corrupt") return { op: "corrupt", kind: rng.pick(["truncated", "futureSchema", "tmpPack", "badJson"]) };
        return { op };
      },
      execute: async (env, cmd) => {
        if (cmd.op === "create") {
          const id = env.rng.uuid(20);
          const at = new Date(env.baseMs + env.seq * 60000).toISOString();
          const ev = taskCreateEvent(env.rng, env.seq++, "yhyfhgs", at, id);
          ev.patch.status = cmd.status;
          await env.adapter.write(`Collaboration/log/events/2026-08/${ev.id}.json`, JSON.stringify(ev));
          await env.journal.load();
          env.tasks.push({ id, lastStatus: cmd.status, lastTitle: ev.patch.title });
          return;
        }
        if (cmd.op === "mutate") {
          const item = env.tasks[cmd.idx];
          const live = env.journal.get("task", item.id);
          if (!live || Object.keys(live.conflicts || {}).length) return;
          const ev = {
            schema: 1,
            id: env.rng.uuid(21),
            entity: "task",
            entityId: item.id,
            actor: "yhyfhgs",
            at: new Date(env.baseMs + env.seq++ * 60000).toISOString(),
            parents: [...live.heads],
            patch: { status: cmd.status, title: cmd.title },
          };
          await env.adapter.write(`Collaboration/log/events/2026-08/${ev.id}.json`, JSON.stringify(ev));
          await env.journal.load();
          item.lastStatus = cmd.status;
          item.lastTitle = cmd.title;
          return;
        }
        if (cmd.op === "compact") {
          const before = snapshotProjection(env.journal);
          await env.journal.compact({ now: Date.UTC(2026, 11, 4), force: true });
          const after = snapshotProjection(env.journal);
          assert.deepEqual(after.task.map(t => [t.id, t.values.status, t.values.title]), before.task.map(t => [t.id, t.values.status, t.values.title]));
          return;
        }
        if (cmd.op === "corrupt") {
          const badId = env.rng.uuid(22);
          if (cmd.kind === "tmpPack") {
            const p = `Collaboration/log/packs/events/${badId}.json.tmp`;
            await env.adapter.write(p, "{\"partial\":");
            env.corruptPaths.add(p);
          } else {
            const p = `Collaboration/log/events/2026-08/${badId}.json`;
            const body = cmd.kind === "truncated" ? "{\"schema\":1,\"id\":"
              : cmd.kind === "futureSchema" ? JSON.stringify({ schema: 99, id: badId, entity: "task", entityId: env.rng.uuid(23), actor: "alice", at: "2026-08-01T00:00:00.000Z", parents: [], patch: { futureField: 1 } })
              : "not-json-at-all";
            await env.adapter.write(p, body);
            env.corruptPaths.add(p);
          }
          await env.journal.load();
          return;
        }
        if (cmd.op === "reload") {
          const fresh = new Journal({ adapter: env.adapter, actor: () => "yhyfhgs", isAdmin: login => login === "yhyfhgs", checkIgnore: async () => false });
          try {
            await fresh.load();
            assert.deepEqual(snapshotProjection(fresh), snapshotProjection(env.journal));
          } finally {
            fresh.dispose();
          }
        }
      },
      checkInvariant: async env => {
        for (const item of env.tasks) {
          const rec = env.journal.get("task", item.id);
          assert.ok(rec, `valid task ${item.id} must survive compaction and corrupt siblings`);
          assert.equal(rec.values.status, item.lastStatus);
          assert.equal(rec.values.title, item.lastTitle);
        }
      },
      cleanup: async env => {
        env.journal.dispose();
      },
    });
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

  it("verifies C-01 OrbitStore unified-store contract when present (auto-active on integration, strict under ORBIT_REQUIRE_DEV20=1)", async () => {
    const unifiedPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../orbit-core/storage/unified-store.js");
    if (!fs.existsSync(unifiedPath)) {
      if (process.env.ORBIT_REQUIRE_DEV20 === "1") assert.fail("Missing C-01 orbit-core/storage/unified-store.js");
      return;
    }
    const unified = require(unifiedPath);
    for (const key of ["TASK_DB_SCHEMA", "TASK_STATUSES", "TASK_PRIORITIES", "TASK_EVENT_OPS", "createUnifiedStore", "normalizeTaskRecord", "foldTaskEvents", "migrateMarkdownTasks", "parseTaskJsonl", "serializeTaskEvent", "atomicWriteFile", "statMtimeMs"]) {
      assert.ok(key in unified, `missing C-01 export ${key}`);
    }
    await forAll({
      name: "unified-store-fold-commutativity",
      trials: 20,
      gen: rng => {
        const taskId = rng.uuid(40);
        const events = [
          { schema: 1, id: rng.uuid(41), op: "create", taskId, seq: 1, at: "2026-12-01T00:00:00.000Z", actor: "alice", device: "dev1", patch: { id: taskId, title: "Init", status: "todo", priority: "low" } },
          { schema: 1, id: rng.uuid(42), op: "update", taskId, seq: 2, at: "2026-12-01T00:01:00.000Z", actor: "alice", device: "dev1", patch: { status: "doing", priority: "high" } },
          { schema: 1, id: rng.uuid(43), op: "update", taskId, seq: 3, at: "2026-12-01T00:02:00.000Z", actor: "bob", device: "dev2", patch: { title: "Final", status: "done" } },
        ];
        return { taskId, a: rng.shuffle(events), b: rng.shuffle(events) };
      },
      check: ({ taskId, a, b }) => {
        const foldedA = unified.foldTaskEvents(a);
        const foldedB = unified.foldTaskEvents(b);
        assert.deepEqual(foldedA.get(taskId), foldedB.get(taskId));
        assert.equal(foldedA.get(taskId).status, "done");
        assert.equal(foldedA.get(taskId).title, "Final");
      },
    });
    const rawJsonl = `${unified.serializeTaskEvent({ schema: 1, id: createRng(1).uuid(1), op: "create", taskId: createRng(2).uuid(1), at: "2026-12-01T00:00:00.000Z", patch: { title: "OK" } })}{broken\n`;
    const parsed = unified.parseTaskJsonl(rawJsonl);
    assert.equal(parsed.events.length, 1);
    assert.equal(parsed.malformedLines, 1);
    await withTempDir("orbit-unified-atomic-", async dir => {
      const adapter = createInstrumentedDiskAdapter(dir);
      const rel = "Collaboration/records/tasks-db/test.json";
      await Promise.all([
        unified.atomicWriteFile(adapter, rel, "{\"a\":1}"),
        unified.atomicWriteFile(adapter, rel, "{\"a\":2}"),
      ]);
      const finalText = await adapter.read(rel);
      assert.ok(finalText === "{\"a\":1}" || finalText === "{\"a\":2}");
      const diskEntries = await fsp.readdir(path.join(dir, "Collaboration/records/tasks-db"));
      assert.equal(diskEntries.some(name => name.includes(".tmp")), false, `atomicWriteFile left .tmp files: ${diskEntries.join(",")}`);
    });
  });
});
