import { test } from "node:test";
import { execFile } from "node:child_process";
import { createServer } from "node:https";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdir, readdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import { GitError, GitProcess, type Run } from "../../../../src/platform/desktop/git/process.ts";
import { lab, all, openLocalGit as openGit } from "./lab.ts";

const who = { name: "Writer", email: "writer@example.invalid" };
const meta = { message: "记录\n\nAn isolated commit", author: who };
const page = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });

for (const format of ["sha1", "sha256"]) test(format + ": only the bytes checked are recorded; private staging leaves the real index, refs and files untouched", async t => {
  const { root, git, write, commit } = await lab(t, "--object-format=" + format);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const born = await repo.build(null, [page("first", "start")], meta);
  assert.ok(born);
  assert.equal(await git("show", born + ":first"), "start");
  assert.equal(await repo.head(), null);
  await write("leave", "base");
  await write("gone", "remove");
  await write("note", "checked");
  const base = await commit();
  await write("leave", "staged in someone else's index");
  await git("add", "leave");
  await write("note", "saved later");
  const index = join(root, ".git/index"), before = await readFile(index);
  const checked = page("note", "checked bytes");
  const name = "-名字\n[2]\t\".md";
  const call = repo.build(base, [checked, { path: "gone", bytes: null }, page(name, "line one\n\0last")], meta);
  checked.bytes.fill(120);
  const result = await call;
  assert.ok(result);
  assert.equal(await git("show", result + ":note"), "checked bytes");
  assert.equal(await git("show", result + ":leave"), "base");
  assert.equal(await git("rev-parse", result + "^"), base);
  assert.equal(await git("log", "-1", "--format=%an:%ae:%B", result), "Writer:writer@example.invalid:" + meta.message);
  assert.equal(await git("show", result + ":" + name), "line one\n\0last");
  assert.equal((await all(repo.tree(result))).some(row => row.path === "gone"), false);
  assert.equal(await repo.build(result, [page("note", "checked bytes"), { path: "gone", bytes: null }], meta), null);
  assert.ok((await readFile(index)).equals(before));
  assert.equal(await repo.head(), base);
  assert.equal(await readFile(join(root, "note"), "utf8"), "saved later");
  assert.equal((await all(repo.refs())).length, 2);
});

test("a private tree preserves names distinguished only by case or by Unicode representation on a folding disk", async t => {
  const { root } = await lab(t);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const paths = ["Case.md", "case.md", "é.md", "e\u0301.md", ":!one", "-dash.md", "line\nwith\ttab.md"];
  const id = await repo.build(null, paths.map((path, i) => page(path, "version " + i)), meta);
  assert.ok(id);
  assert.deepEqual((await all(repo.tree(id))).map(row => row.path).sort(), [...paths].sort());
  const edit = await repo.build(id, [page(paths[2]!, "changed"), { path: paths[0]!, bytes: null }], meta);
  assert.ok(edit);
  const rows = await all(repo.objects(paths.map(path => ({ oid: edit, path }))));
  assert.deepEqual(rows.map(row => row?.bytes.toString()), [undefined, "version 1", "changed", "version 3", "version 4", "version 5", "version 6"]);
});

test("a tree update cannot silently remove a file to make a directory, replace a directory or record a duplicate", async t => {
  const { root, write, commit } = await lab(t);
  await write("x", "held");
  await write("folder/a", "keep");
  const base = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  await assert.rejects(repo.build(base, [page("x/y", "new")], meta), { kind: "invalid-input" });
  await assert.rejects(repo.build(base, [page("folder", "new")], meta), { kind: "invalid-input" });
  await assert.rejects(repo.build(base, [page("x", "old"), page("x", "new")], meta), { kind: "invalid-input" });
  const result = await repo.build(base, [{ path: "x", bytes: null }, page("x/y", "new")], meta);
  assert.ok(result);
  assert.deepEqual((await all(repo.tree(result))).map(row => row.path), ["folder/a", "x/y"]);
});

test("a refused recorder push is rebuilt on the new remote tree without ever moving the vault branch", async t => {
  const { root, home, at, git, write, commit } = await lab(t);
  await write("note", "first");
  const base = await commit();
  const remote = join(home, "bare remote");
  await at(home, "clone", "-q", "--bare", root, remote);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const peer = await repo.build(base, [page("peer", "elsewhere")], meta);
  assert.ok(peer);
  const start = repo.stats.starts;
  const ours = await repo.build(base, [page("note", "new")], meta);
  assert.ok(ours);
  const progress: number[] = [];
  await repo.push(remote, "main", peer, { progress: percent => progress.push(percent) });
  assert.ok(repo.stats.starts - start <= 6);
  assert.ok(progress.length && progress.every(percent => percent >= 0 && percent <= 100));
  await assert.rejects(repo.push(remote, "main", ours), { kind: "rejected" });
  const latest = await repo.fetch(remote, "main");
  assert.equal(latest, peer);
  const retried = await repo.build(latest, [page("note", "new")], meta);
  assert.ok(retried);
  await repo.push(remote, "main", retried);
  assert.equal(await at(remote, "show", "HEAD:peer"), "elsewhere");
  assert.equal(await at(remote, "show", "HEAD:note"), "new");
  assert.equal(await repo.head(), base);
  assert.equal(await git("show", ":note"), "first");
  await assert.rejects(repo.push("https://u:secret@example.invalid/repo", "main", retried),
    error => error instanceof Error && !String(error).includes("secret") && String(error).includes("invalid-input"));
  await assert.rejects(repo.fetch(remote, "--upload-pack=anything"), { kind: "invalid-input" });
});

test("a fetch from another clone makes the new objects available, without changing FETCH_HEAD", async t => {
  const { root, git, home, at, write, commit } = await lab(t);
  await write("a", "a");
  const base = await commit();
  const remote = join(home, "other");
  await at(home, "clone", "-q", root, remote);
  await writeFile(join(remote, "a"), "changed");
  await at(remote, "commit", "-qam", "remote");
  const tip = await at(remote, "rev-parse", "HEAD");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.fetch(remote, "main"), tip);
  assert.equal(await git("show", tip + ":a"), "changed");
  assert.equal(await repo.head(), base);
  await assert.rejects(stat(join(root, ".git/FETCH_HEAD")), { code: "ENOENT" });
});

test("a checked push can only advance the exact tip, even after a rewind or branch deletion", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("a", "a");
  const base = await commit(), peer = join(home, "peer.git");
  await at(home, "clone", "-q", "--bare", root, peer);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const first = (await repo.build(base, [page("a", "one")], meta))!;
  const next = (await repo.build(first, [page("a", "two")], meta))!;
  await assert.rejects(repo.push(peer, "main", next, { expected: first }), { kind: "rejected" });
  assert.equal(await at(peer, "rev-parse", "main"), base);
  await repo.push(peer, "main", first, { expected: base });
  await assert.rejects(repo.push(peer, "main", base, { expected: first }), { kind: "invalid-input" });
  await at(peer, "update-ref", "-d", "refs/heads/main");
  await assert.rejects(repo.push(peer, "main", next, { expected: first }), { kind: "rejected" });
  assert.equal(await at(peer, "branch", "--list"), "");
});

test("a private checkpoint keeps one held blob without changing the real index or HEAD", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("one", "was");
  const first = await commit(), old = await git("rev-parse", "HEAD:one");
  await write("one", "next");
  await write("two", "same");
  await write("Sub/.gitignore", "*.txt\n!keep.txt\n");
  const second = await commit(), rule = await git("rev-parse", "HEAD:Sub/.gitignore");
  await write("Sub/.gitignore", "local\n");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const held = await repo.project(second, new Map([["one", old]]), meta);
  const ref = "refs/orbit/work/shared";
  await repo.checkpoint([{ ref, value: held, expected: null }]);
  await assert.rejects(repo.checkpoint([{ ref, value: first, expected: null }]));
  assert.equal(await git("show", ref + ":one"), "was");
  assert.equal(await git("show", ref + ":two"), "same");
  assert.equal(await git("show", ":one"), "next");
  assert.equal(await repo.head(), second);
  const paths = ["Sub/local", "Sub/hide.txt", "Sub/keep.txt"];
  assert.deepEqual(await repo.ignored(paths, { noIndex: true }, new Map([["Sub/.gitignore", rule]])), paths.slice(0, 2));
});

test("a checked branch follows only its clean index, and never checks out files", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("a", "base");
  const base = await commit(), repo = await openGit(root), signal = t.signal;
  t.after(() => repo.dispose());
  const next = (await repo.build(base, [page("a", "shared")], meta))!;
  await write("a", "staged");
  await git("add", "a");
  await repo.follow("main", base, next, async () => {}, signal);
  assert.equal(await git("show", ":a"), "staged");
  assert.equal(await repo.head(), base);
  await git("restore", "--staged", "a");
  await repo.follow("main", base, next, async () => {}, signal);
  assert.equal(await repo.head(), next);
  assert.equal(await git("show", ":a"), "shared");
  assert.equal(await readFile(join(root, "a"), "utf8"), "staged");
});

test("ref updates compare the expected tip, wait for Git locks and never unlink somebody else's lock", async t => {
  const { root, write, commit } = await lab(t);
  await write("a", "a");
  const base = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const next = await repo.build(base, [page("a", "b")], meta);
  assert.ok(next);
  await assert.rejects(repo.updateRef("refs/heads/main", next, base), { kind: "checked-out" });
  await repo.updateRef("refs/heads/record", base, null);
  await repo.updateRef("refs/heads/record", next, base);
  await assert.rejects(repo.updateRef("refs/heads/record", base, base), { kind: "rejected" });
  const lock = join(root, ".git/refs/heads/record.lock");
  await writeFile(lock, "owned elsewhere");
  await assert.rejects(repo.updateRef("refs/heads/record", base, next), { kind: "locked" });
  assert.equal(await readFile(lock, "utf8"), "owned elsewhere");
  assert.equal(await repo.head(), base);
});

test("the caller's private folder survives restart, negotiates the local tip and repairs missing or broken metadata", async t => {
  const { root, home, at, write, commit } = await lab(t);
  for (let n = 0; n < 120; n++) await write("bin/" + n, randomBytes(10000));
  const base = await commit();
  const peer = join(home, "peer");
  await at(home, "clone", "-q", "--no-local", root, peer);
  const bytes = async () => {
    const dir = join(root, ".git/objects");
    const files = await readdir(dir, { recursive: true });
    let size = 0;
    for (const file of files) size += (await stat(join(dir, file))).size;
    return size;
  };
  let last = await bytes(), tip = base;
  for (let n = 1; n <= 3; n++) {
    await writeFile(join(peer, "note"), "revision " + n);
    await at(peer, "add", "note");
    await at(peer, "commit", "-qm", "edit");
    tip = await at(peer, "rev-parse", "HEAD");
    const repo = await openGit(root);
    try { assert.equal(await repo.fetch(peer, "main"), tip); }
    finally { await repo.dispose(); }
    const total = await bytes();
    assert.ok(total - last < 100000, "duplicate bytes: " + (total - last));
    last = total;
  }
  const dirs = (await readdir(home)).filter(name => name.startsWith("orbit-git-"));
  assert.equal(dirs.length, 1);
  const folder = join(home, dirs[0]!);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  await writeFile(join(folder, "HEAD"), "broken");
  assert.ok(await repo.build(tip, [page("note", "change")], meta));
  await writeFile(join(folder, "config"), "[invalid");
  assert.equal(await repo.fetch(peer, "main"), tip);
  await rm(folder, { recursive: true });
  assert.equal(await repo.fetch(peer, "main"), tip);
  assert.ok(await repo.build(tip, [page("note", "after")], meta));
});

test("an unborn remote branch is distinct from a missing repository and a private folder inside the vault is refused", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("a", "a");
  const head = await commit();
  const remote = join(home, "empty");
  await at(home, "init", "--bare", "-q", remote);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.fetch(remote, "history"), null);
  await repo.push(remote, "main", head);
  assert.equal(await repo.fetch(remote, "history"), null);
  await assert.rejects(repo.fetch(join(home, "missing"), "history"), { kind: "not-repository" });
  const bad = await openGit(root, root);
  t.after(() => bad.dispose());
  await assert.rejects(bad.build(head, [page("x", "abc")], meta), { kind: "invalid-input" });
});

test("a caller can cancel shared private setup without poisoning the other writer", async t => {
  const { root } = await lab(t);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const controller = new AbortController();
  const first = repo.build(null, [page("one", "a")], meta, controller.signal);
  const other = repo.build(null, [page("two", "b")], meta);
  controller.abort();
  await assert.rejects(first, { kind: "cancelled" });
  assert.ok(await other);
});

test("only the user's URL rewrites, proxy and helper run for SSH and HTTPS addresses", async t => {
  const { root, home, git, at, write, commit } = await lab(t);
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (old === undefined) delete process.env.HOME; else process.env.HOME = old; });
  await write("a", "a");
  const head = await commit();
  const remote = join(home, "peer.git");
  await at(home, "clone", "-q", "--bare", root, remote);
  const config = (...args: string[]) => at(home, "config", "--file", join(home, ".gitconfig"), ...args);
  const marker = join(home, "unexpected");
  await git("config", "credential.helper", "!echo local >> " + marker);
  await git("config", "core.sshCommand", "echo local >> " + marker);
  await git("config", "http.proxy", "http://127.0.0.1:1");
  const urls = ["git@127.0.0.1:org/repo.git", "ssh://alice@127.0.0.1:1/org/repo.git", "https://127.0.0.1:1/org/My%20Repo.git"];
  for (const url of urls) await config("--add", "url.file://" + remote + ".insteadOf", url);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  for (const url of urls) assert.equal(await repo.fetch(url, "main"), head);
  const key = join(home, "key.pem"), cert = join(home, "server.pem"), options = join(home, "local.conf");
  await writeFile(options, "[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n");
  await promisify(execFile)("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1", "-config", options,
    "-keyout", key, "-out", cert], { timeout: 5000 });
  await config("http.sslCAInfo", cert);
  await config("http.proxy", "");
  await config("credential.helper", "");
  await config("--add", "credential.helper", "!f() { echo username=reader; echo password=invented; }; f");
  let authenticated = 0;
  const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    if (req.headers.authorization === "Basic " + Buffer.from("reader:invented").toString("base64")) {
      authenticated++;
      res.writeHead(403).end("private-server-text");
    } else res.writeHead(401, { "WWW-Authenticate": 'Basic realm="offline"' }).end();
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = "https://127.0.0.1:" + address.port + "/org/repo.git";
  await assert.rejects(repo.push(url, "main", head), err => {
    assert.ok(err instanceof Error && "kind" in err);
    assert.equal(err.kind, "forbidden");
    assert.match(err.message, /push, exit \d+/);
    assert.doesNotMatch(String(err) + JSON.stringify(err), /127\.0|invented|reader|private-server-text/);
    return true;
  });
  assert.equal(authenticated, 1);
  await assert.rejects(stat(marker), { code: "ENOENT" });
});

test("a damaged private tracking ref or a fetched object pruned from the shared store can be fetched again", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("base", "a");
  await commit();
  const peer = join(home, "peer");
  await at(home, "clone", "-q", "--no-local", root, peer);
  await at(peer, "commit", "--allow-empty", "-qm", "peer");
  const tip = await at(peer, "rev-parse", "HEAD");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.fetch(peer, "main"), tip);
  const dir = join(home, (await readdir(home)).find(name => name.startsWith("orbit-git-"))!, "refs/remotes/orbit");
  const ref = join(dir, (await readdir(dir))[0]!);
  await writeFile(ref, "broken");
  assert.equal(await repo.fetch(peer, "main"), tip);
  await rm(join(root, ".git/objects", tip.slice(0, 2), tip.slice(2)));
  assert.equal(await repo.fetch(peer, "main"), tip);
  assert.equal(await at(root, "cat-file", "-t", tip), "commit");
});

test("only the last user can rebuild damaged private metadata and discard stale locks or crash reports", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("a", "body");
  const base = await commit(), peer = join(home, "peer");
  await at(home, "clone", "-q", "--no-local", root, peer);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.fetch(peer, "main"), base);
  const dir = join(home, (await readdir(home)).find(name => name.startsWith("orbit-git-"))!);
  const refs = join(dir, "refs/remotes/orbit"), lock = join(refs, (await readdir(refs))[0] + ".lock");
  const lease = join(dir, ".use-" + process.pid + "-other"), crash = join(dir, "fast_import_crash_123456789");
  await writeFile(lease, "");
  await writeFile(lock, "owned");
  await at(peer, "commit", "--allow-empty", "-qm", "new");
  const next = await at(peer, "rev-parse", "HEAD");
  await assert.rejects(repo.fetch(peer, "main"), { kind: "locked" });
  assert.equal(await readFile(lock, "utf8"), "owned");
  await rm(lease);
  assert.equal(await repo.fetch(peer, "main"), next);
  await assert.rejects(stat(lock), { code: "ENOENT" });
  await writeFile(crash, "private info");
  await writeFile(join(dir, "packed-refs"), "\0\0");
  assert.equal(await repo.fetch(peer, "main"), next);
  await assert.rejects(stat(crash), { code: "ENOENT" });
  await rm(join(dir, "HEAD"));
  await mkdir(join(dir, "HEAD"));
  assert.equal(await repo.fetch(peer, "main"), next);
  await rm(join(dir, "refs"), { recursive: true });
  await writeFile(join(dir, "refs"), "not a directory");
  assert.equal(await repo.fetch(peer, "main"), next);
  assert.equal(await repo.head(), base);
});

test("fetch retries a racing private ref once, while a push refusal goes straight to the caller", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("a", "body");
  const base = await commit(), peer = join(home, "peer");
  await at(home, "clone", "-q", "--bare", root, peer);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const run = GitProcess.prototype.text;
  let fetches = 0, pushes = 0;
  t.mock.method(GitProcess.prototype, "text", async function (this: GitProcess, args: string[], options?: Run) {
    if (args[0] === "fetch" && ++fetches !== 2) throw new GitError("rejected");
    if (args[0] === "push") { pushes++; throw new GitError("rejected"); }
    return run.call(this, args, options);
  });
  assert.equal(await repo.fetch(peer, "main"), base);
  await assert.rejects(repo.fetch(peer, "main"), { kind: "rejected" });
  assert.equal(fetches, 4);
  await assert.rejects(repo.push(peer, "main", base), { kind: "rejected" });
  assert.equal(pushes, 1);
});
