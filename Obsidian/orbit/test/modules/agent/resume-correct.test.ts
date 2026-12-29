import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILT_IN, cannot, permission, receiveRequest, resumeRequest, seen, tryAgain,
  type Permit,
} from "../../../src/contracts/agent.ts";
import { answers } from "../../../src/contracts/answer.ts";
import { comments } from "../../../src/contracts/comment.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import { contract, give, implement, Refusal, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { drawRequests } from "../../../src/modules/agent/view.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Bench } from "./bench.ts";
import { Desk } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

const code = (wanted: string) => (error: unknown): boolean => error instanceof Refusal && error.code === wanted;
const never = (): Promise<never> => new Promise(() => undefined);

const fields = (() => ({
  show(parent: HTMLElement, { text }: { text: string }) {
    parent.textContent = text;
    return { update(next: string) { parent.textContent = next; } };
  },
})) as unknown as FieldsService;

async function setTryAgain(bench: Bench, value: boolean): Promise<void> {
  await bench.soon(bench.orbit.me.call(updateSettings, { for: "person", set: { [tryAgain.id]: value } }, { press: bench.orbit.press() }));
}

test("agent.go-on defaults to no auto-retry, lets owner explicitly Resume after crash or interruption with incremented attempt, and blocks stopped, expired, revoked, unpermitted and remote requests", { tags: ["agent.go-on"] }, async () => {
  const bench = await new Bench().open();
  bench.program.work = async () => "stream-cut";
  const req = await bench.send();
  assert.equal(bench.orbit.me.setting(tryAgain), false);

  const broken = bench.row(req.ask.request)!;
  assert.deepEqual([broken.state, broken.why, broken.attempt ?? 1], ["failed", "stream-cut", 1]);
  assert.equal(bench.program.runs.length, 1, "no silent auto-retry while agent.try-again is false");
  assert.equal(seen(broken, null).resumable, true);

  await assert.rejects(
    bench.soon(bench.orbit.me.call(resumeRequest, { request: req.ask.request })),
    code("person-only"),
    "resuming requires an explicit personal press",
  );
  const asAgent = bench.orbit.as({ person: "ada", agent: { id: BUILT_IN } }, "agent");
  await assert.rejects(
    bench.soon(asAgent.call(resumeRequest, { request: req.ask.request }, { press: bench.orbit.press() })),
    code("person-only"),
    "agents cannot resume requests",
  );

  const origTerms = bench.program.terms;
  bench.program.terms = async () => { throw cannot("limit"); };
  await assert.rejects(
    bench.soon(bench.orbit.me.call(resumeRequest, { request: req.ask.request }, { press: bench.orbit.press() })),
    code("limit"),
    "over-limit refusal blocks resume without incrementing attempt",
  );
  assert.equal(bench.row(req.ask.request)?.attempt ?? 1, 1);

  bench.program.terms = origTerms;
  bench.program.work = handoff => bench.program.answer(handoff);

  const { host, life, win, dispose, flushFrames, errors } = domHost();
  const el = win.document.createElement("div");
  try {
    await drawRequests({
      begin() { throw new Error("unused"); },
      follow() { return () => undefined; },
      async undoing() { return null; },
    }, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: req.ask.request, done: true }, title() {}, close() {}, pressed: () => bench.orbit.press(),
    }, bench.orbit.stay(bench.orbit.me, life.signal));
    await bench.pass();
    flushFrames();
    assert.deepEqual(errors, []);
    const resumeBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Resume");
    assert.ok(resumeBtn, `expected Resume button in ${el.textContent}`);
    resumeBtn.click();
    await bench.pass();
    flushFrames();
  } finally {
    dispose();
  }

  const done = bench.row(req.ask.request)!;
  assert.deepEqual([done.state, done.why, done.attempt], ["answered", null, 2]);
  assert.equal(bench.program.runs.length, 2);
  assert.equal(bench.replies().length, 1);

  bench.program.work = never;
  const crashedReq = await bench.send(bench.request({ key: "crashed-one" }));
  bench.device.cut("killed");
  await bench.open();
  await bench.soon(bench.orbit.part("agent").start());
  await bench.pass();
  assert.deepEqual([bench.row(crashedReq.ask.request)?.state, bench.row(crashedReq.ask.request)?.why], ["failed", "interrupted"]);
  bench.program.work = handoff => bench.program.answer(handoff);
  const resumedAfterCrash = await bench.soon(bench.orbit.me.call(resumeRequest, { request: crashedReq.ask.request, ask: crashedReq.ask }, { press: bench.orbit.press() }));
  assert.equal(resumedAfterCrash.out.attempt, 2);
  await bench.pass();
  assert.equal(bench.row(crashedReq.ask.request)?.state, "answered");

  bench.program.work = never;
  const stoppedReq = await bench.send(bench.request({ key: "stopped-one" }));
  await bench.soon(bench.port().stop(stoppedReq.ask.request));
  assert.equal(seen(bench.row(stoppedReq.ask.request)!, null).resumable, false);
  await assert.rejects(
    bench.soon(bench.orbit.me.call(resumeRequest, { request: stoppedReq.ask.request, ask: stoppedReq.ask }, { press: bench.orbit.press() })),
    code("over"),
    "stopped requests can never be resumed",
  );

  const expiring = { ...bench.request({ key: "expiring-one" }), until: new Date(bench.world.now + 5 * 60_000).toISOString() };
  await bench.send(expiring);
  bench.device.cut("killed");
  await bench.open();
  await bench.soon(bench.orbit.part("agent").start());
  await bench.pass(6 * 60_000);
  await assert.rejects(
    bench.soon(bench.orbit.me.call(resumeRequest, { request: expiring.ask.request, ask: expiring.ask }, { press: bench.orbit.press() })),
    code("over"),
    "expired requests can never be resumed",
  );
  await bench.device.close();

  const deliveryOf = contract({
    id: "delivery",
    gives: [give(permission, { id: "delivery.permit", feature: "agent.rules", data: {} })],
  });
  let currentPermit: Permit | undefined;
  const deliveryPart: Module = {
    of: deliveryOf,
    load: async () => ({ default: implement(deliveryOf, () => ({ gives: { "delivery.permit": () => currentPermit } })) }),
  };
  const remoteBench = await new Bench({ more: [deliveryPart] }).open();
  await remoteBench.soon(remoteBench.orbit.part("delivery").start());
  await remoteBench.pass();
  remoteBench.program.work = async () => "stream-cut";
  const remoteReq = remoteBench.request({ key: "from-bob", asker: "bob" });
  currentPermit = {
    from: { person: "bob", device: "dev-bob", key: "k1", letter: "l1" },
    signal: new AbortController().signal,
    valid: () => true,
  };
  await remoteBench.soon(remoteBench.orbit.me.call(receiveRequest, remoteReq));
  assert.equal(remoteBench.row(remoteReq.ask.request)?.state, "failed");
  await assert.rejects(
    remoteBench.soon(remoteBench.orbit.me.call(resumeRequest, { request: remoteReq.ask.request, ask: remoteReq.ask }, { press: remoteBench.orbit.press() })),
    code("not-trusted"),
    "another person's remote request cannot be resumed locally",
  );
  await remoteBench.device.close();
});

test("agent.go-on auto-retries at most once when agent.try-again is on, and blocks auto-retry if step began, allowance/rule fails, or attempt 2 also breaks", { tags: ["agent.go-on"] }, async () => {
  const bench = await new Bench().open();
  await setTryAgain(bench, true);
  let tries = 0;
  bench.program.work = handoff => (++tries === 1 ? Promise.resolve("stream-cut") : bench.program.answer(handoff));
  const req = await bench.send();
  await bench.pass();
  assert.deepEqual([bench.row(req.ask.request)?.state, bench.row(req.ask.request)?.attempt], ["answered", 2]);
  assert.equal(bench.program.runs.length, 2, "auto-retried exactly once");

  bench.program.work = async () => "stream-cut";
  const twice = await bench.send(bench.request({ key: "twice-break" }));
  await bench.pass();
  assert.deepEqual([bench.row(twice.ask.request)?.state, bench.row(twice.ask.request)?.why, bench.row(twice.ask.request)?.attempt], ["failed", "stream-cut", 2], "never retries more than once");
  assert.equal(bench.program.runs.length, 4, "exactly 2 attempts for the failing request");
  await bench.device.close();

  const stepBench = await new Bench().open();
  await setTryAgain(stepBench, true);
  let sawStep = false;
  stepBench.program.work = async handoff => {
    await handoff.change({ key: "step-1", steps: [{ operation: "sample.reply", input: { of: handoff.request, text: "draft" } }] }).catch(() => undefined);
    sawStep = true;
    return "stream-cut";
  };
  const withStep = await stepBench.send();
  await stepBench.pass();
  assert.equal(sawStep, true);
  assert.equal(stepBench.row(withStep.ask.request)?.hadStep, true);
  assert.deepEqual([stepBench.row(withStep.ask.request)?.state, stepBench.row(withStep.ask.request)?.why, stepBench.row(withStep.ask.request)?.attempt ?? 1], ["failed", "stream-cut", 1], "no auto-retry after a change/tool step began");
  assert.equal(stepBench.program.runs.length, 1);
  await stepBench.device.close();

  const limitedBench = await new Bench().open();
  await setTryAgain(limitedBench, true);
  const origTerms = limitedBench.program.terms;
  let termsCalls = 0;
  limitedBench.program.terms = async (request, reader) => {
    termsCalls++;
    if (termsCalls >= 4) throw cannot("limit");
    return origTerms(request, reader);
  };
  limitedBench.program.work = async () => "stream-cut";
  const limited = await limitedBench.send();
  await limitedBench.pass();
  assert.deepEqual([limitedBench.row(limited.ask.request)?.state, limitedBench.row(limited.ask.request)?.why, limitedBench.row(limited.ask.request)?.attempt ?? 1], ["failed", "stream-cut", 1], "no auto-retry when allowance/standing refuses");
  assert.equal(limitedBench.program.runs.length, 1);
  await limitedBench.device.close();
});

test("alphaino.correct queues a follow-up question while streaming and Answer now stops the live answer, keeps its partial text with Undo, and runs the waiting question cleanly", { tags: ["alphaino.correct"] }, async () => {
  const desk = await new Desk().open();
  const stopFirst = Promise.withResolvers<void>();
  let calls = 0;
  desk.program.work = async handoff => {
    calls++;
    const draft = desk.begin(handoff);
    if (calls === 1) {
      draft.say("Partial answer from first question");
      await stopFirst.promise;
      return null;
    }
    draft.say("Complete answer for corrected question");
    return draft.finish();
  };

  const q1 = await desk.question("First question @AlphainO", "q1");
  const first = await desk.send(desk.request({ key: "req-1", about: [{ on: { to: "item", item: q1 }, seen: null, words: null, why: "here" }] }));
  await desk.pass();
  assert.equal(desk.row(first.ask.request)?.state, "working");

  const q2 = await desk.question("Second corrected question @AlphainO", "q2");
  const second = await desk.send(desk.request({ key: "req-2", about: [{ on: { to: "item", item: q2 }, seen: null, words: null, why: "here" }] }));
  await desk.pass();
  assert.equal(desk.row(second.ask.request)?.state, "waiting", "second question waits without colliding with live stream");
  assert.equal(calls, 1);

  const { host, life, win, dispose, flushFrames, errors } = domHost();
  const el = win.document.createElement("div");
  try {
    await drawRequests(desk.answering, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: second.ask.request, done: true }, title() {}, close() {}, pressed: () => desk.orbit.press(),
    }, desk.orbit.stay(desk.orbit.me, life.signal));
    await desk.pass();
    flushFrames();
    assert.deepEqual(errors, []);

    const answerNow = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Answer now");
    assert.ok(answerNow, `expected Answer now button on waiting request, got: ${el.textContent}`);
    answerNow.click();
    stopFirst.resolve();
    await desk.pass();
    flushFrames();
  } finally {
    dispose();
  }

  assert.equal(desk.row(first.ask.request)?.state, "stopped");
  const keptFirst = desk.orbit.me.get(answers, first.ask.request);
  assert.ok(keptFirst, "first run kept/placed its partial answer");
  assert.equal(keptFirst.whole, false);
  const posted = [...desk.orbit.me.all(comments)].map(c => c.said.text);
  assert.ok(posted.includes("Partial answer from first question"), `expected partial first answer preserved, got ${JSON.stringify(posted)}`);
  assert.ok(posted.includes("Complete answer for corrected question"), `expected second answer posted, got ${JSON.stringify(posted)}`);
  assert.equal(desk.row(second.ask.request)?.state, "answered", "waiting question started and completed immediately");
  assert.equal(calls, 2);

  const undoFirst = await desk.soon(desk.answering.undoing(first.ask.request, desk.orbit.me));
  assert.ok(undoFirst, "stopped partial answer has working Undo");
  await desk.soon(undoFirst(desk.orbit.press()));
  const afterUndo = [...desk.orbit.me.all(comments)].map(c => c.said.text);
  assert.ok(!afterUndo.includes("Partial answer from first question"), "Undo removes first partial answer");
  assert.ok(afterUndo.includes("Complete answer for corrected question"), "Undo preserves second answer");
  await desk.device.close();
});

test("agent.go-on Resume UI offers owner re-entry after restart without persisting question words to disk", { tags: ["agent.go-on"] }, async () => {
  const bench = await new Bench().open();
  bench.program.work = never;
  const crashedReq = await bench.send(bench.request({ key: "reenter-after-crash", words: "Secret pre-crash question" }));
  bench.device.cut("killed");
  await bench.open();
  await bench.soon(bench.orbit.part("agent").start());
  await bench.pass();
  assert.deepEqual([bench.row(crashedReq.ask.request)?.state, bench.row(crashedReq.ask.request)?.why], ["failed", "interrupted"]);
  assert.equal(JSON.stringify(bench.row(crashedReq.ask.request)).includes("Secret pre-crash question"), false);

  bench.program.work = handoff => bench.program.answer(handoff);
  const { host, life, win, dispose, flushFrames, errors } = domHost();
  const el = win.document.createElement("div");
  try {
    await drawRequests({
      begin() { throw new Error("unused"); },
      follow() { return () => undefined; },
      async undoing() { return null; },
    }, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: crashedReq.ask.request, done: true }, title() {}, close() {}, pressed: () => bench.orbit.press(),
    }, bench.orbit.stay(bench.orbit.me, life.signal));
    await bench.pass();
    flushFrames();
    assert.deepEqual(errors, []);

    const resumeBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Resume");
    assert.ok(resumeBtn, `expected Resume button after restart, got: ${el.textContent}`);
    resumeBtn.click();
    await bench.pass();
    flushFrames();

    const input = el.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    assert.ok(input, `expected owner question re-entry field after restart, got: ${el.textContent}`);
    input.value = "Re-entered question after restart";
    input.dispatchEvent(new win.Event("input", { bubbles: true }));
    flushFrames();

    const submitBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Resume");
    assert.ok(submitBtn, "expected Resume submit button beside re-entry input");
    submitBtn.click();
    await bench.pass();
    flushFrames();
  } finally {
    dispose();
  }

  const done = bench.row(crashedReq.ask.request)!;
  assert.deepEqual([done.state, done.why, done.attempt], ["answered", null, 2]);
  assert.equal(bench.program.runs.at(-1)?.ask.words, "Re-entered question after restart");
  assert.equal(JSON.stringify(done).includes("Re-entered question after restart"), false, "re-entered words never reach disk");
  await bench.device.close();
});

test("alphaino.correct Answer now on queued C runs C before older queued B", { tags: ["alphaino.correct"] }, async () => {
  const desk = await new Desk().open();
  const stopA = Promise.withResolvers<void>();
  const order: string[] = [];
  desk.program.work = async handoff => {
    order.push(handoff.request);
    const draft = desk.begin(handoff);
    if (order.length === 1) {
      draft.say("Partial A");
      await stopA.promise;
      return null;
    }
    draft.say(`Answer for ${handoff.request}`);
    return draft.finish();
  };

  const qa = await desk.question("Question A @AlphainO", "qa");
  const reqA = await desk.send(desk.request({ key: "req-a", about: [{ on: { to: "item", item: qa }, seen: null, words: null, why: "here" }] }));
  await desk.pass();
  assert.equal(desk.row(reqA.ask.request)?.state, "working");

  const qb = await desk.question("Question B @AlphainO", "qb");
  const reqB = await desk.send(desk.request({ key: "req-b", about: [{ on: { to: "item", item: qb }, seen: null, words: null, why: "here" }] }));
  const qc = await desk.question("Question C @AlphainO", "qc");
  const reqC = await desk.send(desk.request({ key: "req-c", about: [{ on: { to: "item", item: qc }, seen: null, words: null, why: "here" }] }));
  await desk.pass();
  assert.equal(desk.row(reqB.ask.request)?.state, "waiting");
  assert.equal(desk.row(reqC.ask.request)?.state, "waiting");

  const { host, life, win, dispose, flushFrames, errors } = domHost();
  const el = win.document.createElement("div");
  try {
    await drawRequests(desk.answering, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: reqC.ask.request, done: true }, title() {}, close() {}, pressed: () => desk.orbit.press(),
    }, desk.orbit.stay(desk.orbit.me, life.signal));
    await desk.pass();
    flushFrames();
    assert.deepEqual(errors, []);

    const answerNow = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Answer now");
    assert.ok(answerNow, `expected Answer now button on C, got: ${el.textContent}`);
    answerNow.click();
    stopA.resolve();
    await desk.pass();
    flushFrames();
  } finally {
    dispose();
  }

  assert.equal(desk.row(reqA.ask.request)?.state, "stopped");
  assert.equal(desk.row(reqC.ask.request)?.state, "answered");
  assert.equal(desk.row(reqB.ask.request)?.state, "answered");
  assert.deepEqual(order, [reqA.ask.request, reqC.ask.request, reqB.ask.request], "C must run immediately after A, before older queued B");
  await desk.device.close();
});

const noWordsOnDisk = (desk: NoteDesk, markers: readonly string[], when: string): void => {
  for (const disk of [desk.device.local, desk.device.disk]) {
    for (const name of disk.names()) {
      const body = disk.peek(name) ?? "";
      for (const marker of markers) assert.equal(body.includes(marker), false, `${when}: ${name} leaked ${marker}`);
    }
  }
};

test("agent.go-on post-restart Resume preserves NoteDesk askNote below destination without persisting question or passage words", { tags: ["agent.go-on"] }, async () => {
  const desk = await new NoteDesk().open();
  const work = desk.program.work;
  desk.program.work = never;
  const sent = await desk.askNote("below");
  assert.equal(desk.row(sent.ask.request)?.state, "working");
  noWordsOnDisk(desk, [sent.ask.words, LINE], "before cut");

  desk.device.cut("killed");
  await desk.open();
  await desk.pass();
  assert.deepEqual([desk.row(sent.ask.request)?.state, desk.row(sent.ask.request)?.why], ["failed", "interrupted"]);
  noWordsOnDisk(desk, [sent.ask.words, LINE], "after reopen");

  desk.program.work = work;
  await assert.rejects(
    desk.soon(desk.orbit.me.call(resumeRequest, { request: sent.ask.request }, { press: desk.orbit.press() })),
    code("need-question"),
  );
  const resumed = await desk.soon(desk.orbit.me.call(resumeRequest, { request: sent.ask.request, question: sent.ask.words }, { press: desk.orbit.press() }));
  assert.equal(resumed.out.attempt, 2);
  await desk.go();

  assert.deepEqual([desk.row(sent.ask.request)?.state, desk.row(sent.ask.request)?.why, desk.row(sent.ask.request)?.attempt], ["answered", null, 2]);
  assert.equal(desk.count(), 1, "expected 1 note insertion below the original passage");
  assert.equal(desk.text, DONE, "expected answer inserted directly below original passage");
  assert.equal(desk.all().length, 0, "expected 0 file comments when resuming askNote below");
  noWordsOnDisk(desk, [sent.ask.words, LINE], "after resumed answer");
  await desk.device.close();
});

test("agent.go-on post-restart Resume refuses drifted note passage and preserves instead confirmation mode", { tags: ["agent.go-on"] }, async () => {
  const drifted = await new NoteDesk().open();
  const driftedWork = drifted.program.work;
  drifted.program.work = never;
  const sentDrifted = await drifted.askNote("below");
  drifted.device.cut("killed");
  drifted.notes.files.set(NOTE, NOW.replace(LINE, "The limit is 90 days."));
  await drifted.open();
  await drifted.pass();
  drifted.program.work = driftedWork;
  await assert.rejects(
    drifted.soon(drifted.orbit.me.call(resumeRequest, { request: sentDrifted.ask.request, question: sentDrifted.ask.words }, { press: drifted.orbit.press() })),
    code("changed"),
  );
  assert.equal(drifted.count(), 0);
  assert.equal(drifted.all().length, 0);
  assert.equal(drifted.row(sentDrifted.ask.request)?.attempt ?? 1, 1);
  await drifted.device.close();

  const replaceDesk = await new NoteDesk().open();
  const replaceWork = replaceDesk.program.work;
  replaceDesk.program.work = never;
  const sentReplace = await replaceDesk.askNote("instead");
  replaceDesk.device.cut("killed");
  await replaceDesk.open();
  await replaceDesk.pass();
  replaceDesk.program.work = replaceWork;
  await replaceDesk.soon(replaceDesk.orbit.me.call(resumeRequest, { request: sentReplace.ask.request, question: sentReplace.ask.words }, { press: replaceDesk.orbit.press() }));
  await replaceDesk.go();
  assert.equal(replaceDesk.all().length, 0, "expected 0 file comments when resuming askNote instead");
  assert.equal(replaceDesk.kept(sentReplace)?.why, "asks", "instead mode must wait for owner confirmation");
  assert.equal(replaceDesk.kept(sentReplace)?.to?.how, "instead");
  await replaceDesk.device.close();
});
