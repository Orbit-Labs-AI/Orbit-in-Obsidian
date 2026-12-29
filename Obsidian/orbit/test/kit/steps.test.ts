import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { fixture } from "../build/fixture.ts";
import { assertSteps, countSteps } from "./count-steps.ts";

const walks = "export const walk = n => { let sum = 0; for (let i = 0; i < n; i++) sum += i; return sum; };";

test("steps are the same each time, twice as many for twice the work, and only those of our sources", async t => {
  const root = fixture(t, { "src/walk.mjs": walks, "other/walk.mjs": walks });
  const [ours, others] = await Promise.all(["src", "other"].map(async folder =>
    (await import(pathToFileURL(join(root, folder, "walk.mjs")).href) as { walk(n: number): number }).walk));
  const steps = countSteps(), cost = (work: () => unknown) => { steps(); work(); return steps(); };
  const once = cost(() => ours!(1000));
  assert.ok(once >= 1000, String(once));
  assert.equal(cost(() => ours!(1000)), once);
  assert.equal(cost(() => ours!(2000)) - once, 1000);
  assert.equal(cost(() => others!(1000)), 0);
});

test("more steps than allowed are red and named", () => {
  const notes: string[] = [], t = { diagnostic: (note: string) => { notes.push(note); } };
  assertSteps(t, 300, 300, "a click");
  assert.throws(() => assertSteps(t, 301, 300, "a click"), /a click took 301 steps, at most 300/);
  assert.deepEqual(notes, ["a click: 300 steps of at most 300", "a click: 301 steps of at most 300"]);
});
