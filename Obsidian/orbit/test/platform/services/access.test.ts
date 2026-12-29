import assert from "node:assert/strict";
import { test } from "node:test";
import { agentModule } from "../../../src/contracts/agent.ts";
import { connectProgram, disconnectProgram, listPrograms, probes, programs as programCollection, scanPrograms, type ProgramKind } from "../../../src/contracts/crew.ts";
import { deviceAccess, net, processes, web, type Net, type Processes, type Web } from "../../../src/contracts/services.ts";
import { contract, flag, implement, offer, one, operation, Orbit, Refusal, setting, shape, text, updateSettings, writes, type Module, type ServiceCall } from "../../../src/kernel/index.ts";
import { createFakeProcesses } from "../../kit/services/processes.ts";
import { beginStart, config, finishStart } from "../../../src/contracts/config.ts";
import { send as telemetrySend, telemetryModule } from "../../../src/contracts/telemetry.ts";
import { begun, finished } from "../../../src/modules/config/start.ts";
import { Device, World } from "../../kit/world/world.ts";
import { modules } from "../../../src/modules/index.ts";
import { piOwner } from "../../../src/modules/agent/pi-profile.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { createSecrets } from "../../../src/platform/services/secrets.ts";

const signal = new AbortController().signal;
const call = (module: string, operation?: string, life = signal): ServiceCall => {
  const who = { module, signal: life, by: { person: "me" } };
  let taken = false;
  return operation ? { ...who, pressed: true, operation, takePress() {
    if (taken) return false;
    taken = true;
    return true;
  } } : who;
};
const denied = (error: unknown) => error instanceof Refusal && ["off", "person-only"].includes(error.code) && !!error.says.en && !!error.says.zh;
const request = { url: "https://example.org/", why: "probe", most: 4096 };
const page = { ...request, kind: "head" as const };
const answer = { status: 200, body: new Uint8Array(), headers: {} };

function device(usage?: ConstructorParameters<typeof DeviceAccess>[0]) {
  const sent: AbortSignal[] = [];
  const send = (stop: AbortSignal) => { sent.push(stop); return answer; };
  const network: Net = {
    online: true, streams: true,
    async fetch(_, stop) { return send(stop); },
    async open(_, stop) { return { ...send(stop), out: (async function* () { yield answer.body; })() }; },
  };
  const previews: Web = { online: true, needsPress: false, async fetch(_, stop) { return { ...send(stop), route: [] }; } };
  const programs: Processes = {
    async run(_, stop) { send(stop); return { code: 0, out: answer.body, err: "" }; },
    open() { throw new Error("unpermitted program started"); },
  };
  const access = new DeviceAccess(usage);
  return { sent, access, network: access.net(network), programs: access.processes(programs),
    preview: access.web(previews), phone: access.web({ ...previews, needsPress: true }) };
}

test("every packaged module declaring network, link or program access has an activation rule", { tags: ["host.offline-default"] }, () => {
  for (const { of } of modules) {
    const declared = [...of.uses ?? [], ...Object.values(of.operations ?? {}).flatMap(op => op.uses ?? [])];
    for (const token of [net, web, processes]) {
      if (declared.includes(token)) assert.ok(Object.hasOwn(deviceAccess[of.id as keyof typeof deviceAccess] ?? {}, token.id), of.id + "." + token.id);
    }
  }
});

test("installing or naming a service sends and starts nothing; no module borrows another's approval", { tags: ["host.offline-default"] }, async () => {
  const { sent, network, programs, preview } = device();
  for (const id of ["model", "auth", "forge", "export", "card", "cite", "system", "telemetry", "unknown"]) {
    await assert.rejects(network.for(call(id)).fetch(request, signal), denied);
    await assert.rejects(network.for(call(id)).open(request, signal), denied);
  }
  await assert.rejects(preview.for(call("card")).fetch(page, signal), denied);
  await assert.rejects(preview.for(call("unknown", "unknown.load")).fetch(page, signal), denied);
  await assert.rejects(programs.for(call("agent")).run({ program: "tool", args: [] }, signal), denied);
  assert.throws(() => programs.for(call("agent")).open({ program: "tool", args: [] }, signal), denied);
  await assert.rejects(programs.for(call("forge")).run({ program: "gh", args: ["auth", "token", "--hostname", "github.com"], env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, signal), denied);
  assert.throws(() => programs.for(call("forge")).open({ program: "gh", args: ["auth", "token", "--hostname", "github.com"], env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, signal), denied);
  assert.equal(sent.length, 0);
});

test("a press can load one link or save one file, never both, and the phone never spends a device preference", { tags: ["host.safe-fetch"] }, async () => {
  const { sent, access, phone } = device();
  const who = call("card", "card.load");
  const save = access.saveAs({ async save(name) { return name; } });
  await assert.rejects(save.for(call("export")).save("no.pdf", answer.body), denied);
  await phone.for(who).fetch(page, signal);
  await assert.rejects(phone.for(who).fetch(page, signal), denied);
  await assert.rejects(save.for(who).save("extra.pdf", answer.body), denied);
  const file = save.for(call("export", "export.note"));
  assert.equal(await file.save("a.pdf", answer.body), "a.pdf");
  await assert.rejects(file.save("b.pdf", answer.body), denied);
  access.preference("card.fetch-online", true);
  for (const host of ["public.example", "api.github.com", "publish.x.com", "cdn.syndication.twimg.com"]) {
    await assert.rejects(phone.for(call("card")).fetch({ ...page, url: "https://" + host }, signal), denied);
  }
  assert.equal(sent.length, 1);
});

test("turning link previews off stops a live request and a held handle cannot bypass the choice", { tags: ["host.offline-default", "host.safe-fetch"] }, async () => {
  const { sent, access, preview } = device();
  const world = new World(18), mac = new Device(world, []);
  const name = { en: "Automatic previews", zh: "自动预览" };
  const auto = setting({ id: "card.fetch-online", agent: "asks", feature: "card.offline", name, what: name, type: flag(), normal: true, for: "device", level: "main" });
  const of = contract({ id: "card", name, settings: [auto] });
  const part: Module = { of, load: async () => ({ default: implement(of, () => ({})) }) };
  const orbit = await world.finish(Orbit.open(mac.host(), [part], { person: "me", workspace: { kind: "solo", name: "" } }));
  access.attach(orbit);
  const choose = (on: boolean) => world.finish(orbit.me.call(updateSettings, { for: "device", set: { [auto.id]: on } }, { press: orbit.press() }));
  const card = preview.for(call("card"));
  assert.ok(card.needsPress);
  await choose(true);
  assert.equal(card.needsPress, false);
  await card.fetch(page, signal);
  await assert.rejects(preview.for(call("cite")).fetch(page, signal), denied);
  await choose(false);
  assert.ok(sent[0]?.aborted);
  await assert.rejects(card.fetch(page, signal), denied);
  assert.equal(sent.length, 1);
  await choose(true);
  await card.fetch(page, signal);
  access.dispose();
  assert.ok(sent[1]?.aborted);
  await choose(false);
  await choose(true);
  await assert.rejects(card.fetch(page, signal), denied);
  await world.finish(orbit.close());
});

test("forgetting a stored key and ending a call each stop their own connection", { tags: ["host.offline-default", "config.no-secrets"] }, async () => {
  const { access, sent, network } = device();
  const vault = new Map<string, string>();
  const store = createSecrets({ getSecret: id => vault.get(id) ?? null, setSecret: (id, data) => { vault.set(id, data); } });
  const keys = access.secrets(store).for(call("auth"));
  const name = "auth/account:one", life = new AbortController();
  await keys.set(name, "test");
  assert.equal(await keys.get(name), "test");
  const auth = network.for(call("auth"));
  await auth.fetch(request, signal);
  await network.for(call("model", undefined, life.signal)).open(request, signal);
  await assert.rejects(network.for(call("forge")).open(request, signal), denied);
  life.abort();
  assert.ok(sent[1]?.aborted);
  assert.equal(sent[0]?.aborted, false);
  await keys.set(name, null);
  assert.ok(sent[0]?.aborted);
  await assert.rejects(auth.fetch(request, signal), denied);
  assert.equal(sent.length, 2);
});

test("usage has one receiver and method, and loses its one route the moment reporting is off", { tags: ["host.offline-default"] }, async () => {
  const usage = { module: "telemetry", setting: "telemetry.send", url: "https://receiver.example/v1/days" };
  const { access, network, sent } = device(usage), sender = network.for(call("telemetry"));
  const report = { ...request, why: usage.setting, url: usage.url, method: "POST" };
  await assert.rejects(sender.open(report, signal), denied);
  access.preference(usage.setting, true);
  for (const bad of [{ why: "other" }, { url: report.url + "/more" }, { method: "GET" }]) {
    await assert.rejects(sender.open({ ...report, ...bad }, signal), denied);
  }
  await assert.rejects(sender.fetch(report, signal), denied);
  await assert.rejects(network.for(call("export")).open(report, signal), denied);
  await sender.open(report, signal);
  access.preference(usage.setting, false);
  assert.ok(sent[0]?.aborted);
  await assert.rejects(sender.open(report, signal), denied);
  assert.equal(sent.length, 1);
});

test("usage network access ignores inherited team defaults and requires personal or device opt-in after disclosure", { tags: ["host.offline-default", "telemetry.send"] }, async () => {
  const usage = { module: "telemetry", setting: telemetrySend.id, url: "https://receiver.example/v1/days" };
  const { access, network, sent } = device(usage), sender = network.for(call("telemetry"));
  const report = { ...request, why: usage.setting, url: usage.url, method: "POST" };
  const world = new World(18), mac = new Device(world, []);
  const cfgPart: Module = { of: config, load: async () => ({ default: implement(config, () => ({ operations: { beginStart: begun, finishStart: finished, open: () => {}, revertAppearance: () => {}, saveAppearanceState: () => {}, shareObsidian: () => ({ path: "", removed: [] }) }, gives: { "config.setting-rows": { explain() { throw new Error("Unexpected setting explanation"); }, draw() { throw new Error("Unexpected settings view"); } }, "config.revert-appearance": () => {}, "config.shared": () => {} } })) }) };
  const telPart: Module = { of: telemetryModule, load: async () => ({ default: implement(telemetryModule, () => ({ alarms: () => {}, operations: { save: () => {}, listMessages: () => [] }, gives: { "telemetry.sent": () => {}, "telemetry.messages": () => {} } })) }) };
  const orbit = await world.finish(Orbit.open(mac.host(), [cfgPart, telPart], { person: "alice", workspace: { kind: "team", name: "Team" } }));
  access.attach(orbit);
  await world.finish(orbit.me.call(beginStart, { settings: [telemetrySend.id] }));
  await world.finish(orbit.me.call(finishStart, { settings: [telemetrySend.id] }));
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [telemetrySend.id]: true } }));
  await assert.rejects(sender.open(report, signal), denied);
  assert.equal(sent.length, 0);
  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [telemetrySend.id]: true } }));
  await sender.open(report, signal);
  assert.equal(sent.length, 1);
  await world.finish(orbit.me.call(updateSettings, { for: "team", lock: true, set: { [telemetrySend.id]: false } }));
  assert.ok(sent[0]?.aborted);
  await assert.rejects(sender.open(report, signal), denied);
  access.dispose();
  await world.finish(orbit.close());
});

test("the chosen program check can probe versions and scoped Pi checks but not unscoped models or an agent", { tags: ["host.offline-default", "agent.programs"] }, async () => {
  const { sent, programs } = device();
  const scan = programs.for(call("agent", "agent.scan-programs"));
  const folder = "~/.orbit-pi-12345678901234567890";
  await scan.run({ program: "program", args: ["--version"] }, signal);
  await scan.run({ program: "program", args: ["--agent-dir", folder, ...probes.models] }, signal);
  await scan.run({ program: "program", args: ["--agent-dir", folder, "auth", "check", "--provider", "openai-codex", "--json", "--no-refresh"] }, signal);
  await assert.rejects(scan.run({ program: "program", args: probes.models }, signal), denied);
  await assert.rejects(scan.run({ program: "program", args: ["work"] }, signal), denied);
  await assert.rejects(scan.run({ program: "program", args: ["--list-models"] }, signal), denied);
  assert.throws(() => scan.open({ program: "program", args: [] }, signal), denied);
  await assert.rejects(programs.for(call("other", "agent.scan-programs")).run({ program: "program", args: ["--version"] }, signal), denied);
  assert.equal(sent.length, 3);
});

test("another member on a shared device does not inherit a connected Pi DeviceAccess grant", { tags: ["host.offline-default", "agent.programs"] }, async t => {
  const world = new World(21);
  const agent = modules.find(({ of }) => of === agentModule)!;
  const here = new Device(world, [agent], "ada");
  const life = new AbortController();
  const access = new DeviceAccess();
  const fake = createFakeProcesses({
    signal: life.signal,
    async run({ args }) {
      if (args.includes("--version")) return { program: "/opt/bin/pi", code: 0, out: new TextEncoder().encode("1.12.0\n"), err: "" };
      if (args.includes("--list-models")) return { program: "/opt/bin/pi", code: 0, out: new TextEncoder().encode("provider model context max-out thinking images\nlocal m 32K 8K no no\n"), err: "" };
      return { program: "/opt/bin/pi", code: 0, out: new Uint8Array(), err: "" };
    },
    open() {
      return { ended: Promise.resolve(0), out: (async function* () {})(), async write() {}, async closeInput() {} };
    },
  });
  t.after(async () => { access.dispose(); life.abort(); await fake.dispose(); });
  const baseHost = here.host.bind(here), baseSetup = here.setup.bind(here);
  const startAs = async (person: string) => {
    here.host = () => ({ ...baseHost(), profile: { prefix: "" } });
    here.setup = () => ({ ...baseSetup(), person, services: [offer(processes, access.processes(fake.service))] });
    here.orbit = await world.finish(Orbit.open(here.host(), [agent], here.setup()));
    await world.finish(here.orbit.caughtUp());
    access.attach(here.orbit);
    await world.run();
    await new Promise(setImmediate);
  };
  await startAs("ada");
  const scanned = (await world.finish(here.orbit.me.call(scanPrograms, { kinds: ["pi"] }, { press: here.orbit.press() }))).out.programs;
  const piRow = scanned.find(p => p.kind === "pi")!;
  await world.finish(here.orbit.me.call(connectProgram, { kind: "pi", notice: piRow.notice.id }, { press: here.orbit.press() }));
  await world.run();
  await here.close();
  await startAs("bob");
  const bobProc = access.processes(fake.service).for({
    by: { person: "bob" }, module: "agent", signal: life.signal, via: "window",
  });
  await assert.rejects(async () => {
    const h = bobProc.open({ program: "/opt/bin/pi", args: ["--agent-dir", "~/.orbit-pi-12345678901234567890", "--mode", "rpc"] }, life.signal);
    await h.ended;
  }, error => error instanceof Refusal && error.code === "off");
  await here.close();
});

test("two members on a shared device connect and disconnect Claude, Codex and AGY independently", { tags: ["host.offline-default", "agent.programs"] }, async t => {
  const world = new World(22);
  const agent = modules.find(({ of }) => of === agentModule)!;
  const here = new Device(world, [agent], "ada");
  const life = new AbortController();
  const access = new DeviceAccess();
  const versions: Record<string, string> = {
    claude: "1.0.0 (Claude Code)\n",
    codex: "codex-cli 0.180.0\n",
    agy: "1.6.5\n",
  };
  const fake = createFakeProcesses({
    signal: life.signal,
    async run({ program, args }) {
      if (args.includes("--version") && Object.hasOwn(versions, program)) {
        return { program: "/opt/bin/" + program, code: 0, out: new TextEncoder().encode(versions[program]!), err: "" };
      }
      return { program, code: 1, out: new Uint8Array(), err: "" };
    },
    open() {
      return { ended: Promise.resolve(0), out: (async function* () {})(), async write() {}, async closeInput() {} };
    },
  });
  t.after(async () => { access.dispose(); life.abort(); await fake.dispose(); });
  const baseHost = here.host.bind(here), baseSetup = here.setup.bind(here);
  const startAs = async (person: string) => {
    here.host = () => ({ ...baseHost(), profile: { prefix: "" } });
    here.setup = () => ({ ...baseSetup(), person, services: [offer(processes, access.processes(fake.service))] });
    here.orbit = await world.finish(Orbit.open(here.host(), [agent], here.setup()));
    await world.finish(here.orbit.caughtUp());
    access.attach(here.orbit);
    await world.run();
    await new Promise(setImmediate);
  };
  const kinds: readonly ProgramKind[] = ["claude", "codex", "agy"];
  const listed = async () => {
    const out = (await world.finish(here.orbit.me.call(listPrograms, {}))).out.programs;
    return new Map(out.map(p => [p.kind, p] as const));
  };
  const settle = async () => { await world.run(); await new Promise(setImmediate); };
  const openAs = async (person: string, kind: ProgramKind) => access.processes(fake.service).for({
    by: { person }, module: "agent", signal: life.signal, via: "window",
  }).open({ program: "/opt/bin/" + kind, args: [] }, life.signal).ended;
  const off = (error: unknown) => error instanceof Refusal && error.code === "off";

  await startAs("ada");
  const adaScanned = (await world.finish(here.orbit.me.call(scanPrograms, { kinds }, { press: here.orbit.press() }))).out.programs;
  for (const kind of kinds) {
    const row = adaScanned.find(p => p.kind === kind)!;
    await world.finish(here.orbit.me.call(connectProgram, { kind, notice: row.notice.id }, { press: here.orbit.press() }));
  }
  await settle();
  for (const kind of kinds) {
    assert.equal((await listed()).get(kind)?.connected, true);
    assert.equal(await openAs("ada", kind), 0);
  }
  await here.close();

  await startAs("bob");
  for (const kind of kinds) {
    const row = (await listed()).get(kind)!;
    assert.equal(row.status, "unchecked");
    assert.equal(row.connected, false);
    await assert.rejects(() => openAs("bob", kind), off);
  }
  const bobScanned = (await world.finish(here.orbit.me.call(scanPrograms, { kinds }, { press: here.orbit.press() }))).out.programs;
  for (const kind of kinds) {
    const row = bobScanned.find(p => p.kind === kind)!;
    await world.finish(here.orbit.me.call(connectProgram, { kind, notice: row.notice.id }, { press: here.orbit.press() }));
  }
  await settle();
  for (const kind of kinds) {
    assert.equal((await listed()).get(kind)?.connected, true);
    assert.equal(await openAs("bob", kind), 0);
  }
  await world.finish(here.orbit.me.call(disconnectProgram, { kind: "claude" }));
  await settle();
  assert.equal((await listed()).get("claude")?.connected, false);
  await assert.rejects(() => openAs("bob", "claude"), off);
  assert.equal(await openAs("bob", "codex"), 0);
  assert.equal(await openAs("bob", "agy"), 0);
  await here.close();

  await startAs("ada");
  for (const kind of kinds) {
    assert.equal((await listed()).get(kind)?.connected, true);
    assert.equal(await openAs("ada", kind), 0);
  }
  for (const kind of kinds) {
    await world.finish(here.orbit.me.call(disconnectProgram, { kind }));
  }
  await settle();
  for (const kind of kinds) {
    assert.equal((await listed()).get(kind)?.connected, false);
    await assert.rejects(() => openAs("ada", kind), off);
  }
  await here.close();

  await startAs("bob");
  assert.equal((await listed()).get("claude")?.connected, false);
  assert.equal((await listed()).get("codex")?.connected, true);
  assert.equal((await listed()).get("agy")?.connected, true);
  await assert.rejects(() => openAs("bob", "claude"), off);
  assert.equal(await openAs("bob", "codex"), 0);
  assert.equal(await openAs("bob", "agy"), 0);
  const bobClaude = (await listed()).get("claude")!;
  await world.finish(here.orbit.me.call(connectProgram, { kind: "claude", notice: bobClaude.notice.id }, { press: here.orbit.press() }));
  await settle();
  assert.equal(await openAs("bob", "claude"), 0);
  await here.close();

  await startAs("ada");
  for (const kind of kinds) {
    assert.equal((await listed()).get(kind)?.connected, false);
    await assert.rejects(() => openAs("ada", kind), off);
  }
  await here.close();
});

test("claiming a team identity keeps solo program grants while excluding another member, and legacy rows stay scoped", { tags: ["host.offline-default", "agent.programs"] }, async t => {
  const world = new World(23);
  const agent = modules.find(({ of }) => of === agentModule)!;
  const here = new Device(world, [agent], "me");
  const life = new AbortController();
  const access = new DeviceAccess();
  const fake = createFakeProcesses({
    signal: life.signal,
    async run({ program, args }) {
      if (program === "claude" && args.includes("--version")) return { program: "/opt/bin/claude", code: 0, out: new TextEncoder().encode("1.0.0 (Claude Code)\n"), err: "" };
      if (program === "pi" && args.includes("--version")) return { program: "/opt/bin/pi", code: 0, out: new TextEncoder().encode("1.12.0\n"), err: "" };
      if (args.includes("--list-models")) return { program: "/opt/bin/pi", code: 0, out: new TextEncoder().encode("provider model context max-out thinking images\nlocal m 32K 8K no no\n"), err: "" };
      return { program, code: 1, out: new Uint8Array(), err: "" };
    },
    open() {
      return { ended: Promise.resolve(0), out: (async function* () {})(), async write() {}, async closeInput() {} };
    },
  });
  t.after(async () => { access.dispose(); life.abort(); await fake.dispose(); });
  const baseHost = here.host.bind(here), baseSetup = here.setup.bind(here);
  const start = async (person: string, workspace: { readonly kind: "solo" | "team"; readonly name: string }, shared = false) => {
    here.host = () => shared ? { ...baseHost(), profile: { prefix: "" } } : { ...baseHost() };
    here.setup = () => ({ ...baseSetup(), person, workspace, services: [offer(processes, access.processes(fake.service))] });
    here.orbit = await world.finish(Orbit.open(here.host(), [agent], here.setup()));
    await world.finish(here.orbit.caughtUp());
    access.attach(here.orbit);
    await world.run();
    await new Promise(setImmediate);
  };
  const listed = async () => new Map((await world.finish(here.orbit.me.call(listPrograms, {}))).out.programs.map(p => [p.kind, p] as const));
  const openAs = async (person: string, program: string) => access.processes(fake.service).for({
    by: { person }, module: "agent", signal: life.signal, via: "window",
  }).open({ program, args: [] }, life.signal).ended;
  const off = (error: unknown) => error instanceof Refusal && error.code === "off";

  await start("me", { kind: "solo", name: "" });
  const scanned = (await world.finish(here.orbit.me.call(scanPrograms, { kinds: ["claude", "pi"] }, { press: here.orbit.press() }))).out.programs;
  for (const kind of ["claude", "pi"] as const) {
    await world.finish(here.orbit.me.call(connectProgram, { kind, notice: scanned.find(p => p.kind === kind)!.notice.id }, { press: here.orbit.press() }));
  }
  await world.run();
  await new Promise(setImmediate);
  assert.equal(await openAs("me", "/opt/bin/claude"), 0);
  assert.equal(await openAs("me", "/opt/bin/pi"), 0);
  await here.close();

  await start("ann", { kind: "team", name: "team" });
  assert.equal((await listed()).get("claude")?.connected, true);
  assert.equal((await listed()).get("pi")?.connected, true);
  assert.equal(await openAs("ann", "/opt/bin/claude"), 0);
  assert.equal(await openAs("ann", "/opt/bin/pi"), 0);
  await here.close();

  await start("bob", { kind: "team", name: "team" }, true);
  assert.equal((await listed()).get("claude")?.status, "unchecked");
  assert.equal((await listed()).get("pi")?.status, "unchecked");
  await assert.rejects(() => openAs("bob", "/opt/bin/claude"), off);
  await assert.rejects(() => openAs("bob", "/opt/bin/pi"), off);
  await here.close();

  const seed = operation({
    id: "agent.seed-legacy",
    feature: "agent.programs",
    does: "write",
    silent: true,
    agent: "may",
    name: { en: "Seed", zh: "种子" },
    what: { en: "Seed", zh: "种子" },
    input: shape({ key: text(80), executable: text(200), agreed: text(80) }),
    writes: [writes(programCollection, { create: true, fields: ["status", "executable", "version", "models", "why", "place", "checkedAt", "agreed"] })],
  });
  const of = contract({ id: "agent", name: { en: "Agent", zh: "Agent" }, collections: [programCollection], operations: { seed } });
  const stub: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          seed(tx, { key, executable, agreed }) {
            tx.create(programCollection, {
              status: "ready", executable, version: "1.0.0", models: [], why: null, place: null,
              checkedAt: tx.now, agreed: agreed || null,
            }, { key: key as `program:${string}` });
          },
        },
      })),
    }),
  };
  const legacyDevice = new Device(world, [stub], "ada");
  const legacyHost = legacyDevice.host.bind(legacyDevice), legacySetup = legacyDevice.setup.bind(legacyDevice);
  const openLegacy = async (person: string) => {
    legacyDevice.host = () => ({ ...legacyHost(), profile: { prefix: "" } });
    legacyDevice.setup = () => ({ ...legacySetup(), person });
    legacyDevice.orbit = await world.finish(Orbit.open(legacyDevice.host(), [stub], legacyDevice.setup()));
    await world.finish(legacyDevice.orbit.caughtUp());
    access.attach(legacyDevice.orbit);
    await world.run();
    await new Promise(setImmediate);
  };
  await openLegacy("ada");
  await world.finish(legacyDevice.orbit.me.call(seed, { key: "program:claude", executable: "/opt/bin/claude", agreed: "n1" }));
  await world.finish(legacyDevice.orbit.me.call(seed, { key: "program:pi", executable: "/opt/bin/pi", agreed: "n2" }));
  await world.run();
  await new Promise(setImmediate);
  assert.equal(await openAs("ada", "/opt/bin/claude"), 0);
  await assert.rejects(() => openAs("ada", "/opt/bin/pi"), off);
  await legacyDevice.close();

  await openLegacy("bob");
  await assert.rejects(() => openAs("bob", "/opt/bin/claude"), off);
  await legacyDevice.close();

  await openLegacy("ada");
  const owner = piOwner({ device: legacyDevice.orbit.store.device, me: "ada" });
  await world.finish(legacyDevice.orbit.me.call(seed, { key: `program:claude-${owner}`, executable: "/opt/bin/claude", agreed: "" }));
  await world.run();
  await new Promise(setImmediate);
  await assert.rejects(() => openAs("ada", "/opt/bin/claude"), off);
  await legacyDevice.close();
});

test("forge desktop credential probe starts closed, runs only prompt-free github.com gh/git lookups, and stops on token-only or custom host", { tags: ["host.offline-default", "forge.settings"] }, async () => {
  const { sent, access, programs } = device();
  const world = new World(29), mac = new Device(world, []);
  const label = { en: "GitHub sign-in", zh: "GitHub 登录" };
  const source = setting({ id: "forge.auth-source", feature: "forge.settings", agent: "asks", name: label, what: label, type: one(["auto", "token", "gh", "git"]), normal: "auto", for: "device", level: "advanced" });
  const endpoint = setting({ id: "forge.api-address", feature: "forge.settings", agent: "asks", name: label, what: label, type: text(200), normal: "https://api.github.com", for: "device", level: "advanced" });
  const of = contract({ id: "forge", name: label, settings: [source, endpoint] });
  const part: Module = { of, load: async () => ({ default: implement(of, () => ({})) }) };
  const orbit = await world.finish(Orbit.open(mac.host(), [part], { person: "me", workspace: { kind: "solo", name: "" } }));
  access.attach(orbit);
  const set = (values: Record<string, string>) => world.finish(orbit.me.call(updateSettings, { for: "device", set: values }, { press: orbit.press() }));
  const forge = programs.for(call("forge"));
  const button = call("forge", "forge.change-account"), pressed = programs.for(button);
  const ghProbe = { program: "gh", args: ["auth", "token", "--hostname", "github.com", "--user", "alice"], env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } };
  const gitProbe = { program: "git", args: ["credential", "fill"], env: { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" }, input: "protocol=https\nhost=github.com\n\n" };
  await assert.rejects(forge.run(ghProbe, signal), denied);
  await assert.rejects(programs.for({ ...call("forge", "forge.change-account"), by: { person: "me", agent: { id: "a1" } } }).run(ghProbe, signal), denied);
  await assert.rejects(programs.for(call("other", "forge.change-account")).run(ghProbe, signal), denied);
  await assert.rejects(programs.for(call("forge", "forge.auto-connect")).run(ghProbe, signal), denied);
  await pressed.run(ghProbe, signal);
  await assert.rejects(pressed.run(ghProbe, signal), denied);
  await pressed.run(gitProbe, signal);
  await assert.rejects(pressed.run(gitProbe, signal), denied);
  await assert.rejects(programs.for(button).run(ghProbe, signal), denied);
  assert.throws(() => pressed.open(ghProbe, signal), denied);
  await set({ [source.id]: "auto" });
  await forge.run(ghProbe, signal);
  await forge.run(gitProbe, signal);
  assert.throws(() => forge.open(ghProbe, signal), denied);
  for (const bad of [
    { program: "sh", args: ["-c", "id"] },
    { program: "gh", args: ["auth", "token", "--hostname", "github.com"] },
    { program: "gh", args: ["auth", "token", "--hostname", "evil.example"], env: { GH_PROMPT_DISABLED: "1" } },
    { program: "gh", args: ["auth", "token", "--hostname", "github.com"], env: { GH_PROMPT_DISABLED: "1", NODE_OPTIONS: "--require=x" } },
    { program: "gh", args: ["auth", "token", "--hostname", "github.com"], env: { GH_PROMPT_DISABLED: "1" }, cwd: "/tmp" },
    { program: "git", args: ["status"], env: gitProbe.env },
    { program: "git", args: ["credential", "fill"], input: "protocol=https\nhost=github.com\n\n" },
    { program: "git", args: ["credential", "fill"], input: "protocol=https\nhost=evil.example\n\n", env: gitProbe.env },
    { program: "git", args: ["credential", "fill"], input: "protocol=https\nhost=github.com\n\n", env: { ...gitProbe.env, GIT_ASKPASS: "/tmp/pwn" } },
  ]) {
    await assert.rejects(forge.run(bad, signal), denied);
    await assert.rejects(pressed.run(bad, signal), denied);
  }
  await assert.rejects(programs.for(call("agent")).run(ghProbe, signal), denied);
  await set({ [endpoint.id]: "https://enterprise.example/api/v3" });
  assert.ok(sent[0]?.aborted && sent[1]?.aborted && sent[2]?.aborted && sent[3]?.aborted);
  await assert.rejects(forge.run(ghProbe, signal), denied);
  await assert.rejects(pressed.run(ghProbe, signal), denied);
  await set({ [endpoint.id]: "https://api.github.com" });
  await forge.run(ghProbe, signal);
  await set({ [source.id]: "token" });
  assert.ok(sent[4]?.aborted);
  await assert.rejects(forge.run(ghProbe, signal), denied);
  await assert.rejects(pressed.run(ghProbe, signal), denied);
  await set({ [source.id]: "auto" });
  await pressed.run(ghProbe, signal);
  access.dispose();
  assert.ok(sent[5]?.aborted);
  await assert.rejects(pressed.run(ghProbe, signal), denied);
  assert.equal(sent.length, 6);
  await world.finish(orbit.close());
});

test("release check reaches only official release URLs after a person presses Check for updates", { tags: ["host.offline-default", "system.verified-build-delivery"] }, async () => {
  const { sent, network } = device();
  const officialUrl = "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases/latest/download/release.json";
  const assetUrl = "https://release-assets.githubusercontent.com/release/SHA256SUMS";
  const releaseReq = { ...request, url: officialUrl, redirect: "manual" as const, why: "system.check-build" };
  assert.equal(network.for(call("system")).online, false);
  await assert.rejects(network.for(call("system")).fetch(releaseReq, signal), denied);
  const pressed = network.for(call("system", "system.check-build"));
  assert.equal(pressed.online, true);
  await assert.rejects(pressed.fetch({ ...releaseReq, url: "https://example.org/release.json" }, signal), denied);
  await assert.rejects(pressed.fetch({ ...request, url: officialUrl, why: "system.check-build" }, signal), denied);
  await assert.rejects(pressed.open({ ...request, url: officialUrl, why: "system.check-build" }, signal), denied);
  await assert.rejects(pressed.fetch({ ...releaseReq, method: "POST" }, signal), denied);
  await pressed.fetch(releaseReq, signal);
  await pressed.fetch({ ...releaseReq, url: assetUrl }, signal);
  assert.equal(sent.length, 2);
});
