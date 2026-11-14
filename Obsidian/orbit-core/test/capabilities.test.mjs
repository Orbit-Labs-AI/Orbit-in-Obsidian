import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { MODES, getCapability, orbitOf, registerCapabilities } from "../runtime/capabilities.js";

describe("orbit-core runtime/capabilities", () => {
  it("supports collab, standalone, and personal modes with frozen contracts and zero fallback stubs", () => {
    assert.deepEqual(MODES, ["collab", "standalone", "personal"]);

    const app = {};
    const initial = orbitOf(app);
    assert.equal(initial.mode, "standalone");
    assert.equal(initial.isStandalone(), true);
    assert.equal(initial.capability("identity"), null);
    assert.equal(getCapability(app, "permissions"), null);
    assert.ok(Object.isFrozen(initial));
    assert.ok(Object.isFrozen(initial.capabilities));

    assert.throws(() => registerCapabilities(app, { mode: "unknown", providerId: "x" }), /Invalid Orbit mode/);

    const unregisterId = registerCapabilities(app, {
      mode: "collab",
      providerId: "orbit-identity",
      capabilities: {
        identity: { getActor: () => "alice" },
      },
    });
    assert.equal(app.orbit.mode, "collab");
    assert.equal(app.orbit.isCollab(), true);
    assert.equal(app.orbit.has("identity"), true);
    assert.equal(app.orbit.capability("identity").getActor(), "alice");
    assert.ok(Object.isFrozen(app.orbit.capability("identity")));

    // Another plugin cannot hijack an already-owned capability or mode.
    assert.throws(() => registerCapabilities(app, {
      mode: "personal",
      providerId: "other-plugin",
      capabilities: {},
    }), /already owned/);

    assert.throws(() => registerCapabilities(app, {
      providerId: "other-plugin",
      capabilities: { identity: { getActor: () => "mallory" } },
    }), /already registered/);

    // Different capability domain can register cleanly.
    const unregisterChanges = registerCapabilities(app, {
      providerId: "orbit-sync",
      capabilities: { changes: { version: 1 } },
    });
    assert.deepEqual(app.orbit.list(), ["identity", "changes"]);

    unregisterId();
    assert.equal(app.orbit.capability("identity"), null);
    assert.equal(app.orbit.mode, "standalone");

    unregisterChanges();
    assert.deepEqual(app.orbit.list(), []);
  });
});
