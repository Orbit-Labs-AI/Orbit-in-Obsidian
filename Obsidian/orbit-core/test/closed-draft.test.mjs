import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const MINUTE = 60000;
const settle = () => new Promise(resolve => setImmediate(resolve));

function scene({ authors = ["alice"], reopen = () => {}, ...words } = {}) {
  const env = createEnvironment(), owner = { active: true }, log = [];
  let actor = "alice";
  const { offerDraft, waitsForUndo } = loadOrbitModule("collab/closed-draft.js");
  const run = async action => { try { await action(); } catch (error) { log.push(error.message); } };
  const offer = { owner, authors, run, actor: () => actor, reopen: () => { log.push("reopened"); return reopen(); }, expired: () => log.push("expired"), ...words };
  const shown = () => { env.flushFrames(); return env.doc.querySelectorAll(".orbit-ui-toast:not(.is-leaving)"); };
  return {
    env, owner, log, shown,
    offer: () => offerDraft(env.doc, offer),
    waits: () => waitsForUndo(owner),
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

  it("keeps them without a limit when their author is not signed in as the dialog closes, and says whose they are", async () => {
    const s = scene({ authors: ["alice", "carol"] });
    s.as("bob");
    s.offer();
    s.env.tick(MINUTE);
    assert.deepEqual([s.shown().length, s.waits(), s.log], [1, true, []]);
    assert.match(s.shown()[0].textContent, /@alice, @carol/);
    s.as("carol");
    await s.press("toast-action");
    assert.deepEqual([s.shown().length, s.log], [0, ["reopened"]]);
  });

  it("offers them for ten seconds as ever while the account cannot be read", async () => {
    const s = scene();
    s.as(null);
    s.offer();
    s.env.tick(MINUTE);
    assert.deepEqual([s.shown().length, s.log], [0, ["expired"]]);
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

  it("counts as unsaved work of its plugin until the words are back or given up, also after a refusal", async () => {
    const s = scene();
    assert.equal(s.waits(), false);
    s.offer();
    assert.equal(s.waits(), true);
    s.as("bob");
    await s.press("toast-action");
    s.env.tick(MINUTE);
    assert.equal(s.waits(), true);
    s.as("alice");
    await s.press("toast-action");
    assert.equal(s.waits(), false);
    s.offer();
    s.env.tick(MINUTE);
    assert.equal(s.waits(), false);
  });

  it("can be told in the caller's own words, for as long as the caller says, and without an owner", async () => {
    const s = scene({ text: "Your comment was not saved.", label: "Open", timeoutMs: 0, owner: undefined });
    s.offer();
    s.env.tick(MINUTE);
    assert.equal(s.shown().length, 1);
    assert.match(s.shown()[0].textContent, /Your comment was not saved\..*Open/);
    await s.press("toast-action");
    assert.deepEqual([s.shown().length, s.log], [0, ["reopened"]]);
  });

  it("can be withdrawn by whoever offered it, also after it was refused, and that is not an expiry", async () => {
    for (const refused of [false, true]) {
      const s = scene(), offer = s.offer();
      if (refused) { s.as("bob"); await s.press("toast-action"); }
      assert.equal(s.shown().length, 1);
      offer.close();
      s.env.tick(MINUTE);
      assert.deepEqual([s.shown().length, s.log.filter(line => line === "expired")], [0, []]);
    }
  });

  it("says whether it still holds them: until they are back, given up or withdrawn, also while a refused one is offered again", async () => {
    const ways = { "toast-action": s => s.press("toast-action"), "dismiss": s => s.press("dismiss"), "timeout": s => s.env.tick(MINUTE), "withdrawn": (_s, offer) => offer.close() };
    for (const [way, end] of Object.entries(ways)) {
      const s = scene(), offer = s.offer();
      assert.equal(offer.open, true);
      if (way !== "timeout") { s.as("bob"); await s.press("toast-action"); s.as("alice"); assert.equal(offer.open, true); }
      await end(s, offer);
      assert.equal(offer.open, false, way);
    }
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

describe("unsaved words from a window of its own", () => {
  function windows() {
    const main = createEnvironment(), popout = createEnvironment(), owner = { active: true }, log = [];
    let actor = "alice";
    const { offerDraft } = loadOrbitModule("collab/closed-draft.js", { globals: { document: main.doc, setInterval: main.win.setInterval, clearInterval: main.win.clearInterval } });
    const run = async action => { try { await action(); } catch (error) { log.push(error.message); } };
    const shownIn = env => { env.flushFrames(); return env.doc.querySelectorAll(".orbit-ui-toast:not(.is-leaving)"); };
    return {
      main, popout, owner, log,
      offer: () => offerDraft(popout.element("div"), { owner, authors: ["alice"], run, actor: () => actor, reopen: () => { log.push("reopened"); }, expired: () => log.push("expired") }),
      as: login => { actor = login; },
      closeWindow: () => { popout.win.closed = true; },
      shown: () => ({ popout: shownIn(popout).length, main: shownIn(main).length }),
      press: async env => { shownIn(env)[0].querySelector('[data-action="toast-action"]').click(); await settle(); },
    };
  }

  it("are offered there while it is open, and go on in the main window with the full time once it has closed", () => {
    const s = windows(), offer = s.offer();
    s.main.tick(5000);
    assert.deepEqual(s.shown(), { popout: 1, main: 0 });
    s.closeWindow();
    s.main.tick(1000);
    assert.deepEqual([s.shown().main, offer.open], [1, true]);
    s.main.tick(9900);
    assert.deepEqual([s.shown().main, offer.open, s.log], [1, true, []]);
    s.main.tick(200);
    assert.deepEqual([s.shown().main, offer.open, s.log, s.main.counters.intervals], [0, false, ["expired"], 0]);
  });

  it("come back from the main window, also after another account was refused in the window that closed", async () => {
    for (const refused of [false, true]) {
      const s = windows(), offer = s.offer();
      if (refused) { s.as("bob"); await s.press(s.popout); s.as("alice"); }
      s.closeWindow();
      s.main.tick(refused ? MINUTE : 1000);
      await s.press(s.main);
      s.main.tick(MINUTE);
      assert.deepEqual([s.shown().main, offer.open, s.log.at(-1), s.main.counters.intervals], [0, false, "reopened", 0]);
    }
  });

  it("are offered in the main window from the start when theirs has closed before", () => {
    const s = windows();
    s.closeWindow();
    const offer = s.offer();
    assert.deepEqual([s.shown().main, offer.open, s.main.counters.intervals], [1, true, 0]);
  });

  it("are no longer held once their plugin has stopped, the offer is withdrawn or no window is left", () => {
    const ends = {
      "the plugin has stopped": s => { s.owner.active = false; },
      "the offer is withdrawn": (_s, offer) => offer.close(),
      "no window is left": s => { s.main.win.closed = true; },
    };
    for (const [name, end] of Object.entries(ends)) {
      const s = windows(), offer = s.offer();
      s.closeWindow();
      end(s, offer);
      s.main.tick(MINUTE);
      assert.deepEqual([s.shown().main, offer.open, s.main.counters.intervals], [0, false, 0], name);
    }
  });
});
