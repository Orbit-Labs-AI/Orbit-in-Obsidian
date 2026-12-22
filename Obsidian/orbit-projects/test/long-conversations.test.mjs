import test from "node:test";
import assert from "node:assert/strict";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";

const talk = count => Array.from({ length: count }, (_, i) => ({ id: i + 1, body_html: "<p>Comment " + (i + 1) + "</p>", created_at: "2026-11-01T00:00:00Z" }));
async function data(t, repos, wrap = send => send) {
  const fake = createFakeGitHub({ repos: { "o/r": repos } });
  fake.request = wrap(fake.request);
  const h = await createViewEnv({ fake, open: false });
  t.after(() => h.close());
  return h.plugin.data;
}
const item = { repo: "o/r", number: 7, kind: "issue" };

test("an issue with more than 500 comments still shows the comments it can load", async t => {
  const d = await data(t, { issues: [issue("o/r", 7)], comments: { 7: talk(501) } });
  const shown = await d.loadDetail(item);
  assert.equal(shown.timeline?.length, 500);
});

test("an image whose signed address GitHub renews with every answer does not make a long conversation unreadable", async t => {
  const comments = talk(120);
  let answers = 0;
  const d = await data(t, { issues: [issue("o/r", 7)], comments: { 7: comments } }, send => q => {
    comments[3].body_html = '<img src="https://private-user-images.githubusercontent.com/1/2.png?jwt=' + ++answers + '">';
    return send(q);
  });
  const shown = await d.loadDetail(item);
  assert.equal(shown.timeline?.length, 120);
});

test("a comment on a pull request of page one while page two loads does not throw the list away", async t => {
  const pulls = Array.from({ length: 140 }, (_, i) => pullRequest("o/r", 200 - i));
  const d = await data(t, { pulls }, send => async q => {
    const a = await send(q);
    if (/page=2/.test(q.url)) pulls[0].updated_at = "2026-12-01T00:00:00Z";
    return a;
  });
  assert.equal((await d.loadList({ repo: "o/r" })).items.length, 140);
});

test("a file replaced by a link, listed as removed and as added, does not hide the changed files", async t => {
  const pull = pullRequest("o/r", 9);
  const d = await data(t, { pulls: [pull], files: { 9: [{ filename: "CLAUDE.md", status: "removed" }, { filename: "CLAUDE.md", status: "added" }] } });
  await d.loadList({ repo: "o/r" });
  assert.equal((await d.loadFiles({ repo: "o/r", number: 9 })).length, 2);
});

const endless = (path, rowOf) => send => q => {
  const url = new URL(q.url);
  if (q.method === "POST" || !url.pathname.endsWith(path)) return send(q);
  const page = Number(url.searchParams.get("page") || 1);
  url.searchParams.set("page", String(page + 1));
  return { status: 200, headers: { link: "<" + url + '>; rel="next"' }, text: JSON.stringify([rowOf(page)]) };
};

async function openItem(t, repos, wrap, number) {
  const fake = createFakeGitHub({ repos: { "o/r": repos } });
  fake.request = wrap(fake.request);
  const h = await createViewEnv({ fake, scope: "everyone" });
  t.after(() => h.close());
  h.view.openItem(number);
  await h.settle();
  return h;
}

test("a conversation that is too long to show in full says where its newest replies are", async t => {
  const comment = page => ({ id: page, body_html: "<p>Comment " + page + "</p>", user: { login: "bob" } });
  const h = await openItem(t, { pulls: [pullRequest("o/r", 9)] }, endless("/issues/9/comments", comment), 9);
  const thread = h.view.item.conversation;
  assert.equal(thread.querySelectorAll("li.orbit-ui-entry").length, 5);
  assert.match(thread.textContent, /too long to show in full; its newest replies are on GitHub/);
  assert.ok(thread.querySelector('.orbit-ui-banner [data-action="github"]'));
  assert.equal(thread.querySelector('[data-action="retry"]'), null);
});

test("reviews that are cut off do not decide the verdict of a pull request", async t => {
  const pull = pullRequest("o/r", 9);
  const reviews = { 9: [{ id: 900, state: "CHANGES_REQUESTED", user: { login: "bob" } }] };
  const early = page => ({ id: page, state: "APPROVED", user: { login: "bob" } });
  const h = await openItem(t, { pulls: [pull], reviews }, endless("/pulls/9/reviews", early), 9);
  await h.plugin.data.pullStates({ repo: "o/r", numbers: [9] });
  assert.equal(h.plugin.data.item({ repo: "o/r", number: 9 }).review.decision, "changes_requested");
  await h.plugin.data.loadDetail({ repo: "o/r", number: 9, kind: "pull" });
  assert.equal(h.plugin.data.detail({ repo: "o/r", number: 9 }).timeline.length, 5);
  assert.equal(h.plugin.data.item({ repo: "o/r", number: 9 }).review.decision, "changes_requested");
});

test("a pull request with more files than are shown says how many are here", async t => {
  const h = await openItem(t, { pulls: [pullRequest("o/r", 9)] }, endless("/pulls/9/files", page => ({ filename: "src/" + page + ".js", status: "modified" })), 9);
  const files = h.view.bodyEl.querySelector(".orbit-projects-files-section");
  h.view.item.files.setOpen(true);
  await h.settle();
  assert.match(files.textContent, /Only the first 10 files are shown here; the rest are on GitHub/);
  assert.equal(files.querySelectorAll(".orbit-ui-diff-file").length, 10);
});

test("a comment whose answer was lost is found again in a conversation of more than 500 comments", async t => {
  const comments = talk(620);
  const d = await data(t, { issues: [issue("o/r", 7)], comments: { 7: comments } }, send => async q => {
    const answer = await send(q);
    if (q.method === "POST") throw new Error("Lost response");
    return answer;
  });
  await assert.rejects(d.comment({ ...item, body: "sent" }));
  const [failed] = d.detail(item).failed;
  await d.comment({ ...item, body: "sent", retryId: failed.id });
  assert.deepEqual(d.detail(item).failed, []);
  assert.equal(comments.filter(c => c.body === "sent").length, 1);
});
