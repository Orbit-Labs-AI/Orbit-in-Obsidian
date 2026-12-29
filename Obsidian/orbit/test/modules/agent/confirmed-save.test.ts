import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { cannot, createRequest, requests } from "../../../src/contracts/agent.ts";
import { Bench } from "./bench.ts";
import { Desk } from "./desk.ts";

async function open(t: TestContext) {
  const bench = await new Bench().open();
  t.after(() => bench.device.close());
  return bench;
}

test("a slow save wakes only the approved question, even with newer previews and an open subscriber", { tags: ["agent.request", "agent.progress"] }, async t => {
  const bench = await open(t), port = bench.port(), draft = bench.request({ words: "Count the boxes" });
  const seal = await bench.sealed(draft), shown: string[] = [], atStart: string[] = [];
  bench.orbit.me.live(requests, {}, rows => { if (rows[0]) shown.push(rows[0].state); });
  bench.program.work = async run => {
    const stored = bench.row(run.request);
    if (stored?.run === run.run && stored.digest === run.ask.digest) atStart.push(stored.state);
    return bench.program.answer(run);
  };
  const disk = bench.device.local, write = disk.write.bind(disk), resume = Promise.withResolvers<void>();
  let writing = false;
  disk.write = async (path, text) => {
    writing = true;
    await resume.promise;
    return write(path, text);
  };
  const saving = port.create(draft, seal);
  try {
    await bench.pass(20);
    ok(writing);
    const edits = Array.from({ length: 20 }, (_, index) => bench.request({ key: `new-${index}`, words: `New draft ${index}` }));
    await bench.soon(Promise.all(edits.map(edit => port.offer(edit))));
    deepStrictEqual([shown.length, bench.program.runs.length], [0, 0]);
  } finally {
    disk.write = write;
    resume.resolve();
  }
  equal(await bench.soon(saving), null);
  deepStrictEqual(atStart, ["working"]);
  deepStrictEqual(bench.program.runs.map(run => run.ask.words), [draft.ask.words]);
  equal(shown.at(-1), "answered");
});

test("a failed save cannot wake later when a corrected question with the same request key is saved", { tags: ["agent.request", "agent.progress"] }, async t => {
  const bench = await open(t), draft = bench.request({ words: "Unsent version" });
  const seal = await bench.sealed(draft);
  bench.device.local.fails = 1;
  await rejects(bench.soon(bench.orbit.me.call(createRequest, draft, { plan: seal, press: bench.orbit.press() })));
  deepStrictEqual([bench.device.local.fails, bench.rows().length, bench.program.runs.length], [0, 0, 0]);
  const corrected = bench.request({ words: "Saved version" });
  equal(draft.ask.request, corrected.ask.request);
  await bench.send(corrected);
  deepStrictEqual(bench.program.runs.map(run => run.ask.words), [corrected.ask.words]);
});

test("an old window cannot spend another person's preview or consume the owner's right to send", { tags: ["agent.request", "agent.progress"] }, async t => {
  const bench = await open(t), draft = bench.request(), seal = await bench.sealed(draft);
  const other = bench.orbit.as({ person: "ben" }, "window");
  await rejects(bench.soon(other.call(createRequest, draft, { plan: seal, press: bench.orbit.press() })), { code: "not-trusted" });
  deepStrictEqual([bench.rows().length, bench.program.runs.length], [0, 0]);
  equal(await bench.soon(bench.port().create(draft, seal)), null);
  deepStrictEqual(bench.program.runs.map(run => run.by.person), ["ada"]);
});

test("Stop from the first working notification cannot turn into an answer or another wake on replay", {
  tags: ["agent.request", "agent.progress", "agent.stop"],
}, async t => {
  const bench = await open(t), port = bench.port(), sent = bench.request(), seal = await bench.sealed(sent);
  const key = sent.ask.request;
  const observed = Promise.withResolvers<void>();
  const stopping = observed.promise.then(() => port.stop(key));
  bench.program.work = handoff => new Promise(resolve => {
    if (handoff.signal.aborted) resolve(null);
    else handoff.signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  bench.orbit.me.live(requests, {}, rows => {
    if (rows.some(row => row.request === key && row.state === "working")) observed.resolve();
  });
  await bench.soon(Promise.all([port.create(sent, seal), stopping]));
  equal(bench.row(key)?.state, "stopped");
  const before = bench.program.runs.length;
  ok(before <= 1 && bench.program.runs.every(run => run.signal.aborted));
  equal(bench.replies().length, 0);
  await bench.again();
  const again = bench.port();
  await bench.pass();
  equal(await bench.soon(again.create(sent, seal)), "over");
  equal(bench.program.runs.length, before);
});

test("the saved question reaches the agent before an immediate frame and is not replayed on restart", { tags: ["agent.request", "agent.progress"] }, async t => {
  const bench = new Bench(), host = bench.device.host.bind(bench.device);
  bench.device.host = () => {
    const base = host();
    return { ...base, clock: { ...base.clock, frame: async () => {} } };
  };
  await bench.open();
  t.after(() => bench.device.close());
  const request = bench.request(), seal = await bench.sealed(request);
  equal(await bench.soon(bench.port().create(request, seal)), null);
  const row = bench.row(request.ask.request);
  deepStrictEqual([row?.state, row?.why ?? null, bench.program.runs.length], ["answered", null, 1]);
  await bench.again();
  const states: string[] = [];
  bench.orbit.me.live(requests, {}, rows => { if (rows[0]) states.push(rows[0].state); });
  await bench.pass();
  equal(states.at(-1), "answered");
  equal(await bench.soon(bench.port().create(request, seal)), null);
  equal(bench.program.runs.length, 1);
});

test("a changed payer cannot use the earlier seal, but a fresh Send uses exactly the new terms", { tags: ["agent.request", "agent.progress"] }, async t => {
  const bench = await open(t), draft = bench.request(), seal = await bench.sealed(draft);
  bench.program.current = { ...bench.program.current, account: "second-account", seal: "other-terms" };
  equal(await bench.soon(bench.port().create(draft, seal)), "plan-changed");
  deepStrictEqual([bench.rows().length, bench.program.runs.length], [0, 0]);
  await bench.send(draft);
  deepStrictEqual(bench.program.runs.map(run => ({ ...run.terms })), [bench.program.current]);
});

test("a spending refusal at Send creates no request and the next preview cannot wake it", { tags: ["agent.request", "agent.progress"] }, async t => {
  const bench = await open(t), draft = bench.request(), seal = await bench.sealed(draft), terms = bench.program.terms;
  bench.program.terms = async () => { throw cannot("limit"); };
  await rejects(bench.soon(bench.orbit.me.call(createRequest, draft, { plan: seal, press: bench.orbit.press() })), { code: "limit" });
  bench.program.terms = terms;
  await bench.sealed(draft);
  deepStrictEqual([bench.rows().length, bench.program.runs.length], [0, 0]);
});

test("a request denied after preview cannot start at a later unrelated save", { tags: ["agent.request", "agent.progress"] }, async t => {
  const desk = await new Desk().open(), draft = desk.request(), seal = await desk.sealed(draft);
  t.after(() => desk.device.close());
  desk.gate.may = ({ operation }) => operation.id === createRequest.id
    ? { yes: false, code: "not-allowed", says: { en: "Cannot send", zh: "不能发送" } }
    : { yes: true };
  await rejects(desk.soon(desk.orbit.me.call(createRequest, draft, { plan: seal, press: desk.orbit.press() })), { code: "not-allowed" });
  desk.gate.may = () => ({ yes: true });
  await desk.question();
  deepStrictEqual([desk.rows().length, desk.program.runs.length], [0, 0]);
});
