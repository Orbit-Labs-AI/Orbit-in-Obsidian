import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { lab } from "../git/lab.ts";
import { shared, type Side } from "./two.ts";

const tags = ["sync.exact-commit"];
const tip = (side: Side) => side.git("rev-parse", "HEAD");
const send = () => AbortSignal.timeout(5_000);

async function commit(side: Side, message: string) {
  await side.git("add", "-A");
  await side.git("commit", "-qm", message, "--allow-empty");
  return tip(side);
}

async function privateHistory(side: Side) {
  await writeFile(join(side.root, ".git/info/exclude"), "Journal.md\n");
  await side.write("Journal.md", "for this device alone\n");
  await side.git("add", "-f", "Journal.md");
  const first = await commit(side, "start a journal");
  const secret = await side.git("rev-parse", "HEAD:Journal.md");
  const tree = await side.git("rev-parse", "HEAD^{tree}");
  await side.remove("Journal.md");
  const second = await commit(side, "remove it");
  await side.write("News.md", "for the team\n");
  const last = await commit(side, "news");
  return { last, objects: [first, second, last, secret, tree] };
}

for (const merged of [false, true]) {
  test("a removed ignored note never reaches the bare store through " + (merged ? "a merge parent" : "a later clean tip"), { tags }, async t => {
    const { add, open, server, at, there } = await shared(t);
    const author = await add("Author");
    await author.now();
    await author.stop();
    if (merged) await author.git("switch", "-qc", "drafts");
    const { objects } = await privateHistory(author);
    if (merged) {
      await author.git("switch", "-q", "main");
      await author.git("merge", "-q", "--no-ff", "-m", "include drafts", "drafts");
      objects.push(await tip(author));
    }
    const check = async () => {
      const all = await at(server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)");
      const stored = new Set(all.split("\n"));
      assert.deepEqual(objects.filter(oid => stored.has(oid)), [], "even unreachable journal objects must stay at home");
    };
    const a = await open("Author");
    const { ownCommits } = await a.now();
    await check();
    assert.ok(ownCommits && !ownCommits.kept);
    assert.equal(ownCommits.head, await tip(a));
    assert.ok(["excluded", "private"].includes(ownCommits.reason), ownCommits.reason);
    assert.equal(await a.carrier.keepBranch(ownCommits.head, send()), true);
    await a.stop();
    const again = await open("Author");
    await again.write("Later.md", "can travel\n");
    const state = await again.now();
    await check();
    assert.equal(await there("Later.md"), "can travel");
    assert.equal(await there("News.md"), "for the team");
    assert.equal(await tip(again), ownCommits.head);
    assert.deepEqual(state.ownCommits, { ...ownCommits, kept: true });
  });
}

async function pair(t: TestContext, format: "sha1" | "sha256") {
  const { home, server, at, add, open } = await shared(t);
  if (format === "sha1") return { at, server, add };
  const seed = await lab(t, "--object-format=sha256");
  await seed.write("Plan.md", "one\n");
  await seed.commit("first");
  const bare = join(home, "wide.git");
  await at(home, "clone", "-q", "--bare", seed.root, bare);
  return {
    at, server: bare,
    async add(name: string) {
      const root = join(home, name);
      await at(home, "clone", "-q", bare, root);
      await at(root, "config", "user.name", name);
      await at(root, "config", "user.email", name + "@example.invalid");
      await mkdir(join(home, name + " device"));
      return open(name);
    },
  };
}

test("concurrent hand histories survive a push race with their original identities in both object formats", { tags }, async t => {
  for (const format of ["sha1", "sha256"] as const) {
    const { at, server, add } = await pair(t, format);
    const [a, b] = await Promise.all([add("Anne"), add("Ben")]);
    await Promise.all([a.now(), b.now()]);
    assert.equal(await at(server, "rev-parse", "--show-object-format"), format);
    const entries = new Map<string, string>();
    const record = "%H %an <%ae> %aI %s";
    for (const [side, name] of [[a, "Anne"], [b, "Ben"]] as const) {
      for (const n of [1, 2, 3]) {
        await side.write(name + n + ".md", name + " " + n + "\n");
        await side.git("add", "-A");
        await side.git("commit", "-qm", name + " writes " + n, "--author", name + " <writer@example.invalid>", "--date", "2003-01-0" + n + "T08:23:00+0530");
        entries.set(name + " writes " + n, await side.git("log", "-1", "--format=" + record));
      }
    }
    await Promise.all([a.now(), b.now()]);
    await a.now();
    await b.now();
    await a.now();
    const log = (await at(server, "log", "main", "--format=" + record)).split("\n");
    for (const [subject, entry] of entries) {
      assert.deepEqual(log.filter(line => line.endsWith(" " + subject)), [entry], format);
    }
    const sharedTip = await at(server, "rev-parse", "main");
    for (const side of [a, b]) {
      assert.equal(await tip(side), sharedTip, format);
      assert.equal(await side.git("status", "--porcelain"), "", format);
      for (const name of ["Anne", "Ben"]) for (const n of [1, 2, 3]) {
        assert.equal(await side.read(name + n + ".md"), name + " " + n + "\n", format);
      }
    }
  }
});

test("rewinding or rewording local history cannot restore a colleague's older note on either device", { tags }, async t => {
  for (const edit of ["reset", "amend", "rebase"]) {
    const { add, there } = await shared(t);
    const [a, b] = await Promise.all([add("Anne"), add("Ben")]);
    await Promise.all([a.now(), b.now()]);
    await a.write("Diary.md", "my first page\n");
    const mine = await commit(a, "write a page");
    await a.now();
    await b.now();
    await b.write("Plan.md", "a newer plan\n");
    await b.now();
    await a.now();
    assert.equal(await a.read("Plan.md"), "a newer plan\n");
    if (edit === "rebase") {
      const base = await tip(a);
      await a.write("Next.md", "my second page\n");
      await commit(a, "add a page");
      await a.git("rebase", "--onto", mine, base);
    } else {
      await a.git("reset", "--hard", mine);
      if (edit === "amend") await a.git("commit", "--amend", "-qm", "write a first page");
    }
    assert.equal(await a.read("Plan.md"), "one\n");
    await a.now();
    await b.now();
    await a.now();
    assert.equal(await there("Plan.md"), "a newer plan", edit);
    assert.equal(await b.read("Plan.md"), "a newer plan\n", edit);
    if (await a.read("Plan.md") !== "a newer plan\n") {
      assert.equal(a.carrier.place("Plan.md")?.at, "held-back", edit);
    }
  }
});

test("Follow again preserves both the branch and a discarded file without silently choosing to send it", { tags }, async t => {
  const { add, there, at, server } = await shared(t);
  const [a, b] = await Promise.all([add("Anne"), add("Ben")]);
  await Promise.all([a.now(), b.now()]);
  const { last } = await privateHistory(a);
  await a.now();
  assert.equal(await a.carrier.keepBranch(last, send()), true);
  await b.now();
  await b.write("Plan.md", "Ben's current plan\n");
  await b.now();
  await a.now();
  assert.equal(await a.read("Plan.md"), "Ben's current plan\n");
  await a.git("restore", "--source=HEAD", "--", "Plan.md");
  await a.write("Other.md", "unrelated change\n");
  await a.now();
  assert.equal(await there("Other.md"), "unrelated change");
  assert.equal(await there("Plan.md"), "Ben's current plan");
  assert.equal(new Map(a.carrier.held()).get("Plan.md"), "checkout");
  await a.write("Journal.md", "a new private page\n");
  const files = () => Promise.all(["Plan.md", "News.md", "Other.md", "Journal.md"].map(a.read));
  const before = await files();
  assert.equal(await a.carrier.followAgain(last, send()), true);
  assert.deepEqual(await files(), before);
  assert.equal(await a.git("for-each-ref", "--format=%(objectname)", "refs/heads/orbit-kept-*"), last);
  assert.equal(await tip(a), await at(server, "rev-parse", "main"));
  assert.equal(await a.git("diff", "--cached", "--name-only"), "");
  await a.now();
  await b.now();
  assert.equal(await there("Plan.md"), "Ben's current plan");
  assert.equal(await b.read("Plan.md"), "Ben's current plan\n");
  assert.equal(await there("Journal.md"), null);
});
