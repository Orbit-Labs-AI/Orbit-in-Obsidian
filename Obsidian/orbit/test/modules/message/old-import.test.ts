import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { listWaiting } from "../../../src/contracts/inbox.ts";
import { createMessage, listMessages, messages, openMessages, type MessageKey } from "../../../src/contracts/message.ts";
import { oldKinds, type OldDevice, type OldKind, type RecordHost } from "../../../src/contracts/old-records.ts";
import { contract, implement, operation, shape, type Module } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { recordMigrator } from "../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { oldStore } from "../transfer/records/source.ts";

const feature = "message.old-messages", title = { en: "Bring over messages", zh: "接管旧消息" };
const read = operation({ id: "transfer.run", feature, name: title, what: title, does: "reach", imports: true, agent: "never", input: shape({}), says: () => title.en });
const transfer = contract({ id: "transfer", name: title, points: [oldKinds], operations: { read } });
const id = "94000000-0000-4000-8000-000000000001", at = "2026-09-10T09:00:00.000Z";
const key: MessageKey = `message:${id}`;
const path = (dir: string, month = "2026-09") => `Collaboration/records/${dir}/${month}/${id}.json`;
const body = { schema: 1, id, at, by: "linwei", authors: ["linwei"], to: ["chenmo"], title: "Private words", body: "Please @chenmo" };
const address = { schema: 1, id, at, by: "linwei", to: [{ login: "chenmo", agent: { harness: "Pi", model: "Test-model" } }] };

async function load(t: TestContext, personal?: OldDevice) {
  const { host: base, files, reports } = oldStore("team-dev23");
  files.clear();
  const host: RecordHost = {
    ...base, workspace: personal ? "solo" : "team", device: personal ?? null, movedAt: "2026-09-01T00:00:00Z",
    person: login => "gh-" + login, private: path => path.startsWith("Private/"),
  };
  const edition = personal ? "personal" : "team";
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const entry: Module = { of: transfer, load: async () => ({ default: implement(transfer, context => ({
    operations: { read: { async run(_, turn) {
      let reader: Promise<OldKind> | undefined;
      const stop = context.items(oldKinds, items => { reader = items.find(one => one.id === "message.old")?.load(); });
      stop();
      const source = await reader;
      if (!source) throw new Error("The message owner did not register its historical reader");
      result = await recordMigrator(host, turn, [source])({ edition, dryRun: false, missingFields: [] });
    } } },
  })) }) };
  const world = new World();
  const use = modules.filter(({ of }) => ["access", "notify", "detail", "document", "editor", "inbox", "message", "task", "project", "decision"].includes(of.id));
  const device = new Device(world, [...use, entry], "keeper", { privacy: { tell: words => { if (!words.en) throw new Error("Missing privacy warning"); } } });
  const normal = device.setup();
  device.setup = () => ({ ...normal, person: "keeper", workspace: { kind: host.workspace, name: "Vault" } });
  const orbit = await device.open();
  if (!personal) orbit.setRole("maintainer");
  t.after(() => device.close());
  const run = async () => {
    await world.finish(orbit.me.call(read, {}, { press: orbit.press() }));
    await world.finish(orbit.still());
    return result;
  };
  return { orbit, world, files, reports, run, host };
}

test("a missing address never widens the audience, and a later, exact address fills the same row without live actions", { tags: [feature] }, async t => {
  const { orbit, world, files, run, reports } = await load(t);
  files.set(path("notices"), Buffer.from(JSON.stringify(body)));
  assert.equal((await run()).added.length, 1);
  const row = () => orbit.store.lookUp.get(messages, key)!;
  assert.equal(row().$.made.by?.person, "gh-linwei");
  assert.equal(row().$.made.at, at);
  assert.deepEqual(row().to, []);
  assert.equal(row().asWritten?.sure, false);
  assert.equal(row().asWritten?.late, false);
  assert.deepEqual(row().said, { text: body.body, names: [] });
  for (const by of [{ person: "stranger" }, { person: "keeper" }, { person: "gh-chenmo", agent: { id: "Pi" } }]) {
    const end = new AbortController(), view = orbit.stay(orbit.as(by, "tool"), end.signal);
    assert.equal(view.may(openMessages).yes, false);
    assert.equal(view.may(createMessage).yes, false);
    assert.equal(view.may(listMessages).yes, false);
    assert.equal(view.get(messages, key), undefined);
    assert.equal(view.fate(messages, key), "unknown");
    assert.equal(await world.finish(view.asOf(messages, key, row().$.made.act)), undefined);
    assert.equal(view.nameOf(key).includes(body.title), false);
    assert.equal([...view.all(messages)].length, 0);
    assert.equal((await world.finish(view.call(listWaiting, { search: body.title }))).out.entries.length, 0);
    end.abort();
  }
  files.set(path("notice-addresses"), Buffer.from(JSON.stringify(address)));
  const again = await run();
  assert.equal(again.added.length, 1, JSON.stringify(reports.at(-1)?.remarks.map(r => [r.is, r.says.en])));
  assert.equal(row().asWritten?.sure, true);
  assert.ok(row().asWritten?.to.some(value => value.includes("Test-model")));
  assert.equal(row().asWritten?.late, true);
  assert.equal(row().to.some(value => value.to === "person" || value.to === "everyone"), false);
  assert.deepEqual((await run()).added, []);
  assert.equal([...orbit.store.lookUp.all(messages)].length, 1);

});

test("a listed second address the host could not read prevents the first address from choosing a recipient", { tags: [feature] }, async t => {
  const { files, host, run, orbit } = await load(t);
  const missing = path("notice-addresses", "2026-10");
  files.set(path("notices"), Buffer.from(JSON.stringify(body)));
  files.set(path("notice-addresses"), Buffer.from(JSON.stringify(address)));
  files.set(missing, Buffer.from(JSON.stringify(address)));
  const read = host.read;
  host.read = name => name === missing ? Promise.resolve(undefined) : read(name);
  await run();
  const row = orbit.store.lookUp.get(messages, key)!;
  assert.equal(row.asWritten?.sure, false);
  assert.deepEqual(row.to, []);
});

test("a damaged second sidecar and a private note stay out of the shared takeover report", { tags: [feature] }, async t => {
  const { orbit, files, run, reports } = await load(t);
  files.set(path("notices"), Buffer.from(JSON.stringify({ ...body, paths: ["Private/First.md"] })));
  files.set(path("notice-addresses"), Buffer.from(JSON.stringify(address)));
  files.set(path("notice-addresses", "2026-10"), Buffer.from("{"));
  await run();
  const stored = orbit.store.lookUp.get(messages, key);
  assert.equal(stored?.$.private, true);
  assert.equal(stored?.asWritten?.sure, false);
  assert.equal(JSON.stringify(reports.at(-1)?.remarks).includes("Private/First.md"), false);
});

test("Personal joins the device file and settings by id, keeps local delivery status, and never turns submission into a read", { tags: [feature] }, async t => {
  const device = "22222222-2222-4222-8222-000000000001";
  const notice = (digit: string) => ({ id: digit.repeat(64), at: Date.parse(at), summary: "Update " + digit, paths: [], tasks: [] });
  const first = notice("a"), second = notice("b"), seen: string[] = [];
  const personal: OldDevice = {
    edition: "personal", login: null, ids: [device], entries: () => ({ "orbit-notify-device-id": device }),
    async list() { throw new Error("Do not read another device's reports"); },
    async file(plugin, name) {
      assert.equal(plugin, "orbit-notify");
      seen.push(name);
      if (name === "delivery/" + device + ".json") return JSON.stringify({ notices: [first], receipts: { [first.id]: "submitted" } });
      if (name === "data.json") return JSON.stringify({ notices: [second, first], receipts: { [first.id]: "failed", [second.id]: "read" } });
      return null;
    },
  };
  const { orbit, files, reports, run } = await load(t, personal);
  assert.deepEqual((await run()).added, []);
  assert.equal(reports.at(-1)?.private?.added.length, 2);
  assert.deepEqual(seen.sort(), ["data.json", "delivery/" + device + ".json"]);
  const a = orbit.me.get(messages, `message:${first.id}`)!, b = orbit.me.get(messages, `message:${second.id}`)!;
  assert.equal(a.said.text, first.summary);
  assert.equal(a.asWritten?.delivery, "submitted");
  assert.equal(a.asWritten?.read, false);
  assert.equal(b.asWritten?.read, true);
  assert.equal(orbit.me.may(createMessage).yes, true);
  assert.deepEqual((await run()).added, []);
  files.set(`Orbit/data/state/notify--${device}.json`, Buffer.from(JSON.stringify({
    schema: 1, device, namespace: "notify", entries: { ["r:" + first.id]: [1, Date.parse(at)] },
  })));
  await run();
  assert.equal(orbit.me.get(messages, `message:${first.id}`)?.asWritten?.read, true);
});
