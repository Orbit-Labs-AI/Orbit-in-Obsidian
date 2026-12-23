import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";
import { answer, cardUrl, item, projectSession, repo, turn } from "./helpers/project-session.mjs";
import { createViewEnv, shownRows } from "./helpers/view-env.mjs";

const require = createRequire(import.meta.url);
const { createTransport } = require("../src/github.js");
const { MAX_PARALLEL } = require("../../tweet-card/src/store.js");
const MINUTE = 60_000, realNow = Date.now;
function timeTravel(t) {
  let at = realNow();
  t.after(() => { Date.now = realNow; });
  Date.now = () => at;
  return ms => { at += ms; };
}
const asked = number => pullRequest("o/r", number, { author: "alice", requested: ["alice"] });

async function open(t, repos, options = {}) {
  const pass = timeTravel(t);
  const h = await createViewEnv({ repos: { "o/r": repos }, ...options });
  t.after(() => h.close());
  h.pass = pass;
  h.wait = async minutes => {
    for (let i = 0; i < minutes; i++) {
      pass(MINUTE);
      h.plugin.onWindowFocus();
      await h.plugin.collab?.poll();
      if (options.open !== false || h.view.bodyEl) await h.view.revalidate({ quiet: true });
      await h.settle();
    }
  };
  return h;
}

async function offlineStart(t, { login, number } = {}) {
  const fake = createFakeGitHub({ repos: { [repo]: { pulls: [asked(5)], issues: [issue(repo, 3, { author: "alice" })] } } });
  const send = fake.request;
  let attempts = 0;
  fake.request = async q => {
    if (q.url.endsWith("/user") && !fake.state.offline) {
      attempts++;
      if (login) return login;
    }
    return send(q);
  };
  const h = await open(t, {}, { fake, open: false });
  h.attempts = () => attempts;
  fake.state.offline = true;
  h.view.onOpen();
  if (number) h.view.openItem(number);
  await h.settle();
  assert.ok(h.view.contentEl.querySelector('[data-banner="offline"]'));
  return h;
}

for (const [code, login] of [
  ["auth", answer({}, 401)],
  ["actor-mismatch", answer({ login: "bob" })],
  ["failed", answer({}, 503)],
  ["rate", answer({}, 429, { "retry-after": "120" })],
]) test("a login answer ends the offline notice even when GitHub refuses the read: " + code, async t => {
  const h = await offlineStart(t, { login });
  h.fake.state.offline = false;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(h.view.panels.get("pulls").snapshot().error?.code, code);
  assert.ok(!h.view.contentEl.querySelector('[data-banner="offline"]'));
  assert.equal(h.attempts(), 1, "one login check per retry");
  if (code === "failed") return;
  h.view.pick({ tab: "issues" });
  await h.settle();
  assert.equal(h.attempts(), 1, "opening a tab does not bypass an account refusal or a rate limit");
});

test("a login that uses the last request replaces the offline notice with the limit before the list can load", async t => {
  const h = await offlineStart(t);
  h.fake.state.offline = false;
  h.fake.state.rate.core.remaining = 0;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(h.attempts(), 1);
  assert.equal(h.fake.count(q => q.path.endsWith("/pulls")), 0);
  assert.equal(h.view.panels.get("pulls").snapshot().error?.code, "rate");
  assert.equal(h.plugin.data.status().offline, false);
});

test("an item opened offline keeps Retry through quiet login failures until the item and conversation load", async t => {
  const h = await offlineStart(t, { number: 3 });
  const panel = h.view.item;
  const retry = panel.bodyEl.querySelector('[data-action="retry"]');
  assert.ok(retry);
  for (const ms of [1000, MINUTE, 1000]) {
    h.pass(ms);
    await h.view.revalidate({ quiet: true });
    await h.settle();
    assert.match(panel.bodyEl.textContent, /Could not load/);
    assert.ok(retry === panel.bodyEl.querySelector('[data-action="retry"]'));
    assert.ok(panel.threadNote.querySelector('[data-action="retry"]'));
    assert.ok(!panel.conversation.querySelector(".orbit-ui-skeleton"));
  }
  h.fake.state.offline = false;
  h.pass(5 * MINUTE);
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.equal(panel.entity()?.number, 3);
  assert.equal(panel.detail().sections.comments, "ready");
  assert.ok(!panel.bodyEl.querySelector('[data-action="retry"]'));
  assert.ok(!panel.threadNote.querySelector('[data-action="retry"]'));
});

test("after an offline start a tab opened by hand retries the login even while background checks wait", async t => {
  const h = await offlineStart(t);
  h.fake.state.offline = false;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.equal(h.attempts(), 0);
  h.view.pick({ tab: "issues" });
  await h.settle();
  assert.equal(h.attempts(), 1);
  assert.equal(shownRows(h.view, "issues").length, 1);
  assert.equal(h.plugin.data.status().offline, false);
});

test("an Obsidian that starts while GitHub cannot be reached fills the review inbox by itself later", async t => {
  const h = await open(t, { pulls: [asked(5)] }, { open: false });
  h.fake.state.offline = true;
  h.plugin.start();
  await h.settle();
  h.fake.state.offline = false;
  await h.wait(20);
  assert.equal(h.plugin.collab.reviewRows().length, 1);
});

test("a search that reached nobody does not use up the review inbox's five minutes", async t => {
  const h = await open(t, { pulls: [asked(5)] }, { open: false });
  h.fake.state.offline = true;
  h.plugin.start();
  await h.settle();
  h.fake.state.offline = false;
  await h.wait(1);
  assert.equal(h.plugin.collab.reviewRows().length, 1);
  h.fake.reset();
  await h.wait(4);
  assert.equal(h.fake.log.length, 0, "an answered search does");
});

test("a first list that met a dropped connection fills by itself when GitHub answers again", async t => {
  const h = await open(t, { issues: [issue("o/r", 42, { author: "alice" })] }, { tab: "issues", open: false });
  h.fake.state.offline = true;
  h.view.onOpen();
  await h.settle();
  h.fake.state.offline = false;
  await h.wait(20);
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(h.view.contentEl.querySelector('[data-banner="offline"]'), null);
});

test("the online event of a computer that wakes may come before GitHub answers: list and review inbox still catch up", async t => {
  const pulls = [pullRequest("o/r", 2, { author: "alice" })];
  const h = await open(t, { pulls });
  h.plugin.start();
  await h.settle();
  h.plugin.onOnline(false);
  h.fake.state.offline = true;
  h.plugin.onOnline(true);
  await h.settle();
  h.fake.state.offline = false;
  pulls.unshift(asked(3));
  await h.wait(20);
  assert.equal(shownRows(h.view).length, 2);
  assert.equal(h.plugin.collab.reviewRows().length, 1);
});

const CARDS = 12;
async function noteOfNewCards(t, isLost) {
  const fake = createFakeGitHub({ repos: { "o/r": { issues: Array.from({ length: CARDS }, (_, i) => issue("o/r", i + 1)) } } }), send = fake.request;
  let asked = 0;
  fake.request = async q => {
    if (/\/issues\/\d+$/.test(q.url) && isLost(++asked)) throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    return send(q);
  };
  const h = await createViewEnv({ fake, open: false });
  t.after(() => h.close());
  await h.plugin.data.client();
  const waiting = Array.from({ length: CARDS }, (_, i) => i + 1), missing = [];
  await Promise.all(Array.from({ length: MAX_PARALLEL }, async () => {
    while (waiting.length) {
      const number = waiting.shift(), card = await h.plugin.fetchCard("https://github.com/o/r/issues/" + number, { status: true });
      if (card?.number !== number) missing.push(number);
    }
  }));
  return { asked, missing: missing.sort((a, b) => a - b) };
}

test("a lost request costs a note full of new GitHub cards only its own card, whichever request it is", async t => {
  for (let lost = 1; lost <= CARDS; lost++) {
    const { missing } = await noteOfNewCards(t, nth => nth === lost);
    assert.equal(missing.length, 1, "request " + lost + " lost, cards without an answer: " + missing.join(", "));
  }
});

test("a reset that takes all requests on their way with it costs only their cards", async t => {
  const { missing } = await noteOfNewCards(t, nth => nth <= MAX_PARALLEL);
  assert.deepEqual(missing, [1, 2, 3, 4]);
});

test("without a connection a note full of new GitHub cards stops asking after its second round", async t => {
  const { asked, missing } = await noteOfNewCards(t, () => true);
  assert.equal(missing.length, CARDS);
  assert.equal(asked, 2 * MAX_PARALLEL);
});

test("reactions blocked at zero GraphQL requests are asked for once after the reset", async t => {
  const fake = createFakeGitHub({ repos: { [repo]: { pulls: [asked(5)] } } }), send = fake.request;
  fake.state.rate.graphql.remaining = 0;
  let attempts = 0;
  fake.request = q => {
    if (q.body?.includes("issueOrPullRequest")) attempts++;
    return send(q);
  };
  const h = await open(t, {}, { fake });
  h.view.openItem(5);
  await h.settle();
  assert.equal(attempts, 0);
  fake.state.rate.graphql.remaining = 4000;
  h.pass(61 * MINUTE);
  await h.wait(2);
  assert.equal(attempts, 1);
});

test("the default branch's check state is asked for again after a dropped connection", async t => {
  const h = await open(t, {}, { open: false });
  const project = h.plugin.projects()[0];
  h.fake.state.offline = true;
  await h.plugin.loadRepoState(project, { background: true }).catch(() => null);
  h.fake.state.offline = false;
  h.pass(MINUTE);
  await h.plugin.loadRepoState(project, { background: true });
  assert.equal(h.plugin.repoState(project)?.defaultBranch, "main");
});

async function hangingList(t) {
  const pass = timeTravel(t);
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pullRequest("o/r", 2, { author: "alice" })] } } });
  const send = fake.request, hung = [];
  let answers = false;
  fake.request = q => answers || q.url.endsWith("/user") ? send(q) : new Promise((resolve, reject) => {
    hung.push(() => reject(new Error("Request timed out")));
    q.signal?.addEventListener("abort", () => setImmediate(() => reject(new Error("Request aborted"))), { once: true });
  });
  const h = await createViewEnv({ fake, open: false });
  t.after(() => h.close());
  h.view.onOpen();
  await h.settle();
  h.env.advance(15_001);
  await h.settle();
  const panel = h.view.panels.get("pulls");
  assert.equal(panel.ownSnap().error?.code, "ORBIT_LOAD_TIMEOUT");
  return Object.assign(h, { pass, panel, fail() { for (const reject of hung.splice(0)) reject(); }, answer() { answers = true; } });
}

test("a first list whose request hung and then failed says why and fills by itself when GitHub answers again", async t => {
  const h = await hangingList(t);
  h.fail();
  await h.settle();
  assert.equal(h.panel.snapshot().error?.code, "offline");
  h.answer();
  h.pass(MINUTE);
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.equal(shownRows(h.view).length, 1);
});

test("a refresh behind a request that hangs waits for GitHub instead of saying that a request was aborted", async t => {
  const h = await hangingList(t);
  const refreshed = h.view.refresh(true);
  await h.settle();
  assert.equal(h.panel.snapshot().phase, "loading");
  h.fail();
  await refreshed;
  await h.settle();
  assert.equal(h.panel.snapshot().error?.code, "offline");
});

async function session(t) {
  const pass = timeTravel(t);
  const h = await projectSession(t, () => {
    if (h.offline) throw new Error("getaddrinfo ENOTFOUND api.github.com");
    return answer([]);
  });
  h.pass = pass;
  h.background = () => h.data.loadList({ repo }, { background: true });
  return h;
}

test("background reads go on after one lost request; after the second in a row they wait 15 seconds, then twice as long each time, at most five minutes", async t => {
  const h = await session(t);
  h.offline = true;
  await assert.rejects(h.background(), { code: "offline" });
  await assert.rejects(h.background(), { code: "offline" });
  assert.equal(h.calls.length, 2);
  const waits = [];
  for (let i = 0; i < 7; i++) {
    const sent = h.calls.length;
    let seconds = 0;
    while (h.calls.length === sent && seconds < 600) {
      h.pass(1000);
      seconds++;
      await assert.rejects(h.background(), { code: "offline" });
    }
    waits.push(seconds);
  }
  assert.deepEqual(waits, [15, 30, 60, 120, 240, 300, 300]);
  h.offline = false;
  await h.data.loadList({ repo });
  h.offline = true;
  await assert.rejects(h.background(), { code: "offline" });
  h.offline = false;
  await h.background();
  assert.equal(h.data.status().offline, false, "an answer starts the count again");
});

test("reads that were on their way together count as one failure, however far apart they fail", async t => {
  const h = await session(t);
  const failing = [];
  h.request = () => new Promise((resolve, reject) => failing.push(() => reject(new Error("Request timed out"))));
  const together = [h.background(), h.data.loadList({ repo, kind: "issues" }, { background: true }), h.data.reviewRequests({ repos: [repo] }), h.data.fetchCard(cardUrl)];
  const settled = Promise.allSettled(together);
  while (failing.length < together.length) await turn();
  const last = failing.pop();
  for (const fail of failing) fail();
  h.pass(MINUTE);
  await turn();
  last();
  await settled;
  h.request = () => answer([]);
  await h.background();
  assert.equal(h.calls.length, together.length + 1);
});

test("a computer that reports offline stops background reads at once", async t => {
  const h = await session(t);
  h.data.setOnline(false);
  await assert.rejects(h.background(), { code: "offline" });
  assert.equal(h.calls.length, 0);
  h.pass(15_000);
  await h.background();
  assert.equal(h.data.status().offline, false);
});

test("a refusal or a server error is an answer too: it ends the wait and the offline notice", async t => {
  for (const status of [404, 503]) {
    const h = await session(t);
    h.offline = true;
    await assert.rejects(h.background(), { code: "offline" });
    assert.equal(h.data.status().offline, true);
    const heard = [];
    h.data.subscribe(e => heard.push(e.reason));
    h.request = () => answer({}, status);
    await assert.rejects(h.data.loadDetail(item), { status });
    assert.equal(h.data.status().offline, false);
    await Promise.resolve();
    assert.ok(heard.includes("status"));
    const sent = h.calls.length;
    await assert.rejects(h.background(), { status });
    assert.equal(h.calls.length, sent + 1);
  }
});

test("the first answer after an outage names the cards that got none, and no card that GitHub answered with an error", async t => {
  const h = await session(t);
  const named = [];
  h.app.workspace.on("orbit-projects:changed", e => { if (e.reason === "status") named.push(e.keys); });
  const respond = h.request;
  h.request = () => answer({}, 403);
  assert.equal(await h.data.fetchCard("https://github.com/o/r/issues/3"), null);
  h.request = respond;
  h.offline = true;
  for (const address of ["issues/1", "commit/ABC1234", ""]) assert.equal(await h.data.fetchCard("https://github.com/O/R/" + address), null);
  assert.equal(h.calls.length, 3, "the last card is refused without a request");
  await turn();
  assert.deepEqual(named.flat(), []);
  h.offline = false;
  await h.data.loadList({ repo });
  await turn();
  assert.deepEqual(named.pop(), ["o/r#1", "o/r@abc1234", "o/r"]);
  await h.data.loadList({ repo });
  h.plugin.onOnline(false);
  h.plugin.onOnline(true);
  await turn();
  assert.deepEqual(named.flat(), [], "each card is named once");
});

test("cards that waited for the login are named once the login has passed, whatever held it up", async t => {
  for (const verify of [() => { throw new Error("getaddrinfo ENOTFOUND api.github.com"); }, () => answer({}, 503)]) {
    const h = await session(t);
    const named = [];
    h.app.workspace.on("orbit-projects:changed", e => { if (e.reason === "status") named.push(...e.keys); });
    h.verify = verify;
    h.plugin.connection.resetSession();
    assert.equal(await h.data.fetchCard(cardUrl), null);
    assert.equal(h.calls.length, 0);
    h.verify = null;
    h.pass(MINUTE);
    await h.data.loadList({ repo });
    await turn();
    assert.deepEqual(named, ["o/r#1"]);
  }
});

const requestsLeft = remaining => ({
  "x-ratelimit-resource": "core", "x-ratelimit-limit": "5000", "x-ratelimit-remaining": String(remaining), "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600),
});
for (const [name, meet] of [
  ["only the reserve of requests is left", async h => {
    h.request = () => answer([], 200, requestsLeft(250));
    await h.data.loadList({ repo });
    assert.equal(await h.data.fetchCard(cardUrl), null);
    assert.equal(h.calls.length, 1, "the card is held back without a request");
  }],
  ["no request is left", async h => {
    h.request = () => answer({}, 403, requestsLeft(0));
    assert.equal(await h.data.fetchCard(cardUrl), null);
  }],
  ["GitHub cannot be reached and then has only the reserve left", async h => {
    h.offline = true;
    assert.equal(await h.data.fetchCard(cardUrl), null);
    h.offline = false;
    h.request = () => answer([], 200, requestsLeft(250));
    await h.data.loadList({ repo });
  }],
]) test("a card asked for while " + name + " is named once, when cards may be asked for again", async t => {
  const h = await session(t);
  const named = [];
  h.app.workspace.on("orbit-projects:changed", e => { if (e.reason === "status") named.push(...e.keys); });
  await meet(h);
  await h.data.loadList({ repo, kind: "issues" }).catch(() => null);
  await turn();
  assert.deepEqual(named, []);
  h.pass(11 * MINUTE);
  h.request = () => answer([], 200, requestsLeft(4999));
  await h.background();
  await h.background();
  await turn();
  assert.deepEqual(named, ["o/r#1"]);
});

async function sleepingNetwork(t) {
  const served = [], links = [];
  const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const origin = http.createServer((req, res) => { served.push(req.method); req.resume(); setTimeout(() => res.end("{}"), 10); });
  const port = await listen(origin);
  const relay = net.createServer(client => {
    const link = { client, upstream: net.connect(port, "127.0.0.1"), dead: false };
    links.push(link);
    client.on("data", bytes => { if (link.dead) client.resetAndDestroy(); else link.upstream.write(bytes); });
    link.upstream.on("data", bytes => client.write(bytes));
    for (const socket of [client, link.upstream]) socket.on("error", () => null);
  });
  const url = "http://127.0.0.1:" + await listen(relay) + "/";
  const send = createTransport({ allowLoopbackHttp: true });
  t.after(() => {
    send.destroy();
    for (const link of links) { link.client.destroy(); link.upstream.destroy(); }
    relay.close();
    origin.close();
  });
  return { served, send: method => send({ url, method }), sleep() { for (const link of links) link.dead = true; } };
}

test("connections that died while the computer slept cost no failed read", async t => {
  const network = await sleepingNetwork(t);
  await Promise.all(Array.from({ length: 5 }, () => network.send("GET")));
  network.sleep();
  assert.deepEqual((await Promise.all([1, 2].map(() => network.send("GET")))).map(a => a.status), [200, 200]);
});

test("a post over a connection that died is never sent a second time by itself, and the next one gets a new connection", async t => {
  const network = await sleepingNetwork(t);
  await Promise.all(Array.from({ length: 5 }, () => network.send("GET")));
  network.sleep();
  network.served.length = 0;
  await assert.rejects(network.send("POST"), { code: "ECONNRESET" });
  assert.deepEqual(network.served, []);
  assert.equal((await network.send("POST")).status, 200);
  assert.deepEqual(network.served, ["POST"]);
});
