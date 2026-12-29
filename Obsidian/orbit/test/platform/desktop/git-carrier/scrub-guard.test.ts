import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { guardModule, transferGuard, type Guard } from "../../../../src/contracts/guard.ts";
import { layoutHost, layoutModule, saveTabHandoff, setStartupViews, startupConfig, tabHandoff } from "../../../../src/contracts/layout.ts";
import { offer, Orbit, type Module } from "../../../../src/kernel/index.ts";
import guard from "../../../../src/modules/guard/index.ts";
import layout from "../../../../src/modules/layout/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { shared } from "./two.ts";

const modules: readonly Module[] = [
  { of: guardModule, load: async () => ({ default: guard }) },
  { of: layoutModule, load: async () => ({ default: layout }) },
];
const first = "Notes/Salary review.md", deviceName = "Studio laptop";
const tabDetails = /Salary review|Studio laptop|layout\.(?:save-tab-handoff|tab-handoff)/;
const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);

async function desk(t: TestContext) {
  const world = new World(940), device = new Device(world, modules);
  const driving = setInterval(() => { world.run(world.now + 1).catch(() => {}); }, 5);
  const orbit = await world.finish(Orbit.open({
    ...device.host(),
    carrier: { kind: "git", most: 5_000_000, nudge() {}, carries: () => ({ yes: true }), arrived: () => "yes" },
    privacy: { tell() {} },
  }, modules, {
    workspace: { kind: "solo", name: "Desk" }, person: "me", environment: { device: "computer", carrier: "git" },
    services: [offer(layoutHost, {
      desktop: true, deviceName, statusBarCapacity: () => 0, renderStatusBar() {}, clearStatusBar() {},
      hasStoredWorkspace: async () => true,
      getOpenMarkdownTabs: () => ({ paths: [], active: null }),
      openMarkdownTabs: async () => ({ opened: 0, skippedMissing: 0 }),
    })],
  }));
  const close = async () => { clearInterval(driving); await world.finish(orbit.close()); };
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.still());
  let guard: Guard | undefined;
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  const mark = (target: string) => orbit.me.call(setStartupViews, {
    scope: "person", entries: [{ kind: "note", target, place: "tab" }],
  }, { press: orbit.press() });
  const oldAct = (id: string) => {
    const key = `me--${id}`;
    return orbit.store.commit({
      by: { person: "me" }, via: "sync", op: saveTabHandoff.id,
      do: [{ in: tabHandoff.id, id: key, made: true, seen: [], set: {
        key, person: "me", device: id, deviceName, form: "computer", paths: [first], active: first, savedAt: new Date(0).toISOString(),
      } }],
    });
  };
  const pieces = () => new Map(device.disk.names("log/").map(name => [name, device.disk.peek(name)!] as const));
  const copy = async (side: { write(path: string, text: string): Promise<void> }, from: Map<string, string>) => {
    for (const [name, text] of from) await side.write("Orbit-Ob/" + name, text);
  };
  return { world, device, orbit, guard: guard!, mark, oldAct, pieces, copy, close };
}

test("the file that replaces a scrubbed log covers the removal in the real exchange", { tags: ["layout.account-tabs"] }, async t => {
  const { world, device, orbit, mark, oldAct, pieces, guard, copy, close } = await desk(t);
  await world.finish(Promise.all([mark("Welcome.md"), oldAct("oldphone"), mark("Index.md")]));
  await world.finish(orbit.still());
  const before = pieces();
  const s = await shared(t, { "Plan.md": "one\n", ...Object.fromEntries([...before].map(([name, text]) => ["Orbit-Ob/" + name, text])) });
  const side = await s.add("Ann", { guard });
  t.after(close);
  await side.now();
  await world.finish(device.disk.leave());
  const after = pieces();
  const removed = [...before.keys()].filter(name => !after.has(name));
  const added = [...after.keys()].filter(name => !before.has(name));
  assert.deepEqual([removed.length, added.length], [1, 1], JSON.stringify([...after.keys()]));
  const [oldName] = removed, [newName] = added;
  await copy(side, after);
  await side.remove("Orbit-Ob/" + oldName);
  const state = await side.now();
  const tree = await s.at(s.server, "ls-tree", "-r", "--name-only", "main");
  assert.equal(await s.there("Orbit-Ob/" + oldName), null, JSON.stringify({ state, tree, held: [...side.carrier.held()] }));
  const scrubbed = await s.there("Orbit-Ob/" + newName);
  assert.ok(scrubbed, JSON.stringify({ state, tree }));
  assert.doesNotMatch(scrubbed, tabDetails);
  assert.match(scrubbed, /Welcome\.md/);
});

test("a colleague's signed file with tabs is left out of the real batch while my own file goes", { tags: ["layout.account-tabs"] }, async t => {
  const { world, device, orbit, mark, pieces, guard, copy, close } = await desk(t);
  await world.finish(mark("Fresh.md"));
  await world.finish(orbit.still());
  const [mineName] = [...pieces().keys()];
  const at = new Date(0).toISOString(), by = { person: "bob" }, base = { v: 1, at, by, device: "otherdev01", via: "sync" };
  const lines = [
    { ...base, act: "otherwriter.1", n: 1, op: saveTabHandoff.id, do: [{ in: tabHandoff.id, id: "bob--oldphone", made: true, seen: [], set: {
      key: "bob--oldphone", person: "bob", device: "oldphone", deviceName, form: "computer", paths: [first], active: first, savedAt: at } }] },
    { ...base, act: "otherwriter.2", n: 2, op: setStartupViews.id, do: [{ in: startupConfig.id, id: "person:bob", made: true, seen: [], set: {
      entries: [{ kind: "note", target: "Plan.md", place: "tab" }] } }] },
  ].map(act => JSON.stringify(act) + "\n").join("");
  const text = lines + JSON.stringify({ seal: "k9", of: 2, sum: short(lines), sig: "other" }) + "\n";
  const theirs = "log/otherdev01/otherwriter-1-2." + short(text) + ".jsonl";
  device.disk.put(theirs, text);
  await world.finish(device.disk.leave());
  assert.equal(device.disk.peek(theirs), text, "the group of the other key keeps its bytes");
  const s = await shared(t);
  const side = await s.add("Ann", { guard });
  t.after(close);
  await side.now();
  await copy(side, pieces());
  const state = await side.now();
  const tree = await s.at(s.server, "ls-tree", "-r", "--name-only", "main");
  assert.equal(await s.there("Orbit-Ob/" + theirs), null, JSON.stringify({ state, tree, held: [...side.carrier.held()] }));
  const sent = await s.there("Orbit-Ob/" + mineName);
  assert.ok(sent, JSON.stringify({ state, tree }));
  assert.match(sent, /Fresh\.md/);
  assert.equal(new Map(side.carrier.held()).get("Orbit-Ob/" + theirs), "old-tabs");
});
