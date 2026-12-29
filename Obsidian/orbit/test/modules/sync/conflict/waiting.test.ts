import assert from "node:assert/strict";
import { test } from "node:test";
import { conflictFiles, listConflicts, showConflicts, type ConflictFiles } from "../../../../src/contracts/conflict.ts";
import { listWaiting, waiting } from "../../../../src/contracts/inbox.ts";
import { syncStatus } from "../../../../src/contracts/sync.ts";
import { offer } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { item } from "../../../../src/modules/sync/said.ts";
import { World } from "../../../kit/world/world.ts";
import { VaultDevice } from "../../document/harness.ts";

test("a phone without Git lists one private Pages question in Sync and Inbox, opens its comparison and disconnects on close", {
  tags: ["sync.conflict-todo", "sync.conflict-card", "sync.conflict-follows-note"],
}, async t => {
  const world = new World(), wait = world.finish.bind(world);
  const device = new VaultDevice(world, modules.filter(({ of }) => ["sync", "access", "guard", "docmodel", "inbox"].includes(of.id)));
  const setup = device.setup.bind(device);
  const id = "01234567-89ab-4def-8123-456789abcdef";
  const draft = JSON.stringify({ schema: 1, id, path: "Private/Plan.md", kind: "text", at: 1234, base: "",
    ours: "Tuesday", theirs: "Wednesday", quote: "Tuesday", prefix: "", suffix: "", from: 0, to: 7, line: 0, copyPath: "" });
  let disconnected = 0, calls = 0;
  const files: ConflictFiles = {
    connect() { return () => { disconnected++; }; },
    async local() { calls++; return [draft]; },
    inspect: assert.fail, preserve: assert.fail, replace: assert.fail,
  };
  device.setup = () => {
    const base = setup();
    return { ...base, environment: { device: "phone" }, services: [...base.services ?? [], offer(conflictFiles, files)] };
  };
  const orbit = await device.open();
  t.after(async () => { if (!disconnected) await device.close(); });
  await wait(orbit.part("sync").start());
  await wait(orbit.part("inbox").start());
  await wait(orbit.still());
  const status = (await wait(orbit.me.call(syncStatus, {}))).out;
  assert.deepEqual([status.by, status.asks, status.conflicts, item(status).tone], [[], 1, 1, "attention"]);
  const { entries } = (await wait(orbit.me.call(listConflicts, {}))).out;
  const inbox = (await wait(orbit.me.call(listWaiting, {}))).out;
  assert.deepEqual(inbox.missing, []);
  assert.equal(inbox.entries.length, 1);
  const one = inbox.entries[0]!;
  assert.deepEqual([one.kind, one.private, one.title, one.item, one.round], ["settle", true, "Plan.md", "local-conflict:" + id, entries[0]!.round]);
  let opened = false;
  const release = orbit.me.items(waiting, sources => {
    const jump = sources.find(source => source.id === one.source)?.code?.opens?.(one);
    if (jump) {
      assert.equal(jump.by.id, showConflicts.id);
      assert.deepEqual(jump.input, { conflict: one.item });
      opened = true;
    }
  });
  await wait(orbit.still());
  release();
  assert.ok(opened);
  const before = calls;
  const agent = orbit.as({ person: "ada", agent: { id: "tool" } }, "window");
  assert.equal((await wait(agent.call(listWaiting, {}))).out.entries.length, 0);
  assert.equal((await wait(agent.call(syncStatus, {}))).out.asks, 0);
  assert.equal(calls, before);
  await device.close();
  assert.equal(disconnected, 1);
});
