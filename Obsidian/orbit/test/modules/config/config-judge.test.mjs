import assert from "node:assert/strict";
import { test } from "node:test";
const { contract, implement, setting, whole, updateSettings, settings, Orbit, offer } = await import("../../../src/kernel/index.ts");
const { Device, World } = await import("../../../test/kit/world/world.ts");
const { Hub } = await import("../../../test/kit/world/carriers.ts");

const inert = of => ({ of, load: async () => ({ default: implement(of, () => ({})) }) });
const join = (device, person, role) => {
  const base = device.setup();
  device.setup = () => ({ ...base, person, workspace: { kind: "team", name: "Harbour" },
    environment: { ...base.environment, device: "computer", ...(role ? { role } : {}) } });
  return device;
};
const update = (device, layer, item, value, lock) => device.world.finish(device.orbit.me.call(updateSettings,
  { for: layer, set: { [item.id]: value }, ...(lock === undefined ? {} : { lock }) }));
const sync = async (hub, ...devices) => {
  for (const d of devices) {
    await d.world.finish(hub.meet(d, "sync"));
    await d.world.finish(d.orbit.still());
  }
};

test("A: a sole owner's historic five-dollar cap still applies after joining a team", { tags: ["model.cost-limit"] }, async t => {
  const { monthLimit, modelModule, choose, chooseAccount, status } = await import("../../../src/contracts/model.ts");
  const { workers } = await import("../../../src/contracts/services.ts");
  const { createFakeWorkers } = await import("../../../test/kit/services/workers.ts");
  const { modelHost, listsModels, sampleAccounts, putAccount } = await import("../../../test/kit/models.ts");
  const { googleWork: work, googleOwn: own, neon } = await import("../../../test/modules/model/pi.ts");
  const world = new World(7);
  const older = contract({ id: "model", name: modelModule.name, settings: [{ ...monthLimit, for: "person" }] });
  const d = new Device(world, [inert(older), sampleAccounts]);
  await d.open();
  await update(d, "person", monthLimit, 5);
  assert.equal(d.orbit.me.get(settings, "model@me").values[monthLimit.id], 5);
  await d.close();
  join(d, "ann");
  const end = new AbortController();
  const fake = createFakeWorkers({ signal: end.signal });
  fake.register("alphaino", listsModels);
  const model = { of: modelModule, load: () => import("../../../src/modules/model/index.ts") };
  d.orbit = await world.finish(Orbit.open(d.host(), [model, sampleAccounts], { ...d.setup(), services: [offer(workers, fake.service), modelHost(end.signal, "computer")] }));
  t.after(async () => { await d.close(); end.abort(); });
  assert.equal(d.orbit.me.get(settings, "model@me").values[monthLimit.id], 5);
  const press = (op, input) => world.finish(d.orbit.me.call(op, input, { press: d.orbit.press() }));
  for (const { method, ...one } of [work, own]) await press(putAccount, one);
  await press(choose, { model: neon.model, level: neon.level });
  await press(chooseAccount, { account: work.account });
  const terms = (await world.finish(d.orbit.me.call(status, {}))).out.terms;
  assert.ok(terms);
  assert.equal(terms.month.limit, 5);
});

test("B: an out-of-range value from a previous build has the same last-good fallback live and after restart", { tags: ["config.corrupt-guard"] }, async t => {
  const name = { en: "Width", zh: "宽度" };
  const width = max => setting({ id: "reader.width", feature: "config.corrupt-guard", name, what: name,
    level: "main", for: "team", type: whole(100, max), normal: 600 });
  const older = width(2000), current = width(1200);
  const world = new World(31), hub = new Hub(world);
  const make = (item, person, role) => join(new Device(world, [inert(contract({ id: "reader", name, settings: [item] }))], person), person, role);
  const old = make(older, "lin", "maintainer"), first = make(current, "ann"), second = make(current, "bo");
  for (const d of [old, first, second]) { await d.open(); t.after(() => d.close()); }
  await update(old, "team", older, 880);
  await sync(hub, old, first, second);
  for (const d of [first, second]) assert.equal(d.orbit.me.setting(current), 880);
  await update(old, "team", older, 1600);
  await sync(hub, old, first, second);
  assert.equal(first.orbit.me.setting(current), 880);
  await second.close();
  await second.open();
  assert.equal(second.orbit.me.get(settings, "reader").values[current.id], 1600);
  assert.equal(second.orbit.me.setting(current), first.orbit.me.setting(current));
  await update(old, "team", older, 1700);
  await sync(hub, old, first, second);
  assert.equal(second.orbit.me.setting(current), 880);
  await update(old, "team", older, null);
  await update(old, "team", older, 1800);
  await sync(hub, old, first, second);
  assert.equal(first.orbit.me.setting(current), current.normal);
  await second.close();
  await second.open();
  assert.equal(second.orbit.me.setting(current), current.normal);
});

const { appearanceState, config, keepOwnAppearance, sharedObsidian } = await import("../../../src/contracts/config.ts");
const { maintainers: maintainersPoint } = await import("../../../src/contracts/maintainers.ts");
const { ObsidianConfigSync, shareObsidianHandler, saveAppearanceStateHandler, revertAppearanceHandler } =
  await import("../../../src/modules/config/obsidian-shared.ts");
const configModule = { of: config, load: async () => ({ default: implement(config, () => ({
  operations: {
    open: async () => {}, beginStart: () => ({ show: false, again: false, settings: [] }), finishStart: () => {},
    shareObsidian: shareObsidianHandler, saveAppearanceState: saveAppearanceStateHandler, revertAppearance: revertAppearanceHandler,
  }, gives: { "config.shared": () => {}, "config.revert-appearance": () => {} },
})) }) };
const guardAuthority = {
  maintains: person => person === "lin",
  maintained: wrote => wrote.by?.person === "lin",
  people: () => ["lin"],
  administrator: () => "lin",
  watch: () => () => {},
};
const guardContract = contract({
  id: "guard", name: { en: "Guard", zh: "Guard" }, what: { en: "Guard", zh: "Guard" },
  gives: [{ to: maintainersPoint, id: "guard.maintainers", feature: "guard.maintainer-chain", data: {} }],
});
const guardModule = { of: guardContract, load: async () => ({ default: implement(guardContract, () => ({ gives: { "guard.maintainers": guardAuthority } })) }) };
async function pair(t) {
  const world = new World(21), hub = new Hub(world);
  const make = async (person, role) => {
    const d = join(new Device(world, [guardModule, configModule], person), person, role);
    await d.open();
    const data = new Map();
    const files = { configDir: ".obsidian", read: async p => data.get(p), write: async (p,v) => { data.set(p,v); },
      remove: async p => { data.delete(p); }, list: async () => [...data.keys()] };
    const service = new ObsidianConfigSync({ stay: d.orbit.me, files, role: () => role ?? "member",
      now: () => world.now, report: (w,e) => d.orbit.report(w,e) });
    const stop = service.watch();
    t.after(async () => { stop(); await d.close(); });
    return { d, data, service };
  };
  const owner = await make("lin", "maintainer"), member = await make("ann");
  await world.run();
  const share = async (file, value) => {
    owner.data.set(".obsidian/" + file, JSON.stringify(value));
    await world.finish(owner.service.shareFile(file));
    await sync(hub, owner.d, member.d, owner.d);
    await world.run();
    assert.deepEqual(JSON.parse(member.d.orbit.me.get(sharedObsidian, file).content), value);
  };
  return { ...member, share, apply: () => world.finish(member.service.reconcile()) };
}
const appearance = ".obsidian/appearance.json";
test("C: the live receiver applies an ordinary shared settings change without a manual reconcile", { tags: ["config.obsidian-shared"] }, async t => {
  const { data, share } = await pair(t);
  data.set(".obsidian/app.json", '{"strictLineBreaks":false}');
  await share("app.json", { strictLineBreaks: true });
  assert.equal(JSON.parse(data.get(".obsidian/app.json")).strictLineBreaks, true);
});
test("D: keep my appearance preserves my font size when it previously matched the team", { tags: ["config.own-appearance"] }, async t => {
  const { d, data, share, apply } = await pair(t);
  await update(d, "device", keepOwnAppearance, true);
  data.set(appearance, JSON.stringify({ cssTheme: "Local", baseFontSize: 18 }));
  await share("appearance.json", { cssTheme: "Blue", baseFontSize: 18 });
  await apply();
  await share("appearance.json", { cssTheme: "Red", baseFontSize: 13 });
  await apply();
  assert.deepEqual(JSON.parse(data.get(appearance)), { cssTheme: "Local", baseFontSize: 18 });
});
test("E: an incomplete local hotkeys file is not overwritten with only the team's keys", { tags: ["config.obsidian-shared"] }, async t => {
  const { d, data, share, apply } = await pair(t);
  const path = ".obsidian/hotkeys.json", partial = '{"mine:open":[{"modifiers":["Alt"],"key":"f"}],';
  data.set(path, partial);
  await share("hotkeys.json", { "team:open": [{ modifiers: ["Mod"], key: "k" }] });
  await apply();
  assert.equal([...data.values()].some(value => value.includes("mine:open")), true);
  assert.equal(data.get(path), partial);
  assert.equal(d.orbit.me.get(appearanceState, "here")?.hotkeysBase ?? null, null);
  assert.ok(d.orbit.problems.some(problem => problem.where === path));
  data.set(path, partial.slice(0, -1) + "}");
  await apply();
  assert.deepEqual(Object.keys(JSON.parse(data.get(path))).sort(), ["mine:open", "team:open"]);
  data.set(appearance, '{"cssTheme":"Local",');
  await share("appearance.json", { cssTheme: "Blue" });
  await apply();
  assert.equal(data.get(appearance), '{"cssTheme":"Local",');
  assert.equal(d.orbit.me.get(appearanceState, "here")?.base ?? null, null);
  assert.ok(d.orbit.problems.some(problem => problem.where === appearance));
});
test("F: a member chooses the current team theme manually and does not get their former choice back", { tags: ["config.own-appearance"] }, async t => {
  const { d, data, share, apply } = await pair(t);
  await update(d, "device", keepOwnAppearance, true);
  data.set(appearance, JSON.stringify({ cssTheme: "Local" }));
  await share("appearance.json", { cssTheme: "Blue" });
  await apply();
  data.set(appearance, JSON.stringify({ cssTheme: "Blue" }));
  await apply();
  assert.equal(JSON.parse(data.get(appearance)).cssTheme, "Blue");
});

const { monthLimit, longestAnswer, modelModule } = await import("../../../src/contracts/model.ts");
const modelPrefs = inert(contract({ id: "model", name: modelModule.name, settings: [monthLimit, longestAnswer] }));
const primary = "kernel/device.config.device-settings", backup = "kernel/backup/device.config.device-settings";

test("G: one transient read outage cannot turn an unrelated edit into permanent loss of a saved spending cap", { tags: ["config.corrupt-guard"] }, async t => {
  const world = new World(41), d = new Device(world, [modelPrefs]);
  await d.open();
  await update(d, "device", monthLimit, 5);
  await d.close();
  const read = d.local.read.bind(d.local);
  for (const path of [primary, backup]) assert.ok((await world.finish(read(path))).includes(monthLimit.id));
  d.local.read = async path => {
    if (path === primary || path === backup) throw new Error("settings temporarily unavailable");
    return read(path);
  };
  try { await d.open(); } finally { d.local.read = read; }
  assert.ok(d.orbit.problems.some(p => p.where === primary));
  try { await update(d, "device", longestAnswer, 8000); }
  catch (error) { assert.ok(error.code, "reject changes until recovery or reload before writing"); }
  await d.close();
  await d.open();
  t.after(() => d.close());
  const retained = [];
  for (const path of [primary, backup]) retained.push((await world.finish(read(path))).includes(monthLimit.id));
  assert.deepEqual([d.orbit.me.setting(monthLimit), ...retained], [5, true, true]);
});

test("H: a truncated backup alone does not displace the valid primary or its next edit", { tags: ["config.corrupt-guard"] }, async t => {
  const world = new World(42), d = new Device(world, [modelPrefs]);
  const { writeWhole } = await import("../../../src/kernel/index.ts");
  await d.open();
  await update(d, "device", monthLimit, 5);
  await d.close();
  const full = await world.finish(d.local.read(backup));
  await world.finish(writeWhole(d.local, backup, full.slice(0, 10)));
  await d.open();
  assert.equal(d.orbit.me.setting(monthLimit), 5);
  await update(d, "device", longestAnswer, 8000);
  await d.close();
  await d.open();
  t.after(() => d.close());
  assert.equal(d.orbit.me.setting(monthLimit), 5);
  assert.equal(d.orbit.me.setting(longestAnswer), 8000);
  assert.equal(await world.finish(d.local.read(backup)), await world.finish(d.local.read(primary)));
});

test("I: a maintainer's lock takes precedence after receiver restart and unlocking restores the prior local value", { tags: ["config.team-policy"] }, async t => {
  const world = new World(43), hub = new Hub(world);
  const a = join(new Device(world, [modelPrefs], "lin"), "lin", "maintainer");
  const b = join(new Device(world, [modelPrefs], "ann"), "ann");
  for (const d of [a,b]) { await d.open(); t.after(() => d.close()); }
  await update(b, "device", longestAnswer, 8000);
  await update(a, "team", longestAnswer, 14000, true);
  await sync(hub, a,b,a);
  await b.close();
  await b.open();
  assert.equal(b.orbit.me.explain(longestAnswer).locked, true);
  assert.equal(b.orbit.me.setting(longestAnswer), 14000);
  await update(a, "team", longestAnswer, 12000, false);
  await sync(hub, a,b,a);
  await b.close();
  await b.open();
  assert.equal(b.orbit.me.explain(longestAnswer).locked, false);
  assert.equal(b.orbit.me.setting(longestAnswer), 8000);
});
