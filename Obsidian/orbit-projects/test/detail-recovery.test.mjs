import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { runStateMachine } from "../../orbit-testkit/random.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";
import { answer, item, projectSession, repo } from "./helpers/project-session.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";

const a = "a".repeat(40), b = "b".repeat(40);
const pull = (head, more = {}) => ({ ...pullRequest(repo, 1, { head, requested: ["alice"] }), ...more });
const seconds = () => `${new Date().toISOString().slice(0, 19)}Z`;
const lost = () => Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
const unreachable = () => Object.assign(new Error("getaddrinfo ENOTFOUND api.github.com"), { code: "ENOTFOUND" });

async function session(t, github) {
  const gate = createGate();
  const h = await projectSession(t, q => github(q, (op, reply) => gate.perform({ op }, { whole: () => reply })));
  h.plugin.afterOwnAction = () => {};
  h.data.account();
  h.hold = op => {
    const hold = gate.faults.hold(op);
    t.after(hold.release);
    return hold;
  };
  h.failed = () => h.data.detail(item).failed;
  h.merge = revision => h.load("actions").mergePull(h.plugin, { project: { repo }, number: 1, confirmed: true, revision });
  h.writes = () => h.calls.filter(q => q.method !== "GET" && !q.path.endsWith("/graphql"));
  h.retry = () => {
    const entry = h.failed()[0];
    return (entry.kind === "review" ? h.data.review({ ...item, ...entry, revision: h.data.item(item), retryId: entry.id })
      : h.data.comment({ ...item, body: entry.body, retryId: entry.id })).catch(() => null);
  };
  return h;
}

const ACTIONS = { comment: "COMMENT", approve: "APPROVE", changes: "REQUEST_CHANGES" };
const NETWORK = ["up", "up", "up", "refused", "unreachable", "answer lost", "silent", "silent after storing"];

async function startObsidian(team) {
  team.quit = Promise.withResolvers();
  team.quit.promise.catch(() => null);
  team.h = await createViewEnv({ repos: {}, fake: team.fake, localStorage: team.storage });
  team.h.plugin.confirmGitHub = async () => team.yes;
  team.h.view.openItem(1);
  await team.h.settle();
}

async function quitObsidian(team) {
  team.storage = structuredClone(Object.fromEntries(team.h.app._localStorage));
  team.quit.reject(lost());
  await Promise.all(team.running.splice(0));
  await team.h.close();
}

async function setupTeam() {
  const pulls = [pull(a)], comments = { 1: [] }, reviews = { 1: [] };
  const fake = createFakeGitHub({ viewer: "alice", repos: { [repo]: { pulls, comments, reviews } } });
  const team = { fake, pulls, network: "up", yes: true, storage: {}, running: [], sent: [], posted: [], confirmed: [], submitted: new Set(), edits: [] };
  const plain = fake.request;
  fake.request = async q => {
    if (team.network === "unreachable") throw unreachable();
    const kind = q.method === "POST" && /\/(comments|reviews)$/.exec(q.url)?.[1];
    if (!kind) return plain(q);
    const body = JSON.parse(q.body);
    team.sent.push(body.body || "");
    if (team.network === "refused") return answer({}, 403);
    if (team.network === "silent") return team.quit.promise;
    const result = await plain(q);
    Object.assign((kind === "reviews" ? reviews : comments)[1].at(-1), { created_at: seconds(), submitted_at: seconds(), commit_id: body.commit_id });
    team.posted.push({ event: body.event || ACTIONS.comment, text: body.body || "", commit: body.commit_id });
    if (team.network === "answer lost") throw lost();
    return team.network === "silent after storing" ? team.quit.promise : result;
  };
  await startObsidian(team);
  return team;
}

const panelOf = team => team.h.view.item;
const onDevice = team => [...team.h.app._localStorage.values()].map(v => (typeof v === "string" ? v : v?.text || ""));
const parts = text => text.split("\n\n").filter(Boolean);
const isKept = (team, text, places) => team.posted.some(p => p.text.includes(text)) || places.some(place => place.includes(text));
const confirmed = (team, event, text) => { if (team.yes) team.confirmed.push({ event, text, commit: panelOf(team).entity()?.head?.sha }); };
const failedEntry = (team, at) => { const list = panelOf(team).detail()?.failed || []; return list[Math.floor(at * list.length)]; };

const COMMANDS = {
  type(team, { text }) {
    const { composer } = panelOf(team);
    if (composer.editor.disabled) return;
    const outbox = onDevice(team).filter(v => v.startsWith("["));
    for (const old of parts(composer.value)) if (!isKept(team, old, outbox)) team.submitted.delete(old);
    composer.set(text);
  },
  async send(team, { action, yes }) {
    const { composer } = panelOf(team), text = composer.value, from = team.sent.length;
    team.yes = yes;
    confirmed(team, ACTIONS[action], text);
    team.running.push(composer.submit(action));
    await team.h.settle();
    if (team.sent.slice(from).includes(text)) for (const part of parts(text)) team.submitted.add(part);
  },
  retry(team, { at, yes }) {
    const entry = failedEntry(team, at);
    if (!entry) return;
    team.yes = yes;
    confirmed(team, entry.event || ACTIONS.comment, entry.body);
    team.running.push(panelOf(team).retryPost(entry));
  },
  edit(team, { at }) {
    const entry = failedEntry(team, at);
    if (entry) team.edits.push(entry.body);
    if (entry) panelOf(team).editFailed(entry);
  },
  network(team, { state }) { team.network = state; },
  async restart(team) { await quitObsidian(team); await startObsidian(team); },
  async reopen(team) { team.h.view.closeDetail(); await team.h.settle(); team.h.view.openItem(1); },
  push(team, { head }) { team.pulls[0] = pull(head); },
  poll: team => panelOf(team).load({ quiet: true }),
  refresh: team => team.h.view.refresh(true),
};

function nextCommand(random, team, step) {
  const name = random.weighted([[5, "type"], [6, "send"], [3, "retry"], [1, "edit"], [4, "network"], [1, "restart"], [1, "reopen"], [1, "push"], [1, "poll"], [1, "refresh"]]);
  return { name, text: `reply ${step}.`, action: random.pick(["comment", "comment", "approve", "changes"]), yes: random.bool(0.9), at: random.next(), state: random.pick(NETWORK), head: String(step).padStart(40, "c") };
}

test("no order of failures, retries, edits, restarts and pushes loses a reply, doubles it or reviews a commit that was not on screen", async () => {
  await runStateMachine({
    name: "GitHub replies",
    trials: 25,
    steps: 30,
    setup: setupTeam,
    generateCommand: nextCommand,
    async execute(team, command) {
      await COMMANDS[command.name](team, command);
      await team.h.settle();
    },
    checkInvariant(team) {
      for (const text of team.submitted) assert.ok(isKept(team, text, [...onDevice(team), panelOf(team).composer.value]), `"${text}" is neither on GitHub nor on the device`);
      for (const { event, text, commit } of team.posted) {
        const copies = team.posted.filter(p => p.event === event && p.text === text).length;
        assert.ok(!text || copies <= 1 + team.edits.filter(body => body === text).length, `"${text}" is on GitHub ${copies} times`);
        assert.ok(!commit || team.confirmed.some(c => c.event === event && c.text === text && c.commit === commit), `${event} "${text}" went to ${commit}, which was not on screen`);
      }
    },
    async cleanup(team) {
      team.network = "up";
      await quitObsidian(team);
    },
  });
});

test("a push, a new target branch or a closed pull request cancels a confirmed approval and merge", async t => {
  for (const [now, shown] of [[pull(b), e => e.head.sha === b], [pull(a, { base: { ref: "release", sha: b } }), e => e.base.ref === "release"], [pull(a, { state: "closed" }), () => true]]) {
    let current = pull(a);
    const h = await session(t, ({ path }) => answer(path.endsWith("/pulls") ? [current] : path.endsWith("/pulls/1") ? current : []));
    await h.data.loadList({ repo });
    const revision = h.data.item(item);
    current = now;
    await assert.rejects(h.data.review({ ...item, event: "APPROVE", revision }));
    assert.ok(shown(h.data.item(item)), "the panel shows what GitHub has now");
    await assert.rejects(h.merge(revision));
    assert.equal(h.writes().length, 0);
  }
});

test("a refresh behind an open confirmation moves neither the approval nor the merge to the commit that arrived meanwhile", async t => {
  const pulls = [pull(a)], fake = createFakeGitHub({ viewer: "alice", repos: { [repo]: { pulls } } }), plain = fake.request, writes = [];
  fake.request = async q => {
    if (q.method === "PUT" || (q.method === "POST" && q.url.endsWith("/reviews"))) writes.push(q.url);
    return q.method === "PUT" ? answer({ merged: true }) : plain(q);
  };
  const h = await createViewEnv({ repos: {}, fake });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const panel = h.view.item, confirmation = Promise.withResolvers();
  h.plugin.confirmGitHub = () => confirmation.promise;
  obsidianState.openModals.length = 0;
  panel.openMergeDialog();
  panel.composer.submit("approve");
  pulls[0] = pull(b);
  await h.view.refresh(true);
  await h.settle();
  assert.equal(panel.entity().head.sha, b);
  confirmation.resolve(true);
  obsidianState.openModals[0].contentEl.querySelector('[data-action="merge-confirm"]').click();
  await h.settle();
  assert.deepEqual(writes, []);
});

test("a merge or label dialog left open over an account switch sends nothing as the next account", async t => {
  const fake = createFakeGitHub({ viewer: "alice", repos: { [repo]: { pulls: [pull(a)] } } }), plain = fake.request, writes = [];
  fake.request = async q => {
    const query = q.url.endsWith("/graphql") ? JSON.parse(q.body).query : "";
    if (q.method === "PUT" || query.startsWith("mutation")) writes.push(q.url);
    if (q.method === "PUT") return answer({ merged: true });
    if (query.startsWith("mutation")) return answer({ data: { addLabelsToLabelable: {} } });
    if (!query.includes("viewer { id login }")) return plain(q);
    return answer({ data: { viewer: { id: "V", login: fake.state.viewer }, repository: { issueOrPullRequest: { id: "P", __typename: "PullRequest" }, label: { id: "L" } } } });
  };
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  obsidianState.openModals.length = 0;
  h.view.item.openMergeDialog();
  h.view.item.promptInput("Add label", "bug", () => h.plugin.runAction({ repo }, 1, "add-label", { label: "bug", confirmed: true }));
  const dialogs = obsidianState.openModals.splice(0);
  h.identity.actor = fake.state.viewer = "bob";
  h.plugin.syncActorSettings();
  await h.plugin.connect({ source: "token", token: "ghp_token_of_bob" });
  await h.settle();
  for (const [index, action] of ["merge-confirm", "apply"].entries()) {
    dialogs[index].contentEl.querySelector(`[data-action="${action}"]`).click();
    await h.settle();
    assert.match(dialogs[index].contentEl.textContent, /connection changed/);
    dialogs[index].close();
  }
  assert.deepEqual(writes, []);
});

test("the merge dialog explains why GitHub refused without repeating the server's text", async t => {
  const fake = createFakeGitHub({ viewer: "alice", repos: { [repo]: { pulls: [pull(a)] } } });
  const request = fake.request;
  let message;
  fake.request = async q => q.url.endsWith("/merge") ? answer({ message }, 405) : request(q);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  for (const [reason, explanation] of [
    ["At least 1 approving review is required by reviewers with write access.", /approval/i],
    ['Required status check "build" is expected.', /required check/i],
    ["This branch has conflicts that must be resolved.", /conflicts/i],
    ["Squash merges are not allowed on this repository.", /merge method/i],
    ["Pull Request is not mergeable", /cannot merge/i],
    ["Unknown response", /refused/i],
  ]) {
    message = reason + " proxy-value: ghp_token_of_alice";
    h.view.item.openMergeDialog();
    const modal = obsidianState.openModals.pop();
    modal.contentEl.querySelector('[data-action="merge-confirm"]').click();
    await h.settle();
    const shown = modal.contentEl.querySelector(".orbit-ui-dialog-status")?.textContent || "";
    modal.close();
    assert.match(shown, explanation);
    assert.doesNotMatch(shown, /proxy-value|ghp_token_of_alice/);
  }
});

test("a merge that GitHub refuses because of a push brings the new commit onto the screen", async t => {
  let current = pull(a);
  const h = await session(t, ({ path, method }) => {
    if (method === "PUT") { current = pull(b); return answer({}, 409); }
    return answer(path.endsWith("/pulls") ? [current] : path.endsWith("/pulls/1") ? current : []);
  });
  await h.data.loadList({ repo });
  await assert.rejects(h.merge(h.data.item(item)));
  assert.equal(h.data.item(item).head.sha, b);
});

test("no review and no merge leaves the device without the commit it is for", async t => {
  const h = await session(t, () => answer([]));
  const client = await h.data.client();
  assert.throws(() => client.review(repo, 1, { event: "APPROVE" }), error => error.code === "invalid");
  assert.throws(() => client.mergePull(repo, 1, { method: "squash" }), error => error.code === "invalid");
  assert.equal(h.writes().length, 0);
});

test("until a new commit's own checks arrive, the old commit's result is not shown for it", async t => {
  let current = pull(a);
  const h = await session(t, ({ path }, held) => {
    if (path.endsWith("/status")) return answer({ statuses: [] });
    if (path.endsWith("/check-runs")) return held(path.includes(a) ? "old checks" : "new checks", answer({ check_runs: [{ id: 1, status: "completed", conclusion: path.includes(a) ? "success" : "failure" }] }));
    return answer(path.endsWith("/pulls") ? [current] : path.endsWith("/pulls/1") ? current : []);
  });
  await h.data.loadList({ repo });
  await h.data.loadDetail({ ...item, kind: "pull" });
  assert.equal(h.data.item(item).checks.state, "success");
  const old = h.hold("old checks"), fresh = h.hold("new checks");
  const loading = h.data.loadDetail({ ...item, kind: "pull" }, { fresh: true });
  await old.reached;
  current = pull(b);
  await h.data.loadList({ repo }, { fresh: true });
  assert.equal(h.data.item(item).checks, undefined, "the row drops the old result with the old commit");
  old.release();
  await fresh.reached;
  assert.equal(h.data.item(item).checks, undefined, "a late answer does not bring it back");
  assert.equal(h.data.detail(item).checks, null);
  fresh.release();
  await loading;
  assert.equal(h.data.detail(item).checks.summary.state, "failure");
});

test("a list answer that names the new head but carries the old commit's checks does not turn the new commit green", async t => {
  const node = { headRefOid: b, commits: { nodes: [{ commit: { oid: a, statusCheckRollup: { state: "SUCCESS" } } }] } };
  const h = await session(t, ({ path }) => answer(path.endsWith("/graphql") ? { data: { repository: { p1: node } } } : path.endsWith("/pulls") ? [pull(a)] : []));
  await h.data.loadList({ repo });
  await h.data.pullStates({ repo, numbers: [1] });
  const { head, checks } = h.data.item(item);
  assert.notDeepEqual([head.sha, checks?.state], [b, "success"]);
});

test("after a push the open Files section draws the new diff and nothing of the old one", async t => {
  const pulls = [pull(a)], files = { 1: [{ filename: "first.js", patch: "@@ -1 +1 @@\n-old\n+first" }] };
  const h = await createViewEnv({ repos: { [repo]: { pulls, files } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const panel = h.view.item;
  panel.files.setOpen(true);
  await h.settle();
  assert.match(panel.files.body.textContent, /first\.js/);
  pulls[0] = pull(b);
  files[1] = [{ filename: "second.js", patch: "@@ -1 +1 @@\n-old\n+second" }];
  const release = h.fake.hold(q => q.path.endsWith("/files"));
  await panel.load({ quiet: true });
  for (let i = 0; i < 20; i++) { await new Promise(resolve => setImmediate(resolve)); h.env.frame(); }
  assert.doesNotMatch(panel.files.body.textContent, /first\.js/, "the old diff is gone while the new one loads");
  release();
  await h.settle();
  assert.match(panel.files.body.textContent, /second\.js/);
  assert.match(panel.headerEl.textContent, /bbbbbbbb/, "the header names the commit");
});

test("Retry posts again only after a definite refusal; an uncertain answer triggers only a delivery check", async t => {
  const clock = createClock();
  t.mock.method(Date, "now", clock.now);
  const outcomes = { refused: [answer({}, 302), answer({}, 403), answer({}, 404), answer({}, 422), answer({}, 429), unreachable()],
    uncertain: [answer({}, 408), answer({}, 500), answer({}, 502), answer({}, 201), lost()] };
  for (const [state, replies] of Object.entries(outcomes)) for (const reply of replies) {
    const h = await session(t, ({ method }) => {
      if (method === "GET") return answer([]);
      if (reply instanceof Error) throw reply;
      return reply;
    });
    await assert.rejects(h.data.comment({ ...item, body: "once" }));
    const from = h.calls.length;
    assert.equal(h.failed()[0].unknown, state === "uncertain", String(reply.status || reply.code));
    if (reply.status === 429) {
      await h.retry();
      assert.equal(h.calls.length, from, "rate limiting blocks even a confirmed retry");
      clock.advanceSync(61000);
    }
    await h.retry();
    assert.deepEqual(h.calls.slice(from).map(q => q.method), state === "refused" ? ["GET", "POST"] : ["GET"], String(reply.status || reply.code));
  }
});

test("only the member's own words, on the same commit and with the same verdict, count as the lost post", async t => {
  const words = { body: "LGTM", created_at: seconds(), submitted_at: seconds() }, alice = { login: "alice" };
  for (const [kind, row] of [
    ["comment", { id: 1, user: { login: "bob" } }],
    ["review", { id: 1, user: alice, state: "APPROVED", commit_id: b }],
    ["review", { id: 1, user: alice, state: "CHANGES_REQUESTED", commit_id: a }],
  ]) {
    const h = await session(t, ({ path, method }) => {
      if (method === "POST") throw lost();
      return answer(path.endsWith("/pulls") ? [pull(a)] : path.endsWith("/pulls/1") ? pull(a) : [{ ...words, ...row }]);
    });
    await h.data.loadList({ repo });
    await assert.rejects(kind === "review" ? h.data.review({ ...item, event: "APPROVE", body: "LGTM", revision: h.data.item(item) }) : h.data.comment({ ...item, body: "LGTM" }));
    await h.retry();
    assert.equal(h.failed().length, 1);
    assert.notEqual(h.failed()[0].code, "post-matched", JSON.stringify(row));
  }
});

test("a reply on its way is shown once, as pending, and not among the failed ones", async t => {
  const h = await session(t, ({ method }, held) => (method === "POST" ? held("post", answer({ id: 7, body: "once" }, 201)) : answer([])));
  const post = h.hold("post");
  const sending = h.data.comment({ ...item, body: "once" });
  await post.reached;
  assert.deepEqual(h.data.detail(item).timeline.map(e => [e.body, e.pending]), [["once", true]]);
  assert.deepEqual(h.failed(), []);
  post.release();
  await sending;
  assert.deepEqual(h.data.detail(item).timeline.map(e => [e.body, Boolean(e.pending)]), [["once", false]]);
});

test("when the device keeps no copy, as Obsidian does without a word when its storage is full, nothing is sent and the member is told", async t => {
  const h = await createViewEnv({ repos: { [repo]: { pulls: [pull(a)] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  h.plugin.confirmGitHub = async () => true;
  h.app.saveLocalStorage = () => {};
  obsidianState.notices.length = 0;
  h.view.item.composer.set("do not lose");
  assert.equal(await h.view.item.composer.submit("comment"), false);
  await h.settle();
  assert.equal(h.fake.count(q => q.method === "POST" && q.path.endsWith("/comments")), 0);
  assert.equal(h.view.item.composer.value, "do not lose");
  assert.equal(obsidianState.notices.length, 1);
});
