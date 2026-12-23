import { test } from "node:test";
import assert from "node:assert/strict";

import { compose } from "../../orbit-testkit/index.mjs";

const BOARD_ROUTES = ["board.openTask", "board.openDecision"];

test("with Orbit Board started first, the other plugins still get the router of the suite: a caller learns that a plugin declined, and a plugin's routes end with it", async t => {
  const host = await compose({ plugins: ["orbit-board"] });
  t.after(() => host.dispose());
  const { source } = host.sandbox(), plugin = {};
  const { getRouter } = source("orbit-core/runtime/router.js"), { releaseSharedOwner } = source("orbit-core/runtime/shared.js");
  const router = getRouter(host.app), standing = () => BOARD_ROUTES.filter(route => router.has(route));
  assert.deepEqual(standing(), BOARD_ROUTES);
  router.register("demo.open", () => false, plugin);
  assert.equal(await router.open("demo.open"), false);
  releaseSharedOwner(host.app, plugin);
  assert.equal(router.has("demo.open"), false);
  await host.unload("orbit-board");
  assert.deepEqual(standing(), []);
});
