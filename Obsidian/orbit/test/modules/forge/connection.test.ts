import { test } from "node:test";
import assert from "node:assert/strict";
import { Work } from "../../../src/kernel/work.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { diagnostic } from "../../../src/contracts/system.ts";
import { clearCopies, getAccount } from "../../../src/contracts/forge-act.ts";
import { connectGitHub, readGitHub } from "../../../src/contracts/forge.ts";
import { domHost } from "../../ui/dom-host.ts";
import { repo, response } from "./fake-github.ts";
import { start } from "./fixture.ts";

const token = "synthetic-first-entry", custom = "https://source.example/api/v3";
const setup = async (options: Parameters<typeof start>[0] = {}) => {
  const it = await start(options), { device, world, me } = it;
  const set = (set: Record<string, string>) => world.finish(me().call(updateSettings, { for: "device", set }, { press: device.orbit.press() }));
  const account = async () => (await world.finish(me().call(getAccount, {}))).out.account;
  const change = (value: Parameters<typeof it.entry.change>[0], base?: string) =>
    world.finish(it.entry.change(value, me(), device.orbit.press(), base));
  return { ...it, set, account, change };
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
  t.after(() => dom.dispose());
  const show = async () => {
    const el = dom.win.document.createElement("div"), end = new AbortController();
    await world.finish(device.orbit.show(connectGitHub, {
      el, host: dom.host, signal: end.signal, input: {}, title() {}, close: () => end.abort(), pressed: () => device.orbit.press(),
    }));
    dom.flushFrames();
    assert.equal(dom.errors.length, 0);
    return { el, close: () => end.abort() };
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
