import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handback, inspect, transferHost, transferModule, type Kept } from "../../../src/contracts/transfer.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { Device as TestDevice, World } from "../../kit/world/world.ts";
import transferImpl from "../../../src/modules/transfer/index.ts";
import { Switch, type Device } from "../../../src/modules/transfer/engine.ts";
import { transferDevice } from "../../../src/platform/services/transfer.ts";
import { PERSONAL_LEGACY_PLUGINS, TEAM_LEGACY_PLUGINS, edition } from "../../../src/modules/transfer/plugins.ts";
import { readStore } from "../../../../orbit-testkit/old-stores/index.mjs";

const team = [...TEAM_LEGACY_PLUGINS], personal = [...PERSONAL_LEGACY_PLUGINS];
const yes = () => true;
const proofs = { recordsReady: yes, carrierReady: yes, allSent: yes, listIsLocal: yes, carrierRunning: yes };
const conf = ".obsidian/", plugins = conf + "community-plugins.json", keys = conf + "hotkeys.json";

function setup(ids: readonly string[] = team) {
  const files = new Map<string, string>([[plugins, JSON.stringify(["outside", ...ids, "orbit"])]]);
  const storage: Record<string, string> = {};
  const puts: string[] = [];
  let local: Kept | undefined;
  const machine = {
    config: ".obsidian", installed: () => [...ids], live: () => [] as string[], unsupported: () => false, desktop: true,
    support: { ...proofs }, busy: () => "", current: () => true,
    read: async (path: string) => files.get(path) ?? null,
    exists: async (path: string) => files.has(path) || [...files.keys()].some(key => key.startsWith(path + "/")),
    async replace(path: string, before: string, after: string, check: () => void) {
      check();
      assert.equal(files.get(path), before);
      puts.push(path);
      files.set(path, after);
    },
    async save(value: Kept) { local = structuredClone(value); },
    async saved() { return structuredClone(local); },
    local: (matches: (key: string) => boolean) => Object.fromEntries(Object.entries(storage).filter(([key]) => matches(key))), reload: () => puts.push("reload"), refreshKeys: async () => {},
  } satisfies Device;
  return { files, puts, storage, machine, start: () => new Switch(machine), list: () => JSON.parse(files.get(plugins)!) };
}

describe("a restart chooses which Orbit runs", { tags: ["transfer.plugin-takeover", "transfer.handoff-journal"] }, () => {
  for (const [name, ids] of [["Team", team], ["Personal", personal], ["both", [...new Set([...team, ...personal])]], ["partial", ["orbit-board"]]] as const) {
    it(name + ": installation leaves the old plugins alone, one whole replacement goes each way", async () => {
      const d = setup(ids), old = d.start();
      assert.equal(await old.sleep(), true);
      assert.deepEqual(d.puts, []);
      await Promise.allSettled([old.take(), old.take()]);
      assert.deepEqual(d.puts, [plugins, "reload"]);
      assert.deepEqual(d.list(), ["outside", "orbit"]);
      const next = d.start();
      assert.equal(await next.sleep(), false);
      await next.awake();
      await next.back();
      assert.deepEqual(d.list(), ["outside", ...ids]);
      assert.deepEqual(d.puts, [plugins, "reload", plugins, "reload"]);
      assert.equal(await d.start().sleep(), true);
    });
  }
  for (const proof of ["carrierReady", "recordsReady", "allSent", "listIsLocal"] as const) {
    it("without " + proof + " not even a backup is written", async () => {
      const d = setup();
      d.machine.support[proof] = () => false;
      await assert.rejects(d.start().take());
      assert.equal(await d.machine.saved(), undefined);
      assert.deepEqual(d.puts, []);
    });
  }
  it("a quota refusal or a lost proof at the last check leaves the old list authoritative", async () => {
    const d = setup();
    const original = d.files.get(plugins);
    const store = d.machine.save;
    d.machine.save = async () => { throw new Error("quota"); };
    await assert.rejects(d.start().take(), /quota/);
    assert.equal(d.files.get(plugins), original);
    d.machine.save = store;
    const replace = d.machine.replace;
    d.machine.replace = (...args) => {
      d.machine.support.carrierReady = () => false;
      return replace(...args);
    };
    await assert.rejects(d.start().take(), { code: "preview" });
    assert.equal(d.files.get(plugins), original);
    assert.deepEqual(d.puts, []);
    assert.equal(await d.start().sleep(), true);
  });
  it("old Sync gets busy while keeping the list: no forced change and no pause", async () => {
    const d = setup();
    d.machine.save = async () => { d.machine.busy = () => "orbit-sync"; };
    await assert.rejects(d.start().take(), /orbit-sync/i);
    assert.deepEqual(d.puts, []);
    assert.equal(await d.start().sleep(), true);
  });
  it("an incoming list, a running but unlisted plugin and an unreadable list each forbid a writer", async () => {
    const d = setup();
    d.files.set(plugins, '["orbit"]');
    assert.equal(await d.start().sleep(), false);
    d.machine.live = () => ["orbit-board"];
    assert.equal(await d.start().sleep(), true);
    d.machine.live = () => [];
    d.files.set(plugins, '["orbit-sync"]');
    assert.equal(await d.start().sleep(), true);
    d.files.set(plugins, "{");
    assert.equal(await d.start().sleep(), true);
    await assert.rejects(d.start().take());
    assert.deepEqual(d.puts, []);
  });
  it("a missing device backup returns installed plugins in manifest order without reviving other third-party plugins", async () => {
    const ids = ["orbit-notify", "orbit-board", "orbit-personal"];
    const d = setup(ids);
    d.files.set(plugins, '["other","orbit"]');
    await d.start().back();
    assert.deepEqual(d.list(), ["other", ...ids]);
  });
  it("Obsidian Git goes with the others, but nobody writes its timers or the old plugin data", async () => {
    const d = setup([...team, "obsidian-git"]);
    const path = conf + "plugins/obsidian-git/data.json";
    d.files.set(path, '{"autoPullInterval":10,"autoSaveInterval":10}');
    await d.start().take();
    assert.deepEqual(d.list(), ["outside", "orbit"]);
    await d.start().awake();
    await d.start().back();
    assert.ok(d.list().includes("obsidian-git"));
    assert.equal(d.puts.includes(path), false);
  });
  for (const [name, ids] of [["team-dev23", team], ["personal-0.0.12", personal]] as const) {
    it(name + " reads legacy settings and drafts on the first awake start only; old bytes stay", async () => {
      const d = setup(ids);
      const bundle = readStore(name + "-device-overlay");
      for (const [key, value] of bundle.files) if (key !== plugins) d.files.set(key, value.toString("utf8"));
      Object.assign(d.storage, bundle.localStorage, { "orbit-comments-drafts": "draft" });
      const initial = JSON.stringify({ "orbit-board:open-board": [], "orbit-personal:show-history": [{ modifiers: ["Shift"], key: "h" }] });
      d.files.set(keys, initial);
      await d.start().take();
      assert.equal(d.files.get(keys), initial);
      const now = d.start();
      await now.awake();
      const kept = await d.machine.saved();
      assert.ok(kept?.sources?.includes("orbit-comments-drafts"));
      assert.ok(kept?.sources?.some(path => path.startsWith(conf + "plugins/")));
      d.machine.local = () => { throw new Error("second read"); };
      await d.start().awake();
      const changes = JSON.parse(d.files.get(keys)!);
      const id = Object.keys(kept!.added!)[0]!;
      assert.ok(id?.startsWith("orbit:"));
      changes[id] = [{ modifiers: ["Alt"], key: "q" }];
      changes["other:added"] = [];
      d.files.set(keys, JSON.stringify(changes));
      await now.back();
      assert.deepEqual(JSON.parse(d.files.get(keys)!), { ...JSON.parse(initial), [id]: changes[id], "other:added": [] });
    });
  }
  it("a crash between shortcut replacement and remembering the read keeps the way back", async () => {
    const d = setup();
    const prior = { "orbit-board:open-board": [] };
    d.files.set(keys, JSON.stringify(prior));
    await d.start().take();
    const save = d.machine.save;
    d.machine.save = async value => {
      if (value.sources) throw new Error("quit");
      await save(value);
    };
    await assert.rejects(d.start().awake(), /quit/);
    assert.deepEqual(JSON.parse(d.files.get(keys)!), { ...prior, "orbit:board.open": [] });
    d.machine.save = save;
    await d.start().awake();
    await d.start().back();
    assert.deepEqual(JSON.parse(d.files.get(keys)!), prior);
  });
  it("an old list arriving while the dialog stays open cannot be overwritten by a stale handback", async () => {
    const d = setup();
    await d.start().take();
    const next = d.start();
    await next.awake();
    d.files.set(plugins, '["orbit","orbit-personal"]');
    await assert.rejects(next.back(), { code: "changed" });
    assert.deepEqual(d.list(), ["orbit", "orbit-personal"]);
  });
  it("a real kernel lets an agent inspect but only the person hand back", async () => {
    const d = setup();
    await d.start().take();
    const next = d.start(), world = new World(24);
    const modules = [{ of: transferModule, load: async () => ({ default: transferImpl }) }];
    const device = new TestDevice(world, modules, "linwei");
    const orbit = await world.finish(Orbit.open(device.host(), modules, {
      workspace: { kind: "team", name: "Synthetic Team" }, person: "linwei", language: "en",
      services: [offer(transferHost, { inspect: () => next.inspect(), open() {}, handback: () => next.back() })],
    }));
    try {
      await world.finish(orbit.still());
      const agent = orbit.as({ person: "linwei", agent: { id: "alphaino" } }, "agent");
      const view = (await world.finish(agent.call(inspect, {}))).out;
      assert.deepEqual(view.installed, team);
      await assert.rejects(world.finish(agent.call(handback, {})), { code: "person-only" });
      assert.deepEqual(d.list(), ["outside", "orbit"]);
      await world.finish(orbit.me.call(handback, {}, { press: orbit.press() }));
      assert.deepEqual(d.list(), ["outside", ...team]);
    } finally { await world.finish(orbit.close()); }
  });
  it("old and shared manifests use the workspace answer when the edition is ambiguous", () => {
    assert.equal(edition(["orbit-board"], true), "team");
    assert.equal(edition(["orbit-board"], false), "personal");
    assert.equal(edition([...team, ...personal], false), "mixed");
  });
  it("an off Orbit Sync counts as at rest and is not reported as active sync", () => {
    let state = "off";
    const app = {
      appId: "vault",
      plugins: {
        manifests: { "orbit-sync": { name: "Orbit Sync", version: "0.1.0" } },
        plugins: { "orbit-sync": { api: { status: () => ({ state }) } } },
        enabledPlugins: new Set(["orbit-sync", "orbit"]),
        loadPlugin: async () => {},
      },
      hotkeyManager: { load: async () => {} },
      workspace: { iterateAllLeaves() {} },
      vault: { configDir: ".obsidian", getName: () => "Vault", adapter: { stat: async () => null, read: async () => "", exists: async () => false } },
    };
    const dev = transferDevice(app as never, new AbortController().signal, {});
    assert.equal(dev.busy(), "");
    assert.equal(dev.oldSyncActive(), false);
    state = "synced";
    assert.equal(dev.busy(), "");
    assert.equal(dev.oldSyncActive(), true);
    state = "syncing";
    assert.equal(dev.busy(), "Orbit Sync");
    assert.equal(dev.oldSyncActive(), true);
  });
});

describe("unsupported installations", { tags: ["transfer.legacy-personal-preflight"] }, () => {
  it("never switches 0.0.1 or a retired service", async () => {
    const d = setup();
    d.files.set("Orbit/store-v1.json", "{}");
    await assert.rejects(d.start().take(), /0\.0\.1/);
    const retired = setup(["orbit-service"]);
    assert.ok(await retired.start().sleep());
    await assert.rejects(retired.start().take(), /0\.0\.1/);
    assert.deepEqual(d.puts, []);
    assert.deepEqual(retired.puts, []);
  });
});
