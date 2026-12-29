import assert from "node:assert/strict";
import { test } from "node:test";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { backUpNow, backupChanged, gitDesk, gitParts, listBackupHolds, recordReceipt, type GitChoice, type GitDesk, type Recording } from "../../../src/contracts/git-backup.ts";
import { contract, implement, offer, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { gitRuntime } from "../../../src/modules/git/runtime.ts";
import { Device, World } from "../../kit/world/world.ts";

test("the device starts the guarded recorder without opening a page, follows both settings and records each proof once", { tags: ["git.live-backup", "git.auto-cycle"] }, async t => {
  const git = contract({
    id: "git", settings: gitParts.settings, signals: [backupChanged],
    gives: gitParts.gives.filter(item => item.id === "git.boot"),
    operations: { backUpNow, listBackupHolds, recordReceipt }, collections: gitParts.collections,
  });
  let records = 0;
  const entry: Module = { of: git, load: async () => ({ default: implement(git, context => ({
    operations: { ...gitRuntime(context), recordReceipt() { records++; return { recorded: true }; } },
  })) }) };
  const uses: GitChoice[] = [];
  const state: Recording = { phase: "settled", branch: "orbit/history", held: 0, cause: null, waiting: 0, last: null, separate: false, says: null };
  let notify: (() => void) | undefined, life: AbortSignal | undefined;
  let latest: ReturnType<GitDesk["latest"]> = null;
  const desk: GitDesk = {
    use(choice, guard, changed, signal) { if (guard) uses.push(choice); notify = changed; life = signal; },
    status: () => state, latest: () => latest, async now() { return state; },
    async review() { throw new Error("no setup"); }, async confirm() { throw new Error("no confirmation"); },
    async saves() { throw new Error("no history"); }, async worktrees() { throw new Error("no worktrees"); },
    async excluded() { return { entries: [{ path: "held.md", why: "busy" }], next: null }; },
  };
  const world = new World(), device = new Device(world, [...modules.filter(({ of }) => ["access", "sync", "guard", "docmodel"].includes(of.id)), entry]);
  device.setup = () => ({ person: "me", workspace: { kind: "solo", name: "Vault" }, environment: { device: "computer" }, services: [offer(gitDesk, desk)] });
  const orbit = await device.open();
  t.after(async () => { await device.close(); assert.equal(life?.aborted, true); });
  orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  assert.equal(uses.at(-1)?.backup, false);
  const choose = async (backup: boolean) => {
    await world.finish(orbit.me.call(updateSettings, { set: { "git.backup": backup, "sync.git": !backup }, for: "device" }));
    await world.finish(orbit.still());
    assert.equal(uses.at(-1)?.backup, backup);
    assert.equal(uses.at(-1)?.sync, !backup);
  };
  await choose(true);
  assert.equal((await world.finish(orbit.me.call(backUpNow, {}))).out.branch, "orbit/history");
  assert.equal((await world.finish(orbit.me.call(listBackupHolds, {}))).out.entries[0]?.why, "busy");
  latest = { key: "key", signature: "proof", line: "signed" };
  notify!();
  await world.finish(orbit.still());
  notify!();
  await world.finish(orbit.still());
  assert.equal(records, 1);
  await choose(false);
});
