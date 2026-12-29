import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lab } from "../git/lab.ts";
import { createDesk } from "../../../../src/platform/desktop/git-backup/desk.ts";
import { catalogue } from "../../../../src/platform/desktop/git-backup/catalogue.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { projection } from "../../../../src/platform/host/storage.ts";
import { handClock } from "../git-carrier/two.ts";
import { sourceSays } from "../../../../src/contracts/history.ts";
import { gitSource } from "../../../../src/platform/desktop/history/git.ts";
import { BackupHistory } from "../../../../src/platform/desktop/history/backup.ts";


function ownViews(t: TestContext, home: string) {
  const key = process.platform === "win32" ? "TEMP" : "TMPDIR", previous = process.env[key];
  process.env[key] = home;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  assert.equal(tmpdir(), home);
  return async () => (await readdir(home)).filter(name => name.startsWith("orbit-refs-"));
}

async function snapshotTree(dir: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const rows: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? prefix + "/" + entry.name : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      rows.push("d:" + rel);
      rows.push(...await snapshotTree(full, rel));
    } else {
      const info = await stat(full);
      rows.push("f:" + rel + ":" + info.size + ":" + info.mtimeMs);
    }
  }
  return rows;
}

async function streamFastImport(root: string, env: NodeJS.ProcessEnv, feed: (write: (chunk: string | Buffer) => Promise<void>) => Promise<void>) {
  const child = spawn("git", ["fast-import", "--quiet", "--done"], { cwd: root, env, stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += String(chunk); });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error("git fast-import exit " + code + ": " + stderr)));
  });
  const write = (chunk: string | Buffer) => child.stdin.write(chunk)
    ? Promise.resolve()
    : new Promise<void>(resolve => child.stdin.once("drain", resolve));
  await feed(write);
  child.stdin.end();
  await done;
}

test("starts no Git process before the first question and leaves the repository untouched", { tags: ["history.git-source"] }, async t => {
  const { root, write, commit, home } = await lab(t);
  const views = ownViews(t, home);
  await write("note.md", "hello\nworld\n");
  const head = await commit("initial", "Alice");
  const before = await snapshotTree(root);

  const source = gitSource(root);
  t.after(() => source.dispose());
  assert.equal(source.id, "git");
  assert.deepEqual(await views(), []);
  assert.equal((await source.read([], new AbortController().signal)).size, 0);
  assert.equal((await source.authors!(new Map(), new AbortController().signal)).size, 0);
  assert.deepEqual(await views(), []);

  const signal = new AbortController().signal;
  const listed = await source.list("note.md", { most: 20, after: null, since: null }, signal);
  assert.equal(listed.state, "ready");
  assert.equal(listed.versions.length, 1);
  assert.equal(listed.versions[0]!.id, "git:" + head);
  const texts = await source.read([{ id: "git:" + head, path: "note.md" }], signal);
  assert.deepEqual(texts.get("git:" + head), { is: "text", text: "hello\nworld\n" });
  const authors = await source.authors!(new Map([["note.md", [1, 2]]]), signal);
  assert.equal(authors.get("note.md")?.length, 2);
  assert.deepEqual(await snapshotTree(root), before);
});

test("follows renames and merges, normalizes CRLF and BOM, and reports deleted, gone, too-large, and binary blobs", { tags: ["history.git-source"] }, async t => {
  const { root, git, write, commit } = await lab(t);
  const oldName = "第[12]章.md";
  const newName = "Notes/Final.md";
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  await write(oldName, Buffer.concat([bom, Buffer.from("line 1\r\nline 2\r\nline 3\r\nline 4\r\nline 5\r\nline 6\r\n")]));
  const c1 = await commit("initial note", "Alice");

  await git("switch", "-qc", "feature");
  await mkdir(join(root, "Notes"), { recursive: true });
  await git("mv", "--", oldName, newName);
  const cRename = await commit("rename note", "Bob");
  await write(newName, Buffer.concat([bom, Buffer.from("line 1\r\nline 2\r\nline 3\r\nline 4\r\nline 5\r\nline 6 bob\r")]));
  const cBob = await commit("bob edit", "Bob");

  await git("switch", "-q", "main");
  await write(oldName, Buffer.concat([bom, Buffer.from("line 1 alice\r\nline 2\r\nline 3\r\nline 4\r\nline 5\r\nline 6\r\n")]));
  const cAlice = await commit("alice edit", "Alice");
  await git("merge", "-qm", "merge both", "feature");
  const cMerge = await git("rev-parse", "HEAD");

  await git("switch", "-qc", "side");
  await write("unrelated.md", "other\n");
  await commit("unrelated", "Carol");
  await git("switch", "-q", "main");
  await git("merge", "--no-ff", "-qm", "unrelated merge", "side");

  await write("big.md", "a".repeat(1_048_577));
  const cBig = await commit("too large", "Alice");
  await write("bin.md", Buffer.from([0xff, 0xfe, 0x00, 0x01]));
  const cBin = await commit("binary", "Alice");
  await git("rm", "-q", newName);
  const cDeleted = await commit("delete note", "Alice");

  const source = gitSource(root);
  t.after(() => source.dispose());
  const signal = new AbortController().signal;

  const listed = await source.list(newName, { most: 50, after: null, since: null }, signal);
  assert.equal(listed.state, "ready");
  assert.equal(listed.next, null);
  assert.equal(listed.mark, "git:" + cDeleted);

  const ids = listed.versions.map(v => v.id);
  assert.equal(ids[0], "git:" + cDeleted);
  assert.equal(ids[1], "git:" + cMerge);
  assert.equal(new Set(ids).size, 6);
  for (const expected of [cDeleted, cMerge, cAlice, cBob, cRename, c1]) {
    assert.ok(ids.includes("git:" + expected), "expected commit " + expected);
  }

  const byId = new Map(listed.versions.map(v => [v.id, v]));
  assert.equal(byId.get("git:" + c1)?.path, oldName);
  assert.equal(byId.get("git:" + cAlice)?.path, oldName);
  assert.equal(byId.get("git:" + cRename)?.path, newName);
  assert.equal(byId.get("git:" + c1)?.by?.name, "Alice");
  assert.equal(byId.get("git:" + c1)?.by?.email, "author@example.invalid");
  assert.equal(byId.get("git:" + c1)?.message, "initial note");
  assert.match(byId.get("git:" + c1)!.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

  const missingOid = "git:" + "0".repeat(40);
  const readMap = await source.read([
    { id: "git:" + c1, path: oldName },
    { id: "git:" + cBob, path: newName },
    { id: "git:" + cDeleted, path: newName },
    { id: "git:" + cBig, path: "big.md" },
    { id: "git:" + cBin, path: "bin.md" },
    { id: missingOid, path: newName },
    { id: "not-a-git-id", path: newName },
  ], signal);

  assert.deepEqual(readMap.get("git:" + c1), { is: "text", text: "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\n" });
  assert.deepEqual(readMap.get("git:" + cBob), { is: "text", text: "line 1\nline 2\nline 3\nline 4\nline 5\nline 6 bob\n" });
  assert.deepEqual(readMap.get("git:" + cDeleted), { is: "deleted" });
  assert.deepEqual(readMap.get("git:" + cBig), { is: "too-large" });
  assert.deepEqual(readMap.get("git:" + cBin), { is: "unreadable" });
  assert.deepEqual(readMap.get(missingOid), { is: "gone" });
  assert.deepEqual(readMap.get("not-a-git-id"), { is: "gone" });

  const blobOid = await git("rev-parse", cBob + ":" + newName);
  const blobFile = join(root, ".git/objects", blobOid.slice(0, 2), blobOid.slice(2));
  const backup = join(root, "..", "moved-blob");
  await rename(blobFile, backup);
  try {
    const damaged = await source.read([{ id: "git:" + cBob, path: newName }], signal);
    assert.deepEqual(damaged.get("git:" + cBob), { is: "unreadable" });
  } finally {
    await rename(backup, blobFile);
  }
});

test("marks late-arriving offline commits as new regardless of author timestamp", { tags: ["history.git-source"] }, async t => {
  const { root, git, write, env } = await lab(t);
  const commitAt = async (message: string, author: string, epochSeconds: number) => {
    await git("add", "-A");
    const date = epochSeconds + " +0000";
    await new Promise<void>((resolve, reject) => {
      execFile("git", ["commit", "-qm", message, "--author", author + " <author@example.invalid>"], {
        cwd: root,
        env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        timeout: 15000,
      }, error => error ? reject(error) : resolve());
    });
    return git("rev-parse", "HEAD");
  };

  await write("note.md", "base\n");
  const c0 = await commitAt("base", "Alice", 1700001000);

  await git("switch", "-qc", "offline");
  await write("note.md", "offline bob\n");
  const cBob = await commitAt("bob offline", "Bob", 1700002000);

  await git("switch", "-q", "main");
  await write("other.md", "alice later\n");
  const cAlice = await commitAt("alice later", "Alice", 1700005000);

  const source = gitSource(root);
  t.after(() => source.dispose());
  const signal = new AbortController().signal;

  const firstLook = await source.list("note.md", { most: 20, after: null, since: null }, signal);
  assert.equal(firstLook.state, "ready");
  assert.equal(firstLook.mark, "git:" + cAlice);
  assert.deepEqual(firstLook.versions.map(v => [v.id, v.isNew]), [["git:" + c0, false]]);

  const sameHead = await source.list("note.md", { most: 20, after: null, since: firstLook.mark }, signal);
  assert.deepEqual(sameHead.versions.map(v => [v.id, v.isNew]), [["git:" + c0, false]]);

  await git("merge", "--no-ff", "-qm", "arrive late", "offline");
  const afterArrival = await source.list("note.md", { most: 20, after: null, since: firstLook.mark }, signal);
  assert.equal(afterArrival.state, "ready");
  assert.deepEqual(afterArrival.versions.map(v => [v.id, v.isNew]), [
    ["git:" + cBob, true],
    ["git:" + c0, false],
  ]);

  const unknownSince = await source.list("note.md", { most: 20, after: null, since: "git:" + "f".repeat(40) }, signal);
  assert.equal(unknownSince.state, "ready");
  assert.deepEqual(unknownSince.versions.map(v => [v.id, v.isNew]), [
    ["git:" + cBob, false],
    ["git:" + c0, false],
  ]);

  await git("mv", "note.md", "renamed.md");
  const cMoved = await commitAt("rename after arrival", "Alice", 1700007000);
  const acrossRename = await source.list("renamed.md", { most: 20, after: null, since: firstLook.mark }, signal);
  assert.deepEqual(acrossRename.versions.map(v => [v.id, v.path, v.isNew]), [
    ["git:" + cMoved, "renamed.md", true],
    ["git:" + cBob, "note.md", true],
    ["git:" + c0, "note.md", false],
  ]);
});

test("reports off, empty, partial, and ignored notes cleanly with bilingual sourceSays entries", { tags: ["history.git-source"] }, async t => {
  const { root, home, at, write, commit } = await lab(t);
  const signal = new AbortController().signal;

  const nonRepo = gitSource(home);
  t.after(() => nonRepo.dispose());
  const offRes = await nonRepo.list("note.md", { most: 20, after: null, since: null }, signal);
  assert.equal(offRes.state, "off");
  assert.deepEqual(offRes.versions, []);
  assert.equal(offRes.next, null);
  assert.equal(offRes.mark, null);
  assert.equal((await nonRepo.authors!(new Map([["note.md", [1]]]), signal)).size, 0);

  const unborn = gitSource(root);
  t.after(() => unborn.dispose());
  const unbornRes = await unborn.list("note.md", { most: 20, after: null, since: null }, signal);
  assert.equal(unbornRes.state, "empty");
  assert.deepEqual(unbornRes.versions, []);
  assert.equal(unbornRes.mark, null);
  const unbornAuthors = await unborn.authors!(new Map([["note.md", [1]]]), signal);
  assert.deepEqual(unbornAuthors.get("note.md"), [{ line: 1, by: null, at: null }]);

  await write("sub/note.md", "v1\n");
  await write("tracked.ign", "tracked\n");
  await commit("first");
  await write(".gitignore", "*.ign\nsecret/\n");
  await write("untracked.ign", "hidden\n");
  await write("secret/private.md", "hidden\n");
  await write("sub/note.md", "v2\n");
  await commit("second");

  const subSource = gitSource(join(root, "sub"));
  t.after(() => subSource.dispose());
  assert.equal((await subSource.list("note.md", { most: 20, after: null, since: null }, signal)).state, "off");

  const ignoredRes = await unborn.list("untracked.ign", { most: 20, after: null, since: null }, signal);
  assert.equal(ignoredRes.state, "empty");
  assert.deepEqual(ignoredRes.versions, []);
  assert.equal(ignoredRes.mark, null);

  const ignoredFolderRes = await unborn.list("secret/private.md", { most: 20, after: null, since: null }, signal);
  assert.equal(ignoredFolderRes.state, "empty");

  const trackedIgnoredRes = await unborn.list("tracked.ign", { most: 20, after: null, since: null }, signal);
  assert.equal(trackedIgnoredRes.state, "ready");
  assert.equal(trackedIgnoredRes.versions.length, 1);

  const shallowDir = join(home, "shallow");
  await at(home, "clone", "-q", "--depth=1", "file://" + root, shallowDir);
  const shallowSource = gitSource(shallowDir);
  t.after(() => shallowSource.dispose());
  const shallowRes = await shallowSource.list("sub/note.md", { most: 20, after: null, since: null }, signal);
  assert.equal(shallowRes.state, "partial");
  assert.equal(shallowRes.versions.length, 1);
  const current = shallowRes.versions[0]!;
  assert.equal(current.message, "second");
  const text = await shallowSource.read([{ id: current.id, path: current.path }], signal);
  assert.deepEqual(text.get(current.id), { is: "text", text: "v2\n" });
  assert.equal(shallowRes.next, null);
  assert.equal(shallowRes.mark, null);
  assert.equal((await shallowSource.authors!(new Map([["sub/note.md", [1]]]), signal)).size, 0);

  const brokenRef = join(root, ".git/refs/heads/main");
  await writeFile(brokenRef, "broken\n");
  const brokenRes = await unborn.list("sub/note.md", { most: 20, after: null, since: null }, signal);
  assert.equal(brokenRes.state, "unreadable");
  assert.deepEqual(brokenRes.versions, []);

  for (const state of ["empty", "partial", "off", "unreadable"] as const) {
    assert.ok(sourceSays.git[state].en.length > 0);
    assert.ok(sourceSays.git[state].zh.length > 0);
  }
});

test("a failed backup read with readable HEAD reports partial Git history and wording that names it", { tags: ["history.git-source"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write("note.md", "head\n");
  const head = await commit("head");
  const backupHistory = new BackupHistory();
  const detach = backupHistory.bind(root, async () => { throw new Error("backup unreadable"); });
  t.after(detach);
  const source = gitSource(root, { backupHistory });
  t.after(() => source.dispose());
  const listed = await source.list("note.md", { most: 20, after: null, since: null }, t.signal);
  assert.equal(listed.state, "partial");
  assert.deepEqual(listed.versions.map(v => v.id), ["git:" + head]);
  assert.equal(listed.mark, null);
  assert.match(sourceSays.git.partial.zh, /部分历史/);
  assert.match(sourceSays.git.partial.zh, /备份读取失败/);
  assert.match(sourceSays.git.partial.en, /part of Git’s history/);
  assert.match(sourceSays.git.partial.en, /backup couldn’t be read/);
  assert.doesNotMatch(sourceSays.git.partial.en, /cloned without/);
});

test("supports SHA-256 repositories with reftable storage", { tags: ["history.git-source"] }, async t => {
  const { root, write, commit } = await lab(t, "--object-format=sha256", "--ref-format=reftable");
  await write("note.md", "alpha\nbeta\n");
  const c1 = await commit("first", "Alice");
  await write("note.md", "alpha\ngamma\n");
  const c2 = await commit("second", "Bob");
  assert.equal(c1.length, 64);
  assert.equal(c2.length, 64);

  const source = gitSource(root);
  t.after(() => source.dispose());
  const signal = new AbortController().signal;

  const listed = await source.list("note.md", { most: 10, after: null, since: "git:" + c1 }, signal);
  assert.equal(listed.state, "ready");
  assert.equal(listed.mark, "git:" + c2);
  assert.deepEqual(listed.versions.map(v => [v.id, v.isNew]), [
    ["git:" + c2, true],
    ["git:" + c1, false],
  ]);

  const texts = await source.read([
    { id: "git:" + c2, path: "note.md" },
    { id: "git:" + c1, path: "note.md" },
  ], signal);
  assert.deepEqual(texts.get("git:" + c2), { is: "text", text: "alpha\ngamma\n" });
  assert.deepEqual(texts.get("git:" + c1), { is: "text", text: "alpha\nbeta\n" });

  const authors = await source.authors!(new Map([["note.md", [1, 2]]]), signal);
  assert.deepEqual(authors.get("note.md")?.map(a => a.by?.name), ["Alice", "Bob"]);
});

test("paginates without gaps or duplicates even when new commits arrive between pages", { tags: ["history.git-source"] }, async t => {
  const { root, write, commit } = await lab(t);
  const committed: string[] = [];
  for (let i = 1; i <= 7; i++) {
    await write("note.md", "v" + i + "\n");
    committed.push(await commit("v" + i, "Alice"));
  }
  const source = gitSource(root);
  t.after(() => source.dispose());
  const signal = new AbortController().signal;

  const page1 = await source.list("note.md", { most: 3, after: null, since: null }, signal);
  assert.equal(page1.state, "ready");
  assert.equal(page1.versions.length, 3);
  assert.ok(page1.next);

  await write("note.md", "v8\n");
  await commit("v8", "Bob");
  await write("note.md", "v9\n");
  await commit("v9", "Bob");

  const page2 = await source.list("note.md", { most: 3, after: page1.next, since: null }, signal);
  assert.equal(page2.state, "ready");
  assert.equal(page2.versions.length, 3);
  assert.ok(page2.next);

  const page3 = await source.list("note.md", { most: 3, after: page2.next, since: null }, signal);
  assert.equal(page3.state, "ready");
  assert.equal(page3.versions.length, 1);
  assert.equal(page3.next, null);

  const allIds = [...page1.versions, ...page2.versions, ...page3.versions].map(v => v.id);
  assert.deepEqual(allIds, [...committed].reverse().map(id => "git:" + id));
});

test("attributes line authors across renames and returns null for uncommitted lines", { tags: ["history.git-source"] }, async t => {
  const { root, git, write, commit } = await lab(t);
  await write("old.md", "from alice\nshared\n");
  await commit("alice", "Alice");
  await git("mv", "old.md", "new.md");
  await write("new.md", "from alice\nfrom bob\n");
  await commit("bob", "Bob");

  const source = gitSource(root);
  t.after(() => source.dispose());
  const signal = new AbortController().signal;

  const authors = await source.authors!(new Map([
    ["new.md", [1, 2, 5]],
    ["never.md", [1]],
  ]), signal);
  const newLines = authors.get("new.md")!;
  assert.equal(newLines.length, 3);
  assert.equal(newLines[0]!.line, 1);
  assert.equal(newLines[0]!.by?.name, "Alice");
  assert.ok(newLines[0]!.at);
  assert.equal(newLines[1]!.line, 2);
  assert.equal(newLines[1]!.by?.name, "Bob");
  assert.ok(newLines[1]!.at);
  assert.deepEqual(newLines[2], { line: 5, by: null, at: null });
  assert.deepEqual(authors.get("never.md"), [{ line: 1, by: null, at: null }]);
});

test("lists 1,000 versions of a 700 KB note across a rename in under 300 ms", { tags: ["history.git-source"], timeout: 20000 }, async t => {
  const { root, env } = await lab(t);
  const filler = Buffer.from("x".repeat(700 * 1024 - 32) + "\n");
  await streamFastImport(root, env, async write => {
    for (let i = 0; i < 1000; i++) {
      const who = "Author " + (i % 4) + " <a" + (i % 4) + "@example.invalid> " + (1700000000 + i) + " +0000";
      const msg = "v" + String(i).padStart(4, "0") + "\n";
      const head = Buffer.from("version " + i + "\n");
      const path = i < 500 ? "notes/before.md" : "notes/after.md";
      await write("commit refs/heads/main\ncommitter " + who + "\ndata " + msg.length + "\n" + msg + "\n"
        + (i === 500 ? "D notes/before.md\n" : "")
        + "M 100644 inline " + path + "\ndata " + (head.byteLength + filler.byteLength) + "\n");
      await write(head);
      await write(filler);
      await write("\n");
    }
    await write("done\n");
  });

  const source = gitSource(root);
  t.after(() => source.dispose());
  const signal = new AbortController().signal;

  const started = performance.now();
  const collected = [];
  let cursor: string | null = null;
  do {
    const page = await source.list("notes/after.md", { most: 200, after: cursor, since: null }, signal);
    assert.equal(page.state, "ready");
    collected.push(...page.versions);
    cursor = page.next;
  } while (cursor);
  const elapsed = performance.now() - started;

  assert.equal(collected.length, 1000);
  assert.equal(collected[0]!.path, "notes/after.md");
  assert.equal(collected[499]!.path, "notes/after.md");
  assert.equal(collected[500]!.path, "notes/before.md");
  assert.equal(collected[999]!.path, "notes/before.md");
  t.diagnostic("1,000 versions of 700 KB listed in " + Math.round(elapsed) + " ms");
  assert.ok(elapsed < 300, "expected under 300 ms, took " + Math.round(elapsed) + " ms");

  const texts = await source.read([
    { id: collected[0]!.id, path: collected[0]!.path },
    { id: collected[999]!.id, path: collected[999]!.path },
  ], signal);
  const newest = texts.get(collected[0]!.id);
  const oldest = texts.get(collected[999]!.id);
  assert.equal(newest?.is, "text");
  assert.equal(oldest?.is, "text");
  if (newest?.is === "text") assert.ok(newest.text.startsWith("version 999\n"));
  if (oldest?.is === "text") assert.ok(oldest.text.startsWith("version 0\n"));
});

test("rejects on caller abort and removes temporary view on dispose", { tags: ["history.git-source"] }, async t => {
  const { root, write, commit, home } = await lab(t);
  const views = ownViews(t, home);
  await write("note.md", "hi\n");
  await commit("init");

  const source = gitSource(root);
  await assert.rejects(source.list("note.md", { most: 10, after: null, since: null }, AbortSignal.abort()));
  const listed = await source.list("note.md", { most: 10, after: null, since: null }, new AbortController().signal);
  assert.equal(listed.state, "ready");
  assert.ok((await views()).length > 0);
  await source.dispose();
  assert.deepEqual(await views(), []);
});

test("approved backup heads join HEAD once across moves and pages and lose access on desk close", { tags: ["history.git-source", "git.live-backup"] }, async t => {
  const { root, git, write, commit, home, env } = await lab(t);
  const binding = "b".repeat(64), prefix = "refs/orbit/backup/" + binding + "/history/";
  const path = "Notes/B.md", old = "A.md", signal = t.signal;
  const save = (message: string, seconds: number) => {
    Object.assign(env, { GIT_AUTHOR_DATE: seconds + " +0000", GIT_COMMITTER_DATE: seconds + " +0000" });
    return commit(message);
  };
  await write(old, "before");
  const first = await save("before", 1700000000);
  await git("switch", "-qc", "snapshot");
  await mkdir(join(root, "Notes"));
  await git("mv", old, path);
  const moved = await save("moved", 1700000001);
  await write(path, "");
  const empty = await save("empty", 1700000003);
  await git("update-ref", prefix + "confirmed", empty);
  await git("rm", "-q", path);
  const deleted = await save("deleted", 1700000003);
  await git("update-ref", prefix + "pending", deleted);
  await write(path, "not this device");
  const other = await save("unapproved", 1700000005);
  await git("update-ref", "refs/orbit/backup/" + "a".repeat(64) + "/history/confirmed", other);
  await git("switch", "-q", "main");
  await write(path, "head");
  const main = await save("main", 1700000002);
  const backupHistory = new BackupHistory();
  const source = gitSource(root, { backupHistory });
  t.after(() => source.dispose());
  const ask = { most: 10, after: null, since: null };
  const initial = await source.list(path, ask, signal);
  assert.deepEqual(initial.versions.map(v => v.id), ["git:" + main]);

  const options = { root, configDir: ".obsidian", clock: handClock().clock, deviceDir: async () => home };
  let failed = false;
  const desk = createDesk({
    options, backupHistory, carrier: new GitCarrier(options), local: projection(), mixed: () => false, paused: () => false,
    scope: async () => "c".repeat(64), sign: async line => ({ line, key: "key", signature: "sig" }),
  }, () => ({
    async approved(_, request) {
      request.throwIfAborted();
      if (failed) throw new Error(root);
      return binding;
    },
    async review() { return { backup: null, ignore: null, restore: null, lock: null }; },
    async confirm() { return false; },
  }), catalogue);
  t.after(() => desk.close());
  const independent = gitSource(root);
  t.after(() => independent.dispose());
  const separate = await independent.list(path, ask, signal);
  assert.deepEqual(separate.versions.map(v => v.id), ["git:" + main], "an unrelated source at the same root has no approval");
  const page = await source.list(path, { ...ask, most: 2, since: initial.mark }, signal);
  assert.equal(page.state, "ready");
  assert.deepEqual(page.versions.map(v => [v.id, v.isNew]), [["git:" + deleted, true], ["git:" + empty, true]]);
  assert.ok(page.next);
  assert.ok(page.mark);
  assert.ok(!JSON.stringify(page).includes(root));
  await git("update-ref", "-d", prefix + "pending");
  const rest = await source.list(path, { ...ask, after: page.next, since: initial.mark }, signal);
  assert.deepEqual(rest.versions.map(v => [v.id, v.path, v.isNew]), [
    ["git:" + main, path, false], ["git:" + moved, path, true], ["git:" + first, old, false],
  ]);
  assert.equal(rest.next, null);
  const texts = await source.read([...page.versions, ...rest.versions], signal);
  assert.deepEqual(texts.get("git:" + deleted), { is: "deleted" });
  assert.deepEqual(texts.get("git:" + empty), { is: "text", text: "" });
  assert.deepEqual(texts.get("git:" + first), { is: "text", text: "before" });
  const again = await source.list(path, { ...ask, since: page.mark }, signal);
  assert.equal(again.versions.some(v => v.isNew), false);
  const unapproved = "git:" + other;
  assert.deepEqual((await source.read([{ id: unapproved, path }], signal)).get(unapproved), { is: "gone" });
  await git("symbolic-ref", "HEAD", "refs/heads/unborn");
  const backupOnly = await source.list(path, ask, signal);
  assert.deepEqual(backupOnly.versions.map(v => v.id), [empty, moved, first].map(oid => "git:" + oid));
  await git("symbolic-ref", "HEAD", "refs/heads/main");
  failed = true;
  const partial = await source.list(path, ask, signal);
  assert.equal(partial.state, "partial");
  assert.equal(partial.mark, null);
  assert.deepEqual(partial.versions.map(v => v.id), ["git:" + main]);
  await desk.close();
  assert.deepEqual((await source.list(path, ask, signal)).versions.map(v => v.id), ["git:" + main]);
  assert.equal((await source.list(path, { ...ask, after: page.next }, signal)).versions.length, 0);
  assert.equal((await source.read([{ id: "git:" + empty, path }], signal)).get("git:" + empty)?.is, "gone");
});

test("a failed HEAD walk cannot grant later backup pages permanent access after approval ends", { tags: ["history.git-source", "git.live-backup"] }, async t => {
  const { root, home, git, write, commit } = await lab(t);
  const binding = "a".repeat(64), path = "A.md";
  await write(path, "main");
  await commit("main");
  const tree = await git("rev-parse", "HEAD^{tree}");
  await git("switch", "--orphan", "saved");
  await write(path, "earlier backup");
  const earlier = await commit("earlier");
  await write(path, "later backup");
  const later = await commit("later");
  await git("update-ref", "refs/orbit/backup/" + binding + "/history/confirmed", later);
  await git("switch", "-q", "main");
  await rename(join(root, ".git/objects", tree.slice(0, 2), tree.slice(2)), join(home, "removed-tree"));

  const backupHistory = new BackupHistory();
  const detach = backupHistory.bind(root, async () => binding);
  t.after(detach);
  const source = gitSource(root, { backupHistory });
  t.after(() => source.dispose());
  const first = await source.list(path, { most: 1, after: null, since: null }, t.signal);
  assert.equal(first.state, "partial");
  assert.ok(first.next);
  const second = await source.list(path, { most: 1, after: first.next, since: null }, t.signal);
  assert.equal(second.state, "partial");
  const both = [...first.versions, ...second.versions];
  assert.deepEqual(both.map(item => item.id), ["git:" + later, "git:" + earlier]);
  assert.deepEqual((await source.read(both, t.signal)).get("git:" + earlier), { is: "text", text: "earlier backup" });
  detach();
  const revoked = await source.read(both, t.signal);
  assert.deepEqual(both.map(item => revoked.get(item.id)?.is), ["gone", "gone"]);
});

test("a malformed UTF-16 path cannot poison another Git version in the batch", { tags: ["history.git-source"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write("A.md", "first");
  const earlier = "git:" + await commit("first");
  await write("A.md", "second");
  const later = "git:" + await commit("second");
  const source = gitSource(root);
  t.after(() => source.dispose());
  const result = await source.read([{ id: earlier, path: "A.md" }, { id: later, path: "\ud800.md" }], t.signal);
  assert.deepEqual(result.get(earlier), { is: "text", text: "first" });
  assert.deepEqual(result.get(later), { is: "gone" });
});
