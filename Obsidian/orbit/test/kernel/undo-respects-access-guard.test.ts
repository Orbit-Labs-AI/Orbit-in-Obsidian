import { strict as assert } from "node:assert";
import { test } from "node:test";
import { contract, undo, type Asked } from "../../src/kernel/index.ts";
import { accept, add, drive, erase, notes, start, words } from "./review/desk.ts";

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
