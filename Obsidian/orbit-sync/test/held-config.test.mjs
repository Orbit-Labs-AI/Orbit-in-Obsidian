import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { HeldConfig, HELD_FILE, nextStep } = createRequire(import.meta.url)("../src/held-config");
const [OLD, NEW, NEWER, OTHER] = ["a", "b", "c", "d"].map(letter => letter.repeat(40));
const MAIN = ".obsidian/plugins/tasks/main.js", APP = ".obsidian/app.json";
const entry = (reason, extra = {}) => ({ head: NEW, disk: OLD, reason, ...extra });

function device({ files = new Map(), shared = new Set() } = {}) {
  const failures = [], fault = { write: false, read: false };
  const record = new HeldConfig({
    shared,
    read: async rel => (fault.read ? { unreadable: true } : files.has(rel) ? { value: JSON.parse(files.get(rel)) } : { missing: true }),
    write: async (rel, value) => { if (fault.write) throw Object.assign(new Error("EACCES"), { code: "EACCES" }); files.set(rel, JSON.stringify(value)); },
    failed: what => failures.push(what),
  });
  return { record, files, shared, failures, fault };
}

describe("the record of the files that this device keeps back", () => {
  it("is there again after a restart, with the build that ran before an update", async () => {
    const first = device();
    await first.record.open();
    first.record.remember(MAIN, OLD);
    first.record.remember(MAIN, NEWER);
    await first.record.put([[MAIN, entry("manifest")], [APP, entry("unverified", { found: true })]]);
    const second = device({ files: first.files });
    await second.record.open();
    const { at, ...kept } = second.record.get(MAIN);
    assert.deepEqual(kept, entry("manifest"));
    assert.equal(second.record.get(APP).found, true);
    assert.equal(second.record.ran.get(MAIN), OLD, "the build that ran, not the one of a later pull");
    assert.deepEqual([...second.shared].sort(), [APP, MAIN], "a build of this window that knows only the shared set holds them too");
  });

  it("is written again at the next look when a write failed, and forgets nothing meanwhile", async () => {
    const { record, files, failures, fault } = device();
    await record.open();
    fault.write = true;
    await assert.rejects(record.put([[MAIN, entry("load-failed")]]), { code: "EACCES" });
    assert.deepEqual([files.size, failures], [0, ["write"]]);
    fault.write = false;
    await record.refresh();
    assert.equal(record.has(MAIN), true);
    assert.ok(JSON.parse(files.get(HELD_FILE)).paths[MAIN]);
  });

  it("does not claim a hold is durable when the writer returns false", async () => {
    const { record } = device();
    await record.open();
    record.write = async () => false;
    await assert.rejects(record.put([[MAIN, entry("waiting")]]));
    assert.equal(record.unsaved, true);
  });

  it("remembers a missing stylesheet through a restart, but never remembers an unknown file as missing", async () => {
    const { record, files } = device();
    await record.open();
    const css = ".obsidian/plugins/tasks/styles.css";
    record.remember(css, "");
    record.remember(MAIN, undefined);
    await record.save();
    const next = device({ files }).record;
    await next.open();
    assert.deepEqual([...next.ran], [[css, ""]]);
  });

  it("follows what another Orbit Sync of the same vault wrote", async () => {
    const first = device(), second = device({ files: first.files });
    await first.record.open();
    await first.record.put([[MAIN, entry("waiting")]]);
    await second.record.open();
    await second.record.drop([MAIN]);
    await first.record.refresh();
    assert.equal(first.record.has(MAIN), false);
    assert.equal(first.shared.has(MAIN), false);
  });

  it("keeps what it holds when the file cannot be read, says so, and skips an entry it cannot understand", async () => {
    const { record, files, failures, fault } = device();
    await record.open();
    await record.put([[MAIN, entry("manifest")]]);
    fault.read = true;
    await assert.rejects(record.refresh());
    assert.deepEqual([record.has(MAIN), failures], [true, ["read"]]);
    await assert.rejects(record.drop([MAIN]));
    assert.ok(record.has(MAIN));
    assert.ok(JSON.parse(files.get(HELD_FILE)).paths[MAIN]);
    const paths = { [MAIN]: { ...entry("manifest"), disk: "no blob" }, [APP]: entry("unverified") };
    const other = device({ files: new Map([[HELD_FILE, JSON.stringify({ schema: 1, paths })]]) });
    await other.record.open();
    assert.deepEqual(other.record.list().map(([path]) => path), [APP]);
    const newer = device({ files: new Map([[HELD_FILE, JSON.stringify({ schema: 2, paths })]]) });
    await newer.record.open();
    assert.deepEqual([newer.record.known, newer.failures], [false, ["read"]]);
    assert.ok(files.has(HELD_FILE));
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
