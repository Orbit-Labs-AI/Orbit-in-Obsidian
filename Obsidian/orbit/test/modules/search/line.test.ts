import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Answer } from "../../../src/contracts/search.ts";
import { SearchLine } from "../../../src/modules/search/line.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { World } from "../../kit/world/world.ts";

const page = (n: number, complete: boolean): Answer => ({
  found: [], all: { found: 0, matches: 0 }, looked: { notes: n, of: 10 }, left: [], next: null, complete,
});

function setup() {
  const owner = new AbortController(), world = new World();
  const pool = createFakeWorkers({ signal: new AbortController().signal });
  const messages: ToIndex[] = [];
  pool.register("index", worker => worker.onMessage(message => {
    const m = message as ToIndex;
    messages.push(m);
    if (m.do !== "ask" || m.input.words === "/(a+)+$/") return;
    if (m.input.words === "failure") return worker.fail("broken");
    if (m.input.words === "(") return worker.post({ is: "refused", ask: m.ask, code: "bad-words", wrong: { at: 0, open: true, says: { zh: "括号还没写完", en: "Unclosed group" } } });
    worker.post({ is: "found", ask: m.ask, answer: page(1, false), last: false });
    world.later(50, () => worker.post({ is: "found", ask: m.ask, answer: page(10, true), last: true }));
  }));
  const timers = new Map<string, () => void>();
  const work = {
    after(ms: number, key: string, run: () => void) {
      this.forget(key);
      timers.set(key, world.later(ms, () => { timers.delete(key); run(); }));
    },
    forget(key: string) { timers.get(key)?.(); timers.delete(key); },
  };
  const line = new SearchLine(pool.service, { signal: owner.signal, now: () => world.now, work }, {
    started: send => send({ do: "hold", room: 1000, ahead: false }),
    receive: () => assert.fail("unexpected report"),
  });
  const run = async (words: string, signal = owner.signal) => {
    const search = line.find({ words }, signal), progress = [];
    for (;;) {
      const step = await search.next();
      if (step.done) return { progress, answer: step.value };
      progress.push(step.value.looked.notes);
    }
  };
  return { line, run, owner, world, pool, messages };
}

test("the watchdog ends a silent worker at two seconds, replays setup and lets the next search answer", async () => {
  const { run, owner, pool, world, messages } = setup();
  const timeout = assert.rejects(run("/(a+)+$/"), { code: "too-slow" });
  await world.run(world.now + 1999);
  assert.equal(pool.started.length, 1);
  assert.equal(pool.terminated.length, 0);
  await world.run(world.now + 1);
  await timeout;
  assert.equal(pool.terminated.length, 1);
  assert.equal(pool.started.length, 2);
  const answer = await world.finish(run("normal"));
  assert.deepEqual(answer.progress, [1]);
  assert.ok(answer.answer.complete);
  assert.deepEqual(messages.map(m => m.do), ["hold", "ask", "hold", "ask"]);
  owner.abort();
  assert.equal(pool.activeCount, 0);
  assert.equal(world.waiting, 0);
});

test("stopping one caller does not stop a second or deliver the first one's late pages to it", async () => {
  const { run, owner, pool, world, messages } = setup();
  const stop = new AbortController();
  const first = assert.rejects(run("first", stop.signal), { code: "stopped" });
  const next = run("second");
  await world.run(world.now + 1);
  stop.abort();
  const { answer } = await world.finish(next);
  await first;
  assert.ok(answer.complete);
  assert.deepEqual(messages.filter(m => m.do === "stop").map(m => m.ask), [1]);
  const pending = assert.rejects(run("/(a+)+$/"), { code: "stopped" });
  await world.run(world.now + 1);
  owner.abort();
  await pending;
  assert.equal(world.waiting, 0);
  assert.equal(pool.activeCount, 0);
});

test("parse diagnostics and worker failures reach the reader rather than ending as an empty answer", async () => {
  const { run, line, owner, pool, world } = setup();
  await world.finish(assert.rejects(run("("), { code: "bad-words", detail: { open: true, at: 0, says: { zh: "括号还没写完", en: "Unclosed group" } } }));
  await world.finish(assert.rejects(run("failure"), { code: "failed" }));
  assert.equal(pool.activeCount, 0);
  await world.finish(run("again"));
  line.rest();
  assert.equal(pool.activeCount, 0);
  owner.abort();
});
