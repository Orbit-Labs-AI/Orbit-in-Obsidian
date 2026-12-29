import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { listWaiting } from "../../../src/contracts/inbox.ts";
import { markedAs, messages, type MessageKey } from "../../../src/contracts/message.ts";
import type { OldDevice, RecordHost } from "../../../src/contracts/old-records.ts";
import { contract, files, implement, offer, operation, shape, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { oldMessages } from "../../../src/modules/message/old.ts";
import { recordMigrator } from "../../../src/modules/transfer/records/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

const name = { en: "Move records", zh: "迁入记录" };
const migrate = operation({ id: "replay.run", feature: "transfer.import-records", name, what: name, does: "reach", agent: "never", imports: true, input: shape({}), says: () => "move" });
const of = contract({ id: "replay", name, reads: [messages], operations: { migrate } });
const stamp = { schema: 1, by: "nora", at: "2026-12-28T09:00:00.000Z", id: "96000000-0000-4000-8000-000000000001" };
const key: MessageKey = `message:${stamp.id}`;
const notice = `Collaboration/records/notices/2026-12/${stamp.id}.json`;
const address = notice.replace("/notices/", "/notice-addresses/");
const agent = { harness: "Orbit Agent", model: "Lite" };
const reported = { id: "a".repeat(64), at: Date.parse(stamp.at), summary: "Unpublished field notes", paths: [], tasks: [] };
const local = "12345678-abcd-4abc-8abc-123456789012", state = "22345678-abcd-4abc-8abc-123456789012";
const delivery = "delivery/" + local + ".json";

async function move(t: TestContext, edition: OldDevice["edition"], login = "lee") {
  const world = new World(), source = new Map<string, string>(), plugin = new Map<string, string>(), reads: string[] = [];
  if (edition === "team") source.set(notice, JSON.stringify({ ...stamp, authors: ["nora"], to: ["lee"], body: "Please verify" }));
  else plugin.set(delivery, JSON.stringify({ notices: [reported], receipts: { [reported.id]: "submitted" } }));
  const host: RecordHost & { now(): number } = {
    now: () => world.now,
    workspace: edition === "personal" ? "solo" : "team", maintainer: true, roster: [], movedAt: "2026-12-28T08:00:00.000Z",
    device: {
      edition: edition === "mixed" ? "team" : edition, ids: [state], login: null, entries: () => ({ "orbit-notify-device-id": local }),
      async file(id, path) { assert.equal(id, "orbit-notify"); reads.push(path); return plugin.get(path) ?? null; },
      async list() { return [...plugin.keys()]; },
    },
    paths: () => source.keys(), read: async path => source.get(path), private: () => false,
    person: id => "gh-" + id, moved: () => null, file: () => null, settled: async () => true, pause: async () => {}, progress() {}, report() {},
  };
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const parts = ["access", "identity", "notify", "detail", "document", "editor", "inbox", "project", "task", "decision", "message"];
  const device = new Device(world, [...modules.filter(mod => parts.includes(mod.of.id)), {
    of, load: async () => ({ default: implement(of, context => ({ operations: { migrate: { async run(_, turn) {
      result = await recordMigrator(host, turn, [oldMessages(context)])({ edition, dryRun: false, missingFields: [] });
    } } } })) }),
  }], "gh-" + login, { privacy: { tell: words => assert.ok(words.en) } });
  const base = device.setup(), vault = new VaultFiles(() => world.now, () => {});
  device.setup = (): Setup => ({ ...base, workspace: { kind: host.workspace, name: "" }, environment: { role: "maintainer" }, services: [...base.services ?? [], offer(files, vault.service)] });
  const orbit = await device.open();
  t.after(() => device.close());
  async function run() {
    await world.finish(orbit.me.call(migrate, {}, { press: orbit.press() }));
    return result;
  }
  async function inbox() {
    const { out } = await world.finish(orbit.me.call(listWaiting, {}));
    assert.deepEqual(out.missing, []);
    return out.entries.filter(entry => entry.entry === markedAs(key).entry);
  }
  return { world, device, orbit, run, inbox, plugin, source, reads };
}

test("the maintainer never sees a lost address, even when a later run fills it in for an agent", async t => {
  const { source, orbit, run, inbox } = await move(t, "team", "mina");
  const readers = [orbit.me, orbit.stay(orbit.as({ person: "gh-sam" }, "window"), t.signal),
    orbit.stay(orbit.as({ person: "gh-lee", agent: { id: "old:Orbit Agent" } }, "agent"), t.signal)];
  for (const step of ["lost", "resolved", "repeat"]) {
    if (step === "resolved") source.set(address, JSON.stringify({ ...stamp, to: [{ login: "lee", agent }] }));
    const got = await run();
    assert.deepEqual(got.warnings, []);
    assert.deepEqual(got.keys, [key]);
    assert.deepEqual(got.added, step === "repeat" ? [] : [key]);
    for (const view of readers) {
      assert.equal(view.get(messages, key)?.message, undefined);
      assert.equal([...view.all(messages)].length, 0);
    }
    assert.equal((await inbox()).length, 0);
  }
});

test("a recipient gets one waiting Inbox entry after the old client posts to the moved workspace", async t => {
  const { source, run, inbox } = await move(t, "team");
  source.set(address, JSON.stringify({ ...stamp, to: [{ login: "lee" }, { login: "lee", agent: "*" }] }));
  assert.deepEqual((await run()).added, [key]);
  const first = await inbox();
  assert.deepEqual((await run()).added, []);
  const second = await inbox();
  assert.deepEqual([first, second].map(all => all.map(one => [one.round, one.read])), [[["sent", false]], [["sent", false]]]);
});

test("Personal joins receipts by ID across device and settings but gets read state from the separate replicated state", { tags: ["notify.personal-device-migration"] }, async t => {
  const { source, plugin, reads, run, orbit } = await move(t, "personal");
  const failed = { ...reported, id: "b".repeat(64), summary: "Failed" }, pending = { ...reported, id: "c".repeat(64), summary: "Pending" };
  plugin.set(delivery, JSON.stringify({ notices: [reported, pending], receipts: { [reported.id]: "submitted", [failed.id]: "failed" } }));
  plugin.set("data.json", JSON.stringify({ notices: [failed, reported], receipts: { [reported.id]: "pending", [pending.id]: "pending" } }));
  source.set("Orbit/data/state/notify--" + state + ".json", JSON.stringify({ namespace: "notify", schema: 1, device: state, entries: { ["r:" + failed.id]: [1, reported.at + 1] } }));
  for (let pass = 0; pass < 2; pass++) {
    reads.length = 0;
    await run();
    assert.deepEqual(reads.sort(), ["data.json", delivery]);
    const rows = [...orbit.me.all(messages)].map(row => [row.said.text, row.asWritten?.delivery, row.asWritten?.read]).sort();
    assert.deepEqual(rows, [["Failed", "failed", true], ["Pending", "pending", false], [reported.summary, "submitted", false]]);
  }
});

test("Personal reports are for the owner, not another agent in the same vault", async t => {
  const { run, orbit } = await move(t, "personal");
  await run();
  assert.equal([...orbit.me.all(messages)].length, 1);
  const agentView = orbit.stay(orbit.as({ person: "gh-lee", agent: { id: "helper" } }, "agent"), t.signal);
  assert.equal([...agentView.all(messages)].length, 0);
});

test("a Personal report on a mixed device is never sent to the team carrier", async t => {
  const { run, world, device, orbit } = await move(t, "mixed");
  const result = await run();
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.added, []);
  assert.equal(orbit.store.lookUp.get(messages, `message:${reported.id}`)?.$.private, true);
  assert.equal([...orbit.me.all(messages)].length, 0);
  const hub = new Hub(world);
  await world.finish(hub.meet(device, "git"));
  const sent = [...hub.files].filter(([, text]) => text.includes(reported.summary)).map(([path]) => path);
  assert.deepEqual(sent, []);
});
