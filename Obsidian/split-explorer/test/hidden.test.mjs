import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";
import { loadModules } from "./modules.mjs";

const { core } = loadModules();
const { parseShowList, hiddenVisibility, linesForShow, revealHidden } = core("hidden");
const { isHiddenPath } = core("settings-core");

const shown = (lines, path, configDir = ".obsidian") => hiddenVisibility(path, parseShowList(lines), configDir).shown;

test("a path is hidden when any name on the way starts with a dot", () => {
  assert.equal(isHiddenPath(".claude"), true);
  assert.equal(isHiddenPath(".claude/commands/review.md"), true);
  assert.equal(isHiddenPath("Projects/App/.github/workflows/ci.yml"), true);
  assert.equal(isHiddenPath("Projects/App/notes.md"), false);
  assert.equal(isHiddenPath("Projects/v1.2/notes.md"), false, "a dot inside a name does not hide it");
});

test("a name shows hidden items with that name at any depth, a path only that one", () => {
  assert.equal(shown([".claude"], ".claude"), true);
  assert.equal(shown([".claude"], "Projects/App/.claude"), true);
  assert.equal(shown([".claude"], ".claude/commands/review.md"), true, "what is inside comes along");
  assert.equal(shown(["/.github"], ".github"), true);
  assert.equal(shown(["/.github"], "Projects/App/.github"), false);
  assert.equal(shown(["Projects/App/.vscode"], "Projects/App/.vscode/settings.json"), true);
  assert.equal(shown([], ".claude"), false, "nothing is shown by default");
});

test("each hidden name on the way needs a line, and ! hides a match again", () => {
  assert.equal(shown([".claude"], ".claude/.cache/state.json"), false);
  assert.equal(shown([".claude", ".cache"], ".claude/.cache/state.json"), true);
  assert.equal(shown([".claude", ".env"], ".claude/.env"), true);
  assert.equal(shown([".claude"], ".claude/.env"), false);
  assert.equal(shown([".github", "!/Archive/.github"], "Archive/.github"), false);
  assert.equal(shown([".github", "!/Archive/.github"], ".github"), true);
});

test(".git, the configuration folder and the history are never shown, whatever the list says", () => {
  assert.equal(shown([".*"], ".git"), false);
  assert.equal(shown([".git"], ".git/config"), false);
  assert.equal(shown([".*"], "Projects/App/.git"), false, "nested repositories too");
  assert.equal(shown([".obsidian"], ".obsidian/plugins"), false);
  assert.equal(shown([".*"], ".Obsidian"), false, "case does not matter");
  assert.equal(shown([".*"], ".obsidian-mobile", ".obsidian"), true, "only the folder Obsidian uses");
  assert.equal(shown([".*"], ".config", ".config"), false, "a custom configuration folder");
  assert.equal(shown([".*"], ".claude"), true);
  assert.equal(shown([".*", ".split-explorer-history"], ".split-explorer-history"), false, "nor the history");
  assert.equal(shown([".*"], ".SpLiT-ExPlOrEr-HiStOrY"), false, "the history exclusion ignores case");
  assert.equal(shown([".*"], ".SPLIT-EXPLORER-HISTORY/2026-10-aaaaaa.jsonl"), false, "history descendants too");
});

test("unsafe paths cannot be shown even by a wildcard", () => {
  for (const path of [
    "", ".", "..", "../.claude/notes.md", "/.claude/notes.md", ".claude/../notes.md",
    ".claude/./notes.md", ".claude//notes.md", ".claude/", ".claude\\notes.md",
    ".claude/\0notes.md", ".claude/\nnotes.md",
  ]) {
    assert.equal(shown([".*"], path), false, JSON.stringify(path));
  }
  assert.equal(shown([".*"], ".claude/notes.md"), true);
});

test("a nested custom configuration path is excluded without hiding similar paths", () => {
  const config = "Settings/.Obsidian-Custom/";
  for (const path of ["Settings/.Obsidian-Custom", "settings/.obsidian-custom/plugins/data.json", "SETTINGS/.OBSIDIAN-CUSTOM/.cache/state.json"]) {
    assert.equal(shown([".*"], path, config), false, path);
  }
  assert.equal(shown([".*"], "Settings/.Obsidian-Custom-backup/plugins/data.json", config), true);
  assert.equal(shown([".*"], "Other/.Obsidian-Custom/plugins/data.json", config), true);
  assert.equal(shown([".*"], "Settings/Obsidian/.cache", "Settings/Obsidian"), false, "the configured path need not start with a dot");
});

test("a trailing slash makes no difference to the show list", () => {
  assert.equal(shown([".claude/"], ".claude"), true);
  assert.equal(shown(["/.github/"], ".github/workflows/ci.yml"), true);
});

test("showing or hiding adds a line only when the others would not already do it", () => {
  assert.deepEqual(linesForShow([], ".claude", true), ["/.claude"]);
  assert.deepEqual(linesForShow(["/.claude"], ".claude", false), ["!/.claude"], "hiding is explicit, since hidden items can be shown by default");
  assert.deepEqual(linesForShow([".claude"], ".claude", true), [".claude"], "a name already shows it");
  assert.deepEqual(linesForShow([".claude"], ".claude", false), [".claude", "!/.claude"], "other folders named .claude stay");
  assert.deepEqual(linesForShow(["!/.claude", ".github"], ".claude", true), [".github", "/.claude"]);
  assert.deepEqual(linesForShow([".claude", "!/.claude"], ".claude", true), [".claude"], "the name shows it once the ! line goes");
  assert.deepEqual(linesForShow(["/.CLAUDE/"], ".claude", false), ["!/.claude"], "an earlier spelling goes");
});

async function revealing(t, files, shows) {
  const vault = createVault(createMemoryDisk(files));
  const { adapter } = vault;
  const deletions = [];
  const original = adapter.reconcileDeletion;
  adapter.reconcileDeletion = revealHidden(function (...args) {
    assert.ok(this === adapter);
    deletions.push(args);
    return original.apply(this, args);
  }, shows);
  t.after(() => vault.adapter.unwatch());
  await vault.load();
  deletions.length = 0;
  const listed = () => vault.getAllLoadedFiles().map(item => item.path).filter(isHiddenPath).sort();
  return { vault, adapter, deletions, listed, faults: vault.disk.faults };
}

test("listed hidden paths are indexed instead of deleted", async t => {
  const { vault, deletions, listed } = await revealing(t, { ".claude/notes.md": "text", ".env": "secret" }, path => path.startsWith(".claude"));
  assert.deepEqual(listed(), [".claude", ".claude/notes.md"]);
  assert.deepEqual(deletions, []);
  await vault.adapter.write(".claude/later.md", "more");
  assert.equal(await vault.read(vault.getFileByPath(".claude/later.md")), "more");
  assert.deepEqual(deletions, []);
});

test("a path hidden while indexing is pending goes through the original deletion", async t => {
  let visible = true;
  const { adapter, deletions, listed, faults } = await revealing(t, { ".claude/notes.md": "text" }, () => visible);
  const hold = faults.hold("lstat", { path: ".claude" });
  const pending = adapter.reconcileDeletion(".claude", ".claude", false);
  await hold.reached;
  assert.deepEqual(deletions, [], "deletion waits for indexing");
  visible = false;
  hold.release();
  await pending;
  assert.deepEqual(deletions, [[".claude", ".claude", false]]);
  await adapter.reconcileDeletion(".claude", ".claude", true);
  assert.deepEqual(listed(), []);
});

test("other paths, and listed ones gone from disk, still go through the original deletion", async t => {
  const { vault, adapter, deletions, listed } = await revealing(t, { "notes/old.md": "", ".claude/gone.md": "", ".claude/kept.md": "" }, path => path.startsWith(".claude"));
  vault.disk.outside.remove("notes/old.md");
  vault.disk.outside.remove(".claude/gone.md");
  await adapter.reconcileDeletion("notes/old.md", "notes/old.md", true);
  await adapter.reconcileDeletion(".github", ".github", true);
  await adapter.reconcileDeletion(".claude/gone.md", ".claude/gone.md");
  assert.deepEqual(deletions, [["notes/old.md", "notes/old.md", true], [".github", ".github", true], [".claude/gone.md", ".claude/gone.md"]]);
  assert.equal(vault.getAbstractFileByPath("notes/old.md"), null);
  assert.deepEqual(listed(), [".claude", ".claude/kept.md"]);
});

test("an unexpected error while indexing falls back to the original deletion", async t => {
  t.mock.method(console, "error", () => {});
  const { adapter, deletions, listed, faults } = await revealing(t, { ".claude/notes.md": "text" }, () => true);
  faults.fail("lstat", { path: ".claude", code: "EACCES" });
  await adapter.reconcileDeletion(".claude", ".claude");
  faults.assertUsed();
  assert.deepEqual(deletions, [[".claude", ".claude"]]);
  assert.deepEqual(listed(), []);
});
