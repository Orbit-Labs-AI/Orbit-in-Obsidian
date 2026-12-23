import { it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createTeam, page, HOUR } from "./helpers/member-devices.mjs";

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

for (const hours of [6, 72]) {
  it(`a visit from a device whose clock ran ${hours} hours ahead gives way to the next one on every device of the member`, async t => {
    const team = createTeam(t, { files: { "Home.md": page(["# Home"]) } }), { clock } = team, desk = await team.ready("bob", "desk"), bag = await team.ready("bob", "bag"), both = [desk, bag], right = clock.now();
    const share = async () => {
      for (const device of both) await clock.until(device.flush());
      await team.share(...both);
      await clock.advance(1000);
      return both.map(device => device.plugin.store().get("visit:head"));
    };
    const looks = async (device, head, at = clock.now()) => {
      await clock.until(device.plugin.markVisit(head, at));
      return share();
    };
    clock.setWallClock(right + hours * HOUR);
    await clock.until(desk.plugin.markVisit("first", clock.now()));
    await clock.until(desk.flush());
    clock.setWallClock(right + MINUTE);
    await share();
    assert.deepEqual(await looks(bag, "second"), ["second", "second"]);
    await clock.advance(HOUR);
    assert.deepEqual(await looks(desk, "third"), ["third", "third"]);
    assert.deepEqual(await looks(bag, "second", clock.now() - HOUR / 2), ["third", "third"], "an older visit");
    await clock.advance((hours + 1) * HOUR);
    assert.deepEqual(await share(), ["third", "third"], "after the wrong time has passed");
  });
}

it("a saved visit in the future is a later one for as long as two clocks may differ, and a wrong clock beyond that", () => {
  const now = Date.now();
  for (const [ahead, head] of [[5, "saved"], [60, "new"]]) assert.equal(computer({ head: "saved", at: now + ahead * MINUTE }).looks("new", now).head, head, `${ahead} minutes ahead`);
});
