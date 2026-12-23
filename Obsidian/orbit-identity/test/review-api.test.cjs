"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

const BUSY = "EBUSY: resource busy or locked, open 'C:\\Users\\bob\\Plan.md'";

test("a step of a review that another plugin asks for is refused in words for the member, and only what the system refuses goes along as the cause", async t => {
  const host = await createIdentityHost(t);
  await host.plugin.load();
  const { reviews } = host.plugin.api, asked = [];
  const refuse = error => { host.plugin.reviewService = { transition: async (...step) => { asked.push(step); throw error; } }; return reviews.transition("Notes/Plan.md", "approved", { expected: "pending" }).then(() => null, failure => failure); };
  const known = await refuse(new Error("Resolve journal diagnostics before writing.")), system = Object.assign(new Error(BUSY), { code: "EBUSY", errno: -4082, syscall: "open" }), failed = await refuse(system);
  assert.deepEqual(asked[0], ["Notes/Plan.md", "approved", { expected: "pending" }]);
  assert.ok(known.memberMessage && known.memberMessage === known.message && !known.cause, known.message);
  assert.doesNotMatch(failed.memberMessage, /C:|locked/);
  assert.deepEqual([failed.code, failed.cause === system], ["EBUSY", true]);
});
