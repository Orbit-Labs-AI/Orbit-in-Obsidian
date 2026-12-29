import assert from "node:assert/strict";
import { readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  clearGitLock, confirmBackup, gitDesk, gitTeamDestination, restoreGitTimers, reviewGit, updateIgnoreBlock,
  type GitChoice, type GitDesk,
} from "../../../../src/contracts/git-backup.ts";
import { contract, implement, offer, Orbit, type Module } from "../../../../src/kernel/index.ts";
import { gitSetup } from "../../../../src/modules/git/setup.ts";
import { setup } from "../../../../src/platform/desktop/git-backup/setup.ts";
import type { RunningGit } from "../../../../src/platform/desktop/git-backup/automation.ts";
import { Disk, hash, random, Time } from "../../../kernel/store/disk.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { clock } from "../git-carrier/two.ts";
import { lab, openLocalGit } from "../git/lab.ts";

const original = "https://example.invalid/team/notes.git";
const other = "https://example.invalid/member/elsewhere.git";
const timerFile = ".obsidian/plugins/obsidian-git/data.json";
const timers = { autoSaveInterval: 5, autoPullInterval: 3, autoPushInterval: 2, autoPullOnBoot: true, autoBackupAfterFileChange: true };

async function setupComputer(t: TestContext, runningGit?: RunningGit) {
  const files = await lab(t);
  const { git, root, home } = files;
  await files.write("draft.md", "work");
  await files.commit("Manual");
  await git("remote", "add", "origin", original);
  for (const [key, value] of Object.entries({
    "user.name": "Writer", "user.email": "writer@example.invalid", "branch.main.remote": "origin", "branch.main.merge": "refs/heads/main",
  })) await git("config", key, value);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const state: { choice: GitChoice } = {
    choice: { backup: true, sync: false, branch: "", interval: 10, probe: null, program: "", runner: "orbit" },
  };
  const options = { root, configDir: ".obsidian", deviceDir: async () => home, clock: clock(), runningGit: () => runningGit ?? null };
  const access = () => setup(options, () => state.choice, () => simpleGuard);
  const desk = access();
  return {
    ...files, state, access, desk, repo, original, other,
    review: () => desk.review(t.signal),
    confirm: (action: Parameters<GitDesk["confirm"]>[0], version: string) => desk.confirm(action, version, t.signal),
    approved: () => desk.approved(repo, t.signal),
  };
}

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
  const pc = await setupComputer(t);
  pc.state.choice = { ...pc.state.choice, team: "" };
  const owner = pc.access();
  const pin = (await owner.review(t.signal, true)).backup;
  assert.ok(pin);
  assert.equal(await owner.confirm("backup", pin.version, t.signal, async team => {
    pc.state.choice = { ...pc.state.choice, team };
  }), true);
  const approved = (await pc.review()).backup;
  assert.ok(approved);
  assert.equal(await pc.confirm("backup", approved.version), true);
  await pc.git("remote", "set-url", "origin", pc.other);
  assert.equal(await pc.approved(), null);
  await assert.rejects(pc.review(), { reason: "forbidden" });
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
  const api = Object.getPrototypeOf(pc.repo);
  const descriptors = Object.getOwnPropertyDescriptors(api);
  api.staleLock = async () => String(statSync(path, { bigint: true }).ino);
  api.clearStaleLock = async () => assert.fail("the replacement was sent for deletion");
  t.after(() => {
    for (const name of ["staleLock", "clearStaleLock"]) {
      if (descriptors[name]) Object.defineProperty(api, name, descriptors[name]);
      else delete api[name];
    }
  });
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
  const custom = { layout: "compact", names: ["甲", "乙"] };
  const prior = { ...timers, unknown: "keep me" };
  const settings = { ...prior };
  let reloads = 0;
  const running = {
    settings, automaticsManager: {
      reload() {
        if (++reloads !== 1) return;
        const current = JSON.parse(readFileSync(path, "utf8"));
        assert.equal(current.autoPullInterval, 0);
        writeFileSync(path, JSON.stringify({ ...current, custom }));
        throw new Error("interrupted startup");
      },
    },
  };
  const pc = await setupComputer(t, running);
  const path = join(pc.root, timerFile);
  await pc.write(timerFile, JSON.stringify(prior));
  const review = (await pc.review()).backup;
  assert.ok(review);
  await assert.rejects(pc.confirm("backup", review.version), /interrupted startup/);
  assert.equal(reloads, 2);
  assert.deepEqual(settings, prior);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { ...prior, custom });
});

test("an Obsidian Git timer edited between handback review and confirmation is not overwritten", async t => {
  const pc = await setupComputer(t);
  const path = join(pc.root, timerFile);
  await pc.write(timerFile, JSON.stringify(timers));
  const first = (await pc.review()).backup;
  assert.ok(first);
  assert.equal(await pc.confirm("backup", first.version), true);
  pc.state.choice = { ...pc.state.choice, runner: "obsidian-git" };
  const review = (await pc.review()).restore;
  assert.ok(review);
  const competing = { ...JSON.parse(readFileSync(path, "utf8")), autoPullInterval: 17 };
  writeFileSync(path, JSON.stringify(competing));
  assert.equal(await pc.confirm("restore", review.version), false);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), competing);
});

test("review, a dry run and an agent request do not approve a backup without a person's press", async t => {
  const pc = await setupComputer(t);
  const git = contract({
    id: "git", settings: [gitTeamDestination],
    operations: { reviewGit, confirmBackup, clearGitLock, restoreGitTimers, updateIgnoreBlock },
  });
  const entry: Module = { of: git, load: async () => ({ default: implement(git, context => ({ operations: gitSetup(context) })) }) };
  const next = random(37);
  const orbit = await Orbit.open({
    disk: new Disk(), local: new Disk(), clock: new Time(), device: { id: "office" },
    hash: async value => hash(value), random: count => Array.from({ length: count }, () => next(10)).join(""),
  }, [entry], {
    person: "writer", workspace: { kind: "solo", name: "Notes" }, environment: { device: "computer" },
    services: [offer<Pick<GitDesk, "review" | "confirm">>(gitDesk, pc.desk)],
  });
  t.after(() => orbit.close());
  const proposal = (await orbit.me.call(reviewGit, {})).out.backup;
  assert.ok(proposal);
  const input = { version: proposal.version };
  await orbit.me.call(confirmBackup, input, { dry: true });
  const agent = orbit.as({ person: "writer", agent: { id: "helper" } }, "tool");
  await assert.rejects(Promise.resolve(agent.call(confirmBackup, input)), { reason: "person-only" });
  assert.equal(await pc.approved(), null);
  const done = await orbit.me.call(confirmBackup, input, { press: orbit.press() });
  assert.equal(done.out.accepted, true);
  assert.ok(await pc.approved());
});
