import { documentModule } from "../../../src/contracts/document.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { connection, forgeModule, readGitHub } from "../../../src/contracts/forge.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import type { Account } from "../../../src/contracts/forge-act.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, secrets, type Net, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import type { Line, Reply } from "../../../src/modules/forge/once.ts";
import { Session } from "../../../src/modules/forge/session.ts";
import { createNetController } from "../../../src/platform/services/net.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, issue, repo, response } from "./fake-github.ts";

const keys = { alice: "synthetic-first-entry", bob: "synthetic-second-entry" };
const comments = "/repos/" + repo + "/issues/1/comments";
const post = (line: Line) => line.send("POST", comments, { body: "A comment" }, new AbortController().signal);
const reason = (reply: Reply) => reply.is === "refused" ? reply.why : reply.is;

async function desk(t: TestContext, fake = new FakeGitHub(), person: keyof typeof keys = "alice", service: Net = fake.controller.service) {
  const world = new World();
  const device = new Device(world, [
    ...taskModules,
    { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
  ], person);
  const values = new Map<string, string>();
  const vault: Secrets = {
    get: async name => values.get(name),
    set: async (name, value) => { if (value === null) values.delete(name); else values.set(name, value); },
  };
  const read = (mode: "copy" | "refresh" = "refresh") => device.orbit.me.call(readGitHub, { repository: repo, mode }).then(result => result.out);
  async function open(first: boolean) {
    device.orbit = await world.finish(Orbit.open(device.host(), device.modules, {
      ...device.setup(), services: [offer(net, service), offer(secrets, vault)],
    }));
    await world.finish(device.orbit.caughtUp());
    if (first) await world.finish(device.orbit.me.call(createProject, { name: "Tools", repositories: [repo] }));
    const reads = t.mock.method(Session.prototype, "read");
    await world.finish(read("copy"));
    reads.mock.restore();
    const session = reads.mock.calls[0]?.this;
    assert.ok(session instanceof Session);
    return session;
  }
  let session = await open(true);
  t.after(() => device.close());
  async function change(who: keyof typeof keys | null) {
    const result = await world.finish(session.change(who && keys[who], device.orbit.me, device.orbit.press()));
    assert.equal("login" in result ? result.login : result.problem, who ?? "signed-out");
  }
  await change(person);
  const row = device.orbit.me.get(connection, "connection:github")!;
  const account: Account = { login: person, host: row.host ?? "github.com", connection: row.revision };
  const line = (as = account) => session.lineOf(as);
  return {
    fake, world, device, change, account, line, read,
    async restart() { await device.close(); session = await open(false); },
  };
}

test("restarting restores an act for its account only, not a namesake connection or a later sign-in", async t => {
  const alice = await desk(t), bob = await desk(t, alice.fake, "bob");
  await alice.restart();
  const old = await alice.line();
  assert.equal((await post(old)).is, "done");
  assert.equal(alice.fake.requests.at(-1)?.user, "alice");
  const count = alice.fake.requests.length;
  await assert.rejects(bob.line(alice.account), { code: "account" });
  await assert.rejects(alice.line({ ...alice.account, host: "elsewhere.test" }), { code: "account" });
  assert.equal(alice.fake.requests.length, count);
  await alice.change("alice");
  const again = alice.fake.requests.length;
  await assert.rejects(alice.line(), { code: "account" });
  assert.equal(reason(await post(old)), "account");
  assert.equal(alice.fake.requests.length, again);
});

test("signing out while the network slot is busy refuses the queued comment before dispatch", async t => {
  const fake = new FakeGitHub();
  const single = createNetController({
    signal: new AbortController().signal, maxConcurrent: 1,
    transport: (request, signal) => fake.controller.service.open(request, signal),
  });
  t.after(() => single.dispose());
  const { line, world, change } = await desk(t, fake, "alice", single.service);
  const current = await line(), pause = Promise.withResolvers<void>();
  fake.intercept = async (_, __, result) => { await pause.promise; return result; };
  const occupying = current.get("/user", new AbortController().signal);
  await world.run(world.now + 1);
  const count = fake.requests.length;
  const queued = post(current);
  await world.run(world.now + 1);
  assert.equal(fake.requests.length, count);
  try { await change(null); } finally { pause.resolve(); }
  await occupying;
  assert.equal(reason(await queued), "account");
  assert.equal(fake.requests.length, count);
});

test("signing out after GitHub received the words cannot turn a missing answer into 'nothing was sent'", async t => {
  const { line, fake, change, world } = await desk(t);
  const pause = Promise.withResolvers<void>();
  fake.intercept = async () => { await pause.promise; throw new Error("connection closed"); };
  const count = fake.requests.length;
  const sent = post(await line());
  await world.run(world.now + 1);
  try {
    assert.equal(fake.requests.length, count + 1);
    await change(null);
  } finally { pause.resolve(); }
  assert.equal((await sent).is, "unsure");
  assert.equal(fake.requests.length, count + 1);
});

test("a success status followed by a stalled body gives one unsure answer after twenty seconds", async t => {
  const { line, fake, world } = await desk(t);
  const current = await line(), release = Promise.withResolvers<void>();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  fake.intercept = () => ({
    status: 201, headers: {}, out: (async function* () {
      yield new TextEncoder().encode('{"id":');
      await release.promise;
      yield new TextEncoder().encode("2}");
    })(),
  });
  const count = fake.requests.length;
  let result: string | undefined;
  const sent = post(current).then(reply => { result = reply.is; });
  try {
    await world.run(world.now + 1);
    assert.equal(fake.requests.length, count + 1);
    assert.equal(result, undefined);
    t.mock.timers.tick(20_001);
    await world.run(world.now + 20_001);
    assert.equal(result, "unsure");
  } finally {
    release.resolve();
    await sent;
  }
  assert.equal(fake.requests.length, count + 1);
});

test("lost, malformed and gateway answers after a comment leave it unsure without a second POST", async t => {
  const { fake, line } = await desk(t);
  const current = await line();
  for (const fail of [
    () => { throw new Error("lost reply"); },
    () => ({ status: 201, headers: {}, out: (async function* () { yield new TextEncoder().encode("{"); })() }),
    () => response(502),
  ]) {
    fake.intercept = fail;
    const count = fake.requests.length;
    assert.equal((await post(current)).is, "unsure");
    assert.equal(fake.requests.length, count + 1);
  }
});

test("a late successful read cannot unlock writes after GitHub has limited a comment", async t => {
  const { fake, world, read, line } = await desk(t);
  const current = await line(), pause = Promise.withResolvers<void>();
  fake.intercept = async (url, _, result) => {
    if (url.pathname.endsWith("/comments")) return response(429, {}, { "retry-after": "90" });
    await pause.promise;
    return result;
  };
  const earlier = read();
  await world.run(world.now + 10);
  try {
    assert.ok(fake.requests.at(-1)?.path.includes("/issues?"));
    assert.equal(reason(await post(current)), "limited");
  } finally { pause.resolve(); }
  await world.finish(earlier);
  delete fake.intercept;
  const count = fake.requests.length;
  assert.equal(reason(await post(current)), "limited");
  assert.equal((await world.finish(read())).problem, "limited");
  assert.equal(fake.requests.length, count);
});

test("offline, a refusal and a redirect do not disclose a key to another destination, the reply or disk", async t => {
  const { fake, line, device } = await desk(t);
  const current = await line(), count = fake.requests.length;
  fake.online = false;
  assert.equal(reason(await post(current)), "offline");
  assert.equal(fake.requests.length, count);
  fake.online = true;
  fake.intercept = () => response(422, { message: "Invalid value: " + keys.alice });
  const rejected = await post(current);
  assert.equal(rejected.is, "refused");
  fake.intercept = () => response(409, { message: "x".repeat(295) + keys.alice });
  const split409 = await post(current);
  assert.equal(split409.is, "refused");
  assert.ok(!JSON.stringify(split409).includes(keys.alice.slice(0, 8)));
  fake.intercept = () => response(200, { errors: [{ type: "FORBIDDEN", message: "y".repeat(295) + keys.alice }] });
  const splitGql = await current.graph("query { viewer { login } }", {}, new AbortController().signal);
  assert.equal(splitGql.is, "refused");
  assert.ok(!JSON.stringify(splitGql).includes(keys.alice.slice(0, 8)));
  fake.intercept = () => response(307, {}, { location: "https://elsewhere.test/comments" });
  const moved = await post(current);
  assert.notEqual(moved.is, "done");
  assert.equal(fake.requests.length, count + 4);
  assert.ok(fake.requests.every(request => !request.follow));
  assert.ok(!JSON.stringify([rejected, moved, fake.requests]).includes(keys.alice));
  for (const disk of [device.local, device.disk]) {
    for (const path of disk.names()) assert.ok(!disk.peek(path)?.includes(keys.alice));
  }
});

test("a missing batch of pull facts is unknown, not zero files or no reviews, within the 500-row request budget", async t => {
  const { fake, world, read } = await desk(t);
  fake.items = Array.from({ length: 500 }, (_, index) => issue(index + 1, true));
  fake.intercept = (url, _, result) => url.pathname === "/graphql" ? response(200, { data: { nodes: Array(100).fill(null) } }) : result;
  const count = fake.requests.length;
  const answer = await world.finish(read());
  assert.equal(answer.items.length, 500);
  assert.ok(answer.partial);
  for (const item of answer.items) {
    assert.equal(item.checks, "unknown");
    assert.notEqual(item.facts?.pull?.decision, "none");
    assert.notEqual(item.facts?.pull?.files, 0);
  }
  assert.ok(fake.requests.length - count <= 14);
});
