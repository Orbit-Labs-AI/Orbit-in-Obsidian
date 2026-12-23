import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const ARCHIVED = Object.freeze({ state: "archived", at: "2026-12-20T08:00:00.000Z", actor: "bob" }), DELETED = Object.freeze({ ...ARCHIVED, state: "deleted" });
const task = (id, nativeKind = "task") => ({ id, kind: "task", nativeKind, assignees: ["alice"], values: { title: id, status: "todo" } });

async function openProfile(t, tasks, { isRead = true } = {}) {
  const host = createObsidian(), { app, clock } = host, fates = new Map(), listeners = new Set();
  await host.start();
  const { source } = host.sandbox();
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  const api = {
    version: 1, list: kind => (kind === "task" ? tasks : []),
    references: { version: 1, ready: () => isRead, recordState: (kind, id) => (kind === "task" && fates.get(id)) || null },
  };
  app.plugins.plugins["orbit-identity"] = { api };
  const plugin = {
    app, api, dialogs: new Set(), settings: { language: "en" }, getActor: () => "alice", getMembers: () => [{ id: "alice", label: "Alice", aliases: [] }], isAdmin: () => false,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, memberTaskFile: async () => null, notifyError() {},
  };
  const { MemberProfileModal } = source("orbit-identity/src/dialogs.js"), modal = new MemberProfileModal(plugin, "alice");
  t.after(async () => { modal.close(); await host.dispose(); });
  modal.open();
  await clock.advance(1000);
  return {
    numbers: () => [...modal.contentEl.querySelectorAll(".orbit-identity-stat-value")].map(el => el.textContent),
    async page(fate, ...ids) {
      for (const id of ids) if (fate) fates.set(id, fate); else fates.delete(id);
      app.workspace.trigger("orbit-references:changed", {});
      await clock.advance(1000);
    },
    async readsPages() {
      isRead = true;
      app.workspace.trigger("orbit-references:changed", {});
      await clock.advance(1000);
    },
  };
}

describe("the numbers in a member's profile", () => {
  it("leave out what was archived or deleted with its page, and count it again when the page is back, also while the profile is open", async t => {
    const profile = await openProfile(t, [task("t1"), task("t2"), task("t3"), task("m1", "mention")]);
    assert.deepEqual(profile.numbers(), ["3", "1"]);
    await profile.page(ARCHIVED, "t1", "m1");
    await profile.page(DELETED, "t2");
    assert.deepEqual(profile.numbers(), ["1", "0"]);
    await profile.page(null, "t1", "t2", "m1");
    assert.deepEqual(profile.numbers(), ["3", "1"]);
  });

  it("follow as soon as Orbit has read what became of the pages", async t => {
    const profile = await openProfile(t, [task("t1"), task("t2")], { isRead: false });
    await profile.page(ARCHIVED, "t1");
    assert.deepEqual(profile.numbers(), ["2", "0"]);
    await profile.readsPages();
    assert.deepEqual(profile.numbers(), ["1", "0"]);
  });
});
