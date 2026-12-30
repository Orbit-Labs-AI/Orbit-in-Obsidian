import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { getIdentity, linkRecords, listAgents, listDevices, removeDevice, trustDevice, unlinkRecords, updateAgent } from "../../../src/contracts/identity.ts";
import { pageSays, type PageSays } from "../../../src/modules/identity/page.ts";
import { W } from "../../../src/modules/identity/words.ts";
import { device as deviceOf } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { mayStart, meet, Seat } from "./seats.ts";

async function seat(t: TestContext, name: string): Promise<Seat> {
  const one = await Seat.at(name, { team: true, signedLog: true });
  t.after(() => one.orbit.close());
  return one;
}
async function page({ orbit: { me } }: Seat, ledTo?: string): Promise<PageSays> {
  const [info, rows, places] = await Promise.all([me.call(getIdentity, {}), me.call(listDevices, {}), me.call(listAgents, {})]);
  return pageSays(info.out, rows.out, places.out, undefined, ledTo);
}
async function anew(at: Seat, why: "copied" | "person"): Promise<{ readonly key: string; readonly device: string }> {
  const before = { key: at.host.key!, device: at.host.id };
  await at.orbit.close();
  await at.host.renew(why);
  await at.open();
  assert.notEqual(at.host.key, before.key);
  return before;
}
const asked = (now: PageSays) => [now.asks?.source ?? null, now.asks?.remembered ?? null, now.bars.map(({ text }) => text)];
const earlier = (now: PageSays) => now.earlier.map(({ row, linked, beside }) => [row.source, linked, beside]);

test("whose device was started anew because of a copy confirms the former one in the one question, and can take it back", { tags: ["identity.trust", "identity.writer"] }, async t => {
  const mac = await seat(t, "Mac"), former = await anew(mac, "copied");
  const counts = () => mac.identity.vouches(former.key, former.device, mac.person);
  assert.deepEqual(asked(await page(mac)), [former.key, true, [W.rememberedBar]]);
  assert.equal(counts(), false, "nothing holds before he has answered");

  await mac.press(trustDevice, { key: former.key });
  await mac.press(trustDevice, { key: former.key });
  let now = await page(mac);
  assert.deepEqual(asked(now), [null, null, []], "it asks once, also when he pressed twice");
  assert.deepEqual(earlier(now), [[former.key, true, W.rememberedConfirmed]]);
  assert.deepEqual(now.devices.map(({ row }) => row.is), ["this"], "a former key is no other device");
  assert.equal(counts(), true);

  await assert.rejects(async () => { await mac.orbit.as({ person: mac.person, agent: { id: "helper" } }, "agent").call(unlinkRecords, { source: former.key }); }, { code: "person-only" });
  await mac.press(unlinkRecords, { source: former.key });
  now = await page(mac);
  assert.deepEqual([asked(now), earlier(now)], [[null, null, []], [[former.key, false, W.rememberedOpen]]]);
  assert.equal(counts(), false, "names and rules are taken back together");
  assert.deepEqual(asked(await page(mac, former.key)), [former.key, true, [W.rememberedBar]], "a link to this device leads to the question again");

  await mac.press(trustDevice, { key: former.key });
  assert.equal(counts(), true);
});

test("an agent can't confirm a former device, and a name alone isn't a right: the person is still asked", { tags: ["identity.trust"] }, async t => {
  const mac = await seat(t, "Mac"), former = await anew(mac, "copied"), agent = mac.orbit.as({ person: mac.person, agent: { id: "helper" } }, "agent");
  await assert.rejects(async () => { await agent.call(trustDevice, { key: former.key }); });
  await mac.press(linkRecords, { source: former.key });
  assert.equal(mac.identity.vouches(former.key, former.device, mac.person), false);
  assert.deepEqual(asked(await page(mac)), [former.key, true, [W.rememberedBar]]);
});

test("a card that only says it is mine is asked about for the name, and the yes gives no right", { tags: ["identity.trust", "identity.writer"] }, async t => {
  const mac = await seat(t, "Mac"), other = await seat(t, "Other");
  await other.orbit.close();
  await other.secrets.write(new Map([["person", mac.person]]));
  await other.open();
  await meet(mac, other);
  const source = other.host.key!;
  assert.deepEqual(asked(await page(mac)), [source, false, [W.newBar]]);
  await mac.press(linkRecords, { source });
  assert.equal(mac.identity.vouches(source, other.host.id, mac.person), false);
  assert.deepEqual(earlier(await page(mac)), [[source, true, W.oldRecordsLinked]]);
});

test("after a change of person on this device a former key gives the name only, also when he comes back", { tags: ["identity.trust"] }, async t => {
  const mac = await seat(t, "Mac"), owner = mac.person, former = await anew(mac, "copied");
  await anew(mac, "person");
  assert.equal((await page(mac)).asks, null);
  await mac.orbit.close();
  await mac.host.renew("team");
  await mac.secrets.write(new Map([["person", owner]]));
  await mac.open();
  const rows = (await mac.devices()).filter(row => row.former);
  assert.ok(rows.some(row => row.source === former.key));
  assert.ok(rows.every(row => !row.remembered));
});

test("a copy that still uses the former key starts no agent here, and what another device of mine removed isn't offered", { tags: ["identity.trust", "identity.agents"] }, async t => {
  const mac = await seat(t, "Mac"), pad = await seat(t, "iPad");
  await pad.orbit.close();
  await pad.secrets.write(new Map([["person", mac.person]]));
  await pad.open();
  await meet(mac, pad);
  await mac.press(trustDevice, { key: pad.host.key! });
  await pad.press(trustDevice, { key: mac.host.key! });
  await meet(mac, pad);
  const other = projection();
  await other.write(await mac.secrets.read(["device"]));
  const copy = await deviceOf(other), source = copy.key!;
  await anew(mac, "copied");
  await mac.press(trustDevice, { key: source });
  await mac.press(updateAgent, { agent: "alphaino", answers: true });
  const request = await copy.sign("delivery", JSON.stringify({ to: { agent: "alphaino", device: mac.host.id, key: mac.host.key }, device: copy.id, by: { person: mac.person }, what: "Start." }));
  assert.equal(mac.identity.vouches(source, copy.id, mac.person), true);
  assert.equal(await mayStart(mac, request), "waiting");
  await mac.press(unlinkRecords, { source });
  await pad.press(removeDevice, { key: source });
  await mac.press(trustDevice, { key: pad.host.key! });
  await meet(mac, pad);
  assert.equal((await mac.devices()).find(row => row.source === source)?.remembered, false);
});
