import { strict as assert } from "node:assert";
import { test } from "node:test";
import { members, type Members } from "../../../src/contracts/identity.ts";
import { Seat } from "./seats.ts";
import { names } from "../../../src/modules/identity/team/members/names.ts";
import type { Stamp } from "../../../src/kernel/index.ts";

test("only self-attributed claims identify a member; unknown devices, other writers and agents do not identify me", { tags: ["identity.members"] }, () => {
  const me = { key: "mac", device: "mac", person: "p" };
  const row = { person: "gh-mei", name: "Mei", was: ["May"], ids: ["p"], hue: 45, left: null };
  const stamp: Stamp = { act: "a.1", n: 1, device: "mac", by: { person: "p" } };
  const read = (proof: Stamp | null) => names([row], () => proof, new Map(), me);
  for (const invalid of [null, { ...stamp, by: { person: "q" } }, { ...stamp, by: { person: "p", agent: { id: "helper" } } }]) {
    assert.equal(read(invalid).of("p"), null);
  }
  assert.equal(read({ ...stamp, device: "unknown" }).of("p")?.me, false);
  const mine = read(stamp).of("p");
  assert.deepEqual([mine?.key, mine?.me, mine?.also], ["gh-mei", true, ["May", "mei"]]);
});

test("only a team offers a member list, and it cannot give a right or invent a member", { tags: ["identity.members"] }, async t => {
  for (const team of [true, false]) {
    const seat = await Seat.at("Mac", { team });
    t.after(() => seat.orbit.close());
    const named: Members[] = [];
    const stop = seat.orbit.me.items(members, items => {
      named.splice(0, named.length, ...items.flatMap(item => item.code ? [item.code] : []));
    });
    await seat.rest();
    assert.equal(named.length, team ? 1 : 0);
    assert.deepEqual(named[0]?.list() ?? [], []);
    assert.equal(named[0]?.of("gh-ada") ?? null, null);
    assert.deepEqual(seat.identity.mine(), [seat.person]);
    stop();
  }
});
