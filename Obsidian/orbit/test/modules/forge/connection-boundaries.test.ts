import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { connectGitHub, forgeModule, gitHubEntry, readGitHub, type Entry } from "../../../src/contracts/forge.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { clearCopies, getAccount, hostAddress, signInWith } from "../../../src/contracts/forge-act.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, processes, secrets, type Net, type Processes, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit, updateSettings } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, repo, response } from "./fake-github.ts";

const keys = { alice: "synthetic-first-entry", bob: "synthetic-second-entry" };
const other = "https://enterprise.test/api/v3";
const modules = [
  ...taskModules,
  { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
];

async function setup(t: TestContext, { team = false, from }: { team?: boolean; from?: Device } = {}) {
  const world = from?.world ?? new World(), device = new Device(world, modules, "alice"), fake = new FakeGitHub();
  if (from) device.disk = from.disk.after("killed", device.fuse);
  const names: string[] = [], calls: string[] = [], kept = new Map<string, string>();
  const vault: Secrets = {
    get: async name => kept.get(name),
    set: async (name, value) => { if (value === null) kept.delete(name); else kept.set(name, value); },
  };
  const web = fake.controller.service;
  const network: Net = {
    get online() { return web.online; }, streams: web.streams,
    open(request, signal) { names.push(new URL(request.url).origin); return web.open(request, signal); },
    fetch(request, signal) { names.push(new URL(request.url).origin); return web.fetch(request, signal); },
  };
  const programs: Processes = {
    open: () => assert.fail("Sign-in is not an interactive program"),
    run: async command => {
      calls.push(command.program);
      return { code: 0, out: new TextEncoder().encode(keys.alice + "\n"), err: "" };
    },
  };
  const answer = () => {
    const login = fake.requests.at(-1)?.user;
    return response(200, { login, id: login === "alice" ? 101 : 202 });
  };
  fake.intercept = (url, _, result) => url.pathname === "/user" ? answer() : result;
  const me = () => device.orbit.me;
  async function open(person: string) {
    device.orbit = await world.finish(Orbit.open(device.host(), modules, {
      person, workspace: team ? { kind: "team", name: "Tools" } : { kind: "solo", name: "" },
      environment: { device: from ? "phone" : "computer" },
      services: [offer(net, network), offer(secrets, vault), ...(from ? [] : [offer(processes, programs)])],
    }));
    await world.finish(device.orbit.caughtUp());
    let load: (() => Promise<Entry>) | undefined;
    const stop = me().items(gitHubEntry, entries => { load = entries[0]?.load; });
    await world.run();
    stop();
    return world.finish(load!());
  }
  let entry = await open("alice");
  t.after(() => device.close());
  if (!from) await world.finish(me().call(createProject, { name: "Tools", repositories: [repo] }));
  const change = (name: keyof typeof keys | null) => entry.change(name && keys[name], me(), device.orbit.press());
  const connect = async (name: keyof typeof keys = "alice") => {
    const result = await world.finish(change(name));
    assert.equal("login" in result ? result.login : result.problem, name);
  };
  const account = async () => (await world.finish(me().call(getAccount, {}))).out.account;
  const read = (mode: "copy" | "refresh") => me().call(readGitHub, { repository: repo, mode }).then(result => result.out);
  const set = (id: string, value: string) => world.finish(me().call(updateSettings, { for: "device", set: { [id]: value } }, { press: device.orbit.press() }));
  return {
    fake, device, calls, names, kept, world, change, connect, read, account, answer, set,
    opened: () => world.finish(entry.opened()),
    async restart(person = "alice") { await device.close(); entry = await open(person); },
    move: () => set(hostAddress.id, other),
    clear: () => world.finish(me().call(clearCopies, {})),
  };
}

test("sign-in waits for the member and a declined account does not prevent choosing another", async t => {
  const here = await setup(t, { team: true });
  assert.ok(await here.account() === null);
  await here.restart();
  assert.ok(await here.account() === null);
  assert.equal(here.calls.length, 0);
  assert.equal(here.names.length, 0);
  const offered = await here.world.finish(here.change("bob"));
  assert.ok("ticket" in offered && offered.name === "bob");
  const { orbit } = here.device, dom = domHost();
  t.after(() => dom.dispose());
  async function show() {
    const el = dom.win.document.createElement("div"), end = new AbortController();
    const close = () => end.abort();
    await here.world.finish(orbit.show(connectGitHub, {
      el, host: dom.host, signal: end.signal, input: {}, title() {}, close, pressed: () => orbit.press(),
    }));
    dom.flushFrames();
    assert.equal(dom.errors.length, 0);
    return { el, close };
  }
  const initial = await show();
  assert.match(initial.el.textContent ?? "", /@bob/);
  initial.close();
  assert.ok(await here.account() === null);
  const again = await show();
  const choices = [...again.el.querySelectorAll("button")].map(button => button.textContent?.trim());
  assert.ok(again.el.querySelector("input") || choices.some(text => text && !text.includes("@bob")),
    "After dismissing Bob, the available choices are: " + choices.join(", "));
  again.close();
});

test("disconnect stays disconnected on the next open even when a desktop source could sign in", async t => {
  const here = await setup(t);
  await here.connect();
  assert.equal((await here.account())?.id, 101);
  await here.world.finish(here.change(null));
  assert.ok(![...here.kept.values()].some(value => value.includes(keys.alice)));
  const count = here.names.length;
  await here.restart();
  await here.opened();
  await here.world.finish(here.read("refresh"));
  assert.ok(await here.account() === null);
  assert.equal(here.calls.length, 0);
  assert.equal(here.names.length, count);
});

test("changing the API address while GitHub verifies the name does not adopt the old answer", async t => {
  const here = await setup(t), pause = Promise.withResolvers<void>();
  here.fake.intercept = async (url, _, result) => {
    if (url.pathname !== "/user") return result;
    await pause.promise;
    return here.answer();
  };
  const changing = here.change("alice");
  try {
    await here.world.run(here.world.now + 100);
    assert.equal(here.fake.requests.at(-1)?.path, "/user");
    await here.move();
  } finally { pause.resolve(); }
  await here.world.finish(changing);
  await here.restart();
  await here.world.finish(here.read("refresh"));
  assert.ok(await here.account() === null);
  assert.equal(here.calls.length, 0);
  assert.ok(here.names.every(name => name === "https://api.github.com"));
});

test("a changed host ends the session and its copy without offering the key or desktop sign-in to that host", async t => {
  const here = await setup(t);
  await here.connect();
  assert.equal((await here.world.finish(here.read("refresh"))).items.length, 1);
  await here.move();
  assert.ok(await here.account() === null);
  await here.restart();
  assert.equal((await here.world.finish(here.read("copy"))).items.length, 0);
  await here.world.finish(here.read("refresh"));
  assert.equal(here.calls.length, 0);
  assert.ok(here.names.every(name => name === "https://api.github.com"));
});

test("two members using one computer keep the right name, permanent number and local copy on return", async t => {
  const here = await setup(t, { team: true });
  await here.connect();
  const alice = await here.account();
  assert.equal(alice?.id, 101);
  here.fake.items[0]!.title = "Alice's issue";
  await here.world.finish(here.read("refresh"));
  await here.restart("bob");
  assert.ok(await here.account() === null);
  assert.equal((await here.world.finish(here.read("copy"))).items.length, 0);
  await here.connect("bob");
  here.fake.items[0]!.title = "Bob's issue";
  assert.equal((await here.world.finish(here.read("refresh"))).items[0]?.title, "Bob's issue");
  assert.equal((await here.account())?.id, 202);
  await here.restart("alice");
  assert.deepEqual(await here.account(), alice);
  assert.equal((await here.world.finish(here.read("copy"))).items[0]?.title, "Alice's issue");
});

test("clearing copies during refresh cannot restore them from the old response on restart", async t => {
  const here = await setup(t), pause = Promise.withResolvers<void>();
  await here.connect();
  const before = await here.account();
  assert.equal((await here.world.finish(here.read("refresh"))).items.length, 1);
  here.fake.items[0]!.title = "An older request";
  here.fake.intercept = async (_, __, result) => { await pause.promise; return result; };
  const count = here.names.length;
  const refresh = here.read("refresh");
  try {
    await here.world.run(here.world.now + 100);
    assert.equal(here.names.length, count + 1);
    await here.clear();
  } finally { pause.resolve(); }
  await here.world.finish(refresh);
  assert.equal((await here.world.finish(here.read("copy"))).items.length, 0);
  await here.restart();
  assert.deepEqual(await here.account(), before);
  assert.equal((await here.world.finish(here.read("copy"))).items.length, 0);
});

test("a phone receiving the same vault takes neither the desktop sign-in nor its private copies", async t => {
  const desktop = await setup(t);
  await desktop.connect();
  desktop.fake.items[0]!.title = "Desktop private title";
  assert.equal((await desktop.world.finish(desktop.read("refresh"))).items[0]?.title, "Desktop private title");
  const phone = await setup(t, { from: desktop.device });
  await phone.restart();
  assert.ok(await phone.account() === null);
  assert.equal((await phone.world.finish(phone.read("copy"))).items.length, 0);
  assert.equal(phone.names.length, 0);
  for (const name of phone.device.disk.names()) {
    const text = phone.device.disk.peek(name) ?? "";
    assert.ok(!text.includes(keys.alice) && !text.includes("Desktop private title"));
  }
  assert.equal((await desktop.account())?.id, 101);
});

test("a refusal does not repeat after a minute, a restart or a refresh, or echo the key into storage", async t => {
  const here = await setup(t);
  await here.set(signInWith.id, "token");
  here.fake.intercept = () => response(401, { message: "Rejected: " + keys.alice });
  const answer = await here.world.finish(here.change("alice"));
  assert.ok("problem" in answer);
  assert.ok(!JSON.stringify(answer).includes(keys.alice));
  await here.world.run(here.world.now + 60_000);
  await here.restart();
  await here.world.finish(here.read("refresh"));
  assert.ok(await here.account() === null);
  assert.equal(here.names.length, 1);
  assert.ok(![...here.kept.values()].some(value => value.includes(keys.alice)));
  for (const disk of [here.device.disk, here.device.local]) {
    for (const path of disk.names()) assert.ok(!disk.peek(path)?.includes(keys.alice));
  }
});
