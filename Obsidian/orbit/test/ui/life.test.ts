import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { Life, type Around, type Win } from "../../src/ui/life.ts";
import { SchemaError, isData, jsonSchema, parse, s } from "../../src/ui/schema.ts";
import { fakeClock } from "./fakes.ts";

function setting() {
  const errors: string[] = [], clock = fakeClock();
  const around: Around = { win: signal({} as Win), clock, report: error => { errors.push((error as Error).message); } };
  return { errors, clock, life: new Life(around) };
}

test("a life ends everything once, newest first, and one that fails does not keep the others alive", () => {
  const { life, errors } = setting(), order: string[] = [];
  life.own(() => { order.push("first"); });
  life.own(() => { throw new Error("broken"); });
  const early = life.own(() => { order.push("early"); });
  life.own(() => { order.push("last"); });
  early(); early();
  life.end(); life.end();
  assert.deepEqual([order, errors, life.ended], [["early", "last", "first"], ["broken"], true]);
});

test("what arrives after the end is ended at once and starts nothing", () => {
  const { life, clock } = setting(), target = new EventTarget();
  let late = 0, heard = 0;
  life.end();
  life.own(() => { late += 1; });
  life.on(target, "x", () => { heard += 1; });
  life.after(10, () => { heard += 1; });
  life.effect(() => { heard += 1; });
  target.dispatchEvent(new Event("x")); clock.pass(100);
  assert.deepEqual([late, heard, clock.waiting(), life.signal.aborted], [1, 0, 0, true]);
});

test("what is started while a life ends is ended too", () => {
  const { life, clock } = setting(), order: string[] = [];
  life.own(() => { life.own(() => { order.push("late"); }); life.after(5, () => { order.push("never"); }); });
  life.end(); clock.pass(10);
  assert.deepEqual([order, clock.waiting()], [["late"], 0]);
});

test("a child ends with its parent, and a child that ended is no longer held", () => {
  const { life } = setting(), order: string[] = [];
  const child = life.child(), other = life.child();
  child.own(() => { order.push("child"); });
  other.own(() => { order.push("other"); });
  other.end();
  life.end();
  assert.deepEqual([order, child.ended], [["other", "child"], true]);
});

test("listeners, timers and effects are gone at the end", () => {
  const { life, clock } = setting(), target = new EventTarget(), value = signal(0), seen: number[] = [];
  let heard = 0, rang = 0;
  life.on(target, "x", () => { heard += 1; });
  life.after(50, () => { rang += 1; });
  life.after(500, () => { rang += 1; });
  life.effect(() => { seen.push(value.value); });
  target.dispatchEvent(new Event("x")); clock.pass(60); value.value = 1;
  life.end();
  target.dispatchEvent(new Event("x")); clock.pass(1000); value.value = 2;
  assert.deepEqual([heard, rang, seen, clock.waiting()], [1, 1, [0, 1], 0]);
});

test("an error in one reader never reaches the writer of a signal or the other readers", () => {
  const { life, errors } = setting(), value = signal(0), seen: number[] = [];
  life.effect(() => { if (value.value === 1) throw new Error("reader"); });
  life.effect(() => { seen.push(value.value); });
  value.value = 1;
  assert.deepEqual([errors, seen], [["reader"], [0, 1]]);
});

test("a schema is plain JSON Schema, and every problem names its place", () => {
  const props = { title: s.text({ max: 5 }), tone: s.preset(s.choice("quiet", "strong"), "quiet"), rows: s.list(s.record({ n: s.number({ min: 0 }), note: s.optional(s.text()) })) };
  const schema = jsonSchema(props);
  assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema);
  assert.deepEqual(schema.required, ["title", "rows"]);
  assert.deepEqual(parse(schema, { title: "ok", rows: [{ n: 1 }] }), { title: "ok", tone: "quiet", rows: [{ n: 1 }] });
  assert.throws(() => parse(schema, { title: "too long", tone: "loud", rows: [{ n: -1, x: 1 }], more: 1 }), (error: unknown) => {
    assert.ok(error instanceof SchemaError);
    assert.deepEqual(error.problems, ["more: unknown", "title: at most 5 characters", "tone: one of quiet, strong", "rows[0].x: unknown", "rows[0].n: at least 0"]);
    return true;
  });
});

test("nothing inherited passes for a value, and code never comes in as data", () => {
  const schema = jsonSchema({ title: s.text(), draw: s.own<() => void>() });
  assert.throws(() => parse(schema, JSON.parse('{"title":"x","draw":"alert(1)"}')), /draw: unknown/);
  assert.throws(() => parse(jsonSchema({ constructor: s.text() }), {}), /constructor: missing/);
  assert.deepEqual([isData({ title: s.text(), draw: s.own() }), isData({ title: s.text(), kids: s.optional(s.slot()) })], [false, true]);
});
