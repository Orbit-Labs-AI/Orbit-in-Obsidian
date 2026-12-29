import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { guardModule, transferGuard, type Guard } from "../../../../src/contracts/guard.ts";
import { layoutHost, layoutModule, saveTabHandoff, tabHandoff } from "../../../../src/contracts/layout.ts";
import { collection, contract, implement, key, offer, operation, Orbit, shape, text, writes, type Module } from "../../../../src/kernel/index.ts";
import { snapshot } from "../../../../src/platform/desktop/git-backup/snapshot.ts";
import { Folder } from "../../../../src/platform/desktop/git-carrier/folder.ts";
import { blobId } from "../../../../src/platform/desktop/git/index.ts";
import guard from "../../../../src/modules/guard/index.ts";
import layout from "../../../../src/modules/layout/index.ts";
import { orbitFolder } from "../../../../src/shared/orbit-root.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { lab, openLocalGit } from "../git/lab.ts";

const sharedMarks = collection({
  id: "scrubguard.marks", feature: "scrubguard.mark",
  name: { zh: "标记", en: "Marks" },
  key: { id: key("mark") }, fields: { target: text(200) },
});
const writeMark = operation({
  id: "scrubguard.mark", feature: "scrubguard.mark", does: "write", agent: "may",
  name: { zh: "写入标记", en: "Write mark" }, what: { zh: "写入共享测试标记。", en: "Writes a shared test mark." },
  input: shape({ target: text(200) }), writes: [writes(sharedMarks, { create: true })],
  says: ({ target }) => target,
});
const markContract = contract({
  id: "scrubguardmark", name: { zh: "标记", en: "Mark" },
  collections: [sharedMarks], operations: { writeMark },
});
const modules: readonly Module[] = [
  { of: guardModule, load: async () => ({ default: guard }) },
  { of: layoutModule, load: async () => ({ default: layout }) },
  { of: markContract, load: async () => ({ default: implement(markContract, () => ({ operations: { writeMark: (tx, { target }) => { tx.create(sharedMarks, { target }); } } })) }) },
];
const first = "Notes/Salary review.md", deviceName = "Studio laptop";

test("the backup takes a scrubbed log for a scrub: the removal is not held as a loss", { tags: ["layout.account-tabs"] }, async t => {
  const world = new World(941), device = new Device(world, modules);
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
  t.after(async () => { clearInterval(driving); await world.finish(orbit.close()); });
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.part("scrubguardmark").start());
  await world.finish(orbit.still());
  let g: Guard | undefined;
  orbit.me.items(transferGuard, items => { g = items.find(item => item.module === "guard")?.code; });
  const mark = (target: string) => orbit.me.call(writeMark, { target }, { press: orbit.press() });
  const oldAct = (id: string) => {
    const key = `me--${id}`;
    return orbit.store.commit({
      by: { person: "me" }, via: "sync", op: saveTabHandoff.id,
      do: [{ in: tabHandoff.id, id: key, made: true, seen: [], set: {
        key, person: "me", device: id, deviceName, form: "computer", paths: [first], active: first, savedAt: new Date(0).toISOString(),
      } }],
    });
  };
  await world.finish(Promise.all([mark("Welcome.md"), oldAct("oldphone"), mark("Index.md")]));
  await world.finish(orbit.still());
  const pieces = () => new Map(device.disk.names("log/").map(name => [orbitFolder + name, device.disk.peek(name)!] as const));
  const before = pieces();
  await world.finish(device.disk.leave());
  const after = pieces();
  const gone = [...before.keys()].filter(path => !after.has(path));
  assert.deepEqual([gone.length, after.size - gone.length], [1, 1], JSON.stringify([...after.keys()]));

  const disk = await lab(t);
  const repo = await openLocalGit(disk.root);
  t.after(() => repo.dispose());
  const folder = new Folder(disk.root, repo.objectFormat, repo.folder, repo.common);
  const parent = await repo.build(null, [...before].map(([path, text]) => ({ path, bytes: Buffer.from(text) })), {
    author: { name: "Ann", email: "ann@example.invalid" }, at: 1_800_000_000_000, message: "before scrub",
  });
  assert.ok(parent);
  for (const [path, text] of after) await disk.write(path, text);
  const removed = new Map(gone.map(path => [path, blobId(repo.objectFormat, Buffer.from(before.get(path)!))]));
  const result = await snapshot({ repo, folder, guard: g! }, { parent, policy: parent, at: 1_800_000_001_000, removed }, t.signal);
  assert.deepEqual([...result.held], []);
  assert.deepEqual(result.pages.filter(page => page.bytes === null).map(page => page.path), gone);
  assert.deepEqual(result.pages.filter(page => page.bytes !== null).map(page => page.path), [...after.keys()].filter(path => !before.has(path)));
});
