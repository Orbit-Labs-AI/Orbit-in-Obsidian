import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  createGroup, createMember, deleteGroup, devices, groups, identitySeed, join, memberFolders, people,
  takeFolder, thisDevice, update, updateFolders, updateMember,
} from "../../../src/contracts/identity.ts";
import { filesChanged, offer, Orbit, resolveConflict, undo } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createSignalBridge } from "../../../src/platform/services/index.ts";
import { device } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const mods = modules.filter(({ of }) => of.id === "identity" || of.id === "access");

let seed = 1;
async function openPeer(disk: Disk, person: string, name: string, bridge?: ReturnType<typeof createSignalBridge>) {
  const host = await device(projection()), rng = random(seed++);
  const orbit = await Orbit.open(
    {
      disk, local: new Disk(), clock: new Time(), device: { id: host.id }, hash: async s => hash(s),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[rng(36)]).join(""),
    },
    bridge ? [...mods, bridge.module] : mods,
    {
      workspace: { kind: "team", name: "Harbour" },
      language: "en",
      person,
      services: [offer(thisDevice, host), offer(identitySeed, { name, form: "computer", called: "" })],
    },
  );
  await orbit.caughtUp();
  if (bridge) await orbit.part(bridge.module.of.id).start();
  await orbit.part("identity").start();
  await orbit.still();
  return orbit;
}

test("undo and conflict resolution on identity.people enforce writer authority on joined entries", { tags: ["identity.members"] }, async t => {
  const disk = new Disk();
  const alice = await openPeer(disk, "gh-alice", "Mac");
  const bob = await openPeer(disk, "gh-bob", "Book");
  t.after(async () => { await alice.close(); await bob.close(); });

  await alice.me.call(createMember, { members: [{ name: "Bob", username: "bob" }] });
  await alice.still();
  await bob.caughtUp();

  const joined = await bob.me.call(join, { name: "Bob", as: "gh-bob" }, { press: bob.press() });
  const bobRenamed = await bob.me.call(join, { name: "Robert" }, { press: bob.press() });
  const bobLeft = await bob.me.call(updateMember, { person: "gh-bob", left: true });
  await bob.still();
  await alice.caughtUp();

  await assert.rejects(async () => { await alice.me.call(undo, { act: bobRenamed.act! }, { press: alice.press() }); }, { code: "his-own" });
  await assert.rejects(async () => { await alice.me.call(undo, { act: bobLeft.act! }); }, { code: "maintainer" });
  await assert.rejects(async () => { await alice.me.call(undo, { act: joined.act! }, { press: alice.press() }); }, { code: "his-own" });

  const bobRow = alice.me.get(people, "gh-bob");
  assert.equal(bobRow?.name, "Robert");
  assert.ok(bobRow?.left);

  await bob.me.call(undo, { act: bobLeft.act! });
  assert.equal(bob.me.get(people, "gh-bob")?.left, null);
  await bob.me.call(undo, { act: bobRenamed.act! }, { press: bob.press() });
  assert.equal(bob.me.get(people, "gh-bob")?.name, "Bob");

  const placeholder = await alice.me.call(createMember, { members: [{ name: "Cara", username: "cara" }] });
  await alice.me.call(undo, { act: placeholder.act! });
  assert.equal(alice.me.get(people, "gh-cara"), undefined);
});

test("conflict resolution cannot overwrite a joined member's name by another person", { tags: ["identity.members"] }, async t => {
  const shared = new Disk();
  const alice = await openPeer(shared, "gh-alice", "Mac");
  const bob = await openPeer(shared, "gh-bob", "Book");
  t.after(async () => { await alice.close(); await bob.close(); });

  await alice.me.call(createMember, { members: [{ name: "Bob", username: "bob" }] });
  await alice.still();
  await bob.caughtUp();

  const aliceRename = await alice.me.call(updateMember, { person: "gh-bob", name: "Bobby" });
  await bob.me.call(join, { name: "Robert", as: "gh-bob" }, { press: bob.press() });
  await alice.still();
  await bob.still();
  await alice.caughtUp();

  const rev = alice.me.get(people, "gh-bob")!.$.revision;
  await assert.rejects(
    async () => { await alice.me.call(resolveConflict, { of: people.id, key: "gh-bob", field: "name", take: aliceRename.act! }, { expect: rev }); },
    { code: "his-own" },
  );
});

test("a peer follows observed moves of a joined member’s folder but cannot assign one directly", { tags: ["identity.member-folders"] }, async t => {
  const disk = new Disk(), bridge = createSignalBridge();
  const alice = await openPeer(disk, "gh-alice", "Mac");
  const bob = await openPeer(disk, "gh-bob", "Book", bridge);
  t.after(async () => { await alice.close(); await bob.close(); });
  await alice.me.call(join, { name: "Alice" }, { press: alice.press() });
  await alice.me.call(takeFolder, { which: "own", path: "Area/Alice" }, { press: alice.press() });
  await alice.still();
  await bob.caughtUp();
  const assign = () => bob.me.call(updateFolders, { folders: [{ person: "gh-alice", own: "New/Alice" }] });
  await assert.rejects(async () => await assign(), { code: "theirs" });
  assert.equal(bob.me.get(memberFolders, "gh-alice")?.own, "Area/Alice");
  bridge.emit(filesChanged, { files: [], moved: [{ from: "Area", to: "Moved", folder: true, origin: { is: "typed" } }] });
  await bob.still();
  await alice.caughtUp();
  assert.equal(alice.me.get(memberFolders, "gh-alice")?.own, "Moved/Alice");
  await assert.rejects(async () => await assign(), { code: "theirs" });
});

for (const action of ["undo", "resolve"]) test(`a peer cannot ${action} another device’s signed publication`, { tags: ["identity.devices"] }, async t => {
  const disk = new Disk();
  const alice = await openPeer(disk, "gh-alice", "Mac");
  const bob = await openPeer(disk, "gh-bob", "Book");
  t.after(async () => { await alice.close(); await bob.close(); });
  const mac = [...alice.me.all(devices)].find(row => JSON.parse(row.line).name === "Mac")!;
  await alice.me.call(update, { device: "Desk" }, { press: alice.press() });
  await alice.still();
  await bob.caughtUp();
  const desk = bob.me.get(devices, mac.key)!;
  assert.equal(JSON.parse(desk.line).name, "Desk");
  await assert.rejects(async () => {
    if (action === "undo") await bob.me.call(undo, { act: desk.$.last.act });
    else await bob.me.call(resolveConflict, { of: devices.id, key: mac.key, field: "line", take: "shown" }, { expect: desk.$.revision });
  }, { code: "other-device" });
  assert.equal(bob.me.get(devices, mac.key)?.$.revision, desk.$.revision);
});

test("undo on identity.folders blocks another member's overwrite and blocks restoring an overlapping folder", { tags: ["identity.member-folders"] }, async t => {
  const disk = new Disk();
  const alice = await openPeer(disk, "gh-alice", "Mac");
  const bob = await openPeer(disk, "gh-bob", "Book");
  t.after(async () => { await alice.close(); await bob.close(); });

  await alice.me.call(join, { name: "Alice" }, { press: alice.press() });
  await bob.me.call(join, { name: "Bob" }, { press: bob.press() });
  await alice.still();
  await bob.caughtUp();

  const took = await alice.me.call(takeFolder, { which: "own", path: "Area/Alice" }, { press: alice.press() });
  await alice.still();
  await bob.caughtUp();

  await assert.rejects(async () => { await bob.me.call(undo, { act: took.act! }); }, { code: "theirs" });
  assert.equal(alice.me.get(memberFolders, "gh-alice")?.own, "Area/Alice");

  const moved = await alice.me.call(updateFolders, { folders: [{ person: "gh-alice", own: "Moved/Alice" }] });
  await alice.still();
  await bob.caughtUp();

  await bob.me.call(takeFolder, { which: "own", path: "Area" }, { press: bob.press() });
  await bob.still();
  await alice.caughtUp();

  await assert.rejects(async () => { await alice.me.call(undo, { act: moved.act! }); }, { code: "theirs" });
  assert.equal(alice.me.get(memberFolders, "gh-alice")?.own, "Moved/Alice");
});

test("groups stay editable and undoable by any team member", { tags: ["identity.groups"] }, async t => {
  const disk = new Disk();
  const alice = await openPeer(disk, "gh-alice", "Mac");
  const bob = await openPeer(disk, "gh-bob", "Book");
  t.after(async () => { await alice.close(); await bob.close(); });

  const made = await alice.me.call(createGroup, { name: "Editors", members: ["gh-alice"] });
  await alice.still();
  await bob.caughtUp();

  const rev = bob.me.get(groups, made.out.group)!.$.revision;
  const del = await bob.me.call(deleteGroup, { group: made.out.group }, { expect: rev });
  assert.equal(bob.me.get(groups, made.out.group), undefined);
  await bob.me.call(undo, { act: del.act! });
  assert.equal(bob.me.get(groups, made.out.group)?.name, "Editors");
});
