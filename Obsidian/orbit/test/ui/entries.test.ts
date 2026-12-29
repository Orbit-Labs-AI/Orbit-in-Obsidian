import assert from "node:assert/strict";
import { test } from "node:test";
import { state } from "../../src/ui/component.ts";
import { assertFacts, type Fact, type Row } from "../../src/ui/entries.ts";
import { needing } from "../../src/ui/needs.ts";
import { domHost } from "./dom-host.ts";

type Line = { readonly id: string };
const fact = (more: Partial<Fact<Line>> = {}): Fact<Line> => ({ id: "due", name: ["截止日期", "Due date"], width: 120, draw: row => row.id, ...more });
/** The same fact for the rows of any list or table, which are unknown to what measures them. */
const wide = (more: Partial<Fact<Row>> = {}): Fact<Row> => ({ id: "due", name: ["截止日期", "Due date"], width: 120, draw: () => "line", ...more });

test("facts that are declared well are taken as they are", () => {
  assert.doesNotThrow(() => assertFacts([fact(), fact({ id: "state", name: ["状态", "State"], width: 84, least: 60 })], "list.facts"));
});

test("a fact without an ID of its own, with blank words or with a width that is no number above zero is refused where it was written", () => {
  assert.throws(() => assertFacts([fact({ id: "" })], "list.facts"), /^Error: list\.facts: a fact needs an ID of its own$/);
  assert.throws(() => assertFacts([fact({ name: ["截止日期", " "] })], "list.facts"), /^Error: list\.facts\.due: words must not be empty in either language$/);
  for (const width of [0, -15, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => assertFacts([fact({ width })], "list.facts"), new RegExp(`^Error: list\\.facts\\.due: width must be a number above zero, got ${width}$`));
    assert.throws(() => assertFacts([fact({ least: width })], "list.facts"), new RegExp(`^Error: list\\.facts\\.due: least must be a number above zero, got ${width}$`));
  }
});

test("a list or a table refuses facts that are declared badly when it takes them", t => {
  const env = domHost();
  t.after(env.dispose);
  const take = (facts: readonly Fact<Row>[]) => () => needing({ life: env.life, host: env.host }, { current: null }, state(16), () => facts);
  assert.doesNotThrow(take([wide()]));
  assert.throws(take([wide({ id: "" })]), /^Error: needs\.facts: a fact needs an ID of its own$/);
  assert.throws(take([wide({ name: ["截止日期", " "] })]), /^Error: needs\.facts\.due: words must not be empty in either language$/);
  assert.throws(take([wide({ width: 0 })]), /^Error: needs\.facts\.due: width must be a number above zero, got 0$/);
});
