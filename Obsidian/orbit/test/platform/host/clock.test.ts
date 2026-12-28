import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clock, lacks } from "../../../src/platform/host/clock.ts";

test("a quiet hour schedules no wake-up; only a real wake or clock change calls back", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = new EventTarget(), win = new EventTarget(), life = new AbortController();
  const time = clock(win, page, life.signal);
  let calls = 0;
  time.woke(() => calls++, life.signal);
  t.mock.timers.tick(3_600_000);
  assert.equal(calls, 0);
  page.dispatchEvent(new Event("resume"));
  assert.equal(calls, 1);
  win.dispatchEvent(new Event("timechange"));
  assert.equal(calls, 2);
  const waiting = time.wait(5_000, life.signal);
  life.abort();
  await waiting;
  page.dispatchEvent(new Event("resume"));
  assert.equal(calls, 2);
});

test("on an old engine the missing feature check itself works in both languages", t => {
  t.mock.method(Promise, "withResolvers", () => { throw new Error("cannot call"); });
  const descriptor = Object.getOwnPropertyDescriptor(Map, "groupBy")!;
  try {
    Object.defineProperty(Map, "groupBy", { value: undefined });
    const missing = lacks();
    assert.match(missing!.zh, /更新/);
    assert.match(missing!.en, /[Uu]pdate/);
  } finally { Object.defineProperty(Map, "groupBy", descriptor); }
});
