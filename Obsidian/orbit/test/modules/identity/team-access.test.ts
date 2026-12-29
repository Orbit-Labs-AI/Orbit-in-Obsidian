import { strict as assert } from "node:assert";
import { test } from "node:test";
import { accessModule, recordRule } from "../../../src/contracts/access.ts";
import {
  createGroup, createMember, deleteGroup, groups, identityModule, identitySeed, join, known, memberFolders, people,
  takeFolder, thisDevice, updateFolders, updateMember,
} from "../../../src/contracts/identity.ts";
import { offer, Orbit, resolveConflict, undo, type Contract, type Given, type Module } from "../../../src/kernel/index.ts";
import { device } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const guarded = (of: Contract, ...rules: Given[]): Contract => ({
  ...of, needs: [...of.needs ?? [], accessModule], gives: [...of.gives ?? [], ...rules],
});

const mods: readonly Module[] = [
  { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
  {
    of: guarded(identityModule, recordRule(people, "owner", [known]), recordRule(memberFolders, "owner", [memberFolders, people, known])),
    load: () => import("../../../src/modules/identity/index.ts"),
  },
];

let seed = 1;
async function openPeer(disk: Disk, person: string, name: string) {
  const host = await device(projection()), rng = random(seed++);
  const orbit = await Orbit.open(
    {
      disk, local: new Disk(), clock: new Time(), device: { id: host.id }, hash: async s => hash(s),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[rng(36)]).join(""),
    },
    mods,
    {
      workspace: { kind: "team", name: "Harbour" },
      language: "en",
      person,
      services: [offer(thisDevice, host), offer(identitySeed, { name, form: "computer", called: "" })],
    },
  );
  await orbit.caughtUp();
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
