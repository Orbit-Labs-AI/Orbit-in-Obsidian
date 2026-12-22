"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPageHost } = require("./helpers/page-host.cjs");

const old = "33333333-3333-4333-8333-333333333333", other = "22222222-2222-4222-8222-222222222222";
const ago = days => Date.now() - days * 864e5;
const supported = "0.0.9+2026.10.29", legacy = "0.0.5+2026.10.27";

function devices(t, layout, registrations) {
  const h = createPageHost({ actor: "carol", members: ["bob", "carol"] });
  t.after(() => h.extension.dispose());
  const { setLayout, place } = h.load("orbit-collab-core/store-layout.js");
  setLayout(layout);
  for (const [device, build, days] of registrations) {
    const at = new Date(ago(days)).toISOString();
    h.disk.set(place("devices") + "/bob--" + device + ".json", JSON.stringify({ schema: 1, login: "bob", device, build, decisionFormat: 2, at }));
  }
  const activity = (device, days, login = "bob") => {
    const body = { schema: 1, login, device, namespace: "notify", entries: { old: [true, ago(60)], visit: [true, ago(days)] } };
    h.disk.set(place("accounts") + "/bob/notify--" + device + ".json", JSON.stringify(body));
  };
  const { readDevicesState } = h.load("orbit-identity/src/team-admin.js");
  const identity = h.load("orbit-identity/src/plugin.js").prototype;
  const scan = async () => {
    await readDevicesState(h.plugin);
    assert.equal(h.issues.devices, undefined);
    return identity.storeReadiness.call(h.plugin);
  };
  return { ...h, place, activity, scan };
}

test("shared clean-up keeps snapshots for a device still in use long after its last build change", async t => {
  const h = devices(t, 2, [[old, supported, 40]]);
  h.disk.set(h.place("index") + "/bob.json", "{}");
  const action = async () => (await h.request("maintenance.clean", { dryRun: true, shared: true })).items.find(i => i.what === "dead-index").action;
  h.activity(old, 35);
  await h.scan();
  assert.equal(await action(), "delete");
  h.activity(old, 1);
  assert.equal(await action(), "wait");
});

test("a recent account entry keeps only its own legacy device in the migration check", async t => {
  const h = devices(t, 1, [[old, legacy, 40], [other, supported, 1]]);
  h.activity(other, 1);
  h.activity(old, 1, "alice");
  assert.ok((await h.scan()).ready.includes("bob"));
  h.activity(old, 38);
  assert.ok((await h.scan()).ready.includes("bob"));
  h.activity(old, 1);
  const result = await h.scan();
  assert.ok(result.waiting.includes("bob"));
  assert.deepEqual(result.devices.map(d => d.device), [old.slice(0, 8)]);
});

test("the 180-day cleanup never removes a device with newer entries even when file timestamps look old", async t => {
  const h = devices(t, 2, [[old, supported, 200]]);
  h.activity(old, 45);
  await h.scan();
  const items = (await h.request("maintenance.clean", { dryRun: true, shared: true })).items;
  assert.ok(!items.some(i => i.what === "silent-device"));
});

test("a member keeps proof of layout support even when their only build is older than a month", async t => {
  const h = devices(t, 1, [[other, supported, 40]]);
  const result = await h.scan();
  assert.deepEqual(result.ready, ["bob"]);
  assert.deepEqual(result.members.find(m => m.login === "bob").builds, [supported]);
  assert.deepEqual(result.waiting, ["carol"]);
});

test("a device whose account activity cannot be read still holds the clean-up back", async t => {
  const h = devices(t, 2, [[old, supported, 40]]);
  h.disk.set(h.place("index") + "/bob.json", "{}");
  h.disk.set(h.place("accounts") + "/bob/notify--" + old + ".json", "<<<<<<< HEAD");
  await h.scan();
  const items = (await h.request("maintenance.clean", { dryRun: true, shared: true })).items;
  assert.equal(items.find(i => i.what === "dead-index").action, "wait");
});
