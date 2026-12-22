import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const MINUTE = 60000;
const settle = () => new Promise(resolve => setImmediate(resolve));

function scene({ authors = ["alice"], reopen = () => {} } = {}) {
  const env = createEnvironment(), owner = { active: true }, log = [];
  let actor = "alice";
  const { offerDraft } = loadOrbitModule("collab/closed-draft.js");
  const run = async action => { try { await action(); } catch (error) { log.push(error.message); } };
  const offer = { owner, authors, run, actor: () => actor, reopen: () => { log.push("reopened"); return reopen(); }, expired: () => log.push("expired") };
  const shown = () => { env.flushFrames(); return env.doc.querySelectorAll(".orbit-ui-toast:not(.is-leaving)"); };
  return {
    env, owner, log, shown,
    offer: () => offerDraft(env.doc, offer),
    as: login => { actor = login; },
    press: async action => { shown()[0].querySelector(`[data-action="${action}"]`).click(); await settle(); },
  };
}

describe("a dialog that closed with unsaved words in it", () => {
  it("offers Undo for ten seconds and tells its owner once when nobody took it", async () => {
    const s = scene();
    s.offer();
    assert.equal(s.shown().length, 1);
    s.env.tick(9900);
    assert.deepEqual([s.shown().length, s.log], [1, []]);
    s.env.tick(200);
    assert.deepEqual([s.shown().length, s.log], [0, ["expired"]]);
  });

  it("gives them back once, and then nothing is offered or expires any more", async () => {
    const s = scene();
    s.offer();
    await s.press("toast-action");
    s.env.tick(MINUTE);
    assert.deepEqual([s.shown().length, s.log], [0, ["reopened"]]);
  });

  it("keeps them for their author when another account presses Undo, for as long as it takes", async () => {
    for (const other of ["bob", null]) {
      const s = scene();
      s.offer();
      s.as(other);
      await s.press("toast-action");
      s.env.tick(MINUTE);
      assert.deepEqual([s.shown().length, s.log], [1, ["Reopen drafts with the account that wrote them."]]);
      s.as("alice");
      await s.press("toast-action");
      s.env.tick(MINUTE);
      assert.deepEqual([s.shown().length, s.log.slice(1)], [0, ["reopened"]]);
    }
  });

  it("keeps them when they cannot be opened again right now", async () => {
    let fails = true;
    const s = scene({ reopen: async () => { if (fails) throw new Error("Not ready"); } });
    s.offer();
    await s.press("toast-action");
    s.env.tick(MINUTE);
    assert.deepEqual([s.shown().length, s.log], [1, ["reopened", "Not ready"]]);
    fails = false;
    await s.press("toast-action");
    assert.deepEqual([s.shown().length, s.log.slice(2)], [0, ["reopened"]]);
  });

  it("lets go of them when the person dismisses the notice, and offers nothing while its plugin is not running", async () => {
    const s = scene();
    s.offer();
    await s.press("dismiss");
    assert.deepEqual([s.shown().length, s.log], [0, ["expired"]]);
    s.owner.active = false;
    s.offer();
    assert.deepEqual([s.shown().length, s.log], [0, ["expired", "expired"]]);
  });
});
