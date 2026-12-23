import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { createIdentityFake } from "../../orbit-testkit/fakes/index.mjs";
import { cards } from "./cards.mjs";

const repo = "o/r";

async function cardsOnProjects(t) {
  let projects;
  t.after(async () => { await projects?.data.dispose(); });
  const { dom, clock, network, load, loadCards, source } = cards(t, {
    plugins: { "orbit-identity": { api: createIdentityFake({ actor: "alice" }) } },
  });
  const replies = { offline: false, refuseOthers: false, left: 4999 };
  const limits = () => ({ "x-ratelimit-resource": "core", "x-ratelimit-limit": "5000", "x-ratelimit-remaining": String(replies.left), "x-ratelimit-reset": String(Math.floor(clock.now() / 1000) + 600) });
  network.route("GET", url => url.hostname === "api.github.com", ({ url }) => {
    if (url.pathname === "/user") return { json: { login: "alice" } };
    if (replies.refuseOthers && !url.pathname.endsWith("/9")) return { json: {}, status: 403 };
    if (replies.offline) throw new Error("getaddrinfo ENOTFOUND api.github.com");
    const number = Number(/\/issues\/(\d+)$/.exec(url.pathname)?.[1]);
    if (!number) return { json: [], headers: limits() };
    return { headers: limits(), json: {
      number, title: "Issue " + number, state: "open", comments: 2, body: "issue body",
      user: { login: "carol", type: "User" }, labels: [], assignees: [],
      created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-19T10:00:00Z", closed_at: null,
      html_url: `https://github.com/${repo}/issues/${number}`,
    } };
  });
  projects = await load("orbit-projects");
  await projects.connect({ source: "token", token: "fixture-alice" });
  const fetchCard = t.mock.method(projects, "fetchCard");
  const plugin = await loadCards();
  await plugin.ready;
  const { resolve } = source("registry");
  const draw = number => {
    const host = dom.document.body.createDiv("tweet-card-host");
    plugin.mount(host, resolve(`https://github.com/${repo}/issues/${number}`, true), null, { view: createEditor().cm });
    return host;
  };
  return {
    projects, plugin, fetchCard, draw, clock, replies,
    state: host => host.orbitCard.shown?.state,
    title: host => host.orbitCard.shown?.data?.title,
  };
}

test("GitHub cards that got no answer load by themselves with GitHub's first answer after the outage, on screen or drawn later", async (t) => {
  const { projects, plugin, fetchCard, draw, state, title, clock, replies } = await cardsOnProjects(t);
  const numbers = Array.from({ length: 12 }, (_, i) => i + 1);
  replies.offline = true;
  const hosts = numbers.map(draw);
  await clock.advance(0);
  assert.deepEqual(hosts.map(state), numbers.map(() => "error"));
  const closed = hosts.pop();
  plugin.unwatch(closed);
  closed.remove();
  for (let failing = 0; failing < 3; failing += 1) await assert.rejects(projects.data.loadList({ repo }), { code: "offline" });
  await clock.advance(0);
  assert.equal(fetchCard.mock.callCount(), 12, "a request that fails asks for no card again");
  replies.offline = false;
  await projects.data.loadList({ repo });
  await clock.advance(0);
  assert.deepEqual(hosts.map(title), numbers.slice(0, -1).map((number) => "Issue " + number));
  assert.equal(fetchCard.mock.callCount(), 23, "each card on screen is asked for once more");
  const reopened = draw(12);
  await clock.advance(0);
  assert.equal(title(reopened), "Issue 12");
});

test("GitHub cards held back to save the last requests load by themselves after GitHub's reset", async (t) => {
  const { projects, fetchCard, draw, state, title, clock, replies } = await cardsOnProjects(t);
  replies.left = 250;
  await projects.data.loadList({ repo });
  const hosts = [1, 2, 3].map(draw);
  await clock.advance(0);
  assert.deepEqual(hosts.map(state), ["error", "error", "error"]);
  await projects.data.loadList({ repo });
  await clock.advance(0);
  assert.equal(fetchCard.mock.callCount(), 3, "while the requests are saved no card is asked for again");
  await clock.advance(601_000);
  replies.left = 4999;
  await projects.data.loadList({ repo });
  await clock.advance(0);
  assert.deepEqual(hosts.map(title), ["Issue 1", "Issue 2", "Issue 3"]);
  assert.equal(fetchCard.mock.callCount(), 6);
});

test("cards that GitHub answered with an error are not asked for again when a lost card is", async (t) => {
  const { projects, fetchCard, draw, state, title, clock, replies } = await cardsOnProjects(t);
  replies.refuseOthers = true;
  const refused = [1, 2, 3].map(draw);
  await clock.advance(0);
  replies.offline = true;
  const lost = draw(9);
  await clock.advance(0);
  assert.deepEqual([...refused, lost].map(state), ["error", "error", "error", "error"]);
  replies.offline = false;
  await assert.rejects(projects.data.loadList({ repo }), { status: 403 });
  await clock.advance(0);
  assert.equal(title(lost), "Issue 9");
  assert.deepEqual(fetchCard.mock.calls.map(call => call.arguments[0].split("/").pop()), ["1", "2", "3", "9", "9"]);
});
