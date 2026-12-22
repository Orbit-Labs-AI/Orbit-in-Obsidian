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

test("a delayed note never borrows proof from a tracked original or gives it to a changed or renamed page", async t => {
  const h = await setup(t);
  h.extension.ready = false;
  h.tracked.add("Notes/Tracked.md");
  const tracked = await h.vault.create("Notes/Tracked.md", "Tracked");
  await h.vault.rename(tracked, "Notes/Moved.md");
  const renamed = await h.vault.create("Notes/A.md", "A");
  await h.vault.rename(renamed, "Notes/B.md");
  h.tracked.add("Notes/B.md");
  await h.vault.create(path, "First");
  h.tracked.add(path);
  h.disk.set(path, "From Git");
  h.extension.ready = true;
  await h.clock.advance(3000);
  assert.equal(h.disk.get("Notes/Moved.md"), "Tracked");
  assert.equal(h.disk.get("Notes/B.md"), "A");
  assert.equal(h.disk.get(path), "From Git");
  assert.equal(h.audits.length, 0);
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
