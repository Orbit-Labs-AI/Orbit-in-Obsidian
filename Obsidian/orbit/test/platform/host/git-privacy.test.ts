import assert from "node:assert/strict";
import { test } from "node:test";
import type { Host } from "../../../src/kernel/store/host.ts";
import { PrivateFolder } from "../../../src/kernel/store/private.ts";
import { Refusal } from "../../../src/kernel/store/schema.ts";
import { vaultPrivacy } from "../../../src/platform/host/privacy.ts";

const signal = AbortSignal.timeout(30_000);
const proof = (answer: "excluded" | "tracked" | "history" | "missing") => ({ privateFolderProof: async () => answer });
const refused = (error: unknown) => error instanceof Refusal && error.reason === "private";

function running(privacy: Host["privacy"], kind: "git" | "folder" = "git") {
  const disk = { read: async () => undefined, write: async () => {}, remove: async () => {} };
  const local = { read: async () => undefined, write: async () => {}, remove: async () => {} };
  return { host: { disk, local, clock: { now: () => 0 }, carrier: { kind }, privacy } as unknown as Host, disk, local };
}

test("a Git team keeps private work in the vault once Git proves the private folders are excluded", { tags: ["runtime.private-records"] }, async () => {
  const told: unknown[] = [];
  const { host, disk } = running(vaultPrivacy(proof("excluded"), () => "git", signal, words => told.push(words)));
  assert.equal(await new PrivateFolder(host, "ada").destination(), disk);
  assert.deepEqual(told, []);
});

test("a Git team without a proof, or with any other proof, writes nothing private", { tags: ["runtime.private-records"] }, async () => {
  for (const source of [undefined, proof("tracked"), proof("history"), proof("missing")]) {
    const { host } = running(vaultPrivacy(source, () => "git", signal, () => {}));
    await assert.rejects(new PrivateFolder(host, "ada").destination(), refused);
  }
});

test("a proof that fails is no proof", { tags: ["runtime.private-records"] }, async () => {
  const { host } = running(vaultPrivacy({ privateFolderProof: async () => { throw new Error("git is gone"); } }, () => "git", signal, () => {}));
  await assert.rejects(new PrivateFolder(host, "ada").destination(), refused);
});

test("Obsidian Sync keeps private work on this device even while Git backs the vault up", { tags: ["runtime.private-records"] }, async () => {
  const told: unknown[] = [];
  const { host, local } = running(vaultPrivacy(proof("excluded"), () => "obsidian-sync", signal, words => told.push(words)));
  assert.equal(await new PrivateFolder(host, "ada").destination(), local);
  assert.equal(told.length, 1);
});

test("Obsidian Sync switched on after start moves private work back to this device", { tags: ["runtime.private-records"] }, async () => {
  let method: string | undefined = "git";
  const told: unknown[] = [];
  const { host, disk, local } = running(vaultPrivacy(proof("excluded"), () => method, signal, words => told.push(words)));
  assert.equal(await new PrivateFolder(host, "ada").destination(), disk);
  method = "obsidian-sync";
  assert.equal(await new PrivateFolder(host, "ada").destination(), local);
  assert.equal(told.length, 1);
});

test("a vault that Git does not carry asks Git for nothing", { tags: ["runtime.private-records"] }, async () => {
  let asked = 0;
  const { host, local } = running(vaultPrivacy({ privateFolderProof: async () => { asked++; return "excluded" as const; } }, () => undefined, signal, () => {}), "folder");
  assert.equal(await new PrivateFolder(host, "ada").destination(), local);
  assert.equal(asked, 0);
});
