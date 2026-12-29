import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { gitDesk, listSavedStates, listWorktrees, type GitDesk } from "../../../../src/contracts/git-backup.ts";
import { contract, implement, offer, Orbit, type Module } from "../../../../src/kernel/index.ts";
import { gitCatalogue } from "../../../../src/modules/git/catalogue.ts";
import { backupHeads, catalogue } from "../../../../src/platform/desktop/git-backup/catalogue.ts";
import { Disk, hash, random, Time } from "../../../kernel/store/disk.ts";
import { lab, openLocalGit } from "../git/lab.ts";
import { populate } from "../git/scale.ts";

const scope = "a".repeat(64), prefix = "refs/orbit/backup/" + scope + "/";
const signal = new AbortController().signal;

test("opening a list never switches worktrees or exposes the parent folders, even in a locked linked checkout", { tags: ["git.worktrees"] }, async t => {
  const { home, git, write, commit } = await lab(t);
  await write("note.md", "first");
  const head = await commit(), linked = join(home, "副本 with spaces");
  await git("worktree", "add", "--detach", "--lock", linked, head);
  let opens = 0;
  const browse = catalogue(async () => {
    opens++;
    return { repo: await openLocalGit(linked), binding: null };
  });
  assert.equal(opens, 0);
  const page = await browse.worktrees(undefined, signal);
  assert.equal(opens, 1);
  assert.equal(page.next, null);
  assert.equal(page.entries.length, 2);
  assert.equal(JSON.stringify(page).includes(home), false);
  assert.deepEqual(page.entries.find(row => row.here), {
    folder: "副本 with spaces", branch: null, head, bare: false, here: true, prunable: false, locked: true,
  });
  assert.equal(page.entries.find(row => !row.here)?.folder, "库 with spaces");
  assert.equal(await git("rev-parse", "HEAD"), head);
  assert.equal(await git("status", "--porcelain"), "");
  await assert.rejects(browse.saves(undefined, signal), { reason: "missing" });
});

test("an agent pages through a fixed set of checkouts without a local path, a startup read or an open Git process", { tags: ["git.worktrees", "git.saved-states"] }, async t => {
  const { root, home } = await lab(t);
  let folders = 102, scans = 0, closed = 0;
  const browse = catalogue(async () => {
    const repo = await openLocalGit(root);
    const dispose = repo.dispose.bind(repo);
    repo.dispose = async () => { await dispose(); closed++; };
    repo.worktrees = async function* () {
      scans++;
      for (let i = 0; i < folders; i++) {
        yield { path: join(home, "secret", "copy-" + i), branch: null, head: null, bare: false, locked: false, prunable: false };
      }
    };
    return { repo, binding: scope };
  });
  const git = contract({ id: "git", operations: { listWorktrees, listSavedStates } });
  const entry: Module = { of: git, load: async () => ({ default: implement(git, context => ({ operations: gitCatalogue(context) })) }) };
  const next = random(143);
  const orbit = await Orbit.open({
    disk: new Disk(), local: new Disk(), clock: new Time(), device: { id: "test-computer" },
    hash: async value => hash(value), random: length => Array.from({ length }, () => String(next(10))).join(""),
  }, [entry], {
    person: "me", workspace: { kind: "solo", name: "Vault" }, environment: { device: "computer" },
    services: [offer<Pick<GitDesk, "worktrees" | "saves">>(gitDesk, browse)],
  });
  t.after(() => orbit.close());
  const agent = orbit.as({ person: "me", agent: { id: "helper" } }, "tool");
  assert.equal(scans, 0);
  const first = (await agent.call(listWorktrees, {})).out;
  assert.equal(first.entries.length, 100);
  assert.ok(first.next);
  assert.equal(JSON.stringify(first).includes("secret"), false);
  folders = 1;
  const rest = (await agent.call(listWorktrees, { cursor: first.next })).out;
  assert.deepEqual(rest.entries.map(row => row.folder), ["copy-100", "copy-101"]);
  assert.equal(rest.next, null);
  assert.equal(scans, 1);
  assert.deepEqual((await agent.call(listSavedStates, {})).out, { entries: [], next: null });
  assert.equal(closed, 3);
});

test("a page belongs to its original backup heads even after a confirmation, a new save and a second page request", { tags: ["git.saved-states"] }, async t => {
  const work = await lab(t);
  const { root, git } = work;
  const pending = await populate(work, 103), confirmed = await git("rev-parse", "HEAD~1");
  const main = await git("rev-parse", "HEAD~2");
  await git("update-ref", prefix + "history/confirmed", confirmed);
  await git("update-ref", prefix + "history/pending", pending);
  await git("update-ref", prefix.replace(scope, "b".repeat(64)) + "history/confirmed", main);
  await git("update-ref", prefix + "history/other", main);
  await git("symbolic-ref", prefix + "other/pending", "refs/heads/main");
  const repo = await openLocalGit(root);
  try {
    assert.deepEqual((await backupHeads(repo, scope, signal)).sort(), [pending, confirmed].sort());
    assert.deepEqual(await backupHeads(repo, null, signal), []);
    assert.deepEqual(await backupHeads(repo, "", signal), []);
  } finally { await repo.dispose(); }

  let binding = scope;
  const browse = catalogue(async () => ({ repo: await openLocalGit(root), binding }));
  const first = await browse.saves(undefined, signal);
  assert.equal(first.entries.length, 100);
  assert.ok(first.next);
  assert.equal(first.entries[0]?.commit, pending);
  assert.equal(first.entries[0]?.confirmed, false);
  assert.equal(first.entries[1]?.commit, confirmed);
  assert.equal(first.entries.slice(1).every(row => row.confirmed && row.branch === "orbit/history" && row.title === "edit"), true);
  await git("update-ref", prefix + "history/confirmed", pending);
  const extra = await git("commit-tree", "HEAD^{tree}", "-p", pending, "-m", "new");
  await git("update-ref", prefix + "history/pending", extra);
  const second = await browse.saves(first.next, signal);
  assert.deepEqual(second.entries.map(row => row.commit), (await git("rev-list", "--skip=100", pending)).split("\n"));
  assert.equal(second.next, null);
  assert.equal((await browse.saves(undefined, signal)).entries[0]?.commit, extra);
  assert.deepEqual(await browse.saves(first.next, signal), second);
  await assert.rejects(browse.saves(first.next + "x", signal), { reason: "stale" });
  await assert.rejects(browse.worktrees(first.next, signal), { reason: "stale" });
  binding = "b".repeat(64);
  await assert.rejects(browse.saves(first.next, signal), { reason: "stale" });
});

test("a pending and confirmed ref for the same save count once, separately from another writer and HEAD", { tags: ["git.saved-states"] }, async t => {
  const { root, git, write, commit } = await lab(t);
  await write("note.md", "draft");
  const head = await commit("not a backup");
  const saved = await git("commit-tree", "HEAD^{tree}", "-m", "保留标题\n\nprivate body");
  const waiting = await git("commit-tree", "HEAD^{tree}", "-m", "not uploaded");
  await git("update-ref", prefix + "history/confirmed", saved);
  await git("update-ref", prefix + "history/pending", saved);
  await git("update-ref", prefix + "writer-2/pending", waiting);
  const browse = catalogue(async () => ({ repo: await openLocalGit(root), binding: scope }));
  const { entries, next } = await browse.saves(undefined, signal);
  assert.equal(next, null);
  assert.equal(entries.length, 2);
  assert.equal(entries.find(row => row.commit === waiting)?.branch, "orbit/device/writer-2");
  assert.equal(entries.find(row => row.commit === saved)?.confirmed, true);
  assert.equal(entries.find(row => row.commit === saved)?.title, "保留标题");
  assert.equal(entries.some(row => row.commit === head), false);
  assert.equal(await git("rev-parse", "HEAD"), head);
});
