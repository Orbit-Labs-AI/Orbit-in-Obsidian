import assert from "node:assert/strict";
import { readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setupComputer, timerSettings, personActions } from "./setup-device.ts";

test("a changed destination invalidates a proposal and changing branch invalidates an approved backup", async t => {
  const pc = await setupComputer(t);
  const first = (await pc.review()).backup;
  assert.ok(first);
  await pc.git("remote", "set-url", "origin", pc.other);
  assert.equal(await pc.confirm("backup", first.version), false);
  assert.equal(await pc.approved(), null);
  await pc.git("remote", "set-url", "origin", pc.original);
  const fresh = (await pc.review()).backup;
  assert.ok(fresh);
  assert.equal(await pc.confirm("backup", fresh.version), true);
  assert.match((await pc.approved()) ?? "", /^[a-f0-9]{64}$/);
  await pc.git("switch", "-c", "writing");
  assert.equal(await pc.approved(), null);
});

test("a team member cannot substitute a different repository for the maintainer's destination", async t => {
  const pc = await setupComputer(t, { team: "member" });
  const approved = (await pc.review()).backup;
  assert.ok(approved);
  assert.equal(await pc.confirm("backup", approved.version), true);
  await pc.git("remote", "set-url", "origin", pc.other);
  assert.equal(await pc.approved(), null);
  const alternative = (await pc.review()).backup;
  if (alternative) assert.equal(await pc.confirm("backup", alternative.version), false);
  assert.equal(await pc.approved(), null);
});

test("an equal-size change to .gitignore after review wins even if its modification time is restored", async t => {
  const pc = await setupComputer(t);
  const path = join(pc.root, ".gitignore");
  writeFileSync(path, "# local\nfirst.md\n");
  const { atime, mtime } = statSync(path);
  const review = (await pc.review()).ignore;
  assert.ok(review);
  const later = "# local\nother.md\n";
  writeFileSync(path, later);
  utimesSync(path, atime, mtime);
  assert.equal(await pc.confirm("ignore", review.version), false);
  assert.equal(readFileSync(path, "utf8"), later);
});

test("review never writes and updating the managed ignore block preserves personal rules and the staged version", async t => {
  const pc = await setupComputer(t);
  const path = join(pc.root, ".gitignore");
  const personal = "# 本机规则\r\n照片/*\r\n!照片/公开.png\r\n";
  writeFileSync(path, personal);
  await pc.git("add", "--", ".gitignore");
  const staged = await pc.git("rev-parse", ":.gitignore");
  const before = (await pc.review()).ignore;
  assert.ok(before);
  assert.equal(readFileSync(path, "utf8"), personal);
  assert.equal(await pc.confirm("ignore", before.version), true);
  const installed = readFileSync(path, "utf8");
  assert.ok(installed.includes(personal));
  assert.notEqual(installed, personal);
  assert.equal(await pc.git("rev-parse", ":.gitignore"), staged);
});

test("a new lock at the reviewed name is left alone even when it carries identical bytes", async t => {
  const pc = await setupComputer(t);
  const path = join(pc.root, ".git", "index.lock");
  const old = new Date(Date.now() - 11 * 60_000);
  writeFileSync(path, "owned");
  utimesSync(path, old, old);
  const review = (await pc.review()).lock;
  assert.ok(review);
  renameSync(path, path + ".previous");
  writeFileSync(path, "owned");
  utimesSync(path, old, old);
  assert.equal(await pc.confirm("lock", review.version), false);
  assert.equal(readFileSync(path, "utf8"), "owned");
});

test("an interrupted takeover restores all five old timers and preserves an unrelated preference", async t => {
  const pc = await setupComputer(t);
  const timers = await timerSettings(pc);
  const prior = timers.read();
  await timers.takeOver();
  assert.notDeepEqual(timers.read(), prior);
  timers.write({ ...timers.read(), custom: { layout: "compact", names: ["甲", "乙"] } });
  await timers.failedStart();
  assert.deepEqual(timers.read(), { ...prior, custom: { layout: "compact", names: ["甲", "乙"] } });
});

test("an Obsidian Git timer edited between handback review and confirmation is not overwritten", async t => {
  const pc = await setupComputer(t);
  const timers = await timerSettings(pc);
  await timers.takeOver();
  const review = (await pc.review()).restore;
  assert.ok(review);
  const competing = { ...timers.read(), [timers.interval]: 17 };
  timers.write(competing);
  assert.equal(await pc.confirm("restore", review.version), false);
  assert.deepEqual(timers.read(), competing);
});

test("review, a dry run and an agent request do not approve a backup without a person's press", async t => {
  const actions = await personActions(t);
  const version = await actions.review();
  await actions.dryRun(version);
  await actions.asAgent(version);
  assert.equal(actions.confirmed(), 0);
  await actions.press(version);
  assert.equal(actions.confirmed(), 1);
});
