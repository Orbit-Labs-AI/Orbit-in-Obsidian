import { strict as assert } from "node:assert";
import { test } from "node:test";
import { contract, undo, type Asked } from "../../src/kernel/index.ts";
import { accept, add, drive, erase, notes, rename, split, start, words } from "./review/desk.ts";

function maintainerOnlyGuard() {
  const access = contract({ id: "access", name: words("access"), guards: true });
  return drive(access, () => ({
    guard: {
      sees: () => true,
      may: ({ by, operation }: Asked) => {
        if (by.person !== "ada" && (operation === erase || operation === accept)) {
          return { yes: false, code: "not-allowed", says: words("maintainers only") };
        }
        return { yes: true };
      },
    },
  }));
}

test("undo leaves a split step intact when the parent can no longer take it back", async () => {
  const { world, me, make } = await start();
  const parent = await make("step");
  const { act, out: { id } } = await world.finish(me.call(split, { id: parent }));
  await world.finish(me.call(rename, { id: parent, title: "new work" }));
  const { out } = await world.finish(me.call(undo, { act: act! }));
  assert.equal(out.undone, 0);
  assert.deepEqual([...out.kept].sort(), [`${notes.id}/${id}/$gone`, `${notes.id}/${parent}/title`].sort());
  assert.equal(me.get(notes, parent)?.title, "new work");
  assert.equal(me.get(notes, id)?.title, "step");
});

test("undo refuses the whole split reversal when deletion is forbidden", async () => {
  const { world, orbit, me, make } = await start([maintainerOnlyGuard()]);
  const parent = await make("step");
  const { act, out: { id } } = await world.finish(me.call(split, { id: parent }));
  const bob = orbit.as({ person: "bob" }, "window");
  await assert.rejects(world.finish(bob.call(undo, { act: act! }, { press: orbit.press() })), { code: "not-allowed" });
  assert.equal(me.get(notes, parent)?.title, "split");
  assert.equal(me.get(notes, id)?.title, "step");
  const { out } = await world.finish(me.call(undo, { act: act! }));
  assert.equal(out.undone, 2);
  assert.equal(me.get(notes, parent)?.title, "step");
  assert.equal(me.fate(notes, id), "deleted");
});

test("undo cannot delete a record when the access guard forbids deletion for the caller", async () => {
  const { world, orbit, me } = await start([maintainerOnlyGuard()], "ada");
  const created = await world.finish(me.call(add, { title: "Maintainer task" }));
  const bob = orbit.as({ person: "bob" }, "window");
  await assert.rejects(
    world.finish(bob.call(erase, { id: created.out.id }, { expect: me.get(notes, created.out.id)!.$.revision })),
    { code: "not-allowed" },
  );
  await assert.rejects(
    world.finish(bob.call(undo, { act: created.act! }, { press: orbit.press() })),
    { code: "not-allowed" },
  );
  assert.equal(me.fate(notes, created.out.id), "here");
});

test("undo cannot restore an acceptance when the access guard forbids accepting for the caller", async () => {
  const { world, orbit, me, make } = await start([maintainerOnlyGuard()], "ada");
  const id = await make("Release sign-off");
  const accepted = await world.finish(me.call(accept, { id }, { press: orbit.press() }));
  const withdrawn = await world.finish(me.call(undo, { act: accepted.act! }, { press: orbit.press() }));
  assert.equal(me.get(notes, id)?.status, "open");
  const bob = orbit.as({ person: "bob" }, "window");
  await assert.rejects(
    world.finish(bob.call(accept, { id }, { press: orbit.press() })),
    { code: "not-allowed" },
  );
  await assert.rejects(
    world.finish(bob.call(undo, { act: withdrawn.act! }, { press: orbit.press() })),
    { code: "not-allowed" },
  );
  assert.equal(me.get(notes, id)?.status, "open");
});
