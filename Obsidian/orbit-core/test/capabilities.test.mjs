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

    assert.throws(() => registerCapabilities(app, {
      mode: "personal",
      providerId: "other-plugin",
      capabilities: {},
    }), /already owned/);

    assert.throws(() => registerCapabilities(app, {
      providerId: "other-plugin",
      capabilities: { identity: { getActor: () => "mallory" } },
    }), /already registered/);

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

  it("a registration that fails changes neither the capabilities nor the mode", () => {
    const app = {};
    const unregisterIdentity = registerCapabilities(app, { mode: "collab", providerId: "orbit-identity", capabilities: { identity: { v: 1 } } });
    assert.throws(() => registerCapabilities(app, {
      mode: "collab",
      providerId: "other-plugin",
      capabilities: { fresh: { v: 1 }, identity: { v: 2 } },
    }), /already registered by orbit-identity/);
    assert.deepEqual(app.orbit.list(), ["identity"]);
    assert.equal(app.orbit.capability("identity").v, 1);
    unregisterIdentity();
    assert.equal(app.orbit.mode, "standalone");
    assert.deepEqual(app.orbit.list(), []);
  });

  it("a plain object keeps its methods and live getters, and a class instance is registered as itself", () => {
    class Service {
      constructor() { this.items = ["a"]; }
      list() { return this.items; }
    }
    const app = {};
    const service = new Service();
    let count = 3;
    registerCapabilities(app, {
      providerId: "orbit-personal",
      capabilities: { workspace: service, counter: { get count() { return count; }, bump() { count += 1; } } },
    });
    assert.equal(app.orbit.capability("workspace"), service);
    assert.deepEqual(app.orbit.capability("workspace").list(), ["a"]);
    const counter = app.orbit.capability("counter");
    assert.ok(Object.isFrozen(counter));
    count = 9;
    assert.equal(counter.count, 9);
    counter.bump();
    assert.equal(counter.count, 10);
  });

  it("a provider that loads again after a failed unload replaces its own registration, and another provider still cannot", () => {
    const app = {};
    const stale = registerCapabilities(app, { mode: "collab", providerId: "orbit-identity", capabilities: { identity: { v: 1 }, access: { v: 1 } } });
    const fresh = registerCapabilities(app, { mode: "collab", providerId: "orbit-identity", capabilities: { identity: { v: 2 } } });
    assert.equal(app.orbit.capability("identity").v, 2);
    stale();
    assert.equal(app.orbit.capability("identity").v, 2);
    assert.equal(app.orbit.mode, "collab");
    assert.throws(() => registerCapabilities(app, { providerId: "other-plugin", capabilities: { identity: { v: 3 } } }), /already registered/);
    assert.throws(() => registerCapabilities(app, { mode: "personal", providerId: "other-plugin" }), /already owned/);
    fresh();
    assert.equal(app.orbit.capability("identity"), null);
    assert.equal(app.orbit.mode, "standalone");
  });

  it("registering without an app is refused instead of registering into nothing", () => {
    assert.throws(() => registerCapabilities(null, { providerId: "orbit-identity", capabilities: { identity: {} } }), TypeError);
    assert.equal(orbitOf(null).capability("identity"), null);
  });
});
