import assert from "node:assert/strict";
import { test } from "node:test";
import { createSandbox } from "../loader.cjs";
import { createGitHub } from "../github.mjs";

const repo = "org/notes";

function client(t) {
  const github = createGitHub({ repo, files: { "a.md": "original" } });
  const net = github.network;
  const api = createSandbox({}, { builtins: net.builtins, globals: net.clock.globals() }).source("orbit-projects/src/github.js");
  const request = api.createTransport();
  t.after(() => request.destroy());
  return { github, client: api.createClient({ request }), net };
}

test("the real Projects client moves only the branch written, preserves old snapshots and rejects a stale content version", async t => {
  const { client: api } = client(t);
  const old = await api.ref(repo, "main");
  await api.createRef(repo, "review/one", old);
  const base = await api.getContent(repo, "a.md", old);
  assert.equal(base.text, "original");
  const next = { message: "edit", text: "new", branch: "review/one", sha: base.sha };
  const saved = await api.putContent(repo, "a.md", next);
  assert.equal(await api.ref(repo, "review/one"), saved.commit.sha);
  assert.notEqual(saved.commit.sha, old);
  assert.equal(await api.ref(repo, "main"), old);
  assert.equal((await api.getContent(repo, "a.md", old)).text, "original");
  assert.equal((await api.getContent(repo, "a.md", "review/one")).text, "new");
  await assert.rejects(api.putContent(repo, "a.md", next), { status: 409 });
  await api.deleteRef(repo, "review/one");
  assert.equal(await api.ref(repo, "review/one"), null);
});

test("pull requests record the chosen base and follow further writes to their head", async t => {
  const { client: api } = client(t);
  const sha = await api.ref(repo, "main");
  await api.createRef(repo, "draft", sha);
  const write = text => api.putContent(repo, text + ".md", { branch: "draft", text, message: "update" });
  await write("a new page");
  const pr = await api.createPull(repo, { title: "new", head: "draft", base: "main" });
  assert.equal(pr.base.sha, sha);
  const { commit } = await write("second");
  const [current] = await api.openPulls(repo, { head: "draft" });
  assert.equal(current.number, pr.number);
  assert.equal(current.head.sha, commit.sha);
});

test("GitHub reports rate limits to the real client and never fabricates a missing repository", async t => {
  const { client: api, net } = client(t);
  net.limit("GET", "https://api.github.com/repos/org/notes/git/ref/heads/main", 4000);
  await assert.rejects(api.ref(repo, "main"), { status: 429, code: "rate" });
  await net.clock.advance(4000);
  assert.equal((await api.ref(repo, "main")).length, 40);
  assert.equal(await api.ref("org/missing", "main"), null);
});
