import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { GitProcess } from "../../../../src/platform/desktop/git/process.ts";
import { lab, openLocalGit } from "./lab.ts";

const meta = { author: { name: "Writer", email: "writer@example.invalid" }, message: "One note" };
const pages = [{ path: "Plan.md", bytes: Buffer.from("checked") }];
const yes = async () => true;

async function setup(t: TestContext, format = "sha1") {
  const { root, home, at, git, write, commit } = await lab(t, "--object-format=" + format);
  const remote = join(home, "bare remote");
  await at(home, "init", "-q", "--bare", "--object-format=" + format, remote);
  await write("Other.md", "private history");
  const head = await commit();
  await write("Plan.md", "staged");
  await git("add", "Plan.md");
  await write("Plan.md", "edited again");
  const index = join(root, ".git/index"), before = await readFile(index);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const refs = () => at(remote, "for-each-ref", "--format=%(refname) %(objectname)");
  const untouched = async () => {
    assert.equal(await git("rev-parse", "HEAD"), head);
    assert.ok(before.equals(await readFile(index)));
    assert.equal(await readFile(join(root, "Plan.md"), "utf8"), "edited again");
  };
  const publish = (branch: string, create: "empty" | "backup", approve: (id: string) => Promise<boolean> = yes) =>
    repo.build(null, pages, meta, t.signal, { remote, branch, expected: null, create, approve });
  return { head, at, git, remote, repo, refs, untouched, publish };
}

for (const format of ["sha1", "sha256"]) test(format + ": first publication sends only reviewed bytes as a root and leaves the checkout alone", { tags: ["git.first-push"] }, async t => {
  const { at, remote, repo, publish, untouched } = await setup(t, format);
  const root = await publish("main", "empty", async candidate => {
    assert.equal(await repo.known(candidate, t.signal), false);
    return true;
  });
  assert.ok(root);
  assert.equal(await at(remote, "rev-list", "-1", "--parents", "main"), root);
  assert.equal(await at(remote, "ls-tree", "--name-only", "main"), "Plan.md");
  assert.equal(await at(remote, "show", "main:Plan.md"), "checked");
  assert.equal(await repo.known(root, t.signal), true);
  await untouched();
});

for (const ref of ["refs/tags/only", "refs/heads/other"]) test("first sync refuses a remote with " + ref + " even when added at approval", { tags: ["git.first-push"] }, async t => {
  const { head, git, remote, repo, refs, publish, untouched } = await setup(t);
  let candidate = "";
  await assert.rejects(publish("main", "empty", async id => {
    candidate = id;
    await git("push", "-q", remote, head + ":" + ref);
    return true;
  }), { kind: "rejected" });
  assert.equal(await refs(), ref + " " + head);
  assert.equal(await repo.known(candidate, t.signal), false);
  await untouched();
});

test("the first backup can coexist with another history, but only under an unused backup name", { tags: ["git.first-push"] }, async t => {
  const { head, git, remote, at, repo, publish, refs, untouched } = await setup(t);
  await git("push", "-q", remote, head + ":refs/heads/main");
  for (const branch of ["private", "orbit", "orbit/history/x", "orbit/device/", "orbit/device/me/work"]) {
    await assert.rejects(publish(branch, "backup"), { kind: "invalid-input" });
  }
  await assert.rejects(repo.build(head, pages, meta, t.signal, {
    remote, branch: "orbit/history", expected: null, create: "backup", approve: yes,
  }), { kind: "invalid-input" });
  const shared = await publish("orbit/history", "backup");
  assert.ok(shared);
  await assert.rejects(publish("orbit/history", "backup"), { kind: "rejected" });
  const personal = await publish("orbit/device/one-2", "backup");
  assert.ok(personal);
  assert.equal(await at(remote, "rev-list", "-1", "--parents", "orbit/device/one-2"), personal);
  assert.equal(await refs(), [
    "refs/heads/main " + head, "refs/heads/orbit/device/one-2 " + personal, "refs/heads/orbit/history " + shared,
  ].join("\n"));
  await untouched();
});

test("a competing creator wins the reserved name without the losing candidate entering local history", { tags: ["git.first-push"] }, async t => {
  const { head, git, remote, repo, publish, refs, untouched } = await setup(t);
  const run = GitProcess.prototype.text;
  let candidate = "", leased = false;
  t.mock.method(GitProcess.prototype, "text", async function(this: GitProcess, ...args: Parameters<typeof run>) {
    if (args[0][0] === "push") leased = args[0].includes("--force-with-lease=refs/heads/orbit/history:");
    const result = await run.apply(this, args);
    if (args[0][0] === "ls-remote") await git("push", "-q", remote, head + ":refs/heads/orbit/history");
    return result;
  });
  await assert.rejects(publish("orbit/history", "backup", async id => { candidate = id; return true; }), { kind: "rejected" });
  assert.equal(leased, true);
  assert.equal(await refs(), "refs/heads/orbit/history " + head);
  assert.equal(await repo.known(candidate, t.signal), false);
  await untouched();
});

test("approval cannot redirect an already reviewed backup onto an ordinary branch", { tags: ["git.first-push"] }, async t => {
  const { repo, remote, refs, untouched } = await setup(t);
  const offer = {
    remote, branch: "orbit/device/one", create: "backup" as const, expected: null,
    async approve() { offer.branch = "private"; return true; },
  };
  const root = await repo.build(null, pages, meta, t.signal, offer);
  assert.ok(root);
  assert.equal(await refs(), "refs/heads/orbit/device/one " + root);
  await untouched();
});

test("declining the first publication discards its candidate without creating a branch", { tags: ["git.first-push"] }, async t => {
  const { publish, repo, refs, untouched } = await setup(t);
  let candidate = "";
  assert.equal(await publish("main", "empty", async id => { candidate = id; return false; }), null);
  assert.ok(candidate);
  assert.equal(await repo.known(candidate, t.signal), false);
  assert.equal(await refs(), "");
  await untouched();
});

test("deleting the new upstream during the next approval cannot turn an update back into a first push", { tags: ["git.first-push"] }, async t => {
  const { at, remote, repo, publish, refs, untouched } = await setup(t);
  const root = await publish("main", "empty");
  assert.ok(root);
  let candidate = "";
  await assert.rejects(repo.build(root, [{ path: "Plan.md", bytes: Buffer.from("next") }], meta, t.signal, {
    remote, branch: "main", expected: root, async approve(id) {
      candidate = id;
      await at(remote, "update-ref", "-d", "refs/heads/main");
      return true;
    },
  }), { kind: "rejected" });
  assert.equal(await refs(), "");
  assert.equal(await repo.known(candidate, t.signal), false);
  await untouched();
});
