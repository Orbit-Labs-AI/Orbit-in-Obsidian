import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collection, contract, implement, key, operation, shape, text, writes, type Host, type Module,
} from "../../../src/kernel/index.ts";
import type { StoreInspection, StoreLogStats } from "../../../src/contracts/store.ts";
import { storeState } from "../../../src/modules/store/logs-source.ts";
import { GitCarrier } from "../../../src/platform/desktop/git-carrier/index.ts";
import { simpleGuard } from "../../platform/desktop/git-carrier/simple-guard.ts";
import { Device, World } from "../../kit/world/world.ts";

const notes = collection({
  id: "demo.private",
  feature: "demo.private",
  name: { zh: "私密记录", en: "Private records" },
  key: { id: key("note") },
  fields: { title: text(80) },
});
const write = operation({
  id: "demo.write",
  feature: "demo.private",
  does: "write",
  agent: "may",
  name: { zh: "写入", en: "Write" },
  what: { zh: "测试用。", en: "For the test." },
  input: shape({ title: text(80) }),
  output: shape({ id: key("note") }),
  writes: [writes(notes, { create: true })],
  says: () => "demo",
});
const demo = contract({ id: "demo", name: { zh: "测试", en: "Demo" }, collections: [notes], operations: { write } });
const demoModule: Module = {
  of: demo,
  load: async () => ({ default: implement(demo, () => ({
    operations: { write: (tx, { title }) => ({ id: tx.create(notes, { title }, { private: true }) }) },
  })) }),
};

const folderGit = (): NonNullable<Host["carrier"]> => new GitCarrier({
  root: "/nonexistent-orbit-vault",
  configDir: ".obsidian",
  deviceDir: async () => "/nonexistent-orbit-device",
  clock: { now: () => Date.UTC(2026, 11, 29), wait: () => Promise.reject(new Error("unused")), woke() {}, frame: async () => {}, idle: async () => {} },
});

function inspectionOf(orbit: { health(): Promise<unknown> }, carrierKind: StoreLogStats["carrierKind"]): StoreInspection {
  return {
    health: async () => orbit.health() as never,
    logStats: (): StoreLogStats => ({ files: 1, totalBytes: 100, largestBytes: 100, limitBytes: 5 * 1024 * 1024, carrierKind, tooMany: 0 }),
    collections: () => [],
    legacyFolders: async () => [],
    readReadme: async () => undefined,
    writeReadme: async () => undefined,
  };
}

test("a private record that stayed on this device is not reported as held or blocked after a clean restart", { tags: ["store.held-records", "logs.state"] }, async () => {
  const world = new World(3);
  const device = new Device(world, [demoModule], "ada", { carrier: folderGit() });
  const orbit = await device.open();
  await world.finish(orbit.me.call(orbit.named("demo.write"), { title: "Mine" }));
  await device.close();
  const reopened = await device.open();
  assert.ok([...reopened.store.log.files.keys()].some(name => name.startsWith("private/log/")), "the private record was written to the private log");
  assert.deepEqual((await world.finish(reopened.health())).held, []);
  const rows = await world.finish(Promise.resolve(storeState(inspectionOf(reopened, "folder"), true).read({} as never)));
  assert.deepEqual(rows.filter(row => row.bucket === "blocked"), []);
  await device.close();
});

test("a private record that a real sync carrier refuses is still shown as held and blocked", { tags: ["store.held-records", "logs.state"] }, async () => {
  const says = { zh: "同步文件夹未包含私密内容。", en: "The sync folder does not carry private work." };
  const refused: NonNullable<Host["carrier"]> = {
    kind: "obsidian-sync", most: 5 * 1024 * 1024,
    carries: () => ({ yes: false, why: "excluded", says }),
    arrived: () => "not-yet", nudge() {},
  };
  const world = new World(3);
  const device = new Device(world, [demoModule], "ada", { carrier: refused });
  const orbit = await device.open();
  await world.finish(orbit.me.call(orbit.named("demo.write"), { title: "Mine" }));
  assert.equal((await world.finish(orbit.health())).held.length, 1);
  const rows = await world.finish(Promise.resolve(storeState(inspectionOf(orbit, "obsidian-sync"), true).read({} as never)));
  assert.equal(rows.filter(row => row.bucket === "blocked").length, 1);
  await device.close();
});

test("a private record is not held when Git runs and includes private work in its backup", { tags: ["store.held-records", "guard.private-folder"] }, async () => {
  const carrier = folderGit();
  carrier.use(true, simpleGuard);
  assert.equal(carrier.kind, "git");
  const world = new World(3);
  const device = new Device(world, [demoModule], "ada", { carrier, privacy: { includeInBackup: true } });
  const orbit = await device.open();
  await world.finish(orbit.me.call(orbit.named("demo.write"), { title: "Mine" }));
  assert.deepEqual((await world.finish(orbit.health())).held, []);
  await device.close();
});
