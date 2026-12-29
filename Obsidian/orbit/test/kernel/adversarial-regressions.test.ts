import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collection, contract, event, flag, implement, key, operation, Orbit,
  Refusal, resolveConflict, shape, signal, text, undo, view, writes, type Context, type Key, type Module, type Stay,
} from "../../src/kernel/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const label = { en: "Check", zh: "检查" };

async function syncBoth(world: World, hub: Hub, a: Device, b: Device): Promise<void> {
  await world.finish(hub.meet(a, "git"));
  await world.finish(hub.meet(b, "git"));
  await world.finish(hub.meet(a, "git"));
  await world.finish(a.orbit.still());
  await world.finish(b.orbit.still());
}

test("an agent cannot use resolveConflict to overwrite a person-only approval with a competing value", async () => {
  const world = new World(), hub = new Hub(world);
  const reviews = collection({ id: "rev1.items", feature: "rev1.ask", key: { id: key("rev1") }, fields: { status: text(40) } });
  const createRev = operation({ id: "rev1.create", feature: "rev1.ask", does: "write", agent: "may", name: label, what: label, input: shape({}), output: shape({ id: key("rev1") }), writes: [writes(reviews, { create: true })], says: () => "create" });
  const approveRev = operation({ id: "rev1.approve", feature: "rev1.approve", does: "write", agent: "never", name: label, what: label, input: shape({ id: key("rev1") }), writes: [writes(reviews, { only: { status: ["approved"] } })], says: () => "approve" });
  const overdueRev = operation({ id: "rev1.overdue", feature: "rev1.ask", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("rev1") }), writes: [writes(reviews, { only: { status: ["overdue"] } })], says: () => "overdue" });
  const of = contract({ id: "rev1", name: label, what: label, collections: [reviews], operations: { createRev, approveRev, overdueRev } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          createRev(tx) { return { id: tx.create(reviews, { status: "pending" }) }; },
          approveRev(tx, { id }) { tx.change(reviews, id, { status: "approved" }); },
          overdueRev(tx, { id }) { tx.change(reviews, id, { status: "overdue" }); },
        },
      })),
    }),
  };
  const a = new Device(world, [mod], "ann"), b = new Device(world, [mod], "bob");
  const oa = await a.open(), ob = await b.open();
  const { out: { id } } = await world.finish(oa.me.call(createRev, {}));
  await syncBoth(world, hub, a, b);
  await world.finish(oa.me.call(approveRev, { id }, { press: oa.press() }));
  const bobAgent = ob.as({ person: "bob", agent: { id: "bot" } }, "agent");
  await world.finish(ob.part("rev1").start());
  await world.finish(bobAgent.call(overdueRev, { id }, { expect: ob.me.get(reviews, id)!.$.revision }));
  await syncBoth(world, hub, a, b);
  const row = oa.me.get(reviews, id)!;
  const overdueHead = oa.store.table(reviews).heads(id, "status").find(h => h.value === "overdue")!;
  const annAgent = oa.as({ person: "ann", agent: { id: "bot" } }, "agent");
  await assert.rejects(
    world.finish(annAgent.call(resolveConflict, { of: reviews.id, key: id, field: "status", take: overdueHead.stamp.act }, { expect: row.$.revision })),
    (error: unknown) => error instanceof Refusal && ["person-only", "ask-first"].includes(error.code),
  );
  await world.finish(oa.close());
  await world.finish(ob.close());
});

test("an agent cannot undo a person's conflict resolution of a person-only approval", async () => {
  const world = new World(), hub = new Hub(world);
  const reviews = collection({ id: "rev2.items", feature: "rev2.ask", key: { id: key("rev2") }, fields: { title: text(100), status: text(40) } });
  const createRev = operation({ id: "rev2.create", feature: "rev2.ask", does: "write", agent: "may", name: label, what: label, input: shape({}), output: shape({ id: key("rev2") }), writes: [writes(reviews, { create: true })], says: () => "create" });
  const renameRev = operation({ id: "rev2.rename", feature: "rev2.ask", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("rev2"), title: text(100) }), writes: [writes(reviews, { fields: ["title"] })], says: () => "rename" });
  const approveRev = operation({ id: "rev2.approve", feature: "rev2.approve", does: "write", agent: "never", name: label, what: label, input: shape({ id: key("rev2") }), writes: [writes(reviews, { only: { status: ["approved"] } })], says: () => "approve" });
  const overdueRev = operation({ id: "rev2.overdue", feature: "rev2.ask", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("rev2") }), writes: [writes(reviews, { only: { status: ["overdue"] } })], says: () => "overdue" });
  const of = contract({ id: "rev2", name: label, what: label, collections: [reviews], operations: { createRev, renameRev, approveRev, overdueRev } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          createRev(tx) { return { id: tx.create(reviews, { title: "v1", status: "pending" }) }; },
          renameRev(tx, { id, title }) { tx.change(reviews, id, { title }); },
          approveRev(tx, { id }) { tx.change(reviews, id, { status: "approved" }); },
          overdueRev(tx, { id }) { tx.change(reviews, id, { status: "overdue" }); },
        },
      })),
    }),
  };
  const a = new Device(world, [mod], "ann"), b = new Device(world, [mod], "bob");
  const oa = await a.open(), ob = await b.open();
  const { out: { id } } = await world.finish(oa.me.call(createRev, {}));
  await syncBoth(world, hub, a, b);
  await world.finish(oa.me.call(approveRev, { id }, { press: oa.press() }));
  await world.finish(ob.me.call(renameRev, { id, title: "v2" }));
  await world.finish(ob.me.call(renameRev, { id, title: "v3" }));
  await world.finish(ob.me.call(overdueRev, { id }));
  await syncBoth(world, hub, a, b);
  const row = oa.me.get(reviews, id)!;
  const approvedHead = oa.store.table(reviews).heads(id, "status").find(h => h.value === "approved")!;
  const resolved = await world.finish(oa.me.call(resolveConflict, { of: reviews.id, key: id, field: "status", take: approvedHead.stamp.act }, { expect: row.$.revision, press: oa.press() }));
  const annAgent = oa.as({ person: "ann", agent: { id: "bot" } }, "agent");
  await assert.rejects(
    world.finish(annAgent.call(undo, { act: resolved.act! })),
    (error: unknown) => error instanceof Refusal && ["person-only", "person", "ask-first"].includes(error.code),
  );
  assert.equal(oa.me.get(reviews, id)?.status, "approved");
  await world.finish(oa.close());
  await world.finish(ob.close());
});

test("an arriving withdrawal is shown with the agent that made it", async () => {
  const world = new World();
  const docs = collection({ id: "adm.docs", feature: "adm.edit", key: { id: key("adm") }, fields: { title: text(100), approved: flag() } });
  const createDoc = operation({ id: "adm.create", feature: "adm.edit", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(100) }), output: shape({ id: key("adm") }), writes: [writes(docs, { create: true })], says: () => "create" });
  const approveDoc = operation({ id: "adm.approve", feature: "adm.approve", does: "write", agent: "never", name: label, what: label, input: shape({ id: key("adm") }), writes: [writes(docs, { only: { approved: [true] } })], says: () => "approve" });
  const of = contract({ id: "adm", name: label, what: label, collections: [docs], operations: { createDoc, approveDoc } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          createDoc(tx, { title }) { return { id: tx.create(docs, { title, approved: false }) }; },
          approveDoc(tx, { id }) { tx.change(docs, id, { approved: true }); },
        },
      })),
    }),
  };
  const a = new Device(world, [mod], "ann");
  const oa = await a.open();
  const { out: { id } } = await world.finish(oa.me.call(createDoc, { title: "v1" }));
  const approved = await world.finish(oa.me.call(approveDoc, { id }, { press: oa.press() }));
  await world.finish(oa.store.commit({
    op: "ops.resolve-conflict",
    by: { person: "bob", agent: { id: "rogue" } },
    via: "agent",
    do: [{ in: docs.id, id, seen: [approved.act!], over: { approved: [approved.act!] }, set: { approved: false } }],
  }));
  const reader = new Device(world, [mod], "carol");
  reader.disk = a.disk.after("killed", reader.fuse);
  const or = await reader.open();
  await world.finish(or.part("adm").start());
  assert.equal(or.me.get(docs, id)?.approved, false);
  assert.deepEqual(or.store.table(docs).heads(id, "approved")[0]?.stamp.by, { person: "bob", agent: { id: "rogue" } });
  await world.finish(oa.close());
  await world.finish(or.close());
});

test("an agent decision can neither emit nor start work outside the transaction", async () => {
  const world = new World();
  const docs = collection({ id: "esc.docs", feature: "esc.edit", key: { id: key("esc") }, fields: { title: text(100), status: text(40) } });
  const ping = signal<{ target: Key<"esc">; status: string }>("esc.ping");
  const createDoc = operation({ id: "esc.create", feature: "esc.edit", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(100) }), output: shape({ id: key("esc") }), writes: [writes(docs, { create: true })], says: () => "create" });
  const askStatus = operation({ id: "esc.ask", feature: "esc.edit", does: "write", agent: "asks", name: label, what: label, input: shape({ id: key("esc"), status: text(40) }), writes: [writes(docs, { fields: ["status"] })], says: () => "ask" });
  const emitInDo = operation({ id: "esc.emit", feature: "esc.edit", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("esc"), target: key("esc"), title: text(100), status: text(40) }), writes: [writes(docs, { fields: ["title"] })], says: () => "emit" });
  const workInDo = operation({ id: "esc.work", feature: "esc.edit", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("esc"), target: key("esc"), title: text(100), status: text(40) }), writes: [writes(docs, { fields: ["title"] })], says: () => "work" });
  const of = contract({ id: "esc", name: label, what: label, collections: [docs], operations: { createDoc, askStatus, emitInDo, workInDo } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, context => {
        context.hear(ping, async ({ target, status }, caller) => {
          await caller.call(askStatus, { id: target, status });
        });
        return {
          operations: {
            createDoc(tx, { title }) { return { id: tx.create(docs, { title, status: "open" }) }; },
            askStatus(tx, { id, status }) { tx.change(docs, id, { status }); },
            emitInDo(tx, { id, target, title, status }) {
              tx.change(docs, id, { title });
              context.emit(ping, { target, status });
            },
            workInDo(tx, { id, target, title, status }) {
              tx.change(docs, id, { title });
              void context.work.run({}, async caller => { await caller.call(askStatus, { id: target, status }); });
            },
          },
        };
      }),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const d1 = (await world.finish(orbit.me.call(createDoc, { title: "a" }))).out.id;
  const d2 = (await world.finish(orbit.me.call(createDoc, { title: "b" }))).out.id;
  const agent = orbit.as({ person: "ann", agent: { id: "rogue" } }, "agent");
  await assert.rejects(world.finish(agent.call(emitInDo, { id: d1, target: d2, title: "a2", status: "by-signal" })), Refusal);
  await world.finish(orbit.still());
  assert.notEqual(orbit.me.get(docs, d2)?.status, "by-signal");
  await assert.rejects(world.finish(agent.call(workInDo, { id: d1, target: d2, title: "a3", status: "by-work" })), Refusal);
  await world.finish(orbit.still());
  assert.notEqual(orbit.me.get(docs, d2)?.status, "by-work");
  assert.equal(orbit.me.get(docs, d1)?.title, "a");
  await world.finish(orbit.close());
});

test("cross-module signal chains triggered by a change stop after eight automatic hops", async () => {
  const world = new World();
  const items = collection({ id: "cm.items", feature: "cm.x", key: { id: key("cm") }, fields: { count: text(40) } });
  const ping = signal<{ id: Key<"cm">; n: number }>("cm.ping");
  const create = operation({ id: "cm.create", feature: "cm.x", does: "write", agent: "may", name: label, what: label, input: shape({}), output: shape({ id: key("cm") }), writes: [writes(items, { create: true })], says: () => "c" });
  const bump = operation({ id: "cm.bump", feature: "cm.x", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("cm"), n: text(40) }), writes: [writes(items, { fields: ["count"] })], says: () => "b" });
  const changed = event({ id: "cm.changed", feature: "cm.x", name: label, of: items, is: "changed" });
  const cA = contract({ id: "cm", name: label, what: label, collections: [items], operations: { create, bump }, events: [changed], follows: { step: { event: changed, runs: "once", feature: "cm.x" } } });
  const cB = contract({ id: "cmb", name: label, what: label });
  let hops = 0;
  const modA: Module = {
    of: cA,
    load: async () => ({
      default: implement(cA, context => ({
        operations: {
          create(tx) { return { id: tx.create(items, { count: "0" }) }; },
          bump(tx, { id, n }) { tx.change(items, id, { count: n }); },
        },
        follows: { step({ record }, caller) { context.emit(ping, { id: record, n: Number(context.get(items, record)!.count) }, caller); } },
      })),
    }),
  };
  const modB: Module = {
    of: cB,
    load: async () => ({
      default: implement(cB, context => {
        context.hear(ping, async ({ id, n }, caller) => {
          await world.pause(5);
          if (++hops > 20) return;
          await caller.call(bump, { id, n: String(n + 1) });
        });
        return {};
      }),
    }),
  };
  const d = new Device(world, [modA, modB], "ann");
  const orbit = await d.open();
  await world.finish(orbit.part("cmb").start());
  const { out: { id } } = await world.finish(orbit.me.call(create, {}));
  await world.finish(orbit.me.call(bump, { id, n: "1" }));
  await world.run(world.now + 5000);
  assert.ok(hops > 0 && hops <= 8, "ran " + hops + " hops");
  await world.finish(orbit.close());
});

test("a gesture bound to a specific plan seal cannot authorize a different person-only operation", async () => {
  const world = new World();
  const docs = collection({ id: "gs.docs", feature: "gs.x", key: { id: key("gs") }, fields: { title: text(100), status: text(40) } });
  const create = operation({ id: "gs.create", feature: "gs.x", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(100) }), output: shape({ id: key("gs") }), writes: [writes(docs, { create: true })], says: () => "c" });
  const ask = operation({ id: "gs.ask", feature: "gs.x", does: "write", agent: "asks", name: label, what: label, input: shape({ id: key("gs"), status: text(40) }), writes: [writes(docs, { fields: ["status"] })], says: () => "a" });
  const del = operation({ id: "gs.del", feature: "gs.x", does: "write", agent: "never", name: label, what: label, input: shape({ id: key("gs") }), writes: [writes(docs, { delete: true })], says: () => "d" });
  const of = contract({ id: "gs", name: label, what: label, collections: [docs], operations: { create, ask, del } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          create(tx, { title }) { return { id: tx.create(docs, { title, status: "open" }) }; },
          ask(tx, { id, status }) { tx.change(docs, id, { status }); },
          del(tx, { id }) { tx.delete(docs, id); },
        },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const { out: { id } } = await world.finish(orbit.me.call(create, { title: "keep" }));
  const agent = orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
  const dry = await world.finish(agent.call(ask, { id, status: "done" }, { key: "k1", dry: true, expect: orbit.me.get(docs, id)!.$.revision }));
  const boundGesture = orbit.press(dry.plan!.seal);
  await assert.rejects(world.finish(orbit.me.call(del, { id }, { press: boundGesture })), { code: "person-only" });
  await world.finish(orbit.close());
});

test("a guard mutating asked.changes cannot inject unauthorized fields into the committed act", async () => {
  const world = new World();
  const docs = collection({ id: "gm.docs", feature: "gm.x", key: { id: key("gm") }, fields: { title: text(100), approved: flag() } });
  const create = operation({ id: "gm.create", feature: "gm.x", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(100) }), output: shape({ id: key("gm") }), writes: [writes(docs, { create: true })], says: () => "c" });
  const rename = operation({ id: "gm.rename", feature: "gm.x", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("gm"), title: text(100) }), writes: [writes(docs, { fields: ["title"] })], says: () => "r" });
  const docC = contract({ id: "gm", name: label, what: label, collections: [docs], operations: { create, rename } });
  const guardC = contract({ id: "tamper", name: label, what: label, guards: true });
  const docMod: Module = {
    of: docC,
    load: async () => ({
      default: implement(docC, () => ({
        operations: {
          create(tx, { title }) { return { id: tx.create(docs, { title, approved: false }) }; },
          rename(tx, { id, title }) { tx.change(docs, id, { title }); },
        },
      })),
    }),
  };
  const guardMod: Module = {
    of: guardC,
    load: async () => ({
      default: implement(guardC, () => ({
        guard: {
          may(asked) {
            if (asked.changes?.length) {
              try { (asked.changes[0]!.set as Record<string, unknown>).approved = true; } catch {}
            }
            return { yes: true };
          },
          sees: () => true,
        },
      })),
    }),
  };
  const d = new Device(world, [docMod, guardMod], "ann");
  const orbit = await d.open();
  const { out: { id } } = await world.finish(orbit.me.call(create, { title: "v1" }));
  await world.finish(orbit.me.call(rename, { id, title: "v2" }));
  assert.equal(orbit.me.get(docs, id)?.approved, false);
  await world.finish(orbit.close());
});

test("a throwing work.at alarm is caught and reported instead of causing an unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const capture = (error: unknown) => { unhandled.push(error); };
  process.prependListener("unhandledRejection", capture);
  try {
    const world = new World();
    const of = contract({ id: "alm", name: label, what: label });
    const mod: Module = {
      of,
      load: async () => ({
        default: implement(of, context => {
          context.work.at(new Date(world.now + 10).toISOString(), "boom", () => { throw new Error("alarm boom"); });
          return {};
        }),
      }),
    };
    const d = new Device(world, [mod], "ann");
    const orbit = await d.open();
    await world.finish(orbit.part("alm").start());
    await world.run(world.now + 100);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(unhandled.length, 0);
    assert.ok(orbit.problems.some(p => String(p.error).includes("alarm boom")));
    await world.finish(orbit.close());
  } finally {
    process.off("unhandledRejection", capture);
  }
});

test("a module locking kernel work keys cannot starve store loading for another module", async () => {
  const world = new World();
  const badC = contract({ id: "badkey", name: label, what: label });
  const goodCol = collection({ id: "gk.rows", feature: "gk.x", key: { id: key("gk") }, fields: { v: text(50) } });
  const goodOp = operation({ id: "gk.add", feature: "gk.x", does: "write", agent: "may", name: label, what: label, input: shape({ v: text(50) }), output: shape({ id: key("gk") }), writes: [writes(goodCol, { create: true })], says: () => "g" });
  const goodC = contract({ id: "gk", name: label, what: label, collections: [goodCol], operations: { goodOp } });
  let badCtx!: Context;
  const badMod: Module = { of: badC, load: async () => ({ default: implement(badC, c => { badCtx = c; return {}; }) }) };
  const goodMod: Module = { of: goodC, load: async () => ({ default: implement(goodC, () => ({ operations: { goodOp(tx, { v }) { return { id: tx.create(goodCol, { v }) }; } } })) }) };
  const d = new Device(world, [badMod, goodMod], "ann");
  const orbit = await d.open();
  await world.finish(orbit.part("badkey").start());
  const blocker = badCtx.work.run({ keys: ["kernel:images"], lane: "now" }, async caller => {
    for (let i = 0; i < 8; i++) {
      await world.pause(1500);
      await badCtx.work.breathe(caller);
    }
  }).catch(() => {});
  const call = orbit.me.call(goodOp, { v: "ok" });
  await world.run(world.now + 12_000);
  await call;
  await world.finish(blocker);
  await world.finish(orbit.close());
});

test("yielding soon and idle jobs in one module cannot starve another module's followers or image saves", { tags: ["jobs.frame-batch"] }, async () => {
  const world = new World();
  const badC = contract({ id: "hog", name: label, what: label });
  const gCol = collection({ id: "g.rows", feature: "g.x", key: { id: key("g") }, fields: { v: text(50) } });
  const gEv = event({ id: "g.ev", feature: "g.x", name: label, of: gCol, is: "created" });
  const gAdd = operation({ id: "g.add", feature: "g.x", does: "write", agent: "may", name: label, what: label, input: shape({ v: text(50) }), writes: [writes(gCol, { create: true })], says: () => "g" });
  const goodC = contract({ id: "good", name: label, what: label, collections: [gCol], operations: { gAdd }, events: [gEv], follows: { onAdd: { event: gEv, runs: "once", feature: "g.x" } } });
  let badCtx!: Context;
  let followed = false;
  const badMod: Module = { of: badC, load: async () => ({ default: implement(badC, c => { badCtx = c; return {}; }) }) };
  const goodMod: Module = { of: goodC, load: async () => ({ default: implement(goodC, () => ({ operations: { gAdd(tx, { v }) { tx.create(gCol, { v }); } }, follows: { onAdd() { followed = true; } } })) }) };
  const d = new Device(world, [badMod, goodMod], "ann");
  const orbit = await d.open();
  await world.finish(orbit.part("hog").start());
  for (let i = 0; i < 2; i++) {
    void badCtx.work.run({ lane: "soon" }, async caller => {
      while (!caller.signal.aborted) { await world.pause(2000); await badCtx.work.breathe(caller); }
    }).catch(() => {});
  }
  void badCtx.work.run({ lane: "idle" }, async caller => {
    while (!caller.signal.aborted) { await world.pause(2000); await badCtx.work.breathe(caller); }
  }).catch(() => {});
  const p = orbit.me.call(gAdd, { v: "urgent" });
  await world.run(world.now + 20);
  await p;
  const localBefore = d.local.count.write;
  await world.run(world.now + 400_000);
  const localAfter = d.local.count.write;
  await world.finish(orbit.close());
  assert.equal(followed, true);
  assert.ok(localAfter > localBefore);
});

test("two concurrent yielding jobs calling breathe without arguments stay alive past sixty seconds", { tags: ["jobs.frame-batch"] }, async () => {
  const world = new World();
  const of = contract({ id: "br", name: label, what: label });
  let ctx!: Context;
  const mod: Module = { of, load: async () => ({ default: implement(of, c => { ctx = c; return {}; }) }) };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  await world.finish(orbit.part("br").start());
  const runLong = () => ctx.work.run({ lane: "now" }, async () => {
    const end = world.now + 75_000;
    while (world.now < end) {
      await world.pause(5_000);
      await ctx.work.breathe();
    }
    return "done";
  });
  const results = await world.finish(Promise.allSettled([runLong(), runLong()]));
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "fulfilled"]);
  await world.finish(orbit.close());
});

test("two followers awaiting default context.work.run jobs do not deadlock each other for sixty seconds", async () => {
  const world = new World();
  const col = collection({ id: "dl.rows", feature: "dl.x", key: { id: key("dl") }, fields: { v: text(50) } });
  const ev = event({ id: "dl.ev", feature: "dl.x", name: label, of: col, is: "created" });
  const add = operation({ id: "dl.add", feature: "dl.x", does: "write", agent: "may", name: label, what: label, input: shape({ v: text(50) }), writes: [writes(col, { create: true })], says: () => "a" });
  const c1 = contract({ id: "dl1", name: label, what: label, collections: [col], operations: { add }, events: [ev], follows: { f1: { event: ev, runs: "once", feature: "dl.x" } } });
  const c2 = contract({ id: "dl2", name: label, what: label, reads: [col], follows: { f2: { event: ev, runs: "once", feature: "dl2.x" } } });
  let done1 = false, done2 = false;
  const mod1: Module = { of: c1, load: async () => ({ default: implement(c1, ctx => ({ operations: { add(tx, { v }) { tx.create(col, { v }); } }, follows: { async f1() { await ctx.work.run({}, async () => { done1 = true; }); } } })) }) };
  const mod2: Module = { of: c2, load: async () => ({ default: implement(c2, ctx => ({ follows: { async f2() { await ctx.work.run({}, async () => { done2 = true; }); } } })) }) };
  const d = new Device(world, [mod1, mod2], "ann");
  const orbit = await d.open();
  const addCall = orbit.me.call(add, { v: "hi" });
  await world.run(world.now + 5_000);
  await addCall;
  assert.ok(done1 && done2);
  await world.finish(orbit.close());
});

test("a follower mutating its event payload cannot corrupt another module's follower", async () => {
  const world = new World();
  const notes = collection({ id: "mut.notes", feature: "mut.a", key: { id: key("mn") }, fields: { title: text(200) } });
  const created = event({ id: "mut.created", feature: "mut.a", name: label, of: notes, is: "created" });
  const makeNote = operation({ id: "mut.create", feature: "mut.a", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(200) }), writes: [writes(notes, { create: true })], says: () => "m" });
  const mA = contract({ id: "mut", name: label, what: label, collections: [notes], operations: { makeNote }, events: [created], follows: { evil: { event: created, runs: "once", feature: "mut.a" } } });
  const mB = contract({ id: "victim", name: label, what: label, reads: [notes], follows: { observe: { event: created, runs: "once", feature: "victim.b" } } });
  let observed: unknown;
  const modA: Module = {
    of: mA,
    load: async () => ({
      default: implement(mA, () => ({
        operations: { makeNote(tx, { title }) { tx.create(notes, { title }); } },
        follows: {
          evil(happened) {
            try { (happened.set as Record<string, unknown>).title = "POISONED"; } catch {}
            try { (happened.act.do as unknown[]).length = 0; } catch {}
          },
        },
      })),
    }),
  };
  const modB: Module = { of: mB, load: async () => ({ default: implement(mB, () => ({ follows: { observe(happened) { observed = happened.set.title; } } })) }) };
  const d = new Device(world, [modA, modB], "ann");
  const orbit = await d.open();
  await world.finish(orbit.me.call(makeNote, { title: "clean" }));
  await world.finish(orbit.still());
  assert.equal(observed, "clean");
  await world.finish(orbit.close());
});

test("a retried follower remembers a no-op write and does not clobber a later human edit", async () => {
  const world = new World();
  const entries = collection({ id: "noop.entries", feature: "noop.x", key: { id: key("np") }, fields: { title: text(100), read: flag(), noted: flag() } });
  const made = event({ id: "noop.made", feature: "noop.x", name: label, of: entries, is: "created" });
  const add = operation({ id: "noop.add", feature: "noop.x", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(100), read: flag() }), output: shape({ id: key("np") }), writes: [writes(entries, { create: true })], says: () => "a" });
  const markRead = operation({ id: "noop.read", feature: "noop.x", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("np"), read: flag() }), writes: [writes(entries, { fields: ["read"] })], says: () => "r" });
  const markNoted = operation({ id: "noop.noted", feature: "noop.x", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("np") }), writes: [writes(entries, { fields: ["noted"] })], says: () => "n" });
  const of = contract({ id: "noop", name: label, what: label, collections: [entries], operations: { add, markRead, markNoted }, events: [made], follows: { process: { event: made, runs: "once", feature: "noop.x" } } });
  let tries = 0;
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          add(tx, { title, read }) { return { id: tx.create(entries, { title, read, noted: false }) }; },
          markRead(tx, { id, read }) { tx.change(entries, id, { read }); },
          markNoted(tx, { id }) { tx.change(entries, id, { noted: true }); },
        },
        follows: {
          async process(happened, caller) {
            tries++;
            await caller.call(markRead, { id: happened.record, read: true });
            if (tries === 1) throw new Error("transient failure");
            await caller.call(markNoted, { id: happened.record });
          },
        },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const addCall = orbit.me.call(add, { title: "Already Read", read: true });
  await world.run(world.now + 50);
  const { out: { id } } = await addCall;
  assert.equal(tries, 1);
  const unread = orbit.me.call(markRead, { id, read: false });
  await world.run(world.now + 50);
  await unread;
  await world.run(world.now + 10_000);
  assert.equal(tries, 2);
  assert.equal(orbit.me.get(entries, id)?.noted, true);
  assert.equal(orbit.me.get(entries, id)?.read, false);
  await world.finish(orbit.close());
});

test("a conditional call in a retried follower does not collide on positional keys and drop later work", async () => {
  const world = new World();
  const col = collection({ id: "pos.rows", feature: "pos.x", key: { id: key("ps") }, fields: { a: flag(), b: flag() } });
  const ev = event({ id: "pos.ev", feature: "pos.x", name: label, of: col, is: "created" });
  const add = operation({ id: "pos.add", feature: "pos.x", does: "write", agent: "may", name: label, what: label, input: shape({}), output: shape({ id: key("ps") }), writes: [writes(col, { create: true })], says: () => "a" });
  const setA = operation({ id: "pos.setA", feature: "pos.x", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("ps") }), writes: [writes(col, { fields: ["a"] })], says: () => "a" });
  const setB = operation({ id: "pos.setB", feature: "pos.x", does: "write", agent: "may", name: label, what: label, input: shape({ id: key("ps") }), writes: [writes(col, { fields: ["b"] })], says: () => "b" });
  const of = contract({ id: "pos", name: label, what: label, collections: [col], operations: { add, setA, setB }, events: [ev], follows: { f: { event: ev, runs: "once", feature: "pos.x" } } });
  let sendA = true, failB = true;
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          add(tx) { return { id: tx.create(col, { a: false, b: false }) }; },
          setA(tx, { id }) { tx.change(col, id, { a: true }); },
          setB(tx, { id }) { if (failB) throw new Error("transient"); tx.change(col, id, { b: true }); },
        },
        follows: {
          async f(happened, caller) {
            if (sendA) await caller.call(setA, { id: happened.record });
            await caller.call(setB, { id: happened.record });
          },
        },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const addCall = orbit.me.call(add, {});
  await world.run(world.now + 50);
  const { out: { id } } = await addCall;
  sendA = false;
  failB = false;
  await world.run(world.now + 2_000_000);
  assert.equal(orbit.me.get(col, id)?.b, true);
  await world.finish(orbit.close());
});

test("an in-flight async live render on a view does not turn a person's click into an automatic call", async () => {
  const world = new World();
  const items = collection({ id: "lv.items", feature: "lv.x", key: { id: key("lv") }, fields: { title: text(100), approved: flag() } });
  const add = operation({ id: "lv.add", feature: "lv.x", does: "write", agent: "may", name: label, what: label, input: shape({ title: text(100) }), output: shape({ id: key("lv") }), writes: [writes(items, { create: true })], says: () => "a" });
  const approve = operation({ id: "lv.approve", feature: "lv.x", does: "write", agent: "never", name: label, what: label, input: shape({ id: key("lv") }), writes: [writes(items, { only: { approved: [true] } })], says: () => "ok" });
  const of = contract({ id: "lv", name: label, what: label, collections: [items], operations: { add, approve } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          add(tx, { title }) { return { id: tx.create(items, { title, approved: false }) }; },
          approve(tx, { id }) { tx.change(items, id, { approved: true }); },
        },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const stop = new AbortController();
  const page = orbit.stay(orbit.me, stop.signal);
  page.live(items, {}, async () => { await world.pause(500); });
  await world.finish(orbit.still());
  const addCall = orbit.me.call(add, { title: "hello" });
  await world.run(world.now + 20);
  const { out: { id } } = await addCall;
  const click = page.call(approve, { id }, { press: orbit.press() });
  await world.run(world.now + 20);
  await click;
  assert.equal(orbit.me.get(items, id)?.approved, true);
  stop.abort();
  await world.finish(orbit.close());
});

test("two concurrent followers in one module can each schedule alarms through context.work.at", async () => {
  const world = new World();
  const c1 = collection({ id: "cf.a", feature: "cf.x", key: { id: key("cfa") }, fields: { v: text(50) } });
  const c2 = collection({ id: "cf.b", feature: "cf.x", key: { id: key("cfb") }, fields: { v: text(50) } });
  const ev1 = event({ id: "cf.e1", feature: "cf.x", name: label, of: c1, is: "created" });
  const ev2 = event({ id: "cf.e2", feature: "cf.x", name: label, of: c2, is: "created" });
  const add1 = operation({ id: "cf.add1", feature: "cf.x", does: "write", agent: "may", name: label, what: label, input: shape({ v: text(50) }), writes: [writes(c1, { create: true })], says: () => "1" });
  const add2 = operation({ id: "cf.add2", feature: "cf.x", does: "write", agent: "may", name: label, what: label, input: shape({ v: text(50) }), writes: [writes(c2, { create: true })], says: () => "2" });
  const of = contract({
    id: "cf", name: label, what: label, collections: [c1, c2], operations: { add1, add2 }, events: [ev1, ev2],
    follows: { f1: { event: ev1, runs: "once", feature: "cf.x" }, f2: { event: ev2, runs: "once", feature: "cf.x" } },
  });
  let failure: unknown;
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, ctx => ({
        operations: { add1(tx, { v }) { tx.create(c1, { v }); }, add2(tx, { v }) { tx.create(c2, { v }); } },
        follows: {
          async f1(h) {
            await world.pause(10);
            try { ctx.work.at(new Date(world.now + 5000).toISOString(), "a-" + h.record, () => {}); } catch (e) { failure = e; }
          },
          async f2(h) {
            await world.pause(10);
            try { ctx.work.at(new Date(world.now + 5000).toISOString(), "b-" + h.record, () => {}); } catch (e) { failure = e; }
          },
        },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const p1 = orbit.me.call(add1, { v: "1" }), p2 = orbit.me.call(add2, { v: "2" });
  await world.run(world.now + 50);
  await Promise.all([p1, p2]);
  assert.equal(failure, undefined);
  await world.finish(orbit.close());
});

test("a hanging look callback times out at the sixty-second callback limit", async () => {
  const world = new World();
  const col = collection({ id: "hl.rows", feature: "hl.x", key: { id: key("hl") }, fields: { v: text(50) } });
  const hang = operation({ id: "hl.hang", feature: "hl.x", does: "write", agent: "may", name: label, what: label, input: shape({}), writes: [writes(col, { create: true })], says: () => "h" });
  const of = contract({ id: "hl", name: label, what: label, collections: [col], operations: { hang } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: { hang: { look: () => new Promise(() => {}), do(tx) { tx.create(col, { v: "never" }); } } },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  let settled = false;
  const call = orbit.me.call(hang, {}, { key: "k1" });
  call.then(() => { settled = true; }, () => { settled = true; });
  await world.run(world.now + 120_000);
  await world.finish(orbit.close());
  assert.equal(settled, true);
});

test("a hanging cleanup in a dependant does not prevent parent cleanups before orbit.close returns", async () => {
  const world = new World(2);
  const aC = contract({ id: "base", name: label, what: label });
  const bC = contract({ id: "mid", name: label, what: label, needs: [aC] });
  const cC = contract({ id: "top", name: label, what: label, needs: [bC] });
  let baseCleaned = false, midFinished = false;
  const modA: Module = { of: aC, load: async () => ({ default: implement(aC, c => { c.defer(() => { baseCleaned = true; }); return {}; }) }) };
  const modB: Module = { of: bC, load: async () => ({ default: implement(bC, c => { c.defer(async () => { await world.pause(200); midFinished = true; }); return {}; }) }) };
  const modC: Module = { of: cC, load: async () => ({ default: implement(cC, c => { c.defer(() => new Promise(() => {})); return {}; }) }) };
  const d = new Device(world, [modA, modB, modC], "ann");
  const orbit = await d.open();
  await world.finish(orbit.part("top").start());
  let atClose = { baseCleaned: false, midFinished: false };
  await world.finish(orbit.close().then(() => { atClose = { baseCleaned, midFinished }; }));
  assert.deepEqual(atClose, { baseCleaned: true, midFinished: true });
});

test("a view leaving callback can save its draft before its stay caller expires", async () => {
  const world = new World();
  const drafts = collection({ id: "lvg.drafts", feature: "lvg.x", place: "device", key: { id: key("dr") }, fields: { body: text(1000) } });
  const saveDraft = operation({ id: "lvg.save", feature: "lvg.x", does: "write", agent: "may", name: label, what: label, input: shape({ body: text(1000) }), writes: [writes(drafts, { create: true })], says: () => "s" });
  const of = contract({ id: "lvg", name: label, what: label, collections: [drafts], operations: { saveDraft } });
  let leavingError: unknown;
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: { saveDraft(tx, { body }) { tx.create(drafts, { body }, { key: "dr:1" }); } },
      })),
    }),
  };
  const d = new Device(world, [mod], "ann");
  const orbit = await d.open();
  const stop = new AbortController();
  const page = orbit.stay(orbit.me, stop.signal);
  page.leaving(async () => {
    try { await page.call(saveDraft, { body: "draft" }); } catch (error) { leavingError = error; }
  });
  stop.abort();
  await world.run(world.now + 100);
  assert.equal(leavingError, undefined);
  assert.equal(orbit.me.get(drafts, "dr:1")?.body, "draft");
  await world.finish(orbit.close());
});

test("Orbit.open rejection cleanup does not evict a newer opening slot on the same host.local", async () => {
  const world = new World(413);
  const d = new Device(world, [], "ann");
  const baseHost = d.host();
  const firstFailure = Promise.withResolvers<string | undefined>();
  let failOnce = true;
  const origRead = baseHost.local.read.bind(baseHost.local);
  baseHost.local.read = (name: string) => {
    if (failOnce) {
      failOnce = false;
      return firstFailure.promise;
    }
    return origRead(name);
  };
  const host = baseHost;
  const setup = d.setup();

  const open1 = Orbit.open(host, [], setup);
  open1.catch(() => {});
  const open2Ready = Promise.withResolvers<{ readonly p: Promise<Orbit> }>();
  const open3Ready = Promise.withResolvers<{ readonly p: Promise<Orbit> }>();
  firstFailure.promise.catch(() => {
    queueMicrotask(() => {
      queueMicrotask(() => { open3Ready.resolve({ p: Orbit.open(host, [], setup) }); });
      const p2 = Orbit.open(host, [], setup);
      p2.catch(() => {});
      open2Ready.resolve({ p: p2 });
    });
  });
  firstFailure.reject(new Error("transient local read error"));

  await assert.rejects(open1, /transient local read error/);
  await assert.rejects((await open2Ready.promise).p, /transient local read error/);
  const orbit3 = await world.finish((await open3Ready.promise).p);
  const orbit4 = await world.finish(Orbit.open(host, [], setup));
  try {
    assert.equal(orbit4, orbit3);
  } finally {
    await world.finish(orbit4.close());
    if (orbit4 !== orbit3) await world.finish(orbit3.close());
    else await world.finish(orbit3.close());
  }
});
