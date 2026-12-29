import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import {
  collection, command, contract, deviceSettings, event, give, implement, key, operation, Orbit, point, Refusal, setting,
  shape, switchModule, text, updateSettings, way, ways, whole, writes, type Contract, type Eye, type Module, type Tx,
} from "../../src/kernel/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const words = (en: string) => ({ en, zh: en });
const reason = (wanted: string) => (error: unknown): boolean => {
  strictEqual((error as Refusal).reason, wanted, String(error));
  return true;
};

test("a used plan cannot recreate a device record after deletion", { tags: ["ops.dispatch"] }, async () => {
  const rows = collection({ id: "local.rows", feature: "local.rows", place: "device", key: { id: key("row") }, fields: { title: text(50) } });
  const spec = { name: words("local"), what: words("local"), feature: "local.rows", does: "write", silent: true, agent: "may" } as const;
  const add = operation({ ...spec, id: "local.add", input: shape({}), output: key("row"), writes: [writes(rows, { create: true })] });
  const remove = operation({ ...spec, id: "local.remove", input: shape({ id: key("row") }), writes: [writes(rows, { delete: true })] });
  const of = contract({ id: "local", collections: [rows], operations: { add, remove } });
  const world = new World(), device = new Device(world, [{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    add: tx => tx.create(rows, { title: "example" }),
    remove: (tx, { id }) => tx.delete(rows, id),
  } })) }) }]);
  const { me } = await device.open();
  const { plan, out: id } = await world.finish(me.call(add, {}, { dry: true }));
  const confirm = () => world.finish(me.call(add, {}, { plan: plan!.seal }));
  strictEqual((await confirm()).out, id);
  await world.finish(me.call(remove, { id }, { expect: me.get(rows, id)!.$.revision }));
  await rejects(confirm(), reason("plan-changed"));
  strictEqual(me.get(rows, id), undefined);
  const fresh = await world.finish(me.call(add, {}, { dry: true }));
  const results = await world.finish(Promise.all([1, 2].map(() => me.call(add, {}, { plan: fresh.plan!.seal }))));
  deepStrictEqual(results.map(r => r.out), [fresh.out, fresh.out]);
  strictEqual([...me.all(rows)].length, 1);
  await device.close();
});

test("a watched answer follows writes, updates and deletions in a device collection once per act and preserves the local caller", { tags: ["events.workspace-stream"] }, async () => {
  for (const place of ["space", "device"] as const) {
    const rows = collection({
      id: "acct.rows", feature: "acct.manage", key: { key: key("row") },
      fields: { n: whole(0, 9) }, ...(place === "device" ? { place } : {}),
    });
    const readOne = operation({
      id: "acct.one", feature: "acct.manage", does: "read", agent: "may",
      name: words("one"), what: words("one"), input: shape({}), output: whole(0, 9),
    });
    const readAll = operation({
      id: "acct.all", feature: "acct.manage", does: "read", agent: "may",
      name: words("all"), what: words("all"), input: shape({}), output: shape({ count: whole(0, 9) }),
    });
    const put = operation({
      id: "acct.put", feature: "acct.manage", does: "write",
      ...(place === "device" ? { silent: true as const } : { says: () => "put" }),
      agent: "may", name: words("put"), what: words("put"),
      input: shape({ n: whole(0, 9) }),
      writes: [writes(rows, { create: true, fields: ["n"] })],
    } as never);
    const remove = operation({
      id: "acct.remove", feature: "acct.manage", does: "write",
      ...(place === "device" ? { silent: true as const } : { says: () => "remove" }),
      agent: "may", name: words("remove"), what: words("remove"),
      input: shape({}),
      writes: [writes(rows, { delete: true })],
    } as never);
    const of = contract({ id: "acct", collections: [rows], operations: { readOne, readAll, put, remove } });
    const mod: Module = {
      of,
      load: async () => ({
        default: implement(of, () => ({
          operations: {
            readOne: (_: unknown, eye: Eye) => eye.get(rows, "row:a")?.n ?? 0,
            readAll: (_: unknown, eye: Eye) => ({ count: [...eye.all(rows)].length }),
            put: (tx: Tx, { n }: { n: number }) => {
              if (tx.get(rows, "row:a")) tx.change(rows, "row:a", { n });
              else tx.create(rows, { n }, { key: "row:a" });
            },
            remove: (tx: Tx) => { if (tx.get(rows, "row:a")) tx.delete(rows, "row:a"); },
          },
        }) as never),
      }),
    };
    const world = new World(11), orbit = await new Device(world, [mod], "ada").open();
    const seenOne: string[] = [], seenAll: number[] = [];
    const stopOne = orbit.me.answer(readOne, {}, (n, caller) => { seenOne.push(`${n}:${caller.by.agent?.id ?? "me"}`); });
    const stopAll = orbit.me.answer(readAll, {}, ({ count }) => { seenAll.push(count); });
    await world.run();
    await world.finish(orbit.me.call(put, { n: 5 } as never));
    await world.run();
    const rev = orbit.me.get(rows, "row:a")!.$.revision;
    await world.finish(orbit.as({ person: "ada", agent: { id: "helper" } }, "agent").call(put, { n: 8 } as never, { expect: rev }));
    await world.run();
    await world.finish(orbit.me.call(remove, {} as never, { expect: orbit.me.get(rows, "row:a")!.$.revision }));
    await world.run();
    deepStrictEqual(seenOne, ["0:me", "5:me", "8:helper", "0:me"], place);
    deepStrictEqual(seenAll, [0, 1, 1, 0], place);
    stopOne();
    stopAll();
    await world.finish(orbit.close());
  }
});

test("a watched answer that did not read a device collection or record is not redrawn when it changes", async () => {
  const devA = collection({ id: "iso.dev-a", feature: "iso.f", place: "device", key: { key: key("da") }, fields: { n: whole(0, 9) } });
  const devB = collection({ id: "iso.dev-b", feature: "iso.f", place: "device", key: { key: key("db") }, fields: { n: whole(0, 9) } });
  const shared = collection({ id: "iso.shared", feature: "iso.f", key: { key: key("sh") }, fields: { n: whole(0, 9) } });
  const readA = operation({ id: "iso.read-a", feature: "iso.f", does: "read", agent: "may", name: words("ra"), what: words("ra"), input: shape({ id: text(40) }), output: whole(0, 9) });
  const readB = operation({ id: "iso.read-b", feature: "iso.f", does: "read", agent: "may", name: words("rb"), what: words("rb"), input: shape({}), output: whole(0, 9) });
  const readShared = operation({ id: "iso.read-s", feature: "iso.f", does: "read", agent: "may", name: words("rs"), what: words("rs"), input: shape({}), output: whole(0, 9) });
  const putA = operation({ id: "iso.put-a", feature: "iso.f", does: "write", silent: true, agent: "may", name: words("pa"), what: words("pa"), input: shape({ id: text(40), n: whole(0, 9) }), writes: [writes(devA, { create: true, fields: ["n"] })] });
  const delA = operation({ id: "iso.del-a", feature: "iso.f", does: "write", silent: true, agent: "may", name: words("da"), what: words("da"), input: shape({ id: text(40) }), writes: [writes(devA, { delete: true })] });
  const of = contract({ id: "iso", collections: [devA, devB, shared], operations: { readA, readB, readShared, putA, delA } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          readA: ({ id }, eye) => eye.get(devA, id as never)?.n ?? 0,
          readB: (_, eye) => eye.get(devB, "db:1")?.n ?? 0,
          readShared: (_, eye) => eye.get(shared, "sh:1")?.n ?? 0,
          putA: (tx, { id, n }) => {
            if (tx.get(devA, id as never)) tx.change(devA, id as never, { n });
            else tx.create(devA, { n }, { key: id as never });
          },
          delA: (tx, { id }) => { if (tx.get(devA, id as never)) tx.delete(devA, id as never); },
        },
      })),
    }),
  };
  const world = new World(12), orbit = await new Device(world, [mod]).open();
  const seenA1: number[] = [], seenA2: number[] = [], seenB: number[] = [], seenS: number[] = [];
  orbit.me.answer(readA, { id: "da:1" }, v => seenA1.push(v));
  orbit.me.answer(readA, { id: "da:2" }, v => seenA2.push(v));
  orbit.me.answer(readB, {}, v => seenB.push(v));
  orbit.me.answer(readShared, {}, v => seenS.push(v));
  await world.run();
  await world.finish(orbit.me.call(putA, { id: "da:1", n: 4 }));
  await world.run();
  await world.finish(orbit.me.call(delA, { id: "da:1" }, { expect: orbit.me.get(devA, "da:1")!.$.revision }));
  await world.run();
  deepStrictEqual(seenA1, [0, 4, 0]);
  deepStrictEqual(seenA2, [0]);
  deepStrictEqual(seenB, [0]);
  deepStrictEqual(seenS, [0]);
  await world.finish(orbit.close());
});

test("a watched answer follows device and person settings exactly once per act", { tags: ["events.workspace-stream"] }, async () => {
  const limit = setting({
    id: "pref.limit", feature: "pref.f", name: words("limit"), what: words("limit"),
    type: whole(0, 99), agent: "asks", normal: 1, for: "person", level: "main",
  });
  const readCtx = operation({ id: "pref.ctx", feature: "pref.f", does: "read", agent: "may", name: words("c"), what: words("c"), input: shape({}), output: whole(0, 99) });
  const readAsync = operation({ id: "pref.async", feature: "pref.f", does: "read", agent: "may", name: words("a"), what: words("a"), input: shape({}), output: whole(0, 99) });
  const readEye = operation({ id: "pref.eye", feature: "pref.f", does: "read", agent: "may", name: words("e"), what: words("e"), input: shape({}), output: whole(0, 99) });
  const of = contract({ id: "pref", reads: [deviceSettings], settings: [limit], operations: { readCtx, readAsync, readEye } });
  const mod: Module = {
    of,
    load: async () => ({
      default: implement(of, context => ({
        operations: {
          readCtx: () => context.setting(limit),
          readAsync: async () => { await Promise.resolve(); return context.setting(limit); },
          readEye: (_, eye) => (eye.get(deviceSettings, "pref")?.values["pref.limit"] as number | undefined) ?? 1,
        },
      })),
    }),
  };
  const world = new World(13), orbit = await new Device(world, [mod]).open();
  const viaCtx: number[] = [], viaAsync: number[] = [], viaEye: number[] = [];
  orbit.me.answer(readCtx, {}, v => viaCtx.push(v));
  orbit.me.answer(readAsync, {}, v => viaAsync.push(v));
  orbit.me.answer(readEye, {}, v => viaEye.push(v));
  await world.run();
  await world.finish(orbit.me.call(updateSettings, { set: { "pref.limit": 5 }, for: "device" }, { press: orbit.press() }));
  await world.run();
  await world.finish(orbit.me.call(updateSettings, { set: { "pref.limit": 9 }, for: "device" }, { press: orbit.press() }));
  await world.run();
  await world.finish(orbit.me.call(updateSettings, { set: { "pref.limit": null }, for: "device" }, { press: orbit.press() }));
  await world.run();
  await world.finish(orbit.me.call(updateSettings, { set: { "pref.limit": 3 }, for: "person" }, { press: orbit.press() }));
  await world.run();
  deepStrictEqual(viaCtx, [1, 5, 9, 1, 3]);
  deepStrictEqual(viaAsync, [1, 5, 9, 1, 3]);
  deepStrictEqual(viaEye, [1, 5, 9, 1, 1]);
  await world.finish(orbit.close());
});

test("a shared act triggered by a device record never publishes its local cause", { tags: ["ops.operator-attribution"] }, async () => {
  const draft = collection({ id: "post.draft", feature: "post.send", place: "device", key: { id: key("d") }, fields: { n: whole(0, 9) } });
  const shared = collection({ id: "post.shared", feature: "post.send", key: { id: key("s") }, fields: { n: whole(0, 9) } });
  const base = { feature: "post.send", does: "write", agent: "may", name: words("post"), what: words("post"), input: shape({}) } as const;
  const save = operation({ ...base, id: "post.save", silent: true, writes: [writes(draft, { create: true })] });
  const send = operation({ ...base, id: "post.send", says: () => "send", writes: [writes(shared, { create: true })] });
  const of = contract({ id: "post", collections: [draft, shared], operations: { save, send } });
  const world = new World(), device = new Device(world, [{ of, load: async () => ({ default: implement(of, context => {
    context.live(draft, {}, rows => {
      if (rows.length) context.work.once("send", "now", async caller => { await caller.call(send, {}); });
    });
    return { operations: {
      save(tx) { tx.create(draft, { n: 1 }, { key: "d:1" }); },
      send(tx) { tx.create(shared, { n: 1 }, { key: "s:1" }); },
    } };
  }) }) }]);
  const orbit = await device.open();
  await world.finish(orbit.me.call(save, {}));
  await world.run();
  const id = orbit.me.get(shared, "s:1")!.$.made.act;
  const act = await world.finish(orbit.store.log.find(id));
  deepStrictEqual([act?.op, act?.cause], [send.id, undefined]);
  await device.close();
});

test("nothing of a device record or device setting enters the common log, everywhere followers, or another device", async () => {
  const rows = collection({ id: "priv.rows", feature: "priv.f", place: "device", key: { key: key("row") }, fields: { n: whole(0, 9) } });
  const pref = setting({ id: "priv.pref", feature: "priv.f", name: words("p"), what: words("p"), type: whole(0, 9), agent: "asks", normal: 0, for: "device", level: "main" });
  const created = event({ id: "priv.created", feature: "priv.f", name: words("created"), of: rows, is: "created" });
  const changed = event({ id: "priv.changed", feature: "priv.f", name: words("changed"), of: rows, is: "changed" });
  const read = operation({ id: "priv.read", feature: "priv.f", does: "read", agent: "may", name: words("r"), what: words("r"), input: shape({}), output: whole(0, 9) });
  const put = operation({ id: "priv.put", feature: "priv.f", does: "write", silent: true, agent: "may", name: words("p"), what: words("p"), input: shape({ n: whole(0, 9) }), writes: [writes(rows, { create: true, fields: ["n"] })] });
  const of = contract({ id: "priv", collections: [rows], settings: [pref], events: [created], operations: { read, put } });
  const heard: string[] = [];
  const followerOf = contract({
    id: "watcher",
    reads: [rows],
    follows: {
      every: { event: created, runs: "everywhere", past: true, feature: "priv.f" },
      once: { event: created, runs: "once", feature: "priv.f" },
      changes: { event: changed, runs: "everywhere", past: true, feature: "priv.f" },
    },
  });
  const makeModules = (label: string): Module[] => [
    {
      of,
      load: async () => ({
        default: implement(of, () => ({
          operations: {
            read: (_, eye) => eye.get(rows, "row:a")?.n ?? 0,
            put: (tx, { n }) => {
              if (tx.get(rows, "row:a")) tx.change(rows, "row:a", { n });
              else tx.create(rows, { n }, { key: "row:a" });
            },
          },
        })),
      }),
    },
    {
      of: followerOf,
      load: async () => ({
        default: implement(followerOf, () => ({
          follows: {
            every: () => { heard.push(`${label}:every`); },
            once: () => { heard.push(`${label}:once`); },
            changes: () => { heard.push(`${label}:changes`); },
          },
        })),
      }),
    },
  ];
  const world = new World(14), hub = new Hub(world);
  const mac = new Device(world, makeModules("mac"), "ada"), mini = new Device(world, makeModules("mini"), "ada");
  await mac.open();
  await mini.open();
  const seenMac: number[] = [], seenMini: number[] = [];
  mac.orbit.me.answer(read, {}, v => seenMac.push(v));
  mini.orbit.me.answer(read, {}, v => seenMini.push(v));
  await world.run();
  await world.finish(mac.orbit.me.call(put, { n: 6 }));
  await world.finish(mac.orbit.me.call(updateSettings, { set: { "priv.pref": 4 }, for: "device" }, { press: mac.orbit.press() }));
  await world.run();
  for (const device of [mac, mini, mac]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  const logActs = await world.finish((async () => {
    const out: string[] = [];
    for await (const batch of mac.orbit.store.log.all()) for (const act of batch) out.push(act.op);
    return out;
  })());
  deepStrictEqual(logActs, []);
  deepStrictEqual(await world.finish(mac.disk.list("log")), []);
  deepStrictEqual(heard, []);
  deepStrictEqual(seenMac, [0, 6, 6]);
  deepStrictEqual(seenMini, [0]);
  strictEqual(mini.orbit.me.setting(pref), 0);
  await mac.close();
  await mini.close();
});

test("switching a prerequisite off and on updates modules that name it in when.module regardless of registration order", { tags: ["runtime.switch-modules"] }, async () => {
  const slotPoint = point<{ label: string }>({ id: "dep.slot", feature: "dep.f" });
  const makeOp = (id: string) => operation({ id, feature: "dep.f", does: "read", agent: "may", name: words(id), what: words(id), input: shape({}), output: text(20) });

  for (const reverse of [false, true]) {
    let stops = 0;
    const opMid = makeOp("mid.read"), opTop = makeOp("top.read"), opNeed = makeOp("need.read");
    const baseOf = contract({ id: "base", points: [slotPoint] });
    const midGift = give(slotPoint, { id: "mid.gift", feature: "dep.f", data: { label: "mid" } });
    const topGift = give(slotPoint, { id: "top.gift", feature: "dep.f", data: { label: "top" } });
    const watchGift = give(slotPoint, { id: "side.gift", feature: "dep.f", data: { label: "side" }, when: { module: { id: "top" } } });
    const midOf = contract({ id: "mid", when: { module: baseOf }, operations: { read: opMid }, gives: [midGift] });
    const topOf = contract({ id: "top", when: { module: midOf }, operations: { read: opTop }, gives: [topGift] });
    const needOf = contract({ id: "need", needs: [midOf], operations: { read: opNeed } });
    const sideOf = contract({ id: "side", gives: [watchGift] });
    const wrap = (of: Contract, extra?: (id: string) => void): Module => ({
      of,
      load: async () => ({
        default: implement(of, context => {
          if (extra) context.defer(() => extra(of.id));
          return {
            ...(of.operations ? { operations: Object.fromEntries(Object.keys(of.operations).map(k => [k, () => of.id])) } : {}),
          } as never;
        }),
      }),
    });
    const list = [wrap(baseOf), wrap(midOf), wrap(topOf, () => { stops++; }), wrap(needOf), wrap(sideOf)];
    const ordered = reverse ? [...list].reverse() : list;
    const world = new World(15), device = new Device(world, ordered);
    const orbit = await device.open();
    const gifts: string[][] = [];
    orbit.me.items(slotPoint, items => gifts.push(items.map(one => one.id).sort()));
    await world.run();
    strictEqual(orbit.part("base").on, true);
    strictEqual(orbit.part("mid").on, true);
    strictEqual(orbit.part("top").on, true);
    strictEqual(orbit.part("need").on, true);
    strictEqual((await world.finish(orbit.me.call(opTop, {}))).out, "top");
    strictEqual((await world.finish(orbit.me.call(opNeed, {}))).out, "need");
    deepStrictEqual(gifts.at(-1), ["mid.gift", "side.gift", "top.gift"]);

    await world.finish(orbit.me.call(switchModule, { module: "base", on: false, for: "device" }, { press: orbit.press() }));
    await world.finish(orbit.still());
    strictEqual(orbit.part("base").on, false);
    strictEqual(orbit.part("mid").on, false);
    strictEqual(orbit.part("top").on, false);
    strictEqual(orbit.part("need").on, false);
    strictEqual(orbit.unmet(midOf.when), "module");
    strictEqual(orbit.unmet(topOf.when), "module");
    strictEqual(orbit.me.may(opMid, {}).yes, false);
    strictEqual(orbit.me.may(opTop, {}).yes, false);
    strictEqual(orbit.me.may(opNeed, {}).yes, false);
    await rejects(world.finish(orbit.me.call(opMid, {})), reason("off"));
    await rejects(world.finish(orbit.me.call(opTop, {})), reason("off"));
    await rejects(world.finish(orbit.me.call(opNeed, {})), reason("off"));
    strictEqual(stops, 1);
    deepStrictEqual(gifts.at(-1), []);

    await device.close();
    const reopened = await device.open();
    strictEqual(reopened.part("base").on, false);
    strictEqual(reopened.part("mid").on, false);
    strictEqual(reopened.part("top").on, false);
    strictEqual(reopened.part("need").on, false);

    await world.finish(reopened.me.call(switchModule, { module: "top", on: false, for: "device" }, { press: reopened.press() }));
    await world.finish(reopened.me.call(switchModule, { module: "base", on: true, for: "device" }, { press: reopened.press() }));
    await world.finish(reopened.still());
    strictEqual(reopened.part("base").on, true);
    strictEqual(reopened.part("mid").on, true);
    strictEqual(reopened.part("need").on, true);
    strictEqual(reopened.part("top").on, false);
    strictEqual((await world.finish(reopened.me.call(opMid, {}))).out, "mid");
    await rejects(world.finish(reopened.me.call(opTop, {})), reason("off"));

    await world.finish(reopened.me.call(switchModule, { module: "top", on: true, for: "device" }, { press: reopened.press() }));
    await world.finish(reopened.still());
    strictEqual(reopened.part("top").on, true);
    strictEqual((await world.finish(reopened.me.call(opTop, {}))).out, "top");
    await device.close();
  }
});

test("rings through when.module or needs are refused with the names in the ring while diamonds and missing optional prerequisites stay valid", async () => {
  const empty = (id: string, extra: Record<string, unknown> = {}): Module => {
    const of = contract({ id, ...extra } as never);
    return { of, load: async () => ({ default: implement(of, () => ({}) as never) }) };
  };
  const openModules = async (mods: Module[]) => {
    const world = new World(16), device = new Device(world, mods);
    return world.finish(Orbit.open(device.host(), mods, device.setup()));
  };

  await rejects(openModules([
    empty("alpha", { when: { module: { id: "beta" } } }),
    empty("beta", { when: { module: { id: "alpha" } } }),
  ]), (error: unknown) => {
    ok(reason("loop")(error));
    match(String(error), /alpha/);
    match(String(error), /beta/);
    return true;
  });

  await rejects(openModules([
    empty("entry", { when: { module: { id: "one" } } }),
    empty("one", { when: { module: { id: "two" } } }),
    empty("two", { when: { module: { id: "three" } } }),
    empty("three", { when: { module: { id: "one" } } }),
  ]), (error: unknown) => {
    ok(reason("loop")(error));
    match(String(error), /one/);
    match(String(error), /two/);
    match(String(error), /three/);
    ok(!String(error).includes("entry"), String(error));
    return true;
  });

  await rejects(openModules([
    empty("left", { needs: [{ id: "right" }] }),
    empty("right", { when: { module: { id: "left" } } }),
  ]), (error: unknown) => {
    ok(reason("loop")(error));
    match(String(error), /left/);
    match(String(error), /right/);
    return true;
  });

  await rejects(openModules([
    empty("solo-ring", { when: { module: { id: "solo-ring" } } }),
  ]), (error: unknown) => {
    ok(reason("loop")(error));
    match(String(error), /solo-ring/);
    return true;
  });

  const base = empty("base"), left = empty("left", { needs: [base.of] }), right = empty("right", { when: { module: base.of } });
  const tip = empty("tip", { needs: [left.of], when: { module: right.of } });
  const orphan = empty("orphan", { when: { module: { id: "absent" } } });
  const world = new World(17), device = new Device(world, [orphan, tip, right, left, base]);
  const orbit = await device.open();
  strictEqual(orbit.part("tip").on, true);
  strictEqual(orbit.part("orphan").on, false);
  strictEqual(orbit.unmet(orphan.of.when), "module");
  await world.finish(orbit.me.call(switchModule, { module: "base", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  strictEqual(orbit.part("tip").on, false);
  await device.close();
});

test("a dependent module declared first loses and regains its ribbon sign and command when its prerequisite switches off and back on", async () => {
  let attempts = 0;
  const prerequisite = contract({ id: "notebook", when: { workspace: "solo", device: "computer" } });
  const prerequisiteMod: Module = {
    of: prerequisite,
    load: async () => {
      if (++attempts === 2) throw new Error("transitory start failure");
      return { default: implement(prerequisite, () => ({})) };
    },
  };
  const act = operation({
    id: "linked.act", feature: "linked.f", does: "read", agent: "may",
    name: words("Linked action"), what: words("Linked action"), input: shape({}),
  });
  const dependent = contract({
    id: "linked", when: { module: prerequisite }, operations: { act },
    gives: [command(act), way("ribbon", act)],
  });
  const dependentMod: Module = {
    of: dependent,
    load: async () => ({ default: implement(dependent, () => ({ operations: { act: () => undefined } })) }),
  };
  const list = [dependentMod, prerequisiteMod];
  const world = new World(18), device = new Device(world, list);
  const orbit = await world.finish(Orbit.open(device.host(), list, { ...device.setup(), environment: { device: "computer" } }));
  let current: string[] = [];
  orbit.me.items(ways, items => { current = items.map(item => `${item.data.kind}:${item.id}`).sort(); });
  await world.run();
  await world.finish(orbit.part("notebook").start());
  deepStrictEqual(current, ["command:linked.act", "ribbon:linked.act"]);
  strictEqual(orbit.me.may(act, {}).yes, true);

  await world.finish(orbit.me.call(switchModule, { module: "notebook", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  deepStrictEqual(current, []);
  strictEqual(orbit.me.may(act, {}).yes, false);

  await world.finish(orbit.me.call(switchModule, { module: "notebook", on: true, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.part("notebook").start().catch(() => undefined));
  await world.finish(orbit.still());
  strictEqual(orbit.part("notebook").state, "failed");
  deepStrictEqual(current, ["command:linked.act", "ribbon:linked.act"]);
  strictEqual(orbit.me.may(act, {}).yes, true);

  orbit.retry("notebook");
  await world.finish(orbit.part("notebook").start());
  await world.finish(orbit.still());
  strictEqual(orbit.part("notebook").state, "running");
  deepStrictEqual(current, ["command:linked.act", "ribbon:linked.act"]);
  strictEqual(orbit.me.may(act, {}).yes, true);
  await world.finish(orbit.close());
});
