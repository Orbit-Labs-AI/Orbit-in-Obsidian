"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, activityRow, inboxPlugin, openView } = require("./views-env.cjs");

function watchScroll(element) {
  const { get, set } = Object.getOwnPropertyDescriptor(element.ownerDocument.defaultView.Element.prototype, "scrollTop");
  let writes = 0;
  Object.defineProperty(element, "scrollTop", { configurable: true, get, set(value) { writes++; set.call(this, value); } });
  return { drift: value => set.call(element, value), writes: () => { const seen = writes; writes = 0; return seen; } };
}

async function scrolling(t, kind, run) {
  const env = await viewsEnv(t);
  env.dom.css(".orbit-notify-list, .orbit-notify-pane-body", { height: "300px", "overflow-y": "auto" });
  env.dom.css(".orbit-notify-row", { height: "80px", "min-height": "0px" });
  const rows = Array.from({ length: 7 }, (_, index) => activityRow(index + 1, { kind }));
  const plugin = inboxPlugin(env, { inbox: rows });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(1000);
  const { list } = view.shell;
  await run({ env, plugin, view, list, rows, rowOf: ({ id }) => list.querySelector('.orbit-notify-row[data-id="' + id + '"]') });
  await view.onClose();
}

test("a scrolled section keeps its first visible row in place when a row arrives above it, and its distance from the top once that row has left", t => scrolling(t, "edit", async ({ env, plugin, view, list, rows, rowOf }) => {
  const { body } = view.panes.get("edits"), third = rows[2], fresh = activityRow(0);
  const below = row => rowOf(row).getBoundingClientRect().top - body.getBoundingClientRect().top;
  body.scrollTop = 180;
  const scroll = watchScroll(body), places = view.places(list);
  assert.deepEqual(places.get("edits"), { top: 180, id: third.id, offset: -20 });
  view.restore(list, places);
  assert.deepEqual([body.scrollTop, scroll.writes()], [180, 0], "a section that did not move is not scrolled");

  env.dom.css('[data-id="' + fresh.id + '"]', { height: "100px" });
  const { state } = plugin.delivery;
  plugin.delivery.state = { ...state, actors: { ...state.actors, bob: { ...state.actors.bob, inbox: [fresh, ...rows] } } };
  plugin.changed();
  await env.clock.advance(1000);
  assert.ok(rowOf(fresh));
  assert.deepEqual([body.scrollTop, below(third), scroll.writes()], [280, -20, 1]);

  rowOf(third).remove();
  body.scrollTop = 0;
  view.restore(list, places);
  assert.equal(body.scrollTop, 180);

  view.restore(list, new Map([["edits", { top: 10, id: fresh.id, offset: 50 }]]));
  assert.equal(body.scrollTop, 0, "never above the first row");
}));

test("a redraw scrolls the list back only when the drawing moved it by more than half a pixel, and leaves the sections alone", t => scrolling(t, "mention", async ({ env, view, list }) => {
  const { body } = view.panes.get("mentions");
  list.scrollTop = 120;
  body.scrollTop = 90;
  const outer = watchScroll(list), inner = watchScroll(body);
  for (const [drift, writes] of [[null, 0], [119.7, 0], [60, 1]]) {
    view.reconcile = (pane, ...rest) => {
      env.ReminderView.prototype.reconcile.call(view, pane, ...rest);
      if (drift !== null && pane.id === "mentions") outer.drift(drift);
    };
    view.renderList(view.shell, view.data);
    assert.deepEqual([Math.round(list.scrollTop), outer.writes()], [120, writes], "moved to " + drift);
    assert.deepEqual([body.scrollTop, inner.writes()], [90, 0]);
    outer.drift(120);
  }
}));

test("what Orbit Sync reports about its state redraws no inbox, a change of the notifications does", t => scrolling(t, "edit", async ({ env, view }) => {
  const { workspace } = env.host;
  let asked = 0;
  view.queue = () => { asked++; };
  workspace.trigger("orbit-sync:changed", { state: "synced" });
  assert.deepEqual([asked, Object.hasOwn(workspace._, "orbit-sync:changed")], [0, false]);
  workspace.trigger("orbit-notify:changed");
  assert.equal(asked, 1);
}));
