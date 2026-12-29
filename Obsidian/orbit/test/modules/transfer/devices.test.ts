import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  checkFormat, listDevices, setDevice, transferHost, type DeviceFiles, type TransferHost,
} from "../../../src/contracts/transfer.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { contract, give, implement, offer, type Operation } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const id = "9b559c72-332d-48be-aeb7-25cc2392217b";
const other = "d42c1267-349d-42af-8bea-afb079f95f63";
const day = 86_400_000;

async function open(t: TestContext, team = true) {
  const world = new World();
  const device = new Device(world, modules.filter(m => ["access", "transfer"].includes(m.of.id)), "gh-ada");
  const files = new Map<string, unknown>(), looked: string[] = [];
  const versions: DeviceFiles = {
    build: "0.1.0-dev.24",
    local(key) {
      return key === (team ? "orbit-identity-device" : "orbit-personal-device") ? JSON.stringify(id) : JSON.stringify(other);
    },
    async read(path) {
      looked.push(path);
      const value = files.get(path);
      return value === undefined ? null : value instanceof Error ? Promise.reject(value) : JSON.stringify(value);
    },
    async list(folder) { looked.push(folder); return [...files.keys()].filter(p => p.slice(0, p.lastIndexOf("/")) === folder); },
  };
  const host: TransferHost = {
    versions, open() {}, async inspect() { return { installed: [], carrierRunning: false }; },
  };
  device.setup = () => ({
    person: "gh-ada", workspace: { kind: team ? "team" : "solo", name: "Vault" }, services: [offer(transferHost, host)],
  });
  const start = async () => {
    const orbit = await device.open();
    await world.finish(orbit.still());
    return async <I, O>(operation: Operation<I, O>, input: NoInfer<I>) => (await world.finish(orbit.me.call(operation, input))).out;
  };
  const call = await start();
  t.after(() => device.close());
  const at = (days: number) => new Date(device.clock.now() - days * day).toISOString();
  const report = (login: string, device: string, days: number, build: string, decisionFormat: number) => {
    files.set(`Collaboration/state/devices/${login}--${device}.json`, { schema: 1, login, device, at: at(days), build, decisionFormat });
  };
  return { call, device, files, looked, versions, start, report, at };
}

test("this installation alone supplies its build, old ID and format; restart keeps one announcement, an upgrade changes it", { tags: ["transfer.announce-build"] }, async t => {
  const { call, start, device, versions } = await open(t);
  const first = await call(listDevices, {});
  deepStrictEqual(first.problems, []);
  equal(first.devices.length, 1);
  const own = first.devices[0]!;
  equal(own.here, true);
  equal(own.build, versions.build);
  equal(own.decisionFormat, 2);
  await call(setDevice, {});
  deepStrictEqual((await call(listDevices, {})).devices, first.devices);
  await device.close();
  const again = await start();
  deepStrictEqual((await again(listDevices, {})).devices, first.devices);
  await device.close();
  Object.assign(versions, { build: "0.1.0-dev.25" });
  const upgraded = await (await start())(listDevices, {});
  equal(upgraded.devices.length, 1);
  equal(upgraded.devices[0]!.device, own.device);
  equal(upgraded.devices[0]!.build, versions.build);
});

test("a personal vault associates this device's old file ID locally, without scanning the team or publishing a login", { tags: ["transfer.personal-device-id", "transfer.announce-build"] }, async t => {
  const { call, device, looked } = await open(t, false);
  const answer = await call(listDevices, {});
  equal(answer.team, null);
  deepStrictEqual(answer.devices.map(row => row.old), [[id]]);
  equal(JSON.stringify(answer).includes("gh-ada"), false);
  deepStrictEqual(looked, []);
  ok(!device.disk.names().some(path => device.disk.peek(path)?.includes(id)));
  await rejects(call(checkFormat, { format: "decision" }), { reason: "solo" });
});

test("one capable device per person suffices for decisions, but a second active old build blocks a store change", { tags: ["transfer.device-readiness", "transfer.decision-format-readiness"] }, async t => {
  const { call, report, files, at } = await open(t);
  report("bea", other, 240, "0.0.6", 2);
  report("bea", id, 29, "0.0.5", 1);
  files.set("Collaboration/team/team.json", { schema: 1, decisionFormat: 1, tieBreaker: "bea", changedBy: "bea", changedAt: at(1) });
  files.set("Tools/obsidian/sync.json", { maintainers: ["bea"] });
  const answer = await call(listDevices, {});
  equal(answer.team?.tieBreaker, "bea");
  equal(answer.team?.changedAt, at(1));
  equal(answer.team?.decisionFormat, 1);
  deepStrictEqual(answer.team?.maintainers, ["bea"]);
  deepStrictEqual(answer.team?.decisionWaiting, []);
  deepStrictEqual(answer.storeWaiting, ["bea"]);
  equal(answer.devices.find(d => d.device === other)?.is, "silent");
  await call(checkFormat, { format: "decision" });
  await rejects(call(checkFormat, { format: "store" }), { reason: "not-ready" });
  report("bea", id, 31, "0.0.5", 1);
  await call(checkFormat, { format: "store" });
  files.set(`Collaboration/state/accounts/bea/view--${id}.json`, { schema: 1, namespace: "view", login: "bea", device: id, entries: { view: ["x", Date.parse(at(1))] } });
  await rejects(call(checkFormat, { format: "store" }), { reason: "not-ready" });
  files.set("Collaboration/team/team.json", { schema: 1, decisionFormat: 2, decisionFormatBy: "bea", decisionFormatAt: at(2), tieBreaker: "bea", changedBy: "bea", changedAt: at(1) });
  equal((await call(listDevices, {})).team?.decisionFormat, 2);
});

test("uncertain activity blocks old builds and an unreadable device or settings file cannot approve a change", { tags: ["transfer.device-readiness", "transfer.decision-format-readiness"] }, async t => {
  const { call, report, files } = await open(t);
  report("bea", id, 181, "0.0.5", 1);
  report("bea", other, 1, "0.1.0-dev.23", 1);
  await rejects(call(checkFormat, { format: "decision" }), { reason: "not-ready" });
  files.set(`Collaboration/state/accounts/bea/view--${id}.json`, new Error("EIO"));
  await rejects(call(checkFormat, { format: "store" }), { reason: "not-ready" });
  files.clear();
  files.set("Collaboration/devices/not-a-device.json", { schema: 2 });
  files.set("Collaboration/team/team.json", { schema: 1, decisionFormat: 2 });
  const answer = await call(listDevices, {});
  equal(answer.problems.length, 2);
  await rejects(call(checkFormat, { format: "decision" }), { reason: "not-ready" });
  await rejects(call(checkFormat, { format: "store" }), { reason: "not-ready" });
});

test("a new device with no old ID uses a confirmed member identity, never an ambiguous roster match", { tags: ["transfer.device-readiness"] }, async t => {
  const of = contract({ id: "roster", gives: [give(identityReads, { id: "roster.reads", feature: "identity.me", data: {} })] });
  const world = new World(), person = "person-1";
  const reads = { byline: () => ({ person, sure: "known" }) } as unknown as IdentityReads;
  const device = new Device(world, [...modules.filter(m => ["access", "transfer"].includes(m.of.id)),
    { of, load: async () => ({ default: implement(of, () => ({ gives: { "roster.reads": reads } })) }) }], person);
  const members = [{ id: "ada" }];
  const versions: DeviceFiles = {
    build: "0.1.0-dev.24", local: () => null, list: async () => [],
    read: async path => path === "Collaboration/team/members.json" ? JSON.stringify({ schema: 1, members }) : null,
  };
  device.setup = () => ({
    person, workspace: { kind: "team", name: "Vault" },
    services: [offer(transferHost, { versions, open() {}, async inspect() { return { installed: [], carrierRunning: false }; } })],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  const waiting = async () => (await world.finish(orbit.me.call(listDevices, {}))).out.waiting;
  deepStrictEqual(await waiting(), []);
  members.push({ id: "bea" });
  deepStrictEqual(await waiting(), ["ada", "bea"]);
});

test("a returning installation acknowledges only observed old activity within a day of clock skew", { tags: ["transfer.announce-build", "transfer.device-readiness"] }, async t => {
  const { call, report, device, start } = await open(t);
  report("ada", id, -0.01, "0.1.0-dev.23", 2);
  deepStrictEqual((await call(listDevices, {})).waiting, ["ada"]);
  await device.close();
  const again = await start();
  const first = await again(listDevices, {});
  deepStrictEqual(first.waiting, []);
  equal(first.devices[0]?.here, true);
  await again(setDevice, {});
  deepStrictEqual(await again(listDevices, {}), first);
  report("ada", id, -0.02, "0.1.0-dev.23", 2);
  deepStrictEqual((await again(listDevices, {})).waiting, ["ada"]);
  report("ada", id, -2, "0.1.0-dev.23", 2);
  await again(setDevice, {});
  deepStrictEqual((await again(listDevices, {})).waiting, ["ada"]);
});

test("the same device can go back to dev.23: recent old activity supersedes a move, but another person's device ID cannot", { tags: ["transfer.announce-build", "transfer.device-readiness"] }, async t => {
  const { call, report, device, start } = await open(t);
  report("ada", id, 2, "0.1.0-dev.23", 2);
  report("bea", id, 1, "0.0.5", 1);
  const moved = await call(listDevices, {});
  equal(moved.devices.length, 2);
  deepStrictEqual(moved.waiting, ["bea"]);
  report("ada", id, -0.01, "0.1.0-dev.23", 2);
  const back = await call(listDevices, {});
  deepStrictEqual(back.waiting, ["ada", "bea"]);
  await device.close();
  device.skew += day;
  const returned = await start();
  const sameBuild = await returned(listDevices, {});
  deepStrictEqual(sameBuild.waiting, ["bea"]);
  equal(sameBuild.devices.filter(row => row.here).length, 1);
  const next = await returned(setDevice, {});
  equal(next, undefined);
  deepStrictEqual(await returned(listDevices, {}), sameBuild);
});
