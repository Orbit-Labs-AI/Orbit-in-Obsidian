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
