import assert from "node:assert/strict";
import { test } from "node:test";
import { requestsOn } from "../../../src/contracts/agent.ts";
import { Bench, TASK } from "./bench.ts";

test("a stop and a delivery are remembered behind any number of later requests, but no longer shown", { tags: ["agent.stop", "agent.request"] }, async () => {
  const bench = await new Bench().open(), stopped = bench.request(), early = await bench.sealed(stopped), before = bench.port();
  await bench.soon(before.stop(stopped.ask.request));
  const answered = await bench.send(bench.request({ key: "comment-2" }));
  for (let i = 0; i < 500; i++) await bench.soon(before.stop(bench.request({ key: `stop-${i}` }).ask.request), 50);
  await bench.send(bench.request({ key: "comment-3" }));
  await bench.pass();
  assert.equal(await bench.soon(bench.port().create(stopped, early)), "over");
  assert.equal(await bench.soon(bench.port().create(answered, early)), null, "it has been delivered, and that is all");
  await bench.again();
  const port = bench.port();
  await bench.pass();
  assert.deepEqual([port.known(stopped.ask.request), port.known(answered.ask.request)], ["here", "here"]);
  assert.deepEqual([await bench.soon(port.offer(stopped)), await bench.soon(port.offer(answered))], [{ cannot: "over" }, { cannot: "reused" }]);
  assert.equal(bench.program.runs.length, 2);
  const kept = bench.row(answered.ask.request)!;
  assert.deepEqual([kept.on, kept.terms ?? null, kept.answer ?? null], [[], null, null], "only the key, the end and the limit stay");
  const seen: number[] = [], end = requestsOn(bench.orbit.me, TASK, found => { seen.push(found.length); });
  await bench.pass();
  end();
  assert.equal(seen.at(-1), 1);
});

test("what is remembered goes once its latest start has passed, and a stop without a request after 30 days", { tags: ["agent.stop"] }, async () => {
  const bench = await new Bench().open(), DAY = 86_400_000, unknown = bench.request({ key: "never-came" }, 29), port = bench.port();
  await bench.soon(port.stop(unknown.ask.request));
  const answered = await bench.send();
  for (let i = 0; i < 510; i++) await bench.soon(port.stop(bench.request({ key: `stop-${i}` }).ask.request), 50);
  const next = async (days: number) => { await bench.pass(days * DAY); await bench.send(bench.request({ key: `after-${days}` }, 40 - 10 + days)); await bench.pass(); };
  await next(8);
  assert.deepEqual([port.known(answered.ask.request), port.known(unknown.ask.request)], ["never", "here"]);
  assert.deepEqual(await bench.soon(bench.port().offer(answered)), { cannot: "over" }, "its own limit refuses it now");
  await next(21);
  assert.deepEqual([port.known(unknown.ask.request), await bench.soon(bench.port().offer(unknown))], ["here", { cannot: "over" }], "a request of the same day could still come");
  await next(3);
  assert.equal(port.known(unknown.ask.request), "never");
  assert.equal(bench.rows().length, 500);
});
