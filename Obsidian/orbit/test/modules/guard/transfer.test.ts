import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { privateFolder, transferGuard, type Guard, type Moving } from "../../../src/contracts/guard.ts";
import { updateSettings, type Json } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { modules } from "../../../src/modules/index.ts";
import { DeviceFolder } from "../../kit/transfer/delivery.ts";
import { Device, World } from "../../kit/world/world.ts";

const signal = new AbortController().signal;
const file = (path: string, more: Partial<Moving> = {}): Moving =>
  ({ path, tracked: false, ignored: false, gone: false, ...more });

async function open(t: TestContext, kind: "solo" | "team" = "solo", world = new World()) {
  const device = new Device(world, modules.filter(m => m.of.id === "guard"));
  device.setup = () => ({ workspace: { kind, name: "Vault" } });
  const orbit = await device.open();
  t.after(() => device.close());
  let guard: Guard | undefined;
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await device.world.finish(orbit.still());
  ok(guard, "A carrier cannot start without the guard");
  const set = (values: Record<string, Json>, layer: "person" | "team" | "device" = "team") =>
    world.finish(orbit.me.call(updateSettings, { set: values, for: layer }));
  return { guard, device, orbit, set, world };
}

test("only shareable paths cross between devices; Git exclusions still apply to tracked files", { tags: ["guard.private-folder"] }, async t => {
  const { guard } = await open(t);
  const mac = new DeviceFolder(), mini = new DeviceFolder();
  const files = [
    file("Notes/Private/a.md"), file("私有/b.md"), file("x/y/私人/c.png"), file("Orbit/private/log/local.jsonl"),
    file("D/ignored.md", { ignored: true }), file("ignored.txt", { tracked: true, ignored: true }),
    file("old/PRIVATE/plan.md", { tracked: true }), file("NotPrivate/ok.md"), file("private.md"),
  ];
  for (const { path } of files) mac.write(path, new Uint8Array([1]));
  const held = await guard.going(files, signal);
  deepStrictEqual(files.map(({ path }) => held.get(path)), [
    "private", "private", "private", "private", "excluded", "shared-before", "shared-before", undefined, undefined,
  ]);
  mac.capture(mac.paths().filter(path => !held.has(path))).git(mini);
  deepStrictEqual(mini.paths(), ["NotPrivate/ok.md", "private.md"]);
  deepStrictEqual(await guard.coming(files, signal), held);
});

test("a team never sends an unclassified page, even if the page was previously tracked", { tags: ["guard.private-folder"] }, async t => {
  const { guard, set } = await open(t, "team");
  const files = [file("draft.md", { tracked: true }), file("Orbit/log/mac/piece.jsonl"), file("D/私有/x.md"), file("a", { ignored: null })];
  strictEqual((await guard.going(files, signal)).get("draft.md"), "unknown");
  await set({ [privateFolder.id]: "" }, "device");
  strictEqual((await guard.going(files, signal)).get("draft.md"), "unknown");
  await set({ [privateFolder.id]: "" });
  const held = await guard.going(files, signal);
  deepStrictEqual([...held], [["D/私有/x.md", "private"], ["a", "unknown"]]);
});

test("two devices choose different private folders; a local override cannot expose either one", { tags: ["guard.private-folder"] }, async t => {
  const world = new World(), hub = new Hub(world);
  const mac = await open(t, "team", world), mini = await open(t, "team", world);
  const read = privateFolder.replaces![0]!.read!;
  strictEqual(read({ schema: 1, privateFolder: "Secret/" }), "Secret");
  strictEqual(read({ schema: 2 }), undefined);
  strictEqual(read({ schema: 1, privateFolder: "../x" }), undefined);
  await mac.set({ [privateFolder.id]: "Secret" });
  await mini.set({ [privateFolder.id]: "Other" });
  for (const { device, orbit } of [mac, mini, mac]) {
    await world.finish(hub.meet(device, "git"));
    await world.finish(orbit.still());
  }
  await mac.set({ [privateFolder.id]: "Mine" }, "device");
  const files = ["secret", "Other", "mine", "Shared"].map(name => file("Notes/" + name + "/a.md"));
  const held = await mac.guard.going(files, signal);
  deepStrictEqual([...held.values()], ["private", "private", "private"]);
  strictEqual(held.has("Notes/Shared/a.md"), false);
});
