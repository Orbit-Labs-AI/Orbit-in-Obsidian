import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { catalogOf, LIFECYCLE_KEYS } = require("../store-catalog.js");
const { PLACES } = require("../../orbit-core/collab/store-layout.js");
const { FIELDS } = require("../../orbit-core/collab/core-constants.js");
const { createRegistry, builtInProviders } = require("../reference-providers.js");

const STORE_RULE = "Every store place and every device-local file declares its lifecycle in the store catalog: who owns it, what it refers to, and what a rename, an archive, a restore and a delete do (Document references and lifecycle operations).";
const RECORD_RULE = "Every journal record kind either has a reference provider that says how it follows a rename, an archive, a restore and a delete, or refers to no document and no other record.";
const UNREFERENCED_KINDS = Object.freeze(["member", "view"]);

describe("store lifecycle declarations", () => {
  it(STORE_RULE, () => {
    for (const layout of [1, 2]) {
      const catalog = catalogOf(layout);
      assert.deepEqual(catalog.places.map(place => place.key), Object.keys(PLACES));
      for (const entry of [...catalog.places, ...catalog.local]) {
        assert.ok(entry.lifecycle && typeof entry.lifecycle === "object", (entry.key || entry.path) + " declares no lifecycle");
        assert.deepEqual(Object.keys(entry.lifecycle), [...LIFECYCLE_KEYS], (entry.key || entry.path) + " declares another set of lifecycle keys");
        for (const key of LIFECYCLE_KEYS) assert.ok(typeof entry.lifecycle[key] === "string" && entry.lifecycle[key].trim(), (entry.key || entry.path) + " says nothing about " + key);
        assert.ok(entry.retention || entry.shared === false, (entry.key || entry.path) + " declares no retention");
      }
    }
  });

  it(RECORD_RULE, () => {
    const kinds = new Set(createRegistry(builtInProviders()).kinds());
    for (const kind of Object.keys(FIELDS)) assert.ok(kinds.has(kind) || UNREFERENCED_KINDS.includes(kind), kind + " has no reference provider");
  });
});
