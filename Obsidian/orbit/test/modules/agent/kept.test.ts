import assert from "node:assert/strict";
import { test } from "node:test";
import { agentModule, requestsOn } from "../../../src/contracts/agent.ts";
import { asking, mentionModule, type Asker, type Requests } from "../../../src/contracts/mention.ts";
import type { Around } from "../../../src/modules/mention/ask.ts";
import { createMentionModule } from "../../../src/modules/mention/module.ts";
import { Bench, instruction, TASK } from "./bench.ts";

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
  assert.deepEqual([kept.on, kept.terms ?? null, kept.answer ?? null], [[], null, null], "only the compact record stays");
  const seen: number[] = [], end = requestsOn(bench.orbit.me, TASK, found => { seen.push(found.length); });
  await bench.pass();
  end();
  assert.equal(seen.at(-1), 1);
});

test("a stop and a delivery are never deleted after 31 days or clock jumps, even on a fresh source-less send", { tags: ["agent.stop", "agent.request"] }, async () => {
  const DAY = 86_400_000, now: { port?: Requests } = {};
  const around: Around = {
    offer: request => now.port!.offer(request), create: (request, seal) => now.port!.create(request, seal),
    known: request => now.port!.known(request), stop: request => now.port!.stop(request),
    made: () => "never", me: () => "ada", shares: () => true, terms: () => new Map(), isShown: () => true, outside: () => null, stands: () => true, watch: () => undefined, question: async () => true,
  };
  const bench = await new Bench({ more: [{ of: mentionModule, load: async () => ({ default: createMentionModule(around) }) }] }).open();
  let asker: Promise<Asker> | undefined;
  now.port = bench.port();
  bench.orbit.me.items(asking, ([one]) => { if (one) asker = one.load(); });
  await bench.pass();
  const ask = await asker!, send = (key: string) => bench.soon(ask.send({
    ...instruction, key, at: new Date(bench.world.now).toISOString(), source: null, dropped: [], terms: new Map(), leave: async () => undefined,
  }));
  const stopped = bench.request({ key: "before-arrival" }), answer = bench.request({ key: "answer" });
  await bench.soon(now.port.stop(stopped.ask.request));
  assert.deepEqual(await send("before-arrival"), { stopped: "sent" });
  assert.deepEqual(await send("answer"), { asked: [answer.ask.request], open: [] });
  for (let i = 0; i < 501; i++) await bench.soon(now.port.stop(bench.request({ key: `later-${i}` }).ask.request), 70);
  await bench.pass(31 * DAY);
  bench.device.skew = 2_000;
  bench.device.wake();
  await bench.soon(now.port.stop(bench.request({ key: "overflow" }).ask.request));
  await bench.pass();
  bench.device.skew = 0;
  bench.device.wake();
  assert.deepEqual([now.port.known(stopped.ask.request), now.port.known(answer.ask.request)], ["here", "here"]);
  assert.deepEqual(await send("before-arrival"), { stopped: "sent" });
  assert.deepEqual(await send("answer"), { stopped: "sent" });
  assert.deepEqual([stopped, answer].map(one => bench.program.runs.filter(run => run.request === one.ask.request).length), [0, 1]);
  assert.equal(bench.replies().length, 1);
  const kept = bench.row(answer.ask.request)!;
  assert.deepEqual([kept.on, kept.terms ?? null, kept.answer ?? null], [[], null, null]);
  assert.equal("forgetRequests" in agentModule.operations, false);
});
