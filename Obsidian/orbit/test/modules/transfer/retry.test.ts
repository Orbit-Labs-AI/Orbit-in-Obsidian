import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { deleteDraft, drafts, editorModule, setDraft } from "../../../src/contracts/editor.ts";
import { oldDevice, oldVersion, retry, transferModule } from "../../../src/contracts/transfer.ts";
import { offer, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { readStore } from "./records/source.ts";

const transfer: Module = { of: transferModule, load: () => import("../../../src/modules/transfer/index.ts") };
const editor: Module = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
async function open(t: TestContext, name: string) {
  const world = new World(12);
  const device = new Device(world, [transfer, editor], "gh-linwei");
  const source = readStore(name) as { files: Map<string, Buffer>; localStorage: Record<string, unknown> };
  const team = name.startsWith("team"), base = device.setup();
  const local = {
    edition: team ? "team" as const : "personal" as const, login: team ? "linwei" : null, ids: [],
    entries: (prefix: string) => Object.fromEntries(Object.entries(source.localStorage).filter(([key]) => key.startsWith(prefix))),
    file: async () => null, list: async () => [],
  };
  device.setup = () => ({ ...base, workspace: { kind: team ? "team" : "solo", name: "Old" }, services: [
    ...base.services ?? [], offer(oldDevice, local), offer(oldVersion, {
      read: async path => source.files.get(path)?.toString() ?? null, devices: async () => [],
      records: async () => ({ store: local.edition, host: { paths: () => source.files.keys(), read: async path => source.files.get(path)?.toString(), device: local, roster: [] } }),
    }),
  ] });
  const orbit = await device.open();
  t.after(() => device.close());
  const run = () => world.finish(orbit.me.call(retry, {}, { press: orbit.press() }));
  return { orbit, run, world, device, storage: source.localStorage };
}

for (const name of ["team-dev23", "team-dev23-device-overlay", "personal-0.0.12", "personal-0.0.12-device-overlay"]) {
  test(name + ": only my old drafts come over once and a removed draft never reappears", { tags: ["transfer.plugin-takeover"] }, async t => {
    const { orbit, run, storage, world, device } = await open(t, name);
    storage["orbit-comments-drafts:mayabrooks"] = { version: 1, compose: { other: "someone else's words" } };
    const before = JSON.stringify(storage);
    const result = await run();
    const rows = [...orbit.me.all(drafts)];
    assert.ok(rows.length > 0);
    assert.equal(result.out.things[0]?.taken, rows.length);
    assert.ok(!rows.some(row => row.preview === "someone else's words"));
    assert.ok(!device.disk.names("log/").some(key => device.disk.peek(key)?.includes(rows[0]!.preview)));
    const key = rows[0]!.key;
    await world.finish(orbit.me.call(deleteDraft, { draft: key }, { expect: rows[0]!.$.revision }));
    assert.equal((await run()).out.things[0]?.taken, 0);
    assert.equal(orbit.me.get(drafts, key), undefined);
    assert.equal(JSON.stringify(storage), before);
  });
}

test("a press belongs to the person and neither a foreign actor nor the raw draft words enter a report", { tags: ["transfer.plugin-takeover"] }, async t => {
  const { orbit, world, run, storage } = await open(t, "team-dev23");
  const local = storage["orbit-comments-drafts:linwei"] as { replies: Record<string, unknown> };
  local.replies["comment:another"] = { account: "other", text: "foreign draft" };
  await assert.rejects(world.finish(orbit.me.call(retry, {})), { code: "person-only" });
  await assert.rejects(world.finish(orbit.as({ person: orbit.me.me, agent: { id: "helper" } }, "agent").call(retry, {})), { code: "person-only" });
  const { out } = await run();
  assert.ok(!JSON.stringify(out).includes("foreign draft"));
  assert.ok(![...orbit.me.all(drafts)].some(row => row.preview === "foreign draft"));
});

test("device retry preserves newer text and reports oversized drafts without copying them into the result", { tags: ["transfer.plugin-takeover"] }, async t => {
  const { orbit, run, storage, world } = await open(t, "personal-0.0.12");
  const row = (storage["orbit-comments-drafts"] as { compose: Record<string, string> }).compose;
  const target = Object.keys(row)[0]!;
  const parts = ["comment", "gh-linwei", "on", target];
  const key = JSON.stringify(parts);
  await world.finish(orbit.me.call(setDraft, { module: "comment", draft: key, parts, text: "new", preview: "new" }));
  row["oversized"] = "sensitive".repeat(30_000);
  const { out } = await run();
  assert.equal(orbit.me.get(drafts, key)?.preview, "new");
  assert.ok(out.things[0]!.left.length >= 2);
  assert.ok(!JSON.stringify(out).includes("sensitive"));
});
