import { it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { lastVisit, noteVisit } = createRequire(import.meta.url)("../src/last-visit.js"), MINUTE = 60000;

function computer(visit = null) {
  const place = { store: null, device: { bulletinVisit: visit }, saveDevice: values => Object.assign(place.device, values) };
  return { looks: (head, at) => { noteVisit(place, { head, at }); return lastVisit(place); } };
}

it("without an account the last visit is kept on this computer, and an older one never replaces a later one", () => {
  const now = Date.now(), { looks } = computer();
  assert.deepEqual(looks("first", now - MINUTE), { head: "first", at: now - MINUTE });
  assert.deepEqual(looks("second", now), { head: "second", at: now });
  assert.deepEqual(looks("first", now - MINUTE), { head: "second", at: now });
});

it("a saved visit in the future is a later one for as long as two clocks may differ, and a wrong clock beyond that", () => {
  const now = Date.now();
  for (const [ahead, head] of [[5, "saved"], [60, "new"]]) assert.equal(computer({ head: "saved", at: now + ahead * MINUTE }).looks("new", now).head, head, `${ahead} minutes ahead`);
});
