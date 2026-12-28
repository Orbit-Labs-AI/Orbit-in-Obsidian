import assert from "node:assert/strict";
import { test } from "node:test";
import { agentModule, BUILT_IN, cannot, createRequest, moveRequest, requestsOn, stopRequest, type Handoff, type RequestSeen, type Terms } from "../../../src/contracts/agent.ts";
import { Refusal, switchModule } from "../../../src/kernel/index.ts";
import { Bench, TASK } from "./bench.ts";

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
  assert.deepEqual([row.state, row.answer, row.ask ?? null], ["answered", bench.replies()[0]!.reply, null], "the words go when it is over");
  assert.equal(port.known(request.ask.request), "here");
});

test("each term that changes after it was shown needs a new look, and nothing starts", { tags: ["agent.request"] }, async () => {
  for (const [name, value] of Object.entries({ model: "large-2", thinking: "high", account: "account-2", destination: "other.example", seal: "seal-2", source: "v2" } satisfies Terms)) {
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
  const request = bench.request({}, 1), seal = await bench.sealed(request);
  await bench.pass(2 * 86_400_000);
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
  assert.deepEqual([bench.row(ask.request)!.state, bench.program.runs[0]!.signal.aborted, bench.row(ask.request)!.ask ?? null], ["stopped", true, null]);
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

test("only one request is worked on at a time; the next is refused and never queued", { tags: ["agent.request"] }, async () => {
  const bench = new Bench(), end = Promise.withResolvers<null>();
  bench.program.work = () => end.promise;
  await bench.open();
  const first = bench.request(), second = bench.request({ key: "comment-2" });
  const seals = [await bench.sealed(first), await bench.sealed(second)] as const;
  assert.equal(await bench.soon(bench.port().create(first, seals[0])), null);
  assert.deepEqual(await bench.soon(bench.port().offer(second)), { cannot: "limit" });
  assert.equal(await bench.soon(bench.port().create(second, seals[1])), "limit");
  end.resolve(null);
  await bench.pass();
  assert.deepEqual([bench.program.runs.length, bench.port().known(second.ask.request)], [1, "never"]);
});

test("two clicks at the same moment on two requests start one run, and the other says why not", { tags: ["agent.request"] }, async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bench = new Bench({ seed });
    bench.program.work = never;
    await bench.open();
    const pair = [bench.request(), bench.request({ key: "comment-2" })] as const, seals = [await bench.sealed(pair[0]), await bench.sealed(pair[1])] as const;
    const said = await bench.soon(Promise.all(pair.map((one, i) => bench.port().create(one, seals[i]!))));
    const states = bench.rows().map(row => row.state).toSorted();
    assert.equal(bench.program.runs.length, 1, `seed ${seed}`);
    assert.deepEqual(states.filter(state => state === "working"), ["working"]);
    assert.equal(said.filter(one => one === "limit").length + bench.rows().filter(row => row.why === "limit").length, 1, `seed ${seed}: ${states}`);
  }
});

test("without exactly one program for this agent the answer is unavailable and nothing is kept", { tags: ["agent.request"] }, async () => {
  for (const make of [() => new Bench({ programs: 0 }), () => new Bench({ programs: 2 }), () => new Bench({ agent: "claude-code" })]) {
    const bench = await make().open();
    assert.deepEqual(await bench.soon(bench.port().offer(bench.request())), { cannot: "unavailable" });
    assert.equal(await bench.soon(bench.port().create(bench.request(), "1.x.y")), "unavailable");
    assert.equal(bench.rows().length, 0);
  }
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
    assert.deepEqual([row.state, row.why, row.ask ?? null], ["failed", why, null]);
    assert.deepEqual(await bench.soon(bench.port().offer(bench.request({ key: "comment-2" }))).then(one => "offer" in one), true, "it blocks nobody");
  }
});

test("a disk that fails for a while delays the last word and doesn't leave the request open", { tags: ["agent.progress"] }, async () => {
  const bench = new Bench();
  bench.program.work = async () => { bench.device.local.fails = 2; return "model"; };
  await bench.open();
  const { ask } = await bench.send();
  await bench.pass(30_000);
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
  assert.deepEqual(states, ["working", "publishing", "answered"]);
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

test("nobody but the run itself can say how far it came, and an agent may not stop without a yes", { tags: ["agent.progress", "agent.stop"] }, async () => {
  const bench = new Bench();
  bench.program.work = never;
  await bench.open();
  const { ask } = await bench.send(), { run } = bench.row(ask.request)!;
  for (const to of ["publishing", "answered", "failed"] as const) {
    await assert.rejects(bench.soon(bench.orbit.me.call(moveRequest, { request: ask.request, run: run!, to, why: null, answer: null })), code("over"), to);
  }
  const agent = bench.orbit.as({ person: "ada", agent: { id: "other" } }, "agent");
  await assert.rejects(bench.soon(agent.call(stopRequest, { request: ask.request }, { expect: bench.row(ask.request)!.$.revision })), code("ask-first"));
  assert.equal(bench.row(ask.request)!.state, "working");
});

test("before the records are read nobody says never", { tags: ["agent.progress"] }, async () => {
  const bench = await new Bench().open(), port = bench.port(), { ask } = bench.request();
  assert.equal(port.known(ask.request), "unsure");
  await bench.pass();
  assert.equal(port.known(ask.request), "never");
});
