import assert from "node:assert/strict";
import { test } from "node:test";
import { openRecords } from "../../registry/open-records.ts";
import { accessModule, recordRule, recordRules } from "../../src/contracts/access.ts";
import { collection, contract, deviceSettings, questions, settings, text, type Contract } from "../../src/kernel/index.ts";
import { modules } from "../../src/modules/index.ts";

const yes = { yes: true } as const;
const GLOBAL_GUARD_IDS = new Set([accessModule.id, "flow-gate"]);

function undecided(all: readonly Contract[], open: readonly { readonly id: string }[]): string[] {
  const errors = all.filter(of => of.guards === true && !GLOBAL_GUARD_IDS.has(of.id)).map(of => `${of.id} guards everything beside access`);
  for (const of of all) if (of.guards === "shared" && !of.collections?.length) errors.push(`${of.id} guards records of its own, but has none`);
  const listed = new Set(open.map(({ id }) => id)), rules = all.flatMap(of => of.gives?.filter(gift => gift.to === recordRules) ?? []);
  for (const { id, place } of all.flatMap(of => of.collections ?? [])) {
    const count = rules.filter(rule => rule.id === id).length;
    if (count > 1) errors.push(`${id} has ${count} rules`);
    if (listed.delete(id)) { if (count || place === "device") errors.push(`${id} is listed as open, but ${count ? "has a rule" : "stays on one device"}`); }
    else if (!count && place !== "device") errors.push(`${id} is shared, but has no rule and no reason in registry/open-records.ts`);
  }
  return [...errors, ...[...listed].map(id => `${id} is listed as open, but nobody declares it`)];
}

test("only access and flow-gate guard everything, and each shared collection has a rule or a reason why every member may change it", () => {
  const kernel = contract({ id: "kernel", collections: [settings, deviceSettings, questions] });
  assert.deepEqual(undecided([kernel, ...modules.map(({ of }) => of)], openRecords), []);
});

test("a shared collection that nobody thought about, a second guard and a stale reason are each named", () => {
  const records = (id: string, place?: "device") => collection({ id, feature: "demo.records", name: { zh: "记录", en: "Records" }, key: { key: text(20) }, fields: { title: text(20) }, ...place && { place } });
  const bare = records("demo.bare"), ruled = records("demo.ruled"), here = records("demo.here", "device"), twice = records("demo.twice");
  const rule = (of: typeof bare) => recordRule(of, () => yes);
  const demo = contract({ id: "demo", guards: true, collections: [bare, ruled, here, twice], gives: [rule(ruled), rule(twice), rule(twice)] });
  assert.deepEqual(undecided([demo, contract({ id: "empty", guards: "shared" })], [{ id: "demo.ruled" }, { id: "demo.here" }, { id: "demo.gone" }]), [
    "demo guards everything beside access",
    "empty guards records of its own, but has none",
    "demo.bare is shared, but has no rule and no reason in registry/open-records.ts",
    "demo.ruled is listed as open, but has a rule",
    "demo.here is listed as open, but stays on one device",
    "demo.twice has 2 rules",
    "demo.gone is listed as open, but nobody declares it",
  ]);
});
