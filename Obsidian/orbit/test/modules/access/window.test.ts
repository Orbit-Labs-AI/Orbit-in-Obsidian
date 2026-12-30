import assert from "node:assert/strict";
import test from "node:test";
import { accessWindow, checkAccess, confirmPeople, enforceRules, foldersPart, openAccess, places, updateRule } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { settingsParts, updateSettings, type Line } from "../../../src/kernel/index.ts";
import { named } from "../identity/named.ts";
import { home } from "./home.ts";

const team = async (names: readonly (readonly [string, string])[]) => {
  const one = await home({ "Finance/Budget.md": "Budget" }, { team: true, person: "alice", more: [named(new Map(names), "alice")] });
  one.orbit.setRole("maintainer");
  await one.world.finish(one.orbit.part("identity").start());
  await one.press(updateSettings, { for: "team", set: { [privateFolder.id]: "", [enforceRules.id]: true } });
  await one.world.run();
  return one;
};

test("only a maintainer may confirm inherited access names, only when each is known and distinct", { tags: ["access.previous-assignments"] }, async t => {
  for (const second of ["Eve Ward", "Dan Chen", ""]) {
    const one = await team([["dan", "Dan Chen"], ["eve", second]]);
    t.after(() => one.close());
    const { orbit, world } = one, key = "place:legacyfinance";
    await world.finish(orbit.store.commit({
      by: { person: "alice" }, via: "test", op: "access.import",
      do: [{ in: places.id, id: key, made: true, seen: [],
        old: { from: "team/access", place: "Finance", edition: "team", sum: "a".repeat(20) },
        set: { path: "Finance", edits: "owners", locked: false, duty: "", "owners/dan": true, "owners/eve": true } }],
    }, orbit.me.signal));
    await world.run();
    const check = () => one.finish(orbit.me.call(checkAccess, { path: "Finance/Budget.md", person: "dan" }));
    const confirm = () => one.press(confirmPeople, { paths: ["Finance"] }, { expect: orbit.me.get(places, key)!.$.revision });
    assert.equal((await check()).may, false);
    assert.equal((await check()).about.unconfirmed, true);
    if (second !== "Eve Ward") {
      await assert.rejects(confirm(), { code: "unclear" });
      assert.equal((await check()).may, false);
      continue;
    }
    orbit.setRole(null);
    await assert.rejects(confirm());
    orbit.setRole("maintainer");
    await confirm();
    const after = await check();
    assert.equal(after.about.unconfirmed, false);
    assert.equal(after.may, true);
    assert.deepEqual(after.about.owners.map(one => one.person).sort(), ["dan", "eve"]);
  }
});

test("Team settings show each folder's current sentence and give a lost folder a way to choose another", { tags: ["access.change-rule", "access.rules"] }, async t => {
  const one = await team([["dan", "Dan Chen"]]);
  const life = new AbortController(), stay = one.orbit.stay(one.orbit.me, life.signal);
  t.after(async () => { life.abort(); await one.close(); });
  let lines: readonly Line[] = [];
  stay.items(settingsParts, items => {
    const found = items.find(one => one.id === foldersPart.id);
    if (found?.code) found.code(stay, rows => { lines = rows; });
  });
  await one.press(updateRule, { path: "Finance", edits: "owners", owners: { add: ["dan"] } });
  await one.world.run();
  assert.equal(lines[0]?.kind, "row", "above the folders stands what their rules do, with the way to one more");
  const line = lines.find(row => row.kind === "item");
  assert.ok(line?.kind === "item");
  assert.deepEqual([line.name.en, line.beside?.en], ["Finance", "Can edit: Dan Chen"]);
  assert.ok(line.acts?.some(act => "opens" in act && act.opens === accessWindow));
  await one.move("Finance", "Budget", { is: "carrier" });
  await one.world.run();
  assert.ok(lines.some(row => row.kind === "todo" && row.says.en.includes("Finance") && row.act));
  const offered = () => lines.flatMap(row => row.kind === "item" ? row.acts?.map(({ name }) => name?.en) ?? [] : []);
  await one.press(updateRule, { path: "Budget", edits: "owners", owners: { add: ["dan"] } });
  await one.world.run();
  assert.deepEqual(offered(), ["Change the rule"]);
  one.orbit.setRole(null);
  await one.world.run();
  assert.deepEqual(offered(), ["Show the rule"], "whoever may not change a rule isn't offered to");
  assert.equal(one.offers(updateRule, { path: "Budget", edits: "everyone" }), false);
  assert.equal(one.offers(openAccess, { path: "Budget" }), true);
});
