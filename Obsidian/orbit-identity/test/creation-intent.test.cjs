"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createClock } = require("../../orbit-testkit/clock.mjs");
const { createPageHost } = require("./helpers/page-host.cjs");

const path = "Notes/New.md";

async function setup(t, { split = null } = {}) {
  const clock = createClock(), tracked = new Set();
  const git = {
    execFile(cmd, args, opts, done) {
      assert.ok(args.includes("ls-files"));
      if (args.includes("--error-unmatch")) done(tracked.has(args.at(-1)) ? null : Object.assign(new Error("untracked"), { code: 1 }));
      else done(null, [...tracked].join("\0"));
    },
  };
  const h = createPageHost({ split, sandbox: { globals: clock.globals(), overrides: { "node:child_process": git } } });
  t.after(() => h.extension.dispose());
  await h.plugin.access.ready();
  h.extension.installAttribution();
  return { ...h, vault: h.app.vault, tracked, clock };
}

test("a note created while the journal is loading gets the full page properties when ready", async t => {
  const h = await setup(t);
  h.extension.ready = false;
  await h.vault.create(path, "Plan\n");
  await h.clock.advance(3100);
  assert.equal(h.disk.get(path), "Plan\n");
  h.extension.ready = true;
  await h.clock.advance(1500);
  const fm = h.properties(path);
  assert.equal(fm.Owner, "alice");
  assert.deepEqual(fm.Author, ["alice"]);
  for (const key of ["added", "updated", "Reviewer", "Agent", "Types"]) assert.ok(Object.hasOwn(fm, key), key);
  assert.equal(h.audits.length, 1);
  assert.equal(h.extension.localCreates.size, 0);
});

test("a local creation remains local when Sync commits it before the section is known", async t => {
  const split = { _loaded: false, api: { sectionOf: () => "human" } };
  const h = await setup(t, { split });
  await h.vault.create(path, "Plan\n");
  await h.clock.advance(1700);
  h.tracked.add(path);
  await h.clock.advance(5500);
  split._loaded = true;
  await h.clock.advance(1500);
  assert.equal(h.properties(path).Owner, "alice");
  assert.equal(h.audits.length, 1);
});

test("a delayed note never borrows proof from a tracked original or gives it to a changed page or to a name that was tracked before", async t => {
  const h = await setup(t), moved = "Notes/Moved.md", taken = "Notes/Taken.md", named = [];
  h.plugin.setIssue = (key, error) => { if (error) named.push(error.message.match(/Notes\/\w+\.md/)[0]); };
  h.extension.ready = false;
  h.tracked.add("Notes/Tracked.md").add(taken);
  await h.vault.rename(await h.vault.create("Notes/Tracked.md", "Tracked"), moved);
  await h.vault.rename(await h.vault.create("Notes/A.md", "A"), taken);
  await h.vault.create(path, "First");
  h.tracked.add(path);
  h.disk.set(path, "From Git");
  h.extension.ready = true;
  await h.clock.advance(3000);
  assert.deepEqual([moved, taken, path].map(p => h.disk.get(p)), ["Tracked", "A", "From Git"]);
  assert.deepEqual([h.audits.length, named.sort()], [0, [path, taken].sort()], "Orbit says which notes stay without properties");
});

test("a new note that gets its title while Orbit starts has its properties although Sync commits it under both names", async t => {
  const h = await setup(t), untitled = "Notes/Untitled.md";
  h.extension.ready = false;
  const file = await h.vault.create(untitled, "");
  await h.clock.advance(1200);
  h.tracked.add(untitled);
  await h.vault.rename(file, "Notes/Meeting.md");
  await h.clock.advance(1000);
  h.tracked.add("Notes/Meeting.md");
  await h.vault.rename(file, path);
  h.tracked.add(path);
  await h.clock.advance(2800);
  h.extension.ready = true;
  await h.clock.advance(1500);
  assert.deepEqual([h.properties(path).Owner, h.properties(path).Author, h.audits.map(entry => entry.path), h.issues], ["alice", ["alice"], [path], {}]);
});

test("a new note that is made while Sync writes the Git index has its properties although that very sync commits it", async t => {
  const h = await setup(t);
  h.disk.set(".git/index.lock", "");
  await h.vault.create(path, "Plan\n");
  await h.clock.advance(300);
  h.disk.delete(".git/index.lock");
  h.tracked.add(path);
  await h.clock.advance(1500);
  assert.deepEqual([h.properties(path).Owner, h.issues], ["alice", {}]);
});

test("a note that an import creates with a byte order mark gets its properties before the text, at once or when ready, and no mark in the middle", async t => {
  const h = await setup(t), [now, later] = ["Notes/Now.md", "Notes/Later.md"];
  await h.vault.create(now, "\uFEFFPlan\n");
  h.extension.ready = false;
  await h.vault.create(later, "\uFEFFPlan\n");
  h.tracked.add(later);
  h.extension.ready = true;
  await h.clock.advance(1600);
  for (const p of [now, later]) assert.deepEqual([h.properties(p).Owner, h.disk.get(p).split("---\n").at(-1), h.disk.get(p).includes("\uFEFF")], ["alice", "Plan\n", false], p);
});

test("a maintainer's normalization reaches a note with a byte order mark like any other", async t => {
  const h = createPageHost({ actor: "carol", files: { [path]: "\uFEFF---\norbit_author: alice\n---\nPlan\n" } });
  t.after(() => h.extension.dispose());
  const { totals } = await h.extension.normalizeAll({ dryRun: false });
  assert.deepEqual([totals.written, totals.skipped, h.properties(path).Author, h.disk.get(path).includes("\uFEFF")], [1, 0, ["alice"], false]);
});

test("the creation wait ends with the path in a status issue and the note untouched", async t => {
  const h = await setup(t);
  h.extension.ready = false;
  await h.vault.create(path, "Text");
  await h.clock.advance(20000);
  assert.equal(h.disk.get(path), "Text");
  assert.equal(h.extension.localCreates.size, 0);
  assert.equal(h.extension.timers.size, 0);
  assert.match(h.issues.attribution || "", /Notes\/New\.md/);
});

test("the status follows every note left without properties until it gets them or is deleted", async t => {
  const h = await setup(t), paths = () => (h.issues.attribution || "").match(/Notes\/\w+\.md/g)?.sort() || [];
  h.extension.ready = false;
  const one = await h.vault.create("Notes/One.md", "One"), two = await h.vault.create("Notes/Two.md", "Two");
  await h.clock.advance(20000);
  assert.deepEqual(paths(), [one.path, two.path]);
  h.extension.ready = true;
  await h.vault.create("Notes/Three.md", "Three");
  await h.clock.advance(3000);
  assert.deepEqual(paths(), [one.path, two.path]);
  await h.vault.rename(one, "Notes/First.md");
  await h.vault.process(two, text => text + " updated");
  await h.clock.advance(100);
  assert.deepEqual(paths(), [one.path, two.path]);
  await h.vault.process(one, text => "---\nAuthor: [alice]\nOwner: alice\n---\n" + text);
  await h.clock.advance(100);
  assert.deepEqual(paths(), [two.path]);
  await h.vault.delete(two);
  assert.equal(h.issues.attribution, undefined);
  assert.equal(h.disk.get(one.path), "---\nAuthor: [alice]\nOwner: alice\n---\nOne");
});

test("a delayed note already bearing its author needs no reminder, and an agent note needs just its dates", async t => {
  const h = await setup(t, { split: { api: { sectionOf: p => p.endsWith("Agent.md") ? "agent" : "human" } } });
  h.extension.ready = false;
  await h.vault.create(path, "---\nAuthor: [alice]\n---\nBody");
  const agent = await h.vault.create("Notes/Agent.md", "Body");
  await h.clock.advance(20000);
  assert.doesNotMatch(h.issues.attribution || "", /New\.md/);
  assert.match(h.issues.attribution || "", /Agent\.md/);
  await h.vault.process(agent, text => "---\nadded: 2026-12-01\nupdated: 2026-12-01\n---\n" + text);
  await h.clock.advance(100);
  assert.equal(h.issues.attribution, undefined);
});

test("a creation that loses permission while queued does not write or audit", async t => {
  const h = await setup(t);
  h.extension.ready = false;
  await h.vault.create(path, "First");
  h.extension.ready = true;
  const process = h.vault.process;
  h.vault.process = (file, change) => {
    h.plugin.access.can = () => ({ ok: false, reason: "protected", enforced: true });
    return process(file, change);
  };
  await h.clock.advance(3000);
  assert.equal(h.disk.get(path), "First");
  assert.equal(h.audits.length, 0);
});

test("typing in a new note that still waits for its properties never leaves it with the author alone", async t => {
  const h = await setup(t);
  h.extension.ready = false;
  const file = await h.vault.create(path, "");
  h.extension.ready = true;
  h.extension.episodes.set(file, { actor: "alice", baseline: "", applied: null, ended: true, changed: true });
  h.extension.queueContribution(file, 100);
  await h.clock.advance(3000);
  assert.equal(h.properties(path).Owner, "alice");
  assert.deepEqual(h.properties(path).Reviewer, ["alice"]);
});

test("a new note whose name reads as a Git pattern is not taken for a tracked note", async t => {
  const { execFileSync } = require("node:child_process"), fs = require("node:fs"), os = require("node:os");
  const base = fs.realpathSync(fs.mkdtempSync(require("node:path").join(os.tmpdir(), "orbit-new-note-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(base + "/Notes");
  fs.writeFileSync(base + "/Notes/a.md", "Tracked");
  for (const args of [["init", "-q"], ["add", "."]]) execFileSync("git", ["-C", base, ...args], { env: { PATH: process.env.PATH, HOME: base, GIT_CONFIG_NOSYSTEM: "1" } });
  const h = createPageHost({ base });
  t.after(() => h.extension.dispose());
  await h.plugin.access.ready();
  h.extension.installAttribution();
  await h.app.vault.create("Notes/[ab].md", "New");
  assert.equal(h.properties("Notes/[ab].md").Owner, "alice");
});
