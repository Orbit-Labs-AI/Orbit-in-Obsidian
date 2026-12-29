import assert from "node:assert/strict";
import { mkdir, open, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  backUpNow, backupStatus, confirmBackup, gitBackup, gitDesk, listBackupHolds, receiptScope, recordReceipt, reviewGit, updateIgnoreBlock,
} from "../../../src/contracts/git-backup.ts";
import { offer, updateSettings } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createDesk } from "../../../src/platform/desktop/git-backup/desk.ts";
import { setup } from "../../../src/platform/desktop/git-backup/setup.ts";
import { GitCarrier } from "../../../src/platform/desktop/git-carrier/index.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Device, World } from "../../kit/world/world.ts";
import { openLocalGit } from "../../platform/desktop/git/lab.ts";
import { simpleGuard } from "../../platform/desktop/git-carrier/simple-guard.ts";
import { handClock, shared } from "../../platform/desktop/git-carrier/two.ts";

class RealWorld extends World {
  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    let result: { value: T } | { error: unknown } | undefined;
    work.then(value => { result = { value }; }, (error: unknown) => { result = { error }; });
    for (let i = 0; !result && i < 300_000; i++) {
      await super.run(this.now + 1);
      if (!result) await new Promise(done => setTimeout(done, 2));
    }
    if (!result) throw new Error("the work did not end in time");
    if ("error" in result) throw result.error;
    return result.value;
  }
  async breathe(): Promise<void> {
    await super.run(this.now + 1);
    await new Promise(done => setTimeout(done, 5));
  }
}

async function station(t: TestContext, first: Readonly<Record<string, string>> = { "Plan.md": "one" }) {
  const s = await shared(t, first);
  const { root, device } = await s.folder("Ann");
  const { clock, pass } = handClock();
  const options = { root, configDir: ".obsidian", clock, deviceDir: async () => device };
  const carrier = new GitCarrier(options), local = projection(), life = new AbortController();
  const desk = createDesk({
    carrier, options, local, mixed: () => false, paused: () => false,
    scope: async () => "c".repeat(64), sign: async line => ({ line, key: "key", signature: "sig" }),
  }, setup, () => ({
    async worktrees() { throw new Error("unsolicited worktree read"); },
    async saves() { throw new Error("unsolicited history read"); },
  }));
  const ended = carrier.start({ brought() { assert.fail("nothing to bring back"); } }, life.signal);
  const world = new RealWorld();
  const kit = new Device(world, [...modules.filter(({ of }) => ["git", "sync", "guard", "identity", "access", "config", "docmodel"].includes(of.id))]);
  kit.setup = () => ({
    person: "me", workspace: { kind: "solo", name: "Vault" }, environment: { device: "computer" },
    services: [offer(gitDesk, desk), offer(receiptScope, { current: async () => "c".repeat(64) })],
  });
  const orbit = await kit.open();
  orbit.setRole("maintainer");
  t.after(async () => { await kit.close(); life.abort(); await desk.close(); await ended; });
  const settle = async () => {
    for (let i = 0; i < 900 && desk.status().phase === "working"; i++) await new Promise(done => setTimeout(done, 20));
    await world.finish(orbit.still());
    return desk.status();
  };
  const edit = async (path: string, text: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
    carrier.touched(path);
  };
  const enable = async () => {
    await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [gitBackup.id]: true } }));
    await world.finish(orbit.still());
    const review = (await world.finish(orbit.me.call(reviewGit, {}))).out;
    assert.ok(review.backup, "the real repository can be reviewed for backup");
    const approved = await world.finish(orbit.me.call(confirmBackup, { version: review.backup.version }, { press: orbit.press() }));
    assert.equal(approved.out.accepted, true);
    return review;
  };
  return { s, root, carrier, desk, world, orbit, pass, settle, edit, enable };
}

test("a person approves a real repository and the module backs up after quiet seconds: its own branch, a titled commit, a signed receipt and a held private file", {
  tags: ["git.live-backup", "git.auto-cycle", "git.commit-message"],
}, async t => {
  const { s, desk, orbit, world, pass, settle, edit, enable } = await station(t);
  await enable();
  await world.finish(orbit.me.call(backUpNow, {}));
  const first = await settle();
  assert.equal(first.phase, "settled", first.says?.en);
  assert.equal(first.branch, "orbit/history");
  assert.equal(await s.at(s.server, "show", "orbit/history:Plan.md"), "one");

  await edit("Plan.md", "two");
  await pass(2_999);
  assert.equal(desk.status().phase, "working");
  assert.equal(await s.at(s.server, "show", "orbit/history:Plan.md"), "one");
  await pass(1);
  const second = await settle();
  assert.equal(second.phase, "settled", second.says?.en);
  assert.equal(await s.at(s.server, "show", "orbit/history:Plan.md"), "two");
  assert.match(await s.at(s.server, "log", "-1", "--format=%s", "orbit/history"),
    /^docs\(backup\): \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2} · 1 file: Plan$/);
  assert.equal(second.last?.commit, await s.at(s.server, "rev-parse", "orbit/history"));

  for (let typing = 1; typing <= 7; typing++) {
    await edit("Plan.md", "typing " + typing);
    await pass(2_000);
  }
  assert.equal(await s.at(s.server, "show", "orbit/history:Plan.md"), "two", "fourteen seconds of typing is not quiet");
  await pass(1_000);
  const third = await settle();
  assert.equal(third.phase, "settled", third.says?.en);
  assert.equal(await s.at(s.server, "show", "orbit/history:Plan.md"), "typing 7");

  await edit("Private/Diary.md", "mine\n");
  await pass(3_000);
  const held = await settle();
  assert.equal(held.phase, "settled", held.says?.en);
  assert.equal(held.held, 1);
  const holds = (await world.finish(orbit.me.call(listBackupHolds, {}))).out;
  assert.deepEqual(holds.entries.map(entry => entry.path), ["Private/Diary.md"]);
  assert.equal(await s.at(s.server, "ls-tree", "-r", "--name-only", "orbit/history"), "Plan.md");

  assert.ok(desk.latest(), "the remote confirmed the backup with a signed receipt");
  await world.finish(orbit.me.call(recordReceipt, {}));
  assert.equal((await world.finish(orbit.me.call(recordReceipt, {}))).out.recorded, false, "a receipt is recorded once");
  const status = (await world.finish(orbit.me.call(backupStatus, {}))).out;
  assert.equal(status.local?.phase, "settled");
  assert.equal(status.local?.last?.commit, held.last?.commit);
});

test("the managed ignore block is reviewed and written by one press; Git then ignores a plugin's private data, tracks its shared files, and the backup keeps the ignored bytes out", {
  tags: ["git.gitignore-block", "git.live-backup"],
}, async t => {
  const { s, root, orbit, world, pass, settle, edit, enable } = await station(t);
  await edit(".obsidian/community-plugins.json", '["orbit"]');
  const review = await enable();
  assert.ok(review.ignore, "the managed block is offered");
  const written = await world.finish(orbit.me.call(updateIgnoreBlock, { version: review.ignore.version }, { press: orbit.press() }));
  assert.equal(written.out.accepted, true);
  const rules = await readFile(join(root, ".gitignore"), "utf8");
  assert.ok(rules.startsWith("# BEGIN Orbit Sync"));
  assert.match(rules, /!\.obsidian\/app\.json/);
  assert.match(rules, /!\.obsidian\/plugins\/orbit\/main\.js/);
  assert.match(rules, /!\.obsidian\/plugins\/orbit\/manifest\.json/);
  assert.ok(rules.trimEnd().endsWith("# END Orbit Sync"));
  assert.equal((await world.finish(orbit.me.call(reviewGit, {}))).out.ignore, null);

  await world.finish(orbit.me.call(backUpNow, {}));
  await settle();
  await edit(".obsidian/plugins/orbit/data.json", '{"token":"secret"}');
  await edit(".obsidian/plugins/orbit/main.js", "// orbit");
  await edit("Notes/Shared.md", "shared");
  const seen = await s.at(root, "status", "--short", "--untracked-files=all", "--ignored");
  assert.match(seen, /^!! \.obsidian\/plugins\/orbit\/data\.json$/m);
  assert.match(seen, /^\?\? \.obsidian\/plugins\/orbit\/main\.js$/m);
  assert.match(seen, /^\?\? Notes\/Shared\.md$/m);
  await pass(3_000);
  const done = await settle();
  assert.equal(done.phase, "settled", done.says?.en);
  const tree = (await s.at(s.server, "ls-tree", "-r", "--name-only", "orbit/history")).split("\n");
  assert.ok(tree.includes("Notes/Shared.md"));
  assert.ok(!tree.includes(".obsidian/plugins/orbit/data.json"));
  const secret = await s.at(root, "hash-object", join(root, ".obsidian/plugins/orbit/data.json"));
  const objects = await s.at(s.server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)");
  assert.ok(!objects.split("\n").includes(secret), "the ignored bytes never reach the object store");
});

test("an empty remote takes its first branch once and never again after the branch is lost; a pinned branch that is not checked out cannot send", {
  tags: ["git.first-push", "git.fixed-branch"],
}, async t => {
  const s = await shared(t), server = join(s.home, "empty.git"), root = join(s.home, "First");
  await s.at(s.home, "init", "-q", "--bare", "-b", "main", server);
  await s.at(s.home, "clone", "-q", server, root);
  for (const [key, value] of [["user.name", "First"], ["user.email", "first@example.invalid"], ["commit.gpgSign", "false"]]) {
    await s.at(root, "config", key!, value!);
  }
  await mkdir(root + " device");
  const a = await s.open("First");
  await a.write("Plan.md", "first");
  await a.write("Orbit-Ob/private/secret.json", "private");
  const state = await a.now();
  assert.equal(state.phase, "settled", state.says?.en);
  assert.equal(await s.at(server, "ls-tree", "--name-only", "main"), "Plan.md");
  assert.equal(await a.git("rev-parse", "HEAD"), await s.at(server, "rev-parse", "main"));
  assert.equal(await a.git("status", "--short", "Plan.md"), "");
  await a.stop();
  await s.at(server, "update-ref", "-d", "refs/heads/main");
  await a.write("Later.md", "wait");
  const again = await s.open("First");
  const lost = await again.now();
  assert.equal(lost.cause, "no-branch");
  assert.equal(await s.at(server, "for-each-ref", "--format=%(refname)"), "");
  assert.equal(await again.read("Later.md"), "wait");
  await again.stop();

  const b = await s.add("Bea", { branch: "review" });
  await b.write("Draft.md", "for the review branch");
  const pinned = await b.now();
  assert.equal(pinned.cause, "moved");
  assert.equal(await s.there("Draft.md"), null);
  assert.equal(await b.read("Draft.md"), "for the review branch");
});

test("a file another app holds is left alone while its neighbours arrive, and is retried once the handle is closed", {
  tags: ["git.busy-files"],
}, async t => {
  const s = await shared(t, { "open.txt": "old\n", "other.txt": "old\n" });
  const a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.write("open.txt", "peer\n");
  await b.write("other.txt", "peer\n");
  await b.write("new.txt", "peer\n");
  await b.now();
  const handle = await open(join(a.root, "open.txt"), "r+");
  try {
    const round = await a.now();
    assert.notEqual(round.phase, "failed");
    await handle.writeFile("editor\n");
  } finally {
    await handle.close();
  }
  assert.deepEqual(await Promise.all(["open.txt", "other.txt", "new.txt"].map(a.read)), ["editor\n", "peer\n", "peer\n"]);
  assert.equal(a.carrier.place("open.txt")?.why, "busy");
  await a.now();
  assert.notEqual(a.carrier.place("open.txt")?.why, "busy");
});

test("two spellings of one name stop the whole pull and name both paths; the repaired tip and the next edit go through to a second device", {
  tags: ["git.name-clash"],
}, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  const repo = await openLocalGit(s.seed);
  t.after(() => repo.dispose());
  const head = await repo.head();
  assert.ok(head);
  const meta = { author: { name: "Writer", email: "writer@example.invalid" }, message: "Two spellings" };
  const paths = ["Docs/A.md", "docs/B.md"];
  const bad = await repo.build(head, [...paths, "Also.md"].map(path => ({ path, bytes: Buffer.from(path) })), meta);
  assert.ok(bad);
  await repo.push(s.server, "main", bad, { expected: head });
  const stopped = await a.now();
  assert.equal(stopped.phase, "stopped");
  assert.match(stopped.says!.en, /name/i);
  const held = new Map(a.carrier.held());
  for (const path of paths) assert.equal(held.get(path), "name");
  assert.equal(await a.read("Also.md"), null);
  assert.equal(await a.git("rev-parse", "HEAD"), head);

  const good = await repo.build(bad, [{ path: "docs/B.md", bytes: null }], meta);
  assert.ok(good);
  await repo.push(s.server, "main", good, { expected: bad });
  await a.now();
  assert.equal(await a.read("Also.md"), "Also.md");
  assert.equal(await a.read("Docs/A.md"), "Docs/A.md");
  assert.equal(new Map(a.carrier.held()).has("Docs/A.md"), false);
  await a.write("Docs/A.md", "edited here");
  const sent = await a.now();
  assert.equal(sent.phase, "settled", sent.says?.en);
  assert.equal(await s.there("Docs/A.md"), "edited here");
  const b = await s.add("B");
  const received = await b.now();
  assert.equal(received.phase, "settled", received.says?.en);
  assert.equal(await b.read("Docs/A.md"), "edited here");
  assert.equal(await b.read("Also.md"), "Also.md");
});

test("a folder replaced by a symbolic link is neither a deletion nor a source, while its neighbours go out under a title with time and file count", {
  tags: ["git.linked-folder", "git.commit-message"],
}, async t => {
  const s = await shared(t, { "Docs/Plan.md": "old" }), a = await s.add("A");
  await a.now();
  const outside = join(s.home, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "Plan.md"), "outside");
  await rm(join(a.root, "Docs"), { recursive: true });
  await symlink(outside, join(a.root, "Docs"), process.platform === "win32" ? "junction" : "dir");
  await a.write("Here.md", "local");
  await a.write("Plan.md", "rewritten");
  const state = await a.now();
  assert.equal(state.phase, "settled", state.says?.en);
  assert.equal(await s.there("Docs/Plan.md"), "old");
  assert.equal(await a.read("Docs/Plan.md"), "outside");
  assert.equal(await s.there("Here.md"), "local");
  assert.equal(await s.there("Plan.md"), "rewritten");
  assert.match(await s.at(s.server, "log", "-1", "--format=%s", "main"),
    /^docs\(sync\): \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2} · 2 files$/);
  const linked = await s.at(outside, "hash-object", "Plan.md");
  const objects = await s.at(s.server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)");
  assert.ok(!objects.split("\n").includes(linked), "the linked folder's bytes never reach the object store");
});
