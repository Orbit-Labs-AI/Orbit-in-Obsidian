import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Kept } from "../../../src/contracts/transfer.ts";
import { Switch, type Device } from "../../../src/modules/transfer/engine.ts";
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
    local: () => storage, reload: () => puts.push("reload"), refreshKeys: async () => {},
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
  it("old and shared manifests use the workspace answer when the edition is ambiguous", () => {
    assert.equal(edition(["orbit-board"], true), "team");
    assert.equal(edition(["orbit-board"], false), "personal");
    assert.equal(edition([...team, ...personal], false), "mixed");
  });
});

describe("unsupported installations", { tags: ["transfer.legacy-personal-preflight"] }, () => {
  it("never switches 0.0.1 or a retired service", async () => {
    const d = setup();
    d.files.set("Orbit/store-v1.json", "{}");
    await assert.rejects(d.start().take(), /0\.0\.1/);
    assert.deepEqual(d.puts, []);
  });
});
