import assert from "node:assert/strict";
import { test } from "node:test";
import { Switch, type Device } from "../../../src/modules/transfer/engine.ts";
import { TEAM_LEGACY_PLUGINS } from "../../../src/modules/transfer/plugins.ts";

const path = ".obsidian/community-plugins.json", team = [...TEAM_LEGACY_PLUGINS];

function device(installed: readonly string[], read: () => Promise<string | null>) {
  let reads = 0;
  const machine = {
    config: ".obsidian", installed: () => [...installed], live: () => [], unsupported: () => false, desktop: true,
    support: {}, busy: () => "", current: () => true,
    read: async (p: string) => {
      if (p !== path) return null;
      reads++;
      return read();
    },
    exists: async () => false,
    replace: async () => {},
    save: async () => {},
    saved: async () => undefined,
    local: () => ({}),
    reload: () => {},
    refreshKeys: async () => {},
  } satisfies Device;
  return { machine, reads: () => reads };
}

test("with no old plugin installed, Orbit never sleeps for community-plugins.json, whatever the file holds", async () => {
  const cases: [string, () => Promise<string | null>][] = [
    ["missing", async () => null],
    ["empty", async () => ""],
    ["half-written", async () => '["orbit",'],
    ["not a list", async () => "{}"],
    ["empty list", async () => "[]"],
    ["unreadable", async () => { throw new Error("EACCES"); }],
  ];
  for (const [name, read] of cases)
    assert.equal(await new Switch(device([], read).machine).sleep(), false, name);
});

test("with old plugins installed, a transiently unreadable plugin list is read again before Orbit sleeps", async () => {
  let call = 0;
  const d = device(team, async () => {
    call++;
    if (call === 1) throw new Error("EBUSY");
    if (call === 2) return '["orbit",';
    return '["orbit"]';
  });
  assert.equal(await new Switch(d.machine).sleep(), false);
  assert.equal(d.reads(), 3);
});

test("with old plugins installed, an unreadable list is read again and then sleeps conservatively", async () => {
  const d = device(team, async () => { throw new Error("EACCES"); });
  const limit = Promise.withResolvers<"hung">();
  const timer = setTimeout(() => limit.resolve("hung"), 10_000);
  try {
    assert.equal(await Promise.race([new Switch(d.machine).sleep(), limit.promise]), true);
  } finally {
    clearTimeout(timer);
  }
  assert.ok(d.reads() >= 3, "read again before giving up: " + d.reads());
});

test("with old plugins installed, a readable list still decides: old one listed sleeps, clean list stays awake", async () => {
  assert.equal(await new Switch(device(team, async () => JSON.stringify(["orbit", "orbit-board"])).machine).sleep(), true);
  assert.equal(await new Switch(device(team, async () => JSON.stringify(["orbit"])).machine).sleep(), false);
});
