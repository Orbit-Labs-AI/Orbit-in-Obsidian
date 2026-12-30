import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BUILT_IN, permission, receiveRequest, requests, stopRequest, type Permit } from "../../../src/contracts/agent.ts";
import { authModule } from "../../../src/contracts/auth.ts";
import { choose, exchanges, listModels, listUsage, modelModule, status } from "../../../src/contracts/model.ts";
import { createQuestion, turns } from "../../../src/contracts/alphaino.ts";
import { disconnectProgram, ownPi, piModel, programs, scanPrograms, type OwnPi, type PiSelection } from "../../../src/contracts/crew.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { toolModule } from "../../../src/contracts/tool.ts";
import { privateFiles, type PrivateFiles } from "../../../src/contracts/services.ts";
import { modelHost } from "../../kit/models.ts";
import { contract, give, implement, offer, Refusal, updateSettings, type Item, type Module } from "../../../src/kernel/index.ts";
import { folderFor, piAccount, piOwner, selectPi } from "../../../src/modules/agent/pi-profile.ts";
import { begun, desk, gone, type Desk } from "../agent/program-lab.ts";
import { about, aboutLine, type Harbour } from "./harbour.ts";

const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
const deliveryOf = contract({ id: "delivery", gives: [give(permission, { id: "delivery.permit", feature: "agent.rules", data: {} })] });
const permitFromBob: Permit = { from: { person: "bob", device: "bob-mac", key: "k-bob", letter: "letter:1" }, signal: new AbortController().signal, valid: () => true };
const remotePermit: Module = {
  of: deliveryOf,
  load: async () => ({ default: implement(deliveryOf, () => ({ gives: { "delivery.permit": () => permitFromBob } })) }),
};

async function askBuiltIn(at: Desk, key: string, more: { readonly asker?: string; readonly wish?: { readonly model: string | null; readonly thinking: string | null } | null } = {}) {
  const { request: { ask: { about: on } } } = await aboutLine(at as Harbour, key);
  return at.request({ key, answer: "below", about: on, ...more.asker && { asker: more.asker }, to: [{ agent: { person: "ada", agent: BUILT_IN }, wish: more.wish ?? null }] });
}

const piFolderAt = (at: Desk, pi: PiSelection) => {
  const owner = piOwner({ device: at.orbit.store.device, me: at.orbit.person });
  const prior = at.orbit.me.get(programs, `program:pi-${owner}`)?.pi;
  return folderFor(owner, selectPi(prior, pi));
};

const select = (at: Desk, pi: PiSelection) => {
  mkdirSync(join(at.dir, piFolderAt(at, pi).slice(2)), { recursive: true });
  return at.real(at.orbit.me.call(scanPrograms, { kinds: ["pi"], pi }, { press: at.orbit.press() }));
};

const found = (at: Desk, name: string): unknown =>
  at.seen().map(one => new Map<string, unknown>(Object.entries(one))).findLast(one => one.has(name))?.get(name);
const last = (at: Desk) => at.seen().findLast(one => one.pid !== undefined)!;
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

async function ownPiOf(at: Desk): Promise<OwnPi> {
  const items: Item<Record<never, never>, OwnPi>[] = [];
  at.orbit.me.items(ownPi, all => { items.splice(0, items.length, ...all); });
  await at.pass();
  return items[0]!.load();
}

async function setupPlan(t: TestContext, options: Parameters<typeof desk>[1] = {}) {
  const at = await desk(t, { more: [toolPart, ...options.more ?? []], ...options.onComputer !== undefined && { onComputer: options.onComputer }, ...options.isTeam !== undefined && { isTeam: options.isTeam } });
  await at.install("pi");
  at.acts("plan");
  await select(at, { slot: 1, add: "openai-codex" });
  await at.connect("pi");
  const model = piModel(1, "openai-codex/pro");
  at.door.choice = { model, level: "high" };
  return { at, model };
}

test("AlphainO answers an own question through Pi with Orbit tools, streams in place, and sends nothing over the API door", { tags: ["agent.programs", "alphaino.program"] }, async t => {
  const { at, model } = await setupPlan(t);
  await at.real(at.orbit.me.call(createTask, { title: "Check harbour lights" }));
  const profile = await at.about("pi");
  assert.match(profile.notice.says.en, /AlphainO answers you with this sign-in/);
  assert.match(profile.notice.says.zh, /AlphainO 也用这个登录回答你/);

  const pi = await ownPiOf(at);
  assert.equal(pi.blocked, null);
  const [account] = pi.accounts(at.orbit.me);
  assert.equal(account?.slot, 1);
  assert.equal(account?.provider, "pi-1");
  assert.equal(account?.account, piAccount(profile.notice.id));
  assert.equal(account?.blocked, null);
  assert.deepEqual(account?.models.map(one => [one.model, one.sees]), [[model, true]]);

  const request = await askBuiltIn(at, "pi-own");
  const grown: (string | null)[] = [];
  at.answering.follow(request.ask.request, whole => grown.push(whole));

  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);

  assert.deepEqual(at.door.opened, [], "nothing leaves over the API door");
  assert.deepEqual(at.workers.started, [], "no alphaino API worker starts");

  assert.ok(grown.some(text => text?.includes("Nine")), "streams in place");
  assert.match(at.note, /Nine boats pay./);
  assert.doesNotMatch(at.note, /Let me look/);

  const start = last(at);
  assert.deepEqual(found(at, "tools"), ["orbit_help", "orbit_read", "orbit_change", "orbit_ask", "orbit_swarm"]);
  const told = found(at, "told") as { content: [{ text: string }] };
  assert.match(told.content[0].text, /Check harbour lights/);

  const sysIndex = start.args!.indexOf("--system-prompt");
  assert.ok(sysIndex >= 0);
  assert.equal(start.args![sysIndex + 1]!.includes("How many boats"), false, "system prompt holds no user words");

  const row = at.orbit.me.get(requests, request.ask.request)!;
  assert.equal(row.terms?.model, model);
  assert.equal(row.terms?.account, piAccount(profile.notice.id));
  assert.equal(row.cost?.amount ?? null, null, "subscription never invents a USD cost");

  const folder = piFolderAt(at, { slot: 1 });
  const saved: unknown[] = [row, at.answer(request), at.note, found(at, "input"), at.orbit.problems];
  for (const disk of [at.device.disk, at.device.local]) for (const file of disk.names()) saved.push(disk.peek(file));
  const dump = JSON.stringify(saved);
  assert.equal(dump.includes(folder), false, "Pi folder path never leaks into records, prompt or disk");
  assert.equal(dump.includes("auth.json"), false, "auth.json never appears in records or disk");

  // Undo restores the note cleanly
  const undo = await at.real(at.answering.undoing(request.ask.request, at.orbit.me));
  assert.ok(undo, "written answer offers Undo");
  await at.real(undo!(at.orbit.press()));
  assert.doesNotMatch(at.note, /Nine boats pay./, "Undo removes the Pi-written answer");
});

test("a colleague, a phone, a changed notice, and a sign-out are refused with their sentence and never fall back to API", { tags: ["agent.programs", "alphaino.program"] }, async t => {
  // 1. Colleague in a team (both local offer and remote receiveRequest with valid permit)
  const { at, model } = await setupPlan(t, { isTeam: true, more: [remotePermit] });
  await at.real(at.orbit.part("delivery").start());
  const before = at.starts();
  const colleague = await askBuiltIn(at, "pi-colleague", { asker: "bob" });
  const refusedColleague = await at.real(at.port().offer(colleague));
  assert.equal("cannot" in refusedColleague && refusedColleague.cannot, "not-trusted");
  await assert.rejects(
    at.real(at.orbit.me.call(receiveRequest, colleague)),
    (error: unknown) => error instanceof Refusal && error.code === "not-trusted"
      && /your own questions/i.test(error.says.en) && /自己的提问/.test(error.says.zh),
  );
  assert.equal(at.starts(), before);
  assert.deepEqual(at.door.opened, []);

  // 2. Notice changed / disconnected between preview and run
  const own = await askBuiltIn(at, "pi-changed");
  const offered = await at.real(at.port().offer(own));
  assert.equal("cannot" in offered, false);
  await at.real(at.orbit.me.call(disconnectProgram, { kind: "pi" }, { press: at.orbit.press() }));
  const pi = await ownPiOf(at);
  assert.equal(pi.whyNot(at.orbit.me, { model, level: "high" })?.why, "program-disconnected");
  const afterDisconnect = await at.real(at.port().offer(await askBuiltIn(at, "pi-disconnected")));
  assert.equal("cannot" in afterDisconnect && afterDisconnect.cannot, "unavailable");
  assert.match("cannot" in afterDisconnect ? afterDisconnect.says?.en ?? "" : "", /not connected/i);
  if (!("cannot" in offered)) {
    const refusedCreate = await at.real(at.port().create(own, offered.seal));
    assert.equal(typeof refusedCreate === "object" && refusedCreate !== null && "cannot" in refusedCreate && refusedCreate.cannot, "unavailable");
    assert.match(typeof refusedCreate === "object" && refusedCreate !== null && "says" in refusedCreate ? refusedCreate.says?.en ?? "" : "", /not connected/i);
  }
  assert.equal(at.starts(), before);
  assert.deepEqual(at.door.opened, []);

  // Reconnect, start a run, and disconnect mid-run -> cuts the process and ends as changed
  await at.connect("pi");
  at.acts("hangs");
  const midRun = await askBuiltIn(at, "pi-mid-disconnect");
  assert.equal(await at.sends(midRun), null);
  const midPid = await begun(at);
  await at.real(at.orbit.me.call(disconnectProgram, { kind: "pi" }, { press: at.orbit.press() }));
  await at.pass(1_000);
  assert.deepEqual(await at.over(midRun), ["failed", "changed"]);
  assert.equal(await gone(midPid), true);

  // Switch to a second slot (changes notice id & slot) -> slot 1 model is rejected with slot-changed sentence
  at.acts("plan");
  await select(at, { slot: 2, add: "openai-codex" });
  await at.connect("pi");
  assert.equal(pi.whyNot(at.orbit.me, { model, level: "high" })?.why, "program-slot-changed");
  const wrongSlotOffer = await at.real(at.port().offer(await askBuiltIn(at, "pi-wrong-slot")));
  assert.equal("cannot" in wrongSlotOffer && wrongSlotOffer.cannot, "unavailable");
  assert.match("cannot" in wrongSlotOffer ? wrongSlotOffer.says?.en ?? "" : "", /different sign-in/i);

  // Switch back to slot 1, connect, and test sign-out
  await select(at, { slot: 1 });
  await at.connect("pi");
  const beforeSignOut = at.starts();
  at.acts("key");
  const signedOutReq = await askBuiltIn(at, "pi-signed-out");
  assert.equal(await at.sends(signedOutReq), null);
  assert.deepEqual(await at.over(signedOutReq), ["failed", "signed-out"]);
  assert.equal(at.starts(), beforeSignOut, "failed auth check starts no RPC process");
  assert.equal((await at.about("pi")).signIn, "out");
  assert.equal(pi.whyNot(at.orbit.me, { model, level: "high" })?.why, "program-signed-out");
  assert.deepEqual(at.door.opened, []);

  // 3. Phone (no processes service)
  const phone = await desk(t, { onComputer: false });
  phone.door.choice = { model, level: "high" };
  const phonePi = await ownPiOf(phone);
  assert.ok(phonePi.blocked);
  assert.deepEqual(phonePi.accounts(phone.orbit.me), []);
  assert.equal(phonePi.whyNot(phone.orbit.me, { model, level: "high" })?.why, "program-desktop-only");
  const phoneOffer = await phone.real(phone.port().offer(await askBuiltIn(phone, "pi-phone")));
  assert.equal("cannot" in phoneOffer && phoneOffer.cannot, "no-home");
  assert.match("cannot" in phoneOffer ? phoneOffer.says?.en ?? "" : "", /computer/i);
  assert.deepEqual(phone.door.opened, []);
});

test("Stop ends the Pi process and cleans up its empty folder without touching the API door", { tags: ["agent.programs", "agent.stop", "alphaino.program"] }, async t => {
  const { at } = await setupPlan(t);
  at.acts("hangs");
  const request = await askBuiltIn(at, "pi-stop");
  assert.equal(await at.sends(request), null);
  const pid = await begun(at), cwd = last(at).cwd!;
  await at.real(at.orbit.me.call(stopRequest, { request: request.ask.request }, { press: at.orbit.press() }));
  assert.deepEqual(await at.over(request), ["stopped", null]);
  await at.pass(1_000);
  assert.equal(await gone(pid), true, "Pi process ended after Stop");
  for (const end = Date.now() + 3_000; existsSync(cwd) && Date.now() < end;) await wait(10);
  assert.equal(existsSync(cwd), false, "empty working folder removed");
  assert.deepEqual(at.door.opened, []);
});

test("a Swarm part targeting AlphainO while on a Pi subscription is refused with a sentence", { tags: ["agent.swarm", "agent.programs", "alphaino.program"] }, async t => {
  const { at } = await setupPlan(t);
  writeFileSync(join(at.dir, "tool"), JSON.stringify({
    name: "orbit_swarm",
    input: { key: "sub", title: "Count boats", prompt: "Count boats in harbour.", agent: BUILT_IN },
  }));
  const request = await askBuiltIn(at, "pi-swarm");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  const err = found(at, "toolError") as string;
  assert.match(err ?? "", /subscription signed in to Pi.*API model/i);
  assert.deepEqual(at.door.opened, []);
  assert.deepEqual(at.workers.started, []);
});

test("pictures reach a vision-capable Pi model and are refused before launch on a text-only Pi model", { tags: ["agent.programs", "alphaino.program"] }, async t => {
  const blob = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const files: PrivateFiles = {
    reach: "this-device",
    put: async () => "pic-1",
    get: async name => name === "pic-1" ? blob : undefined,
  };
  const at = await desk(t, { more: [toolPart] });
  const baseSetup = at.device.setup;
  at.device.setup = () => { const s = baseSetup.call(at.device); return { ...s, services: [...s.services!, offer(privateFiles, files)] }; };
  await at.again();
  at.orbit.me.live(turns, {}, () => undefined);
  await at.install("pi");
  await at.check();
  await at.connect("pi");

  await at.real(at.orbit.me.call(updateSettings, { for: "person", set: { "alphaino.instructions": "MY_SECRET_INSTRUCTION" } }));
  // 1. Vision-capable model (anthropic/claude-opus-5-6 has images=yes in fake-rpc)
  const visionModel = piModel(0, "anthropic/claude-opus-5-6");
  at.door.choice = { model: visionModel, level: "high" };
  const first = (await at.real(at.orbit.me.call(createQuestion, {
    words: "What is in this photo?",
    files: [{ name: "pic-1", title: "harbour.png", type: "image/png" }],
  }))).out;
  const reqVision = at.request({ key: first.turn, words: "What is in this photo?", about: [about(first.turn)] });
  assert.equal(await at.sends(reqVision), null);
  assert.deepEqual(await at.over(reqVision), ["answered", null]);
  assert.deepEqual(found(at, "images"), [{ mimeType: "image/png", bytes: 12 }]);
  const start = last(at);
  const sysIndex = start.args!.indexOf("--system-prompt");
  assert.equal(start.args![sysIndex + 1]!.includes("MY_SECRET_INSTRUCTION"), false, "system prompt never holds user instructions");
  assert.match(String(found(at, "input")), /MY_SECRET_INSTRUCTION/, "private chat instructions arrive via stdin prompt");

  // 2. Text-only model (local/small has images=no in fake-rpc)
  const blindModel = piModel(0, "local/small");
  at.door.choice = { model: blindModel, level: "off" };
  const second = (await at.real(at.orbit.me.call(createQuestion, {
    chat: first.chat,
    words: "Look again",
    files: [{ name: "pic-1", title: "harbour.png", type: "image/png" }],
  }))).out;
  const before = at.starts();
  const reqBlind = at.request({ key: second.turn, words: "Look again", about: [about(second.turn)] });
  assert.equal(await at.sends(reqBlind), null);
  assert.deepEqual(await at.over(reqBlind), ["failed", "pictures"]);
  assert.equal(at.starts(), before, "text-only Pi model never receives pictures");
  assert.deepEqual(at.door.opened, []);
});

test("end-to-end with real model and auth modules: choose Pi model, answer via Pi, and book zero API monthly spend", { tags: ["agent.programs", "alphaino.program", "model.choose"] }, async t => {
  const realModel: Module = { of: modelModule, load: () => import("../../../src/modules/model/index.ts") };
  const realAuth: Module = { of: authModule, load: () => import("../../../src/modules/auth/index.ts") };
  const at = await desk(t, { more: [toolPart] });
  const baseSetup = at.device.setup, hostLife = new AbortController();
  t.after(() => hostLife.abort());
  at.device.setup = () => {
    const s = baseSetup.call(at.device);
    return { ...s, services: [...s.services!, modelHost(hostLife.signal, "computer")] };
  };
  at.device.modules = [...at.device.modules.filter(({ of }) => of.id !== "standindoor"), realAuth, realModel];
  await at.again();
  at.orbit.me.live(exchanges, {}, () => undefined);
  await at.install("pi");
  at.acts("plan");
  await select(at, { slot: 1, add: "openai-codex" });
  await at.connect("pi");

  const model = piModel(1, "openai-codex/pro");
  const listed = (await at.real(at.orbit.me.call(listModels, {}))).out;
  const option = listed.models.find(one => one.model === model);
  assert.ok(option?.inPlan, "Pi model is listed as part of the plan");

  await at.real(at.orbit.me.call(choose, { model, level: "high" }, { press: at.orbit.press() }));
  const now = (await at.real(at.orbit.me.call(status, {}))).out;
  assert.equal(now.blocked, null);
  assert.equal(now.terms, null);
  assert.ok(now.signIn?.label, "status names the Pi sign-in");

  const request = await askBuiltIn(at, "pi-e2e-real-model");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.match(at.note, /Nine boats pay./);
  assert.deepEqual([...at.orbit.me.all(exchanges)], [], "no API exchange row created");
  const usage = (await at.real(at.orbit.me.call(listUsage, {}))).out;
  assert.equal(usage.cost, 0);
  assert.deepEqual(usage.lines, []);
});
