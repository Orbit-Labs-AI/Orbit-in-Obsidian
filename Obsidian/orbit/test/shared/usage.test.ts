import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { answers, check, classOf, errorKey, firstOf, floors, framesOf, kindOf, limits, mondayOf, placeKey, reaction, waits, type Message } from "../../src/shared/usage.ts";
import { bad, buildOf, good, largest, today } from "./usage/examples.ts";

const see = (body: unknown): ReturnType<typeof check> => check(typeof body === "string" ? body : JSON.stringify(body), buildOf, today);

for (const [name, message] of Object.entries(good))
  test("taken: " + name, { tags: ["telemetry.send"] }, () => deepStrictEqual(see(message), { ok: true, message }));
for (const [name, { why, at, body }] of Object.entries(bad))
  test("refused: " + name, { tags: ["telemetry.send"] }, () => deepStrictEqual(see(body), { ok: false, why, at }));

test("every reason to refuse has an example", { tags: ["telemetry.send"] }, () =>
  deepStrictEqual([...new Set(Object.values(bad).map(one => one.why))].sort(), Object.keys(answers).sort()));

/** Every place of a value, with a way to put something else there. */
function* places(value: unknown, put: (other: unknown) => unknown = other => other): Generator<(other: unknown) => unknown> {
  yield put;
  if (Array.isArray(value)) for (const [i, one] of value.entries()) yield* places(one, other => put(value.map((old, place) => place === i ? other : old)));
  else if (typeof value === "object" && value !== null)
    for (const [name, one] of Object.entries(value)) yield* places(one, other => put({ ...value, [name]: other }));
}
test("no place of a message takes a text, a path, an address or a further field", { tags: ["telemetry.send"] }, () => {
  const message = good["a day with use and an error"]!, all = [...places(message)];
  ok(all.length > 40, String(all.length));
  for (const text of ["Salary review 2026", "Private/Salary.md", "anna@example.org", "192.0.2.7", "sk-abc123", "中文标题", ""])
    for (const put of all) strictEqual(see(put(text)).ok, false, JSON.stringify(put(text)));
  for (const put of all) strictEqual(see(put({ "Salary review 2026": 1 })).ok, false);
});

test("the largest message with the right form fits the limit", { tags: ["telemetry.send"] }, () => {
  const { body, build } = largest();
  const seen = check(body, () => build, today);
  ok(seen.ok, JSON.stringify(seen));
  ok(body.length <= limits.bytes, String(body.length));
});

test("a stack leaves only positions behind, also where a function is named like a note", { tags: ["telemetry.send"] }, () => {
  const v8 = `TypeError: cannot open Salary review 2026.md: plugin:orbit is busy
    at u (plugin:orbit:1:623)
    at Salary review 2026 (plugin:orbit:1:705)
    at async p (plugin:orbit:1:692)
    at plugin:orbit:1:756
    at run (plugin:orbit-old:1:9)
    at t (plugin:dataview:1:88)
    at eval (app://obsidian.md/app.js:1:4242)
    at open (/Users/anna/vault/.obsidian/plugins/orbit/main.js:1:5)`;
  deepStrictEqual(framesOf(v8), ["1:623", "1:705", "1:692", "1:756"]);
  deepStrictEqual(framesOf("u@plugin:orbit:1:623\nSalary review 2026@plugin:orbit:1:705\n@app://obsidian.md/app.js:1:4242"), ["1:623", "1:705"]);
  strictEqual(framesOf("    at f (plugin:orbit:1:7)\n".repeat(50)).length, limits.frames);
  const own = new TypeError("Salary"); own.name = "Salary review 2026";
  deepStrictEqual([new RangeError("x"), own, "text", null, new DOMException("x", "AbortError")].map(kindOf), ["RangeError", "other", "other", "other", "AbortError"]);
});

test("classes, weeks and firsts", { tags: ["telemetry.send"] }, () => {
  deepStrictEqual([0, 1, 2, 5, 6, 20, 21, 100, 101, 1e9].map(n => classOf(n, floors.count)), [0, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  deepStrictEqual([0, 99, 100, 9_999, 10_000].map(n => classOf(n, floors.ms)), [0, 0, 1, 2, 3]);
  strictEqual(classOf(1501, floors.notes), 2);
  deepStrictEqual(["2026-12-28", "2027-01-03", "2027-01-04"].map(mondayOf), ["2026-12-28", "2026-12-28", "2027-01-04"]);
  deepStrictEqual(firstOf("2027-01-01", null), { day: true, week: true, month: true });
  deepStrictEqual(firstOf("2027-01-01", "2027-01-01"), { day: false, week: false, month: false });
  deepStrictEqual(firstOf("2027-01-01", "2026-12-31"), { day: true, week: false, month: true });
  deepStrictEqual(firstOf("2027-01-04", "2027-01-01"), { day: true, week: true, month: false });
});
test("a clock that was set back counts a device no second time", { tags: ["telemetry.send"] }, () => {
  for (const day of ["2027-02-02", "2027-01-31", "2026-12-31"]) deepStrictEqual(firstOf(day, "2027-02-03"), { day: false, week: false, month: false }, day);
});

test("a year of messages counts every device once a day, week and month", { tags: ["telemetry.send"] }, () => {
  const sum = { day: 0, week: 0, month: 0 }, weeks = new Set<string>(), months = new Set<string>(), days = new Set<string>();
  let last: string | null = null;
  for (let at = Date.parse("2027-01-01"); at < Date.parse("2028-01-01"); at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10);
    if (at / 86_400_000 % 5 === 0) continue;
    for (const _ of at / 86_400_000 % 7 === 0 ? [1, 2] : [1]) {
      const first = firstOf(day, last);
      for (const part of ["day", "week", "month"] as const) sum[part] += Number(first[part]);
      last = day;
    }
    days.add(day); weeks.add(mondayOf(day)); months.add(day.slice(0, 7));
  }
  deepStrictEqual(sum, { day: days.size, week: weeks.size, month: months.size });
});

test("what a sender does with an answer", { tags: ["telemetry.send"] }, () => {
  deepStrictEqual([204, 400, 413, 410, 429, 500, 503, 200, 302, 403, 404, null].map(reaction),
    ["sent", "refused", "refused", "ended", "later", "later", "later", "later", "later", "later", "later", "later"]);
  deepStrictEqual([...new Set(Object.values(answers))].map(reaction).sort(), ["ended", "later", "refused", "refused"]);
  ok(waits.every((hours, i) => i === 0 || hours > waits[i - 1]!));
});

test("the key of an error is the same for the same place", { tags: ["telemetry.send"] }, () => {
  const [one] = (good["a day with use and an error"] as Message).errors;
  strictEqual(errorKey(one!), "search.find TypeError 1:623 1:705 1:599");
  strictEqual(placeKey({ ...one!, at: [...one!.at, "1:1"] }), placeKey({ ...one!, at: [...one!.at, "1:2", "1:3"] }));
});
