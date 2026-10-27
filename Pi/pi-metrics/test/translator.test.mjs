import assert from "node:assert/strict";
import test from "node:test";
import { parseTranslatorReceipt, translatorUsage } from "../translator.ts";
import { sessionTotals } from "../metrics.ts";
import { translatorEntry, translatorReceipt } from "./translator-fixture.mjs";

const expected = { input: 100, output: 40, cacheRead: 10, cacheWrite: 5, cost: .004 };

test("Translator v1 receipts validate complete Pi Usage and scalar metadata without inventing defaults", () => {
  const receipt = translatorReceipt();
  assert.deepEqual(parseTranslatorReceipt(receipt), receipt);
  const copy = parseTranslatorReceipt(receipt);
  receipt.usage.output = 999; receipt.usage.cost.total = 900;
  assert.equal(copy.usage.output, 40); assert.equal(copy.usage.cost.total, .004);
  for (const direction of ["input", "output", "subagent"]) {
    assert.equal(parseTranslatorReceipt(translatorReceipt({ usage: null, direction, status: "error" })).usage, null);
  }
  const minimal = translatorReceipt(); delete minimal.usage.reasoning; delete minimal.usage.cacheWrite1h;
  assert.deepEqual(parseTranslatorReceipt(minimal), minimal, "optional subsets remain absent");
  for (const key of Object.keys(translatorReceipt())) {
    const missing = translatorReceipt(); delete missing[key];
    assert.equal(parseTranslatorReceipt(missing), null, `missing ${key}`);
  }
  for (const invalid of [null, [], "receipt", translatorReceipt({ version: 2 }), translatorReceipt({ nativeAccounting: true }),
    translatorReceipt({ requestId: "" }), translatorReceipt({ requestId: 1 }), translatorReceipt({ status: { toString: () => "ok" } }),
    translatorReceipt({ model: "x".repeat(257) }), translatorReceipt({ provider: "x\x1b[2J" }), translatorReceipt({ status: "x\nerror" }),
    translatorReceipt({ model: "x\u202eevil" }), translatorReceipt({ direction: "other" }), translatorReceipt({ usage: undefined }),
    translatorReceipt({ prompt: "PRIVATE" }), translatorReceipt({ usage: [] })]) assert.equal(parseTranslatorReceipt(invalid), null);
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens", "reasoning", "cacheWrite1h"]) {
    for (const value of [-1, .5, "40", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null]) {
      const bad = translatorReceipt(); bad.usage[key] = value;
      assert.equal(parseTranslatorReceipt(bad), null, `${key}: ${value}`);
    }
  }
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"]) {
    for (const value of [-1, "0", NaN, Infinity, null, undefined]) {
      const bad = translatorReceipt(); bad.usage.cost[key] = value;
      assert.equal(parseTranslatorReceipt(bad), null, `cost.${key}: ${value}`);
    }
  }
  for (const change of [u => { delete u.input; }, u => { delete u.cost; }, u => { u.cost = null; },
    u => { u.reasoning = 41; }, u => { u.cacheWrite1h = 6; }, u => { u.content = "PRIVATE"; }, u => { u.cost.raw = "PRIVATE"; }]) {
    const bad = translatorReceipt(); change(bad.usage);
    assert.equal(parseTranslatorReceipt(bad), null);
  }
});

test("Translator counts actual reported attempts including failures/retries, never legacy outcome aggregates or reasoning twice", () => {
  const entries = [translatorEntry(translatorReceipt()),
    translatorEntry(translatorReceipt({ requestId: "retry", direction: "input", status: "error" })),
    translatorEntry(translatorReceipt({ requestId: "answer", direction: "output" })),
    translatorEntry(translatorReceipt({ requestId: "child", direction: "subagent", status: "aborted", usage: null })),
    { type: "custom", customType: "orbit.translator.outcome.v1", data: { usage: translatorReceipt().usage } },
    { type: "custom", customType: "translator-outcome", data: { usage: translatorReceipt().usage } },
    { type: "custom_message", customType: "orbit.translator.usage.v1", data: translatorReceipt({ requestId: "not-a-receipt" }) }];
  const before = JSON.stringify(entries), summary = translatorUsage(entries);
  assert.equal(summary.attempts, 4); assert.equal(summary.reported, 3); assert.equal(summary.unreported, 1);
  assert.deepEqual(summary.totals, { input: 300, output: 120, cacheRead: 30, cacheWrite: 15, cost: .012 });
  assert.equal(summary.groups.length, 4);
  assert.equal(summary.groups.find(g => g.status === "error").totals.output, 40);
  assert.equal(summary.groups.find(g => g.direction === "subagent").totals, null);
  assert.equal(JSON.stringify(entries), before, "reading must not mutate or rewrite receipts");
  assert.deepEqual(sessionTotals(entries), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
});

test("Translator request IDs deduplicate across the whole session; conflicting IDs are excluded, not arbitrarily summed", () => {
  const a = translatorEntry(translatorReceipt());
  const reordered = translatorReceipt(); reordered.usage.cost = { total: .004, cacheWrite: .0005, cacheRead: .0005, output: .002, input: .001 };
  const summary = translatorUsage([a, { ...a, id: "other-branch", parentId: "other-root" }, translatorEntry(reordered)]);
  assert.equal(summary.attempts, 1); assert.equal(summary.duplicates, 2); assert.deepEqual(summary.totals, expected);
  for (const conflict of [translatorReceipt({ provider: "different" }), translatorReceipt({ direction: "output" }),
    translatorReceipt({ status: "error" }), translatorReceipt({ usage: null })]) {
    const conflicting = [a, translatorEntry(conflict), a, translatorEntry(conflict), translatorEntry(translatorReceipt({ requestId: "independent" }))];
    for (const entries of [conflicting, [...conflicting].reverse()]) {
      const view = translatorUsage(entries);
      assert.equal(view.attempts, 1); assert.equal(view.conflicts, 1); assert.equal(view.duplicates, 2); assert.deepEqual(view.totals, expected);
    }
  }
  const invalidFirst = translatorEntry(translatorReceipt({ usage: {} }));
  const valid = translatorUsage([invalidFirst, a]);
  assert.equal(valid.invalid, 1); assert.equal(valid.reported, 1); assert.deepEqual(valid.totals, expected);
});

test("missing, malformed and null Translator usage is unavailable/unreported, distinct from explicitly reported zero", () => {
  for (const entries of [[], [translatorEntry({ usage: {} })]]) {
    const summary = translatorUsage(entries);
    assert.equal(summary.attempts, 0); assert.equal(summary.totals, null);
  }
  const unknown = translatorUsage([translatorEntry(translatorReceipt({ usage: null }))]);
  assert.equal(unknown.attempts, 1); assert.equal(unknown.unreported, 1); assert.equal(unknown.totals, null);
  const zero = translatorReceipt();
  for (const key of Object.keys(zero.usage)) if (key !== "cost") zero.usage[key] = 0;
  for (const key of Object.keys(zero.usage.cost)) zero.usage.cost[key] = 0;
  const summary = translatorUsage([translatorEntry(zero)]);
  assert.equal(summary.reported, 1); assert.equal(summary.unreported, 0);
  assert.deepEqual(summary.totals, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
});

test("Translator aggregate range checks avoid unsafe token totals and do not poison native accounting", () => {
  const large = translatorReceipt(); large.usage.input = Number.MAX_SAFE_INTEGER; large.usage.totalTokens = Number.MAX_SAFE_INTEGER;
  const entries = [translatorEntry(large), translatorEntry({ ...large, requestId: "large-2" })];
  assert.equal(translatorUsage(entries).totals, null);
  assert.equal(translatorUsage(entries).reported, 2);
  const native = { type: "message", message: { role: "toolResult", usage: translatorReceipt().usage } };
  assert.deepEqual(sessionTotals([native, ...entries]), expected, "only native top-level child usage contributes");
});
