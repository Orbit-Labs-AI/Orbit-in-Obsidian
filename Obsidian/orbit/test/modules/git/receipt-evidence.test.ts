import assert from "node:assert/strict";
import { test } from "node:test";
import type { SignedReceipt } from "../../../src/contracts/git-backup.ts";
import { receiptDevice, growingLog } from "./receipt-device.ts";

const vault = "1".repeat(64);
const other = "2".repeat(64);
const at = (day: number) => new Date(Date.UTC(2025, 0, day)).toISOString();

function proof(day: number, scope = vault): SignedReceipt {
  return {
    line: JSON.stringify({ vault: scope, commit: String(day).repeat(40), at: at(day), partial: day === 1 }),
    key: "computer-" + day, signature: "test-signature-" + day,
  };
}

test("a phone rechecks the trusted device and vault on every read, including after offline restart", async t => {
  const device = await receiptDevice(t, vault);
  const partial = proof(1);
  await device.receive([partial]);
  device.trust([partial]);
  const first = await device.status();
  assert.equal(first.local, null);
  assert.deepEqual(first.receipt, { at: at(1), partial: true });
  device.scope(null);
  assert.equal((await device.status()).receipt, null);
  device.scope(other);
  assert.equal((await device.status()).receipt, null);
  device.scope(vault);
  await device.restart();
  assert.deepEqual((await device.status()).receipt, first.receipt);
  device.trust([]);
  assert.equal((await device.status()).receipt, null);
});

test("a newer receipt from a different vault or an unverified computer cannot replace a local partial confirmation", async t => {
  const device = await receiptDevice(t, vault);
  const partial = proof(1), unrelated = proof(2, other), unverified = proof(3);
  device.trust([partial, unrelated]);
  await device.receive([unrelated, unverified]);
  assert.equal((await device.status()).receipt, null);
  await device.receive([partial]);
  assert.deepEqual((await device.status()).receipt, { at: at(1), partial: true });
  device.trust([partial, unrelated, unverified]);
  assert.deepEqual((await device.status()).receipt, { at: at(3), partial: false });
});

test("only the latest host proof is recorded and repeating a confirmation after restart never duplicates or rewrites it", async t => {
  const device = await receiptDevice(t, vault);
  const first = proof(1), second = proof(2);
  device.trust([first, second]);
  await device.record(null);
  assert.equal((await device.records()).length, 0);
  await device.record(first);
  await device.record(first);
  await device.restart();
  await device.record(first);
  assert.deepEqual(await device.records(), [first]);
  await device.record(second);
  await device.record(first);
  const saved = await device.records();
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.find(row => row.line === first.line), first);
  assert.deepEqual(saved.find(row => row.line === second.line), second);
});

test("receipt-only growth never creates an upload, but a shared edit in the same segment still goes", async t => {
  const log = await growingLog(t);
  await log.receipt(proof(1));
  assert.equal(await log.uploaded(), false);
  await log.edit();
  await log.receipt(proof(2));
  assert.equal(await log.uploaded(), true);
  await log.receipt(proof(3));
  assert.equal(await log.uploaded(), false);
  await log.receipt(proof(4));
  await log.edit();
  assert.equal(await log.uploaded(), true);
});
