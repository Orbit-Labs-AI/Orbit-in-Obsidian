import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  backupChanged, backupReceipts, backupStatus, gitDesk, gitParts, receiptScope, recordReceipt,
  type GitDesk, type SignedReceipt,
} from "../../../src/contracts/git-backup.ts";
import { identityModule, listDevices, removeDevice, trustDevice } from "../../../src/contracts/identity.ts";
import { contract, implement, offer, Orbit, type Module } from "../../../src/kernel/index.ts";
import { meet, Seat } from "../identity/seats.ts";
import { backupProof, device } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const git = contract({
  id: "git", operations: { backupStatus, recordReceipt }, collections: gitParts.collections,
  events: gitParts.events, signals: [backupChanged],
});
const entry: Module = { of: git, load: async () => {
  const { gitReceipts } = await import("../../../src/modules/git/receipts.ts");
  return { default: implement(git, context => ({ operations: gitReceipts(context) })) };
} };
const identity: Module = { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") };
const at = "2026-01-01T12:34:56.000Z";

test("a trusted device can attest a canonical backup without an envelope, not a delivery or an extended proof", { tags: ["git.live-backup", "identity.trust"] }, async t => {
  const pc = await Seat.at("Computer"), mobile = await Seat.at("Phone", "phone");
  t.after(async () => { await pc.orbit.close(); await mobile.orbit.close(); });
  await meet(pc, mobile);
  await mobile.press(trustDevice, { key: pc.host.key! });
  const host = await device(pc.secrets), proof = backupProof(() => "vault-id", host);
  const line = JSON.stringify({ vault: await proof.scope(), commit: "a".repeat(40), at, partial: false });
  const signed = (await proof.sign(line))!;
  assert.equal((await mobile.identity.verify("git-backup", signed)).ok, true);
  assert.equal((await mobile.identity.verify("delivery", await host.sign("delivery", line))).ok, false);
  const extra = await host.sign("git-backup", line.replace("}", ',"name":"other"}'));
  assert.equal((await mobile.identity.verify("git-backup", extra)).ok, false);
  await mobile.press(removeDevice, { key: pc.host.key! });
  assert.equal((await mobile.identity.verify("git-backup", signed)).ok, false);
});

async function machine(t: TestContext, form: "computer" | "phone", withIdentity = true) {
  const host = await device(projection()), disk = new Disk(), local = new Disk(), clock = new Time();
  const next = random(form === "computer" ? 123 : 456);
  let vault: string | null = "vault-id", current: SignedReceipt | null = null;
  const proof = backupProof(() => vault, host);
  const desk: GitDesk = {
    latest: () => current,
    status: () => ({ phase: "offline", cause: null, says: null, waiting: 1, held: 0, branch: null, separate: false, last: null }),
    use() { throw new Error("no recorder"); },
    async now() { throw new Error("no network"); },
    async confirm() { throw new Error("no setup"); },
    async review() { throw new Error("no setup"); },
    async worktrees() { throw new Error("no browsing"); },
    async saves() { throw new Error("no browsing"); },
    async excluded() { throw new Error("no browsing"); },
  };
  async function start() {
    const orbit = await Orbit.open({
      disk, local, clock, device: { id: host.id }, hash: async value => hash(value),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[next(36)]).join(""),
    }, withIdentity ? [identity, entry] : [entry], {
      person: "person-" + form, workspace: { name: "Vault", kind: "solo" }, environment: { device: form },
      services: [
        ...deviceServices(host, { name: form, form, called: "" }),
        offer(receiptScope, { current: proof.scope }), ...(form === "computer" ? [offer(gitDesk, desk)] : []),
      ],
    });
    await orbit.caughtUp();
    if (withIdentity) await orbit.me.call(listDevices, {});
    await orbit.still();
    return orbit;
  }
  let orbit = await start();
  t.after(() => orbit.close());
  return {
    host, disk, proof, get orbit() { return orbit; },
    async restart() { await orbit.close(); orbit = await start(); },
    status: async () => (await orbit.me.call(backupStatus, {})).out,
    switchTo(id: string | null) { vault = id; },
    async record(receipt: SignedReceipt | null) {
      current = receipt;
      return (await orbit.me.call(recordReceipt, {})).out.recorded;
    },
    async sign(partial: boolean, when = at) {
      const line = JSON.stringify({ vault: await proof.scope(), commit: "a".repeat(40), at: when, partial });
      return (await proof.sign(line))!;
    },
  };
}

test("record only the desk's exact proof, never echo it, and keep local progress separate from the newest verified time", { tags: ["git.live-backup"] }, async t => {
  const pc = await machine(t, "computer");
  assert.equal(await pc.record(null), false);
  const signed = await pc.sign(true);
  await assert.rejects(Promise.resolve(pc.orbit.me.call(recordReceipt, { line: signed.line })), { reason: "invalid" });
  assert.equal(await pc.record(signed), true);
  await pc.orbit.still();
  assert.equal(await pc.record(signed), false);
  assert.equal([...pc.orbit.me.all(backupReceipts)].length, 1);
  const status = await pc.status();
  assert.equal(status.local?.phase, "offline");
  assert.deepEqual(status.receipt, { at, partial: true });
  const newer = await pc.sign(false, "2026-01-02T13:00:00+04:00");
  await pc.record({ ...newer, signature: signed.signature });
  await pc.record(await pc.host.sign("delivery", newer.line));
  assert.deepEqual((await pc.status()).receipt, { at, partial: true });
  assert.equal(await pc.record(newer), true);
  assert.deepEqual((await pc.status()).receipt, { at: "2026-01-02T13:00:00+04:00", partial: false });
  pc.switchTo("different-id");
  assert.equal((await pc.status()).receipt, null);
  pc.switchTo(null);
  assert.equal((await pc.status()).receipt, null);
});

test("the phone needs a trusted signer for this vault after offline restart and forgets its time after revocation", { tags: ["git.live-backup"] }, async t => {
  const pc = await machine(t, "computer"), phone = await machine(t, "phone");
  assert.deepEqual(await phone.status(), { local: null, receipt: null });
  let arrivals = 0;
  phone.orbit.me.on(backupChanged, () => { arrivals++; });
  await pc.record(await pc.sign(true));
  await pc.orbit.still();
  for (const [path, value] of pc.disk.data) phone.disk.data.set(path, value);
  phone.disk.notify();
  await phone.orbit.caughtUp();
  await phone.orbit.still();
  assert.deepEqual(await phone.status(), { local: null, receipt: null });
  assert.ok(arrivals > 0);
  const key = pc.host.key!;
  await phone.orbit.me.call(trustDevice, { key }, { press: phone.orbit.press() });
  await phone.orbit.still();
  assert.deepEqual(await phone.status(), { local: null, receipt: { at, partial: true } });
  await phone.restart();
  assert.deepEqual((await phone.status()).receipt, { at, partial: true });
  let revocations = 0;
  phone.orbit.me.on(backupChanged, () => { revocations++; });
  await phone.orbit.me.call(removeDevice, { key }, { press: phone.orbit.press() });
  await phone.orbit.still();
  assert.ok(revocations > 0);
  assert.equal((await phone.status()).receipt, null);
});

test("receipt fields cannot be smuggled through a signed line or accepted in the absence of identity", { tags: ["git.live-backup"] }, async t => {
  const pc = await machine(t, "computer", false);
  const good = await pc.sign(false);
  const extra = good.line.replace("}", ',"address":"/not/public"}');
  assert.equal(await pc.record(await pc.host.sign("git-backup", extra)), false);
  assert.equal(await pc.record(good), true);
  assert.equal((await pc.status()).receipt, null);
  assert.equal([...pc.orbit.me.all(backupReceipts)].some(row => row.line.includes("public")), false);
});
