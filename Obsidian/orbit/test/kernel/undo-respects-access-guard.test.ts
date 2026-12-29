import { strict as assert } from "node:assert";
import { test } from "node:test";
import { collection, contract, resolveConflict, switchModule, text, undo, type Asked, type Collection } from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";
import { accept, add, deskModule, drive, erase, notes, rename, split, start, trash, words } from "./review/desk.ts";

for (const reverse of [false, true]) for (const state of ["idle", "off", "failed"] as const) {
  test(`${reverse ? "undoing a choice" : "choosing a version"} consults its ${state} record owner before writing`, { tags: ["ops.check-access"] }, async () => {
    const world = new World();
    let fail = false;
    const device = new Device(world, [{ of: deskModule.of, load: () => {
      if (fail) throw new Error("missing owner");
      return deskModule.load();
    } }]);
    const open = await device.open();
    const { out: { id } } = await world.finish(open.me.call(add, { title: "First" }));
    const choice = { of: notes.id, key: id, field: "title", take: "shown" };
    const first = open.me.get(notes, id)!.$.revision;
    const picked = reverse ? await world.finish(open.me.call(resolveConflict, choice, { expect: first })) : undefined;
    const expect = open.me.get(notes, id)!.$.revision;
    if (state === "off") await world.finish(open.me.call(switchModule, { module: "desk", on: false, for: "device" }, { press: open.press() }));
    await device.close();
    fail = state === "failed";
    const orbit = await device.open();
    const owner = orbit.part("desk");
    assert.equal(owner.state, state === "off" ? "off" : "idle");
    const settle = () => picked
      ? world.finish(orbit.me.call(undo, { act: picked.act! }, { expect, press: orbit.press() }))
      : world.finish(orbit.me.call(resolveConflict, choice, { expect }));
    if (state === "idle") {
      const done = await settle();
      assert.ok(done.act);
      assert.equal(owner.state, "running");
    } else {
      await assert.rejects(settle(), { code: state });
      await world.finish(orbit.store.load(notes));
      assert.equal(orbit.me.get(notes, id)?.$.revision, expect);
    }
    await device.close();
  });
}

test("before judging a change the guard can read a collection whose module has never run", { tags: ["ops.check-access"] }, async () => {
  const links = collection({ id: "links.records", feature: "links.link", key: { id: text(100) }, fields: { note: text(100) } });
  const source = contract({ id: "links", name: words("links"), collections: [links] });
  const access = contract({ id: "access", name: words("access"), guards: true });
  let checked = false, started = false;
  const { world, device, orbit } = await start([drive(source, () => { started = true; return {}; }), drive(access, context => ({
    guard: {
      reads: (of: Collection<any>) => of === notes ? [links] : [],
      sees: (_: unknown, of: Collection<any>, id: string) => of !== notes || !context.get(links, id),
      may: ({ changes, past }: Asked) => {
        if (past && changes?.length) context.get(notes, changes[0]!.id);
        if (changes?.length) checked = !context.get(links, changes[0]!.id);
        return { yes: true };
      },
    },
  }))]);
  assert.equal(orbit.store.has(links), false);
  const call = () => world.finish(device.orbit.me.call(add, { title: "one" }, { key: "saved" }));
  const { act, out: { id } } = await call();
  assert.equal(checked, true);
  await device.close();
  const cold = await device.open();
  assert.equal(cold.store.has(notes), false);
  assert.equal((await world.finish(cold.me.became(add, "saved"))).is, "done");
  assert.equal((await call()).act, act);
  await world.finish(cold.me.call(erase, { id }, { expect: cold.me.get(notes, id)!.$.revision }));
  await device.close();
  const next = await device.open();
  assert.deepEqual((await world.finish(next.me.call(trash, {}))).out, ["one"]);
  assert.equal(started, false);
});

test("a broken reads declaration refuses writes and saved answers without exposing the error", { tags: ["ops.check-access"] }, async () => {
  const access = contract({ id: "access", name: words("access"), guards: true });
  let reads: () => unknown = () => [];
  const { world, me, orbit } = await start([drive(access, () => ({
    guard: { reads: () => reads(), sees: () => true, may: () => ({ yes: true }) },
  }))]);
  const write = (key: string) => world.finish(me.call(add, { title: "one" }, { key }));
  await write("saved");
  const broken = new Error("private rule failure");
  for (reads of [() => { throw broken; }, () => [null], () => new Promise(() => {}), () => Promise.reject(broken)]) {
    for (const call of [() => write("new"), () => write("saved"), () => world.finish(me.became(add, "saved"))]) {
      await assert.rejects(call(), { code: "forbidden", message: "rights cannot be checked" });
    }
  }
  assert.ok(orbit.problems.some(p => p.where === access.id && p.error === broken));
  assert.equal([...me.all(notes)].length, 1);
});

test("a sight rule reading the same live and deleted record stops before the branches multiply", { tags: ["ops.check-access"] }, async () => {
  const access = contract({ id: "access", name: words("access"), guards: true });
  let calls = 0, recurse = false;
  const { me, make } = await start([drive(access, context => ({
    guard: {
      may: () => ({ yes: true }),
      sees: (_: unknown, of: Collection<any>, id: string) => {
        if (of !== notes || !recurse) return true;
        if (++calls > 32) return false;
        return !!context.get(notes, id) || !!context.deleted(notes, id);
      },
    },
  }))]);
  const id = await make();
  recurse = true;
  assert.equal(me.get(notes, id), undefined);
  assert.ok(calls < 32);
  recurse = false;
  assert.equal(me.get(notes, id)?.title, "first");
});

test("a saved answer is checked for visibility, not for permission to make the same change again", { tags: ["ops.check-access"] }, async () => {
  const access = contract({ id: "access", name: words("access"), guards: true });
  let changed = false, visible = true, past = 0;
  const { world, me } = await start([drive(access, () => ({
    guard: {
      sees: () => visible,
      may: (asked: Asked) => {
        if (asked.changes?.length) {
          if (asked.past) past++;
          else if (changed) return { yes: false, code: "not-allowed", says: words("already changed") };
        }
        return { yes: true };
      },
    },
  }))]);
  const call = () => world.finish(me.call(add, { title: "one" }, { key: "once" }));
  const first = await call();
  changed = true;
  assert.equal((await call()).act, first.act);
  assert.deepEqual(await world.finish(me.became(add, "once")), { is: "done", act: first.act, out: first.out });
  assert.equal(past, 2);
  visible = false;
  await assert.rejects(call(), { code: "not-allowed" });
  await assert.rejects(world.finish(me.became(add, "once")), { code: "not-allowed" });
});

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
