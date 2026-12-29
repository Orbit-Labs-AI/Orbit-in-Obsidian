import { test } from "node:test";
import assert from "node:assert/strict";
import { checksum, type JoinConflicts } from "../../../../src/contracts/conflict.ts";
import { shared } from "./two.ts";
import { simpleGuard } from "./simple-guard.ts";

const path = "Plan.md";
const text = (b: Uint8Array | null) => b && Buffer.from(b).toString();

test("if recording fails after a landing, the old common version and both sides survive restart until the record exists", { tags: ["sync.conflict-records", "sync.merge-text"] }, async t => {
  const space = await shared(t);
  const events: string[] = [];
  let ready = false;
  const join: JoinConflicts = async ([entry], signal, turn) => {
    assert.ok(entry && turn);
    signal.throwIfAborted();
    events.push([text(entry.base), text(entry.ours.bytes), text(entry.theirs.bytes)].join("|"));
    assert.equal(await checksum(entry.ours.bytes!), entry.ours.sum);
    const bytes = Buffer.from("Together\n");
    if (!await turn.land(path, bytes)) return [{ path, hold: "busy" }];
    if (!ready) return [{ path, hold: "clash" }];
    return [{ path, bytes, records: ["conflict:meeting"] }];
  };
  const a = await space.add("A", { join }), b = await space.add("B");
  await a.now(); await b.now();
  await a.write(path, "Monday\n"); await b.write(path, "Tuesday\n");
  await b.now(); await a.now();
  assert.equal(await a.read(path), "Together\n");
  assert.equal(await space.there(path), "Tuesday");
  assert.equal(a.carrier.choices(path), null);
  assert.equal(a.carrier.place(path)?.why, "clash");
  await a.stop();
  ready = true;
  const reopened = await space.open("A", { join });
  await reopened.now();
  assert.deepEqual(events, ["one\n|Monday\n|Tuesday\n", "one\n|Monday\n|Tuesday\n"]);
  assert.equal(await space.there(path), "Together");
  assert.equal(reopened.carrier.place(path)?.at, "elsewhere");
});

test("a transient join hold retries, but a recorded clash waits for changed versions", { tags: ["sync.conflict-records"] }, async t => {
  const space = await shared(t);
  let attempts = 0;
  const a = await space.add("A", { async join() {
    attempts++;
    return [{ path, hold: "clash", ...(attempts === 1 && { retry: true as const }) }];
  } });
  const b = await space.add("B");
  await Promise.all([a.now(), b.now()]);
  await a.write(path, "mine");
  await b.write(path, "theirs");
  await b.now();
  await a.now();
  await a.now();
  await a.now();
  assert.equal(attempts, 2);
  assert.equal(a.carrier.place(path)?.why, "clash");
  await b.write(path, "theirs again");
  await b.now();
  await a.now();
  assert.equal(attempts, 3);
  assert.equal(await a.read(path), "mine");
});

for (const deleted of ["here", "there"]) {
  test("editing a note deleted " + deleted + " goes through both policies and the join, never one-sided delivery", { tags: ["sync.conflict-records", "sync.merge-text"] }, async t => {
    const space = await shared(t), events: string[] = [];
    const a = await space.add("A", {
      guard: { ...simpleGuard,
        async coming(files, signal) { if (files.some(item => item.path === path)) events.push("coming"); return simpleGuard.coming(files, signal); },
        async going(files, signal) { if (files.some(item => item.path === path)) events.push("going"); return simpleGuard.going(files, signal); },
      },
      async join([entry]) {
        events.push("join");
        assert.ok(entry);
        assert.equal(text(entry.base), "one\n");
        assert.equal(text(entry.ours.bytes), deleted === "here" ? null : "mine");
        assert.equal(text(entry.theirs.bytes), deleted === "there" ? null : "theirs");
        return [{ path, hold: "clash" }];
      },
    });
    const b = await space.add("B");
    await a.now(); await b.now();
    events.length = 0;
    if (deleted === "here") { await a.remove(path); await b.write(path, "theirs"); }
    else { await a.write(path, "mine"); await b.remove(path); }
    await b.now(); await a.now();
    assert.deepEqual(events, ["coming", "going", "join"]);
    assert.equal(await a.read(path), deleted === "here" ? null : "mine");
    assert.equal(await space.there(path), deleted === "there" ? null : "theirs");
    assert.equal(a.carrier.choices(path), null);
  });
}

test("a late edit at the landing point is never overwritten or sent as a completed join", { tags: ["sync.conflict-records", "sync.merge-text"] }, async t => {
  const space = await shared(t);
  const a = await space.add("A", {
    async join(_, __, turn) {
      await a.write(path, "changed since");
      const accepted = await turn!.land(path, Buffer.from("wrong"));
      assert.equal(accepted, false);
      return [{ path, hold: "clash" }];
    },
  });
  const b = await space.add("B");
  await a.now(); await b.now();
  await a.write(path, "mine"); await b.write(path, "shared"); await b.now(); await a.now();
  assert.equal(await a.read(path), "changed since");
  assert.equal(await space.there(path), "shared");
});
