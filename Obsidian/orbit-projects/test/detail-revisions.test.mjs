import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { answer, item, projectSession, repo } from "./helpers/project-session.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";

const a = "a".repeat(40), b = "b".repeat(40);
const pull = head => pullRequest(repo, 1, { head, requested: ["alice"] });
const target = { ...item, kind: "pull" };
const gateFor = (gate, op, reply) => gate.perform({ op }, { whole: () => reply });

async function fixture(t) {
  const gate = createGate();
  const h = await projectSession(t, ({ path, method, body }) => {
    if (path.endsWith("/pulls")) return answer([h.pull]);
    if (path.endsWith("/pulls/1")) return answer(h.pull);
    if (path.endsWith("/status")) return answer({ statuses: [] });
    if (path.endsWith("/check-runs")) return gateFor(gate, "checks", answer({ check_runs: [
      { id: 1, status: "completed", conclusion: path.includes(a) ? "success" : "failure" },
    ] }));
    if (path.endsWith("/files")) return gateFor(gate, "files", answer([{ filename: "test.js", patch: h.pull.head.sha }]));
    if (path.endsWith("/merge")) return h.merge;
    if (path.endsWith("/reviews") && method === "POST") return answer({ id: 1, state: "APPROVED", commit_id: body.commit_id });
    if (path.endsWith("/graphql")) {
      const sha = h.pull.head.sha;
      const node = { headRefOid: sha, commits: { nodes: [{ commit: { oid: sha } }] } };
      return gateFor(gate, "states", answer({ data: { repository: { p1: node, issueOrPullRequest: node } } }));
    }
    return answer([]);
  });
  h.plugin.afterOwnAction = () => {};
  h.pull = pull(a);
  h.merge = answer({ merged: true });
  h.hold = op => {
    const hold = gate.faults.hold(op);
    t.after(hold.release);
    return hold;
  };
  await h.data.loadList({ repo });
  h.revision = h.data.item(item);
  h.approve = revision => h.data.review({ ...item, event: "APPROVE", revision });
  h.mergePull = revision => h.load("actions").mergePull(h.plugin, { project: { repo }, number: 1, confirmed: true, revision });
  return h;
}

async function openPull(t, { pushed = false, legacy = false } = {}) {
  const pulls = [pull(a)], files = { 1: [{ filename: "latest.js", patch: "@@ -1 +1 @@\n-old\n+new" }] }, reviewed = [];
  const fake = createFakeGitHub({ viewer: "alice", repos: { [repo]: { pulls, files } } });
  const request = fake.request;
  fake.request = async q => {
    if (q.method === "POST" && q.url.endsWith("/reviews")) reviewed.push(JSON.parse(q.body).commit_id);
    if (q.url.endsWith("/graphql") && JSON.parse(q.body).query.includes("reviewThreads")) {
      const { head, base } = pulls[0];
      const node = { headRefOid: head.sha, baseRefName: base.ref, baseRefOid: base.sha, commits: { nodes: [{ commit: { oid: head.sha } }] } };
      return answer({ data: { repository: { issueOrPullRequest: node } } });
    }
    return request(q);
  };
  let h = await createViewEnv({ fake });
  t.after(() => h.close());
  if (legacy) {
    h.view.openItem(1);
    await h.settle();
    await h.plugin.data.flush();
    await h.close();
    const old = h.app;
    h = await createViewEnv({ fake, open: false, localStorage: Object.fromEntries(old._localStorage) });
    for (const [path, text] of old._configFiles) h.app._configFiles.set(path, text.replaceAll(/("base":\{"ref":"main"),"sha":"[0-9a-f]+"/g, "$1"));
    await h.plugin.data.preload([repo]);
    const cached = h.plugin.data.detail(item);
    assert.ok(cached.body);
    assert.equal(cached.entity.base.sha, undefined);
    h.view.openItem(1);
    h.view.onOpen();
  } else {
    if (pushed) pulls[0] = pull(b);
    h.view.openItem(1);
  }
  await h.settle();
  h.plugin.confirmGitHub = async () => true;
  return { ...h, pulls, reviewed, panel: h.view.item };
}

test("a newer pull opened from an old row can be reviewed on its first visible diff", async t => {
  const { panel, reviewed, settle, fake } = await openPull(t, { pushed: true });
  panel.files.setOpen(true);
  await settle();
  assert.equal(panel.entity().head.sha, b);
  assert.equal(panel.detail().files?.[0]?.path, "latest.js");
  assert.equal(fake.count(q => q.path.endsWith("/files")), 1);
  await panel.composer.submit("approve");
  assert.deepEqual(reviewed, [b]);
});

test("a saved pull without the base commit reloads its target, commits and review before using a cached body", async t => {
  const { panel, reviewed, pulls } = await openPull(t, { legacy: true });
  assert.equal(panel.entity().base.sha, pulls[0].base.sha);
  assert.equal(panel.detail().commits?.[0]?.sha, a);
  await panel.composer.submit("approve");
  assert.deepEqual(reviewed, [a]);
});

test("Retry can confirm a refused review on the new commit only after the reviewer refreshes it", async t => {
  const { panel, reviewed, pulls, settle, view } = await openPull(t);
  pulls[0] = pull(b);
  panel.composer.set("Checked");
  await panel.composer.submit("approve");
  await settle();
  const failed = () => panel.detail().failed[0];
  assert.equal(failed().code, "pull-changed");
  await panel.load({ quiet: true });
  await settle();
  await panel.retryPost(failed());
  assert.deepEqual(reviewed, []);
  await view.refresh(true);
  await settle();
  await panel.retryPost(failed());
  assert.deepEqual(reviewed, [b]);
  assert.equal(failed(), undefined);
});

test("merge and review pin the inspected head and never report a refused merge as successful", async t => {
  const h = await fixture(t);
  await h.approve(h.revision);
  assert.equal(h.calls.at(-1).body.commit_id, a);
  await h.data.review({ ...item, event: "REQUEST_CHANGES", body: "Split it", revision: h.revision });
  assert.equal(h.calls.at(-1).body.commit_id, a);
  assert.ok(await h.mergePull(h.revision));
  assert.equal(h.calls.at(-1).body.sha, a);
  h.merge = answer({ merged: false });
  await assert.rejects(h.mergePull(h.revision));
  h.merge = answer({}, 409);
  h.pull = pull(a);
  await assert.rejects(h.mergePull(h.revision), e => e.code === "pull-changed");
});

test("an absent head, a push or a new target branch cancels the confirmed review and merge", async t => {
  const h = await fixture(t);
  await assert.rejects(h.approve());
  await assert.rejects(h.mergePull());
  for (const latest of [pull(b), { ...pull(a), base: { ref: "other" } }, { ...pull(a), base: { ref: "main", sha: b } }]) {
    h.pull = pull(a);
    await h.data.loadList({ repo }, { fresh: true });
    h.pull = latest;
    await assert.rejects(h.approve(h.revision), e => e.code === "pull-changed");
    await assert.rejects(h.mergePull(h.revision), e => e.code === "pull-changed");
  }
  assert.equal(h.calls.filter(q => q.method !== "GET").length, 0);
});

test("the item refreshes checks for the new head even when the old success arrives last", async t => {
  const h = await fixture(t);
  const hold = h.hold("checks");
  h.pull = pull(b);
  const loading = h.data.loadDetail(target);
  await hold.reached;
  hold.release();
  const d = await loading;
  assert.equal(d.entity.head.sha, b);
  assert.equal(d.checks?.sha, b);
  assert.equal(d.checks?.summary.state, "failure");
  assert.equal(d.entity.checks?.state, "failure");
});

test("late files, commits and list checks cannot repaint an older head over a newer detail", async t => {
  const h = await fixture(t);
  await h.data.loadDetail(target);
  await h.data.loadExtras(item);
  assert.equal(h.data.detail(item).commits?.[0].sha, a);
  const files = h.hold("files"), states = h.hold("states");
  const old = Promise.allSettled([h.data.loadFiles(item), h.data.pullStates({ repo, numbers: [1] })]);
  await Promise.all([files.reached, states.reached]);
  h.pull = pull(b);
  await h.data.loadDetail(target);
  assert.equal(h.data.detail(item).commits, null);
  files.release();
  states.release();
  await old;
  assert.equal(h.data.item(item).head.sha, b);
  assert.equal(h.data.detail(item).files, null);
  assert.equal(h.data.item(item).checks?.state, "failure");
  assert.equal((await h.data.loadFiles(item))[0]?.patch, b);
});

test("a push during the files request cannot attach the unseen diff to the old head", async t => {
  const h = await fixture(t);
  h.pull = pull(b);
  await assert.rejects(h.data.loadFiles(item));
  assert.equal(h.data.detail(item).files, null);
});

test("a quiet push reloads visible Files but never transfers an open confirmation to that commit", async t => {
  const pulls = [pull(a)];
  const files = { 1: [{ filename: "a.js", patch: "@@ -1 +1 @@\n-old\n+first" }] };
  const h = await createViewEnv({ repos: { [repo]: { pulls, files } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const panel = h.view.item;
  panel.files.setOpen(true);
  await h.settle();
  assert.equal(panel.detail().files?.[0].path, "a.js");
  const gate = createGate(), confirmation = gate.faults.hold("confirm");
  t.after(confirmation.release);
  h.plugin.confirmGitHub = () => gateFor(gate, "confirm", true);
  const approving = panel.composer.submit("approve");
  await confirmation.reached;
  pulls[0] = pull(b);
  files[1] = [{ filename: "b.js", patch: "@@ -1 +1 @@\n-old\n+second" }];
  await panel.load({ quiet: true });
  await h.settle();
  confirmation.release();
  await approving;
  await h.settle();
  const posts = () => h.fake.count(e => e.method === "POST" && e.path.endsWith("/reviews"));
  assert.equal(posts(), 0);
  assert.equal(panel.detail().files?.[0].path, "b.js");
  assert.equal(h.fake.count(e => e.path.endsWith("/files")), 2);
  await panel.composer.submit("approve");
  await h.settle();
  assert.equal(posts(), 0, "a quiet refresh does not count as inspecting a new commit");
  await h.view.refresh(true);
  await h.settle();
  await panel.composer.submit("approve");
  await h.settle();
  assert.equal(posts(), 1);
});
