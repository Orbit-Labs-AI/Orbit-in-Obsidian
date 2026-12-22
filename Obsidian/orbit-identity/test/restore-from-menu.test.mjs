import { it } from "node:test";
import assert from "node:assert/strict";

import { startDevice } from "../../orbit-collab-core/test/helpers/lifecycle-devices.mjs";

it("a partial restore tells the member that the page is back but a decision is still archived", async t => {
  const device = await startDevice(t, {});
  const Plugin = device.load("orbit-identity/src/plugin.js");
  const dialogs = device.load("orbit-collab-core/lifecycle-dialog.js");
  t.mock.method(dialogs, "openRestoreDialog", async () => true);
  const failure = "You can restore only your own decisions.";
  const service = { retryActors: () => [], restoreOffer: async () => ({}), restore: async () => ({ operations: [{ state: "partial", errors: [{ target: "decision:1", error: failure }] }] }) };
  await Plugin.prototype.restoreFromMenu.call({ ensureReferencesStarted: async () => service }, { path: "Archive/plan.md", name: "plan.md" });
  assert.equal(device.notices.length, 1);
  assert.match(device.notices[0], /plan\.md/);
  assert.match(device.notices[0], /still|could not/);
  assert.ok(device.notices[0].includes(failure));
  assert.doesNotMatch(device.notices[0], /try again after syncing/);
});
