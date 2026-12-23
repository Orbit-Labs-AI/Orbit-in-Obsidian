import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";

const SHARED = Symbol.for("orbit.shared.v1");
const TASK = "board.openTask";

function pluginBundle() {
  const { source } = loader.createSandbox({});
  return { ...source("orbit-core/runtime/router.js"), ...source("orbit-core/runtime/shared.js") };
}

function routerOfEarlierBoard(app) {
  const shared = app[SHARED] ||= {};
  if (shared.router && typeof shared.router.register === "function") return shared.router;
  const routes = new Map();
  return shared.router = {
    register(route, handler, owner) {
      const entry = { handler, owner };
      routes.set(route, entry);
      return () => { if (routes.get(route) === entry) routes.delete(route); };
    },
    has: route => routes.has(route),
    async open(route, payload, options) {
      const entry = routes.get(route);
      if (!entry) return false;
      await entry.handler(payload, options);
      return true;
    },
  };
}

describe("the app's router", () => {
  it("is one for all plugins, though each brings its own copy of the module, and a route ends with the plugin that registered it", async () => {
    const app = {}, board = pluginBundle(), notify = pluginBundle(), opened = [];
    const end = board.getRouter(app).register(TASK, (payload, options) => { opened.push({ ...payload, ...options }); });
    const router = notify.getRouter(app);
    assert.equal(router.has(TASK), true);
    assert.equal(await router.open(TASK, { id: "t1" }, { newLeaf: "tab" }), true);
    assert.deepEqual(opened, [{ id: "t1", newLeaf: "tab" }]);
    end();
    assert.equal(router.has(TASK), false);
    assert.equal(await router.open(TASK, { id: "t1" }), false);
    assert.equal(opened.length, 1);
  });

  it("tells the caller when the plugin declines, and passes on what went wrong there", async () => {
    const router = pluginBundle().getRouter({});
    router.register("board.openDecision", () => false);
    router.register(TASK, async () => { throw new Error("Task not found"); });
    assert.equal(await router.open("board.openDecision", { id: "d1" }), false);
    await assert.rejects(router.open(TASK, { id: "t1" }), /Task not found/);
  });

  it("keeps the route of a plugin that loaded again when the copy before it ends late", async () => {
    const router = pluginBundle().getRouter({}), opened = [];
    const end = router.register(TASK, () => { opened.push("before"); });
    router.register(TASK, () => { opened.push("after"); });
    end();
    await router.open(TASK, { id: "t1" });
    assert.deepEqual(opened, ["after"]);
  });
});

describe("the app's router while an update runs, with plugins of 0.1.0-dev.20 to dev.22 beside plugins of this build", () => {
  it("an earlier Orbit Board uses the router it finds", () => {
    const app = {}, router = pluginBundle().getRouter(app);
    const board = routerOfEarlierBoard(app), end = board.register(TASK, () => {});
    assert.ok(board === router, "the earlier Board has the same router");
    assert.equal(router.has(TASK), true);
    end();
    assert.equal(router.has(TASK), false);
  });

  it("the router that an earlier Orbit Board added serves every plugin until Obsidian restarts, also after that Board is updated", async () => {
    const app = {}, notify = pluginBundle(), opened = [];
    notify.getShared(app);
    const end = routerOfEarlierBoard(app).register(TASK, payload => { opened.push("earlier " + payload.id); });
    assert.equal(await notify.getRouter(app).open(TASK, { id: "t1" }), true);
    end();
    assert.equal(notify.getRouter(app).has(TASK), false);
    pluginBundle().getRouter(app).register(TASK, payload => { opened.push("updated " + payload.id); });
    assert.equal(await notify.getRouter(app).open(TASK, { id: "t2" }), true);
    assert.equal(await app[SHARED].router.open(TASK, { id: "t3" }), true);
    assert.deepEqual(opened, ["earlier t1", "updated t2", "updated t3"]);
  });

  it("an earlier Orbit Board that started before all others is not found by its routes, so callers go on to its api, and its end leaves the routes of the updated Board alone", async () => {
    const app = {}, end = routerOfEarlierBoard(app).register(TASK, () => {});
    const router = pluginBundle().getRouter(app);
    assert.equal(router.has(TASK), false);
    assert.equal(await router.open(TASK, { id: "t1" }), false);
    pluginBundle().getRouter(app).register(TASK, () => {});
    end();
    assert.equal(router.has(TASK), true);
  });

  it("an earlier Orbit Identity that ends takes the route it alone has along", () => {
    const app = {}, identity = {}, earlier = pluginBundle(), router = pluginBundle().getRouter(app);
    earlier.getRouter(app).register("changes.open", () => {}, identity);
    router.register(TASK, () => {}, {});
    earlier.releaseSharedOwner(app, identity);
    assert.deepEqual([router.has("changes.open"), router.has(TASK)], [false, true]);
  });
});
