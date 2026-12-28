import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ACCIDENT_STORES,
  listAvailableStores,
  readExpected,
  readStore,
} from "../old-stores/index.mjs";
import { readTeamStore } from "../old-stores/lib/read-team.mjs";

const TRUNK_OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("trunk (dev.23) readers on accident and damage stores", () => {
  const available = new Set(listAvailableStores());

  it("includes every declared accident store with a peopleMustStillSee statement", () => {
    for (const name of ACCIDENT_STORES) {
      assert.ok(available.has(name), `missing accident store: ${name}`);
      const expected = readExpected(name);
      assert.equal(typeof expected.peopleMustStillSee, "string");
      assert.ok(expected.peopleMustStillSee.trim().length > 20, `short peopleMustStillSee on ${name}`);
    }
  });

  for (const name of ACCIDENT_STORES) {
    it(`checks trunk (dev.23) reader behavior on ${name}`, async () => {
      const bundle = readStore(name);
      const expected = readExpected(name);
      const actual = await readTeamStore({
        obsidianRoot: TRUNK_OBSIDIAN_ROOT,
        bundle,
        now: "2026-09-15T12:00:00.000Z",
        description: expected.description,
        peopleMustStillSee: expected.peopleMustStillSee,
        knownReaderDefects: expected.knownReaderDefects,
      });

      if (!expected.knownReaderDefects.length) {
        assert.deepEqual(actual, expected);
        return;
      }

      const defectCollections = new Set(expected.knownReaderDefects.map(d => d.collection));
      for (const key of Object.keys(expected.collections)) {
        if (defectCollections.has(key)) {
          assert.notDeepEqual(
            actual.collections[key],
            expected.collections[key],
            `expected known dev.23 defect in ${name}.${key} to differ from ideal expectation`,
          );
        } else {
          assert.deepEqual(actual.collections[key], expected.collections[key]);
        }
      }
      assert.deepEqual(actual.readerHealth, expected.readerHealth);
    });
  }
});
