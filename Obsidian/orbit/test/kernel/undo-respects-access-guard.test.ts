import { strict as assert } from "node:assert";
import { test } from "node:test";
import { agentModule } from "../../src/contracts/agent.ts";
import runAgent from "../../src/modules/agent/index.ts";
import { agentEntry, collection, contract, operation, resolveConflict, shape, switchModule, text, undo, type AgentEntry, type Asked, type Collection } from "../../src/kernel/index.ts";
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

for (const sight of [false, true]) test(`a cold ${sight ? "visibility" : "write-only"} dependency opens at first use without starting its owner`, { tags: ["ops.check-access"] }, async () => {
  const links = collection({ id: "links.records", feature: "links.link", key: { id: text(100) }, fields: { note: text(100) } });
  const source = contract({ id: "links", name: words("links"), collections: [links] });
  const access = contract({ id: "desk-guard", name: words("desk guard"), guards: true });
  let checked = false, started = false;
  const { world, device, orbit } = await start([drive(source, () => { started = true; return {}; }), drive(access, context => ({
    guard: {
      reads: (of: Collection<any>, looking?: true) => of === notes && (!looking || sight) ? [links] : [],
      sees: (_: unknown, of: Collection<any>, id: string) => !sight || of !== notes || !context.get(links, id),
      may: ({ changes, past }: Asked) => {
        if (past && changes?.length) context.get(notes, changes[0]!.id);
        if (changes?.length) checked = !context.get(links, changes[0]!.id);
        return { yes: true };
      },
    },
  }))]);
  assert.equal(orbit.store.has(links), sight);
  assert.equal(started, false);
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
  const access = contract({ id: "desk-guard", name: words("desk guard"), guards: true });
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

test("a cold visibility dependency rechecks an open list even when the listed record has not changed", { tags: ["ops.check-access"] }, async t => {
  const blocked = collection({ id: "links.blocked", feature: "links.link", key: { id: text(100) }, fields: { why: text(80) } });
  const source = contract({ id: "links", collections: [blocked] });
  const access = contract({ id: "desk-guard", guards: true });
  const { world, device, make } = await start([
    drive(source, () => ({})),
    drive(access, context => ({ guard: {
      may: () => ({ yes: true }),
      reads: (of: Collection<any>) => of === notes ? [blocked] : [],
      sees: (_: unknown, of: Collection<any>, id: string) => of !== notes || !context.get(blocked, id),
    } })),
  ]);
  const id = await make();
  await device.close();
  const again = await device.open();
  t.after(() => device.close());
  const counts: number[] = [];
  again.me.live(notes, {}, rows => { counts.push(rows.length); });
  await world.finish(again.still());
  assert.equal(counts.at(-1), 1);
  assert.equal(again.part("links").state, "idle");
  await world.finish(again.store.commit({ by: again.me.by, via: "test", op: "links.hide", do: [{
    in: blocked.id, id, made: true, set: { why: "Not shared" }, seen: [],
  }] }, again.me.signal));
  await world.finish(again.still());
  assert.equal(again.me.get(notes, id), undefined);
  assert.equal(counts.at(-1), 0);
});

test("a guard sees the record it is judging once; the second guard can still refuse it", { tags: ["ops.check-access"] }, async t => {
  const access = contract({ id: "desk-guard", name: words("desk guard"), guards: true });
  const second = contract({ id: "second", name: words("second"), guards: true });
  let checking = false, firstCalls = 0, secondCalls = 0, permit = true;
  let outside!: (id: string) => string | undefined;
  const { me, device, make } = await start([drive(access, context => {
    outside = id => context.get(notes, id)?.title;
    return { guard: {
      may: () => ({ yes: true }),
      sees: (_: unknown, of: Collection<any>, id: string) => {
        if (of !== notes || !checking) return true;
        firstCalls++;
        return !!context.get(notes, id) || !!context.deleted(notes, id);
      },
    } };
  }), drive(second, context => ({ guard: {
    may: () => ({ yes: true }),
    sees: (_: unknown, of: Collection<any>, id: string) => {
      if (of !== notes || !checking) return true;
      secondCalls++;
      return permit && context.get(notes, id)?.title === "first";
    },
  } }))]);
  t.after(() => device.close());
  const id = await make();
  checking = true;
  assert.equal(me.get(notes, id)?.title, "first");
  assert.deepEqual([firstCalls, secondCalls], [1, 1]);
  permit = false;
  assert.equal(me.get(notes, id)?.title, undefined);
  assert.equal(outside(id), undefined);
});

test("a private sibling used only by a guard neither taints an agent run nor discloses a failing rule", { tags: ["ops.check-access"] }, async t => {
  const inspect = operation({ id: "desk-guard.inspect", feature: "ops.check-access", name: words("inspect"), what: words("inspect"),
    does: "read", agent: "may", input: shape({ id: text(200) }), output: text(100) });
  const access = contract({ id: "desk-guard", name: words("desk guard"), guards: true, reads: [notes], operations: { inspect } });
  const hidden = "desk-hidden", secret = "Hidden signer";
  let entry!: AgentEntry, checking = false, broken = false;
  const { orbit, world, me, make, device } = await start([
    { of: agentModule, load: async () => ({ default: (context, caller) => {
      entry = context.use(agentEntry);
      return runAgent(context, caller);
    } }) },
    drive(access, context => ({
      guard: {
        may: () => ({ yes: true }),
        sees(_: unknown, of: Collection<any>, id: string) {
          if (!checking || of !== notes) return true;
          if (id === hidden) return false;
          const sibling = context.get(notes, hidden);
          if (broken) throw new Error(sibling?.title);
          return sibling?.title === secret;
        },
      },
      operations: { inspect: ({ id }: { id: string }) => context.get(notes, id)?.title ?? "missing" },
    })),
  ]);
  const signal = new AbortController();
  t.after(async () => { signal.abort(); await device.close(); });
  await world.finish(orbit.part(agentModule.id).start());
  const id = await make();
  await world.finish(orbit.store.commit({ by: me.by, via: "test", op: "desk.add", do: [{
    in: notes.id, id: hidden, made: true, set: { title: secret, status: "open" }, seen: [],
  }] }, me.signal, undefined, true));
  checking = true;
  for (const own of [true, false]) {
    broken = false;
    const run = entry.open({ from: me, agent: { id: "reader" }, signal: signal.signal, bounds: () => ({ yes: true }),
      ...own && { answer: { at: "own-chat" as const } } });
    assert.equal((await world.finish(run.call(inspect, { id }))).out, "first");
    assert.equal(entry.drew(run), false);
    broken = true;
    assert.equal((await world.finish(run.call(inspect, { id }))).out, "missing");
    assert.equal(entry.drew(run), false);
    assert.equal(me.get(notes, hidden)?.title, undefined);
    assert.ok(orbit.problems.every(problem => !String(problem.error).includes(secret)));
  }
});

test("a saved answer is checked for visibility, not for permission to make the same change again", { tags: ["ops.check-access"] }, async () => {
  const access = contract({ id: "desk-guard", name: words("desk guard"), guards: true });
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
  const access = contract({ id: "desk-guard", name: words("desk guard"), guards: true });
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
