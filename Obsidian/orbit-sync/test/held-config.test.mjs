import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";

const require = createRequire(import.meta.url);
const { HeldConfig, HELD_FILE, nextStep } = require("../src/held-config");
const { GitRecords } = require("../src/git-records");
const [OLD, NEW, NEWER, OTHER] = ["a", "b", "c", "d"].map(letter => letter.repeat(40));
const MAIN = ".obsidian/plugins/tasks/main.js", APP = ".obsidian/app.json", RECORD = `.git/${HELD_FILE}`;
const entry = (reason, extra = {}) => ({ head: NEW, disk: OLD, reason, ...extra });

function device({ disk = createMemoryDisk(), shared = new Set() } = {}) {
  const failures = [], events = [];
  const records = new GitRecords({ fs: disk.fs.promises, at: rel => disk.at(`.git/${rel}`), now: () => Date.parse("2026-12-01T08:00:00Z"), log: (level, event, data) => events.push([level, event, data]) });
  const record = new HeldConfig({
    shared, read: (rel, parse) => records.open(rel, parse), write: (rel, value) => records.write(rel, value),
    failed: what => failures.push(what), lost: () => events.push("lost"),
  });
  return { record, disk, shared, failures, events, saved: () => JSON.parse(disk.text(RECORD)), aside: () => disk.paths().filter(name => name.startsWith(`${RECORD}.unreadable-`)) };
}

describe("the record of the files that this device keeps back", () => {
  it("is there again after a restart, with the build that ran before an update", async () => {
    const first = device();
    await first.record.open();
    first.record.remember(MAIN, OLD);
    first.record.remember(MAIN, NEWER);
    await first.record.put([[MAIN, entry("manifest")], [APP, entry("unverified", { found: true })]]);
    const second = device({ disk: first.disk });
    await second.record.open();
    const { at, ...kept } = second.record.get(MAIN);
    assert.deepEqual(kept, entry("manifest"));
    assert.equal(second.record.get(APP).found, true);
    assert.equal(second.record.ran.get(MAIN), OLD, "the build that ran, not the one of a later pull");
    assert.deepEqual([...second.shared].sort(), [APP, MAIN], "a build of this window that knows only the shared set holds them too");
  });

  it("is written again at the next look when a write failed, and forgets nothing meanwhile", async () => {
    const { record, disk, failures, saved } = device();
    await record.open();
    disk.faults.fail("writes", { path: /held-config/, code: "EACCES" });
    await assert.rejects(record.put([[MAIN, entry("load-failed")]]), { code: "EACCES" });
    assert.deepEqual([disk.exists(RECORD), failures], [false, ["write"]]);
    await record.refresh();
    assert.equal(record.has(MAIN), true);
    assert.ok(saved().paths[MAIN]);
  });

  it("does not claim a hold is durable when the writer returns false", async () => {
    const { record } = device();
    await record.open();
    record.write = async () => false;
    await assert.rejects(record.put([[MAIN, entry("waiting")]]));
    assert.equal(record.unsaved, true);
  });

  it("remembers a missing stylesheet through a restart, but never remembers an unknown file as missing", async () => {
    const { record, disk } = device();
    await record.open();
    const css = ".obsidian/plugins/tasks/styles.css";
    record.remember(css, "");
    record.remember(MAIN, undefined);
    await record.save();
    const next = device({ disk }).record;
    await next.open();
    assert.deepEqual([...next.ran], [[css, ""]]);
  });

  it("follows what another Orbit Sync of the same vault wrote", async () => {
    const first = device(), second = device({ disk: first.disk });
    await first.record.open();
    await first.record.put([[MAIN, entry("waiting")]]);
    await second.record.open();
    await second.record.drop([MAIN]);
    await first.record.refresh();
    assert.equal(first.record.has(MAIN), false);
    assert.equal(first.shared.has(MAIN), false);
  });

  it("is flushed to the disk before it takes its name", async () => {
    const { record, disk } = device();
    await record.open();
    await record.put([[MAIN, entry("manifest")]]);
    const steps = disk.log.filter(step => [step.path, step.to].some(name => name?.startsWith(RECORD))).map(step => step.op);
    assert.ok(steps.indexOf("handle.sync") > steps.indexOf("writeFile") && steps.indexOf("handle.sync") < steps.indexOf("rename"), steps.join(", "));
  });

  it("stays as it is while the disk cannot read it, says so, and is followed again at the next look", async () => {
    const { record, disk, failures, saved, aside } = device();
    await record.open();
    await record.put([[MAIN, entry("manifest")]]);
    disk.faults.fail("readFile", { path: RECORD, times: 3, code: "EBUSY" });
    await assert.rejects(record.refresh(), { code: "EBUSY" });
    assert.deepEqual([record.has(MAIN), failures], [true, ["read"]]);
    await assert.rejects(record.drop([MAIN]));
    assert.ok(record.has(MAIN) && saved().paths[MAIN]);
    await record.refresh();
    await record.drop([MAIN]);
    assert.deepEqual([saved().paths, aside()], [{}, []]);
  });

  for (const [how, damaged] of [["empty", ""], ["cut short", '{"schema":1,"pa'], ["full of zeros", "\0".repeat(64)], ["of another format", '{"schema":2,"paths":{}}'], ["without its list", '{"schema":1}']]) {
    it(`that is ${how} is set aside once with a line in the diagnostics, and the device goes on as without one`, async () => {
      const { record, disk, failures, events, aside } = device({ disk: createMemoryDisk({ [RECORD]: damaged }), shared: new Set([MAIN]) });
      await record.open();
      assert.deepEqual([failures, record.known, record.left], [[], false, [MAIN]]);
      const [name] = aside();
      assert.deepEqual([aside().length, disk.text(name), disk.exists(RECORD)], [1, damaged, false]);
      assert.deepEqual(events, [["warn", "sync.record-set-aside", { file: RECORD, kept: name }], "lost"]);
      await record.put([[APP, entry("unverified")]]);
      await record.refresh();
      assert.deepEqual([record.has(APP), aside().length, events.length], [true, 1, 2]);
    });
  }

  it("that is damaged while Obsidian runs is written again from what this device still knows", async () => {
    const { record, disk, events, saved, aside } = device();
    await record.open();
    await record.put([[MAIN, entry("manifest")]]);
    events.length = 0;
    disk.outside.write(RECORD, "");
    await record.refresh();
    assert.ok(record.has(MAIN) && saved().paths[MAIN]);
    assert.deepEqual([aside().length, events.includes("lost")], [1, false]);
  });

  it("that is missing means that nothing has been checked yet, once in each start", async () => {
    const { record, disk, events } = device();
    await record.open();
    await record.refresh();
    assert.deepEqual([events, record.known], [["lost"], false]);
    await record.save();
    const next = device({ disk });
    await next.record.open();
    assert.deepEqual([next.events, next.record.known], [[], true]);
  });

  it("stays where it is when it is damaged but cannot be set aside yet", async () => {
    const { record, disk, failures, aside } = device({ disk: createMemoryDisk({ [RECORD]: "" }) });
    disk.faults.fail("rename", { path: RECORD, code: "EBUSY" });
    await record.open();
    assert.deepEqual([failures, disk.text(RECORD), record.blocked], [["read"], "", "read"]);
    await record.refresh();
    assert.deepEqual([aside().length, record.blocked], [1, ""]);
  });

  it("goes on holding a file whose entry it does not understand, until that file has been judged again", async () => {
    const strange = { head: NEW, disk: OLD, reason: "a reason of a later build" }, paths = { [MAIN]: strange, [APP]: entry("unverified") };
    const { record, disk, shared, failures, saved } = device({ disk: createMemoryDisk({ [RECORD]: JSON.stringify({ schema: 1, paths, pending: { "b.css": "no commit" } }) }) });
    await record.open();
    assert.deepEqual([failures, record.list().map(([path]) => path), record.left, record.pending.get("b.css")], [[], [APP], [MAIN], ""]);
    await record.drop([APP]);
    assert.deepEqual([saved().paths, shared.has(MAIN)], [{ [MAIN]: strange }, true]);
    await record.settleLeft([MAIN], []);
    assert.deepEqual([saved().paths, shared.has(MAIN), record.left], [{}, false, []]);
    const again = device({ disk });
    await again.record.open();
    assert.deepEqual([again.record.known, again.record.left], [true, []]);
  });

  it("names the paths that a build without this record left in the window, and does not hold them unseen", async () => {
    const { record } = device({ shared: new Set([MAIN]) });
    await record.open();
    assert.deepEqual([record.left, record.has(MAIN), record.known], [[MAIN], false, false]);
  });
});

const PASSES = { passes: true }, UNREADABLE = { unverifiable: true }, FORGED = { reason: "untrusted", publish: true }, UNSURE = { reason: "untrusted" }, UNLISTED = { reason: "manifest" };
const facts = (extra = {}) => ({ head: NEW, disk: OLD, build: true, ...extra });

describe("what happens to a file that is kept back", () => {
  const cases = [
    ["a maintainer's device keeps the build whose update the plugin list does not name yet", entry("manifest"), { own: true, verdict: UNLISTED }, "keep"],
    ["the hold ends when the plugin list names the update", entry("manifest"), { verdict: PASSES }, "accept"],
    ["a file held after one unreadable read is taken once its author can be checked", entry("unverified"), { build: false, own: true, verdict: PASSES }, "accept"],
    ["and is held while it still cannot", entry("unverified"), { build: false, own: true, verdict: UNREADABLE }, "keep"],
    ["a forged version that a crash left on the disk goes away again", entry("untrusted"), { disk: NEW, verdict: UNSURE }, "restore"],
    ["an update that does not load stays away while the team has no other", entry("load-failed", { app: "1.15.1" }), { app: "1.15.1" }, "keep"],
    ["and is tried again with another Obsidian", entry("load-failed", { app: "1.15.1" }), { app: "1.16.0", verdict: PASSES }, "accept"],
    ["or when the next update arrives", entry("load-failed", { app: "1.15.1" }), { app: "1.15.1", head: NEWER, verdict: PASSES }, "accept"],
    ["a maintainer's own install over a kept build goes out", entry("manifest"), { own: true, disk: OTHER, verdict: UNLISTED }, "forget"],
    ["a maintainer's change on top of a kept setting is merged with the team's newer one", entry("unverified"), { own: true, build: false, disk: OTHER, verdict: PASSES }, "merge"],
    ["a maintainer's device publishes the maintainers' version over a member's change", entry("untrusted"), { own: true, verdict: FORGED }, "publish"],
    ["but not while the author may be a maintainer", entry("untrusted"), { own: true, verdict: UNSURE }, "keep"],
    ["a member's change of a kept setting waits for the ordinary undo", entry("unverified"), { build: false, disk: OTHER, verdict: PASSES }, "forget"],
    ["a verdict that has changed is worked out again", entry("unverified"), { verdict: UNSURE }, "judge"],
    ["an install made while the account is not known yet is left alone", entry("manifest"), { own: null, disk: OTHER, verdict: UNLISTED }, "keep"],
    ["and so is a changed setting", entry("unverified"), { own: null, build: false, disk: OTHER, verdict: PASSES }, "keep"],
    ["while a refused version on the disk goes away also then", entry("untrusted"), { own: null, disk: NEW, verdict: FORGED }, "restore"],
    ["and nothing is published", entry("untrusted"), { own: null, verdict: FORGED }, "keep"],
  ];
  for (const [title, kept, given, step] of cases) it(title, () => assert.equal(nextStep(kept, facts(given)), step));

  it("no combination publishes a kept version by accident, overwrites a maintainer's own change or leaves a refused version on the disk", () => {
    let seen = 0;
    for (const reason of ["untrusted", "manifest", "unverified", "load-failed", "waiting"]) for (const found of [false, true]) for (const own of [false, true, null]) for (const build of [false, true])
      for (const head of [NEW, NEWER, OLD, ""]) for (const disk of [OLD, NEW, NEWER, OTHER, ""]) for (const verdict of [PASSES, UNREADABLE, FORGED, UNSURE, UNLISTED]) {
        const kept = entry(reason, found ? { found } : {}), step = nextStep(kept, { head, disk, own, build, verdict }), at = JSON.stringify({ reason, found, own, build, head: head[0], disk: disk[0], verdict, step });
        const stands = head === NEW && ["load-failed", "waiting"].includes(reason), atHead = disk === head, ours = !found && disk === OLD;
        seen += 1;
        if (ours && !atHead) assert.ok(step === "keep" || step === "judge" || (step === "accept" && verdict.passes && !stands) || (step === "publish" && own && verdict.publish && reason === "untrusted"), at);
        if (step === "accept") assert.ok(verdict.passes && !stands, at);
        if (own && !ours && !atHead) assert.ok(["forget", "keep", "merge"].includes(step), at);
        if (own === null && !ours && !atHead) assert.equal(step, "keep", at);
        if (!found && atHead && !ours && !(verdict.passes && !stands)) assert.ok(["restore", "judge"].includes(step), at);
        if (found) assert.ok(!["restore", "publish", "merge"].includes(step), at);
      }
    assert.equal(seen, 6000);
  });
});
