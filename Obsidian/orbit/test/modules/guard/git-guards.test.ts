import assert from "node:assert/strict";
import { test } from "node:test";
import fs, { lstat, readFile, symlink } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { privateFolder, privateFolders } from "../../../src/shared/orbit-root.ts";
import { digest } from "../../../src/kernel/index.ts";
import { preCommitHook } from "../../../src/modules/guard/git-hook.ts";
import { ignoredKind } from "../../../src/platform/desktop/git/private-sort.ts";
import { DesktopGuard } from "../../../src/platform/desktop/guard-git.ts";
import { lab, openLocalGit } from "../../platform/desktop/git/lab.ts";

const signal = new AbortController().signal;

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

test("private sorting retains dev.23 distinctions for dependencies, system files, secrets and ordinary documents", { tags: ["guard.private-sort"] }, () => {
  const cases = {
    move: ["Notes/Plan.md","Assets/scan.pdf",".private-originals/scan.pdf"],
    stay: ["web/dist/bundle.js","crate/target/debug/app","tool/venv/lib/site.py","tool/virtualenv/bin/python","php/Vendor/lib/x.php","app/node_modules/pkg/index.js","app/bower_components/a.js","app/jspm_packages/a.js","app/build/out.o","app/out/x","ios/Pods/a","ios/Carthage/b","app/node_modules/pkg/.DS_Store","app/dist/__pycache__/m.pyc",".hidden/file.md","Docs/.obsidian/x.json","conflict-files-obsidian-git.md","Docs/~$report.docx","Docs/.~lock.report.odt#","Docs/notes.swp","Docs/draft.tmp",".env.example","Nested/repo/",".gitkeep"],
    system: ["Docs/.DS_Store","Docs/Thumbs.db","Docs/desktop.ini","Scripts/__pycache__/m.cpython-311.pyc","Scripts/m.pyc"],
    secret: [".env","Config/.env.local","Keys/server.pem","Keys/id.key"],
  };
  for (const [expected, names] of Object.entries(cases)) for (const path of names) assert.equal(ignoredKind(path), expected, path);
});

test("private sorting removes its hardlink target on concurrent nlink race and clears ignored OS metadata in emptied folders", { tags: ["guard.private-sort"] }, async t => {
  const { root, write, commit } = await lab(t);
  await write(".gitignore", "outbox/\nPrivate/\n");
  await commit();
  await write("outbox/race.md", "racing");
  await write("outbox/shell/note.md", "move me");
  await write("outbox/shell/.DS_Store", "finder junk");
  const extra = join(root, "outbox/extra-link.md");
  const origLink = fs.link;
  let injected = false;
  fs.link = (async (src, dst) => {
    await origLink(src, dst);
    if (!injected && String(src).endsWith("outbox/race.md")) {
      injected = true;
      await origLink(src, extra);
    }
  }) as typeof fs.link;
  syncBuiltinESMExports();
  t.after(() => {
    fs.link = origLink;
    syncBuiltinESMExports();
  });
  const desk = new DesktopGuard(root, { now: Date.now }, () => undefined);
  const res = await desk.sortPrivate("Private", { dryRun: false, openPaths: [] }, t.signal);
  assert.equal(injected, true);
  assert.equal(res.waiting, 1);
  assert.deepEqual(res.moved, [{ from: "outbox/shell/note.md", to: "Private/outbox/shell/note.md" }]);
  await assert.rejects(lstat(join(root, "Private/outbox/race.md")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, "outbox/race.md"), "utf8"), "racing");
  assert.ok(res.removed.includes("outbox/shell"));
  await assert.rejects(lstat(join(root, "outbox/shell")), { code: "ENOENT" });
});
