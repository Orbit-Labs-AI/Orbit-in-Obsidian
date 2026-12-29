import { test } from "node:test";
import assert from "node:assert/strict";
import { lab, all } from "./lab.ts";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";
import { createVaultHistory } from "../../../../src/platform/desktop/git/vault-history.ts";

test("vault history maps authors and renames, keeps missing blobs in order, and stops at a rewritten boundary or abort", { tags: ["metrics.git-word-delta"] }, async t => {
  const { root, write, commit, git } = await lab(t);
  const life = new AbortController();
  const history = createVaultHistory(root, life.signal);
  assert.equal(await history.head(t.signal), null);
  await git("config", "user.name", "Alice");
  await git("config", "user.email", "author@example.invalid");
  assert.deepEqual(await history.self(t.signal), { name: "Alice", email: "author@example.invalid" });
  await write("old.md", "one");
  const first = await commit("first", "Bob");
  await git("mv", "old.md", "new.md");
  const tip = await commit("moved", "Alice");
  assert.equal(await history.head(t.signal), tip);
  const [recent, earlier] = await all(history.commits(tip, null, t.signal));
  assert.equal(recent!.author.local, true);
  assert.equal(earlier!.author.name, "Bob");
  assert.ok(!earlier!.author.local && !earlier!.author.person);
  assert.equal(recent!.changes[0]!.was, "old.md");
  assert.equal(recent!.changes[0]!.path, "new.md");
  const blob = recent!.changes[0]!.after!;
  const bytes = await all(history.contents([blob, "0".repeat(tip.length), blob], t.signal));
  assert.deepEqual(bytes.map(data => data && new TextDecoder().decode(data)), ["one", null, "one"]);
  assert.deepEqual((await all(history.commits(tip, first, t.signal))).map(row => row.id), [tip]);
  await assert.rejects(all(history.commits(first, tip, t.signal)), { reason: "rewritten" });
  life.abort();
  await assert.rejects(history.head(t.signal), { name: "AbortError" });
  await assert.rejects(history.self(t.signal), { name: "AbortError" });
});

test("vault history skips over-limit blobs without truncating them or shifting their neighbours", async t => {
  const { root, write, commit, git } = await lab(t);
  await write("small.md", "one");
  await write("huge.md", "x".repeat(1_048_577));
  const tip = await commit();
  const small = await git("rev-parse", tip + ":small.md"), huge = await git("rev-parse", tip + ":huge.md");
  const rows = await all(createVaultHistory(root, t.signal).contents([small, huge, small], t.signal));
  assert.deepEqual(rows.map(bytes => bytes?.length), [3, undefined, 3]);
});

test("one walk gives whole history, exact paths, blobs, authors and an incremental boundary", async t => {
  const { root, write, commit, git } = await lab(t);
  const from = "第[12]章.md", to = "commit 000\nmoved\t*.md";
  await write(from, "one\ntwo\nthree\nfour\n");
  await write("第1章.md", "not this one");
  const first = await commit("start\n\n:fake raw entry\ncommit fake", "First");
  await git("mv", "--", from, to);
  const moved = await commit("rename");
  await write(from, "a different page\n");
  const reused = await commit("reuse");
  await write(to, "one\nnew two\nthree\nfour\nfive\n");
  const last = await commit("edit", "Last");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const history = await all(repo.history(last));
  assert.deepEqual(history.map(c => c.oid), [last, reused, moved, first]);
  assert.equal(history[3]?.message, "start\n\n:fake raw entry\ncommit fake");
  assert.deepEqual(history[0]?.parents, [reused]);
  assert.equal(history[0]?.author.name, "Last");
  assert.equal(history[2]?.diffs[0]?.changes[0]?.oldPath, from);
  assert.equal(history[2]?.diffs[0]?.changes[0]?.before, history[0]?.diffs[0]?.changes[0]?.before);
  assert.equal(repo.stats.starts, 3);
  const page = await all(repo.history(last, { paths: [to] }));
  assert.deepEqual(page.map(c => c.oid), [last, moved, first]);
  assert.deepEqual((await all(repo.history(last, { paths: [from] }))).map(c => c.oid), [reused]);
  const start = repo.stats.starts;
  const recent = await all(repo.history((await repo.head())!, { after: moved, paths: [from, to] }));
  assert.deepEqual(recent.map(c => c.oid), [last, reused]);
  assert.equal(repo.stats.starts - start, 2);
  const credits = await all(repo.lineAuthors(last, new Map([[from, [1]], [to, [1, 2, 3, 4, 5]]])));
  assert.deepEqual(credits.filter(c => c.path === to).sort((a, b) => a.line - b.line).map(c => c.oid), [first, last, first, first, last]);
  assert.equal(credits.find(c => c.path === from)?.oid, reused);
  assert.equal(repo.stats.starts - start, 4);
  const combined = await all(repo.history(last, { lines: new Map([[from, [1]], [to, [1, 2, 3, 4, 5]]]) }));
  assert.deepEqual(combined.map(c => c.oid), history.map(c => c.oid));
  assert.deepEqual(combined.flatMap(c => c.credits ?? []), credits);
  assert.equal(repo.stats.starts - start, 6);
});

test("a merge keeps both parent diffs and does not claim unchanged lines from a renamed branch", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("a", "one\ntwo\nthree\nfour\nfive\n");
  const base = await commit("initial");
  await git("switch", "-qc", "other");
  await git("mv", "a", "b");
  const renamed = await commit("rename");
  await write("b", "one\ntwo\nthree\nfour\nlast change\n");
  const last = await commit("last line", "Bob");
  await git("switch", "-q", "main");
  await write("a", "first change\ntwo\nthree\nfour\nfive\n");
  const first = await commit("first line", "Alice");
  await git("merge", "-qm", "both", "other");
  const merged = await git("rev-parse", "HEAD");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const history = await all(repo.history(merged, { paths: ["b"] }));
  assert.deepEqual(new Set(history.map(c => c.oid)), new Set([base, renamed, first, last, merged]));
  assert.deepEqual(history[0]!.diffs.map(d => d.parent), [first, last]);
  const authors = await all(repo.lineAuthors(merged, new Map([["b", [1, 2, 5]]])));
  assert.deepEqual(authors.sort((a, b) => a.line - b.line).map(c => c.oid), [first, base, last]);
});

test("a copy starts its own history; moving away and replacing the source at once keeps two separate histories", async t => {
  const { root, write, commit, git } = await lab(t);
  const text = "原来的页面\n".repeat(60);
  await write("source", text);
  const original = await commit();
  await write("copy", text);
  const copy = await commit();
  await git("mv", "source", "moved");
  await write("source", "a new page\n");
  const replaced = await commit();
  await git("commit", "--allow-empty", "-qm", "empty");
  const head = await git("rev-parse", "HEAD");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const history = async (path: string) => (await all(repo.history(head, { paths: [path] }))).map(c => c.oid);
  assert.deepEqual(await history("moved"), [replaced, original]);
  assert.deepEqual(await history("copy"), [copy]);
  assert.deepEqual(await history("source"), [replaced]);
  assert.equal((await all(repo.history(head))).length, 4);
});

test("large binary data, an interrupted history and a consumer returning early do not poison the next walk", async t => {
  const { root, write, commit } = await lab(t);
  await write("binary", Buffer.alloc(128000));
  await write("x", "x\n".repeat(40000));
  const first = await commit("a".repeat(30000));
  await write("x", "x\nsecond\n");
  const head = await commit("second");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const cancelled = new AbortController();
  const stream = repo.history(head, { signal: cancelled.signal });
  assert.equal((await stream.next()).value?.oid, head);
  cancelled.abort();
  await assert.rejects(stream.next(), { kind: "cancelled" });
  for await (const item of repo.history(head)) { assert.equal(item.oid, head); break; }
  assert.equal(repo.stats.active, 0);
  assert.deepEqual((await all(repo.history(head))).map(c => c.oid), [head, first]);
});

test("a partial template copy starts a new history without losing any of the three original versions", async t => {
  const { root, write, commit } = await lab(t);
  const body = (n: number) => Array.from({ length: n }, (_, i) => "- field number " + i + "\n").join("");
  await write("Plan.md", body(29));
  await write("other.md", "x\n");
  const first = await commit("first", "Alice");
  await write("Plan.md", body(30));
  const second = await commit("second", "Alice");
  await write("Plan.md", body(31));
  await write("Part.md", body(18) + "own words of the new page, quite a few of them\n".repeat(6));
  await write("Full.md", body(30));
  const head = await commit("copied", "Bob");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const versions = async (path: string) => (await all(repo.history(head, { paths: [path] }))).map(c => c.oid);
  assert.deepEqual(await versions("Plan.md"), [head, second, first]);
  for (const path of ["Full.md", "Part.md"]) assert.deepEqual(await versions(path), [head]);
  const paths = ["Plan.md", "Part.md", "Full.md", "other.md"];
  const result = await all(repo.history(head, { lines: new Map(paths.map(path => [path, [1]])) }));
  const credits = result.flatMap(c => c.credits ?? []);
  assert.deepEqual(paths.map(path => credits.find(c => c.path === path)?.oid), [first, head, head, first]);
});

test("a line request reads no unrelated patches; NUL, -diff and a missing page cannot hide another author", async t => {
  const { root, write, commit } = await lab(t);
  await write("ok.md", "one\n");
  await write("hurt.md", "text\n");
  const first = await commit("first", "Alice");
  await write("hurt.md", "\0\0\0\0");
  await write("archive.txt", "x".repeat(1024 * 1024) + "\0tail\n");
  await commit("crash");
  await write("hurt.md", "text\nnew\n");
  await write(".gitattributes", "*.md -diff\n");
  const head = await commit("mended");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const credits = await all(repo.lineAuthors(head, new Map([["ok.md", [1]], ["hurt.md", [1, 2]], ["lost", [1]]])));
  assert.equal(credits.find(c => c.path === "ok.md")?.oid, first);
  assert.deepEqual(credits.filter(c => c.path === "hurt.md").map(c => c.oid), [head, head]);
  assert.equal(credits.find(c => c.path === "lost")?.error, "invalid-input");
  assert.ok(repo.stats.bytesOut < 32000);
});

test("an edited rename follows the prior name even when both names are requested", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("old", "one\ntwo\nthree\nfour\n");
  const first = await commit();
  await git("mv", "old", "new");
  await write("new", "one\ntwo\nthree\nlast\n");
  const second = await commit();
  await write("old", "unrelated\n");
  const head = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const credits = await all(repo.lineAuthors(head, new Map([["old", [1]], ["new", [1, 4]]])));
  assert.deepEqual(credits.map(c => c.oid), [head, second, first]);
});

test("a malformed line request belongs to that page, not the whole list", async t => {
  const { root, write, commit } = await lab(t);
  await write("valid", "line\n");
  const head = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const credits = await all(repo.lineAuthors(head, new Map([["valid", [1, 0, 3]], ["../bad", [1]]])));
  assert.equal(credits.filter(c => c.error === "invalid-input").length, 3);
  assert.equal(credits.find(c => c.path === "valid" && c.line === 1)?.oid, head);
});
