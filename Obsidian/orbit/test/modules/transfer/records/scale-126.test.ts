import assert from "node:assert/strict";
import { test } from "node:test";
import { privateFolder } from "../../../../src/contracts/guard.ts";
import { surroundings } from "../../../../src/contracts/services.ts";
import { transport, type CarrierState, type Transport } from "../../../../src/contracts/sync.ts";
import { listTasks, tasks, type TaskKey } from "../../../../src/contracts/task.ts";
import { oldVersion, start, stop, transferStatus } from "../../../../src/contracts/transfer.ts";
import { files, offer, updateSettings, type FileInfo, type Files, type Host, type Setup } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { hostDevice } from "../../../../src/platform/host/form.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { setup as setupTasks } from "./work.ts";

const NOTE_COUNT = 15_001;
const TASK_COUNT = 10_000;
const uuid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const settledState: CarrierState = {
  phase: "settled",
  waiting: 0,
  since: "2026-09-15T12:00:00.000Z",
  says: null,
  cause: null,
};

class SettledTransport implements Transport {
  state: CarrierState = settledState;
  watch() { return () => {}; }
  held() { return new Map(); }
  choices() { return null; }
  async choose() { return false; }
  async keepBranch() { return false; }
  async followAgain() { return false; }
  place() { return null; }
  use() {}
  nudge() {}
  suspend() {}
  async drained() {}
  async now() {}
}

class MemoryVault implements Files {
  readonly texts: Map<string, string>;
  constructor(texts: Map<string, string>) { this.texts = texts; }
  *all(): Iterable<FileInfo> {
    for (const [path, text] of this.texts) yield { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  get(path: string) {
    const text = this.texts.get(path);
    return text === undefined ? undefined : { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  async read(path: string) { return this.texts.get(path)!; }
  async bytes(path: string) { return new TextEncoder().encode(this.texts.get(path)); }
  async write(path: string, seen: string | null, text: string) {
    if (seen === null && this.texts.has(path)) return false;
    this.texts.set(path, text);
    return true;
  }
  async move() { return false; }
  async trash() {}
}

const neededModules = modules.filter(({ of }) =>
  ["transfer", "sync", "guard", "document", "docmodel", "task", "project", "anchor", "detail", "editor", "access"].includes(of.id),
);

test("core-126: transfer.start migrates 10,000 real legacy tasks across 15,001 notes, yields to the scheduler, and returns every task via listTasks", { tags: ["transfer.import-task-list", "task.legacy-records", "task.query"] }, async t => {
  const world = new World(126);
  const source = new Map<string, string>([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "linwei", label: "林微", role: "maintainer" }] })],
  ]);

  for (let i = 0; i < NOTE_COUNT - 1; i++) {
    source.set(`Notes/note-${String(i).padStart(5, "0")}.md`, `# Note ${i}\n`);
  }

  const lateTaskId = uuid(TASK_COUNT);
  const lateNotePath = `Notes/note-${String(NOTE_COUNT - 1).padStart(5, "0")}.md`;
  source.set(lateNotePath, [
    "---",
    "Owner: linwei",
    "orbit_kind: document-task",
    `orbit_document_id: ${lateTaskId}`,
    "orbit_title: Late task past 15,000 notes",
    "orbit_status: todo",
    "---",
    "",
    "Task stored on the 15,001st note.",
  ].join("\n"));

  const events = Array.from({ length: TASK_COUNT - 1 }, (_, i) => {
    const n = i + 1;
    return {
      schema: 1,
      id: `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      actor: "linwei",
      at: "2026-09-01T10:00:00.000Z",
      entity: "task",
      entityId: uuid(n),
      parents: [],
      patch: {
        owner: "linwei",
        title: `Legacy task ${n}`,
        status: "todo",
        priority: "none",
      },
    };
  });
  source.set("Collaboration/log/packs/events/2026-09.json", JSON.stringify({ schema: 1, events }));

  let frameYields = 0;
  let noteReads = 0;
  const vault = new MemoryVault(source);

  class ScaleDevice extends Device {
    override host(): Host {
      const base = super.host();
      return {
        ...base,
        clock: {
          ...base.clock,
          frame: async () => {
            frameYields++;
            await base.clock.frame();
          },
        },
      };
    }
  }

  const device = new ScaleDevice(world, neededModules, "gh-linwei", { privacy: { git: async () => "excluded" } });
  device.setup = (): Setup => ({
    person: "gh-linwei",
    language: () => "en",
    workspace: { kind: "team", name: "ScaleVault" },
    environment: { device: "computer", role: "maintainer" },
    services: [
      offer(files, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, new SettledTransport()),
      offer(oldVersion, {
        async records() {
          return {
            store: "team" as const,
            host: {
              paths: () => source.keys(),
              roster: [{ login: "linwei", label: "林微" }],
              read: async path => {
                if (path.startsWith("Notes/")) noteReads++;
                return source.get(path);
              },
            },
          };
        },
        read: async path => source.get(path) ?? null,
        devices: async () => [],
      }),
    ],
  });

  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  await world.finish(orbit.still());

  const startMs = performance.now();
  const migrated = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
  const migrateMs = performance.now() - startMs;

  assert.equal(migrated.whole, false);
  const partialStatus = (await world.finish(orbit.me.call(transferStatus, {}))).out;
  assert.equal(partialStatus.is, "stopped");
  assert.ok(partialStatus.looks > 0);
  assert.equal(noteReads, NOTE_COUNT);
  assert.ok(frameYields > 0, `expected scheduler frame yields during migration, saw ${frameYields}`);

  const taskCountRow = migrated.counts.find(row => row.kind === tasks.id);
  assert.ok(taskCountRow);
  assert.equal(taskCountRow.added, TASK_COUNT);
  assert.equal(taskCountRow.here, TASK_COUNT);
  assert.equal(taskCountRow.waiting, 0);
  assert.equal(taskCountRow.unread, 0);

  const inCollection = [...orbit.me.all(tasks)];
  assert.equal(inCollection.length, TASK_COUNT);
  assert.equal(orbit.me.get(tasks, `task:${lateTaskId}` as TaskKey)?.title, "Late task past 15,000 notes");

  const listStartMs = performance.now();
  const seen = new Set<TaskKey>();
  let after: string | undefined;
  let pages = 0;
  for (;;) {
    const page = (await world.finish(orbit.me.call(listTasks, { in: "all", limit: 500, ...(after ? { after } : {}) }))).out;
    pages++;
    for (const row of page.tasks) seen.add(row.key);
    if (!page.more) break;
    after = page.more;
  }
  const listMs = performance.now() - listStartMs;

  assert.equal(seen.size, TASK_COUNT);
  assert.equal(seen.has(`task:${uuid(1)}` as TaskKey), true);
  assert.equal(seen.has(`task:${uuid(5_000)}` as TaskKey), true);
  assert.equal(seen.has(`task:${lateTaskId}` as TaskKey), true);
  t.diagnostic(`15,001 notes + 10,000 tasks: migrate=${migrateMs.toFixed(1)}ms, listTasks(${pages} pages)=${listMs.toFixed(1)}ms, frameYields=${frameYields}`);
});

test("core-126: interrupted or unreadable legacy scan reports stopped/partial status with explicit warning instead of an empty completed import", { tags: ["transfer.import-task-list", "transfer.import-records"] }, async t => {
  const world = new World(1262);
  const source = new Map<string, string>([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "linwei", label: "林微", role: "maintainer" }] })],
  ]);
  for (let i = 0; i < 300; i++) {
    source.set(`Notes/note-${String(i).padStart(4, "0")}.md`, `# Note ${i}\n`);
  }
  const eventPath = `Collaboration/log/events/2026-09/${uuid(1)}.json`;
  source.set(eventPath, JSON.stringify({
    schema: 1,
    id: uuid(1),
    actor: "linwei",
    at: "2026-09-01T10:00:00.000Z",
    entity: "task",
    entityId: uuid(1),
    parents: [],
    patch: { owner: "linwei", title: "Interrupted task", status: "todo" },
  }));

  const vault = new MemoryVault(source);
  const device = new Device(world, neededModules, "gh-linwei", { privacy: { git: async () => "excluded" } });
  let reads = 0;
  let stopIssued = false;
  device.setup = (): Setup => ({
    person: "gh-linwei",
    language: () => "en",
    workspace: { kind: "team", name: "StopVault" },
    environment: { device: "computer", role: "maintainer" },
    services: [
      offer(files, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, new SettledTransport()),
      offer(oldVersion, {
        async records() {
          return {
            store: "team" as const,
            host: {
              paths: () => source.keys(),
              roster: [{ login: "linwei", label: "林微" }],
              read: async path => {
                reads++;
                if (!stopIssued && reads === 150) {
                  stopIssued = true;
                  await orbit.me.call(stop, {}, { press: orbit.press() });
                }
                return source.get(path);
              },
            },
          };
        },
        read: async path => source.get(path) ?? null,
        devices: async () => [],
      }),
    ],
  });

  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  await world.finish(orbit.still());

  await assert.rejects(
    world.finish(orbit.me.call(start, {}, { press: orbit.press() })),
    { code: "stopped" },
  );
  const statusAfterStop = (await world.finish(orbit.me.call(transferStatus, {}))).out;
  assert.equal(statusAfterStop.is, "stopped");
  assert.equal(statusAfterStop.first?.ended, undefined);
  assert.equal([...orbit.me.all(tasks)].length, 0);

  const partial = await setupTasks("personal-0.0.12");
  t.after(() => partial.device.close());
  partial.files.clear();
  const unreadableLog = "Orbit/data/tasks/2026-09/local--one.jsonl";
  partial.files.set(unreadableLog, Buffer.from(""));
  partial.host.read = async path => path === unreadableLog ? undefined : partial.files.get(path)?.toString("utf8");
  const partialResult = await partial.run();
  assert.equal(partialResult.status, "partial");
  assert.equal(partialResult.added.length, 0);
  assert.ok(partialResult.warnings.includes("waiting"));
  assert.ok(partial.reports.at(-1)!.remarks.some(row => row.is === "waiting" && row.path === unreadableLog));
  assert.equal([...partial.orbit.me.all(tasks)].length, 0);

  const refused = await setupTasks("team-dev23");
  t.after(() => refused.device.close());
  refused.host.settled = async () => false;
  const refusedResult = await refused.run();
  assert.equal(refusedResult.status, "partial");
  assert.deepEqual(refusedResult.warnings, ["sync-pending"]);
  assert.deepEqual(refused.reads, []);
  assert.equal([...refused.orbit.me.all(tasks)].length, 0);
});
