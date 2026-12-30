import assert from "node:assert/strict";
import { test } from "node:test";
import { activityMain } from "../../../src/contracts/activity.ts";
import { commentOf, comments, createComment } from "../../../src/contracts/comment.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { views, type Draw } from "../../../src/kernel/index.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { forged, SignedSeat, sync } from "../identity/signed-seats.ts";
import { activity, comment, note } from "./fixture.ts";

test("the page names somebody once his computer is confirmed, and says of what he has not signed that its author isn’t known yet", { timeout: 45_000, tags: ["activity.timeline"] }, async t => {
  const world = new SigningWorld(4136), ann = await SignedSeat.at(world, "Ann", [comment, activity]), bob = await SignedSeat.at(world, "Bob", [comment]);
  const dom = domHost(), el = dom.win.document.createElement("div"), end = new AbortController(), { orbit } = ann.device;
  t.after(async () => { end.abort(); dom.dispose(); await ann.close(); await bob.close(); });
  dom.win.document.body.append(el);
  await bob.call(createComment, { on: { item: note }, text: "Tide table" });
  await sync(ann, bob);
  const stay = orbit.stay(orbit.me, end.signal), given = Promise.withResolvers<Draw>();
  stay.items(views, all => { const one = all.find(({ id }) => id === activityMain.id); if (one) void Promise.resolve(one.code ?? one.load()).then(code => given.resolve(code as Draw), given.reject); });
  void (await world.finish(given.promise))({ el, signal: end.signal, input: {}, host: dom.host, title() {}, close() {}, keep() {}, pressed: () => orbit.press() } as never, stay as never);
  const shown = async () => {
    for (let turn = 0; turn < 12; turn++) { await world.run(world.now + 100); dom.flushFrames(); await new Promise(done => setImmediate(done)); }
    return (title: string) => [...el.querySelectorAll("[data-id]")].map(row => row.textContent!).filter(words => words.includes(title)).join();
  };
  assert.match((await shown())("Tide table"), /Somebody not known yet: /);
  await ann.call(trustDevice, { key: bob.pocket.host.key!, person: bob.person });
  assert.match((await shown())("Tide table"), /Bob: /);
  await ann.receive(forged(bob, "forgedforbob", createComment.id, { in: comments.id, id: commentOf("forged"), made: true, seen: [], set: { said: { text: "Never said", names: [] } } }));
  const rows = await shown();
  assert.match(rows("Never said"), /Somebody not known yet: /);
  assert.doesNotMatch(rows("Never said"), /Bob/);
  assert.match(rows("Tide table"), /Bob: /);
});
