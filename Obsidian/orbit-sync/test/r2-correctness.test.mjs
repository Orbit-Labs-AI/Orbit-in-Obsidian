import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { scratch, configSyncFor, syncFile, countingGit, installWindow } from "./config-fixtures.mjs";

const require = createRequire(import.meta.url);
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");
const OrbitSyncPlugin = require("../src/plugin");
const { MarkdownView } = require("obsidian");

const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x0d, 0x0a, 0x41, 0x0a]);

test("SL-P0-1 & SL-P1-1: untrusted new .gitattributes is masked with empty file so index rules never run, local edits hold, and symlinks unlink safely", async () => {
  const s = scratch();
  const restoreWin = installWindow();
  try {
    const bob = s.clone("bob");
    s.commit(s.maint, "sync config", { "Tools/obsidian/sync.json": syncFile(["maint"]) });
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.commit(bob, "untrusted gitattributes", { ".gitattributes": "* text eol=lf\n" }, "bob");
    s.git(bob, "push", "-q", "origin", "collab");
    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    const { git } = countingGit(s.maint, s.env);
    const { config: cs } = configSyncFor(s.maint, { git, login: "bob", members: [{ id: "maint", name: "maint" }, { id: "bob", name: "bob" }] });
    await cs.readSync();
    const rolled = await cs.verifyPulledObsidian([".gitattributes"]);
    assert.deepEqual(rolled, [".gitattributes"]);
    assert.equal(fs.readFileSync(path.join(s.maint, ".gitattributes"), "utf8"), "");
    assert.equal(fs.existsSync(path.join(s.maint, ".gitattribute")), false);
    const attrOut = execFileSync("git", ["check-attr", "text", "eol", "--", "assets/pic.png"], { cwd: s.maint, env: s.env, encoding: "utf8" });
    assert.match(attrOut, /text: unspecified/);
    assert.match(attrOut, /eol: unspecified/);
    fs.mkdirSync(path.join(s.maint, "assets"), { recursive: true });
    fs.writeFileSync(path.join(s.maint, "assets/pic.png"), PICTURE);
    const eng = engineFor(s, s.maint, { hooks: { verifyObsidian: (ps, before) => cs.verifyPulledObsidian(ps, before) } });
    eng.localRolledBack.set(".gitattributes", execFileSync("git", ["rev-parse", "HEAD:.gitattributes"], { cwd: s.maint, env: s.env, encoding: "utf8" }).trim());
    eng.touch("assets/pic.png");
    await eng.cycle("change");
    const stored = execFileSync("git", ["cat-file", "blob", "collab:assets/pic.png"], { cwd: s.remote, env: s.env });
    assert.deepEqual(stored, PICTURE);

    fs.writeFileSync(path.join(s.maint, ".gitattributes"), "* text\n");
    const heldOk = await cs.restoreTrusted(".gitattributes", "bob");
    assert.equal(heldOk, false);
    assert.ok(cs.problems.has("untrusted-.gitattributes"));

    const target = path.join(s.maint, "secret.txt");
    fs.writeFileSync(target, "keep-secret\n");
    fs.rmSync(path.join(s.maint, ".gitattributes"));
    fs.symlinkSync(target, path.join(s.maint, ".gitattributes"));
    const symOk = await cs.maskCommittedGitattributes(".gitattributes");
    assert.equal(symOk, true);
    assert.equal(fs.lstatSync(path.join(s.maint, ".gitattributes")).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(path.join(s.maint, ".gitattributes"), "utf8"), "");
    assert.equal(fs.readFileSync(target, "utf8"), "keep-secret\n");
  } finally { restoreWin(); s.cleanup(); }
});

test("SL-P1-2: untracked non-maintainer .gitattributes is reverted before attributeRewrites so sibling binary syncs and afterRevert runs", async () => {
  const s = scratchRepos();
  try {
    const reverted = [];
    const bob = engineFor(s, s.bob, {
      hooks: {
        filterCommit: entries => ({
          stage: entries.map(e => e.path).filter(p => !p.endsWith(".gitattributes")),
          revert: entries.map(e => e.path).filter(p => p.endsWith(".gitattributes")),
        }),
        afterRevert: paths => { reverted.push(...paths); },
      },
    });
    await bob.cycle("manual");
    fs.mkdirSync(path.join(s.bob, "docs"), { recursive: true });
    fs.writeFileSync(path.join(s.bob, "docs/.gitattributes"), "*.png text eol=lf\n");
    fs.writeFileSync(path.join(s.bob, "docs/pic.png"), PICTURE);
    bob.touch("docs/.gitattributes");
    bob.touch("docs/pic.png");
    await bob.cycle("change");
    assert.deepEqual(reverted, ["docs/.gitattributes"]);
    assert.equal(fs.existsSync(path.join(s.bob, "docs/.gitattributes")), false);
    const stored = execFileSync("git", ["cat-file", "blob", "collab:docs/pic.png"], { cwd: s.remote, env: s.env });
    assert.deepEqual(stored, PICTURE);
  } finally { s.cleanup(); }
});

test("SL-P0-2: writeThroughEditor aborts with changed if user types or starts IME composition during await adapter.read()", async () => {
  let docText = "hello world\n";
  let dispatches = 0;
  let composing = false;
  let onRead = null;
  const view = Object.assign(new MarkdownView(), {
    file: { path: "notes/a.md" },
    lastSavedData: "hello world\n",
    getMode: () => "source",
    getViewData: () => docText,
    save: async () => {},
    editor: {
      getValue: () => docText,
      cm: {
        get composing() { return composing; },
        dispatch: () => { dispatches++; },
      },
    },
  });
  const plugin = Object.create(OrbitSyncPlugin.prototype);
  plugin.app = { vault: { adapter: { read: async () => { onRead?.(); return "hello world\n"; } } } };

  onRead = () => { docText = "hello LIVE TYPING world\n"; };
  const r1 = await plugin.writeThroughEditor(view, "hello remote\n", "hello world\n", [view]);
  assert.equal(r1, "changed");
  assert.equal(dispatches, 0);
  assert.equal(docText, "hello LIVE TYPING world\n");

  docText = "hello world\n";
  onRead = () => { composing = true; };
  const r2 = await plugin.writeThroughEditor(view, "hello remote\n", "hello world\n", [view]);
  assert.equal(r2, "changed");
  assert.equal(dispatches, 0);
});

test("SL-P1-3: holdReload keeps Source view held even when sibling Reading view reloads theirsText first", async () => {
  let readingText = "old\n", sourceText = "old unsaved\n", sourceSetCalls = 0;
  const readingView = {
    file: { path: "notes/a.md" },
    containerEl: { isConnected: true },
    lastSavedData: "old\n",
    getMode: () => "preview",
    getViewData: () => readingText,
    setViewData(next) { readingText = next; },
    editor: { getValue: () => readingText },
  };
  const sourceView = {
    file: { path: "notes/a.md" },
    containerEl: { isConnected: true },
    lastSavedData: "old\n",
    getMode: () => "source",
    getViewData: () => sourceText,
    setViewData(next) { sourceSetCalls++; sourceText = next; },
    editor: { getValue: () => sourceText, cm: { composing: false } },
  };
  const plugin = Object.create(OrbitSyncPlugin.prototype);
  plugin.markdownViews = () => [readingView, sourceView];
  plugin.app = {
    workspace: { getLeavesOfType: () => [{ view: readingView }, { view: sourceView }] },
    vault: { on: () => ({}), offref: () => {} },
  };
  const session = await plugin.editorSession(async () => ["notes/a.md"]);
  assert.ok(session);
  session.holdReload(true);
  readingView.setViewData("theirs\n", false);
  assert.equal(readingText, "theirs\n");
  sourceView.setViewData("theirs\n", false);
  assert.equal(sourceSetCalls, 0);
  assert.equal(sourceText, "old unsaved\n");
  session.close();
});

test("SL-P1-4: staged multi-segment and unstaged case-only folder/file renames commit new spelling cleanly", async () => {
  const s = scratchRepos();
  try {
    s.commitAs(s.maint, "seed nested", { "Docs/Sub/a.md": "hello\n", "Note.md": "top\n" });
    const bob = engineFor(s, s.bob);
    await bob.cycle("manual");

    s.git(s.bob, "mv", "Docs", "_tmp_dir");
    s.git(s.bob, "mv", "_tmp_dir", "docs");
    s.git(s.bob, "mv", "docs/Sub", "docs/_tmp_sub");
    s.git(s.bob, "mv", "docs/_tmp_sub", "docs/sub");
    bob.touch("docs/sub/a.md");
    await bob.cycle("change");
    assert.equal(s.remoteText("docs/sub/a.md"), "hello\n");
    assert.equal(s.remoteText("Docs/Sub/a.md"), null);

    const tmp = path.join(s.bob, "_tmp_note.md");
    fs.renameSync(path.join(s.bob, "Note.md"), tmp);
    fs.renameSync(tmp, path.join(s.bob, "note.md"));
    const origText = bob.git.text.bind(bob.git);
    let injected = false;
    bob.git.text = async (args, opts) => {
      if (!injected && args[0] === "status" && args.includes("--porcelain=v1")) {
        injected = true;
        return " D Note.md\0?? note.md\0";
      }
      return origText(args, opts);
    };
    bob.touch("note.md");
    await bob.cycle("change");
    assert.equal(s.remoteText("note.md"), "top\n");
    assert.equal(s.remoteText("Note.md"), null);
  } finally { s.cleanup(); }
});

test("SL-P2-1: settleEditors preserves CRLF and UTF-8 BOM on remote rename and remote delete", async () => {
  const s = scratchRepos();
  try {
    const bomCrlf = "\uFEFFline1\r\nline2\r\n";
    s.commitAs(s.maint, "seed crlf bom", { "a.md": bomCrlf, "b.md": bomCrlf });
    const bob = engineFor(s, s.bob);
    await bob.cycle("manual");
    const before = s.git(s.bob, "rev-parse", "HEAD").trim();

    s.git(s.maint, "mv", "a.md", "renamed.md");
    fs.writeFileSync(path.join(s.maint, "renamed.md"), "\uFEFFline1\r\nline2\r\nremote\r\n");
    s.git(s.maint, "rm", "-q", "b.md");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "rename a and delete b");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    const session = {
      paths: ["a.md", "b.md"],
      read: async p => ({ text: p === "a.md" ? "local1\nline2\n" : "local-del\nline2\n", base: "line1\nline2\n", seen: [] }),
      write: async () => true,
      redirect: async () => true,
      close() {},
    };
    await bob.settleEditors(session, before);
    const renamedDisk = fs.readFileSync(path.join(s.bob, "renamed.md"), "utf8");
    const deletedDisk = fs.readFileSync(path.join(s.bob, "b.md"), "utf8");
    assert.ok(renamedDisk.startsWith("\uFEFF") && !renamedDisk.startsWith("\uFEFF\uFEFF"));
    assert.ok(renamedDisk.includes("\r\n") && !renamedDisk.replace(/\r\n/g, "").includes("\n"));
    assert.ok(deletedDisk.startsWith("\uFEFF") && !deletedDisk.startsWith("\uFEFF\uFEFF"));
    assert.ok(deletedDisk.includes("\r\n") && !deletedDisk.replace(/\r\n/g, "").includes("\n"));
  } finally { s.cleanup(); }
});
