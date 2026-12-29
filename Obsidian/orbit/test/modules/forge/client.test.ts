import assert from "node:assert/strict";
import test from "node:test";
import { Work } from "../../../src/kernel/work.ts";
import type { Speaker } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { GitHub } from "../../../src/modules/forge/client.ts";
import { FakeGitHub, comment, issue, repo, response } from "./fake-github.ts";

function start() {
  const world = new World(), stop = new AbortController(), fake = new FakeGitHub();
  const scheduler = new Work(new Device(world, []).clock, (_, error) => { throw error; });
  const work = scheduler.jobs("forge:", stop.signal, () => signal => ({ signal } as Speaker), () => async () => assert.fail());
  let refused = 0;
  const client = new GitHub({ signal: stop.signal, work, now: () => world.now }, fake.controller.service, "synthetic-first-entry", () => { refused++; }, "alice");
  return { world, fake, client, stop, scheduler, refused: () => refused };
}

test("the saved copy and its age are explicit; opening a recent copy or reading it offline spends nothing", { tags: ["forge.offline"] }, async () => {
  const { world, fake, client } = start();
  assert.equal(fake.requests.length, 0);
  assert.equal((await client.read(repo, 0, "copy")).source, "none");
  assert.equal(fake.requests.length, 0);
  const first = await client.read(repo);
  assert.equal(first.source, "live");
  assert.equal(first.items[0]?.title, "Item 1");
  world.now += 20_000;
  assert.equal((await client.read(repo.toLowerCase())).source, "copy");
  assert.equal(fake.requests.length, 1);
  world.now += 60_000;
  const again = await client.read(repo);
  assert.equal(again.source, "live");
  assert.ok(fake.requests[1]?.validator);
  assert.equal(fake.remaining, 4999);
  fake.online = false;
  world.now += 80_000;
  const offline = await client.read(repo);
  assert.equal(offline.problem, "offline");
  assert.equal(offline.source, "copy");
  assert.equal(offline.checked, again.checked);
  assert.equal(offline.partial, false);
  assert.equal(offline.items.length, 1);
  assert.equal(fake.requests.length, 2);
});

test("only rel=next advances a list, even when every page URL contains next", { tags: ["forge.lists"] }, async () => {
  const { fake, client } = start();
  fake.items = Array.from({ length: 105 }, (_, i) => ({ ...issue(i + 1), repository_url: "https://api.github.com/repos/vercel/next.js" }));
  const list = await client.read("vercel/next.js");
  assert.equal(list.items.length, 105);
  assert.equal(list.partial, false);
});

test("a pending review without a submission date cannot hide submitted reviews", async () => {
  const { fake, client } = start();
  fake.items = [issue(1, true)];
  fake.reviews = [
    { ...comment(10), submitted_at: "2026-11-28T11:00:00Z", state: "APPROVED" },
    { ...comment(11), state: "PENDING" },
  ];
  const answer = await client.read(repo, 1);
  assert.deepEqual(answer.conversation.flatMap(c => c.review ?? []), ["APPROVED"]);
  assert.equal(answer.partial, false);
  assert.equal(answer.items[0]?.checks, "success");
});

test("500 pull requests carry people, branches, review decisions and reactions within five check batches", async () => {
  const { fake, client } = start();
  fake.items = Array.from({ length: 500 }, (_, i) => ({ ...issue(i + 1, true), user: { login: "bob" } }));
  const list = await client.read(repo);
  assert.equal(list.items.length, 500);
  assert.equal(fake.requests.length, 14);
  assert.equal(fake.requests.filter(req => req.path === "/graphql").length, 5);
  assert.equal(list.partial, false);
  for (const item of [list.items[0]!, list.items[499]!]) {
    assert.equal(item.facts?.pull?.head, "abc");
    assert.equal(item.facts?.pull?.base, "main");
    assert.equal(item.facts?.pull?.branch, "story");
    assert.equal(item.facts?.pull?.draft, false);
    assert.equal(item.facts?.pull?.merges, "clean");
    assert.equal(item.facts?.pull?.decision, "approved");
    assert.equal(item.facts?.pull?.files, 2);
    assert.equal(item.facts?.pull?.added, 4);
    assert.equal(item.facts?.pull?.removed, 1);
    assert.deepEqual(item.facts?.pull?.asked, ["sam"]);
    assert.deepEqual(item.facts?.pull?.reviews, [{ login: "ALICE", verdict: "approved" }]);
    assert.deepEqual(item.facts?.reactions, [{ reaction: "heart", count: 2, mine: true }]);
    assert.equal(item.facts?.mine, true);
  }
  assert.equal((await client.read(repo, 1)).items[0]?.facts?.pull?.head, "abc");
});

test("issues keep label colours and identify author or assignee without inventing a viewer reaction", async () => {
  const { fake, client } = start();
  fake.items = [issue(), { ...issue(2), user: { login: "bob" } }, { ...issue(3), user: { login: "bob" } }];
  Object.assign(fake.items[1]!, { assignees: [{ login: "ALICE" }], reactions: { total_count: 1, heart: 1 } });
  const list = await client.read(repo);
  assert.equal(fake.requests.length, 1);
  assert.deepEqual(list.items.map(row => row.facts?.mine), [true, true, false]);
  assert.deepEqual(list.items[0]?.facts?.labels, [{ name: "docs", color: "0e8a16" }]);
  assert.deepEqual(list.items[1]?.facts?.assignees, ["ALICE"]);
  assert.deepEqual(list.items[1]?.facts?.reactions, [{ reaction: "heart", count: 1 }]);
});

test("unknown pull fields are never reported as a clean merge or no reviews", async () => {
  const { fake, client } = start();
  fake.items = [issue(1, true)];
  fake.intercept = url => url.pathname === "/graphql" ? response(200, { data: { nodes: [{
    id: "N1", commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
  }] } }) : undefined;
  const answer = await client.read(repo);
  assert.equal(answer.partial, true);
  assert.equal(answer.items[0]?.facts?.pull, undefined);
  assert.equal(answer.items[0]?.checks, "none");
});

test("a whole pull request read, its checks, conversation and reviews are shared by simultaneous readers", async () => {
  const { fake, client } = start();
  fake.items = [{ ...issue(7, true), state: "closed", pull_request: { merged_at: "2026-11-28T12:00:00Z" } }];
  fake.reviews = [{ ...comment(2), body: "Reviewed", submitted_at: "2026-11-28T11:00:00Z", state: "APPROVED" }];
  const reads = await Promise.all(Array.from({ length: 6 }, () => client.read(repo, 7)));
  assert.equal(fake.requests.length, 4);
  assert.ok(reads.every(read => read.items[0]?.checks === "success" && read.items[0]?.state === "merged" && read.conversation.length === 2));
  assert.ok(fake.requests.every(req => !req.follow && req.user === "alice"));
  assert.ok(!JSON.stringify(fake.requests).includes("synthetic-first-entry"));
});

test("GraphQL errors and missing states are not success, open, or zero checks", async () => {
  const { fake, client } = start();
  fake.items = [issue(2, true)];
  fake.intercept = url => url.pathname === "/graphql" ? response(200, { data: { nodes: [null] }, errors: [{ type: "FORBIDDEN" }] }) : undefined;
  const read = await client.read(repo);
  assert.equal(read.items[0]?.checks, "unknown");
  assert.equal(read.problem, "denied");
  assert.equal(read.partial, true);
  assert.equal((await client.read(repo)).partial, true);
  client.clear();
  fake.intercept = () => response(200, [{ number: 17 }]);
  const broken = await client.read(repo);
  assert.equal(broken.source, "none");
  assert.equal(broken.problem, "failed");
});

test("304 without a saved body is tried once without a validator; limit is checked after comparing validators", async () => {
  const { client, fake } = start();
  fake.intercept = () => fake.requests.length === 1 ? response(304) : undefined;
  assert.equal((await client.read(repo)).items.length, 1);
  assert.equal(fake.requests.length, 2);
  fake.remaining = 0;
  fake.items.push(issue(2));
  const limited = await client.read(repo, 0, "refresh");
  assert.equal(limited.source, "copy");
  assert.equal(limited.problem, "limited");
  assert.equal(limited.items.length, 1);
});

test("partial lists retain the limit and never claim a truncated conversation is whole", { tags: ["forge.partial-lists"] }, async () => {
  const { fake, client } = start();
  fake.items = Array.from({ length: 501 }, (_, i) => issue(i + 1));
  const read = await client.read(repo);
  assert.equal(read.items.length, 500);
  assert.equal(read.partial, true);
  assert.equal((await client.read(repo)).partial, true);
  fake.comments = Array.from({ length: 501 }, (_, i) => comment(i + 1));
  const detail = await client.read(repo, 1);
  assert.ok(detail.conversation.length > 0 && detail.conversation.length <= 500);
  assert.equal(detail.partial, true);
  assert.equal((await client.read(repo, 1)).partial, true);
});

test("a full last page may grow on 304 and a broken later page preserves the previous complete answer and its age", async () => {
  const { fake, client, world } = start();
  fake.items = Array.from({ length: 100 }, (_, i) => issue(i + 1));
  assert.equal((await client.read(repo)).items.length, 100);
  fake.items.push(issue(101));
  const more = await client.read(repo, 0, "refresh");
  assert.equal(more.items.length, 101);
  world.now += 90_000;
  fake.items[0]!.title = "Unconfirmed";
  fake.intercept = url => url.searchParams.get("page") === "2" ? response(500) : undefined;
  const failed = await client.read(repo);
  assert.equal(failed.problem, "failed");
  assert.equal(failed.source, "copy");
  assert.equal(failed.items.length, 101);
  assert.equal(failed.items[0]?.title, "Item 1");
  assert.equal(failed.checked, more.checked);
  delete fake.intercept;
  fake.items.pop();
  assert.equal((await client.read(repo, 0, "refresh")).items.length, 100);
});

test("a failed comment refresh preserves old text and the oldest time, not a fresh blank conversation", async () => {
  const { fake, client, world } = start();
  const first = await client.read(repo, 1);
  world.now += 90_000;
  fake.intercept = url => url.pathname.endsWith("/comments") ? response(503) : undefined;
  const failed = await client.read(repo, 1);
  assert.equal(failed.conversation[0]?.body, "Message 1");
  assert.equal(failed.checked, first.checked);
  assert.equal(failed.problem, "failed");
  assert.equal(failed.partial, first.partial);
});

for (const [status, problem] of [[401, "rejected"], [403, "denied"], [404, "missing"], [410, "gone"], [301, "moved"]] as const) {
  test("after " + status + " no related private copy passes for a readable record", async () => {
    const { fake, client, refused } = start();
    fake.items.push(issue(2));
    await client.read(repo);
    await client.read(repo, 1);
    await client.read(repo, 2);
    fake.intercept = () => response(status, { message: "opaque marker" }, { location: "https://example.org/secret" });
    const failed = await client.read(repo, 1, "refresh");
    assert.equal(failed.problem, problem);
    assert.equal(failed.source, "none");
    assert.ok(!JSON.stringify(failed).includes("marker"));
    assert.deepEqual((await client.read(repo, 0, "copy")).items.map(row => row.number), status === 401 ? [] : [2]);
    assert.equal(client.find(repo, 1), undefined);
    assert.equal((await client.read(repo, 2, "copy")).source, status === 401 ? "none" : "copy");
    assert.equal(refused(), status === 401 ? 1 : 0);
    if (status === 401) {
      const before = fake.requests.length;
      assert.equal((await client.read(repo)).source, "none");
      assert.equal(fake.requests.length, before);
    }
  });
}

test("a list already in flight cannot bring back a withdrawn item or lose its neighbours", async () => {
  const { fake, client } = start();
  fake.items.push(issue(2));
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  fake.intercept = async (url, _, result) => {
    if (url.pathname.endsWith("/issues")) { started.resolve(); await release.promise; return result; }
    return response(410);
  };
  const slow = client.read(repo);
  await started.promise;
  assert.equal((await client.read(repo, 1)).problem, "gone");
  release.resolve();
  assert.deepEqual((await slow).items.map(row => row.number), [2]);
  assert.equal(client.find(repo, 1), undefined);
});

for (const same of [true, false]) test("a repository refusal stops only its own reads, same repository: " + same, async () => {
  const { fake, client } = start();
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  fake.intercept = async (url, _, result) => {
    if (url.pathname.endsWith("/other/issues")) return response(403);
    started.resolve();
    await release.promise;
    return result;
  };
  const held = same ? client.read("Orbit/Other", 1) : client.read(repo);
  await started.promise;
  assert.equal((await client.read("Orbit/Other")).problem, "denied");
  release.resolve();
  const result = await held;
  assert.equal(result.problem ?? result.source, same ? "denied" : "live");
});

for (const [status, delay] of [[429, 3], [403, 120]] as const) {
  test("an earlier success arriving after " + status + " cannot shorten the wait, and retry works at the reported instant", { tags: ["forge.offline"] }, async () => {
    const { fake, client, world } = start();
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    fake.intercept = async (url, _, result) => {
      if (url.pathname.endsWith("/issues")) { started.resolve(); await release.promise; return result; }
      return response(status, {}, status === 429 ? { "retry-after": String(delay) }
        : { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(world.now / 1000 + delay) });
    };
    const slow = client.read(repo);
    await started.promise;
    const held = await client.read(repo, 1);
    assert.equal(held.until, world.now + delay * 1000);
    release.resolve();
    await slow;
    delete fake.intercept;
    client.clear();
    world.now += delay * 1000 - 1;
    assert.equal((await client.read(repo, 1)).problem, "limited");
    assert.equal(fake.requests.length, 2);
    world.now++;
    assert.equal((await client.read(repo, 1)).source, "live");
  });
}

for (const change of ["clear", "sign out", "unload", "deadline"] as const) {
  test(change + " settles held work before a late response and it cannot restore the data", async () => {
    const { fake, client, world, stop, scheduler } = start();
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    await client.read(repo);
    fake.intercept = async (_, __, result) => { started.resolve(); await release.promise; return result; };
    const late = client.read(repo, 0, "refresh");
    await started.promise;
    if (change === "clear") client.clear();
    if (change === "sign out") client.end();
    if (change === "unload") stop.abort();
    if (change === "deadline") await world.run(world.now + 61_000);
    const answer = await late;
    if (change === "deadline") assert.equal(answer.problem, "failed");
    else assert.equal(answer.items.length, 0);
    assert.equal(scheduler.open.jobs, 0);
    release.resolve();
    await world.run(world.now);
    if (change !== "deadline") assert.equal((await client.read(repo, 0, "copy")).items.length, 0);
  });
}

test("a cached detail does not downgrade a newer list answer when it completes out of order", async () => {
  const { fake, client, world } = start();
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  fake.intercept = async (url, _, answer) => {
    if (url.pathname.endsWith("/comments")) { started.resolve(); await release.promise; }
    return answer;
  };
  const late = client.read(repo, 1);
  await started.promise;
  world.now += 100;
  fake.items[0]!.state = "closed";
  await client.read(repo);
  world.now += 200;
  release.resolve();
  await late;
  assert.equal(client.find(repo, 1)?.state, "closed");
  const copy = await client.read(repo, 1, "copy");
  assert.notEqual(copy.items[0]?.state, "open");
});

test("a delayed detail cannot replace a newer label set even when the update timestamp is identical", async () => {
  const { fake, client } = start();
  const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  fake.intercept = async (url, _, result) => {
    if (url.pathname.endsWith("/comments")) { held.resolve(); await release.promise; }
    return result;
  };
  const late = client.read(repo, 1);
  await held.promise;
  fake.items[0]!.labels[0]!.name = "confirmed";
  await client.read(repo);
  release.resolve();
  const result = await late;
  assert.notEqual(result.items[0]?.labels[0], "docs");
  assert.notEqual((await client.read(repo, 1, "copy")).items[0]?.labels[0], "docs");
});

test("a page that moved during a read cannot hide a row or replace the last whole list", async () => {
  const { client, fake } = start();
  fake.items = Array.from({ length: 101 }, (_, i) => issue(i + 1));
  await client.read(repo);
  fake.items.push(issue(102));
  fake.intercept = url => {
    if (url.searchParams.get("page") === "2") fake.items.shift();
    return undefined;
  };
  const answer = await client.read(repo, 0, "refresh");
  assert.equal(answer.source, "copy");
  assert.equal(answer.problem, "failed");
  assert.equal(answer.items.length, 101);
});

test("an unreadable checks endpoint does not discard a verified issue or invent a passing check", async () => {
  const { fake, client } = start();
  fake.items = [issue(1, true)];
  fake.intercept = url => url.pathname === "/graphql" ? response(403) : undefined;
  const answer = await client.read(repo);
  assert.equal(answer.problem, "denied");
  assert.equal(answer.items[0]?.checks, "unknown");
  assert.equal(answer.partial, true);
});

test("a fresh offline copy says so and changing rollup headers cannot erase a GraphQL wait", async () => {
  const { fake, client, world } = start();
  fake.items = [issue(2, true)];
  await client.read(repo);
  fake.online = false;
  assert.equal((await client.read(repo)).problem, "offline");
  fake.online = true;
  fake.intercept = url => url.pathname === "/graphql" ? response(200, { data: null, errors: [{ type: "RATE_LIMITED" }] }) : undefined;
  const read = await client.read(repo, 0, "refresh");
  assert.equal(read.problem, "limited");
  assert.equal(read.until, world.now + 60_000);
  const requests = fake.requests.length;
  assert.equal((await client.read(repo, 2)).problem, "limited");
  assert.equal(fake.requests.length, requests);
});

test("a successful last request with exhausted quota still blocks queued reads", async () => {
  const { fake, client, world } = start();
  const until = world.now + 300_000;
  fake.intercept = () => response(200, [issue()], { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(until / 1000) });
  assert.equal((await client.read(repo)).until, until);
  assert.equal((await client.read(repo, 1)).until, until);
  assert.equal(fake.requests.length, 1);
});

test("bounded copies, bad repo keys and pagination links never expand the credential scope", async () => {
  const { fake, client } = start();
  for (const repo of ["../secret", "owner/..", "alice/x?token", "https://example.org", "a/" + "x".repeat(199)]) {
    assert.equal((await client.read(repo)).source, "none");
  }
  assert.equal(fake.requests.length, 0);
  fake.intercept = () => response(200, [issue()], { link: '<https://example.org/?page=2>; rel="next"' });
  assert.equal((await client.read(repo)).problem, "failed");
  assert.equal(fake.requests.length, 1);
  delete fake.intercept;
  fake.items = Array.from({ length: 40 }, (_, i) => issue(i + 1));
  for (const item of fake.items) await client.read(repo, item.number);
  assert.equal((await client.read(repo, 1, "copy")).source, "none");
  assert.equal((await client.read(repo, 20, "copy")).source, "none");
  assert.equal((await client.read(repo, 21, "copy")).source, "copy");
  assert.equal((await client.read(repo, 40, "copy")).source, "copy");
});
