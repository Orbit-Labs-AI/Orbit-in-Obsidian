import { describe, it, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { catalogOf, catalogText } = require("../store-catalog.js");
const { PLACES, setStoreRoot, storeRootName } = require("../../orbit-core/collab/store-layout.js");
const { PathMoves } = require("../path-moves.js");

describe("the store catalog", () => {
  afterEach(() => mock.timers.reset());

  it("names every place of both layouts with its writer, retention and contents", () => {
    for (const layout of [1, 2]) {
      const catalog = catalogOf(layout);
      assert.deepEqual(catalog.places.map(place => place.key), Object.keys(PLACES));
      for (const place of catalog.places) {
        assert.ok(place.writer && place.retention && place.holds, `${layout}: ${place.key}`);
        assert.equal(place.shared, true);
      }
    }
  });

  it("describes how page settings follow a page rather than treating old Board copies as live tasks", () => {
    for (const layout of [1, 2]) {
      const place = catalogOf(layout).places.find(entry => entry.key === "tasksDb");
      assert.equal(place.lifecycle.owner, place.writer);
      assert.match(place.holds, /task copies are read-only/);
      assert.match(place.lifecycle.references, /page.*path/);
      assert.match(place.lifecycle.rename, /move/);
      assert.match(place.lifecycle.archive, /move/);
      assert.match(place.lifecycle.restore, /restore/);
      assert.match(place.lifecycle.delete, /delete/);
      assert.match(place.retention, /never rewritten/);
    }
  });

  it("is the same text whatever the clock and however this device spells the store's root", () => {
    const spelled = storeRootName();
    const first = catalogText(2);
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2031-05-06T07:08:09.000Z") });
    try {
      setStoreRoot("collaboration");
      assert.equal(catalogText(2), first);
      assert.doesNotMatch(first, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    } finally { setStoreRoot(spelled); }
  });

  it("lists the device-local moves index where Path moves keeps it", () => {
    const device = "0f1e2d3c-4b5a-4968-8776-655443322110";
    const app = { vault: { configDir: ".obsidian", adapter: {} }, plugins: { plugins: { "orbit-identity": { api: { deviceId: () => device } } } } };
    const store = new PathMoves({ app }).indexSnapshot();
    const local = catalogOf(2).local.map(entry => entry.path.replace("<config>", ".obsidian").replace("<device>", device));
    assert.ok(local.includes(store.path), store.path);
    assert.ok(catalogOf(2).local.every(entry => entry.shared === false));
  });

  it("says that another device removes an anchor hint only with proof it holds or after 30 days, as Orbit Comments does", () => {
    const anchors = catalogOf(2).places.find(place => place.key === "anchors");
    assert.match(anchors.retention, /^removed by the device that wrote it; by another device once the hint predates the anchor revision, the resolve or the deletion that device holds/);
    assert.match(anchors.retention, /30 days after it was written/);
  });

  it("lists the device-local parse cache where the workspace keeps it", () => {
    const { loadLocal } = require("./load.cjs");
    const { WorkspaceService } = loadLocal(fileURLToPath(new URL("../workspace.js", import.meta.url)), { TFile: class {}, parseYaml: () => ({}), stringifyYaml: () => "" });
    const app = { vault: { configDir: ".obsidian", adapter: {} }, workspace: {}, plugins: { plugins: {} } };
    const service = new WorkspaceService({ app, manifest: { id: "orbit-identity", dir: ".obsidian/plugins/orbit-identity" } });
    const local = catalogOf(2).local.map(entry => entry.path.replace("<config>", ".obsidian"));
    assert.ok(local.includes(service.sourceCachePath()), service.sourceCachePath());
    assert.doesNotMatch(service.sourceCachePath().split("/").pop(), /^[a-z0-9-]+\.json$/, "no member login can name the parse cache's file, so it never meets an index snapshot");
  });
});
