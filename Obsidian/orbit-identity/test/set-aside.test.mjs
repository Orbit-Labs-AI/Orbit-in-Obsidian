import { test } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const BOBS = "Team/Bob (@bob)/任务与待办.md";
const SHARED = { path: BOBS, owner: "bob", stage: "converted-twice", line: null, message: "One mention was made into two tasks before the devices had synced, and both have the same ID. The owner of this note settles it with Keep both tasks, under Identity and members." };

async function overview(t, actor, entry) {
  const host = createObsidian(), { app, clock } = host, listeners = new Set(), kept = [], held = [entry];
  await host.start();
  const { source } = host.sandbox();
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  const plugin = {
    app, dialogs: new Set(), settings: { language: "en" }, journal: { get: () => null, errors: () => [] }, getActor: () => actor, getMembers: () => [{ id: "alice", label: "alice" }, { id: "bob", label: "bob" }],
    admins: () => [], isAdmin: () => false, problems: () => [], subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, registerEvent() {}, notifyError(error) { throw error; },
    workspaceService: { setAside: () => [...held], recheck() {}, async keepBothTasks(path) { kept.push(path); held.length = 0; } },
  };
  const { IdentityOverviewModal } = source("orbit-identity/src/dialogs.js"), modal = new IdentityOverviewModal(plugin);
  modal.open();
  t.after(async () => { modal.close(); await host.dispose(); });
  await clock.advance(100);
  const banner = () => modal.contentEl.querySelector(".orbit-identity-set-aside");
  return { banner, kept, clock, keep: () => modal.contentEl.querySelector('[data-action="keep-both-tasks"]') };
}

test("the owner of a note in which two tasks share an ID keeps both with one button, and the notice goes", async t => {
  const d = await overview(t, "bob", SHARED);
  assert.match(d.banner().textContent, /One mention was made into two tasks/);
  assert.equal(d.keep().textContent, "Keep both tasks");
  d.keep().click();
  await d.clock.advance(100);
  assert.deepEqual([d.kept, d.banner()], [[BOBS], null]);
});

test("a colleague reads who can settle two tasks that share an ID, and a damaged note offers no such button", async t => {
  const colleague = await overview(t, "alice", SHARED);
  assert.match(colleague.banner().textContent, /The owner of this note settles it/);
  assert.ok(!colleague.keep());
  assert.ok(!(await overview(t, "bob", { ...SHARED, stage: "duplicate-id", message: "Duplicate task/block ID" })).keep());
});
