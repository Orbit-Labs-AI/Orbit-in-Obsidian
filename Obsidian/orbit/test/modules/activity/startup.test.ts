import assert from "node:assert/strict";
import { test } from "node:test";
import { listActivity, markSeen } from "../../../src/contracts/activity.ts";
import { vaultHistory, type VaultHistory } from "../../../src/contracts/services.ts";
import { contract, flag, implement, offer, setting, updateSettings, type Given, type Json, type Module, type Setup } from "../../../src/kernel/index.ts";
import { cleanFilters } from "../../../src/modules/activity/page.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { World } from "../../kit/world/world.ts";
import { documentEntry, sharedRegister, VaultDevice } from "../document/harness.ts";
import { activity, DAY, HOUR, modules as activityModules } from "./fixture.ts";

const quick = { timeout: 45_000 };

class StartupDevice extends VaultDevice {
  readonly opened: { readonly what: Given; readonly input: Json | undefined }[] = [];
  readonly git = { head: 0, commits: 0 };
  readonly #team: boolean;

  constructor(world: World, team = false, more: readonly Module[] = []) {
    super(world, [...more, ...activityModules].filter((one, idx, arr) => arr.findIndex(other => other.of.id === one.of.id) === idx), team ? "gh-ada" : "ada", team ? sharedRegister : documentEntry);
    this.#team = team;
  }

  override setup(): Setup {
    const base = super.setup(), { git, opened } = this;
    const fakeScreens: Partial<Screens> = { open: async (what, input) => { opened.push({ what, input }); } };
    const fakeGit: VaultHistory = {
      head: async () => { git.head += 1; return null; },
      self: async () => ({ name: "Ada", email: "ada@example.org" }),
      async *commits() { git.commits += 1; },
      async *contents() {},
    };
    return {
      ...base,
      workspace: { kind: this.#team ? "team" : "solo", name: this.#team ? "Team" : "" },
      services: [...(base.services ?? []), offer(screens, fakeScreens as Screens), offer(vaultHistory, fakeGit)],
    };
  }
}

test("startup runs the local note log in the background, never opens Activity by itself and never spawns Git", { ...quick, tags: ["activity.startup"] }, async () => {
  const world = new World(61);
  const device = new StartupDevice(world);
  device.vault.seedMeta("Notes/Harbour.md", 100, world.now - DAY);
  const first = await device.open();
  await world.finish(first.part("activity").start());
  await world.run(world.now + 1_000);
  const initial = (await world.finish(first.me.call(listActivity, {}))).out;
  await world.finish(first.me.call(markSeen, { arrived: initial.arrived }));
  assert.deepEqual(device.opened, []);
  await world.finish(first.close());

  world.now += 2 * DAY;
  device.vault.seedMeta("Notes/Harbour.md", 140, world.now - HOUR);
  const second = await device.open();
  await world.finish(second.part("activity").start());
  await world.run(world.now + 1_000);
  assert.deepEqual(device.opened, [], "a start opens no Activity: the layout brings back the tab that was open");
  assert.deepEqual(device.git, { head: 0, commits: 0 }, "startup never invokes Git");
  const fresh = (await world.finish(second.me.call(listActivity, { period: "fresh", git: false }))).out;
  assert.equal(fresh.lines.length, 1, "local NoteLog catchUp still recorded the offline edit in the background");
  assert.equal(fresh.lines[0]!.path, "Notes/Harbour.md");
  assert.deepEqual(cleanFilters({ period: "week", own: true }), { period: "week", own: true });
  assert.deepEqual(cleanFilters({ period: "bogus" as never, search: "harbour" }), { search: "harbour" });
  assert.deepEqual(cleanFilters(undefined), {});
  await world.finish(second.close());
});

test("a value that a test build stored for activity.open-on-start is ignored and doesn't break the start", { ...quick, tags: ["activity.startup"] }, async () => {
  const world = new World(63);
  const words = { zh: "启动时打开新动态", en: "Open new activity on start" };
  const old = contract({ id: "activity", name: words, what: words, settings: [setting({ id: "activity.open-on-start", feature: "activity.startup", for: "device", level: "advanced", agent: "may", type: flag(), normal: false, name: words, what: words })] });
  const device = new StartupDevice(world, false, [{ of: old, load: async () => ({ default: implement(old, () => ({})) }) }]);
  const first = await device.open();
  await world.finish(first.me.call(updateSettings, { set: { "activity.open-on-start": true }, for: "device" }));
  await world.finish(first.close());
  device.modules = device.modules.map(one => one.of.id === "activity" ? activity : one);
  const second = await device.open();
  await world.finish(second.part("activity").start());
  await world.run(world.now + 1_000);
  assert.deepEqual([second.problems, device.opened], [[], []]);
  await world.finish(second.close());
});
