import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Divergence, JoinConflicts } from "../../../../src/contracts/conflict.ts";
import type { Guard } from "../../../../src/contracts/guard.ts";
import { simpleGuard } from "./simple-guard.ts";
import { shared, type Setup, type Side } from "./two.ts";

const path = "Plan.txt";
const secret = "Private.txt";
const encode = (words: string) => new TextEncoder().encode(words);
const words = (bytes: Uint8Array | null) => bytes && new TextDecoder().decode(bytes);
const hold = ({ path }: Divergence) => ({ path, hold: "clash" as const });
const options = (plan: JoinConflicts, guard: Guard = simpleGuard): Setup => ({
  guard,
  async join(batch, signal, turn) {
    const results = await plan(batch, signal, turn);
    return Promise.all(results.map(async result => {
      if ("hold" in result || await turn?.land(result.path, result.bytes)) return result;
      return { path: result.path, hold: "clash" as const };
    }));
  },
});

async function pair(t: TestContext, join: JoinConflicts, guard = simpleGuard) {
  const repo = await shared(t, { [path]: "original", [secret]: "before" });
  const left = await repo.add("Lin");
  const right = await repo.add("Bo", options(join, guard));
  await left.now();
  await right.now();
  assert.equal(await right.read(path), "original");
  return { repo, left, right };
}

test("a remote deletion and a local edit reach review as distinct alternatives, never raw send or take", { tags: ["sync.merge-text", "sync.conflict-records"] }, async t => {
  const seen: Divergence[] = [];
  const { repo, left, right } = await pair(t, async batch => { seen.push(...batch); return batch.map(hold); });
  await left.remove(path);
  await left.now();
  assert.equal(await repo.there(path), null);
  await right.write(path, "not deleted here");
  await right.now();
  const clash = seen.find(item => item.path === path);
  assert.ok(clash);
  assert.deepEqual([words(clash.base), words(clash.ours.bytes), words(clash.theirs.bytes)], ["original", "not deleted here", null]);
  assert.equal(await right.read(path), "not deleted here");
  assert.equal(await repo.there(path), null);
  assert.equal(right.carrier.choices(path)?.actions.length ?? 0, 0);
});

test("a word typed while comparison is saving cannot be overwritten or published from the old snapshot", { tags: ["sync.merge-text", "sync.conflict-records"] }, async t => {
  let device: Side, changed = false;
  const { repo, left, right } = await pair(t, async batch => {
    if (changed || !batch.some(item => item.path === path)) return batch.map(hold);
    changed = true;
    await device.write(path, "local + 刚输入");
    return batch.map(item => item.path === path ? { path, bytes: encode("local + remote"), records: [] } : hold(item));
  });
  device = right;
  await left.write(path, "remote");
  await left.now();
  await right.write(path, "local");
  await right.now();
  assert.ok(changed);
  assert.equal(await right.read(path), "local + 刚输入");
  assert.equal(await repo.there(path), "remote");
});

test("a going-only restriction is applied before the joining callback sees either side", { tags: ["sync.merge-text", "sync.conflict-records"] }, async t => {
  let restricted = false;
  const offered: string[] = [];
  const guard: Guard = {
    ...simpleGuard, get generation() { return Number(restricted); },
    async going(files, signal, logs) {
      const holds = new Map(await simpleGuard.going(files, signal, logs));
      if (restricted && files.some(file => file.path === secret)) holds.set(secret, "private");
      return holds;
    },
  };
  const { repo, left, right } = await pair(t, async batch => {
    offered.push(...batch.map(item => item.path));
    return batch.map(hold);
  }, guard);
  await left.write(path, "remote");
  await left.write(secret, "published earlier");
  await left.now();
  restricted = true;
  await right.write(path, "local");
  await right.write(secret, "not for sharing");
  await right.now();
  assert.ok(offered.includes(path));
  assert.ok(!offered.includes(secret));
  assert.equal(await right.read(secret), "not for sharing");
  assert.equal(await repo.there(secret), "published earlier");
});

test("after a held comparison and a restart the original common bytes still reach the joiner", { tags: ["sync.merge-text", "sync.conflict-records"] }, async t => {
  let first = false;
  const { repo, left, right } = await pair(t, async batch => {
    first ||= batch.some(item => item.path === path);
    return batch.map(hold);
  });
  await left.write(path, "remote");
  await left.now();
  await right.write(path, "local");
  await right.now();
  assert.ok(first);
  assert.equal(await right.read(path), "local");
  await right.stop();
  const replay: Divergence[] = [];
  const back = await repo.open("Bo", options(async batch => {
    replay.push(...batch);
    return batch.map(item => item.path === path ? { path, bytes: encode("combined"), records: [] } : hold(item));
  }));
  await back.now();
  const found = replay.find(item => item.path === path);
  assert.ok(found);
  assert.deepEqual([words(found.base), words(found.ours.bytes), words(found.theirs.bytes)], ["original", "local", "remote"]);
  assert.equal(await back.read(path), "combined");
  assert.equal(await repo.there(path), "combined");
});
