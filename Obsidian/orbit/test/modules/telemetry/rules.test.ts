import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { days, save } from "../../../src/contracts/telemetry.ts";
import { check, mondayOf, placeKey, type Build, type Fault, type Message, type Use } from "../../../src/shared/usage.ts";
import { grouped } from "../../../src/modules/telemetry/tally.ts";
import { actorOf, answered, cleared, counts, flagged, isOn, nothing, taken, type Day } from "../../../src/modules/telemetry/rules.ts";

const build = (version: string): Build => ({ version, operations: ["task.create", "task.update"], modules: ["task"], reasons: [] });
const use = (op: string, who: Use["who"] = "person"): Use => ({ op, who, ms: [1, 0, 0, 0], bad: {}, fresh: false });
const fault = (at: readonly string[]): Fault => ({ in: "task", kind: "TypeError", at, times: 1, fresh: false });
const message = (day: string, version: string, more: Partial<Message> = {}): Message => ({
  v: 1, id: "8f14e45fceea167a5a36dedd4bea2543", day, version, app: "1.16", system: "mac", workspace: "solo", carrier: "none", notes: 1,
  first: { day: false, week: false, month: false }, uses: [], errors: [], ...more,
});

test("renamed error places are combined before sorting and bucketing", { tags: ["telemetry.send"] }, () => {
  const { errors } = grouped({ uses: {}, errors: {
    "removed.op TypeError 10:5": 2, "task TypeError 10:5": 1, "orbit TypeError 10:5": 1,
  } }, build("1.0.0"));
  deepStrictEqual(errors.map(row => [row.in, row.times]), [["orbit", 2], ["task", 1]]);
});

test("an ended version takes only its own waiting days, and the version after it goes on", { tags: ["telemetry.send"] }, () => {
  const old = { version: "0.1.0-dev.23", state: "waiting", body: "x" } as const, list: readonly Day[] = [
    { ...old, state: "sent" }, old, { ...old, body: "" }, { version: "0.1.0-dev.24", state: "waiting", body: "" }, { version: "0.1.0-dev.24", state: "counting", body: "" }];
  deepStrictEqual(answered(list, list[1]!, "ended"), [list[0], list[3], list[4]]);
  deepStrictEqual(answered(list, list[1]!, "sent").map(day => day.state), ["sent", "sent", "waiting", "waiting", "counting"]);
  const after = { ...nothing, ended: "0.1.0-dev.23" };
  strictEqual(counts("0.1.0-dev.24", after), true);
  strictEqual(counts("0.1.0-dev.23", after), false);
});

test("a lock can only mean off", { tags: ["telemetry.send"] }, () => {
  deepStrictEqual([[true, false], [true, true], [false, false], [false, true]].map(([value, locked]) => isOn({ value: value!, locked: locked! })), [true, false, false, false]);
});

test("switching off keeps what may have arrived and what was settled, and nothing else", { tags: ["telemetry.send"] }, () => {
  const day = (state: Day["state"], body: string): Day => ({ version: "0.1.0-dev.24", state, body });
  deepStrictEqual(cleared([day("sent", "a"), day("refused", "b"), day("waiting", "c"), day("waiting", ""), day("counting", "")]),
    [day("sent", "a"), day("refused", "b"), day("unsure", "c")]);
});

test("an operation is new once a month, whoever calls it, and an error once in a version", { tags: ["telemetry.send"] }, () => {
  const both = message("2027-01-05", "0.1.0-dev.24", { uses: [use("task.create", "itself"), use("task.create")], errors: [fault(["2:1", "2:2", "2:3", "2:4"]), fault(["2:1", "2:2", "2:3", "2:5"])] });
  const first = flagged(both, nothing);
  deepStrictEqual([...first.uses, ...first.errors].map(one => one.fresh), [true, true, true, true]);
  ok(check(JSON.stringify(first), build, "2027-01-06").ok);
  const then = taken(nothing, first);
  const next = flagged({ ...both, day: "2027-01-06", uses: [use("task.create", "agent"), use("task.update")] }, then);
  deepStrictEqual([...next.uses, ...next.errors].map(one => one.fresh), [false, true, false, false]);
  const updated = flagged({ ...both, day: "2027-02-01", version: "0.1.0-dev.25" }, then);
  deepStrictEqual(updated.errors.map(one => one.fresh), [true, true]);
  const late = taken(taken(then, updated), both);
  deepStrictEqual(flagged(updated, late).errors.map(one => one.fresh), [false, false]);
});

test("a clock that goes back and forth counts nothing twice", { tags: ["telemetry.send"] }, () => {
  let counted = nothing;
  const sum = { day: 0, week: 0, month: 0, use: 0 };
  for (const day of ["2027-01-01", "2026-12-31", "2027-01-02", "2026-11-30", "2027-01-03"]) {
    // On the days that lie back another operation is used, so that a forgotten "task.create" would be new again.
    const sent = flagged(message(day, "0.1.0-dev.24", { uses: [use(day < counted.last ? "task.update" : "task.create")] }), counted);
    for (const part of ["day", "week", "month"] as const) sum[part] += Number(sent.first[part]);
    sum.use += Number(sent.uses[0]!.fresh);
    const before = counted.last;
    counted = taken(counted, sent);
    ok(counted.last >= before);
  }
  deepStrictEqual(sum, { day: 3, week: 1, month: 1, use: 1 });
});

test("three devices over ninety days with updates: the flags add up to the truth", { tags: ["telemetry.send"] }, () => {
  const truth = { day: new Set<string>(), week: new Set<string>(), month: new Set<string>(), use: new Set<string>(), error: new Set<string>() };
  const sum = { day: 0, week: 0, month: 0, use: 0, error: 0 };
  for (const device of [1, 2, 3]) {
    let counted = nothing, version = "0.1.0-dev.24";
    for (let n = 0; n < 90; n++) {
      if ((n * device) % 4 === 3) continue;
      const day = new Date(Date.UTC(2026, 11, 20 + n)).toISOString().slice(0, 10), versions = [version];
      if (n % 20 === device) versions.push(version = "0.1.0-dev." + (25 + n));
      for (const of of versions) {
        const uses = n % 3 === 0 ? [use("task.create", "agent"), use("task.create")] : n % 7 === 0 ? [use("task.update")] : [], errors = n % 5 === 0 ? [fault(["2:" + (n % 2 + 1)])] : [];
        const sent = flagged(message(day, of, { uses, errors }), counted);
        ok(check(JSON.stringify(sent), build, day).ok);
        for (const part of ["day", "week", "month"] as const) sum[part] += Number(sent.first[part]);
        sum.use += new Set(sent.uses.filter(one => one.fresh).map(one => one.op)).size;
        sum.error += new Set(sent.errors.filter(one => one.fresh).map(placeKey)).size;
        truth.day.add(device + day); truth.week.add(device + mondayOf(day)); truth.month.add(device + day.slice(0, 7));
        for (const one of uses) truth.use.add(device + day.slice(0, 7) + one.op);
        for (const one of errors) truth.error.add(device + of + placeKey(one));
        counted = taken(counted, sent);
      }
    }
  }
  deepStrictEqual(sum, Object.fromEntries(Object.entries(truth).map(([name, all]) => [name, all.size])));
});

test("nobody can hand anything to the module's own save, and its list has room for updates", { tags: ["telemetry.send"] }, () => {
  deepStrictEqual(save.input.fields, {});
  ok(Number(days.fields.days.json.maxItems) >= 2 * 45);
  deepStrictEqual(save.writes.map(rule => rule.in), [days.id]);
});

test("every way of calling has an actor", { tags: ["telemetry.send"] }, () =>
  deepStrictEqual(actorOf, { person: "person", agent: "agent", module: "itself", automatic: "itself" }));
