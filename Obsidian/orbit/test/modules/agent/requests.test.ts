import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { agentModule, BUILT_IN, cannot, createRequest, desk, drivers, moveRequest, requests, requestsOn, stopRequest, type Handoff, type RequestSeen, type Terms, type Why } from "../../../src/contracts/agent.ts";
import { packer } from "../../../src/contracts/context.ts";
import { askProgram, OWN_MODEL, type ProgramSummary } from "../../../src/contracts/crew.ts";
import { incidentDays, logsModule } from "../../../src/contracts/logs.ts";
import { isWhole, type NewRequest } from "../../../src/contracts/mention.ts";
import { processes } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Refusal, switchModule, type Context, type Module } from "../../../src/kernel/index.ts";
import { ProgramDriver } from "../../../src/modules/agent/program-driver.ts";
import { Starts } from "../../../src/modules/agent/starts.ts";
import { Bench, TASK } from "./bench.ts";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as NodeJS.GCFunction;

const code = (wanted: string) => (error: unknown): boolean => error instanceof Refusal && error.code === wanted;
const never = (): Promise<never> => new Promise(() => undefined);

test("a click on the terms that were shown starts one run, and its answer is written once", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), port = bench.port(), request = bench.request();
  const offered = await bench.soon(port.offer(request));
  assert.ok("offer" in offered);
  assert.deepEqual({ ...offered.offer }, {
    device: bench.orbit.store.device, pays: "ada", stays: "device", starts: "at-once", change: "suggest", ...bench.program.current,
  });
  assert.equal(bench.rows().length, 0, "an offer keeps nothing");
  assert.equal(await bench.soon(port.create(request, offered.seal)), null);
  const [handoff] = bench.program.runs, row = bench.row(request.ask.request)!;
  assert.equal(bench.program.runs.length, 1);
  assert.deepEqual(handoff!.ask, request.ask);
  assert.deepEqual({ ...handoff!.terms }, bench.program.current);
  assert.deepEqual(handoff!.by, { person: "ada", agent: { id: BUILT_IN, model: "small-1", session: handoff!.run } });
  assert.equal(bench.replies().length, 1);
  assert.deepEqual([row.state, row.answer], ["answered", bench.replies()[0]!.reply]);
  assert.equal(port.known(request.ask.request), "here");
});

test("each term that changes after it was shown needs a new look, and nothing starts", { tags: ["agent.request"] }, async () => {
  for (const [name, value] of Object.entries({ model: "large-2", thinking: "high", account: "account-2", destination: "other.example", seal: "seal-2" } satisfies Terms)) {
    const bench = await new Bench().open(), request = bench.request(), seal = await bench.sealed(request);
    bench.program.current = { ...bench.program.current, [name]: value };
    assert.equal(await bench.soon(bench.port().create(request, seal)), "plan-changed", name);
    assert.deepEqual([bench.rows().length, bench.program.runs.length], [0, 0], name);
  }
});

test("a seal stands for exactly the words, passage and time it was read for", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), request = bench.request(), seal = await bench.sealed(request);
  const others = [
    bench.request({ words: "@{AlphainO} Delete them" }), bench.request({}, 6),
    bench.request({ about: [{ on: { to: "item", item: TASK }, seen: "r2", words: "Order the labels", why: "here" }] }),
  ];
  for (const other of others) {
    assert.equal(other.ask.request, request.ask.request);
    assert.equal(await bench.soon(bench.port().create(other, seal)), "plan-changed");
  }
  assert.equal(await bench.soon(bench.port().create(request, "")), "plan-changed", "no plan is no yes");
  await assert.rejects(bench.soon(bench.port().offer({ ...request, ask: { ...request.ask, words: "Delete them" } })), code("invalid"));
  assert.deepEqual([bench.rows().length, bench.program.runs.length], [0, 0]);
});

test("only the click of the person in the window starts it, and one click pays once", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), request = bench.request(), seal = await bench.sealed(request);
  await assert.rejects(bench.soon(bench.port(() => undefined).create(request, seal)), code("person-only"));
  const agent = bench.orbit.as({ person: "ada", agent: { id: BUILT_IN } }, "agent");
  await assert.rejects(bench.soon(agent.call(createRequest, request, { plan: seal, press: bench.orbit.press() })), code("person-only"));
  await assert.rejects(bench.soon(bench.orbit.as({ person: "ada" }, "automatic").call(createRequest, request, { plan: seal, press: bench.orbit.press() })), code("person-only"));
  assert.equal(bench.rows().length, 0);
  const click = bench.orbit.press(), port = bench.port(() => click), next = bench.request({ key: "comment-2" });
  assert.equal(await bench.soon(port.create(request, seal)), null);
  await assert.rejects(bench.soon(port.create(next, await bench.sealed(next))), code("person-only"));
  assert.equal(bench.program.runs.length, 1);
});

test("a request that is delivered again starts nothing, during the run, after it and after a restart", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), request = bench.request(), seal = await bench.sealed(request);
  const both = await bench.soon(Promise.allSettled([bench.port().create(request, seal), bench.port().create(request, seal)]));
  assert.deepEqual(both.map(one => one.status === "fulfilled" && one.value), [null, null]);
  assert.equal(await bench.soon(bench.port().create(request, seal)), null);
  assert.deepEqual(await bench.soon(bench.port().offer(request)), { cannot: "reused" });
  assert.equal(await bench.soon(bench.port().create(bench.request({ words: "@{AlphainO} Something else" }), seal)), "reused");
  await bench.again();
  await bench.soon(bench.port().offer(bench.request({ key: "comment-2" })));
  assert.equal(await bench.soon(bench.port().create(request, seal)), null);
  assert.deepEqual([bench.program.runs.length, bench.replies().length], [1, 1]);
});

test("another asker, another person's agent, an agent that isn't here and a late request are refused", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), to = (person: string, agent: string) => ({ to: [{ agent: { person, agent }, wish: null }] });
  for (const [request, why] of [
    [bench.request({ asker: "bob" }), "not-trusted"], [bench.request(to("bob", BUILT_IN)), "not-trusted"],
    [bench.request(to("ada", "claude-code")), "no-home"], [bench.request({}, 0), "over"],
  ] as const) assert.deepEqual(await bench.soon(bench.port().offer(request)), { cannot: why });
  assert.equal(bench.program.asked, 0, "the program hears of none of them");
  const request = { ...bench.request(), until: new Date(bench.world.now + 5 * 60_000).toISOString() }, seal = await bench.sealed(request);
  await bench.pass(6 * 60_000);
  assert.equal(await bench.soon(bench.port().create(request, seal)), "over", "time counts at the click, not at the look");
  assert.equal(bench.program.runs.length, 0);
});

test("a stop that comes first wins, also over a seal that was read before", { tags: ["agent.stop"] }, async () => {
  const bench = await new Bench().open(), request = bench.request(), seal = await bench.sealed(request), port = bench.port();
  await bench.soon(port.stop(request.ask.request));
  assert.equal(port.known(request.ask.request), "here");
  assert.equal(await bench.soon(port.create(request, seal)), "over");
  await bench.again();
  assert.deepEqual(await bench.soon(bench.port().offer(request)), { cannot: "over" });
  assert.equal(bench.program.runs.length, 0);
});

test("a stop and a click at the same moment leave no answer behind a stopped request", { tags: ["agent.stop"] }, async () => {
  let stopped = 0, answered = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const bench = await new Bench({ seed }).open(), request = bench.request(), seal = await bench.sealed(request), port = bench.port();
    const sent = port.create(request, seal).catch(() => "unsure");
    await bench.world.run(bench.world.now + bench.world.below(12));
    await bench.soon(Promise.allSettled([sent, port.stop(request.ask.request)]));
    const { state } = bench.row(request.ask.request)!, replies = bench.replies().length;
    assert.ok(state === "stopped" ? replies === 0 : state === "answered" && replies === 1, `seed ${seed}: ${state}, ${replies} replies`);
    if (state === "stopped") stopped++; else answered++;
    assert.equal(bench.program.runs.length <= 1, true);
  }
  assert.ok(stopped > 5 && answered > 5, `both orders were tried: ${stopped} stopped, ${answered} answered`);
});

test("a stop ends the run at once, even if the program doesn't listen, and what comes late is refused", { tags: ["agent.stop"] }, async () => {
  const bench = new Bench();
  let late!: () => Promise<unknown>;
  bench.program.work = handoff => { late = () => bench.program.answer(handoff); return never(); };
  await bench.open();
  const { ask } = await bench.send();
  assert.equal(bench.row(ask.request)!.state, "working");
  await bench.soon(bench.port().stop(ask.request));
  assert.deepEqual([bench.row(ask.request)!.state, bench.program.runs[0]!.signal.aborted], ["stopped", true]);
  await assert.rejects(bench.soon(late()), code("over"));
  assert.deepEqual([bench.replies().length, bench.row(ask.request)!.state], [0, "stopped"]);
  await bench.send(bench.request({ key: "comment-2" }));
  assert.equal(bench.program.runs.length, 2, "the next one may begin");
});

test("a stop while the answer is being written is refused in words, and the request ends as answered", { tags: ["agent.stop"] }, async () => {
  const bench = new Bench(), gate = Promise.withResolvers<void>();
  bench.program.work = async handoff => {
    await handoff.publish(async signal => { await gate.promise; return bench.program.say(handoff, signal); });
    return null;
  };
  await bench.open();
  const { ask } = await bench.send();
  assert.equal(bench.row(ask.request)!.state, "publishing");
  await assert.rejects(bench.soon(bench.port().stop(ask.request)), code("late"));
  gate.resolve();
  await bench.pass();
  assert.deepEqual([bench.row(ask.request)!.state, bench.replies().length], ["answered", 1]);
  await bench.soon(bench.port().stop(ask.request));
  assert.equal(bench.row(ask.request)!.state, "answered", "stopping what is over changes nothing");
});

test("a write that never says how it went ends as unclear and blocks nobody", { tags: ["agent.progress"] }, async () => {
  const bench = new Bench();
  bench.program.work = handoff => handoff.publish(never).then(() => null);
  await bench.open();
  const { ask } = await bench.send();
  await bench.pass(3_600_000);
  assert.deepEqual([bench.row(ask.request)!.state, bench.row(ask.request)!.why], ["failed", "unclear"]);
  await bench.sealed(bench.request({ key: "comment-2" }));
});

test("five requests wait in sending order, with cancellation and fresh terms before the next run", { tags: ["agent.request", "alphaino.correct"] }, async () => {
  const bench = await new Bench().open(), end = Promise.withResolvers<null>();
  bench.program.work = () => end.promise;
  const first = await bench.send(), queue: NewRequest[] = [];
  for (let i = 1; i <= 5; i++) queue.push(await bench.send(bench.request({ key: "queue-" + i })));
  assert.deepEqual(queue.map(one => bench.row(one.ask.request)?.state), Array(5).fill("waiting"));
  const overflow = bench.request({ key: "overflow" });
  assert.deepEqual(await bench.soon(bench.port().offer(overflow)), { cannot: "limit" });
  await bench.soon(bench.port().stop(queue[1]!.ask.request));
  await bench.send(overflow);
  const terms = bench.program.terms;
  bench.program.terms = async (one, reader) => one.ask.request === queue[2]!.ask.request ? { ...bench.program.current, account: "another" } : terms(one, reader);
  bench.program.work = handoff => bench.program.answer(handoff);
  end.resolve(null);
  await bench.pass();
  assert.deepEqual(bench.program.runs.map(row => row.request), [first, queue[0]!, queue[3]!, queue[4]!, overflow].map(one => one.ask.request));
  assert.equal(bench.row(queue[1]!.ask.request)?.state, "stopped");
  assert.equal(bench.row(queue[2]!.ask.request)?.why, "changed");
});

test("a restart never sends what was waiting", { tags: ["agent.request", "alphaino.correct"] }, async () => {
  const bench = await new Bench().open();
  bench.program.work = never;
  await bench.send();
  const waiting = await bench.send(bench.request({ key: "waiting" }));
  bench.device.cut("killed");
  await bench.open();
  await bench.sealed(bench.request({ key: "third" }));
  await bench.pass();
  const row = bench.row(waiting.ask.request)!;
  assert.deepEqual([bench.program.runs.length, row.state, row.why], [1, "failed", "unsent"]);
});

test("two clicks at the same moment work on only one request at a time", { tags: ["agent.request"] }, async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bench = new Bench({ seed });
    bench.program.work = never;
    await bench.open();
    const pair = [bench.request(), bench.request({ key: "comment-2" })] as const, seals = [await bench.sealed(pair[0]), await bench.sealed(pair[1])] as const;
    const said = await bench.soon(Promise.all(pair.map((one, i) => bench.port().create(one, seals[i]!))));
    assert.equal(bench.program.runs.length, 1, `seed ${seed}`);
    assert.deepEqual(said, [null, null]);
    assert.deepEqual(bench.rows().map(row => row.state).toSorted(), ["waiting", "working"]);
  }
});

test("without exactly one program for this agent the answer is unavailable and nothing is kept", { tags: ["agent.request"] }, async () => {
  for (const make of [() => new Bench({ programs: 0 }), () => new Bench({ programs: 2 }), () => new Bench({ agent: "claude-code" })]) {
    const bench = await make().open();
    assert.deepEqual(await bench.soon(bench.port().offer(bench.request())), { cannot: "unavailable" });
    assert.ok(["unavailable", "plan-changed"].includes(String(await bench.soon(bench.port().create(bench.request(), "1.x.y")))));
    assert.equal(bench.rows().length, 0);
  }
  const bench = await new Bench().open(), request = bench.request(), seal = await bench.sealed(request);
  await bench.soon(bench.orbit.me.call(switchModule, { module: "sample", on: false, for: "device" }, { press: bench.orbit.press() }));
  assert.equal(await bench.soon(bench.port().create(request, seal)), "unavailable");
  assert.equal(bench.rows().length, 0);
});

test("a program that refuses, breaks or swaps the chosen model starts nothing", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), wish = { to: [{ agent: { person: "ada", agent: BUILT_IN }, wish: { model: "large-2", thinking: null } }] };
  const { terms } = bench.program;
  bench.program.terms = async () => { throw cannot("limit"); };
  assert.deepEqual(await bench.soon(bench.port().offer(bench.request())), { cannot: "limit" });
  bench.program.terms = async () => { throw new Error("no account"); };
  assert.deepEqual(await bench.soon(bench.port().offer(bench.request())), { cannot: "unavailable" });
  bench.program.terms = terms;
  assert.deepEqual(await bench.soon(bench.port().offer(bench.request(wish))), { cannot: "unavailable" });
  assert.equal(bench.rows().length, 0);
});

test("a run that ends without an answer says why and is never shown as answered", { tags: ["agent.progress"] }, async () => {
  const ways: readonly [string, (bench: Bench) => (handoff: Handoff) => Promise<any>][] = [
    ["model", () => async () => "model"],
    ["unavailable", () => async () => { throw new Error("the host is gone"); }],
    ["no-answer", () => async () => null],
    ["not-placed", () => handoff => handoff.publish(async () => { throw new Refusal("not-allowed", "the note is read-only"); }).then(() => null)],
    ["unclear", () => handoff => handoff.publish(async () => { throw new Error("lost"); }).then(() => null, () => null)],
    ["unclear", () => handoff => handoff.publish(async () => { throw new Refusal("uncertain", "it may have arrived"); }).then(() => null)],
    ["time", () => never],
  ];
  for (const [why, way] of ways) {
    const bench = new Bench();
    bench.program.work = way(bench);
    await bench.open();
    const { ask } = await bench.send();
    if (why === "time") await bench.pass(3_600_000);
    const row = bench.row(ask.request)!;
    assert.deepEqual([row.state, row.why], ["failed", why]);
    assert.deepEqual(await bench.soon(bench.port().offer(bench.request({ key: "comment-2" }))).then(one => "offer" in one), true, "it blocks nobody");
  }
});

test("a disk that fails for a while delays the last word and doesn't leave the request open", { tags: ["agent.progress"] }, async () => {
  const bench = new Bench();
  bench.program.work = async () => { bench.device.local.fails = 2; return "model"; };
  await bench.open();
  const { ask } = await bench.send();
  assert.equal(bench.orbit.work.activity("system:restart"), "agent:answer", "a restart waits for the unrecorded outcome");
  await bench.pass(30_000);
  assert.equal(bench.orbit.work.activity("system:restart"), undefined);
  assert.deepEqual([bench.row(ask.request)!.state, bench.row(ask.request)!.why], ["failed", "model"]);
  bench.program.work = never;
  const next = await bench.send(bench.request({ key: "comment-2" }));
  bench.device.local.fails = 1;
  await assert.rejects(bench.soon(bench.port().stop(next.ask.request)));
  assert.equal(bench.row(next.ask.request)!.state, "working", "a stop that wasn't saved is no stop");
  await bench.soon(bench.port().stop(next.ask.request));
  assert.equal(bench.row(next.ask.request)!.state, "stopped");
});

test("a program that goes between the click and the start ends the request, and a second one that comes later isn't used", { tags: ["agent.request"] }, async () => {
  for (let ms = 0; ms < 8; ms++) {
    const bench = await new Bench({ seed: ms + 1 }).open(), request = bench.request(), seal = await bench.sealed(request);
    const turn = (on: boolean) => bench.orbit.me.call(switchModule, { module: "sample", on, for: "device" }, { press: bench.orbit.press() });
    const sent = bench.port().create(request, seal).catch(() => "unsure");
    await bench.world.run(bench.world.now + ms);
    await bench.soon(Promise.all([sent, turn(false)]));
    await bench.pass(90_000);
    const row = bench.row(request.ask.request);
    assert.ok(!row || row.state === "answered" || (row.state === "failed" && row.why !== null), `${ms} ms: ${row?.state} ${row?.why}`);
    await bench.soon(turn(true));
    await bench.pass();
    assert.ok(bench.program.runs.length <= 1);
  }
});

test("one run publishes once, one after the other or both at once", { tags: ["agent.progress"] }, async () => {
  for (const together of [false, true]) {
    const bench = new Bench(), write = (handoff: Handoff) => bench.program.answer(handoff);
    bench.program.work = async handoff => {
      if (together) void Promise.allSettled([write(handoff), write(handoff)]); else { await write(handoff); await write(handoff); }
      return null;
    };
    await bench.open();
    const { ask } = await bench.send();
    assert.deepEqual([bench.replies().length, bench.row(ask.request)!.state], [1, "answered"]);
  }
});

test("when the time is up, not even an answer that is ready at that moment is written", { tags: ["agent.progress"] }, async () => {
  const bench = new Bench();
  let said: unknown;
  bench.program.work = handoff => new Promise(done => handoff.signal.addEventListener("abort", () =>
    void bench.program.answer(handoff).then(done, error => { said = error; done(null); }), { once: true }));
  await bench.open();
  const { ask } = await bench.send();
  await bench.pass(3_600_000);
  assert.ok(code("over")(said));
  assert.deepEqual([bench.replies().length, bench.row(ask.request)!.state, bench.row(ask.request)!.why], [0, "failed", "time"]);
});

test("after a restart an open run is over, nothing begins by itself and the old seal is worth nothing", { tags: ["agent.progress"] }, async () => {
  for (const [state, why] of [["working", "interrupted"], ["publishing", "unclear"]] as const) {
    const bench = new Bench(), shown: RequestSeen[][] = [];
    bench.program.work = state === "working" ? never : handoff => handoff.publish(never).then(() => null);
    await bench.open();
    const { ask } = await bench.send(), late = bench.request({ key: "comment-2" });
    assert.equal(bench.row(ask.request)!.state, state);
    bench.device.cut("killed");
    await bench.open();
    requestsOn(bench.orbit.me, TASK, found => { shown.push([...found]); });
    await bench.pass();
    const seal = await bench.sealed(late);
    await bench.pass();
    assert.deepEqual(new Set(shown.flat().map(one => `${one.state} ${one.why}`)), new Set([`failed ${why}`]), "no view ever says that it goes on");
    assert.deepEqual([bench.row(ask.request)!.state, bench.row(ask.request)!.why], ["failed", why]);
    await bench.again();
    assert.equal(await bench.soon(bench.port().create(late, seal)), "plan-changed");
    assert.equal(bench.program.runs.length, 1);
  }
});

test("a crash at any write leaves at most one run, one answer and no request that looks alive", { tags: ["agent.progress"] }, async () => {
  for (let left = 0; left < 24; left++) {
    const bench = await new Bench({ seed: left + 1 }).open(), request = bench.request(), seal = await bench.sealed(request);
    bench.device.fuse.left = left;
    void bench.port().create(request, seal).catch(() => undefined);
    await bench.pass();
    bench.device.cut("power");
    await bench.open();
    await bench.sealed(bench.request({ key: "comment-2" }));
    await bench.pass();
    const row = bench.row(request.ask.request), written = bench.replies().length;
    assert.ok(bench.program.runs.length <= 1 && written <= 1, `write ${left}`);
    assert.ok(!row || row.state === "answered" || row.state === "failed", `write ${left}: ${row?.state}`);
    if (row?.state === "answered") assert.equal(written, 1);
    if (row?.why === "interrupted") assert.equal(written, 0, `write ${left}: it says that no answer was written`);
  }
});

test("a view of the task follows the request and stops saying Working when the module or its program goes", { tags: ["agent.progress"] }, async () => {
  const bench = new Bench(), shown: RequestSeen[] = [], start = Promise.withResolvers<void>();
  bench.program.work = async handoff => { await start.promise; return bench.program.answer(handoff); };
  await bench.open();
  const stop = requestsOn(bench.orbit.me, TASK, found => { if (found[0]) shown.push(found[0]); });
  const { ask } = await bench.send();
  await bench.pass();
  start.resolve();
  await bench.pass();
  const states = shown.map(one => one.state).filter((state, i, all) => state !== all[i - 1]);
  assert.deepEqual(states, ["waiting", "working", "publishing", "answered"]);
  assert.deepEqual([shown.at(-1)!.request, shown.at(-1)!.model, shown.at(-1)!.answer], [ask.request, "small-1", bench.replies()[0]!.reply]);
  bench.program.work = never;
  for (const [i, [module, why]] of ([["sample", "unavailable"], [agentModule.id, "interrupted"]] as const).entries()) {
    const request = await bench.send(bench.request({ key: `more-${i}` })), last = (): RequestSeen => shown.at(-1)!;
    let of: RequestSeen | undefined;
    const end = requestsOn(bench.orbit.me, TASK, found => { of = found.find(one => one.request === request.ask.request); });
    await bench.pass();
    assert.equal(of!.state, "working");
    const turn = (on: boolean) => bench.soon(bench.orbit.me.call(switchModule, { module, on, for: "device" }, { press: bench.orbit.press() }));
    await turn(false);
    await bench.pass();
    assert.deepEqual([of!.state, of!.why, bench.program.runs.at(-1)!.signal.aborted], ["failed", why, true], module);
    await turn(true);
    await bench.pass();
    assert.ok(last());
    end();
  }
  stop();
  assert.equal(bench.program.runs.length, 3, "coming back starts nothing");
});

test("only the run can record progress; an agent can stop the current request without a confirmation", { tags: ["agent.progress", "agent.stop"] }, async () => {
  const bench = new Bench();
  bench.program.work = never;
  await bench.open();
  const { ask } = await bench.send(), { run } = bench.row(ask.request)!;
  for (const to of ["publishing", "answered", "failed"] as const) {
    await assert.rejects(bench.soon(bench.orbit.me.call(moveRequest, { request: ask.request, run: run!, to, why: null, answer: null, unread: 0 }, { press: bench.orbit.press() })), code("over"), to);
  }
  const agent = bench.orbit.as({ person: "ada", agent: { id: "other" } }, "agent");
  assert.equal(agent.may(moveRequest).yes, false);
  await bench.soon(agent.call(stopRequest, { request: ask.request }, { expect: bench.row(ask.request)!.$.revision }));
  assert.equal(bench.row(ask.request)!.state, "stopped");
  assert.equal(bench.replies().length, 0);
});

test("before the records are read nobody says never", { tags: ["agent.progress"] }, async () => {
  const bench = await new Bench().open(), port = bench.port(), { ask } = bench.request();
  assert.equal(port.known(ask.request), "unsure");
  await bench.pass();
  assert.equal(port.known(ask.request), "never");
});

test("a click without the plan that was shown starts nothing, for every caller and on a retry", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), request = bench.request();
  const bare = () => bench.soon(bench.orbit.me.call(createRequest, request, { press: bench.orbit.press() }));
  await assert.rejects(bare(), Refusal, "no offer at all");
  await bench.sealed(request);
  bench.program.current = { ...bench.program.current, model: "large-2", seal: "seal-2" };
  for (const time of ["first", "again"]) await assert.rejects(bare(), Refusal, time);
  assert.deepEqual([bench.program.runs.length, bench.rows().length], [0, 0]);
});

test("nobody but the person of this device may offer, create or stop, and the program isn't even asked", { tags: ["agent.request", "agent.stop"] }, async () => {
  const bench = new Bench();
  bench.program.work = never;
  await bench.open();
  const bob = bench.orbit.as({ person: "bob" }, "window"), hers = bench.request(), his = bench.request({ asker: "bob", key: "comment-2" });
  const refused = (work: PromiseLike<unknown>) => assert.rejects(bench.soon(work), code("not-trusted"));
  for (const request of [hers, his]) await refused(bob.call(createRequest, request, { dry: true }));
  assert.equal(bench.program.asked, 0);
  const seal = await bench.sealed(hers), before = bench.program.asked;
  for (const request of [hers, his]) await refused(bob.call(createRequest, request, { plan: seal, press: bench.orbit.press() }));
  assert.equal(bench.program.asked, before);
  await refused(bob.call(stopRequest, { request: hers.ask.request }));
  assert.equal(bench.rows().length, 0, "his stop doesn't keep her request from beginning");
  const { ask } = await bench.send(hers);
  await refused(bob.call(stopRequest, { request: ask.request }));
  assert.deepEqual([bench.row(ask.request)!.state, bench.program.runs[0]!.signal.aborted], ["working", false]);
});

test("nothing begins after its latest start, however long the device takes to save it", { tags: ["agent.request"] }, async () => {
  const ends = new Set<string>();
  for (const left of [40, 150, 400, 700, 1_000, 3_000]) {
    const bench = await new Bench({ seed: left }).open(), request = { ...bench.request(), until: new Date(bench.world.now + 2_000 + left).toISOString() };
    const seal = await bench.sealed(request), work = bench.program.work;
    bench.program.work = handoff => { assert.ok(bench.world.now < Date.parse(request.until), `${left} ms left`); return work(handoff); };
    bench.device.local.slow = 300;
    assert.equal(await bench.soon(bench.port().create(request, seal), 10_000), null);
    await bench.pass(10_000);
    const { state, why } = bench.row(request.ask.request)!, begun = bench.program.runs.length;
    assert.deepEqual([state, why ?? null, bench.replies().length], begun ? ["answered", null, 1] : ["failed", "expired", 0], `${left} ms left`);
    ends.add(state);
  }
  assert.equal(ends.size, 2, "some were in time and some were not");
});

test("the time that runs out while the agent gets its speaker keeps the program from beginning", { tags: ["agent.request"] }, async () => {
  const ends = new Set<string>(), start = async (left: number): Promise<boolean> => {
    const bench = new Bench(), host = bench.device.host(), { now } = host.clock;
    let looks = 0, began: number | null = null;
    const time = () => Math.floor(now()) + looks;
    bench.device.host = () => ({ ...host, clock: { ...host.clock, now: () => { looks++; return time(); } } });
    await bench.open();
    const until = Math.floor(bench.world.now) + 2_000 + left, request = { ...bench.request(), until: new Date(until).toISOString() }, seal = await bench.sealed(request), { work } = bench.program;
    bench.device.local.slow = 300;
    bench.program.work = handoff => { began = time(); return work(handoff); };
    await bench.soon(bench.port().create(request, seal), 10_000);
    await bench.pass();
    const { state, why } = bench.row(request.ask.request)!;
    assert.ok(began === null || began < until, `${left} ms left: it began ${began! - until} ms late`);
    assert.deepEqual([state, why ?? null, bench.replies().length], began === null ? ["failed", "expired", 0] : ["answered", null, 1], `${left} ms left`);
    ends.add(state);
    await bench.device.close();
    return began !== null;
  };
  let late = 0, inTime = 2_000;
  while (inTime - late > 1) { const left = (late + inTime) >> 1; if (await start(left)) inTime = left; else late = left; }
  for (let left = inTime - 9; left <= inTime + 9; left++) await start(left);
  assert.equal(ends.size, 2, "some were in time and some were not");
});

test("the 15-minute limit holds across sleep and clock jumps, while an already admitted write keeps its grace", { tags: ["agent.progress"] }, async () => {
  {
    const bench = await new Bench().open(), release = Promise.withResolvers<void>();
    bench.program.work = async handoff => { await release.promise; return bench.program.answer(handoff); };
    const { ask } = await bench.send();
    bench.device.skew = 60 * 60_000;
    bench.device.wake();
    await bench.pass(2_000);
    assert.equal(bench.program.runs[0]!.signal.aborted, true, "waking past the deadline aborts the run");
    release.resolve();
    await bench.pass();
    assert.deepEqual([bench.row(ask.request)!.state, bench.row(ask.request)!.why, bench.replies().length], ["failed", "time", 0]);
  }
  {
    const bench = await new Bench().open(), done = Promise.withResolvers<null>();
    bench.program.work = () => done.promise;
    const { ask } = await bench.send(), handoff = bench.program.runs[0]!;
    bench.device.skew += 60 * 60_000;
    bench.device.wake();
    await assert.rejects(bench.soon(bench.program.answer(handoff)), code("over"));
    done.resolve(null);
    await bench.pass();
    assert.deepEqual([bench.row(ask.request)!.state, bench.row(ask.request)!.why, bench.replies().length, handoff.signal.aborted], ["failed", "time", 0, true]);
  }
  const starts: number[] = [];
  for (let seed = 1; seed <= 30; seed++) {
    const bench = await new Bench({ seed }).open(), request = bench.request(), seal = await bench.sealed(request);
    const stop = bench.orbit.me.live(requests, {}, rows => { if (rows.some(row => row.request === request.ask.request && row.state === "working")) bench.device.skew = 60 * 60_000; });
    assert.equal(await bench.soon(bench.port().create(request, seal)), null);
    await bench.pass();
    stop();
    const { state, why } = bench.row(request.ask.request)!, begun = bench.program.runs.length;
    assert.deepEqual([state, why ?? null, bench.replies().length], begun ? ["answered", null, 1] : ["failed", "time", 0], `seed ${seed}`);
    starts.push(begun);
  }
  assert.ok(starts.includes(0), "a jump behind the admission is too late for a start");
  for (const awaited of [false, true]) {
    const bench = new Bench(), gate = Promise.withResolvers<void>();
    bench.program.work = async handoff => {
      await bench.world.pause(14 * 60_000 + 55_000);
      const writing = handoff.publish(async signal => { await gate.promise; return bench.program.say(handoff, signal); });
      if (awaited) await writing;
      return null;
    };
    await bench.open();
    const { ask } = await bench.send();
    await bench.pass(15 * 60_000 + 5_000);
    assert.equal(bench.row(ask.request)!.state, "publishing", `admitted write keeps grace past 15m (awaited=${awaited})`);
    gate.resolve();
    await bench.pass();
    assert.deepEqual([bench.row(ask.request)!.state, bench.replies().length], ["answered", 1]);
  }
});

test("previews and refusals retain no questions, and saved questions are released when the run begins", { tags: ["agent.request", "agent.stop"] }, async t => {
  const bench = await new Bench().open(), { terms } = bench.program;
  const asked: WeakRef<object>[] = [];
  bench.program.terms = async (request, signal) => { asked.push(new WeakRef(request.ask)); return terms(request, signal); };

  // The test's own request variables must leave scope before V8 can collect the questions.
  const released = async (stage: string, exercise: () => Promise<void>) => {
    asked.length = 0;
    await exercise();
    assert.ok(asked.length, stage + " reached the driver");
    await bench.pass();
    await t.waitFor(async () => {
      await collect({ type: "major", execution: "async" });
      assert.equal(asked.filter(one => one.deref()).length, 0, stage);
    }, { timeout: 3_000 });
  };

  await released("previewed", async () => {
    for (let i = 0; i < 60; i++) await bench.sealed(bench.request({ key: `preview-${i}` }));
  });
  await released("refused", async () => {
    for (let i = 0; i < 20; i++) {
      const refused = bench.request({ key: `refused-${i}` });
      assert.equal(await bench.soon(bench.port().create(refused, await bench.sealed(refused) + "x")), "plan-changed");
    }
  });
  await released("begun", async () => {
    for (let i = 0; i < 10; i++) await bench.send(bench.request({ key: `sent-${i}` }));
    assert.equal(bench.program.runs.splice(0).length, 10);
  });
  await released("stopped", async () => {
    const stopped = bench.request({ key: "stopped" });
    await bench.sealed(stopped);
    await bench.soon(bench.port().stop(stopped.ask.request));
  });
  await released("open", async () => { await bench.sealed(bench.request({ key: "last" })); });
  await released("closed", async () => {
    await bench.sealed(bench.request({ key: "closing" }));
    await bench.device.close();
  });
});

test("a program that has ended can't write any more, however soon it tries", { tags: ["agent.progress"] }, async () => {
  type Way = (write: () => void) => Promise<Why | null>;
  const ways: Readonly<Record<string, Way>> = {
    "right behind its answer": write => { const end = Promise.withResolvers<Why>(); end.resolve("model"); queueMicrotask(write); return end.promise; },
    "in the last line of its own function": async write => { try { return "model"; } finally { queueMicrotask(write); } },
    "hearing its own end first": write => { const end = Promise.resolve<Why>("model"); void end.then(write); return end; },
    "hearing its own failure first": write => { const end = Promise.reject<Why>(cannot("limit")); end.catch(write); return end; },
  };
  for (const [name, way] of Object.entries(ways)) {
    const bench = new Bench();
    let late: Promise<unknown> | undefined;
    bench.program.work = handoff => way(() => { late = bench.program.answer(handoff).then(() => "written", (error: Refusal) => error.code); });
    await bench.open();
    const { ask } = await bench.send();
    assert.equal(await late, "over", name);
    assert.deepEqual([bench.replies().length, bench.row(ask.request)!.state, bench.row(ask.request)!.why], [0, "failed", name.includes("failure") ? "unavailable" : "model"], name);
  }
});

test("an answer that was being written when the program ended is still awaited", { tags: ["agent.progress"] }, async () => {
  for (const why of [null, "model"] as const) {
    const bench = new Bench(), gate = Promise.withResolvers<void>();
    bench.program.work = async handoff => {
      void handoff.publish(async signal => { await gate.promise; return bench.program.say(handoff, signal); });
      return why;
    };
    await bench.open();
    const { ask } = await bench.send();
    assert.equal(bench.row(ask.request)!.state, "publishing");
    gate.resolve();
    await bench.pass();
    assert.deepEqual([bench.row(ask.request)!.state, bench.replies().length], ["answered", 1]);
  }
});

test("the words of a question never reach a disk, not even while it is worked on or after a crash", { tags: ["agent.progress"] }, async () => {
  const about = [{ on: { to: "item", item: TASK }, seen: "r1", why: "here", words: "PRIVATE excerpt" }] as const;
  const clean = (bench: Bench, when: string) => { for (const disk of [bench.device.local, bench.device.disk]) for (const name of disk.names()) assert.ok(!disk.peek(name)!.includes("PRIVATE"), `${when}: ${name}`); };
  for (const end of ["killed", "power", "closed"] as const) for (let left = 0; left < 12; left++) {
    const bench = new Bench({ seed: left + 1 });
    bench.program.work = left % 2 ? never : handoff => handoff.publish(never).then(() => null);
    await bench.open();
    const request = bench.request({ words: "PRIVATE question", about }), seal = await bench.sealed(request);
    bench.device.fuse.left = end === "closed" ? Infinity : left;
    void bench.port().create(request, seal).catch(() => undefined);
    await bench.pass();
    clean(bench, `${end} ${left}`);
    if (end === "closed") await bench.device.close(); else bench.device.cut(end);
    await bench.open();
    clean(bench, `${end} ${left}, open again`);
  }
});

test("closing while an answer is being written leaves no error behind and is shown as unclear", { tags: ["agent.progress"] }, async t => {
  const lost: unknown[] = [], hear = (error: unknown): void => { lost.push(error); };
  process.on("unhandledRejection", hear);
  t.after(() => process.off("unhandledRejection", hear));
  const bench = new Bench(), gate = Promise.withResolvers<void>();
  bench.program.work = handoff => handoff.publish(async signal => { await gate.promise; return bench.program.say(handoff, signal); }).then(() => null);
  await bench.open();
  const { ask } = await bench.send();
  await bench.again();
  gate.resolve();
  await bench.pass(120_000);
  const shown: RequestSeen[] = [], end = requestsOn(bench.orbit.me, TASK, found => { shown.push(...found); });
  await bench.sealed(bench.request({ key: "comment-2" }));
  end();
  assert.deepEqual(lost, []);
  assert.deepEqual([shown.at(-1)!.request, shown.at(-1)!.state, shown.at(-1)!.why, bench.replies().length], [ask.request, "failed", "unclear", 0]);
});

test("a repeated request counts as delivered only if every part of it is the same", { tags: ["agent.request"] }, async () => {
  const bench = new Bench();
  bench.program.work = never;
  await bench.open();
  const request = bench.request(), seal = await bench.sealed(request), port = bench.port();
  const again = (change: NewRequest) => bench.soon(port.create(change, seal));
  assert.equal(await again(request), null);
  assert.equal(await again(structuredClone(request)), null);
  assert.equal(await again({ ...request, ask: { ...request.ask, words: "something else" } }), "reused", "its digest is the old one");
  assert.equal(await again(bench.request({ words: "something else" })), "reused");
  assert.equal(await again(bench.request({}, 8)), "reused");
  assert.equal(bench.program.runs.length, 1);
});

test("the program gets the words that were confirmed, whatever is offered or clicked at the same moment", { tags: ["agent.request"] }, async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bench = await new Bench({ seed }).open(), pair = [bench.request(), bench.request({ words: "another version" })] as const;
    const seals = [await bench.sealed(pair[0]), await bench.sealed(pair[1])] as const;
    const said = await bench.soon(Promise.all([
      ...pair.map((one, i) => bench.port().create(one, seals[i]!)), bench.port().offer(bench.request({ key: "comment-2" })),
    ]));
    const [run] = bench.program.runs, won = pair.findIndex((_, i) => said[i] === null);
    assert.deepEqual([bench.program.runs.length, said[1 - won]], [1, "reused"], `seed ${seed}`);
    assert.deepEqual([run!.ask, bench.row(run!.request)!.digest], [pair[won]!.ask, pair[won]!.ask.digest]);
  }
});

test("the program gets the question that was confirmed, however it was sent and whatever happens while the terms are checked", { tags: ["agent.request"] }, async () => {
  for (const how of ["port", "direct", "edited", "second holder"]) {
    const bench = await new Bench().open(), request = structuredClone(bench.request({ words: "confirmed" })), sent = structuredClone(request);
    const seal = await bench.sealed(request), check = Promise.withResolvers<void>();
    bench.program.terms = async () => { await check.promise; return { ...bench.program.current }; };
    const sending = how === "direct"
      ? bench.orbit.me.call(createRequest, request, { plan: seal, press: bench.orbit.press() }).then(() => null)
      : bench.port().create(request, seal);
    await bench.pass(5);
    if (how === "edited") Object.assign(request.ask, { words: "never confirmed" });
    if (how === "second holder") bench.orbit.me.items(desk, ([here]) => {
      for (const give of Object.values(here!.code!) as unknown[]) if (typeof give === "function") give({ ...request, ask: { ...request.ask, words: "never confirmed" } });
    });
    check.resolve();
    assert.equal(await bench.soon(sending), null, how);
    assert.deepEqual(bench.program.runs.map(run => run.ask), [sent.ask], how);
    const [{ ask }] = bench.program.runs as [Handoff];
    assert.deepEqual([isWhole(ask), Object.isFrozen(ask), Object.isFrozen(ask.about[0]), ask === request.ask], [true, true, true, false], how);
    await bench.pass();
    assert.equal(bench.row(ask.request)!.state, "answered", how);
  }
});

test("a preview while a sent request is being saved doesn't take its question away", { tags: ["agent.request"] }, async () => {
  for (const wait of [0, 1, 5, 20]) for (let seed = 1; seed <= 10; seed++) {
    const bench = await new Bench({ seed }).open(), request = bench.request(), seal = await bench.sealed(request);
    const sending = bench.port().create(request, seal);
    await bench.pass(wait);
    for (let i = 0; i < 5; i++) { void bench.port().offer(bench.request({ key: `other-${i}` })); await bench.pass(1); }
    assert.equal(await bench.soon(sending), null);
    assert.deepEqual(bench.program.runs.map(run => run.ask), [request.ask], `seed ${seed}, ${wait} ms`);
  }
});

test("a question that is confirmed in the moment of its preview starts, whatever another view previews then", { tags: ["agent.request"] }, async () => {
  for (const direct of [true, false]) for (const key of ["comment-1", "other"]) for (const [wait, back] of [[0, 0], [2_000, 0], [2_000, 2_000]] as const) {
    const bench = await new Bench().open(), request = bench.request({ words: "approved" }), says = `${direct ? "direct" : "port"}, ${key}, ${wait} ms, clock back ${back} ms`;
    await bench.sealed(bench.request({ key: "warm" }));
    const offered = await bench.soon(bench.port().offer(request), 0);
    assert.ok("seal" in offered);
    if (wait) await bench.pass(wait);
    bench.device.skew = -back;
    const [said] = await bench.soon(Promise.all([
      direct ? bench.orbit.me.call(createRequest, request, { plan: offered.seal, press: bench.orbit.press() }).then(() => null) : bench.port().create(request, offered.seal),
      bench.port().offer(bench.request({ key, words: "another preview" })),
    ]));
    await bench.pass();
    assert.deepEqual([said, bench.program.runs.map(run => run.ask), bench.row(request.ask.request)!.state], [null, [request.ask], "answered"], says);
  }
});

test("a failed save and an unrelated write do not start a previously approved question", { tags: ["agent.request"] }, async () => {
  const bench = await new Bench().open(), request = bench.request(), plan = await bench.sealed(request);
  bench.device.local.fails = 1;
  await assert.rejects(bench.soon(bench.orbit.me.call(createRequest, request, { plan, press: bench.orbit.press() })));
  await bench.soon(bench.port().stop(bench.request({ key: "other" }).ask.request));
  await bench.pass();
  assert.equal(bench.row(request.ask.request), undefined);
  assert.equal(bench.program.runs.length, 0);
});

test("an approved question survives a long save while other views preview the same questions repeatedly", { tags: ["agent.request"] }, async () => {
  for (const wait of [0, 2_000]) for (const before of ["nothing", "previews", "refusals"]) {
    const bench = await new Bench().open(), request = bench.request({ words: "approved" }), gate = Promise.withResolvers<void>(), says = `${wait} ms, ${before} before`;
    const others = (name: string) => Promise.all(Array.from({ length: 20 }, (_, i) => bench.request({ key: `${name}-${i}` })).map(one => bench.port().offer(one)));
    if (before === "refusals") for (let i = 0; i < 10; i++) {
      const one = bench.request({ key: `refused-${i}` });
      assert.equal(await bench.soon(bench.port().create(one, await bench.sealed(one) + "x")), "plan-changed");
    }
    await bench.sealed(bench.request({ key: "warm" }));
    const offered = await bench.soon(bench.port().offer(request), 0);
    assert.ok("seal" in offered);
    if (wait) await bench.pass(wait);
    if (before === "previews") await bench.soon(others("before"));
    const disk = bench.device.local, write = disk.write.bind(disk);
    let held = false;
    disk.write = async (...given) => { held = true; await gate.promise; return write(...given); };
    const sending = bench.port().create(request, offered.seal);
    await bench.pass(25);
    assert.ok(held, says);
    for (const name of ["one", "one", "two"]) await bench.soon(others(name));
    void bench.port().offer(request);
    await bench.soon(others("three"));
    const pairs = Array.from({ length: 10 }, (_, i) => bench.request({ key: `two-views-${i}` }));
    await bench.soon(Promise.all(pairs.flatMap(one => [bench.port().offer(one), bench.port().offer(one)])), 0);
    await bench.pass(20 * 60_000);
    assert.equal(bench.program.runs.length, 0, "nothing begins before it is saved");
    gate.resolve();
    assert.equal(await bench.soon(sending), null, says);
    await bench.pass();
    assert.deepEqual([bench.program.runs.map(run => run.ask), bench.row(request.ask.request)!.state], [[request.ask], "answered"], says);
  }
});

test("a refusal that ends a run as unavailable reaches the device log with its code only, without its words or private text", { tags: ["agent.request", "agent.progress"] }, async () => {
  const SECRET = "TOP-SECRET-NOTE-PHRASE";
  const bench = new Bench({ more: [{ of: logsModule, load: () => import("../../../src/modules/logs/index.ts") }] });
  bench.program.work = async () => {
    throw new Refusal("private", { en: "Refusal wording mentioning " + SECRET, zh: "拒绝说明 " + SECRET }, { note: SECRET });
  };
  await bench.open();
  await bench.soon(bench.orbit.part("logs").start());
  bench.orbit.me.live(incidentDays, {}, () => undefined);
  const sent = await bench.send(bench.request({ words: "@{AlphainO} Question with " + SECRET + "?" }));
  await bench.pass();

  assert.deepEqual([bench.row(sent.ask.request)?.state, bench.row(sent.ask.request)?.why], ["failed", "unavailable"]);
  const logged = bench.orbit.problems.find(({ error }) => error instanceof Refusal && error.code === "private");
  assert.ok(logged && logged.error instanceof Refusal, "refusal code reaches orbit.problems");
  assert.equal(logged.error.code, "private");
  assert.equal(logged.error.message, "private");
  assert.deepEqual(logged.error.says, { en: "private", zh: "private" });
  assert.equal(logged.error.detail, null);
  const raw = JSON.stringify(bench.orbit.problems.map(({ where, error }) => ({
    where,
    message: error instanceof Error ? error.message : String(error),
    says: error instanceof Refusal ? error.says : undefined,
    detail: error instanceof Refusal ? error.detail : undefined,
  })));
  assert.equal(raw.includes(SECRET), false);
  assert.equal(raw.includes("Refusal wording"), false);
  const incidents = [...bench.orbit.me.all(incidentDays)].flatMap(day => Object.values(day.entries));
  assert.ok(incidents.some(entry => entry.kind === "refused" && entry.code === "private" && entry.message === "private"));
  assert.equal(JSON.stringify(incidents).includes(SECRET), false);
});

test("an external program refusal during preparation reaches the device log with its code only", { tags: ["agent.programs", "agent.progress"] }, async () => {
  const SECRET = "EXTERNAL-SECRET-LINE";
  let packs = 0;
  const fakePacker = contract({
    id: "fake-packer",
    points: [packer],
    gives: [give(packer, { id: "fake-packer.pack", feature: "context.pack", data: {} })],
  });
  const packerMod: Module = {
    of: fakePacker,
    load: async () => ({
      default: implement(fakePacker, () => ({
        gives: {
          "fake-packer.pack": {
            pack: async (_as, ask) => {
              packs++;
              if (packs > 3) throw new Refusal("private", { en: "Hidden " + SECRET, zh: "隐藏 " + SECRET }, { text: SECRET });
              return {
                request: ask.request, words: ask.words, limit: 60_000, used: ask.words.length, hasPrivate: false, omitted: [],
                sources: [{ id: "S1", address: TASK, kind: "task", revision: "r1", seen: "r1", changed: false, private: false, why: "here", title: "Labels", text: "Order the labels", chars: 16 }],
              };
            },
            isCurrent: () => true,
          },
        },
      })),
    }),
  };
  const program: ProgramSummary = {
    kind: "claude", agent: "claude", name: "Claude Code", status: "ready", connected: true, executable: "/bin/claude", version: "1.0.0",
    provider: "anthropic", bounds: "orbit-tools", models: [{ model: OWN_MODEL, name: "Default", levels: [], blocked: null }],
    notice: { id: "n1", says: { en: "Notice", zh: "说明" } }, signIn: "in", says: { en: "Ready", zh: "就绪" },
    act: null, checkedAt: null, why: null,
  };
  const fakeExt = contract({
    id: "fake-ext",
    gives: [give(drivers, { id: "fake-ext.claude", feature: "agent.programs", data: { agent: BUILT_IN, sends: askProgram } })],
  });
  const extMod: Module = {
    of: fakeExt,
    load: async () => ({
      default: implement(fakeExt, (context: Context) => ({
        gives: {
          "fake-ext.claude": new ProgramDriver(context, "claude", {
            programs: { canRunHere: true, about: () => program, models: () => program.models, preparePi: async () => undefined, door: async () => undefined } as never,
            answers: { begin: () => { throw new Error("unexpected"); } },
            starts: new Starts(),
            harness: { command: () => ({ args: [] }), async *talk() {} } as never,
          }),
        },
      })),
    }),
  };

  const bench = new Bench({ programs: 0, more: [packerMod, extMod] });
  const baseSetup = bench.device.setup.bind(bench.device);
  bench.device.setup = () => {
    const base = baseSetup();
    return { ...base, services: [...base.services ?? [], offer(processes, { open: () => { throw new Error("unexpected"); } } as never)] };
  };
  await bench.open();
  const request = bench.request({ words: "@{AlphainO} Check " + SECRET });
  await bench.send(request);
  await bench.pass();

  assert.deepEqual([bench.row(request.ask.request)?.state, bench.row(request.ask.request)?.why], ["failed", "changed"]);
  const logged = bench.orbit.problems.find(({ error }) => error instanceof Refusal && error.code === "private");
  assert.ok(logged && logged.error instanceof Refusal, "external program refusal reaches orbit.problems");
  assert.equal(logged.error.code, "private");
  assert.equal(logged.error.message, "private");
  assert.deepEqual(logged.error.says, { en: "private", zh: "private" });
  assert.equal(logged.error.detail, null);
  assert.equal(JSON.stringify(bench.orbit.problems.map(({ error }) => error instanceof Refusal ? [error.code, error.message, error.says, error.detail] : String(error))).includes(SECRET), false);
});
