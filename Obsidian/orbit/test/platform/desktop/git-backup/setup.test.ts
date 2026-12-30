import assert from "node:assert/strict";
import { readFile, readdir, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { GitChoice } from "../../../../src/contracts/git-backup.ts";
import { setup } from "../../../../src/platform/desktop/git-backup/setup.ts";
import { gitSource } from "../../../../src/platform/desktop/history/git.ts";
import { BackupHistory } from "../../../../src/platform/desktop/history/backup.ts";
import { importGitTimers } from "../../../../src/platform/desktop/git-backup/automation.ts";
import type { GitCarrierOptions } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { lab, openLocalGit } from "../git/lab.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { clock, handClock } from "../git-carrier/two.ts";
import { takeLock } from "../../../../src/platform/desktop/git-carrier/lock.ts";
import { Refusal } from "../../../../src/kernel/index.ts";

const signal = new AbortController().signal;
const destination = "https://example.invalid/team/vault.git";
const path = ".obsidian/plugins/obsidian-git/data.json";
const timers = { autoSaveInterval: 17, autoPullInterval: 3, autoPushInterval: 9, autoPullOnBoot: true, autoBackupAfterFileChange: true };
const paused = { autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0, autoPullOnBoot: false, autoBackupAfterFileChange: false };

async function fixture(t: TestContext, timer = clock()) {
  const files = await lab(t);
  const { root, home, git, write, commit } = files;
  await write("note.md", "mine");
  const head = await commit();
  for (const [name, value] of Object.entries({
    "remote.origin.url": destination, "branch.main.remote": "origin", "branch.main.merge": "refs/heads/main",
    "user.name": "Ann", "user.email": "ann@example.invalid",
  })) await git("config", name, value);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const choice: GitChoice = { backup: true, sync: false, interval: 10, runner: "orbit", program: "", branch: "", probe: null };
  const guard = { ...simpleGuard };
  const options: GitCarrierOptions = { root, configDir: ".obsidian", clock: timer, deviceDir: async () => home };
  const state = { choice, mixed: false, guard: true };
  const fresh = () => setup({ ...options, obsidianSync: () => state.mixed }, () => state.choice, () => state.guard ? guard : null);
  const read = (file: string) => readFile(join(root, file), "utf8");
  return { ...files, read, head, guard, options, state, repo, fresh, desk: fresh() };
}

test("the destination is reviewed locally, confirmed once and invalidated by a changed upstream, branch policy or guard", { tags: ["git.live-backup", "git.program", "git.safe-stops"] }, async t => {
  const { git, desk, fresh, repo, head, state } = await fixture(t);
  const review = await desk.review(signal);
  assert.ok(review.backup);
  assert.match(review.backup.says.en, /example\.invalid\/team\/vault/);
  assert.match(review.backup.says.zh, /orbit\/history/);
  assert.equal(await desk.approved(repo, signal), null);
  assert.equal(await desk.confirm("backup", "forged", signal), false);
  assert.equal(await desk.confirm("backup", review.backup.version, signal), true);
  assert.equal(await desk.confirm("backup", review.backup.version, signal), false);
  const binding = await desk.approved(repo, signal);
  assert.match(binding!, /^[0-9a-f]{64}$/);
  assert.equal(await fresh().approved(repo, signal), binding);
  state.mixed = true;
  assert.equal(await desk.approved(repo, signal), null);
  const mixed = (await desk.review(signal)).backup!;
  assert.match(mixed.says.en, /orbit\/device/);
  await git("config", "remote.origin.url", "https://example.invalid/elsewhere.git");
  assert.equal(await desk.confirm("backup", mixed.version, signal), false);
  state.mixed = false;
  assert.equal(await desk.approved(repo, signal), null);
  await git("config", "remote.origin.url", destination);
  state.guard = false;
  assert.equal(await desk.approved(repo, signal), null);
  assert.equal(await git("rev-parse", "HEAD"), head);
  assert.equal(await git("status", "--porcelain"), "");
});

test("the final address after Git rewriting is reviewed, credentials are hidden, and a split push address or a hook bars approval", { tags: ["git.live-backup", "git.safe-stops"] }, async t => {
  const { home, git, desk, repo, write } = await fixture(t);
  const prior = process.env["HOME"];
  process.env["HOME"] = home;
  t.after(() => { if (prior === undefined) delete process.env["HOME"]; else process.env["HOME"] = prior; });
  await writeFile(join(home, ".gitconfig"), '[url "https://private-name@mirror.invalid/"]\n  insteadOf = https://example.invalid/\n');
  const initial = (await desk.review(signal)).backup!;
  assert.match(initial.says.en, /mirror\.invalid/);
  assert.doesNotMatch(JSON.stringify(initial), /private-name/);
  await writeFile(join(home, ".gitconfig"), '[url "https://other.invalid/"]\n  insteadOf = https://example.invalid/\n');
  assert.equal(await desk.confirm("backup", initial.version, signal), false);
  await git("config", "remote.origin.pushurl", "https://another.invalid/push.git");
  assert.equal((await desk.review(signal)).backup, null);
  await git("config", "--unset", "remote.origin.pushurl");
  const changed = (await desk.review(signal)).backup!;
  await write(".git/hooks/pre-push", "untrusted hook");
  assert.equal(await desk.confirm("backup", changed.version, signal), false);
  assert.equal(await desk.approved(repo, signal), null);
});

test("a member cannot substitute a remote or approve one until its maintainer pins the destination", { tags: ["git.live-backup", "git.safe-stops"] }, async t => {
  const { state, desk, repo, git } = await fixture(t);
  state.choice = { ...state.choice, team: "" };
  await assert.rejects(desk.review(signal), { reason: "forbidden" });
  const pin = (await desk.review(signal, true)).backup!;
  assert.equal(await desk.confirm("backup", pin.version, signal), false);
  const again = (await desk.review(signal, true)).backup!;
  assert.equal(await desk.confirm("backup", again.version, signal, async team => {
    assert.match(team, /^[a-f0-9]{64}$/);
    state.choice = { ...state.choice, team };
  }), true);
  assert.ok(await desk.approved(repo, signal));
  await git("config", "remote.origin.url", "https://example.invalid/user/copy.git");
  assert.equal(await desk.approved(repo, signal), null);
  await assert.rejects(desk.review(signal), { reason: "forbidden" });
});

test("a handback after restart restores just the five saved timers, never a later manual edit", { tags: ["git.obsidian-git-handover"] }, async t => {
  const { desk, write, read, fresh, state } = await fixture(t);
  await write(path, JSON.stringify({ ...timers, unknown: "keep" }));
  const review = await desk.review(signal);
  assert.deepEqual(JSON.parse(await read(path)), { ...timers, unknown: "keep" });
  assert.equal(await desk.confirm("backup", review.backup!.version, signal), true);
  assert.deepEqual(JSON.parse(await read(path)), { ...paused, unknown: "keep" });
  state.choice = { ...state.choice, runner: "obsidian-git" };
  const reopened = fresh(), restore = (await reopened.review(signal)).restore!;
  await write(path, JSON.stringify({ ...paused, autoPullInterval: 8, unknown: "newer" }));
  assert.equal(await reopened.confirm("restore", restore.version, signal), false);
  assert.equal(JSON.parse(await read(path)).autoPullInterval, 8);
  await write(path, JSON.stringify({ ...paused, unknown: "newer" }));
  assert.equal(await reopened.confirm("restore", (await reopened.review(signal)).restore!.version, signal), true);
  assert.deepEqual(JSON.parse(await read(path)), { ...timers, unknown: "newer" });
  assert.equal((await reopened.review(signal)).restore, null);
});

test("handback stops the old writer before restoring the reviewed settings and keeps previously absent keys absent", { tags: ["git.obsidian-git-handover"] }, async t => {
  const { desk, state, write, read } = await fixture(t);
  const original = { autoPullInterval: 8, extra: "kept" };
  await write(path, JSON.stringify(original));
  const first = await desk.review(signal);
  assert.equal(await desk.confirm("backup", first.backup!.version, signal), true);
  const reviewed = await desk.review(signal);
  const handback = async () => {
    assert.deepEqual(JSON.parse(await read(path)), { ...paused, extra: "kept" });
    state.choice = { ...state.choice, runner: "obsidian-git" };
    await desk.activate(state.choice, signal);
  };
  assert.equal(await desk.confirm("restore", reviewed.restore!.version, signal, undefined, handback), true);
  assert.deepEqual(JSON.parse(await read(path)), original);
});

test("the switch imports only this device's saved timer values once and never consults an older copy after damage", { tags: ["git.obsidian-git-handover"] }, async t => {
  const { desk, options, state, read, write } = await fixture(t);
  const current = ".obsidian/plugins/orbit-sync/device.json";
  await write(path, JSON.stringify({ ...paused, unknown: "mine" }));
  await write(".git/orbit-sync/local.json", JSON.stringify({ obsidianGit: { ...timers, autoSaveInterval: 90 } }));
  await write(current, "{");
  await assert.rejects(importGitTimers(options, signal));
  assert.equal((await desk.review(signal)).restore, null);
  const old = JSON.stringify({ enabled: true, obsidianGit: timers });
  await write(current, old);
  await importGitTimers(options, signal);
  state.choice = { ...state.choice, runner: "obsidian-git" };
  assert.equal(await desk.confirm("restore", (await desk.review(signal)).restore!.version, signal), true);
  assert.deepEqual(JSON.parse(await read(path)), { ...timers, unknown: "mine" });
  assert.equal(await read(current), old);
  await write(current, "{");
  await importGitTimers(options, signal);
  assert.equal((await desk.review(signal)).restore, null);
});

test("a push-only rewrite cannot send the reviewed address to a different repository", { tags: ["git.live-backup"] }, async t => {
  const { home, desk } = await fixture(t);
  const prior = process.env["HOME"];
  process.env["HOME"] = home;
  t.after(() => { if (prior === undefined) delete process.env["HOME"]; else process.env["HOME"] = prior; });
  await writeFile(join(home, ".gitconfig"), '[url "https://shadow.invalid/"]\n  pushInsteadOf = https://example.invalid/\n');
  assert.equal((await desk.review(signal)).backup, null);
});

test("failure when stopping live Obsidian Git restores its five timers before leaving setup", { tags: ["git.obsidian-git-handover"] }, async t => {
  const { options, write, read, state, guard } = await fixture(t);
  await write(path, JSON.stringify({ ...timers, unknown: "keep" }));
  let reloads = 0;
  const running = {
    settings: { ...timers, unknown: "live" },
    automaticsManager: { reload() { if (++reloads === 1) throw new Error("startup failed"); } },
  };
  const desk = setup({ ...options, runningGit: () => running }, () => state.choice, () => guard);
  const review = await desk.review(signal);
  await assert.rejects(desk.confirm("backup", review.backup!.version, signal), /startup failed/);
  assert.deepEqual(JSON.parse(await read(path)), { ...timers, unknown: "keep" });
  assert.deepEqual(running.settings, { ...timers, unknown: "live" });
  assert.equal(reloads, 2);
});

test("the platform checks the same stale lock again, not a replacement or a lock held by a new Git process", { tags: ["git.stale-lock"] }, async t => {
  const { repo, desk } = await fixture(t);
  const api = Object.getPrototypeOf(repo);
  const old = Object.getOwnPropertyDescriptors(api);
  let lock: string | null = "old", busy = false;
  api.staleLock = async () => lock;
  api.clearStaleLock = async (seen: string) => {
    if (busy || lock !== seen) return false;
    lock = null;
    return true;
  };
  t.after(() => {
    for (const method of ["staleLock", "clearStaleLock"]) {
      if (old[method]) Object.defineProperty(api, method, old[method]);
      else delete api[method];
    }
  });
  const first = (await desk.review(signal)).lock!;
  lock = "other";
  assert.equal(await desk.confirm("lock", first.version, signal), false);
  assert.equal(lock, "other");
  const next = (await desk.review(signal)).lock!;
  busy = true;
  assert.equal(await desk.confirm("lock", next.version, signal), false);
  assert.equal(lock, "other");
  busy = false;
  assert.equal(await desk.confirm("lock", (await desk.review(signal)).lock!.version, signal), true);
  assert.equal(lock, null);
});

test("fresh and refreshed Orbit rules keep the enabled plugin list local without untracking an existing copy", { tags: ["git.gitignore-block"] }, async t => {
  const { desk, git, write, read, commit } = await fixture(t);
  const list = ".obsidian/community-plugins.json", manifest = ".obsidian/plugins/orbit/manifest.json";
  await write(list, '["orbit"]');
  await write(manifest, "{}");
  const update = async () => {
    const review = (await desk.review(signal, true)).ignore!;
    assert.equal(await desk.confirm("ignore", review.version, signal), true);
  };
  await update();
  assert.equal(await git("ls-files", "--others", "--exclude-standard", "--", list, manifest), manifest);

  const rules = await read(".gitignore");
  await write(".gitignore", rules.replace("!.obsidian/core-plugins.json", "!" + list + "\n!.obsidian/core-plugins.json"));
  await commit();
  await update();
  assert.equal(await read(".gitignore"), rules);
  assert.equal(await git("check-ignore", "--no-index", "--", list), list);
  assert.equal(await git("ls-files", "--", list), list);
  assert.equal(await read(list), '["orbit"]');
});

test("a guarded ignore update preserves surrounding rules, refuses a race, and never follows a link", { tags: ["git.gitignore-block"] }, async t => {
  const { desk, guard, write, read, root, home } = await fixture(t);
  const before = "private/\r\n# BEGIN Orbit Sync: shared Obsidian files (written by Orbit Sync on maintainer devices; edit outside this block)\r\nold\r\n# END Orbit Sync\r\n!important\r\n";
  await write(".gitignore", before);
  await write(".obsidian/community-plugins.json", '["orbit","obsidian-git"]');
  await write(".obsidian/appearance.json", '{"cssTheme":"A [B]","enabledCssSnippets":["One"]}');
  const review = (await desk.review(signal, true)).ignore!;
  await write(".gitignore", before + "new/\r\n");
  assert.equal(await desk.confirm("ignore", review.version, signal), false);
  const next = (await desk.review(signal, true)).ignore!;
  let kept = "";
  guard.beforeWrite = async (_, bytes) => { kept = Buffer.from(bytes).toString(); };
  assert.equal(await desk.confirm("ignore", next.version, signal), true);
  const after = await read(".gitignore");
  assert.equal(kept, before + "new/\r\n");
  assert.ok(after.startsWith("private/\r\n"));
  assert.ok(after.endsWith("\r\n!important\r\nnew/\r\n"));
  assert.match(after, /!\.obsidian\/plugins\/orbit\/manifest\.json/);
  assert.match(after, /!\.obsidian\/snippets\/One\.css/);
  assert.doesNotMatch(after, /data\.json/);
  assert.equal((await desk.review(signal, true)).ignore, null);
  const file = join(home, "other");
  await writeFile(file, "private");
  await symlink(file, join(root, ".obsidian", "plugins"));
  await assert.rejects(desk.review(signal, true));
  assert.equal(await readFile(file, "utf8"), "private");
});

test("an ignore update waits for a running sync and then says a sync is running", { tags: ["git.gitignore-block"] }, async t => {
  const timer = handClock();
  const { desk, repo, options, write } = await fixture(t, timer.clock);
  await write(".obsidian/community-plugins.json", '["orbit"]');
  const step = async (ms: number) => { await timer.pass(ms); await new Promise(done => setTimeout(done, 4)); };
  const settle = async (outcome: { value?: unknown; error?: unknown }) => {
    for (let i = 0; i < 160 && outcome.value === undefined && outcome.error === undefined; i++) await step(50);
    return outcome;
  };
  const held = await takeLock(repo.folder, options.clock, signal);
  assert.ok(held);
  const review = (await desk.review(signal, true)).ignore!;
  const first: { value?: unknown; error?: unknown } = {};
  const pending = desk.confirm("ignore", review.version, signal).then(value => { first.value = value; }, error => { first.error = error; });
  await settle(first);
  assert.ok(first.error instanceof Refusal, "the held sync lock ends in a refusal");
  assert.equal((first.error as Refusal).reason, "busy");
  assert.match((first.error as Refusal).says.en, /sync/i);
  await held();
  const next = (await desk.review(signal, true)).ignore!;
  const second = await takeLock(repo.folder, options.clock, signal);
  assert.ok(second);
  const before: { value?: unknown; error?: unknown } = {};
  const waiting = desk.confirm("ignore", next.version, signal).then(value => { before.value = value; }, error => { before.error = error; });
  for (let i = 0; i < 4; i++) await step(50);
  assert.equal(before.value, undefined, "it waits while the sync holds the lock");
  assert.equal(before.error, undefined);
  await second();
  await settle(before);
  assert.equal(before.value, true);
  await waiting;
  await pending;
});

test("a displaced desk cannot approve an in-flight read or revoke its successor", { tags: ["git.live-backup", "history.git-source"] }, async t => {
  const { root, repo } = await fixture(t);
  const history = new BackupHistory(), pending = Promise.withResolvers<string>();
  const approve = () => pending.promise;
  const detach = history.bind(root, approve);
  const reading = history.binding(root, repo, t.signal);
  const release = history.bind(root, approve);
  detach();
  pending.resolve("a".repeat(64));
  assert.equal(await reading, null);
  assert.equal(await history.binding(root, repo, t.signal), await pending.promise);
  assert.equal(await history.binding(root + "/other", repo, t.signal), null);
  release();
  assert.equal(await history.binding(root, repo, t.signal), null);
});

async function approvedHistory(t: TestContext) {
  const { root, home, desk, repo, git, write, commit, head } = await fixture(t);
  const review = await desk.review(t.signal);
  assert.ok(review.backup);
  assert.ok(await desk.confirm("backup", review.backup.version, t.signal));
  const binding = await desk.approved(repo, t.signal);
  assert.ok(binding);
  await git("switch", "-qc", "snapshot");
  await write("note.md", "saved");
  const saved = await commit("backup");
  await git("update-ref", "refs/orbit/backup/" + binding + "/history/confirmed", saved);
  await git("switch", "-q", "main");
  const backupHistory = new BackupHistory();
  t.after(backupHistory.bind(root, desk.approved));
  const source = gitSource(root, { backupHistory });
  t.after(() => source.dispose());
  const list = () => source.list("note.md", { most: 10, after: null, since: null }, t.signal);
  return { root, home, desk, repo, binding, list, head, saved, source };
}

test("history resolves approved URL rewrites without a writer repository or deviceDir", { tags: ["git.live-backup", "history.git-source"] }, async t => {
  const { home, desk, repo, binding, list, head, saved, source } = await approvedHistory(t);
  const prior = process.env["HOME"];
  process.env["HOME"] = home;
  t.after(() => { if (prior === undefined) delete process.env["HOME"]; else process.env["HOME"] = prior; });
  await writeFile(join(home, ".gitconfig"), '[url "https://mirror.invalid/"]\n  insteadOf = https://other.invalid/\n');
  const before = await readdir(home);
  const page = await list();
  assert.equal(page.state, "ready");
  assert.deepEqual(page.versions.map(item => item.id), ["git:" + saved, "git:" + head]);
  assert.deepEqual((await source.read(page.versions, t.signal)).get("git:" + saved), { is: "text", text: "saved" });
  assert.equal(await desk.approved(repo, t.signal), binding);
  assert.deepEqual(await readdir(home), before);
  await writeFile(join(home, ".gitconfig"), '[url "https://mirror.invalid/"]\n  insteadOf = https://example.invalid/\n');
  assert.deepEqual((await list()).versions.map(item => item.id), ["git:" + head]);
});

test("a transient index lock reports partial Git history until approval can be checked", { tags: ["git.live-backup", "history.git-source"] }, async t => {
  const { root, list, head, saved, source } = await approvedHistory(t);
  const file = join(root, ".git/index.lock");
  await writeFile(file, "busy", { flag: "wx" });
  const backupId = "git:" + saved;
  const batch = await source.read([{ id: backupId, path: "note.md" }, { id: "git:" + head, path: "note.md" }], t.signal);
  assert.deepEqual(batch.get("git:" + head), { is: "text", text: "mine" });
  assert.deepEqual(batch.get(backupId), { is: "unreadable" });
  const page = await list();
  assert.equal(page.state, "partial");
  assert.equal(page.mark, null);
  assert.deepEqual(page.versions.map(item => item.id), ["git:" + head]);
  assert.equal(await readFile(file, "utf8"), "busy");
  await unlink(file);
  const ready = await list();
  assert.equal(ready.state, "ready");
  assert.deepEqual(ready.versions.map(item => item.id), ["git:" + saved, "git:" + head]);
});
