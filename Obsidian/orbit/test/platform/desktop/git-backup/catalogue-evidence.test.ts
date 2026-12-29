import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { test, type TestContext } from "node:test";
import { lab, openLocalGit } from "../git/lab.ts";
import { backupHeads } from "../../../../src/platform/desktop/git-backup/catalogue.ts";
import { openCatalogue, worktreesForAgent } from "./catalogue-device.ts";

const binding = "a".repeat(64);
const other = "b".repeat(64);
const ref = (kind: "confirmed" | "pending", id = binding) => "refs/orbit/backup/" + id + "/history/" + kind;

async function vault(t: TestContext) {
  const repo = await lab(t);
  await repo.write("公开.md", "working note");
  await repo.commit("ordinary work");
  const tree = await repo.git("rev-parse", "HEAD^{tree}");
  async function save(title: string, parent?: string) {
    return repo.git("commit-tree", tree, "-m", title, ...(parent ? ["-p", parent] : []));
  }
  return { ...repo, save };
}

test("a linked checkout is the current worktree and listing it for an agent omits local directories", async t => {
  const { home, git, at } = await vault(t);
  const linked = join(home, "another copy");
  await git("worktree", "add", "-b", "topic", linked, "HEAD");
  const before = await at(linked, "rev-parse", "HEAD");
  const desk = await openCatalogue(t, linked, home, binding);
  const page = await desk.worktrees(undefined, t.signal);
  assert.equal(page.entries.length, 2);
  const here = page.entries.filter(entry => entry.here);
  assert.equal(here.length, 1);
  assert.match(here[0]!.branch ?? "", /^(refs\/heads\/)?topic$/);
  const agent = await worktreesForAgent(t, desk);
  assert.equal(agent.entries.length, 2);
  for (const { folder } of agent.entries) {
    assert.equal(isAbsolute(folder), false);
    assert.equal(folder.includes(home), false);
  }
  assert.equal(await at(linked, "symbolic-ref", "HEAD"), "refs/heads/topic");
  assert.equal(await at(linked, "rev-parse", "HEAD"), before);
});

test("a pending child is not confirmed, and a different vault's private refs are never listed", async t => {
  const { root, home, save, git } = await vault(t);
  const confirmed = await save("confirmed"), pending = await save("sent?", confirmed);
  const foreign = await save("unrelated");
  await git("update-ref", ref("confirmed"), confirmed);
  await git("update-ref", ref("pending"), pending);
  await git("update-ref", ref("confirmed", other), foreign);
  const repo = await openLocalGit(root, home);
  t.after(() => repo.dispose());
  const heads = await backupHeads(repo, binding, t.signal);
  assert.ok(heads.includes(confirmed) && heads.includes(pending));
  assert.ok(!heads.includes(foreign));
  const desk = await openCatalogue(t, root, home, binding);
  const { entries } = await desk.saves(undefined, t.signal);
  assert.equal(entries.some(row => row.commit === foreign), false);
  assert.deepEqual(entries.filter(row => row.commit === confirmed).map(row => row.confirmed), [true]);
  assert.deepEqual(entries.filter(row => row.commit === pending).map(row => row.confirmed), [false]);
});

test("an acknowledged commit still named by the pending ref appears once and is confirmed", async t => {
  const { root, home, save, git } = await vault(t);
  const commit = await save("acknowledged");
  for (const kind of ["confirmed", "pending"] as const) await git("update-ref", ref(kind), commit);
  const desk = await openCatalogue(t, root, home, binding);
  const { entries } = await desk.saves(undefined, t.signal);
  assert.deepEqual(entries.filter(row => row.commit === commit).map(row => row.confirmed), [true]);
});

test("a new backup between pages neither repeats nor displaces a saved state in the original list", async t => {
  const { root, home, save, git, env } = await vault(t);
  const branch = ref("confirmed");
  const stream = Array.from({ length: 104 }, (_, index) => [
    "commit " + branch, "mark :" + (index + 1), "committer Orbit <test@example.invalid> 1700000000 +0000",
    "data 4", "save", ...(index ? ["from :" + index] : []), "M 100644 inline note.md", "data 3",
    String(index).padStart(3, "0"), "",
  ].join("\n")).join("\n");
  execFileSync("git", ["fast-import", "--quiet"], { cwd: root, env, input: stream, timeout: 5_000 });
  const original = (await git("rev-list", branch)).split("\n");
  assert.equal(original.length, 104);
  const desk = await openCatalogue(t, root, home, binding);
  const first = await desk.saves(undefined, t.signal);
  assert.ok(first.next && first.entries.length <= 100);
  const next = await save("arrived between pages", original[0]);
  await git("update-ref", branch, next, original[0]!);
  const second = await desk.saves(first.next, t.signal);
  assert.equal(second.next, null);
  assert.ok(second.entries.length <= 100);
  const commits = [...first.entries, ...second.entries].map(row => row.commit);
  assert.ok(!commits.includes(next));
  assert.deepEqual(commits.filter(id => original.includes(id)).sort(), original.sort());
});
