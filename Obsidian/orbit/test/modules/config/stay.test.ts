import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { offer, Orbit, switchModule, updateSettings, type Setting } from "../../../src/kernel/index.ts";
import { settingsTab, startsWithOrbit, type SettingsTab, type TabGroup } from "../../../src/contracts/config.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { explained } from "../../../src/modules/config/stay.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { cards } from "./registered.ts";

const register = readFileSync(new URL("../../../scripts/settings/register.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as unknown);
const modules = [...own, ...cards(register)];

async function open() {
  const world = new World(5), mac = new Device(world, modules), opened: unknown[] = [];
  let groups: readonly TabGroup[] = [], fills = 0;
  const tab: SettingsTab = { device: { form: "computer", carrier: null }, fill(next) { groups = next; fills += 1; }, refresh() {}, async open(path, row) { opened.push([path, row]); } };
  let orbit!: Orbit;
  const ui = { host: { language: { peek: () => "en", subscribe: () => () => {} } }, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), pressed: () => orbit.press() } as unknown as Screens;
  orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), services: [offer(screens, { for: () => ui }), offer(settingsTab, { for: () => tab })] }));
  orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  return { world, orbit, opened, pages: () => groups.flatMap(({ rows }) => rows.map(({ id }) => id)), fills: () => fills };
}

test("the settings stand on the real kernel as soon as it runs, and config.open leads to a page and a sentence", async () => {
  const { world, orbit, opened, pages } = await open();
  assert.deepEqual(pages(), ["features", "writing"]);
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "writing", setting: "card.fetch-online" }));
  assert.deepEqual(opened, [[["writing"], "card.fetch-online"]]);
});

test("the nearest layer decides: this device, then me, then the team, then the default", async () => {
  const { world, orbit } = await open(), width = modules.flatMap(({ of }) => Array.isArray(of.settings) ? of.settings as Setting[] : []).find(({ id }) => id === "card.paste-as-card")!;
  const from = () => { const { value, from, team } = explained(orbit.me, width as never, true); return [value, from, team]; };
  const set = (value: boolean | null, layer: "team" | "person" | "device") => world.finish(orbit.me.call(updateSettings, { set: { [width.id]: value }, for: layer }));
  assert.deepEqual(from(), [true, "normal", undefined]);
  await set(false, "team");
  assert.deepEqual(from(), [false, "team", undefined]);
  await set(true, "person");
  assert.deepEqual(from(), [true, "person", false]);
  await set(false, "device");
  assert.deepEqual(from(), [false, "device", false]);
  await set(null, "device");
  await set(null, "person");
  assert.deepEqual(from(), [false, "team", undefined]);
});

test("a feature that is only started draws no page again; one that is switched off does", async () => {
  const { world, orbit, fills } = await open(), before = fills();
  await world.finish(orbit.me.call(orbit.named("card.refresh"), {}).then(() => {}, () => {}));
  await world.finish(orbit.still());
  assert.equal(fills(), before);
  await world.finish(orbit.me.call(switchModule, { module: "card", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  assert.ok(fills() > before);
});
