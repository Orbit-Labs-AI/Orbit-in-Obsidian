import test from "node:test";
import assert from "node:assert/strict";
import { answer, item, projectSession, repo } from "./helpers/project-session.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";

function page(url, rows, etag, next = 0) {
  const link = new URL(url);
  link.searchParams.set("page", String(next));
  return answer(rows, 200, { etag, ...(next ? { link: `<${link}>; rel="next", <${link}>; rel="last"` } : {}) });
}

const pulls = (...numbers) => numbers.map(number => pullRequest(repo, number));
const pageNumber = url => Number(url.searchParams.get("page") || 1);

test("a PR inserted or removed between pages cannot duplicate or skip a row in the saved list", async t => {
  let change = "", firstReads = 0;
  const h = await projectSession(t, ({ url }) => {
    if (pageNumber(url) === 1) {
      if (change === "remove" && firstReads++) return page(url, pulls(3, 2), "removed", 2);
      return page(url, pulls(4, 3), "first", 2);
    }
    return page(url, change === "insert" ? pulls(3, 2, 1) : change === "remove" ? pulls(1) : pulls(2, 1), "last");
  });
  await h.data.loadList({ repo });
  for (change of ["insert", "remove"]) {
    const chunks = [];
    await assert.rejects(h.data.loadList({ repo }, { onChunk: items => chunks.push(...items.map(r => r.number)) }), { code: "incomplete" });
    assert.equal(chunks.length, new Set(chunks).size);
    assert.deepEqual(h.data.list({ repo }).items.map(r => r.number), [4, 3, 2, 1]);
  }
});

test("a failed later page leaves the saved list, its row data and its validators unchanged, even across a flush", async t => {
  let failed = false;
  const h = await projectSession(t, ({ url }) => {
    if (pageNumber(url) === 1) return page(url, pulls(failed ? 3 : 2), failed ? "changed" : "original", 2);
    return failed ? answer({}, 503) : page(url, pulls(1), "last");
  });
  const before = await h.data.loadList({ repo });
  await h.data.flush();
  failed = true;
  const during = [];
  await assert.rejects(h.data.loadList({ repo }, {
    background: true, onChunk: () => during.push(h.data.list({ repo }).items.length),
  }), { status: 503 });
  const saved = h.data.list({ repo });
  assert.deepEqual(during, [2]);
  assert.deepEqual(saved.items.map(r => r.number), [2, 1]);
  assert.equal(saved.fetchedAt, before.fetchedAt);
  assert.equal(saved.complete, true);
  assert.equal(saved.error?.code, "failed");
  assert.equal(h.data.item({ repo, number: 3 }), null);
  await h.data.flush();
  const file = [...h.app._configFiles].find(([p]) => p.includes("/snapshots/repo-"));
  assert.deepEqual(JSON.parse(file[1]).queries["pulls:open"].pages.map(p => p.etag), ["original", "last"]);
});

test("a failed background page offers Retry over the previous rows", async t => {
  const rows = Array.from({ length: 101 }, (_, i) => pullRequest(repo, 101 - i, { author: "alice" }));
  const fake = createFakeGitHub({ repos: { [repo]: { pulls: rows } } });
  const send = fake.request;
  let fail = false;
  fake.request = req => fail && pageNumber(new URL(req.url)) === 2 ? answer({}, 503) : send(req);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  rows[0].title = "Changed";
  fail = true;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.ok(h.view.bodyEl.querySelector('[data-action="retry"]'));
  assert.equal(h.view.headerEl.querySelector('[data-tab="pulls"] .orbit-ui-count').textContent, "101");
  assert.equal(h.plugin.data.item({ repo, number: 101 }).title, "Pull 101");
});

test("a conditional list reload asks for the actual rows when a cached entity has been evicted", async t => {
  const h = await projectSession(t, ({ etag }) => etag ? answer(null, 304) : answer(pulls(1), 200, { etag: "list" }));
  await h.data.loadList({ repo });
  await h.data.flush();
  const [key, raw] = [...h.app._configFiles].find(([p]) => p.includes("/snapshots/repo-"));
  const snapshot = JSON.parse(raw);
  delete snapshot.entities[1];
  h.app._configFiles.set(key, JSON.stringify(snapshot));
  h.plugin.connection.resetSession();
  const shown = await h.data.loadList({ repo });
  assert.equal(shown.items[0]?.number, 1);
  assert.ok(!h.calls.at(-1).etag);
});

test("a shifting open pull list cannot mislead the publication dialog", async t => {
  const h = await projectSession(t, ({ url }) => page(url, pulls(1), "same", pageNumber(url) === 1 ? 2 : 0));
  const gh = await h.data.client();
  await assert.rejects(gh.openPulls(repo), { code: "incomplete" });
});
