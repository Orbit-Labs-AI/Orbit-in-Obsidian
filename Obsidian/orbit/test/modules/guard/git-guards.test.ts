import assert from "node:assert/strict";
import { test } from "node:test";
import type { PathLike } from "node:fs";
import fs, { lstat, readFile, symlink } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import type { TestContext } from "node:test";
import { join } from "node:path";
import { privateFolder, privateFolders } from "../../../src/shared/orbit-root.ts";
import { digest } from "../../../src/kernel/index.ts";
import { preCommitHook } from "../../../src/modules/guard/git-hook.ts";
import { ignoredKind, sortIgnored } from "../../../src/platform/desktop/git/private-sort.ts";
import { DesktopGuard } from "../../../src/platform/desktop/guard-git.ts";
import { lab, openLocalGit } from "../../platform/desktop/git/lab.ts";

const signal = new AbortController().signal;

test("team setup checks the working copy and remembers a maintainer list removed from Git", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const { root, write, commit, git } = await lab(t);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const guard = new DesktopGuard(root, { now: Date.now }, () => repo);
  const allowed = () => guard.mayBegin(raw => raw === '{"schema":1}', t.signal);
  assert.equal(await allowed(), true);
  const path = "Tools/obsidian/sync.json";
  await write(path, '{"schema":1}');
  await commit();
  assert.equal(await allowed(), true);
  await write(path, '{"schema":1,"maintainers":["alice"]}');
  assert.equal(await allowed(), false);
  await commit();
  await git("rm", path);
  await commit();
  assert.equal(await allowed(), false);
});

test("team setup allows solo logs and empty remotes, refuses unreachable remotes and historical rosters", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const { root, write, commit, git, home, at } = await lab(t);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const guard = new DesktopGuard(root, { now: Date.now }, () => repo);
  const allowed = () => guard.mayBegin(() => true, t.signal);

  await git("remote", "add", "origin", "../offline.git");
  assert.equal(await allowed(), false);

  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "set-url", "origin", bare);
  assert.equal(await allowed(), true);

  await git("remote", "remove", "origin");
  await write(".gitattributes", "*.jsonl binary\n");
  const path = "Orbit-Ob/log/device/log.jsonl";
  await write(path, '{"v":1,"do":[{"in":"task.tasks","id":"t1","set":{"title":"solo"}}],"words":"{\\"in\\":\\"guard.maintainers\\"}"}\n');
  await commit();
  assert.equal(await allowed(), true);

  await write(path, '{"v":1,"do":[{"in":"guard.maintainers","id":"team","set":{"members":["alice"]}}]}\n');
  await commit();
  await git("rm", path);
  await commit();
  assert.equal(await allowed(), false);
});

test("team setup refuses a roster introduced only by a merge commit and handles 200 solo backup commits", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const solo = await lab(t);
  const { execFileSync } = await import("node:child_process");
  const lines: string[] = [];
  for (let i = 0; i < 200; i++) {
    const body = `{"v":1,"do":[{"in":"task.tasks","id":"t${i}","set":{}}]}\n`;
    lines.push(
      "commit refs/heads/main",
      `committer Author <author@example.invalid> ${1700000000 + i} +0000`,
      `data ${Buffer.byteLength(`backup ${i}`)}`,
      `backup ${i}`,
      `M 100644 inline Orbit-Ob/log/dev/solo-${i}.jsonl`,
      `data ${Buffer.byteLength(body)}`,
      body,
    );
  }
  lines.push("done\n");
  execFileSync("git", ["fast-import", "--quiet"], { cwd: solo.root, env: solo.env, input: lines.join("\n") });
  await solo.git("checkout", "-qf", "main");
  const soloRepo = await openLocalGit(solo.root);
  t.after(() => soloRepo.dispose());
  const soloGuard = new DesktopGuard(solo.root, { now: Date.now }, () => soloRepo);
  assert.equal(await soloGuard.mayBegin(() => true, t.signal), true);

  const merged = await lab(t);
  await merged.write("Note.md", "base");
  await merged.commit("base");
  await merged.git("checkout", "-qb", "side");
  await merged.write("Side.md", "side");
  await merged.commit("side");
  await merged.git("checkout", "-q", "main");
  await merged.write("Main.md", "main");
  await merged.commit("main");
  await merged.git("merge", "--no-commit", "--no-ff", "side");
  await merged.write("Orbit-Ob/log/dev/evil.jsonl", '{"v":1,"do":[{"in":"guard.maintainers","id":"team","set":{"members":["alice"]}}]}\n');
  await merged.git("add", "Orbit-Ob/log/dev/evil.jsonl");
  await merged.git("commit", "-qm", "evil merge");
  await merged.git("rm", "Orbit-Ob/log/dev/evil.jsonl");
  await merged.commit("clean");
  const mergedRepo = await openLocalGit(merged.root);
  t.after(() => mergedRepo.dispose());
  const mergedGuard = new DesktopGuard(merged.root, { now: Date.now }, () => mergedRepo);
  assert.equal(await mergedGuard.mayBegin(() => true, t.signal), false);
});

test("emptyRosterHistory refuses when bounded search times out", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write("Note.md", "hello");
  await commit();
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.signing.emptyRosterHistory(() => true, [], t.signal, { timeout: 1 }), false);
});

test("only an intact managed hook is compatible with the carrier; an edited hook belongs to the user", { tags: ["guard.git-hook"] }, async t => {
  const { root, write } = await lab(t);
  const body = "set -eu\nexit 1\n", hook = "#!/bin/sh\n# Orbit managed pre-commit v2 " + digest(body) + "\n" + body;
  const file = ".git/hooks/pre-commit";
  await write(file, hook);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.deepEqual((await repo.settings()).hooks, []);
  await write(file, hook + "echo user\n");
  assert.equal((await repo.settings()).hooks[0]?.name, "pre-commit");
  const guard = new DesktopGuard(root, { now: Date.now }, () => repo);
  assert.equal((await guard.syncPreCommitHook(null, signal)).status, "skipped");
  assert.equal(await readFile(join(root, file), "utf8"), hook + "echo user\n");
});

test("sorting into Orbit private storage keeps an unprotected source and never overwrites or sorts a private copy again", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit } = await lab(t);
  const path = "outbox/plan.md", folder = privateFolder.slice(0, -1);
  await write(".gitignore", "/outbox/\n");
  await commit();
  await write(path, "new");
  const desk = new DesktopGuard(root, { now: Date.now }, () => undefined);
  const sort = () => desk.sortPrivate(folder, { dryRun: false, openPaths: [] }, t.signal);
  assert.equal((await sort()).failed, 1);
  assert.equal(await readFile(join(root, path), "utf8"), "new");
  await write(".gitignore", ["/outbox/", ...privateFolders.map(dir => "/" + dir), ""].join("\n"));
  for (const dir of privateFolders) await write(dir + path, "saved");
  const to = privateFolder + "outbox/plan (2).md";
  assert.deepEqual((await sort()).moved, [{ from: path, to }]);
  assert.equal(await readFile(join(root, to), "utf8"), "new");
  for (const dir of privateFolders) assert.equal(await readFile(join(root, dir + path), "utf8"), "saved");
  assert.deepEqual((await sort()).moved, []);
});

test("sorting previews and moves only ignored, closed, non-secret files, never through a symlink or over another version", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit, home } = await lab(t);
  await write(".gitignore", "outbox/\nPrivate/\n");
  await commit();
  for (const file of ["one.md", "open.md", "owner.pem", "project/pyvenv.cfg", "project/local.md", "doc.docx", "~$doc.docx", "nested/note.md"]) {
    await write("outbox/" + file, file);
  }
  await write("Private/outbox/one.md", "the first one");
  await symlink(home, join(root, "Private/outbox/nested"), "dir");
  const desk = new DesktopGuard(root, { now: Date.now }, () => undefined);
  const sort = (dryRun: boolean) => desk.sortPrivate("Private", { dryRun, openPaths: ["outbox/open.md"] }, signal);
  const plan = await sort(true);
  assert.deepEqual(plan.moved, [{ from: "outbox/one.md", to: "Private/outbox/one (2).md" }]);
  assert.equal(plan.secrets, 1);
  assert.equal(await readFile(join(root, "outbox/one.md"), "utf8"), "one.md");
  const result = await sort(false);
  assert.deepEqual(result.moved, plan.moved);
  assert.equal(await readFile(join(root, "Private/outbox/one.md"), "utf8"), "the first one");
  assert.equal(await readFile(join(root, "Private/outbox/one (2).md"), "utf8"), "one.md");
  await assert.rejects(readFile(join(home, "note.md")), { code: "ENOENT" });
  for (const file of ["open.md", "owner.pem", "project/local.md", "doc.docx", "nested/note.md"]) {
    assert.equal(await readFile(join(root, "outbox", file), "utf8"), file);
  }
});

test("Git applies the same NFC and NFD protection to manual commits, refuses control characters and leaves configured hooks alone", { tags: ["guard.git-hook"] }, async t => {
  const { root, git, write, commit } = await lab(t);
  await write("Docs/seed.md", "seed");
  await commit();
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const desk = new DesktopGuard(root, { now: Date.now }, () => repo);
  const script = preCommitHook({ paths: ["Docs/Résumé/", "Docs/O'Brien/"], allow: ["Docs/Résumé/{login}/"], topLevel: true }, { login: "alice", person: "p1" });
  assert.equal(script.includes("\r"), false);
  assert.equal((await desk.syncPreCommitHook(script, signal)).status, "installed");
  assert.deepEqual((await repo.settings()).hooks, []);
  const check = async (path: string, held: boolean) => {
    await write(path, "note");
    await git("add", "--", path);
    const run = git("hook", "run", "pre-commit");
    if (held) await assert.rejects(run, /maintainer|control characters/); else await run;
    await git("restore", "--staged", "--", path);
  };
  await check("Docs/Résumé/history.md", true);
  await check("Docs/Résumé/history.md".normalize("NFD"), true);
  await check("Docs/O'Brien/history.md", true);
  await check("Docs/Résumé/alice/draft.md", false);
  await check("Docs/public.md", false);
  await check("Docs/.gitattributes", true);
  await check("new/another.md", true);
  if (process.platform !== "win32") await check("Docs/title\nsecond.md", true);
  await git("config", "core.hooksPath", ".other");
  assert.equal((await desk.syncPreCommitHook(null, signal)).status, "skipped");
  assert.equal(await readFile(join(root, ".git/hooks/pre-commit"), "utf8"), script);
  await git("config", "--unset", "core.hooksPath");
  assert.equal((await desk.syncPreCommitHook(null, signal)).status, "removed");
  await assert.rejects(readFile(join(root, ".git/hooks/pre-commit")), { code: "ENOENT" });
});

test("Git attributes only hold binary candidates that would be rewritten", { tags: ["guard.git-attributes"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write(".gitattributes", "*.pdf text\n*.png -text\n");
  await commit();
  for (const path of ["first.pdf", "second.png"]) await write(path, Buffer.from([0, 13, 10, 1]));
  await write("third.pdf", "unchanged\n");
  const desk = new DesktopGuard(root, { now: Date.now }, () => undefined);
  assert.deepEqual(await desk.checkBinaryAttributes(["first.pdf", "second.png", "third.pdf"], signal), ["first.pdf"]);
});

const linkPatch = (t: TestContext, after: (src: string, linkRaw: typeof fs.link) => Promise<void>) => {
  const orig = fs.link;
  fs.link = (async (src, dst) => {
    await orig(src, dst);
    await after(String(src), orig);
  }) as typeof fs.link;
  syncBuiltinESMExports();
  t.after(() => { fs.link = orig; syncBuiltinESMExports(); });
};

const sortInLab = async (root: string) => {
  const repo = await openLocalGit(root);
  try { return await sortIgnored(repo, root, "Private", { dryRun: false, openPaths: [] }, () => [], signal); }
  finally { await repo.dispose(); }
};

test("private sorting leaves a linked target and names where it lies when the source vanishes after link", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write(".gitignore", "outbox/\nPrivate/\n");
  await commit();
  await write("outbox/vanish.md", "only copy");
  linkPatch(t, async src => { await fs.unlink(src); });
  const res = await sortInLab(root);
  assert.deepEqual(res, { moved: [{ from: "outbox/vanish.md", to: "Private/outbox/vanish.md" }], removed: [], secrets: 0, waiting: 1, failed: 0 });
  assert.equal(await readFile(join(root, "Private/outbox/vanish.md"), "utf8"), "only copy");
});

test("private sorting removes only its extra link when rules change after link and leaves it if the source is gone too", { tags: ["guard.private-sort"] }, async t => {
  const first = await lab(t), second = await lab(t);
  for (const { root, write } of [first, second]) {
    await write(".gitignore", "outbox/\nPrivate/\n");
    await write("outbox/rule.md", "kept bytes");
  }
  await first.commit();
  await second.commit();
  linkPatch(t, async src => {
    await fs.writeFile(src.replace("outbox/rule.md", ".gitignore"), "outbox/\nPrivate/\n# edited\n");
    if (src.startsWith(second.root + "/")) await fs.unlink(src);
  });
  const a = await sortInLab(first.root), b = await sortInLab(second.root);
  assert.equal(a.waiting, 1);
  assert.deepEqual(a.moved, []);
  assert.equal(await readFile(join(first.root, "outbox/rule.md"), "utf8"), "kept bytes");
  await assert.rejects(lstat(join(first.root, "Private/outbox/rule.md")), { code: "ENOENT" });
  assert.equal(b.waiting, 1);
  assert.deepEqual(b.moved, [{ from: "outbox/rule.md", to: "Private/outbox/rule.md" }]);
  assert.equal(await readFile(join(second.root, "Private/outbox/rule.md"), "utf8"), "kept bytes");
});

test("private sorting tidies a third-link race only while the old path still holds the inode", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write(".gitignore", "outbox/\nPrivate/\n");
  await commit();
  await write("outbox/third.md", "third bytes");
  await write("outbox/moved-out.md", "moved-out bytes");
  linkPatch(t, async (src, linkRaw) => {
    if (src.endsWith("outbox/third.md")) await linkRaw(src, join(root, "outbox/third-extra.md"));
    if (src.endsWith("outbox/moved-out.md")) await fs.rename(src, join(root, "outbox/moved-out-away.md"));
  });
  const res = await sortInLab(root);
  assert.equal(res.failed, 0);
  assert.equal(res.waiting, 2);
  assert.deepEqual(res.moved, [{ from: "outbox/moved-out.md", to: "Private/outbox/moved-out.md" }]);
  assert.equal(await readFile(join(root, "outbox/third.md"), "utf8"), "third bytes");
  assert.equal(await readFile(join(root, "outbox/third-extra.md"), "utf8"), "third bytes");
  await assert.rejects(lstat(join(root, "Private/outbox/third.md")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, "Private/outbox/moved-out.md"), "utf8"), "moved-out bytes");
});

test("private sorting backs out safely when an error is thrown after link", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write(".gitignore", "outbox/\nPrivate/\n");
  await commit();
  await write("outbox/io-err.md", "io bytes");
  await write("outbox/stat-err.md", "stat bytes");
  let linkedStat = false;
  linkPatch(t, async src => { if (src.endsWith("outbox/stat-err.md")) linkedStat = true; });
  const origUnlink = fs.unlink, origLstat = fs.lstat;
  fs.unlink = (async (path: PathLike) => {
    if (String(path) === join(root, "outbox/io-err.md")) throw Object.assign(new Error("EIO injected"), { code: "EIO" });
    return origUnlink(path);
  }) as typeof fs.unlink;
  fs.lstat = (async (path: PathLike) => {
    if (String(path) === join(root, "outbox/stat-err.md") && linkedStat) throw Object.assign(new Error("EACCES injected"), { code: "EACCES" });
    return origLstat(path);
  }) as typeof fs.lstat;
  syncBuiltinESMExports();
  t.after(() => { fs.unlink = origUnlink; fs.lstat = origLstat; syncBuiltinESMExports(); });
  const res = await sortInLab(root);
  assert.deepEqual(res, { moved: [{ from: "outbox/stat-err.md", to: "Private/outbox/stat-err.md" }], removed: [], secrets: 0, waiting: 2, failed: 0 });
  assert.equal(await readFile(join(root, "outbox/io-err.md"), "utf8"), "io bytes");
  await assert.rejects(lstat(join(root, "Private/outbox/io-err.md")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, "Private/outbox/stat-err.md"), "utf8"), "stat bytes");
});

test("private sorting clears only ignored OS metadata from emptied folders, never unignored or non-system files", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write(".gitignore", "Private/\noutbox/junk/\noutbox/unignored/*\n!outbox/unignored/.DS_Store\noutbox/other/*\n");
  await commit();
  await write("outbox/junk/note.md", "junk folder note");
  await write("outbox/junk/.DS_Store", "finder");
  await write("outbox/unignored/note.md", "unignored folder note");
  await write("outbox/unignored/.DS_Store", "keep unignored");
  await write("outbox/other/note.md", "other folder note");
  await write("outbox/other/notes.swp", "swap bytes");
  const res = await sortInLab(root);
  assert.equal(res.failed, 0);
  assert.ok(res.removed.includes("outbox/junk"));
  await assert.rejects(lstat(join(root, "outbox/junk")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, "outbox/unignored/.DS_Store"), "utf8"), "keep unignored");
  assert.ok(!res.removed.includes("outbox/unignored"));
  assert.equal(await readFile(join(root, "outbox/other/notes.swp"), "utf8"), "swap bytes");
  assert.ok(!res.removed.includes("outbox/other"));
  assert.equal(await readFile(join(root, "Private/outbox/junk/note.md"), "utf8"), "junk folder note");
});


test("private sorting retains dev.23 distinctions for dependencies, system files, secrets and ordinary documents", { tags: ["guard.private-sort"] }, () => {
  const cases = {
    move: ["Notes/Plan.md","Assets/scan.pdf",".private-originals/scan.pdf"],
    stay: ["web/dist/bundle.js","crate/target/debug/app","tool/venv/lib/site.py","tool/virtualenv/bin/python","php/Vendor/lib/x.php","app/node_modules/pkg/index.js","app/bower_components/a.js","app/jspm_packages/a.js","app/build/out.o","app/out/x","ios/Pods/a","ios/Carthage/b","app/node_modules/pkg/.DS_Store","app/dist/__pycache__/m.pyc",".hidden/file.md","Docs/.obsidian/x.json","conflict-files-obsidian-git.md","Docs/~$report.docx","Docs/.~lock.report.odt#","Docs/notes.swp","Docs/draft.tmp",".env.example","Nested/repo/",".gitkeep"],
    system: ["Docs/.DS_Store","Docs/Thumbs.db","Docs/desktop.ini","Scripts/__pycache__/m.cpython-311.pyc","Scripts/m.pyc"],
    secret: [".env","Config/.env.local","Keys/server.pem","Keys/id.key"],
  };
  for (const [expected, names] of Object.entries(cases)) for (const path of names) assert.equal(ignoredKind(path), expected, path);
});
