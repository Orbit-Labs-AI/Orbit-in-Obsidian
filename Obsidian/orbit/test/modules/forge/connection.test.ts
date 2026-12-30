import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Work } from "../../../src/kernel/work.ts";
import { settingsParts, updateSettings, type Line, type Lines as PartLines, type Revision } from "../../../src/kernel/index.ts";
import { diagnostic } from "../../../src/contracts/system.ts";
import { clearCopies, getAccount, news, pulls, rememberCheck, requests } from "../../../src/contracts/forge-act.ts";
import { accountPart, connectGitHub, connection, disconnectGitHub, forgeModule, readGitHub } from "../../../src/contracts/forge.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Pages } from "../../ui/shell/pages.ts";
import { repo, response } from "./fake-github.ts";
import { start } from "./fixture.ts";
import { pressesOf } from "../../kit/lines.ts";

const token = "synthetic-first-entry", custom = "https://source.example/api/v3";
const setup = async (options: Parameters<typeof start>[0] = {}) => {
  const it = await start(options), { device, world, me } = it;
  const set = (set: Record<string, string>) => world.finish(me().call(updateSettings, { for: "device", set }, { press: device.orbit.press() }));
  const account = async () => (await world.finish(me().call(getAccount, {}))).out.account;
  const change = (value: Parameters<typeof it.entry.change>[0], base?: string) =>
    world.finish(it.entry.change(value, me(), device.orbit.press(), base));
  return { ...it, set, account, change };
};


const linesOf = async (it: Awaited<ReturnType<typeof setup>>) => {
  let draw: PartLines | undefined;
  const stop = it.me().items(settingsParts, items => { draw = items.find(({ id }) => id === accountPart.id)?.code; });
  await it.world.run();
  stop();
  assert.ok(draw, "the forge account settings part has lines");
  let lines: readonly Line[] = [];
  const off = draw(it.device.orbit.me, next => { lines = next; });
  await it.world.run();
  return { lines: () => lines, stop: () => { if (typeof off === "function") off(); } };
};

test("an enterprise address requires a press naming the exact host before the first byte and never inherits an old token", { tags: ["forge.settings"] }, async t => {
  const { device, set, fake, change, account, read, raw } = await setup();
  t.after(() => device.close());
  await change(token);
  await set({ "forge.api-address": custom });
  assert.equal(await account(), null);
  const count = fake.requests.length;
  await read();
  await change(token);
  await change(token, "https://other.example/api/v3");
  assert.equal(fake.requests.length, count);
  fake.base = custom;
  await change(token, custom);
  assert.equal((await account())?.host, "source.example");
  assert.equal((await read()).items.length, 1);
  assert.ok([...raw.values()].every(text => text.includes(custom)));
  assert.equal(fake.requests.at(-1)?.origin, "https://source.example");
});

test("account identity has a permanent number and a confirmation time; maintenance clears copies without disconnecting", { tags: ["forge.clear-cache"] }, async t => {
  const { device, change, account, read, me, world, raw } = await setup();
  t.after(() => device.close());
  await change(token);
  const who = await account();
  assert.equal(who?.id, 101);
  assert.equal(who?.login, "alice");
  assert.ok(Date.parse(who!.since) > 0);
  await read();
  await world.finish(me().call(clearCopies, {}));
  const { out } = await world.finish(me().call(readGitHub, { repository: repo, mode: "copy" }));
  assert.equal(out.source, "none");
  assert.deepEqual(await account(), who);
  assert.equal(raw.size, 1);
});

test("a team member approves a different verified GitHub name; solo never has that question", async t => {
  const { device, change, account, raw, fake } = await setup({ team: true });
  t.after(() => device.close());
  const shown = await change(token);
  assert.ok("ticket" in shown);
  assert.equal(shown.name, "alice");
  assert.equal(raw.size, 0);
  assert.equal(await account(), null);
  await change({ accept: shown.ticket });
  assert.equal((await account())?.login, "alice");
  assert.equal(fake.requests.length, 1);
});

test("declining a different verified account discards its ticket and returns to token entry", async t => {
  const { device, world, change, account } = await setup({ team: true });
  t.after(() => device.close());
  const dom = domHost();
  const pages = new Pages(device.orbit, dom.host);
  t.after(() => { pages.end(); dom.dispose(); });
  const show = async () => {
    const el = dom.win.document.createElement("div");
    const close = pages.open(el, forgeModule, connectGitHub, { input: {} });
    await world.run();
    dom.flushFrames();
    assert.equal(dom.errors.length, 0);
    return { el, close };
  };
  const shown = await change(token);
  assert.ok("ticket" in shown);
  const dialog = await show();
  const another = [...dialog.el.querySelectorAll("button")].find(button => button.textContent?.includes("Use another account"));
  assert.ok(another);
  another.click();
  await world.run();
  dom.flushFrames();
  assert.ok(dialog.el.querySelector("input"));
  assert.ok(!dialog.el.textContent?.includes("@alice"));
  assert.equal(await account(), null);
  const stale = await change({ accept: shown.ticket });
  assert.equal("problem" in stale && stale.problem, "denied");
  assert.equal(await account(), null);
  dialog.close();
});

test("the previous secret is only read by name on a press, then adopted once after the login is shown", async t => {
  const names: string[] = [];
  const { device, change, account, raw, fake } = await setup({ old: async key => {
    names.push(key); return JSON.stringify({ base: "https://api.github.com", token });
  } });
  t.after(() => device.close());
  assert.equal(names.length, 0);
  const shown = await change({ old: true });
  assert.ok("ticket" in shown);
  assert.equal(shown.name, "alice");
  assert.equal(raw.size, 0);
  await change({ accept: shown.ticket });
  assert.equal((await account())?.login, "alice");
  await change(null);
  await change({ old: true });
  assert.deepEqual(names, ["orbit-projects-github-ada"]);
  assert.equal(fake.requests.length, 1);
});

test("discovery begins on opening, tries gh then Git and stays disconnected after a restart", async t => {
  const tried: string[] = [];
  const { account, change, entry, entryOf, world, fake, device, begin, read } = await setup({
    processes: {
      run: async command => {
        tried.push(command.program);
        return { code: 0, out: new TextEncoder().encode(command.program === "git" ? "password=" + token + "\n" : ""), err: "" };
      },
      open: () => assert.fail(),
    },
  });
  t.after(() => device.close());
  await read();
  assert.equal(tried.length, 0);
  await world.finish(entry.opened());
  assert.deepEqual(tried, ["gh", "git"]);
  assert.equal((await account())?.login, "alice");
  await change(null);
  await device.close();
  await begin();
  await world.finish((await entryOf()).opened());
  assert.equal(await account(), null);
  assert.equal(tried.length, 2);
  assert.equal(fake.requests.length, 1);
});

test("temporary verification failures retry at 15 then 30 seconds; a rejected token never retries", async t => {
  const { device, fake, me, world, entry, account } = await setup();
  t.after(() => device.close());
  const calls: number[] = [], waits = t.mock.method(Work.prototype, "after");
  fake.intercept = (_, __, reply) => { calls.push(world.now); return calls.length < 3 ? response(503) : reply; };
  const result = await world.finish(entry.change(token, me(), device.orbit.press()));
  assert.equal("problem" in result && result.problem, "failed");
  assert.deepEqual(waits.mock.calls.filter(call => String(call.arguments[1]).endsWith("github-reconnect")).map(call => call.arguments[0]), [15_000, 30_000]);
  assert.ok(calls[1]! - calls[0]! >= 15_000 && calls[2]! - calls[1]! >= 30_000);
  assert.equal((await account())?.login, "alice");
  fake.intercept = () => { calls.push(world.now); return response(401); };
  await world.finish(entry.change(token, me(), device.orbit.press()));
  await world.finish(entry.opened());
  assert.equal(calls.length, 4);
  assert.equal(await account(), null);
});

test("request diagnostics contain the step and level, not account names, paths, bodies or credentials", { tags: ["system.project-diagnostics"] }, async t => {
  const { device, me, change, read, fake, world } = await setup();
  t.after(() => device.close());
  const end = new AbortController(), seen: unknown[] = [];
  device.orbit.stay(me(), end.signal).on(diagnostic, value => seen.push(value));
  await change(token);
  fake.online = false;
  await read();
  fake.online = true;
  fake.intercept = () => response(401, { message: "private response" });
  await read();
  await world.run();
  end.abort();
  assert.deepEqual(seen, [{ step: "project.request", level: "warning" }, { step: "project.request", level: "error" }]);
});

test("a device without a keychain can use a pasted token only until closing", async t => {
  const { change, account, read, device, begin } = await setup({ ephemeral: true });
  t.after(() => device.close());
  await change(token);
  assert.equal((await account())?.login, "alice");
  assert.equal((await read()).items.length, 1);
  await device.close();
  for (const disk of [device.disk, device.local]) for (const name of disk.names()) assert.ok(!disk.peek(name)?.includes(token));
  await begin();
  assert.equal(await account(), null);
});

test("a connected GitHub account offers switch account beside disconnect and tells a rejected token apart", { tags: ["forge.settings"] }, async t => {
  const it = await setup(), { device, world, change, read, fake } = it;
  t.after(() => device.close());
  const shown = await linesOf(it);
  t.after(() => shown.stop());
  const now = () => {
    const [line, ...more] = shown.lines();
    assert.ok(line?.kind === "state" && !more.length);
    return line;
  };
  assert.deepEqual([now().tone, now().name], ["off", { zh: "还没有连接 GitHub", en: "Not connected to GitHub" }]);
  assert.deepEqual(pressesOf(now()).map(act => act.name), [{ zh: "连接 GitHub", en: "Connect GitHub" }]);
  const unconnected = now().says, firstAct = pressesOf(now())[0]!;
  assert.ok("opens" in firstAct && firstAct.opens.id === connectGitHub.id);
  await change(token);
  await world.run();
  assert.deepEqual([now().tone, now().name], ["good", { zh: "@alice · github.com", en: "@alice · github.com" }]);
  assert.deepEqual(now().says, { zh: "访问令牌 · 钥匙串", en: "Token · keychain" });
  assert.deepEqual(pressesOf(now()).map(act => act.name), [
    { zh: "更换账号", en: "Switch account" },
    { zh: "断开连接", en: "Disconnect" },
  ]);
  const [switchAct, disconnectAct] = pressesOf(now());
  assert.ok(switchAct && "opens" in switchAct && switchAct.opens.id === connectGitHub.id);
  assert.ok(disconnectAct && "by" in disconnectAct && disconnectAct.by.id === disconnectGitHub.id);
  fake.intercept = () => response(401);
  await read();
  await world.run();
  assert.deepEqual([now().tone, now().name], ["warn", { zh: "GitHub 令牌已失效", en: "GitHub token rejected" }]);
  assert.match(now().says!.en, /did not accept .*connect .*again/i);
  assert.notDeepEqual(now().says, unconnected, "who was connected isn't told what a connection is good for");
  assert.deepEqual(pressesOf(now()).map(act => act.name), [{ zh: "连接 GitHub", en: "Connect GitHub" }]);
});

async function signInDialog(t: TestContext, { device, world }: Awaited<ReturnType<typeof setup>>) {
  const dom = domHost(), pages = new Pages(device.orbit, dom.host);
  t.after(() => { pages.end(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  let closed = false;
  const close = pages.open(el, forgeModule, connectGitHub, { input: {}, close: () => { closed = true; close(); } });
  const flush = async () => {
    await world.run(world.now + 200);
    dom.flushFrames();
    assert.equal(dom.errors.length, 0);
  };
  await flush();
  const submit = async (value: string) => {
    const input = el.querySelector<HTMLInputElement>("input");
    assert.ok(input);
    input.value = value;
    input.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
    await flush();
    const connect = [...el.querySelectorAll("button")].find(button => button.textContent?.includes("Connect to github.com"));
    assert.ok(connect);
    assert.equal(connect.getAttribute("data-tone"), "main");
    assert.equal(connect.hasAttribute("data-blocked"), false);
    connect.click();
    await flush();
  };
  return { el, submit, flush, close, closed: () => closed };
}

test("the sign-in dialog closes after a retry reconnects the same login", { tags: ["forge.settings"] }, async t => {
  const it = await setup();
  t.after(() => it.device.close());
  await it.change(token);
  const dialog = await signInDialog(t, it);
  let attempts = 0;
  it.fake.intercept = (url, _, reply) => url.pathname === "/user" && ++attempts === 1 ? response(503) : reply;
  await dialog.submit(token);
  assert.equal(dialog.closed(), false);
  assert.match(dialog.el.textContent ?? "", /Orbit will retry/);
  await it.world.run();
  assert.equal(attempts, 2);
  assert.equal((await it.account())?.login, "alice");
  assert.equal(dialog.closed(), true, "a new connection closes the dialog even when the login did not change");
});

test("the sign-in sheet only names the connected account before switching, not during either confirmation", { tags: ["forge.settings"] }, async t => {
  const it = await setup({ team: true });
  const { device, change, account, raw } = it;
  t.after(() => device.close());
  const first = await change(token);
  assert.ok("ticket" in first);
  await change({ accept: first.ticket });
  assert.equal((await account())?.login, "alice");
  const { el, submit, flush, close } = await signInDialog(t, it);
  assert.ok(el.querySelector(".orbit-setting-sheet"));
  assert.match(el.textContent ?? "", /Connected @alice/);
  assert.ok(el.textContent?.includes("This token will go only to https://api.github.com."));
  for (let attempt = 0; attempt < 2; attempt++) {
    await submit("synthetic-second-entry");
    assert.equal(await account(), null);
    assert.equal(raw.size, 0);
    assert.ok(el.textContent?.includes("GitHub verified @bob on github.com."));
    assert.doesNotMatch(el.textContent ?? "", /Connected @alice/);
    const use = [...el.querySelectorAll("button")].find(button => button.textContent?.includes("Use another account"));
    const accept = [...el.querySelectorAll("button")].find(button => button.textContent?.includes("Connect as @bob"));
    assert.ok(use && accept);
    assert.equal(accept.getAttribute("data-tone"), "main");
    assert.equal([...el.querySelectorAll("button")].filter(button => button.getAttribute("data-tone") === "main").length, 1);
    use.click();
    await flush();
    assert.ok(el.querySelector("input"));
    assert.doesNotMatch(el.textContent ?? "", /@bob|Connected @alice/);
  }
  assert.equal(await account(), null);
  close();
});

async function seedAlerts(it: Awaited<ReturnType<typeof setup>>) {
  const { me, world, device } = it;
  const revision = me().get(connection, "connection:github")!.revision;
  const point = { repository: repo, number: 1 }, at = new Date(world.now).toISOString();
  const save = async (connection: number) => {
    for (const rows of [
      { requests: [{ ...point, title: "Review", author: "ada", at }] },
      { news: [{ ...point, title: "Merged", kind: "merged" as const, at }] },
      { pulls: [{ ...point, state: "open", decision: "", checks: "", head: "abc", looked: at }] },
    ]) {
      const expect = [requests, news, pulls].flatMap(of => [
        JSON.stringify([of.id, "", {}, ""]) as Revision, ...[...me().all(of)].map(row => row.$.revision),
      ]);
      await world.finish(me().call(rememberCheck, { connection, ...rows }, { press: device.orbit.press(), expect }));
    }
  };
  const stored = () => {
    assert.deepEqual(device.orbit.problems.filter(p => p.where.startsWith("forge")).map(p => [p.where, String(p.error)]), []);
    return [requests, news, pulls].map(of => [...me().all(of)].map(row => row.connection));
  };
  await save(revision);
  assert.deepEqual(stored(), [[revision], [revision], [revision]]);
  return { stored, save, revision };
}

test("switching accounts deletes all three alert caches and late checks cannot restore the old account", { tags: ["forge.alerts"] }, async t => {
  const it = await setup();
  t.after(() => it.device.close());
  await it.change(token);
  const { stored, save, revision } = await seedAlerts(it);
  await it.change("synthetic-second-entry");
  assert.equal((await it.account())?.login, "bob");
  assert.deepEqual(stored(), [[], [], []]);
  const current = it.me().get(connection, "connection:github")!.revision;
  await save(current);
  await save(revision);
  assert.deepEqual(stored(), [[current], [current], [current]]);
});

test("restart finishes deleting alert caches after a disconnect interrupted before cleanup", { tags: ["forge.alerts"] }, async t => {
  const it = await setup();
  await it.change(token);
  const { stored } = await seedAlerts(it);
  const { device, world, me } = it;
  await world.finish(me().call(disconnectGitHub, {}, { press: device.orbit.press() }).then(() => device.cut("killed")));
  await it.begin();
  t.after(() => device.close());
  assert.equal(await it.account(), null);
  assert.deepEqual(stored(), [[], [], []]);
});

test("the connect dialog names a custom GitHub host in its primary action and hides the computer sign-in there", { tags: ["forge.settings"] }, async t => {
  const processes = {
    run: async () => ({ code: 0, out: new TextEncoder().encode(""), err: "" }),
    open: () => assert.fail(),
  };
  const { device, world, set } = await setup({ processes });
  t.after(() => device.close());
  const dom = domHost(), pages = new Pages(device.orbit, dom.host);
  t.after(() => { pages.end(); dom.dispose(); });
  const show = async () => {
    const el = dom.win.document.createElement("div");
    const close = pages.open(el, forgeModule, connectGitHub, { input: {} });
    await world.run();
    dom.flushFrames();
    assert.equal(dom.errors.length, 0);
    return { el, close };
  };
  const standard = await show();
  const quiet = [...standard.el.querySelectorAll<HTMLElement>(".orbit-setting-sheet > button")].filter(button => button.textContent?.includes("Use a sign-in on this computer"));
  assert.equal(quiet.length, 1, "the quieter ways stand directly in the sheet, so the shared rule keeps them at the left");
  standard.close();
  await set({ "forge.api-address": custom });
  const enterprise = await show();
  const text = enterprise.el.textContent ?? "";
  assert.ok(text.includes("This token will go only to https://source.example/api/v3."));
  assert.ok(text.includes("Stored in this device’s Obsidian keychain. Other plugins in this vault can read it."));
  assert.ok(!text.includes("Use a sign-in on this computer"));
  const primaries = [...enterprise.el.querySelectorAll("button")].filter(button => button.getAttribute("data-tone") === "main");
  assert.equal(primaries.length, 1);
  assert.ok(primaries[0]!.textContent?.includes("Connect to source.example"));
  enterprise.close();
});

test("the open sign-in dialog ignores refreshes but drops its account notice after disconnect", { tags: ["forge.settings"] }, async t => {
  const it = await setup();
  t.after(() => it.device.close());
  await it.change(token);
  const { el, closed, close, flush } = await signInDialog(t, it);
  await it.read();
  await flush();
  assert.equal(closed(), false);
  assert.ok(el.querySelector(".orbit-setting-sheet"));
  assert.ok(el.querySelector("input"));
  assert.match(el.textContent ?? "", /Connected @alice/);
  await it.change(null);
  await flush();
  assert.equal(closed(), false);
  assert.doesNotMatch(el.textContent ?? "", /Connected @alice/);
  close();
});
