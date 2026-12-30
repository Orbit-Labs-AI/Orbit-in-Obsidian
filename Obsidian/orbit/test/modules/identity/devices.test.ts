import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import {
  confirmDevice,
  devices,
  getIdentity,
  identityChanged,
  known,
  linkRecords,
  listAgents,
  listDevices,
  removeDevice,
  renewDevice,
  trustDevice,
  unlinkRecords,
  update,
  updateAgent,
  updateKnown,
} from "../../../src/contracts/identity.ts";
import { undo } from "../../../src/kernel/index.ts";
import { device as thisDeviceOf } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { oldName } from "../../../src/modules/identity/rules.ts";
import { mayStart, meet, Seat } from "./seats.ts";

const refused = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const agent = { agent: "alphaino", name: "AlphainO", answers: true };

async function seats(t: TestContext, ...names: string[]): Promise<Seat[]> {
  const all: Seat[] = [];
  for (const name of names) {
    all.push(await Seat.at(name, name === "iPhone" ? "phone" : name === "iPad" ? "tablet" : "computer"));
  }
  t.after(async () => {
    for (const seat of all) {
      assert.deepEqual(seat.orbit.problems, [], seat.name);
      await seat.orbit.close();
    }
  });
  await meet(...all);
  return all;
}

const yes = (at: Seat, to: Seat) => at.press(trustDevice, { key: to.host.key! });

async function pair(...all: Seat[]) {
  for (const at of all) {
    for (const to of all) {
      if (at !== to) await yes(at, to);
    }
  }
  await meet(...all);
}

async function smuggle(at: Seat, key: string, set: { line: string; signature: string }) {
  const there = at.orbit.me.get(devices, key);
  const seen = there ? [there.$.last.act] : [];
  await at.orbit.store.commit({
    by: { person: at.person },
    via: "window",
    op: "identity.set-device",
    do: [
      {
        in: devices.id,
        id: key,
        ...(there ? {} : { made: true as const }),
        seen,
        set,
        ...(there ? { over: { line: seen, signature: seen } } : {}),
      },
    ],
  });
  await at.rest();
}

test("enrolment takes a yes on each side, shows first-request order, and notifies an open status bar when a second device appears", { tags: ["identity.trust", "identity.agents", "identity.devices"] }, async t => {
  const mac = await Seat.at("Mac");
  const pad = await Seat.at("iPad", "tablet");
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    assert.deepEqual(pad.orbit.problems, []);
    await mac.orbit.close();
    await pad.orbit.close();
  });

  await mac.press(updateAgent, agent);
  assert.equal(mac.identity.answers("alphaino"), true);
  assert.deepEqual((await mac.orbit.me.call(listAgents, {})).out, []);
  assert.equal(mac.identity.localAgents()[0]!.answers, true);

  let statusNotified = 0;
  let observedWaiting = 0;
  mac.orbit.me.on(identityChanged, () => {
    statusNotified += 1;
    observedWaiting = mac.identity.here().waiting;
  });

  await meet(mac, pad);
  assert.ok(statusNotified >= 1, "open status bar listener saw the second device appear");
  assert.equal(observedWaiting, 1);
  assert.equal(pad.identity.places().length, 0, "iPad cannot discover Mac agent before saying yes to Mac");

  await yes(pad, mac);
  await meet(mac, pad);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "waiting");
  assert.equal(mac.identity.author({ by: { person: pad.person }, device: pad.host.id }), null);
  assert.equal(pad.identity.places().length, 1);
  assert.deepEqual(
    (await mac.devices()).filter(row => row.is === "waiting").map(row => row.knowsMe),
    [true],
  );

  await yes(mac, pad);
  await meet(mac, pad);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "start");
  assert.deepEqual([await mac.is(pad), await pad.is(mac)], ["mine", "mine"]);
  assert.equal(mac.identity.byline({ by: { person: pad.person }, device: pad.host.id }).you, true);
  assert.equal(
    pad.identity.byline({ by: { person: mac.person, agent: { id: "alphaino" } }, device: mac.host.id }).agent?.name,
    "AlphainO",
  );
  assert.equal(
    mac.identity.byline({ by: { person: "gh-stranger" }, device: pad.host.id }).you,
    false,
    "mismatched by.person on remote trusted device is never credited",
  );
  assert.deepEqual([...mac.identity.mine()].sort(), [mac.person, pad.person].sort());
});

test("a yes needs a press in the window: not an agent, command line, automatic step or link", { tags: ["identity.trust"] }, async t => {
  const [mac, pad] = (await seats(t, "Mac", "iPad")) as [Seat, Seat];
  const input = { key: pad.host.key! };
  for (const [by, via] of [
    [{ person: mac.person, agent: { id: "alphaino" } }, "agent"],
    [{ person: mac.person }, "command-line"],
    [{ person: mac.person }, "automatic"],
    [{ person: mac.person }, "link"],
  ] as const) {
    await assert.rejects(Promise.resolve(mac.orbit.as(by, via).call(trustDevice, input)), refused("person-only"));
  }
  await assert.rejects(Promise.resolve(mac.orbit.me.call(trustDevice, input)), refused("person-only"));
  assert.equal(await mac.is(pad), "waiting");
  await yes(mac, pad);
  const agent = mac.orbit.as({ person: mac.person, agent: { id: "alphaino" } }, "agent");
  await assert.rejects(Promise.resolve(agent.call(unlinkRecords, { source: pad.host.key! })), refused("person-only"));
  assert.equal(await mac.is(pad), "mine");
});

test("verdict 1 #1: removing a device lists unpaired peers as unknown, allows removing a waiting device without trusting it, and reports elsewhere honestly", { tags: ["identity.remove-device", "identity.devices"] }, async t => {
  const [mac, pad, phone] = (await seats(t, "Mac", "iPad", "iPhone")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  await pad.press(updateAgent, agent);

  await yes(mac, phone);
  await yes(phone, mac);
  await yes(pad, phone);
  await yes(phone, pad);
  await meet(mac, pad, phone);

  await mac.press(removeDevice, { key: phone.host.key! });
  await meet(mac, pad);

  assert.equal(await mac.is(phone), "gone");
  assert.equal(await pad.is(phone), "mine", "unpaired tablet still trusts phone because it does not trust Mac");
  const phoneRow = (await mac.devices()).find(row => row.source === phone.host.key)!;
  assert.deepEqual(phoneRow.elsewhere, [
    { source: pad.host.key!, device: "iPad", state: "unknown", knowsMe: false },
  ]);

  const fresh = await Seat.at("FreshMac");
  t.after(async () => {
    assert.deepEqual(fresh.orbit.problems, []);
    await fresh.orbit.close();
  });
  await meet(fresh, phone);
  assert.equal(await fresh.is(phone), "waiting");
  await fresh.press(removeDevice, { key: phone.host.key! });
  assert.equal(await fresh.is(phone), "gone");
});

test("removal across mutually paired devices: immediate here, synced elsewhere, survives restart and vault rollback", { tags: ["identity.remove-device"] }, async t => {
  const [mac, pad, phone] = (await seats(t, "Mac", "iPad", "iPhone")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  await pad.press(updateAgent, agent);
  await pair(mac, pad, phone);
  const toMac = await phone.ask(mac);
  const toPad = await phone.ask(pad);
  assert.deepEqual([await mayStart(mac, toMac), await mayStart(pad, toPad)], ["start", "start"]);

  const beforeCard = mac.orbit.me.get(devices, mac.host.key!)!;
  await mac.press(removeDevice, { key: phone.host.key! });
  assert.equal(await mayStart(mac, toMac), "gone");
  assert.equal(await mayStart(pad, toPad), "start");
  assert.deepEqual((await mac.devices()).find(row => row.source === phone.host.key)!.elsewhere, [
    { source: pad.host.key!, device: "iPad", state: "lets", knowsMe: true },
  ]);

  await meet(mac, pad);
  assert.equal(await mayStart(pad, toPad), "stopped");
  assert.deepEqual((await mac.devices()).find(row => row.source === phone.host.key)!.elsewhere, [
    { source: pad.host.key!, device: "iPad", state: "stopped", knowsMe: true },
  ]);

  await smuggle(pad, mac.host.key!, { line: beforeCard.line, signature: beforeCard.signature });
  assert.equal(await mayStart(pad, await phone.ask(pad)), "stopped");
  await mac.restart();
  await pad.restart();
  assert.deepEqual([await mayStart(mac, toMac), await mayStart(pad, toPad)], ["gone", "stopped"]);
  await assert.rejects(yes(mac, phone), refused("gone"));
  await assert.rejects(yes(pad, phone), refused("look-again"));
  assert.equal(pad.identity.byline({ by: { person: phone.person }, device: phone.host.id }).you, true);
  assert.equal(pad.identity.author({ by: { person: phone.person }, device: phone.host.id }), pad.person);

  const phoneWrote = { by: { person: phone.person }, device: phone.host.id };
  assert.deepEqual(
    [
      mac.identity.author(phoneWrote),
      mac.identity.who(phone.person, { device: phone.host.id }),
      mac.identity.who(mac.person, { device: phone.host.id }),
      mac.identity.who(phone.person, { device: mac.host.id }),
    ],
    [null, null, null, null],
    "a device removed here writes no more, whoever asks",
  );
  assert.equal(mac.identity.byline(phoneWrote).you, true, "what it wrote keeps its byline");
});

test("on wake, Undo of a device card does not undo a removal or change an unrelated pairing", { tags: ["identity.remove-device"] }, async t => {
  const [mac, pad, phone, desk] = (await seats(t, "Mac", "iPad", "iPhone", "Desk")) as [Seat, Seat, Seat, Seat];
  await pad.press(updateAgent, agent);
  await pair(mac, pad, phone, desk);
  const removed = await phone.ask(pad), other = await desk.ask(pad);
  const requests = async () => [await mayStart(pad, removed), await mayStart(pad, other)];
  const coverage = async () => {
    for await (const page of pad.orbit.me.recordHistory(devices, mac.host.key!)) {
      if (page.coverage !== "more") return page.coverage;
    }
  };
  await phone.orbit.close();
  await desk.orbit.close();
  assert.deepEqual(await requests(), ["start", "start"]);

  await pad.orbit.close();
  const asleep = snapshot(pad), before = published(mac).line;
  const sent = new Set(mac.disk.data.keys());
  await mac.press(removeDevice, { key: phone.host.key! });
  const late = [...mac.disk.data].filter(([path]) => !sent.has(path));
  assert.equal(late.length, 1);
  await mac.orbit.me.call(undo, { act: published(mac).$.last.act });
  const atUndo = new Map(mac.disk.data);
  assert.equal(published(mac).line, before);
  await mac.rest();

  pad.disk.data = new Map(atUndo);
  for (const [path] of late) pad.disk.data.delete(path);
  await pad.open();
  assert.equal(await coverage(), "incomplete");
  assert.equal(published(pad, mac).line, before);
  assert.equal(await mayStart(pad, other), "start");
  for (const [path, data] of late) pad.disk.data.set(path, data);
  pad.disk.notify();
  await pad.rest();
  assert.equal(await coverage(), "complete");
  assert.equal(published(pad, mac).line, before);
  const afterDelivery = await requests();

  await restore(pad, { ...asleep, disk: atUndo });
  assert.equal(published(pad, mac).line, before);
  assert.deepEqual({ afterDelivery, onWake: await requests() }, {
    afterDelivery: ["stopped", "start"],
    onWake: ["stopped", "start"],
  });
});

test("verdict 1 #2 and verdict 2 #3: restored backup keeps own removals in next card, handles late own card, pauses remote answers until confirmed, and resists CLI undo", { tags: ["identity.remove-device", "identity.trust", "identity.agents"] }, async t => {
  const [mac, pad, phone] = (await seats(t, "Mac", "iPad", "iPhone")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  await pad.press(updateAgent, agent);
  await pair(mac, pad, phone);

  await pad.orbit.close();
  const localBackup = new Map(mac.local.data);
  const diskBackup = new Map(mac.disk.data);

  await mac.press(removeDevice, { key: phone.host.key! });
  const publishAct = mac.orbit.me.get(devices, mac.host.key!)!.$.last.act;

  await mac.orbit.as({ person: mac.person }, "command-line").call(undo, { act: publishAct });
  await mac.rest();
  const cardAfterUndo = JSON.parse(mac.orbit.me.get(devices, mac.host.key!)!.line);
  assert.deepEqual(cardAfterUndo.gone, [phone.host.key!], "CLI undo on setDevice triggers re-publication of gone");

  const newerDisk = new Map(mac.disk.data);
  await mac.orbit.close();
  mac.local.data = new Map(localBackup);
  await mac.open();

  const cardAfterRestore = JSON.parse(mac.orbit.me.get(devices, mac.host.key!)!.line);
  assert.deepEqual(cardAfterRestore.gone, [phone.host.key!], "restored local backup carries own published removal into next card");
  assert.equal(mac.identity.here().restoredConflict, true);
  assert.equal(mac.identity.answers("alphaino"), false, "conflicting restored state suspends remote answering until confirmed by hand");
  assert.equal(await mayStart(mac, await pad.ask(mac)), "off");
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone");
  await assert.rejects(
    mac.press(trustDevice, { key: phone.host.key!, seen: [mac.host.key!] }),
    refused("gone"),
    "removed key cannot be resurrected after local backup restore",
  );

  pad.disk.data = new Map(mac.disk.data);
  await pad.open();
  assert.equal(await mayStart(pad, await phone.ask(pad)), "stopped", "offline iPad opening later stops the phone from Mac's next card");

  await mac.press(confirmDevice, {});
  assert.equal(mac.identity.here().restoredConflict, false);
  assert.equal(mac.identity.answers("alphaino"), true, "hand confirmation resumes answering");
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone", "removed phone stays gone even after confirming Mac");

  await mac.press(updateAgent, { ...agent, answers: false });
  const switchedOffDisk = new Map(mac.disk.data);

  await mac.orbit.close();
  mac.local.data = new Map(localBackup);
  mac.disk.data = new Map(diskBackup);
  await mac.open();
  assert.equal(mac.identity.answers("alphaino"), true, "when both local and disk are restored offline, no rule can know yet");

  for (const [path, text] of switchedOffDisk) {
    if (!mac.disk.data.has(path)) mac.disk.data.set(path, text);
  }
  mac.disk.notify();
  await mac.rest();
  assert.equal(mac.identity.answers("alphaino"), false, "late-arriving own newer card turns agent switch off");
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone");
  assert.equal(await mayStart(mac, await pad.ask(mac)), "off");

  await mac.orbit.close();
  mac.local.data = new Map(localBackup);
  mac.disk.data = new Map(diskBackup);
  await mac.open();
  await mac.press(update, { device: "Mac offline 1" });
  await mac.press(update, { device: "Mac offline 2" });
  await mac.press(update, { device: "Mac offline 3" });
  assert.equal(mac.identity.here().restoredConflict, false);
  await mac.orbit.close();
  mac.disk.data = new Map(newerDisk);
  await mac.open();
  assert.equal(mac.identity.here().restoredConflict, true, "offline local edits do not mask a recovered removal in own earlier signed card");
  assert.equal(mac.identity.answers("alphaino"), false);
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone");
});

test("verdict 2 #6: unconfirmed rows stop nobody, removing a device leaves standing what it said, stopped self can be freed by hand, and waiting rows surface peer stops", { tags: ["identity.remove-device", "identity.trust"] }, async t => {
  const [mac, pad, phone] = (await seats(t, "Mac", "iPad", "iPhone")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  await pair(mac, pad, phone);

  await phone.press(removeDevice, { key: mac.host.key! });
  await meet(mac, phone);
  assert.deepEqual(mac.identity.here().stoppedBy, ["iPhone"]);
  assert.deepEqual(mac.identity.here().stoppedKeys, [phone.host.key!]);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "off");

  await assert.rejects(mac.press(confirmDevice, { seen: [] }), refused("look-again"));
  await mac.press(confirmDevice, { seen: mac.identity.here().stoppedKeys });
  assert.deepEqual(mac.identity.here().stoppedBy, []);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "start");

  await pad.press(removeDevice, { key: mac.host.key! });
  await meet(mac, pad);
  assert.deepEqual(mac.identity.here().stoppedBy, ["iPad"]);
  await mac.press(removeDevice, { key: pad.host.key! });
  assert.deepEqual(mac.identity.here().stoppedBy, ["iPad"], "only a hand here lifts it");
  assert.equal(mac.identity.answers("alphaino"), false);
  await mac.press(confirmDevice, { seen: [pad.host.key!] });
  assert.equal(mac.identity.answers("alphaino"), true);

  const [m2, p2, ph2] = (await seats(t, "Mac2", "iPad2", "iPhone2")) as [Seat, Seat, Seat];
  await yes(m2, p2);
  await yes(p2, m2);
  await yes(p2, ph2);
  await yes(ph2, p2);
  await meet(m2, p2, ph2);
  await p2.press(removeDevice, { key: ph2.host.key! });
  await meet(m2, p2, ph2);
  const waitingPhone = (await m2.devices()).find(row => row.source === ph2.host.key)!;
  assert.equal(waitingPhone.is, "waiting");
  assert.deepEqual(waitingPhone.stoppedBy, [p2.host.key!], "unanswered row surfaces peer stop so trustDevice does not deadlock");
  await m2.press(trustDevice, { key: ph2.host.key!, seen: waitingPhone.stoppedBy });
  assert.equal(await m2.is(ph2), "mine");

  const [alice, eve, bob] = (await seats(t, "Alice", "Eve", "Bob")) as [Seat, Seat, Seat];
  await alice.press(updateAgent, agent);
  await yes(alice, eve);
  await alice.press(trustDevice, { key: bob.host.key!, person: bob.person });
  await eve.press(removeDevice, { key: bob.host.key! });
  await meet(alice, eve, bob);
  const allowBob = (p: string) => p === bob.person;
  assert.equal(await mayStart(alice, await bob.ask(alice), allowBob), "start");
  await assert.rejects(alice.press(unlinkRecords, { source: eve.host.key! }), refused("trusted"));
  assert.equal(await mayStart(alice, await bob.ask(alice), allowBob), "start", "a trusted device can’t be unlinked, and Bob still starts");
});

test("two devices remove each other: both stop on the third until a hand decides", { tags: ["identity.remove-device", "identity.trust"] }, async t => {
  const [mac, pad, phone] = (await seats(t, "Mac", "iPad", "iPhone")) as [Seat, Seat, Seat];
  await pad.press(updateAgent, agent);
  await pair(mac, pad, phone);
  await mac.press(removeDevice, { key: phone.host.key! });
  await phone.press(removeDevice, { key: mac.host.key! });
  await meet(phone, pad);
  await meet(mac, phone, pad);
  assert.deepEqual([await pad.is(mac), await pad.is(phone)], ["stopped", "stopped"]);
  assert.deepEqual(mac.identity.here().stoppedBy, ["iPhone"], "the iPad passes on what it has heard");

  const { stoppedBy } = (await pad.devices()).find(row => row.source === mac.host.key)!;
  assert.deepEqual(stoppedBy, [phone.host.key]);
  await pad.press(trustDevice, { key: mac.host.key!, seen: stoppedBy });
  assert.deepEqual([await pad.is(mac), await pad.is(phone)], ["mine", "stopped"]);
  await pad.press(removeDevice, { key: phone.host.key! });
  assert.deepEqual([await pad.is(mac), await pad.is(phone)], ["mine", "gone"]);
});

test("a request has one address; switching off stops; nothing falls back", { tags: ["identity.agents", "identity.trust"] }, async t => {
  const [mac, mini, pad] = (await seats(t, "Mac", "Mac mini", "iPad")) as [Seat, Seat, Seat];
  await pair(mac, mini, pad);
  await mac.press(updateAgent, agent);
  const toMac = await pad.ask(mac);
  await mini.press(updateAgent, agent);
  await meet(mac, mini, pad);
  assert.deepEqual(pad.identity.places().map(p => p.on).sort(), ["Mac", "Mac mini"]);
  assert.deepEqual([await mayStart(mac, toMac), await mayStart(mini, toMac)], ["start", "elsewhere"]);

  await mini.press(updateAgent, { ...agent, answers: false });
  assert.equal(await mayStart(mini, await pad.ask(mini)), "off");
  await pad.press(removeDevice, { key: mini.host.key! });
  await meet(mac, mini, pad);
  assert.deepEqual(pad.identity.places().map(p => p.on), ["Mac"]);

  await mac.press(updateAgent, { ...agent, answers: false });
  await meet(mac, mini, pad);
  assert.deepEqual(pad.identity.places(), []);
  assert.equal(await mayStart(mac, toMac), "off");
});

test("names, cards and claims are only words; taken also guards linkRecords; claims are keyed by card key", { tags: ["identity.trust"] }, async t => {
  const [mac, pad, thief] = (await seats(t, "Mac", "iPad", "iPad")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  await pair(mac, pad);
  await meet(mac, thief);

  assert.equal(await mac.is(thief), "waiting");
  assert.equal(await mayStart(mac, await thief.ask(mac, "alphaino", { person: pad.person, device: pad.host.id })), "waiting");
  assert.equal(await mayStart(mac, await pad.ask(mac, "alphaino", { person: mac.person })), "other-name");
  const signed = await pad.ask(mac);
  assert.equal(await mayStart(mac, { ...signed, line: signed.line.replace("tide", "wage") }), "broken");
  assert.equal(await mac.identity.verify("identity", signed).then(it => (it.ok ? "ok" : it.why)), "broken");

  const padCard = JSON.parse(mac.orbit.me.get(devices, pad.host.key!)!.line);
  const forged = await thief.host.sign("identity", JSON.stringify({ ...padCard, n: 99, gone: [mac.host.key] }));
  await smuggle(thief, pad.host.key!, forged);
  await meet(mac, thief);
  assert.deepEqual([await mac.is(pad), mac.identity.here().stoppedBy.length], ["mine", 0]);

  await smuggle(mac, thief.host.key!, await thief.host.sign("identity", JSON.stringify({ ...padCard, n: 99, key: thief.host.key })));
  await assert.rejects(yes(mac, thief), refused("taken"));
  await assert.rejects(mac.press(linkRecords, { source: thief.host.key! }), refused("taken"));
  assert.equal(mac.identity.here().waiting, 1, "forged duplicate device ID stays tracked by card key");
});

test("renaming, linkRecords/unlinkRecords, another vault (#2909), and crash between local write and publish", { tags: ["identity.devices"] }, async t => {
  const [mac, pad] = (await seats(t, "Mac", "iPad")) as [Seat, Seat];
  await mac.press(updateAgent, agent);
  const wrote = { by: { person: pad.person }, device: pad.host.id };
  await mac.press(linkRecords, { source: pad.host.key! });
  assert.deepEqual([mac.identity.byline(wrote).you, mac.identity.author(wrote), await mayStart(mac, await pad.ask(mac))], [true, null, "waiting"]);
  await yes(mac, pad);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "start");
  await assert.rejects(mac.press(unlinkRecords, { source: pad.host.key! }), refused("trusted"));
  assert.deepEqual([mac.identity.byline(wrote).you, await mayStart(mac, await pad.ask(mac))], [true, "start"]);

  await pair(mac, pad);
  const request = await pad.ask(mac);
  await pad.press(update, { device: "Mac", called: "林澈" });
  await meet(mac, pad);
  await mac.restart();
  assert.equal((await mac.devices()).find(row => row.source === pad.host.key)!.name, "Mac");
  assert.equal(await mayStart(mac, request), "start");

  const [mac2, pad2] = (await seats(t, "Mac", "iPad")) as [Seat, Seat];
  await mac2.press(updateAgent, agent);
  await pair(mac2, pad2);
  assert.equal(await mayStart(mac2, request), "waiting");
  assert.equal(mac2.identity.isHere(JSON.parse(request.line).to), false);

  const [m3, p3, ph3] = (await seats(t, "Mac3", "iPad3", "iPhone3")) as [Seat, Seat, Seat];
  await p3.press(updateAgent, agent);
  await pair(m3, p3, ph3);
  const vault = new Map(m3.disk.data);
  await m3.press(removeDevice, { key: ph3.host.key! });
  const local = new Map(m3.local.data);
  await m3.orbit.close();
  m3.disk.data = vault;
  m3.local.data = new Map([...local].filter(([path]) => path.includes("device.identity.known")));
  await m3.open();
  await meet(m3, p3);
  assert.equal(await mayStart(p3, await ph3.ask(p3)), "stopped");
});

test("starting anew keeps my words and refuses a change of person without altering my key, links or removals", { tags: ["identity.trust", "identity.devices"] }, async t => {
  const [mac, pad] = (await seats(t, "Mac", "iPad")) as [Seat, Seat];
  await mac.press(updateAgent, agent);
  await pad.press(updateAgent, agent);
  await pair(mac, pad);
  const before = { key: pad.host.key!, id: pad.host.id };
  const req = await pad.ask(mac);
  await mac.press(removeDevice, { key: before.key });
  await meet(mac, pad);
  await pad.press(renewDevice, { before: "me" });
  assert.notEqual(pad.host.key, before.key);
  await pad.restart();
  await meet(mac, pad);
  assert.equal(pad.identity.byline({ by: { person: pad.person }, device: before.id }).you, true);
  assert.equal(await mayStart(mac, req), "gone");
  assert.equal(await mayStart(mac, await pad.ask(mac)), "waiting");
  assert.equal(await mayStart(pad, await mac.ask(pad)), "off");

  const [a, b] = (await seats(t, "MacA", "iPadB")) as [Seat, Seat];
  await b.press(updateAgent, agent);
  await pair(a, b);
  await b.press(linkRecords, { source: oldName("personal/tasks", "me") });
  await b.press(removeDevice, { key: a.host.key! });
  assert.equal(await b.is(a), "gone");
  const key = b.host.key, person = b.person;
  await b.press(renewDevice, { before: "other" });
  await b.restart();
  assert.notEqual(b.person, person);
  assert.notEqual(b.host.key, key);
  assert.deepEqual(b.renewCalls, ["person"]);
  assert.equal(await b.is(a), "waiting");
  assert.equal(b.identity.byline({ by: { person: "me" }, device: null, old: { from: "personal/tasks" } }).you, false);
});

test("unsigned device trusting a signed Mac still returns empty places()", { tags: ["identity.agents", "identity.devices"] }, async t => {
  const mac = await Seat.at("Mac");
  const phone = await Seat.at("iPhone", { form: "phone", unsigned: true });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    assert.deepEqual(phone.orbit.problems, []);
    await mac.orbit.close();
    await phone.orbit.close();
  });
  await mac.press(updateAgent, agent);
  await meet(mac, phone);
  await phone.press(trustDevice, { key: mac.host.key! });
  assert.equal(await phone.is(mac), "mine");
  assert.deepEqual(phone.identity.places(), []);
});

test("two people (ag-reach / team.md first part): each says yes once, owner's rule decides, owner() answers synchronously, and lost phone stops everywhere", { tags: ["identity.trust", "identity.agents", "identity.remove-device"] }, async t => {
  const [mac, bob, phone] = (await seats(t, "Mac", "ThinkPad", "iPhone")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  assert.equal(await mayStart(mac, await bob.ask(mac), () => true), "waiting");
  for (const key of [bob.host.key!, phone.host.key!]) await mac.press(trustDevice, { key, person: bob.person });
  await bob.press(trustDevice, { key: mac.host.key!, person: mac.person });
  await bob.press(trustDevice, { key: phone.host.key! });
  await phone.press(trustDevice, { key: bob.host.key! });
  await phone.press(trustDevice, { key: mac.host.key!, person: mac.person });
  await meet(mac, bob, phone);

  const asked = await bob.ask(mac);
  const rule = (person: string) => person === bob.person;
  assert.deepEqual([await mayStart(mac, asked), await mayStart(mac, asked, rule)], ["rule", "start"]);
  assert.equal(await mayStart(mac, await phone.ask(mac), rule), "start");
  assert.deepEqual(mac.identity.owner(bob.host.key!), {
    key: bob.host.key!,
    device: bob.host.id,
    person: bob.person,
    mine: false,
    name: "ThinkPad",
    standing: "alive",
  });
  assert.deepEqual(bob.identity.places().map(p => [p.on, p.mine]), [["Mac", false]]);
  assert.equal(mac.identity.author({ by: { person: phone.person }, device: phone.host.id }), bob.person);
  assert.deepEqual(mac.identity.mine(), [mac.person]);

  await bob.press(removeDevice, { key: phone.host.key! });
  await meet(mac, bob);
  assert.equal(await mayStart(mac, await phone.ask(mac), rule), "stopped");
  assert.equal(mac.identity.owner(phone.host.key!)?.standing, "stopped");

  await mac.press(removeDevice, { key: bob.host.key! });
  assert.equal(await mayStart(mac, asked, rule), "gone");
  assert.equal(mac.identity.author({ by: { person: bob.person }, device: bob.host.id }), null, "a device removed here writes no more");
});

test("a flood of 1,001 valid signed cards never breaks getIdentity or listDevices", { tags: ["identity.devices"] }, async t => {
  const [mac, pad] = (await seats(t, "Mac", "iPad")) as [Seat, Seat];
  await yes(mac, pad);
  await meet(mac, pad);

  const changes = [];
  for (let i = 0; i < 1001; i++) {
    const fake = await thisDeviceOf(projection());
    const fakeCard = {
      n: 1,
      key: fake.key!,
      device: fake.id,
      person: `p-flood-${i}`,
      name: `Flood ${i}`,
      form: "computer",
      called: "",
      agents: [],
      knows: [],
      gone: [],
    };
    const signed = await fake.sign("identity", JSON.stringify(fakeCard));
    changes.push({ in: devices.id, id: signed.key, made: true as const, seen: [], set: { line: signed.line, signature: signed.signature } });
  }
  for (let i = 0; i < changes.length; i += 100) {
    await mac.orbit.store.commit({ by: { person: mac.person }, via: "window", op: "identity.set-device", do: changes.slice(i, i + 100) });
  }
  await mac.rest();

  const info = (await mac.orbit.me.call(getIdentity, {})).out;
  assert.equal(info.waiting, 1000);
  const rows = (await mac.orbit.me.call(listDevices, {})).out;
  assert.equal(rows.length, 1000);
  assert.equal(rows.some(r => r.source === mac.host.key && r.is === "this"), true);
  assert.equal(rows.some(r => r.source === pad.host.key && r.is === "mine"), true);
});

test("astra review: removing a device lifts none of its stops, a recovered removal survives same-owner renewal, equal-number offline rename keeps switch-off, copied local list on fresh host starts empty, waiting shows peer stops, and renewal emits identityChanged", { tags: ["identity.remove-device", "identity.trust", "identity.agents"] }, async t => {
  const [mac, pad, phone] = (await seats(t, "Mac", "Tablet", "Phone")) as [Seat, Seat, Seat];
  await mac.press(updateAgent, agent);
  await pair(mac, pad, phone);
  await phone.press(removeDevice, { key: pad.host.key! });
  await meet(mac, phone);
  assert.equal(await mac.is(pad), "stopped");
  const beforeRemoveLocal = new Map(mac.local.data);
  await mac.press(removeDevice, { key: phone.host.key! });
  assert.equal(await mac.is(pad), "stopped");

  const afterRemoveDisk = new Map(mac.disk.data);
  await mac.orbit.close();
  mac.local.data = new Map(beforeRemoveLocal);
  mac.disk.data = new Map(afterRemoveDisk);
  await mac.open();
  await mac.press(confirmDevice, {});
  assert.equal(await mac.is(phone), "gone");
  assert.equal(await mac.is(pad), "stopped", "what the phone had said stays until a hand answers it");

  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  assert.equal(await mac.is(phone), "gone", "recovered removal survives same-owner renewal");
  const renewedCard = JSON.parse(mac.orbit.me.get(devices, mac.host.key!)!.line);
  assert.equal(renewedCard.gone.includes(phone.host.key!), true);

  const [rMac, rPad] = (await seats(t, "RestoreMac", "RestorePad")) as [Seat, Seat];
  await rMac.press(updateAgent, agent);
  await pair(rMac, rPad);
  const savedLocal = new Map(rMac.local.data);
  const savedDisk = new Map(rMac.disk.data);
  await rMac.press(updateAgent, { ...agent, answers: false });
  const switchedOffDisk = new Map(rMac.disk.data);
  await rMac.orbit.close();
  rMac.local.data = new Map(savedLocal);
  rMac.disk.data = new Map(savedDisk);
  await rMac.open();
  await rMac.press(update, { device: "OfflineRename" });
  await rMac.orbit.close();
  rMac.disk.data = new Map(switchedOffDisk);
  await rMac.open();
  assert.equal(rMac.identity.here().restoredConflict, true);
  assert.equal(rMac.identity.answers("alphaino"), false, "equal-number offline rename does not overwrite published switch-off");
  const reconciledCard = JSON.parse(rMac.orbit.me.get(devices, rMac.host.key!)!.line);
  assert.equal(reconciledCard.agents[0].answers, false);

  const fresh = await Seat.at("FreshMac");
  t.after(() => fresh.orbit.close());
  await fresh.orbit.close();
  fresh.disk.data = new Map(savedDisk);
  fresh.local.data = new Map(savedLocal);
  await fresh.open();
  assert.equal(await fresh.is(rPad), "waiting", "copied local data on a fresh host with a new person never inherits approvals");
  assert.equal(fresh.identity.answers("alphaino"), false);
  const freshCard = JSON.parse(fresh.orbit.me.get(devices, fresh.host.key!)!.line);
  assert.equal(freshCard.knows.length, 0);

  const [alice, bob, bobPhone] = (await seats(t, "Alice2", "Bob2", "BobPhone2")) as [Seat, Seat, Seat];
  await alice.press(trustDevice, { key: bob.host.key!, person: bob.person });
  await bob.press(trustDevice, { key: bobPhone.host.key! });
  await meet(alice, bob, bobPhone);
  await bob.press(removeDevice, { key: bobPhone.host.key! });
  await meet(bob, alice);
  const bobPhoneRow = (await alice.devices()).find(row => row.source === bobPhone.host.key!);
  assert.ok(bobPhoneRow?.stoppedBy.includes(bob.host.key!), "waiting row surfaces Bob's stop on Bob's second device");

  let renewalSignals = 0;
  alice.orbit.me.on(identityChanged, () => { renewalSignals += 1; });
  await alice.press(renewDevice, { before: "me" });
  assert.ok(renewalSignals > 0, "identityChanged fires before renewal restart");
});

const snapshot = (seat: Seat) => ({ disk: new Map(seat.disk.data), local: new Map(seat.local.data) });

async function restore(seat: Seat, state: ReturnType<typeof snapshot>, renewOnCopy = false) {
  await seat.orbit.close();
  seat.disk.data = new Map(state.disk);
  seat.local.data = new Map(state.local);
  await seat.open({ renewOnCopy });
}

const published = (seat: Seat, of = seat) => seat.orbit.me.get(devices, of.host.key!)!;

const withoutNewFields = (data: string) => data.split("\n").map(line => line && JSON.stringify(JSON.parse(line, (_, value) =>
  Array.isArray(value) ? value.filter(one => !Array.isArray(one) || typeof one[0] !== "string" || !/^(home|agents|heard)\b/.test(one[0])) : value))).join("\n");

test("a tablet that first sees both branches of a restored Mac uses every signed removal and switch, even behind two renames", { tags: ["identity.remove-device", "identity.agents", "identity.devices"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  await pair(mac, pad, phone);
  await mac.press(updateAgent, agent);
  await pad.press(updateAgent, agent);
  await meet(mac, pad, phone);
  const saved = snapshot(mac), before = snapshot(pad);
  const request = await phone.ask(pad);
  assert.equal(await mayStart(pad, request), "start");
  assert.ok(pad.identity.places().some(place => place.key === mac.host.key));

  await mac.press(removeDevice, { key: phone.host.key! });
  await mac.press(updateAgent, { ...agent, answers: false });
  const withdrawn = published(mac), stopped = snapshot(mac);
  await restore(mac, saved);
  await mac.press(update, { device: "Laptop" });
  await mac.press(update, { called: "Ada" });
  await mac.press(updateAgent, { agent: agent.agent, name: "Renamed" });
  const renamed = published(mac), local = snapshot(mac);
  const disk = new Map([...stopped.disk, ...local.disk]);
  await restore(pad, { ...before, disk });
  assert.equal(await pad.is(phone), "stopped");
  assert.equal(await mayStart(pad, request), "stopped");
  assert.equal(pad.identity.places().some(place => place.key === mac.host.key), false);
  assert.equal((await pad.orbit.me.call(listAgents, {})).out.some(place => place.key === mac.host.key), false);
  const row = (await pad.devices()).find(one => one.source === phone.host.key)!;
  assert.equal(row.elsewhere.find(one => one.source === mac.host.key)?.state, "stopped");
  await pad.restart();
  assert.equal(await mayStart(pad, request), "stopped");

  await restore(mac, { ...local, disk });
  assert.equal(await mac.is(phone), "gone");
  assert.equal(mac.identity.answers(agent.agent), false);
  assert.equal(mac.identity.here().agents[0]!.answers, false);
  await mac.press(confirmDevice, {});
  const settled = JSON.parse(published(mac).line);
  assert.deepEqual(settled.settles, [withdrawn.signature, renamed.signature].sort());
  assert.equal(settled.agents[0].answers, false);
  await mac.press(updateAgent, agent);
  await meet(mac, pad);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "start");
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone");
  assert.ok(pad.identity.places().some(place => place.key === mac.host.key));
});

for (const during of ["open", "sync"]) {
  test(`a whole local backup renewed during ${during} inherits no answers, even for the same person`, { tags: ["identity.trust", "identity.agents", "identity.devices"] }, async t => {
    const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
    await pair(mac, pad);
    await mac.press(updateAgent, agent);
    const saved = snapshot(mac), old = mac.host.key, person = mac.person;
    await mac.press(removeDevice, { key: pad.host.key! });
    const stopped = snapshot(mac);
    await restore(mac, during === "open" ? { ...saved, disk: stopped.disk } : saved, true);
    if (during === "sync") {
      for (const [path, data] of stopped.disk) mac.disk.data.set(path, data);
      mac.disk.notify();
      await mac.rest();
    }
    assert.deepEqual(mac.renewCalls, ["copied"]);
    assert.notEqual(mac.host.key, old);
    assert.equal(mac.identity.answers(agent.agent), false);
    assert.equal(mac.identity.owner(pad.host.key!), null);
    await mac.restart();
    assert.equal(mac.person, person);
    assert.equal(await mac.is(pad), "waiting");
    assert.deepEqual(JSON.parse(published(mac).line).knows, []);
    await mac.press(updateAgent, agent);
    assert.equal(await mayStart(mac, await pad.ask(mac)), "waiting");
    await yes(mac, pad);
    await mac.restart();
    assert.equal(await mayStart(mac, await pad.ask(mac)), "start");
  });
}

async function loseMiddleFile(mac: Seat) {
  const before = new Set(mac.disk.data.keys());
  await mac.press(update, { device: "Work Mac" });
  const middle = [...mac.disk.data.keys()].filter(path => !before.has(path));
  await mac.press(update, { device: "Desk Mac" });
  await mac.orbit.close();
  for (const path of middle) mac.disk.data.delete(path);
  await mac.open();
  assert.ok(published(mac).$.open.some(one => one.is === "incomplete"));
}

const forge = (mac: Seat, by: Seat) =>
  smuggle(by, mac.host.key!, { line: published(by, mac).line.replace("Mac", "Mäc"), signature: published(by, mac).signature });

test("starting anew keeps the list beside a version nobody can check, and begins empty with a warning when an own file is missing", { tags: ["identity.trust", "identity.devices"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await forge(mac, mac);
  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  assert.deepEqual([await mac.is(pad), mac.identity.here().restoredConflict], ["mine", false]);

  await loseMiddleFile(mac);
  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  assert.deepEqual([await mac.is(pad), mac.identity.here().restoredConflict], ["waiting", true]);
  assert.deepEqual(JSON.parse(published(mac).line).knows, []);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "waiting");
});

const unsettled: Readonly<Record<string, (mac: Seat, phone: Seat) => Promise<unknown>>> = {
  "while two versions of its card stand side by side": async mac => {
    const before = snapshot(mac);
    await mac.press(update, { device: "Work Mac" });
    const newer = snapshot(mac);
    await restore(mac, before);
    await mac.press(update, { device: "Desk Mac" });
    await restore(mac, { ...snapshot(mac), disk: new Map([...newer.disk, ...mac.disk.data]) });
    assert.equal(mac.identity.here().restoredConflict, true);
  },
  "after its memory was put back": async mac => {
    const { local } = snapshot(mac);
    await mac.press(update, { device: "Work Mac" });
    await restore(mac, { ...snapshot(mac), local });
    assert.equal(mac.identity.here().restoredConflict, true);
  },
  "under a version nobody can check": forge,
  "beside a version nobody can check": async (mac, phone) => {
    await mac.press(update, { device: "Work Mac" });
    await forge(mac, phone);
  },
  "with one of its own files lost": loseMiddleFile,
};
for (const [state, unsettle] of Object.entries(unsettled)) {
  test(`a removal and a switch-off leave the Mac at once ${state}`, { tags: ["identity.remove-device", "identity.agents"] }, async t => {
    const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
    await pair(mac, pad, phone);
    await mac.press(updateAgent, agent);
    await pad.press(updateAgent, agent);
    await meet(mac, pad, phone);
    const offers = () => pad.identity.places().some(place => place.key === mac.host.key);
    await unsettle(mac, phone);
    await meet(mac, pad, phone);
    assert.equal(offers(), mac.identity.answers(agent.agent), "the iPad offers what answers");
    await mac.press(removeDevice, { key: phone.host.key! });
    await meet(mac, pad);
    assert.equal(await mayStart(pad, await phone.ask(pad)), "stopped");
    await mac.press(confirmDevice, {});
    await meet(mac, pad);
    assert.equal(offers(), true);
    await unsettle(mac, phone);
    await mac.press(updateAgent, { ...agent, answers: false });
    await meet(mac, pad);
    assert.equal(offers(), false);
  });
}

const farewells: Readonly<Record<string, (mini: Seat, mac: Seat) => Promise<unknown>>> = {
  removed: (mini, mac) => mini.press(removeDevice, { key: mac.host.key! }),
  "started anew": async (mini, mac) => {
    const key = mac.host.key!;
    await mac.press(renewDevice, { before: "me" });
    await mac.restart();
    await meet(mac, mini);
    await yes(mini, mac);
    await mini.press(removeDevice, { key });
  },
};
for (const [how, end] of Object.entries(farewells)) {
  test(`the phone that a Mac had removed stays stopped at the mini after the Mac was ${how}, until a hand there says still mine`, { tags: ["identity.remove-device", "identity.trust"] }, async t => {
    const [mac, mini, pad, phone] = await seats(t, "Mac", "Mac mini", "iPad", "iPhone") as [Seat, Seat, Seat, Seat];
    await pair(mac, mini, phone);
    await pair(mini, pad, phone);
    await mini.press(updateAgent, agent);
    const before = snapshot(mini), key = mac.host.key!;
    await mac.press(removeDevice, { key: phone.host.key! });
    await meet(mac, mini);
    await end(mini, mac);
    assert.equal(await mayStart(mini, await phone.ask(mini)), "stopped");
    await meet(mini, pad);
    assert.equal(await pad.is(phone), "stopped", "the iPad knows only the mini and hears it there");
    await restore(mini, { ...snapshot(mini), local: before.local });
    assert.equal(await mini.is(phone), "stopped", "the card of the mini remembers it");
    const { stoppedBy } = (await mini.devices()).find(row => row.source === phone.host.key)!;
    assert.ok(stoppedBy.includes(key));
    await mini.press(trustDevice, { key: phone.host.key!, seen: stoppedBy });
    await meet(mini, pad);
    assert.deepEqual([await mini.is(phone), await pad.is(phone)], ["mine", "stopped"]);
  });
}

test("an old accusation that a late device repeats costs no second press, and a removal by its own hand still counts", { tags: ["identity.remove-device", "identity.trust"] }, async t => {
  const [mac, mini, pad, phone] = await seats(t, "Mac", "Mac mini", "iPad", "iPhone") as [Seat, Seat, Seat, Seat];
  await pair(mac, mini, pad, phone);
  await phone.press(removeDevice, { key: pad.host.key! });
  await meet(mac, phone);
  assert.equal(await mac.is(pad), "stopped");
  await mac.press(trustDevice, { key: pad.host.key!, seen: [phone.host.key!] });
  await meet(mac, mini, phone);
  assert.deepEqual([await mac.is(pad), await mini.is(pad)], ["mine", "stopped"]);
  await mini.press(removeDevice, { key: pad.host.key! });
  await meet(mac, mini);
  assert.deepEqual((await mac.devices()).find(row => row.source === pad.host.key)!.stoppedBy, [mini.host.key]);
});

test("starting anew before the sync has finished keeps the typed names and still takes in what the former key had removed", { tags: ["identity.trust", "identity.remove-device", "identity.agents"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  await pair(mac, pad, phone);
  await mac.press(update, { device: "Desk Mac", called: "Ada" });
  await mac.press(updateAgent, { ...agent, name: "Ben" });
  const backup = snapshot(mac);
  await mac.press(removeDevice, { key: phone.host.key! });
  const newer = new Map(mac.disk.data);
  await restore(mac, backup);
  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  const { name, called, agents } = mac.identity.here();
  assert.deepEqual([name, called, agents], ["Desk Mac", "Ada", [{ id: agent.agent, name: "Ben", answers: false }]]);
  await mac.press(updateAgent, agent);
  for (const [path, data] of newer) mac.disk.data.set(path, data);
  mac.disk.notify();
  await mac.rest();
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone");
  assert.equal(await mayStart(mac, await pad.ask(mac)), "start");
});

test("from the press on start anew until Orbit has opened again this session writes and signs nothing about devices", { tags: ["identity.trust", "identity.devices"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await mac.press(update, { device: "Desk Mac" });
  await mac.press(renewDevice, { before: "me" });
  const key = mac.host.key!, list = () => [...mac.local.data].filter(([path]) => path.includes(known.id));
  const before = list();
  await pad.press(update, { device: "Pad" });
  await meet(mac, pad);
  assert.equal(mac.orbit.me.get(devices, key), undefined);
  assert.deepEqual([mac.identity.here().name, mac.identity.owner(pad.host.key!)], ["Desk Mac", null]);
  await assert.rejects(mac.press(update, { device: "Late" }), refused("over"));
  assert.deepEqual(list(), before);
  await mac.restart();
  assert.equal(mac.identity.here().restoredConflict, false);
  await meet(mac, pad);
  await yes(pad, mac);
  await pad.press(updateAgent, agent);
  assert.equal(await mayStart(pad, await mac.ask(pad)), "start");
});

test("returning from an unsigned build restores only this signed device’s self flag and keeps its removals", { tags: ["identity.devices", "identity.remove-device"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await mac.press(removeDevice, { key: pad.host.key! });
  const key = mac.host.key!, path = "kernel/device." + known.id;
  const before = mac.orbit.me.get(known, key)!;
  assert.equal(before.self, true);
  await mac.orbit.close();
  const image = JSON.parse(mac.local.data.get(path)!, (_, value) => {
    if (Array.isArray(value) && value[0] === "self") for (const [, head] of value[1]) head.value = false;
    return value;
  });
  mac.local.data.set(path, JSON.stringify(image));
  await mac.open();
  const after = mac.orbit.me.get(known, key)!;
  assert.equal(after.self, true);
  assert.deepEqual({ ...after, $: null }, { ...before, $: null });
  assert.equal(mac.orbit.me.get(known, pad.host.key!)?.self, false);
  assert.equal(await mac.is(pad), "gone");
  await mac.restart();
  assert.equal(mac.orbit.me.get(known, key)?.$.revision, after.$.revision);
});

test("names and old answers from a package that could not sign are taken over, and no right with them", { tags: ["identity.me", "identity.writer", "identity.devices"] }, async t => {
  const old = await Seat.at("Mac", { unsigned: true });
  await old.press(update, { device: "Desk Mac", called: "Ada" });
  await old.press(updateAgent, { ...agent, name: "Ben" });
  await old.press(linkRecords, { source: oldName("personal/tasks", "me") });
  await old.orbit.close();
  const before = [...old.local.data].map(([path, data]) => [path, path.includes(known.id) ? withoutNewFields(data) : data] as const);
  for (const unsigned of [true, false]) {
    const mac = unsigned ? old : await Seat.at("Mac");
    if (!unsigned) await mac.orbit.close();
    await mac.secrets.write(new Map([["person", old.person]]));
    mac.local.data = new Map(before);
    mac.disk.data = new Map(old.disk.data);
    await mac.open();
    t.after(() => mac.orbit.close());
    const { name, called, agents } = mac.identity.here();
    assert.deepEqual([name, called, agents.map(one => one.name)], ["Desk Mac", "Ada", ["Ben"]], String(unsigned));
    assert.equal(mac.identity.byline({ by: { person: "me" }, device: null, old: { from: "personal/tasks" } }).you, true);
    assert.deepEqual([mac.identity.answers(agent.agent), (await mac.devices()).length], [false, 1]);
  }
});

test("a trusted device that calls hundreds of unknown keys gone makes nobody deaf", { tags: ["identity.remove-device", "identity.trust"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  await pair(mac, pad, phone);
  const strangers = () => Array.from({ length: 300 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"));
  for (const gone of [strangers(), strangers()]) {
    const card = JSON.parse(published(phone).line);
    const { line, signature } = await phone.host.sign("identity", JSON.stringify({ ...card, n: card.n + 1, gone }));
    await smuggle(phone, phone.host.key!, { line, signature });
    await meet(mac, phone);
  }
  await pad.press(removeDevice, { key: phone.host.key! });
  await meet(mac, pad);
  assert.equal(await mac.is(phone), "stopped");
  await mac.press(update, { device: "Desk Mac" });
  assert.equal(mac.identity.here().name, "Desk Mac");
});

test("a card of equal number switches no agent on again, and a caller of somebody else changes nothing in the list", { tags: ["identity.agents", "identity.trust"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await mac.press(updateAgent, agent);
  await meet(mac, pad);
  const saved = snapshot(mac);
  await mac.press(updateAgent, { ...agent, answers: false });
  await meet(mac, pad);
  await restore(mac, saved);
  await mac.press(update, { device: "Laptop" });
  await restore(pad, { ...snapshot(pad), disk: new Map(mac.disk.data) });
  assert.deepEqual(pad.identity.places(), []);

  await mac.press(update, { device: "Desk Mac" });
  await pad.orbit.close();
  pad.disk.data = new Map(mac.disk.data);
  await pad.open({ settle: false });
  await pad.orbit.as({ person: "bob" }, "command-line").call(updateKnown, {});
  await pad.rest();
  assert.equal(await pad.is(mac), "mine");
});

test("starting anew as myself reads the hidden removal before keeping my tablet, and never reuses a backup from before that press", { tags: ["identity.trust", "identity.remove-device", "identity.agents"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  await pair(mac, pad, phone);
  await mac.press(updateAgent, agent);
  const backup = snapshot(mac);
  await mac.press(removeDevice, { key: phone.host.key! });
  const stopped = snapshot(mac);
  await restore(mac, backup);
  await mac.press(update, { device: "Laptop" });
  await mac.press(update, { called: "Ada" });
  const disk = new Map([...stopped.disk, ...mac.disk.data]);
  await restore(mac, { ...snapshot(mac), disk });
  const previous = mac.host.key;
  assert.equal(mac.identity.here().restoredConflict, true);
  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  assert.equal(mac.host.previous, previous);
  assert.equal(await mac.is(phone), "gone");
  assert.equal(await mac.is(pad), "mine");
  assert.equal(mac.identity.vouches(phone.host.key!, phone.host.id, phone.person), false);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "off");
  await mac.press(updateAgent, agent);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "start");
  assert.equal(await mayStart(mac, await phone.ask(mac)), "gone");
  await restore(mac, { ...snapshot(mac), local: backup.local });
  assert.equal(await mac.is(pad), "waiting");
  assert.equal(mac.identity.here().restoredConflict, true);
  assert.equal(await mayStart(mac, await pad.ask(mac)), "waiting");
});

test("a returning owner recognises the retired Mac by name and links its writing without restoring its rights", { tags: ["identity.trust", "identity.writer"] }, async t => {
  const [mac, phone] = await seats(t, "Mac", "iPhone") as [Seat, Seat];
  await pair(mac, phone);
  const person = mac.person, source = mac.host.key!, wrote = { by: { person }, device: mac.host.id };
  const oldList = new Map(mac.local.data), request = await mac.ask(phone);
  await mac.host.renew("person");
  await mac.restart();
  assert.notEqual(mac.person, person);
  assert.equal(mac.identity.byline(wrote).name, "Mac");
  assert.equal(mac.identity.byline(wrote).you, false);
  await mac.orbit.close();
  await mac.host.renew("team");
  await mac.secrets.write(new Map([["person", person]]));
  mac.local.data = oldList;
  await mac.open();
  assert.equal(mac.person, person);
  assert.equal(mac.identity.byline(wrote).name, "Mac");
  assert.equal(mac.identity.byline(wrote).you, false);
  assert.equal(await mac.is(phone), "waiting");
  await mac.press(linkRecords, { source });
  assert.equal(mac.identity.byline(wrote).you, true);
  assert.equal(mac.identity.author(wrote), null);
  assert.deepEqual(await mac.identity.verify("delivery", request), { ok: false, why: "waiting" });
});

test("automatic device name follows the window language until explicitly renamed, while supplied or legacy names stay fixed", { tags: ["identity.devices"] }, async t => {
  const auto = await Seat.at("", { language: "en" });
  const supplied = await Seat.at("This computer", { language: "en" });
  t.after(async () => {
    await auto.orbit.close();
    await supplied.orbit.close();
  });

  assert.equal(auto.identity.here().name, "This computer");
  await auto.orbit.close();
  auto.language = "zh";
  await auto.open();
  assert.equal(auto.identity.here().name, "这台电脑", "generated default localizes after language change");

  await auto.press(update, { device: "这台电脑" });
  await auto.orbit.close();
  auto.language = "en";
  await auto.open();
  assert.equal(auto.identity.here().name, "这台电脑", "explicit rename even matching a default stays fixed");

  assert.equal(supplied.identity.here().name, "This computer");
  await supplied.orbit.close();
  supplied.language = "zh";
  await supplied.open();
  assert.equal(supplied.identity.here().name, "This computer", "supplied name stays fixed across language changes");
});

test("a trusted device can’t be unlinked: removal is the way, and it outlives a restored memory", { tags: ["identity.trust"] }, async t => {
  const [mac, pad] = (await seats(t, "Mac", "iPad")) as [Seat, Seat];
  await mac.press(updateAgent, agent);
  await pair(mac, pad);
  const request = await pad.ask(mac);
  assert.equal(await mayStart(mac, request), "start");
  await assert.rejects(mac.press(unlinkRecords, { source: pad.host.key! }), refused("trusted"));
  const localBackup = new Map(mac.local.data);
  await mac.press(removeDevice, { key: pad.host.key! });
  await meet(mac, pad);
  await mac.orbit.close();
  mac.local.data = new Map(localBackup);
  await mac.open();
  await mac.press(confirmDevice, { seen: mac.identity.here().stoppedKeys });
  assert.notEqual(await mayStart(mac, request), "start");
});
