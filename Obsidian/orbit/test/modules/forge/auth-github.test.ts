import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import {
  accountMatch, autoConnect, disconnectGitHub, forgeModule, gitHubConsumers, gitHubEntry,
  identityGate, memberScope, openConnect, readGitHub, retryConnection, type Entry, type GitHubConsumers,
} from "../../../src/contracts/forge.ts";
import { getAccount, hostAddress, signInWith } from "../../../src/contracts/forge-act.ts";
import { oldSecret } from "../../../src/contracts/transfer.ts";
import { confirmDevice, getIdentity, identityModule, removeDevice, trustDevice } from "../../../src/contracts/identity.ts";
import { device as thisDeviceOf } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { net, processes, secrets, type Processes, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit, Refusal, updateSettings } from "../../../src/kernel/index.ts";
import { Disk, hash as diskHash, Time } from "../../kernel/store/disk.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, repo, response } from "./fake-github.ts";
import { forgeModules, seedProject, start } from "./fixture.ts";

const tokenA = "synthetic-first-entry";
const tokenB = "synthetic-second-entry";

async function packaged(t: TestContext, gitPassword = tokenA) {
  const world = new World(), device = new Device(world, forgeModules, "ada"), fake = new FakeGitHub();
  const access = new DeviceAccess(), calls: string[] = [];
  const network = access.net(fake.controller.service);
  const saved: string[] = [];
  const vault = access.secrets({ for: () => ({
    get: async () => undefined,
    set: async (_, value) => { if (value !== null) saved.push(value); },
  }) });
  const programs = access.processes({
    windows: true,
    run: async command => {
      calls.push(command.program);
      return { code: 0, out: new TextEncoder().encode(command.program === "git.exe" ? "password=" + gitPassword + "\n" : ""), err: "" };
    },
    open: () => assert.fail(),
  });
  const orbit = device.orbit = await world.finish(Orbit.open(device.host(), forgeModules, {
    ...device.setup(), services: [offer(net, network), offer(secrets, vault), offer(processes, programs),
      offer(oldSecret, { get: async () => JSON.stringify({ base: "https://api.github.com", token: tokenB }) })],
  }));
  t.after(() => { access.dispose(); return device.close(); });
  access.attach(orbit);
  const me = orbit.me;
  await seedProject(device, "Tools");
  let load: (() => Promise<Entry>) | undefined;
  const stop = me.items(gitHubEntry, entries => { load = entries[0]?.load; });
  await world.run();
  stop();
  const entry = await world.finish(load!());
  const discover = () => world.finish(entry.change({ discover: true }, me, orbit.press()));
  const who = { module: "forge", by: { person: orbit.person }, signal: me.signal };
  const api = network.for(who);
  const request = { url: "https://api.github.com/repos/" + repo, why: "GitHub", most: 1024, headers: { authorization: "Bearer " + tokenA } };
  const denied = (error: unknown) => error instanceof Refusal && error.code === "off";
  const closed = () => assert.rejects(api.open(request, me.signal), denied);
  return { world, orbit, me, entry, discover, calls, closed, api, request, denied, fake, access, vault, who, saved };
}

test("the packaged host permits GitHub reads only during a verified desktop sign-in and never stores the CLI token", { tags: ["auth.github-auto", "host.offline-default"] }, async t => {
  const { world, orbit, me, entry, discover, calls, fake, closed, api, request, denied, saved } = await packaged(t);
  await world.finish(entry.opened());
  assert.deepEqual(calls, []);
  await closed();
  assert.deepEqual(await discover(), { login: "alice" });
  assert.deepEqual(calls, ["gh.exe", "git.exe"]);
  assert.equal(saved.length, 0);
  const { out } = await world.finish(me.call(readGitHub, { repository: repo, mode: "refresh" }));
  assert.equal(out.source, "live");
  assert.equal(out.items.length, 1);
  const other = { ...request, url: "https://api.github.com.example.org/repos/" + repo };
  await assert.rejects(api.open(other, me.signal), denied);
  await assert.rejects(api.fetch(request, me.signal), denied);
  const pause = Promise.withResolvers<void>(), running: AbortSignal[] = [];
  fake.intercept = async (_, signal, reply) => {
    running.push(signal);
    await pause.promise;
    return reply;
  };
  const pending = api.open(request, me.signal);
  try {
    await world.run();
    assert.equal(running[0]?.aborted, false);
    await world.finish(me.call(disconnectGitHub, {}, { press: orbit.press() }));
    assert.equal(running[0]?.aborted, true);
  } finally { pause.resolve(); }
  await assert.rejects(pending);
  await world.finish(entry.opened());
  assert.equal(calls.length, 2);
  await closed();
});

test("a rejected, cleared or blocked desktop connection cannot authorize repository traffic", { tags: ["host.offline-default"] }, async t => {
  const { world, orbit, me, discover, closed, fake, vault, who } = await packaged(t);
  fake.intercept = () => response(401);
  assert.deepEqual(await discover(), { problem: "rejected" });
  await closed();
  delete fake.intercept;
  assert.deepEqual(await discover(), { login: "alice" });
  await vault.for(who).set("github.com/device", null);
  await closed();
  assert.deepEqual(await discover(), { login: "alice" });
  await world.finish(me.call(updateSettings, { for: "device", set: { [signInWith.id]: "token" } }, { press: orbit.press() }));
  await closed();
});

for (const old of [false, true]) {
  test("token-only mode verifies " + (old ? "an earlier" : "a new") + " personal token once without running a CLI", { tags: ["auth.github-secret"] }, async t => {
    const { world, orbit, me, entry, calls, fake, saved } = await packaged(t);
    await world.finish(me.call(updateSettings, { for: "device", set: { [signInWith.id]: "token" } }, { press: orbit.press() }));
    const login = old ? "bob" : "alice";
    let result = await world.finish(entry.change(old ? { old: true } : tokenA, me, orbit.press()));
    if (old) {
      assert.ok("ticket" in result);
      assert.equal(result.name, login);
      assert.equal(saved.length, 0);
      result = await world.finish(entry.change({ accept: result.ticket }, me, orbit.press()));
    }
    assert.deepEqual(result, { login });
    assert.deepEqual(fake.requests.map(r => [r.method, r.path, r.user]), [["GET", "/user", login]]);
    assert.equal(saved.length, 1);
    assert.deepEqual(calls, []);
  });
}

for (const end of ["no desktop credential", "null change"]) {
  test("no verification remains after " + end, { tags: ["host.offline-default"] }, async t => {
    const { world, orbit, me, entry, discover, api, request, denied } = await packaged(t, "");
    assert.deepEqual(await world.finish(entry.change(tokenA, me, orbit.press())), { login: "alice" });
    if (end === "null change") await world.finish(entry.change(null, me, orbit.press()));
    else await discover();
    assert.equal(api.online, false);
    await assert.rejects(api.open({ ...request, url: "https://api.github.com/user" }, me.signal), denied);
  });
}

for (const end of ["disconnect", "host change", "token only", "401"]) {
  test("desktop verification closes after " + end, { tags: ["host.offline-default"] }, async t => {
    const { world, orbit, me, discover, api, request, denied, fake } = await packaged(t);
    assert.deepEqual(await discover(), { login: "alice" });
    assert.equal(fake.requests.filter(r => r.path === "/user").length, 1);
    if (end === "disconnect") await world.finish(me.call(disconnectGitHub, {}, { press: orbit.press() }));
    else if (end === "401") {
      fake.intercept = () => response(401);
      const { out } = await world.finish(me.call(readGitHub, { repository: repo, mode: "refresh" }));
      assert.equal(out.problem, "rejected");
    } else {
      const set = end === "host change" ? { [hostAddress.id]: "https://ghe.example.org/api/v3" } : { [signInWith.id]: "token" };
      await world.finish(me.call(updateSettings, { for: "device", set }, { press: orbit.press() }));
    }
    await world.run();
    const before = fake.requests.length;
    await assert.rejects(api.open({ ...request, url: "https://api.github.com/user" }, me.signal), denied);
    assert.equal(api.online, false);
    assert.equal(fake.requests.length, before);
  });
}

test("reattaching a packaged host does not restore temporary access from the device record", { tags: ["host.offline-default"] }, async t => {
  const { discover, access, orbit, closed } = await packaged(t);
  assert.deepEqual(await discover(), { login: "alice" });
  access.dispose();
  await closed();
  access.attach(orbit);
  await closed();
});

test("auto-connect tries saved token, GitHub CLI and Git credential once and skips after disconnect", { tags: ["auth.github-auto"] }, async t => {
  const calls: string[] = [];
  const { device, me, world } = await start({
    processes: {
      run: async command => {
        calls.push(command.program);
        return { code: 0, out: new TextEncoder().encode(command.program === "git" ? "password=" + tokenA + "\n" : ""), err: "" };
      },
      open: () => assert.fail(),
    },
  });
  t.after(() => device.close());
  const first = (await world.finish(me().call(autoConnect, {}))).out;
  assert.equal(first.connected, true);
  assert.equal(first.login, "alice");
  assert.equal(first.waitingIdentity, false);
  assert.deepEqual(calls, ["gh", "git"]);
  await world.finish(me().call(disconnectGitHub, {}, { press: device.orbit.press() }));
  const after = (await world.finish(me().call(autoConnect, {}))).out;
  assert.equal(after.connected, false);
  assert.equal(calls.length, 2);
});

test("connect reports credential source, stays optional in solo, and offers open-connect for agents", { tags: ["auth.github-connect"] }, async t => {
  const { device, me, world, change } = await start();
  t.after(() => device.close());
  assert.equal((await world.finish(me().call(getAccount, {}))).out.account, null);
  assert.equal(await world.finish(change(tokenA)), "alice");
  const account = (await world.finish(me().call(getAccount, {}))).out.account;
  assert.equal(account?.login, "alice");
  assert.equal(account?.host, "github.com");
  assert.equal(account?.method, "token");
  assert.equal(account?.source, "auto");
  assert.equal(account?.temporary, false);
  const agent = device.orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
  const offered = (await world.finish(agent.call(openConnect, {}))).out;
  assert.equal(offered.shown, "offered");
});

test("consumers reuse the connected GitHub account for link cards and remote-head probes without a second sign-in or token leak", { tags: ["auth.github-consumers"] }, async t => {
  const { device, me, world, fake, change } = await start();
  t.after(() => device.close());
  let hub: GitHubConsumers | undefined;
  const stop = me().items(gitHubConsumers, items => { hub = items[0]?.code; });
  await world.run();
  stop();
  assert.ok(hub);
  assert.equal(hub.ready(), false);
  assert.equal(hub.account(), null);
  assert.equal(await world.finish(change(tokenA)), "alice");
  assert.equal(hub.ready(), true);
  assert.equal(hub.account()?.login, "alice");
  fake.intercept = (url, _, reply) => {
    if (url.pathname === "/repos/orbit/tools/commits/main") return response(200, { sha: "0123456789abcdef0123456789abcdef01234567" });
    if (url.pathname === "/repos/orbit/tools") return response(200, { full_name: "orbit/tools", description: "Tools" });
    return reply;
  };
  const card = await world.finish(hub.fetchCard("/repos/orbit/tools", new AbortController().signal));
  assert.equal(card.ok, true);
  assert.equal((card as { ok: true; data: { full_name: string } }).data.full_name, "orbit/tools");
  const head = await world.finish(hub.remoteHead("orbit/tools", "main", new AbortController().signal));
  assert.equal("sha" in head && head.sha, "0123456789abcdef0123456789abcdef01234567");
  const bad = await world.finish(hub.fetchCard("/user/emails", new AbortController().signal));
  assert.equal(bad.ok, false);
  assert.ok(!JSON.stringify(hub.account()).includes(tokenA));
});

test("disconnect ends the active session, deletes the saved token from keychain and blocks auto-connect", { tags: ["auth.github-disconnect"] }, async t => {
  const { device, me, world, change, raw, read } = await start();
  t.after(() => device.close());
  assert.equal(await world.finish(change(tokenA)), "alice");
  assert.equal(raw.size, 1);
  assert.equal((await read()).items.length, 1);
  const { out } = await world.finish(me().call(disconnectGitHub, {}, { press: device.orbit.press() }));
  assert.ok(out.revision >= 2);
  await world.run();
  assert.equal((await world.finish(me().call(getAccount, {}))).out.account, null);
  assert.equal(raw.size, 0);
  assert.equal((await read()).problem, "signed-out");
});

test("account match compares against expected team login, requires explicit alternate confirmation, and skips team check when alone", { tags: ["auth.github-match"] }, async t => {
  const solo = await start();
  t.after(() => solo.device.close());
  await solo.world.finish(solo.change(tokenA));
  const soloMatch = (await solo.world.finish(solo.me().call(accountMatch, {}))).out;
  assert.equal(soloMatch.expected, null);
  assert.equal(soloMatch.connected, "alice");
  assert.equal(soloMatch.matched, true);
  assert.equal(soloMatch.alternate, false);

  const team = await start({ team: true });
  t.after(() => team.device.close());
  const pending = await team.world.finish(team.entry.change(tokenA, team.me(), team.device.orbit.press()));
  assert.ok("ticket" in pending);
  const before = (await team.world.finish(team.me().call(accountMatch, {}))).out;
  assert.equal(before.expected, "ada");
  assert.equal(before.connected, null);
  assert.equal(before.pending, "alice");
  assert.equal(before.matched, false);
  await team.world.finish(team.entry.change({ accept: pending.ticket }, team.me(), team.device.orbit.press()));
  const after = (await team.world.finish(team.me().call(accountMatch, {}))).out;
  assert.equal(after.connected, "alice");
  assert.equal(after.pending, null);
  assert.equal(after.matched, false);
  assert.equal(after.alternate, true);
});

test("retry distinguishes transient failures from rejected tokens and retries immediately on demand", { tags: ["auth.github-retry"] }, async t => {
  const { device, me, world, fake, entry } = await start();
  t.after(() => device.close());
  fake.online = false;
  const first = await world.finish(entry.change(tokenA, me(), device.orbit.press()));
  assert.equal("problem" in first && first.problem, "offline");
  const status = (await world.finish(me().call(retryConnection, {}))).out;
  assert.equal(status.status, "offline");
  assert.ok(status.retryAt !== null && status.attempts >= 1);
  assert.ok(status.guidance.en.length > 0 && status.guidance.zh.length > 0);
  fake.online = true;
  const agent = device.orbit.as({ person: device.orbit.me.me, agent: { id: "alphaino" } }, "agent");
  const byAgent = (await world.finish(agent.call(retryConnection, { now: true }))).out;
  assert.equal(byAgent.status, "offline", "an agent's read does not retry the connection");
  const retried = (await world.finish(me().call(retryConnection, { now: true }))).out;
  assert.equal(retried.status, "connected");

  fake.intercept = () => response(401);
  await world.finish(entry.change(tokenB, me(), device.orbit.press()));
  const rejected = (await world.finish(me().call(retryConnection, {}))).out;
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.retryAt, null);
});

test("tokens stay strictly in keychain and CLI/Git credentials never go to a custom host", { tags: ["auth.github-secret"] }, async t => {
  const hosts: string[] = [];
  const called: string[] = [];
  const { device, me, world, fake, raw, entry } = await start({
    processes: {
      run: async command => {
        called.push(command.program);
        return { code: 0, out: new TextEncoder().encode(tokenA + "\n"), err: "" };
      },
      open: () => assert.fail(),
    },
  });
  t.after(() => device.close());
  fake.intercept = (url, _, reply) => { hosts.push(url.origin); return reply; };
  const enterprise = "https://git.example.test/api/v3";
  await world.finish(me().call(updateSettings, { for: "device", set: { [hostAddress.id]: enterprise } }, { press: device.orbit.press() }));
  const discovered = await world.finish(entry.change({ discover: true }, me(), device.orbit.press(), enterprise));
  assert.equal("problem" in discovered && discovered.problem, "signed-out");
  assert.equal(called.length, 0);
  fake.base = enterprise;
  const connected = await world.finish(entry.change(tokenA, me(), device.orbit.press(), enterprise));
  assert.equal("login" in connected && connected.login, "alice");
  assert.ok(hosts.every(origin => origin === "https://git.example.test"));
  assert.equal(raw.size, 1);
  for (const disk of [device.disk, device.local]) {
    for (const file of await world.finish(disk.list(""))) assert.ok(!disk.peek(file)?.includes(tokenA));
  }
});

test("per-member isolation separates GitHub connection, keychain slot and cached copies on a shared device", { tags: ["auth.per-member"] }, async t => {
  const world = new World();
  const modules = [
    ...taskModules,
    { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
  ];
  const device = new Device(world, modules, "alice");
  const fake = new FakeGitHub();
  const kept = new Map<string, string>();
  const vault: Secrets = {
    get: async key => kept.get(key),
    set: async (key, value) => { if (value === null) kept.delete(key); else kept.set(key, value); },
  };
  fake.intercept = (url, _, reply) => url.pathname === "/user"
    ? response(200, { login: fake.requests.at(-1)?.user === "alice" ? "alice" : "bob", id: 101 })
    : reply;
  const openAs = async (person: string) => {
    device.orbit = await world.finish(Orbit.open(device.host(), modules, {
      person,
      workspace: { kind: "team", name: "Shared" },
      services: [offer(net, fake.controller.service), offer(secrets, vault)],
    }));
    await world.finish(device.orbit.caughtUp());
    let load: (() => Promise<Entry>) | undefined;
    const stop = device.orbit.me.items(gitHubEntry, entries => { load = entries[0]?.load; });
    await world.run();
    stop();
    return world.finish(load!());
  };
  t.after(() => device.close());
  const aliceEntry = await openAs("alice");
  await seedProject(device, "Shared");
  await world.finish(aliceEntry.change(tokenA, device.orbit.me, device.orbit.press()));
  await world.finish(device.orbit.me.call(readGitHub, { repository: repo, mode: "refresh" }));
  const aliceScope = (await world.finish(device.orbit.me.call(memberScope, {}))).out;
  assert.equal(aliceScope.isolated, true);
  assert.equal(aliceScope.connected, true);
  assert.ok(aliceScope.copyCount >= 1);
  await device.close();

  await openAs("bob");
  const bobScope = (await world.finish(device.orbit.me.call(memberScope, {}))).out;
  assert.equal(bobScope.isolated, true);
  assert.equal(bobScope.connected, false);
  assert.equal(bobScope.copyCount, 0);
  assert.notEqual(bobScope.storageKey, aliceScope.storageKey);
  assert.equal((await world.finish(device.orbit.me.call(getAccount, {}))).out.account, null);
});

test("team vault defers GitHub connection while identity is stopped or unverified, and resumes immediately when verified", { tags: ["auth.wait-identity"] }, async t => {
  const solo = await start();
  t.after(() => solo.device.close());
  assert.deepEqual((await solo.world.finish(solo.me().call(identityGate, {}))).out, {
    waiting: false, reason: "ready", workspace: "solo",
  });

  const hostA = await thisDeviceOf(projection(), async () => {});
  const hostB = await thisDeviceOf(projection(), async () => {});
  const keyA = hostA.key!;
  const keyB = hostB.key!;
  const modulesA = [
    ...taskModules,
    { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
  ];
  const fake = new FakeGitHub();
  const kept = new Map<string, string>();
  const vault: Secrets = {
    get: async key => kept.get(key),
    set: async (key, value) => { if (value === null) kept.delete(key); else kept.set(key, value); },
  };
  let probeCount = 0;
  const procs: Processes = {
    run: async () => { probeCount++; return { code: 0, out: new TextEncoder().encode(tokenA + "\n"), err: "" }; },
    open: () => assert.fail(),
  };
  let seq = 0;
  const diskA = new Disk(), diskB = new Disk();
  const orbitA = await Orbit.open(
    { disk: diskA, local: new Disk(), clock: new Time(), device: { id: hostA.id }, hash: async text => diskHash(text), random: n => String(++seq).padStart(n, "a").slice(0, n) },
    modulesA,
    {
      person: "alice",
      workspace: { kind: "team", name: "Team" },
      services: [
        offer(net, fake.controller.service),
        offer(secrets, vault),
        offer(processes, procs),
        ...deviceServices(hostA, { name: "Mac", form: "computer", called: "Alice" }),
      ],
    },
  );
  const orbitB = await Orbit.open(
    { disk: diskB, local: new Disk(), clock: new Time(), device: { id: hostB.id }, hash: async text => diskHash(text), random: n => String(++seq).padStart(n, "b").slice(0, n) },
    modulesA,
    {
      person: "alice",
      workspace: { kind: "team", name: "Team" },
      services: [
        offer(net, fake.controller.service),
        offer(secrets, vault),
        ...deviceServices(hostB, { name: "Mini", form: "computer", called: "Alice" }),
      ],
    },
  );
  t.after(async () => { await orbitA.close(); await orbitB.close(); });
  const rest = async () => {
    for (let n = 0; n < 4; n++) {
      await orbitA.still();
      await orbitB.still();
      await new Promise(resolve => setTimeout(resolve, 2));
    }
  };
  const syncDisks = async () => {
    for (let r = 0; r < 3; r++) {
      const all = new Map([...diskA.data, ...diskB.data]);
      for (const [k, v] of all) {
        if (!diskA.data.has(k)) diskA.data.set(k, v);
        if (!diskB.data.has(k)) diskB.data.set(k, v);
      }
      diskA.notify();
      diskB.notify();
      await rest();
    }
  };
  await orbitA.part("identity").start();
  await orbitB.part("identity").start();
  await rest();
  await syncDisks();
  await orbitA.me.call(trustDevice, { key: keyB, seen: [] }, { press: orbitA.press() });
  await orbitB.me.call(trustDevice, { key: keyA, seen: [] }, { press: orbitB.press() });
  await rest();
  await syncDisks();
  await orbitB.me.call(removeDevice, { key: keyA }, { press: orbitB.press() });
  await rest();
  await syncDisks();
  const hereNow = (await orbitA.me.call(getIdentity, {})).out;
  assert.ok(hereNow.stoppedKeys.includes(keyB), "expected device to see stop from peer: " + JSON.stringify(hereNow));

  const waiting = (await orbitA.me.call(identityGate, {})).out;
  assert.equal(waiting.waiting, true);
  assert.equal(waiting.reason, "stopped");
  const blockedAuto = (await orbitA.me.call(autoConnect, {})).out;
  assert.equal(blockedAuto.waitingIdentity, true);
  assert.equal(blockedAuto.connected, false);
  assert.equal(probeCount, 0);

  await orbitA.me.call(confirmDevice, { seen: [keyB] }, { press: orbitA.press() });
  await rest();
  const ready = (await orbitA.me.call(identityGate, {})).out;
  assert.equal(ready.waiting, false);
  assert.equal(ready.reason, "ready");
});
