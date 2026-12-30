import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  collection, contract, flag, implement, key, Orbit, operation, shape, stopWaiting, text, writes,
  type Module,
} from "../../../src/kernel/index.ts";
import { Disk, hash, random, Time } from "./disk.ts";

const itemKey = key("secret");
const secrets = collection({
  id: "vault.secrets",
  feature: "vault.secrets",
  key: { id: itemKey },
  shownAs: "title",
  fields: { title: text(200) },
});
const createSecret = operation({
  id: "vault.create-secret",
  feature: "vault.secrets",
  does: "write",
  agent: "may",
  name: { en: "Create", zh: "创建" },
  what: { en: "Create", zh: "创建" },
  says: () => "Create",
  input: shape({ title: text(200), secret: flag() }),
  output: shape({ id: itemKey }),
  writes: [writes(secrets, { create: true })],
});
const editSecret = operation({
  id: "vault.edit-secret",
  feature: "vault.secrets",
  does: "write",
  agent: "may",
  name: { en: "Edit", zh: "编辑" },
  what: { en: "Edit", zh: "编辑" },
  says: () => "Edit",
  input: shape({ id: itemKey, title: text(200) }),
  writes: [writes(secrets, { fields: ["title"] })],
});
const vaultContract = contract({
  id: "vault",
  name: { en: "Vault", zh: "仓库" },
  collections: [secrets],
  operations: { createSecret, editSecret },
});
const vaultMod: Module = {
  of: vaultContract,
  load: async () => ({
    default: implement(vaultContract, () => ({
      operations: {
        createSecret: (tx, { title, secret }) => ({ id: tx.create(secrets, { title }, { private: secret }) }),
        editSecret: (tx, { id, title }) => tx.change(secrets, id, { title }),
      },
    })),
  }),
};

async function start(t: TestContext, seed: number) {
  const disk = new Disk(), local = new Disk(), clock = new Time(), pick = random(seed);
  const orbit = await Orbit.open({
    disk, local, clock,
    privacy: { git: async () => "excluded" as const, tell() {} },
    hash: async data => hash(data),
    random: length => Array.from({ length }, () => pick(36).toString(36)).join(""),
  }, [vaultMod], { person: "ada", workspace: { kind: "team", name: "Team" } });
  t.after(() => orbit.close());
  await orbit.caughtUp();
  await orbit.part("vault").start();
  return { orbit, disk };
}
const waitOn = (orbit: Orbit, id: string, title: string, missing: string, privateOnly: boolean) => orbit.store.commit({
  by: orbit.me.by,
  via: "window",
  op: editSecret.id,
  do: [{ in: secrets.id, id, seen: [missing], over: { title: [missing] }, set: { title } }],
}, undefined, undefined, privateOnly);
const bodies = (disk: Disk, prefix: string) => [...disk.data].filter(([path]) => path.startsWith(prefix)).map(([, body]) => body).join("");

test("store.stop-waiting on a private record keeps its skip act in the private log, and a shared record keeps it in the shared log", {
  tags: ["store.stop-waiting"],
}, async (t: TestContext) => {
  const { orbit, disk } = await start(t, 99);
  const priv = (await orbit.me.call(createSecret, { title: "private", secret: true })).out.id;
  const privMissing = "lostphone111.7";
  await waitOn(orbit, priv, "after-private-gap", privMissing, true);
  const skippedPrivate = await orbit.me.call(stopWaiting, { of: secrets.id, key: priv });
  assert.deepEqual(skippedPrivate.out.without, [privMissing]);
  assert.ok(skippedPrivate.act);
  await orbit.store.log.settle();
  assert.deepEqual([...disk.data.keys()].filter(path => path.startsWith("log/")), []);
  const privateBodies = bodies(disk, "private/log/");
  assert.ok(privateBodies.includes(skippedPrivate.act));
  assert.ok(privateBodies.includes(privMissing));

  const shared = (await orbit.me.call(createSecret, { title: "shared", secret: false })).out.id;
  const sharedMissing = "lostphone222.7";
  await waitOn(orbit, shared, "after-shared-gap", sharedMissing, false);
  const skippedShared = await orbit.me.call(stopWaiting, { of: secrets.id, key: shared });
  assert.deepEqual(skippedShared.out.without, [sharedMissing]);
  assert.ok(skippedShared.act);
  await orbit.store.log.settle();
  assert.ok(bodies(disk, "log/").includes(skippedShared.act));
  assert.ok(bodies(disk, "log/").includes(sharedMissing));
  assert.ok(!bodies(disk, "private/log/").includes(skippedShared.act));
  assert.ok(!bodies(disk, "private/log/").includes(sharedMissing));
});

test("a skip act committed straight to the store follows the privacy of the record it stops waiting for", {
  tags: ["store.stop-waiting"],
}, async (t: TestContext) => {
  const { orbit, disk } = await start(t, 100);
  const priv = (await orbit.me.call(createSecret, { title: "private", secret: true })).out.id;
  const privMissing = "lostphone333.7";
  await waitOn(orbit, priv, "after-private-gap", privMissing, true);
  assert.deepEqual(orbit.store.missing(secrets.id, priv), [privMissing]);
  const skippedPrivate = await orbit.store.commit({
    by: orbit.me.by, via: "window", op: stopWaiting.id, do: [], skips: [privMissing],
  });
  await orbit.store.log.settle();
  assert.deepEqual([...disk.data.keys()].filter(path => path.startsWith("log/")), []);
  assert.ok(bodies(disk, "private/log/").includes(skippedPrivate.act));
  assert.ok(bodies(disk, "private/log/").includes(privMissing));

  const shared = (await orbit.me.call(createSecret, { title: "shared", secret: false })).out.id;
  const sharedMissing = "lostphone444.7";
  await waitOn(orbit, shared, "after-shared-gap", sharedMissing, false);
  const skippedShared = await orbit.store.commit({
    by: orbit.me.by, via: "window", op: stopWaiting.id, do: [], skips: [sharedMissing],
  });
  await orbit.store.log.settle();
  assert.ok(bodies(disk, "log/").includes(skippedShared.act));
  assert.ok(bodies(disk, "log/").includes(sharedMissing));
  assert.ok(!bodies(disk, "private/log/").includes(skippedShared.act));
  assert.ok(!bodies(disk, "private/log/").includes(sharedMissing));
});
