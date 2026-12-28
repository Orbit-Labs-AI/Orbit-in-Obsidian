import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AGED_STORES,
  FIXTURE_CLOCK,
  MIXED_STORES,
  OVERLAY_STORES,
  PERSONAL_STORES,
  TEAM_STORES,
  listAvailableStores,
  readExpected,
  readStore,
} from "../old-stores/index.mjs";
import { readTeamStore } from "../old-stores/lib/read-team.mjs";

const TRUNK_OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("trunk (dev.23) readers on old Team stores", () => {
  const available = new Set(listAvailableStores());
  const teamNames = [...TEAM_STORES, ...MIXED_STORES, ...AGED_STORES, "team-dev23-device-overlay"];

  it("includes all Team, mixed, aged, overlay, and Personal builds", () => {
    for (const name of [...TEAM_STORES, ...MIXED_STORES, ...AGED_STORES, ...OVERLAY_STORES, ...PERSONAL_STORES]) {
      assert.ok(available.has(name), `missing store fixture: ${name}`);
    }
  });

  for (const name of teamNames) {
    it(`reads every collection of ${name} matching its expected JSON`, async () => {
      const bundle = readStore(name);
      const expected = readExpected(name);
      const actual = await readTeamStore({
        obsidianRoot: TRUNK_OBSIDIAN_ROOT,
        bundle,
        now: FIXTURE_CLOCK,
        description: expected.description,
        peopleMustStillSee: expected.peopleMustStillSee,
        knownReaderDefects: expected.knownReaderDefects,
      });
      assert.deepEqual(actual, expected);
    });
  }
});
