import { it } from "node:test";
import assert from "node:assert/strict";

import { createPageHost } from "./helpers/page-host.cjs";

it("a partial restore tells the member that the page is back but a decision is still archived", async t => {
  const { plugin, load, fileAt, notices } = await createPageHost(t, { files: { "Archive/plan.md": "Text" } });
  const failure = "You can restore only your own decisions.";
  load("orbit-collab-core/lifecycle-dialog.js").openRestoreDialog = async () => true;
  const { LifecycleService } = load("orbit-collab-core/lifecycle-service.js");
  const service = Object.assign(Object.create(LifecycleService.prototype), {
    retryActors: () => [], restoreOffer: async () => ({}),
    restore: async () => ({ operations: [{ state: "partial", errors: [{ target: "decision:1", error: failure }] }], left: [] }),
  });
  plugin.ensureReferencesStarted = async () => service;
  await plugin.restoreFromMenu(fileAt("Archive/plan.md"));
  const told = notices.map(notice => notice.messageEl.textContent);
  assert.equal(told.length, 1);
  assert.match(told[0], /plan\.md/);
  assert.match(told[0], /still|could not/);
  assert.ok(told[0].includes(failure));
  assert.doesNotMatch(told[0], /try again after syncing/);
});
