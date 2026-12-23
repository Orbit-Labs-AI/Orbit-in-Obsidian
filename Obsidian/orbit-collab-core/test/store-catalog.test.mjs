import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const { source } = loader.createSandbox({});
const { catalogOf } = source("orbit-collab-core/store-catalog.js"), { PLACES } = source("orbit-core/collab/store-layout.js");
const DEVICE = "0f1e2d3c-4b5a-4968-8776-655443322110";

function localPaths(t, pathIn) {
  const host = createObsidian();
  t.after(() => host.dispose());
  host.app.plugins.plugins["orbit-identity"] = { api: { deviceId: () => DEVICE } };
  const paths = catalogOf(2).local.map(entry => entry.path.replace("<config>", host.vault.configDir).replace("<device>", DEVICE));
  return { paths, kept: pathIn(host.sandbox().source, host.app) };
}

describe("the store catalog", () => {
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
    const textOn = (now, root) => {
      const device = loader.createSandbox({}, { globals: createClock({ now }).globals() });
      device.source("orbit-core/collab/store-layout.js").setStoreRoot(root);
      return device.source("orbit-collab-core/store-catalog.js").catalogText(2);
    };
    const text = textOn("2026-12-01T08:00:00.000Z", "Collaboration");
    assert.equal(textOn("2031-05-06T07:08:09.000Z", "collaboration"), text);
    assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it("lists the device-local moves index where Path moves keeps it", t => {
    const { paths, kept } = localPaths(t, (load, app) => new (load("orbit-collab-core/path-moves.js").PathMoves)({ app }).indexSnapshot().path);
    assert.ok(paths.includes(kept), kept);
    assert.ok(catalogOf(2).local.every(entry => entry.shared === false));
  });

  it("says that another device removes an anchor hint only with proof it holds or after 30 days, as Orbit Comments does", () => {
    const anchors = catalogOf(2).places.find(place => place.key === "anchors");
    assert.match(anchors.retention, /^removed by the device that wrote it; by another device once the hint predates the anchor revision, the resolve or the deletion that device holds/);
    assert.match(anchors.retention, /30 days after it was written/);
  });

  it("lists the device-local parse cache where the workspace keeps it", t => {
    const { paths, kept } = localPaths(t, (load, app) => new (load("orbit-collab-core/workspace.js").WorkspaceService)({ app, manifest: { id: "orbit-identity", dir: `${app.vault.configDir}/plugins/orbit-identity` } }).sourceCachePath());
    assert.ok(paths.includes(kept), kept);
    assert.doesNotMatch(kept.split("/").pop(), /^[a-z0-9-]+\.json$/, "no member login can name the parse cache's file, so it never meets an index snapshot");
  });
});
