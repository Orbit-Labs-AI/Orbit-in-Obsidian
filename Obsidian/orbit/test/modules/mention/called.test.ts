import assert from "node:assert/strict";
import { test } from "node:test";
import { Names } from "../../../src/modules/mention/names.ts";
import { reader } from "../../../src/modules/mention/reads.ts";

const ada = { to: "person", person: "p-a" } as const, bob = { to: "person", person: "p-b" } as const;
const crew = { to: "group", group: "crew" } as const, all = { to: "everyone" } as const;
const roster = new Names([
  { address: ada, names: ["Ada"] },
  { address: bob, names: ["Bob", "小鲍"] },
  { address: crew, names: ["Crew"] },
  { address: { to: "agent", person: "p-a", agent: "alphaino" }, names: ["AlphainO"] },
], true);
const reads = reader(() => roster);
const ask = "@Bob please look at the plan", change = "@Bob the contract says 45 days, which is right?";

test("one notice per newly named person, group or broadcast, never the author, an agent, a quotation or literal text", { tags: ["mention.called", "mention.everyone"] }, () => {
  const after = "@Ada @Bob 请@小鲍看 @Crew @all @所有人 @{everyone} @AlphainO @{Ada@AlphainO}";
  assert.deepEqual(reads.called("", after, ada.person), [bob, crew, all]);
  assert.deepEqual(reads.called("", "> @Bob\n\n`@Ada` %% @Bob %%\n\n```\n@Crew\n```", null), []);
  assert.deepEqual(reads.called("", "> [!note]\n> @Bob", null), [bob]);
  assert.deepEqual(reader(() => new Names([], false)).called("", after, null), []);
});

test("moving or correcting a passage stays quiet; a rewrite or an additional occurrence tells the person once", { tags: ["mention.called"] }, () => {
  assert.deepEqual(reads.called(ask + "\n\nNext", "Next\n\n" + ask, null), []);
  assert.deepEqual(reads.called(ask, ask + "s", null), []);
  assert.deepEqual(reads.called(ask, ask + ", @Ada", null), [ada]);
  assert.deepEqual(reads.called(ask, ask + " before Friday ends", null), [bob]);
  assert.deepEqual(reads.called(ask, change, null), [bob]);
  assert.deepEqual(reads.called(ask, change, null, { again: false }), []);
  const header = "---\norbit_notify_rewrites: false\n---\n";
  assert.deepEqual(reads.called(ask, header + change, null), []);
  assert.deepEqual(reads.called(ask, header + change + "\n\n" + ask, null), [bob]);
  assert.deepEqual(reads.called(ask, "---\norbit_notify_round: 3\n---\n" + ask, null), []);
});

test("above the dev.23 comparison budget only a higher count tells somebody", { tags: ["mention.called"] }, () => {
  const lines = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix} ${i}`).join("\n\n");
  assert.deepEqual(reads.called(lines(ask, 500), lines(change, 500), null), [bob]);
  assert.deepEqual(reads.called(lines(ask, 501), lines(change, 501), null), []);
  assert.deepEqual(reads.called(lines(ask, 501), lines(change, 502), null), [bob]);
});
