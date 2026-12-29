import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { snapshot } from "../../../../src/platform/desktop/git-backup/snapshot.ts";
import { Folder } from "../../../../src/platform/desktop/git-carrier/folder.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { lab, openLocalGit } from "../git/lab.ts";

const info = { author: { name: "Writer", email: "writer@example.invalid" }, message: "Notes", at: 1_800_000_000_000 };
const page = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });

test("a quit after journaling keeps a private proposal, never a remote save", { tags: ["git.live-backup", "git.safe-stops"] }, async t => {
  const { root, home, at, git } = await lab(t);
  const remote = join(home, "remote");
  await at(home, "init", "-q", "--bare", remote);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const ref = "refs/orbit/backup/" + "a".repeat(64) + "/history/pending";
  const offer = {
    remote, branch: "orbit/history", expected: null, create: "backup" as const,
    approve: async () => true,
    async prepare(commit: string) {
      await repo.checkpoint([{ ref, expected: null, value: commit }], t.signal);
      return false;
    },
  };
  const result = await repo.build(null, [page("Plan.md", "one")], info, t.signal, offer);
  assert.equal(result, null);
  assert.equal(await git("show", ref + ":Plan.md"), "one");
  assert.equal(await at(remote, "for-each-ref"), "");
});

test("a new receipt or an appended receipt is not another edit, but a real edit alongside it is", { tags: ["git.live-backup", "git.safe-stops"] }, async t => {
  const { root, write } = await lab(t);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const source = { repo, folder: new Folder(root, repo.objectFormat, repo.folder, repo.common), guard: simpleGuard };
  const log = "Orbit-Ob/log/device/";
  const segment = (n: number, receipt = false) => JSON.stringify({
    v: 1, act: "abcdefghijkl." + n, n, at: new Date(info.at).toISOString(), by: { person: "writer" }, device: "device",
    via: "ui", op: receipt ? "git.record-receipt" : "tasks.add",
    do: [{ in: receipt ? "git.receipts" : "tasks.entries", id: "item" + n, seen: [], set: { line: "content" } }],
  }) + "\n" + JSON.stringify({ seal: "", of: 1, sum: "a".repeat(20) }) + "\n";
  const first = segment(1), receipt = segment(2, true);
  const parent = await repo.build(null, [page(log + "growing.jsonl", first)], info, t.signal);
  await write(log + "growing.jsonl", first + receipt);
  await write(log + "new.jsonl", receipt);
  await write(log + "mixed.jsonl", receipt + segment(3));
  await write("Plan.md", receipt);
  const plan = { parent, policy: null, at: info.at };
  const { pages } = await snapshot(source, plan, t.signal);
  assert.deepEqual(pages.map(item => item.path), [log + "mixed.jsonl", "Plan.md"]);
  await write(log + "growing.jsonl", first + receipt + segment(4));
  const batch = await snapshot(source, plan, t.signal);
  assert.ok(batch.pages.some(entry => entry.path === log + "growing.jsonl"));
});
