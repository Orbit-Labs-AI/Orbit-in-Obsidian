import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { history } from "../../../../src/platform/desktop/git/history.ts";
import { GitProcess, type Run } from "../../../../src/platform/desktop/git/process.ts";
import { all, lab, openLocalGit as openGit } from "./lab.ts";

const feed = (root: string, input: string) => execFileSync("git", ["fast-import", "--quiet"], { cwd: root, input });
const entry = (at: number, name: string, message: string, change: string) => "commit refs/heads/main\ncommitter " + name
  + " <a@example.invalid> " + (1_700_000_000 + at) + " +0000\ndata " + message.length + "\n" + message + "\n" + change + "\n";

test("one object batch can compare a page before it takes the next object", async t => {
  const { root, write, commit } = await lab(t);
  const ids: string[] = [];
  for (let i = 0; i < 8; i++) {
    await write("n.md", String(i).repeat(100_000));
    ids.push(await commit());
  }
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const signal = AbortSignal.timeout(4000);
  let seen = 0;
  for await (const row of repo.objects(ids.map(oid => ({ oid, path: "n.md" })), { signal })) {
    await repo.changed(ids[0]!, [{ path: "n.md", bytes: row!.bytes }], signal);
    seen++;
  }
  assert.equal(seen, 8);
});

test("three histories can each list the tree of the commit they hold", async t => {
  const { root, write, commit } = await lab(t);
  for (let i = 0; i < 5; i++) { await write("n.md", String(i)); await commit(); }
  const repo = await openGit(root), head = await repo.head(), signal = AbortSignal.timeout(4000);
  t.after(() => repo.dispose());
  const walk = async () => {
    let seen = 0;
    for await (const commit of repo.history(head!, { signal })) { await all(repo.tree(commit.oid, signal)); seen++; }
    return seen;
  };
  assert.deepEqual(await Promise.all([walk(), walk(), walk()]), [5, 5, 5]);
});

test("the deadline of a walk does not run while its consumer works", async t => {
  const { root } = await lab(t);
  feed(root, Array.from({ length: 2000 }, (_, i) => entry(i, "A", "m".repeat(200), "M 100644 inline n.md\ndata 6\n" + String(i).padStart(6) + "\n")).join(""));
  const git = new GitProcess(root), stream = git.stream.bind(git);
  t.after(() => git.dispose());
  git.stream = (args: string[], options?: Run) => stream(args, { ...options, timeout: 1000 });
  let seen = 0;
  for await (const _ of history(git, await git.text(["rev-parse", "HEAD"]))) if (++seen % 100 === 0) await delay(150);
  assert.equal(seen, 2000);
});

test("a colleague's file name in another encoding, long deleted, does not end the history of other pages", async t => {
  const { root } = await lab(t), name = '"\\304\\343.md"';
  feed(root, entry(1, "Alice", "a", "M 100644 inline ok.md\ndata 4\none\n") + entry(2, "Bob", "b", "M 100644 inline " + name + "\ndata 2\nx\n")
    + entry(3, "Bob", "c", "D " + name + "\n") + entry(4, "Carol", "d", "M 100644 inline ok.md\ndata 8\none\ntwo\n"));
  const repo = await openGit(root), head = await repo.head();
  t.after(() => repo.dispose());
  const saved = (await all(repo.history(head!)))[2]!;
  const path = saved.diffs[0]!.changes[0]!.path;
  assert.deepEqual(Buffer.from(path, "latin1"), Buffer.from([196, 227, 46, 109, 100]));
  assert.ok(path.includes("\udcc4"));
  assert.equal((await all(repo.tree(saved.oid))).some(entry => entry.path === path), true);
  await assert.rejects(all(repo.objects([{ oid: saved.oid, path }])), { kind: "invalid-input" });
  assert.deepEqual((await all(repo.history(head!, { paths: ["ok.md"] }))).map(commit => commit.message), ["d", "a"]);
  assert.deepEqual((await all(repo.lineAuthors(head!, new Map([["ok.md", [1, 2]]])))).map(credit => credit.author?.name).sort(), ["Alice", "Carol"]);
});

test("the person's own core.sshCommand is used, as in dev.23", { skip: process.platform === "win32" }, async t => {
  const { root, home, write, commit } = await lab(t);
  await write("a", "a");
  await commit();
  const marker = join(home, "used"), bin = join(home, "bin"), old = { HOME: process.env.HOME, PATH: process.env.PATH };
  await mkdir(bin);
  for (const name of ["ssh", "my-ssh"]) {
    await writeFile(join(bin, name), "#!/bin/sh\necho " + name + " >> '" + marker + "'\nexit 1\n");
    await chmod(join(bin, name), 0o755);
  }
  await writeFile(join(home, ".gitconfig"), "[core]\n\tsshCommand = " + join(bin, "my-ssh") + "\n");
  Object.assign(process.env, { HOME: home, PATH: bin + ":" + old.PATH });
  t.after(() => Object.assign(process.env, old));
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  await repo.fetch("git@host.invalid:org/repo.git", "main").catch(() => {});
  assert.match(await readFile(marker, "utf8"), /^my-ssh/);
});

const withHome = (t: test.TestContext, home: string, bin?: string) => {
  const old = { HOME: process.env.HOME, PATH: process.env.PATH };
  Object.assign(process.env, { HOME: home, PATH: (bin ? bin + ":" : "") + old.PATH });
  t.after(() => Object.assign(process.env, old));
};

test("a hook that the vault's configuration declares starts no program", { skip: process.platform === "win32" }, async t => {
  const { root, home, git, write, commit } = await lab(t);
  await write("a", "a");
  const base = await commit(), marker = join(home, "ran");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  await git("config", "hook.x.event", "reference-transaction");
  await git("config", "hook.x.command", "echo ran >> '" + marker + "' #");
  await repo.updateRef("refs/heads/record", base, null);
  await assert.rejects(readFile(marker), { code: "ENOENT" });
});

test("a vault on a shared disk that the person has declared safe can be opened", { skip: process.platform === "win32" }, async t => {
  const { root, home, write, commit, at } = await lab(t), bin = join(home, "bin");
  const peer = join(home, "peer.git"), copy = join(home, "copy");
  await at(home, "init", "-q", "--bare", peer);
  await write("a", "a");
  const base = await commit(), real = execFileSync("which", ["git"]).toString().trim();
  await mkdir(bin);
  await writeFile(join(bin, "git"), "#!/bin/sh\nexport GIT_TEST_ASSUME_DIFFERENT_OWNER=1\nexec '" + real + "' \"$@\"\n");
  await chmod(join(bin, "git"), 0o755);
  await writeFile(join(home, ".gitconfig"), "[safe]\n\tdirectory = *\n");
  withHome(t, home, bin);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.head(), base);
  await Promise.all([repo.addWorktree(copy, base), repo.push(peer, "main", base)]);
  assert.equal(await readFile(join(copy, "a"), "utf8"), "a");
  assert.equal(await at(peer, "rev-parse", "main"), base);
});

test("Git's own folder and a bare repository are not working copies", async t => {
  const { root, home, at } = await lab(t), peer = join(home, "peer.git");
  await at(home, "init", "-q", "--bare", peer);
  for (const path of [join(root, ".git"), peer]) await assert.rejects(openGit(path), { kind: "not-repository" });
});

test("addresses that Git and dev.23 accept reach the person's remote", async t => {
  const { root, home, at, write, commit } = await lab(t), remote = join(home, "peer.git");
  await write("a", "a");
  const base = await commit();
  await at(home, "clone", "-q", "--bare", root, remote);
  const urls = ["work:org/repo.git", "https://org@dev.azure.invalid/org/p/_git/r", "https://host.invalid/%E4%BA%A7%E5%93%81/r.git"];
  for (const url of urls) await at(home, "config", "--file", join(home, ".gitconfig"), "--add", "url.file://" + remote + ".insteadOf", url);
  withHome(t, home);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.deepEqual(await Promise.all(urls.map(url => repo.fetch(url, "main").catch(error => error.kind))), [base, base, base]);
});

test("one line of a small page does not cost the comparison of rewritten bundles elsewhere", async t => {
  const { root, write, commit } = await lab(t);
  await write("ok.md", "one\n");
  const first = await commit("first", "Alice");
  for (let i = 0; i < 40; i++) {
    for (let k = 0; k < 4; k++) await write("plugin" + k + "/main.js", Array.from({ length: 30_000 }, (_, n) => "function f" + n + "(){return " + (n % 9 === i % 9 ? i : n) * (k + 1) + "}\n").join(""));
    await commit("build " + i);
  }
  const repo = await openGit(root), head = await repo.head();
  t.after(() => repo.dispose());
  const start = performance.now();
  execFileSync("git", ["log", "--raw", "-M", "--format=%H", head!], { cwd: root });
  const plain = performance.now() - start;
  const credits = await all(repo.lineAuthors(head!, new Map([["ok.md", [1]]])));
  const own = performance.now() - start - plain;
  assert.equal(credits[0]?.oid, first);
  t.diagnostic("git log -M " + Math.round(plain) + " ms, library " + Math.round(own) + " ms");
  assert.ok(own < 5 * plain + 250);
});

test("all streams release Git before the first answer; object pages and interrupted raw walks continue at the next row", async t => {
  const { root } = await lab(t);
  feed(root, entry(1, "A", "first", "M 100644 inline note\ndata 3\nabc\n") + entry(2, "B", "next", "M 100644 inline note\ndata 3\ndef\n"));
  const repo = await openGit(root), head = (await repo.head())!, base = (await all(repo.history(head)))[1]!.oid;
  t.after(() => repo.dispose());
  for (const rows of [repo.history(head), repo.tree(head), repo.refs(), repo.worktrees(), repo.diff(base, head), repo.objects([{ oid: head }])]) {
    const first = await rows.next();
    assert.ok(!first.done);
    assert.equal(repo.stats.active, 0);
    await rows.return(undefined);
  }
  assert.deepEqual((await all(repo.history(head, { offset: 1 }))).map(c => c.oid), [base]);
  const start = repo.stats.starts;
  const items = await all(repo.objects(Array.from({ length: 1025 }, (_, i) => ({ oid: i % 2 ? head : base, path: "note" }))));
  assert.equal(repo.stats.starts - start, 2);
  assert.equal(items.length, 1025);
  assert.equal(items[1023]?.bytes.toString(), "def");
  assert.equal(items[1024]?.bytes.toString(), "abc");
});

test("unusual author fields retain the available identity and date without hiding ordinary commits", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("note", "text");
  let parent = await commit("first", "Alice");
  const tree = await git("rev-parse", "HEAD^{tree}");
  for (const author of [" <a@b> 10 +0000", "<a@b> 10 +0000", "A <a@b> -5000 +0000", "A <a@b> 10 +051800", "A <a<b>@c> 10 +0000"]) {
    const input = "tree " + tree + "\nparent " + parent + "\nauthor " + author + "\ncommitter C <c@d> 1700000000 +0000\n\nodd\n";
    parent = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { cwd: root, input }).toString().trim();
  }
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const authors = (await all(repo.history(parent))).map(c => c.author);
  assert.deepEqual(authors.map(a => !!a.unusual), [true, true, true, true, true, false]);
  assert.equal(authors[2]?.at, -5000000);
  assert.equal(authors[3]?.email, "a@b");
  assert.equal(authors[5]?.name, "Alice");
});
