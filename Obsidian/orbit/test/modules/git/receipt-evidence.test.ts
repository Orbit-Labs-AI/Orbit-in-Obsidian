import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  backupChanged, backupReceipts, backupStatus, gitDesk, gitParts, receiptScope, recordReceipt, type GitDesk, type SignedReceipt,
} from "../../../src/contracts/git-backup.ts";
import { identityModule, listDevices, removeDevice, trustDevice } from "../../../src/contracts/identity.ts";
import { contract, implement, offer, Orbit, type Module } from "../../../src/kernel/index.ts";
import { gitReceipts } from "../../../src/modules/git/receipts.ts";
import { backupProof, device } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { snapshot } from "../../../src/platform/desktop/git-backup/snapshot.ts";
import { Folder } from "../../../src/platform/desktop/git-carrier/folder.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { simpleGuard } from "../../platform/desktop/git-carrier/simple-guard.ts";
import { lab, openLocalGit } from "../../platform/desktop/git/lab.ts";

const vault = "vault-one", other = "vault-two";
const at = (day: number) => new Date(Date.UTC(2025, 0, day)).toISOString();
const git = contract({
  id: "git", operations: { backupStatus, recordReceipt }, collections: gitParts.collections,
  events: gitParts.events, signals: [backupChanged],
});
const entry: Module = { of: git, load: async () => ({ default: implement(git, context => ({ operations: gitReceipts(context) })) }) };
const identity: Module = { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") };

async function receiptDevice(t: TestContext, name: string, form: "computer" | "phone" = "computer") {
  let scope: string | null = vault, current: SignedReceipt | null = null;
  const disk = new Disk(), local = new Disk(), clock = new Time(), next = random(name.charCodeAt(0));
  const host = await device(projection()), proof = backupProof(() => scope, host);
  const desk = offer<Pick<GitDesk, "latest" | "status">>(gitDesk, {
    latest: () => current,
    status: () => ({ phase: "offline", cause: null, says: null, waiting: 1, held: 0, branch: null, separate: false, last: null }),
  });
  async function start() {
    const orbit = await Orbit.open({
      disk, local, clock, device: { id: host.id },
      hash: async value => hash(value), random: count => Array.from({ length: count }, () => next(10)).join(""),
    }, [identity, entry], {
      person: "person-" + name, workspace: { kind: "solo", name: "Notes" }, environment: { device: form },
      services: [...deviceServices(host, { name, form, called: "" }), offer(receiptScope, { current: proof.scope }),
        ...(form === "computer" ? [desk] : [])],
    });
    await orbit.caughtUp();
    await orbit.me.call(listDevices, {});
    await orbit.still();
    return orbit;
  }
  let orbit = await start();
  t.after(() => orbit.close());
  return {
    disk, key: host.key!,
    scope(id: string | null) { scope = id; },
    async restart() { await orbit.close(); orbit = await start(); },
    async receive(...devices: { disk: Disk }[]) {
      for (const sender of devices) for (const [path, bytes] of sender.disk.data) disk.data.set(path, bytes);
      disk.notify();
      await orbit.caughtUp();
      await orbit.still();
    },
    async trust(key: string, trusted: boolean) {
      const press = { press: orbit.press() };
      if (trusted) await orbit.me.call(trustDevice, { key }, press);
      else await orbit.me.call(removeDevice, { key }, press);
      await orbit.still();
    },
    async sign(day: number) {
      const line = JSON.stringify({ vault: await proof.scope(), commit: String(day).repeat(40), at: at(day), partial: day === 1 });
      const signed = await proof.sign(line);
      assert.ok(signed);
      return signed;
    },
    async record(receipt: SignedReceipt | null) {
      current = receipt;
      await orbit.me.call(recordReceipt, {});
      await orbit.still();
    },
    records: () => [...orbit.me.all(backupReceipts)].map(({ line, key, signature }) => ({ line, key, signature })),
    status: async () => (await orbit.me.call(backupStatus, {})).out,
  };
}

test("a phone rechecks the trusted device and vault on every read, including after offline restart", async t => {
  const pc = await receiptDevice(t, "office"), phone = await receiptDevice(t, "mobile", "phone");
  await pc.record(await pc.sign(1));
  await phone.receive(pc);
  await phone.trust(pc.key, true);
  const first = await phone.status();
  assert.equal(first.local, null);
  assert.deepEqual(first.receipt, { at: at(1), partial: true });
  phone.scope(null);
  assert.equal((await phone.status()).receipt, null);
  phone.scope(other);
  assert.equal((await phone.status()).receipt, null);
  phone.scope(vault);
  await phone.restart();
  assert.deepEqual((await phone.status()).receipt, first.receipt);
  await phone.trust(pc.key, false);
  assert.equal((await phone.status()).receipt, null);
});

test("a newer receipt from a different vault or an unverified computer cannot replace a local partial confirmation", async t => {
  const pc = await receiptDevice(t, "office"), laptop = await receiptDevice(t, "laptop");
  const phone = await receiptDevice(t, "mobile", "phone");
  pc.scope(other);
  await pc.record(await pc.sign(2));
  await laptop.record(await laptop.sign(3));
  await phone.receive(pc, laptop);
  await phone.trust(pc.key, true);
  assert.equal((await phone.status()).receipt, null);
  pc.scope(vault);
  await pc.record(await pc.sign(1));
  await phone.receive(pc);
  assert.deepEqual((await phone.status()).receipt, { at: at(1), partial: true });
  await phone.trust(laptop.key, true);
  assert.deepEqual((await phone.status()).receipt, { at: at(3), partial: false });
});

test("only the latest host proof is recorded and repeating a confirmation after restart never duplicates or rewrites it", async t => {
  const pc = await receiptDevice(t, "office");
  const first = await pc.sign(1), second = await pc.sign(2);
  await pc.record(null);
  assert.equal(pc.records().length, 0);
  await pc.record(first);
  await pc.record(first);
  await pc.restart();
  await pc.record(first);
  assert.deepEqual(pc.records(), [first]);
  await pc.record(second);
  await pc.record(first);
  const saved = pc.records();
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.find(row => row.line === first.line), first);
  assert.deepEqual(saved.find(row => row.line === second.line), second);
});

test("receipt-only growth never creates an upload, but a shared edit in the same segment still goes", async t => {
  const pc = await receiptDevice(t, "office");
  const { root, write } = await lab(t);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const source = { repo, folder: new Folder(root, repo.objectFormat, repo.folder, repo.common), guard: simpleGuard };
  let segment = "", n = 0, parent: string | null = null;
  function append(receipt?: SignedReceipt) {
    n++;
    segment += JSON.stringify({
      v: 1, act: "abcdefghijkl." + n, n, at: at(n), by: { person: "writer" }, device: "office", via: "ui",
      op: receipt ? "git.record-receipt" : "tasks.add",
      do: [{ in: receipt ? "git.receipts" : "tasks.entries", id: "item" + n, seen: [], set: receipt ?? { title: "item " + n } }],
    }) + "\n";
  }
  async function uploaded() {
    await write("Orbit-Ob/log/office/growing.jsonl", segment);
    const time = Date.parse(at(n));
    const batch = await snapshot(source, { parent, policy: null, at: time }, t.signal);
    if (!batch.pages.length) return false;
    assert.ok(await batch.approve());
    parent = await repo.build(parent, batch.pages, { author: { name: "Writer", email: "writer@example.invalid" }, at: time, message: "Notes" }, t.signal);
    assert.ok(parent);
    return true;
  }
  append(await pc.sign(1));
  assert.equal(await uploaded(), false);
  append();
  append(await pc.sign(2));
  assert.equal(await uploaded(), true);
  append(await pc.sign(3));
  assert.equal(await uploaded(), false);
  append(await pc.sign(4));
  append();
  assert.equal(await uploaded(), true);
});
