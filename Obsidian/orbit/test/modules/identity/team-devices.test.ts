import { strict as assert } from "node:assert";
import { test } from "node:test";
import { identityLink, identityModule, invite, join, removeDevice, trustDevice } from "../../../src/contracts/identity.ts";
import { meet, Seat } from "./seats.ts";
import { readLink } from "../../../src/ui/index.ts";

test("one press can trust several devices, but a stale or removed key cancels the whole answer", { tags: ["identity.known-devices"] }, async t => {
  const a = await Seat.at("Mac", { team: true }), b = await Seat.at("Phone", { team: true }), c = await Seat.at("Pad", { team: true });
  const all = [a, b, c];
  t.after(async () => { for (const seat of all) await seat.orbit.close(); });
  await meet(...all);
  await a.press(join, { name: "Ren" });
  const { address } = (await a.orbit.me.call(invite, {})).out;
  assert.deepEqual(readLink(identityLink, address), { source: a.host.key, invitedBy: "Ren" });
  assert.equal(await b.is(a), "waiting");
  const key = b.host.key!, other = c.host.key!;
  const trust = (also: string) => a.press(trustDevice, { key, also: [{ key: also, seen: [] }] });
  await assert.rejects(trust("unseen"), { code: "unknown" });
  assert.equal(await a.is(b), "waiting");
  await trust(other);
  assert.deepEqual([await a.is(b), await a.is(c)], ["mine", "mine"]);
  await a.press(removeDevice, { key: other });
  await assert.rejects(trust(other), { code: "gone" });
  assert.equal(await a.is(c), "gone");
});

test("an invitation exposes a team-only link to a read, never to a trust operation", { tags: ["identity.invite"] }, () => {
  const link = identityModule.gives.find(one => one.id === "identity.link");
  assert.equal(link?.when?.workspace, "team");
  assert.equal(link?.to.id, "ways");
  assert.equal((link?.data as { invokes?: { does: string } } | undefined)?.invokes?.does, "read");
});
