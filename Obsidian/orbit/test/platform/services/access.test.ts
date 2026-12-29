import assert from "node:assert/strict";
import { test } from "node:test";
import { beginStart, config, finishStart } from "../../../src/contracts/config.ts";
import { deviceAccess, net, processes, web, type Net, type Processes, type Web } from "../../../src/contracts/services.ts";
import { send as telemetrySend, telemetryModule } from "../../../src/contracts/telemetry.ts";
import { begun, finished } from "../../../src/modules/config/start.ts";
import { contract, flag, implement, Orbit, Refusal, setting, updateSettings, type Module, type ServiceCall } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { modules } from "../../../src/modules/index.ts";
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
  const cfgPart: Module = { of: config, load: async () => ({ default: implement(config, () => ({ operations: { beginStart: begun, finishStart: finished, open: () => {}, revertAppearance: () => {}, saveAppearanceState: () => {}, shareObsidian: () => ({ path: "", removed: [] }) }, gives: { "config.revert-appearance": () => {}, "config.shared": () => {} } })) }) };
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

test("the chosen program check can probe versions but cannot start an agent", { tags: ["host.offline-default", "agent.programs"] }, async () => {
  const { sent, programs } = device();
  const scan = programs.for(call("agent", "agent.scan-programs"));
  await scan.run({ program: "program", args: ["--version"] }, signal);
  await assert.rejects(scan.run({ program: "program", args: ["work"] }, signal), denied);
  assert.throws(() => scan.open({ program: "program", args: [] }, signal), denied);
  await assert.rejects(programs.for(call("other", "agent.scan-programs")).run({ program: "program", args: ["--version"] }, signal), denied);
  assert.equal(sent.length, 1);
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
