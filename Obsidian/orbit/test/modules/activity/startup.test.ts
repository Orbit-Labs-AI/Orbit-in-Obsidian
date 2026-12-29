import assert from "node:assert/strict";
import { test } from "node:test";
import { activityMain, listActivity, markSeen, openOnStart } from "../../../src/contracts/activity.ts";
import { vaultHistory, type VaultHistory } from "../../../src/contracts/services.ts";
import { gitCarries, transport, type CarrierState, type Transport } from "../../../src/contracts/sync.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { offer, Orbit, updateSettings, type Given, type Json, type Setup } from "../../../src/kernel/index.ts";
import { cleanFilters } from "../../../src/modules/activity/page.ts";
import { modules as allModules } from "../../../src/modules/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { World } from "../../kit/world/world.ts";
import { documentEntry, sharedRegister, VaultDevice } from "../document/harness.ts";
import { activity, DAY, HOUR, modules as activityModules } from "./fixture.ts";

const quick = { timeout: 45_000 };

class FakeTransport implements Transport {
  #state: CarrierState;
  readonly #listeners = new Set<() => void>();
  constructor(phase: CarrierState["phase"]) {
    this.#state = { phase, waiting: phase === "working" ? 1 : 0, since: null, says: null, cause: null };
  }
  get state(): CarrierState { return this.#state; }
  setPhase(phase: CarrierState["phase"]): void {
    this.#state = { phase, waiting: phase === "working" ? 1 : 0, since: null, says: null, cause: null };
    for (const fn of [...this.#listeners]) fn();
  }
  watch(told: () => void): () => void {
    this.#listeners.add(told);
    return () => { this.#listeners.delete(told); };
  }
  held() { return []; }
  choices() { return null; }
  async choose() { return false; }
  place() { return { at: "here" as const, why: null }; }
  use() {}
  nudge() {}
  async now() {}
  suspend() {}
  async drained() {}
  async keepBranch() { return false; }
  async followAgain() { return false; }
}

const syncMods = allModules.filter(one => one.of.id === "sync" || one.of.id === "docmodel");

class StartupDevice extends VaultDevice {
  readonly opened: { readonly what: Given; readonly input: Json | undefined }[] = [];
  readonly git = { head: 0, commits: 0 };
  visibleActivity = false;
  readonly carrier: FakeTransport | null;
  readonly #team: boolean;

  constructor(world: World, options: { readonly team?: boolean; readonly syncPhase?: CarrierState["phase"] } = {}) {
    const extra = options.syncPhase !== undefined ? syncMods : [];
    const mods = [...activityModules, ...extra].filter((one, idx, arr) => arr.findIndex(other => other.of.id === one.of.id) === idx);
    super(world, mods, options.team ? "gh-ada" : "ada", options.team ? sharedRegister : documentEntry);
    this.#team = Boolean(options.team);
    this.carrier = options.syncPhase !== undefined ? new FakeTransport(options.syncPhase) : null;
  }

  override setup(): Setup {
    const base = super.setup(), { git, opened } = this;
    const fakeScreens: Partial<Screens> = {
      open: async (what, input) => { opened.push({ what, input }); },
      visible: view => view === activityMain && this.visibleActivity,
    };
    const fakeGit: VaultHistory = {
      head: async () => { git.head += 1; return null; },
      self: async () => ({ name: "Ada", email: "ada@example.org" }),
      async *commits() { git.commits += 1; },
      async *contents() {},
    };
    return {
      ...base,
      workspace: { kind: this.#team ? "team" : "solo", name: this.#team ? "Team" : "" },
      services: [
        ...(base.services ?? []),
        offer(screens, fakeScreens as Screens),
        offer(vaultHistory, fakeGit),
        ...(this.carrier ? [offer(transport, this.carrier)] : []),
      ],
    };
  }
}

test("by default startup runs the local note log in the background without opening Activity or spawning Git", { ...quick, tags: ["activity.startup"] }, async () => {
  const world = new World(61);
  const device = new StartupDevice(world);
  device.vault.seedMeta("Notes/Harbour.md", 100, world.now - DAY);
  const first = await device.open();
  await world.finish(first.part("activity").start());
  await world.run(world.now + 1_000);
  const initial = (await world.finish(first.me.call(listActivity, {}))).out;
  await world.finish(first.me.call(markSeen, { arrived: initial.arrived }));
  assert.equal(first.me.setting(openOnStart), false);
  assert.deepEqual(device.opened, []);
  await world.finish(first.close());

  world.now += 2 * DAY;
  device.vault.seedMeta("Notes/Harbour.md", 140, world.now - HOUR);
  const second = await device.open();
  await world.finish(second.part("activity").start());
  await world.run(world.now + 1_000);
  assert.deepEqual(device.opened, [], "default off never auto-opens Activity even with unseen offline edits");
  assert.deepEqual(device.git, { head: 0, commits: 0 }, "startup never invokes Git");
  const fresh = (await world.finish(second.me.call(listActivity, { period: "fresh", git: false }))).out;
  assert.equal(fresh.lines.length, 1, "local NoteLog catchUp still recorded the offline edit in the background");
  assert.equal(fresh.lines[0]!.path, "Notes/Harbour.md");
  await world.finish(second.close());
});

test("when enabled, startup waits for initial sync, opens unseen Activity once with period fresh, and skips if already open or empty", { ...quick, tags: ["activity.startup"] }, async () => {
  const world = new World(62);
  const device = new StartupDevice(world, { team: true, syncPhase: "working" });
  const first = await device.open();
  await world.finish(first.part("activity").start());
  await world.finish(first.part("sync").start());
  await world.finish(first.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: true } }));
  await world.run(world.now + 1_000);
  const base = (await world.finish(first.me.call(listActivity, { git: false }))).out;
  await world.finish(first.me.call(markSeen, { arrived: base.arrived }));
  await world.finish(first.as({ person: "gh-ada", agent: { id: "alphaino" } }, "agent").call(updateSettings, { set: { [openOnStart.id]: true }, for: "device" }));
  assert.equal(first.me.setting(openOnStart), true, "agent may update activity.open-on-start on this device");
  await world.finish(first.close());

  world.now += HOUR;
  const openStep = Orbit.open(device.host(), device.modules, device.setup());
  await world.run(world.now + 1_000);
  const second = await openStep;
  const catchUp = second.caughtUp();
  await world.run(world.now + 1_000);
  await catchUp;
  assert.equal(second.me.setting(gitCarries), true);
  assert.equal(device.opened.length, 0, "waits while initial sync is still working");

  const taskCall = second.as({ person: "gh-ada", agent: { id: "alphaino" } }, "agent").call(createTask, { title: "Review mooring plan" });
  await world.run(world.now + 1_000);
  await taskCall;
  assert.equal(device.opened.length, 0, "still waits while sync phase is working");

  device.carrier!.setPhase("settled");
  await world.run(world.now + 1_000);
  assert.equal(device.opened.length, 1, "opens Activity once after initial sync settles with unseen items");
  assert.equal(device.opened[0]!.what, activityMain);
  assert.deepEqual(device.opened[0]!.input, { period: "fresh" });
  assert.deepEqual(device.git, { head: 0, commits: 0 }, "startup check never spawns Git");

  device.carrier!.setPhase("working");
  device.carrier!.setPhase("settled");
  await world.run(world.now + 1_000);
  assert.equal(device.opened.length, 1, "never opens a second time after later sync cycles");
  await world.finish(second.close());

  device.opened.length = 0;
  device.visibleActivity = true;
  const third = await device.open();
  await world.finish(third.part("sync").start());
  await world.finish(third.part("activity").start());
  await world.run(world.now + 1_000);
  assert.deepEqual(device.opened, [], "does not duplicate an already visible or restored Activity tab");
  await world.finish(third.close());
});

test("when enabled with nothing unseen since the last visit, startup leaves the workspace undisturbed and cleanFilters sanitizes invalid restored periods", { ...quick, tags: ["activity.startup"] }, async () => {
  const world = new World(63);
  const device = new StartupDevice(world, { team: true, syncPhase: "settled" });
  const first = await device.open();
  await world.finish(first.part("activity").start());
  await world.run(world.now + 1_000);
  const base = (await world.finish(first.me.call(listActivity, { git: false }))).out;
  await world.finish(first.me.call(markSeen, { arrived: base.arrived }));
  await world.finish(first.me.call(updateSettings, { set: { [openOnStart.id]: true }, for: "device" }));
  await world.finish(first.close());

  world.now += HOUR;
  const second = await device.open();
  await world.finish(second.part("sync").start());
  await world.finish(second.part("activity").start());
  await world.run(world.now + 1_000);
  assert.deepEqual(device.opened, [], "does not open Activity when nothing is new since the last visit");
  await world.finish(second.close());

  assert.deepEqual(cleanFilters({ period: "week", own: true }), { period: "week", own: true });
  assert.deepEqual(cleanFilters({ period: "bogus" as never, search: "harbour" }), { search: "harbour" });
  assert.deepEqual(cleanFilters(undefined), {});
});
